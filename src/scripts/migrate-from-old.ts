/**
 * Copies EVERY row (published, pending, failed) of the old `scheduled_reels` collection into `posts`.
 * Published rows stay published, so the new service never posts them again. Safe to re-run: rows that
 * already exist are skipped by the unique (account, file) index.
 *
 *   npm run migrate:old -- --account=<accountId>            dry run: counts only, writes nothing
 *   npm run migrate:old -- --account=<accountId> --apply    writes
 *
 * OLD_MONGODB_URI is the old backend's database; MONGODB_URI is this service's. The old database is only read.
 * Stop the old cron BEFORE --apply, so no row changes between the copy and the switch.
 */
import mongoose from 'mongoose';
import { mapLegacyReel, type LegacyReel } from '../modules/queue/legacy-reel.js';
import { connect, log, parseArgs, run } from './common.js';

await run(async () => {
  const { flags } = parseArgs(process.argv.slice(2));
  const accountId = flags.get('account');
  const oldUri = process.env.OLD_MONGODB_URI;
  if (typeof accountId !== 'string' || !mongoose.isValidObjectId(accountId)) {
    throw new Error('Missing --account=<accountId> (from npm run account:add)');
  }
  if (!oldUri) {
    throw new Error('OLD_MONGODB_URI is not set');
  }
  const apply = flags.get('apply') === true;

  const { accounts, posts } = await connect();
  const account = await accounts.findById(accountId).lean();
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }

  const old = await mongoose.createConnection(oldUri).asPromise();
  try {
    const rows = await old.collection<LegacyReel>('scheduled_reels').find({}).sort({ scheduledAt: 1 }).toArray();
    const docs = rows.map((row) => mapLegacyReel(row, { tenantId: account.tenantId, accountId: account._id }));
    const byStatus = new Map<string, number>();
    for (const doc of docs) {
      byStatus.set(doc.status, (byStatus.get(doc.status) ?? 0) + 1);
    }
    log(`old rows: ${rows.length} (${[...byStatus].map(([status, count]) => `${status}=${count}`).join(', ')})`);
    if (!apply) {
      log('Dry run: nothing written. Add --apply to copy.');
      return;
    }
    let inserted = 0;
    try {
      const result = await posts.insertMany(docs, { ordered: false });
      inserted = result.length;
    } catch (error) {
      // Duplicates (already copied) are expected on a re-run; anything else is a real failure.
      const write = error as { writeErrors?: { err?: { code?: number } }[]; insertedDocs?: unknown[] };
      if (!write.writeErrors?.every((item) => item.err?.code === 11000)) {
        throw error;
      }
      inserted = write.insertedDocs?.length ?? 0;
    }
    log(`inserted ${inserted}, skipped ${docs.length - inserted} already present`);
  } finally {
    await old.close();
  }
});

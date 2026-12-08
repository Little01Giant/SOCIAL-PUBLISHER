/**
 * Schedules posts for one account from the posting-schedule CSV. The CSV files are only read.
 *
 *   npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<accountId>            dry run
 *   npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<accountId> --apply    writes
 *   ... --limit=1  --from=2026-12-06  --to=2026-12-26                                              narrow it
 *
 * Videos are matched by name to files under --local-root=<folder> (no Drive needed; the posts start as
 * `local`, not yet on R2, and `npm run r2:upload` uploads them) or, without it, to the tenant's Drive folder. Posts that are already
 * published or being published are never touched. Re-running is safe.
 */
import { readFile, writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { isDuplicateKeyError } from '../common/utils/is-duplicate-key-error.js';
import { baseName, parseCsv, planHymdImport, planImport, type PlannedReel } from '../modules/schedule/goaylal-schedule-import.js';
import { parseScheduledAt } from '../modules/schedule/schedule-date.js';
import { PostStatus, SourceType } from '../modules/queue/schemas/post.schema.js';
import { GoogleDriveService, type DriveVideo } from '../modules/sources/google-drive.service.js';
import { indexLocalVideos, localFileId } from '../modules/storage/local-videos.js';
import { config, connect, log, parseArgs, run } from './common.js';

const PREVIEW_FILE = 'schedule-import-preview.json';

/** Pairs each planned post with its Drive file by name; missing or ambiguous names are reported and skipped. */
function match(reels: PlannedReel[], files: DriveVideo[]): { items: (PlannedReel & { driveFileId: string })[]; missing: string[] } {
  const byName = new Map<string, DriveVideo[]>();
  for (const file of files) {
    const name = baseName(file.name);
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  const missing: string[] = [];
  const items = reels.flatMap((reel) => {
    const [file, duplicate] = byName.get(reel.fileName) ?? [];
    if (!file || duplicate) {
      missing.push(`${reel.fileName}${duplicate ? ' (Drive дээр давхардсан)' : ''}`);
      return [];
    }
    return [{ ...reel, driveFileId: file.id }];
  });
  return { items, missing };
}

await run(async () => {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const [schedulePath, descriptionsPath] = positional;
  const accountId = flags.get('account');
  if (!schedulePath || (!descriptionsPath && flags.get('format') !== 'hymd') || typeof accountId !== 'string' || !mongoose.isValidObjectId(accountId)) {
    throw new Error('Usage: npm run schedule:import -- <schedule.csv> <descriptions.csv> --account=<accountId> [--apply]');
  }
  const apply = flags.get('apply') === true;
  const limit = Number(flags.get('limit') ?? Number.POSITIVE_INFINITY);
  const from = typeof flags.get('from') === 'string' ? `${flags.get('from')}T00:00` : '';
  const to = typeof flags.get('to') === 'string' ? `${flags.get('to')}T23:59` : '9999';

  const { accounts, tenants, posts } = await connect();
  const account = await accounts.findById(accountId).lean();
  if (!account) {
    throw new Error(`Account ${accountId} not found`);
  }
  const tenant = await tenants.findById(account.tenantId).lean();
  const localRoot = typeof flags.get('local-root') === 'string' ? String(flags.get('local-root')) : (process.env.LOCAL_VIDEO_ROOT ?? null);
  if (!localRoot && !tenant?.driveFolderId) {
    throw new Error(`Tenant ${tenant?.slug ?? '?'} has no driveFolderId (set it with npm run account:add -- --drive-folder-id=...)`);
  }

  const scheduleRows = parseCsv(await readFile(schedulePath, 'utf8'));
  // --format=hymd: date,time_UB,file,caption (the caption is final, no descriptions CSV); default: GoAylal posting-schedule CSV.
  const plan =
    flags.get('format') === 'hymd'
      ? planHymdImport(scheduleRows, new Date())
      : planImport(scheduleRows, parseCsv(await readFile(descriptionsPath ?? schedulePath, 'utf8')), new Date());
  const wanted = plan.reels.filter((reel) => reel.scheduledAt >= from && reel.scheduledAt <= to).slice(0, limit);
  log(`CSV: ${plan.reels.length} future, ${plan.past} past; chosen ${wanted.length}`);
  plan.problems.slice(0, 10).forEach((problem) => log(`  ! ${problem}`));

  let files: DriveVideo[];
  if (localRoot) {
    const index = await indexLocalVideos(localRoot);
    files = [...index.entries()].flatMap(([name, paths]) => paths.map(() => ({ id: localFileId(name), name, size: 0, createdTime: '' })));
  } else {
    files = await new GoogleDriveService(config()).listDriveVideos(tenant?.driveFolderId ?? '');
  }
  const { items, missing } = match(wanted, files);
  if (missing.length > 0) {
    log(`${localRoot ? 'Локал фолдер' : 'Drive'} дээр олдоогүй: ${missing.length} (эхний 10: ${missing.slice(0, 10).join(', ')})`);
  }
  await writeFile(PREVIEW_FILE, JSON.stringify(items, null, 2), 'utf8');
  log(`${items.length} post(s) ready; preview written to ${PREVIEW_FILE}`);
  if (!apply) {
    log('Dry run: nothing written. Add --apply to schedule.');
    return;
  }

  let scheduled = 0;
  let untouched = 0;
  for (const item of items) {
    const scheduledAt = parseScheduledAt(item.scheduledAt);
    if (!scheduledAt) {
      untouched += 1;
      continue;
    }
    try {
      // The status filter protects published and in-flight posts: for those the upsert tries to insert a
      // second document and the unique index rejects it.
      await posts.findOneAndUpdate(
        { accountId: account._id, sourceFileId: item.driveFileId, status: { $in: [PostStatus.PENDING, PostStatus.FAILED] } },
        {
          $set: { fileName: item.fileName, caption: item.caption, scheduledAt, status: PostStatus.PENDING, retryCount: 0, lockedAt: null },
          // An old container carries the old caption, so the next attempt must build a new one.
          $unset: { containerId: 1, errorMessage: 1 },
          $setOnInsert: {
            tenantId: account.tenantId,
            accountId: account._id,
            platform: account.platform,
            sourceType: localRoot ? SourceType.LOCAL : SourceType.DRIVE,
            sourceFileId: item.driveFileId,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
      scheduled += 1;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      untouched += 1;
    }
  }
  log(`scheduled ${scheduled}, left alone ${untouched} (already published or in progress)`);
});

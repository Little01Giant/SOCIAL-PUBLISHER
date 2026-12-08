/**
 * Monthly R2 cleanup: deletes videos of earlier months once every post using them is published.
 *
 *   npm run r2:cleanup                          dry run: what would be deleted and what is kept
 *   npm run r2:cleanup -- --apply               delete
 *   npm run r2:cleanup -- --before=2026-12-01   cutoff (default: start of the current month; never later)
 */
import { StorageCleanupService } from '../modules/storage/storage-cleanup.service.js';
import { ObjectStoreProvider } from '../modules/storage/object-store.provider.js';
import { config, connect, log, parseArgs, run } from './common.js';

await run(async () => {
  const { flags } = parseArgs(process.argv.slice(2));
  const apply = flags.get('apply') === true;
  const beforeFlag = flags.get('before');
  const before = typeof beforeFlag === 'string' ? new Date(`${beforeFlag}T00:00:00+08:00`) : StorageCleanupService.defaultBefore();
  if (Number.isNaN(before.getTime())) {
    throw new Error('Bad --before, expected YYYY-MM-DD');
  }

  const { posts, tenants } = await connect();
  const report = await new StorageCleanupService(posts, tenants, new ObjectStoreProvider(config())).run({ before, apply });

  log(`${report.dryRun ? 'DRY RUN. ' : ''}before ${report.before.toISOString()}`);
  log(`${report.dryRun ? 'would delete' : 'deleted'} ${report.deleted.length}, kept ${report.kept.length}, orphans ${report.orphans.length}`);
  report.deleted.slice(0, 10).forEach((key) => log(`  - ${key}`));
  for (const item of report.kept.slice(0, 10)) {
    log(`  kept ${item.key} (${item.notPublished} post(s) not published yet)`);
  }
  report.orphans.slice(0, 10).forEach((key) => log(`  orphan ${key} (not deleted)`));
  if (report.dryRun) {
    log('Nothing deleted. Add --apply to delete.');
  }
});

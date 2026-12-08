/**
 * Copies one month's videos from Google Drive to Cloudflare R2 and points their posts at R2.
 * Run it from your computer (not the server): every video passes through it.
 *
 *   npm run r2:upload                                 dry run for NEXT month: what would be uploaded
 *   npm run r2:upload -- --apply                      upload next month's videos
 *   npm run r2:upload -- --month=2027-01 --tenant=goaylal --apply
 *   ... --local-root=D:\Files\GoAylal               videos come from this folder (posts imported with --local-root)
 *   ... --no-public-check                             skip the check that the public URL answers
 *
 * Needs the R2_* settings, R2_PUBLIC_BASE_URL and the Google settings in .env. A post is switched to R2
 * only after its video is stored with the right size and (unless skipped) its public URL answers.
 */
import type { ConfigService } from '@nestjs/config';
import { monthOf, nextMonth } from '../common/utils/month.js';
import { GoogleDriveService } from '../modules/sources/google-drive.service.js';
import { indexLocalVideos } from '../modules/storage/local-videos.js';
import { MonthUploadService } from '../modules/storage/month-upload.service.js';
import { ObjectStoreProvider } from '../modules/storage/object-store.provider.js';
import { config, connect, log, parseArgs, run } from './common.js';

await run(async () => {
  const { flags } = parseArgs(process.argv.slice(2));
  const month = typeof flags.get('month') === 'string' ? String(flags.get('month')) : nextMonth(monthOf(new Date()));
  const tenantSlug = typeof flags.get('tenant') === 'string' ? String(flags.get('tenant')) : undefined;
  const apply = flags.get('apply') === true;
  const localRoot = typeof flags.get('local-root') === 'string' ? String(flags.get('local-root')) : process.env.LOCAL_VIDEO_ROOT;

  const { posts, tenants } = await connect();
  const settings: ConfigService = config();
  const service = new MonthUploadService(posts, tenants, new GoogleDriveService(settings), new ObjectStoreProvider(settings), settings);
  const report = await service.run({
    month,
    apply,
    ...(tenantSlug ? { tenantSlug } : {}),
    checkPublic: flags.get('no-public-check') !== true,
    ...(localRoot ? { local: await indexLocalVideos(localRoot) } : {}),
  });

  log(`${report.dryRun ? 'DRY RUN. ' : ''}month ${report.month}: ${report.videos} video(s)`);
  if (report.dryRun) {
    log('Nothing uploaded. Add --apply to upload.');
    return;
  }
  log(`uploaded ${report.uploaded}, already on R2 ${report.alreadyOnR2}, posts switched to R2 ${report.postsSwitched}`);
  for (const failure of report.failed) {
    log(`  FAILED ${failure.fileName}: ${failure.reason}`);
  }
  if (report.failed.length > 0) {
    process.exitCode = 1;
  }
});

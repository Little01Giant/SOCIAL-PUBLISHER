/**
 * Shows which scheduled videos are already on Cloudflare R2 and which are not. Changes nothing.
 *
 *   npm run r2:status -- --local-root=D:\Files\GoAylal            [--tenant=goaylal] [--no-r2]
 *
 * Without --no-r2 the bucket is listed so "uploaded" is checked against R2 itself, not only the database.
 * With --local-root it also lists local videos that no post uses and unuploaded posts whose file is missing.
 */
import { indexLocalVideos } from '../modules/storage/local-videos.js';
import { ObjectStoreProvider } from '../modules/storage/object-store.provider.js';
import { UploadStatusService } from '../modules/storage/upload-status.service.js';
import { config, connect, log, parseArgs, run } from './common.js';

const SHOWN = 8;
const some = (names: string[]): string => `${names.slice(0, SHOWN).join(', ')}${names.length > SHOWN ? `, … (+${names.length - SHOWN})` : ''}`;

await run(async () => {
  const { flags } = parseArgs(process.argv.slice(2));
  const { posts, tenants } = await connect();
  const settings = config();
  let store;
  if (flags.get('no-r2') !== true) {
    try {
      store = new ObjectStoreProvider(settings).get();
    } catch {
      log('R2 тохиргоо дутуу тул bucket-ийг шалгасангүй (зөвхөн өгөгдлийн сангаар).');
    }
  }
  const root = typeof flags.get('local-root') === 'string' ? String(flags.get('local-root')) : process.env.LOCAL_VIDEO_ROOT;
  const local = root ? await indexLocalVideos(root) : undefined;
  const tenantSlug = typeof flags.get('tenant') === 'string' ? String(flags.get('tenant')) : undefined;
  const report = await new UploadStatusService(posts, tenants).run({
    ...(tenantSlug ? { tenantSlug } : {}),
    ...(local ? { local } : {}),
    ...(store ? { store } : {}),
  });

  log(`Нийтлэгдсэн: ${report.published}. ${report.verifiedAgainstR2 ? 'R2-оор баталгаажсан.' : 'R2-оор ШАЛГААГҮЙ.'}`);
  for (const month of report.months) {
    log(`${month.month}: ${month.posts} пост, R2 дээр ${month.uploaded}, оруулаагүй ${month.notUploaded.length}`);
    if (month.notUploaded.length > 0) log(`   оруулаагүй: ${some(month.notUploaded)}`);
    if (month.missingOnR2.length > 0) log(`   R2-оос алга болсон: ${some(month.missingOnR2)}`);
    if (month.missingLocally.length > 0) log(`   локал файл олдоогүй: ${some(month.missingLocally)}`);
  }
  if (local) {
    log(`Товлогдоогүй локал бичлэг: ${report.unscheduled.length}${report.unscheduled.length > 0 ? ` (${some(report.unscheduled)})` : ''}`);
  }
});

import { Controller, Logger, Post, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { StorageCleanupService } from '../storage/storage-cleanup.service.js';
import { CronSecretGuard } from './cron-secret.guard.js';
import { QueueService } from './queue.service.js';

@UseGuards(CronSecretGuard)
@Controller('api/cron')
export class CronController {
  private readonly logger = new Logger(CronController.name);

  constructor(
    private readonly queue: QueueService,
    private readonly config: ConfigService,
    private readonly cleanup: StorageCleanupService,
  ) {}

  /**
   * Monthly cleanup of R2: removes the videos of earlier months once all their posts are published.
   * Deleting is OFF unless CLEANUP_ENABLED=true; otherwise it only reports what it would delete.
   * Never touches the current month (see StorageCleanupService).
   */
  @Post('cleanup')
  async cleanupStorage(): Promise<{ ok: true; dryRun: boolean; deleted: number; kept: number; orphans: number; sample: string[] }> {
    const apply = this.config.get<string>('CLEANUP_ENABLED') === 'true';
    const report = await this.cleanup.run({ before: StorageCleanupService.defaultBefore(), apply });
    this.logger.log(`Cleanup ${apply ? 'applied' : 'dry run'}: ${report.deleted.length} deleted, ${report.kept.length} kept, ${report.orphans.length} orphan(s)`);
    return {
      ok: true,
      dryRun: report.dryRun,
      deleted: report.deleted.length,
      kept: report.kept.length,
      orphans: report.orphans.length,
      sample: report.deleted.slice(0, 20),
    };
  }

  /**
   * Answers before any work starts: the cron service gives up after 30 s and Meta can take longer.
   * Publishing is OFF unless PUBLISH_ENABLED=true; until then a trigger only reports what is due. That keeps
   * a second publisher from posting next to the old one during the migration.
   */
  @Post('publish')
  async publish(@Res() res: Response): Promise<void> {
    if (this.config.get<string>('PUBLISH_ENABLED') !== 'true') {
      const due = await this.queue.previewDue();
      this.logger.log(`Dry run: ${due.length} post(s) due, nothing sent`);
      res.status(202).json({ ok: true, dryRun: true, due: due.length });
      return;
    }
    res.status(202).json({ ok: true, dryRun: false });
    void this.queue.processQueue().catch((error: unknown) => {
      this.logger.error(`Queue crashed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
}

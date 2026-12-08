import { Controller, Logger, Post, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { CronSecretGuard } from './cron-secret.guard.js';
import { QueueService } from './queue.service.js';

@UseGuards(CronSecretGuard)
@Controller('api/cron')
export class CronController {
  private readonly logger = new Logger(CronController.name);

  constructor(
    private readonly queue: QueueService,
    private readonly config: ConfigService,
  ) {}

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

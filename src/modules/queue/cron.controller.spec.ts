import { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import type { Response } from 'express';
import { CronController } from './cron.controller.js';
import { CronSecretGuard } from './cron-secret.guard.js';
import type { StorageCleanupService } from '../storage/storage-cleanup.service.js';
import type { QueueService } from './queue.service.js';

function fakeQueue() {
  return {
    previewDue: vi.fn(async () => [{}, {}]),
    processQueue: vi.fn(async () => undefined),
  };
}

const noCleanup = {} as unknown as StorageCleanupService;

function fakeResponse() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe('CronController', () => {
  it('only reports what is due unless PUBLISH_ENABLED=true (no second publisher during the migration)', async () => {
    for (const env of [{}, { PUBLISH_ENABLED: 'false' }, { PUBLISH_ENABLED: '1' }]) {
      const queue = fakeQueue();
      const res = fakeResponse();
      await new CronController(queue as unknown as QueueService, new ConfigService(env), noCleanup).publish(res as unknown as Response);
      expect(queue.processQueue).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(202);
      expect(res.json).toHaveBeenCalledWith({ ok: true, dryRun: true, due: 2 });
    }
  });

  it('publishes in the background when PUBLISH_ENABLED=true, answering 202 first', async () => {
    const queue = fakeQueue();
    const res = fakeResponse();
    await new CronController(queue as unknown as QueueService, new ConfigService({ PUBLISH_ENABLED: 'true' }), noCleanup).publish(
      res as unknown as Response,
    );
    expect(res.json).toHaveBeenCalledWith({ ok: true, dryRun: false });
    expect(queue.processQueue).toHaveBeenCalledTimes(1);
    expect(queue.previewDue).not.toHaveBeenCalled();
  });

  it('deletes from R2 only when CLEANUP_ENABLED=true; otherwise the cleanup is a dry run', async () => {
    for (const [env, apply] of [[{}, false], [{ CLEANUP_ENABLED: 'false' }, false], [{ CLEANUP_ENABLED: 'true' }, true]] as const) {
      const run = vi.fn(async () => ({ dryRun: !apply, before: new Date(), deleted: ['a/2026-11/x.mp4'], kept: [], orphans: [] }));
      const controller = new CronController({} as QueueService, new ConfigService(env), { run } as unknown as StorageCleanupService);

      const result = await controller.cleanupStorage();

      expect(run).toHaveBeenCalledWith(expect.objectContaining({ apply }));
      expect(result).toMatchObject({ ok: true, dryRun: !apply, deleted: 1 });
    }
  });
});

describe('CronSecretGuard', () => {
  const context = (authorization?: string): ExecutionContext =>
    ({ switchToHttp: () => ({ getRequest: () => ({ headers: authorization ? { authorization } : {} }) }) }) as unknown as ExecutionContext;
  const secret = 'a-long-enough-secret-123';

  it('accepts only the exact bearer secret', () => {
    const guard = new CronSecretGuard(new ConfigService({ CRON_SECRET: secret }));
    expect(guard.canActivate(context(`Bearer ${secret}`))).toBe(true);
    expect(() => guard.canActivate(context('Bearer wrong'))).toThrow('Cron нууц түлхүүр буруу');
    expect(() => guard.canActivate(context())).toThrow('Cron нууц түлхүүр буруу');
  });

  it('refuses to run with a missing or short secret', () => {
    for (const value of [undefined, 'short']) {
      const guard = new CronSecretGuard(new ConfigService(value ? { CRON_SECRET: value } : {}));
      expect(() => guard.canActivate(context(`Bearer ${value ?? 'x'}`))).toThrow('CRON_SECRET');
    }
  });
});

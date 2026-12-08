import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { extractBearerToken } from '../../common/utils/bearer-token.js';

const MIN_SECRET_LENGTH = 16;
const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

@Injectable()
export class CronSecretGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.configService.get<string>('CRON_SECRET') ?? '';
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new ServiceUnavailableException('CRON_SECRET тохируулагдаагүй байна.');
    }
    const token = extractBearerToken(context.switchToHttp().getRequest<Request>());
    if (!token || !timingSafeEqual(digest(token), digest(secret))) {
      throw new UnauthorizedException('Cron нууц түлхүүр буруу байна.');
    }
    return true;
  }
}

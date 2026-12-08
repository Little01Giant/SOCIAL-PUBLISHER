import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { CryptoModule } from './common/crypto/crypto.module.js';
import { HealthController } from './health.controller.js';
import { PlatformsModule } from './modules/platforms/platforms.module.js';
import { QueueModule } from './modules/queue/queue.module.js';
import { SourcesModule } from './modules/sources/sources.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ uri: config.getOrThrow<string>('MONGODB_URI') }),
    }),
    CryptoModule,
    TenantsModule,
    PlatformsModule,
    SourcesModule,
    QueueModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

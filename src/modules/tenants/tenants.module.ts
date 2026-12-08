import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccountsService } from './accounts.service.js';
import { Account, AccountSchema } from './schemas/account.schema.js';
import { Tenant, TenantSchema } from './schemas/tenant.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Account.name, schema: AccountSchema },
    ]),
  ],
  providers: [AccountsService],
  exports: [MongooseModule, AccountsService],
})
export class TenantsModule {}

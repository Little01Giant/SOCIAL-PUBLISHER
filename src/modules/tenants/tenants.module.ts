import { Module, type OnModuleInit } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AccountsService } from './accounts.service.js';
import { Account, AccountSchema, type AccountDocument } from './schemas/account.schema.js';
import { Tenant, TenantSchema, type TenantDocument } from './schemas/tenant.schema.js';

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
export class TenantsModule implements OnModuleInit {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    @InjectModel(Account.name) private readonly accounts: Model<AccountDocument>,
  ) {}

  /** Production runs with autoIndex off; the unique slug and account indexes must still exist. */
  async onModuleInit(): Promise<void> {
    await Promise.all([this.tenants.createIndexes(), this.accounts.createIndexes()]);
  }
}

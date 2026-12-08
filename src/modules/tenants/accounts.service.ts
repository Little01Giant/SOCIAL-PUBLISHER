import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SecretBoxService } from '../../common/crypto/secret-box.service.js';
import { Account, type AccountDocument, type Platform } from './schemas/account.schema.js';

export interface CreateAccountInput {
  readonly tenantId: Types.ObjectId;
  readonly platform: Platform;
  readonly externalId: string;
  readonly displayName: string;
  /** Plain token or JSON of credentials; stored encrypted only. */
  readonly credentials: string;
  readonly tokenExpiresAt?: Date;
}

@Injectable()
export class AccountsService {
  constructor(
    @InjectModel(Account.name) private readonly accounts: Model<AccountDocument>,
    private readonly secrets: SecretBoxService,
  ) {}

  async create(input: CreateAccountInput): Promise<AccountDocument> {
    const { credentials, ...rest } = input;
    const created = await this.accounts.create({ ...rest, encryptedCredentials: this.secrets.encrypt(credentials) });
    // `select: false` only applies to queries; drop the ciphertext from the returned object as well.
    created.set('encryptedCredentials', undefined);
    return created;
  }

  /** What the queue needs to publish: the account's platform id and its decrypted credentials. */
  async getPublishingAccount(accountId: Types.ObjectId): Promise<{ platform: Platform; externalId: string; credentials: string }> {
    const account = await this.accounts.findById(accountId).select('+encryptedCredentials').lean();
    if (!account) {
      throw new NotFoundException('Account not found');
    }
    return {
      platform: account.platform,
      externalId: account.externalId,
      credentials: this.secrets.decrypt(account.encryptedCredentials),
    };
  }

  /** Replaces the stored credentials, e.g. after a platform rotated a refresh token. Stored encrypted only. */
  async updateCredentials(accountId: Types.ObjectId, credentials: string): Promise<void> {
    const result = await this.accounts.updateOne({ _id: accountId }, { $set: { encryptedCredentials: this.secrets.encrypt(credentials) } });
    if (result.matchedCount === 0) {
      throw new NotFoundException('Account not found');
    }
  }

  /** Decrypts credentials. Call it at the moment of publishing, never log the result. */
  async getCredentials(accountId: Types.ObjectId): Promise<string> {
    const account = await this.accounts.findById(accountId).select('+encryptedCredentials').lean();
    if (!account) {
      throw new NotFoundException('Account not found');
    }
    return this.secrets.decrypt(account.encryptedCredentials);
  }
}

import { ConfigService } from '@nestjs/config';
import mongoose, { type Model } from 'mongoose';
import { Post, PostSchema, type PostDocument } from '../modules/queue/schemas/post.schema.js';
import { Account, AccountSchema, type AccountDocument } from '../modules/tenants/schemas/account.schema.js';
import { Tenant, TenantSchema, type TenantDocument } from '../modules/tenants/schemas/tenant.schema.js';

export function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

/** Loads `.env` if present; the process environment wins. Secrets are only ever read from the environment. */
export function loadEnv(): void {
  try {
    process.loadEnvFile('.env');
  } catch {
    // No .env file: rely on the process environment.
  }
}

export function config(): ConfigService {
  return new ConfigService(process.env);
}

/** `--name=value` and `--flag` arguments; anything else is positional. */
export function parseArgs(argv: string[]): { flags: Map<string, string | true>; positional: string[] } {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (const arg of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    if (match?.[1]) {
      flags.set(match[1], match[2] ?? true);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

export interface Models {
  readonly tenants: Model<TenantDocument>;
  readonly accounts: Model<AccountDocument>;
  readonly posts: Model<PostDocument>;
}

export async function connect(): Promise<Models> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not set');
  }
  await mongoose.connect(uri);
  const models: Models = {
    tenants: mongoose.model(Tenant.name, TenantSchema) as unknown as Model<TenantDocument>,
    accounts: mongoose.model(Account.name, AccountSchema) as unknown as Model<AccountDocument>,
    posts: mongoose.model(Post.name, PostSchema) as unknown as Model<PostDocument>,
  };
  // The unique indexes are what prevent double posting; make sure they exist before any write.
  await Promise.all([models.tenants.createIndexes(), models.accounts.createIndexes(), models.posts.createIndexes()]);
  return models;
}

export async function run(main: () => Promise<void>): Promise<void> {
  loadEnv();
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

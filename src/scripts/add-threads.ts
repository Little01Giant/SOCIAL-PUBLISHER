/**
 * Adds a Threads account from a pasted token: the token is typed with hidden input, checked against /me and stored encrypted.
 *   npm run threads:add -- --tenant=hymd [--display-name="HYMD Threads"]
 */
import { createInterface } from 'node:readline';
import { spawnSync } from 'node:child_process';
import { parseArgs } from './common.js';

const { flags } = parseArgs(process.argv.slice(2));
const tenant = String(flags.get('tenant') ?? '');
if (!tenant) throw new Error('Missing --tenant=<slug>');

const token = await new Promise<string>((resolve) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput.bind(rl);
  process.stdout.write('Threads token (hidden): ');
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => undefined;
  rl.question('', (answer) => {
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = write;
    rl.close();
    process.stdout.write('\n');
    resolve(answer.trim());
  });
});

const res = await fetch(`https://graph.threads.net/v1.0/me?fields=id,username&access_token=${encodeURIComponent(token)}`);
const me = (await res.json()) as { id?: string; username?: string; error?: { message?: string } };
if (!me.id) throw new Error(`Token rejected: ${me.error?.message ?? res.status} (length ${token.length}, starts "${token.slice(0, 4)}")`);
console.log(`Threads user: @${me.username} (${me.id})`);

const out = spawnSync(
  process.execPath,
  ['dist/scripts/add-account.js', `--tenant=${tenant}`, '--platform=threads', `--external-id=${me.id}`, `--display-name=${String(flags.get('display-name') ?? `${tenant} Threads`)}`],
  { env: { ...process.env, ACCOUNT_TOKEN: token }, stdio: 'inherit' },
);
process.exit(out.status ?? 1);

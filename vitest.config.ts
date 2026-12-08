import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Integration specs start an in-memory MongoDB; the first run may need to unpack the binary.
  test: { globals: true, include: ['src/**/*.spec.ts'], testTimeout: 30_000, hookTimeout: 120_000 },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});

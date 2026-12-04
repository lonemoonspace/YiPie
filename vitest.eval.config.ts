import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// The citation evaluation (scripts/eval): real requests to a model service,
// so it is kept apart from the unit tests and run by hand with
// `npm run eval:citations`.
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ['scripts/eval/**/*.eval.ts'],
    environment: 'node',
    testTimeout: 60 * 60 * 1000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['api/**/*.test.ts', 'agents/**/*.test.ts'],
    globalSetup: './support/global-setup.ts',
    // 1つのサーバー・モックを共有するので直列で実行する
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000
  }
});

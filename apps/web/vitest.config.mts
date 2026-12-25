import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: { alias: { '~': import.meta.dirname } },
  test: { environment: 'jsdom', include: ['**/*.test.{ts,tsx}'] }
});

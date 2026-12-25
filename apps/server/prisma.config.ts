import dotenv from 'dotenv';
import path from 'path';
import { defineConfig } from 'prisma/config';

// 本番イメージには src が無いので、src/env.ts は使わずここで読み込む
dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
  quiet: true
});

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // generate だけなら接続先は不要なので、未設定でもエラーにしない
    url: process.env.DATABASE_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL
  }
});

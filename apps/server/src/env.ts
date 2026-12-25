import dotenv from 'dotenv';
import path from 'path';

// 開発時はリポジトリ直下の .env を使う。本番では環境変数がそのまま優先される
dotenv.config({
  path: path.resolve(__dirname, '../../../.env'),
  quiet: true
});

# knzklive2/e2e

サーバー・Web・配信エージェントを実際に起動して確認する E2E テストです。
Mastodon / Misskey / mycroblog、S3、SRS、GitHub などの外部サービスはローカルのモックに置き換えています。

| ディレクトリ | 内容                                              | 実行                              |
| ------------ | ------------------------------------------------- | --------------------------------- |
| `api/`       | サーバーの HTTP / WebSocket API                   | `yarn workspace e2e test:api`     |
| `agents/`    | push-serverless と video（ffmpeg に渡す引数など） | 同上                              |
| `browser/`   | Chromium での画面操作（視聴、コメント、配信など） | `yarn workspace e2e test:browser` |

## 準備

- PostgreSQL と Redis、openssl、redis-cli が必要です。既定の接続先は `support/config.ts` にあり、環境変数で変更できます。
- video は本番のコンテナと同じ `/home/node` に書き込みます。`sudo install -d -o "$USER" /home/node` などで、書き込めるようにしておいてください。
- **接続先のデータベース `knzklive_e2e` と Redis の DB 9 は、実行のたびに空にされます。**

```bash
yarn
NEXT_PUBLIC_SERVER_ENDPOINT=http://localhost:18080 yarn turbo:build
yarn workspace e2e playwright install chromium
```

コードを変更したら、テストの前にもう一度ビルドしてください。`test:api` と `test:browser` は同じポートを使うため、同時には実行できません。

## ffmpeg の引数が変わったとき

意図した変更であれば、スナップショットを更新します。

```bash
yarn workspace e2e test:api agents -u
```

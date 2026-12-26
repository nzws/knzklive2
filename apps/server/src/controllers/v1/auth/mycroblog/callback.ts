import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/mycroblog/callback/_domain@string';
import { STATE_PATTERN, frontendUrl } from '../../../../utils/constants';
import type { APIRoute } from '../../../../utils/types';
import { validateWithType } from '../../../../utils/validate';

type Params = Methods['get']['query'];

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    code: {
      type: 'string',
      minLength: 1,
      nullable: true
    },
    error: {
      type: 'string',
      nullable: true
    },
    iss: {
      type: 'string',
      nullable: true
    },
    state: {
      type: 'string',
      pattern: STATE_PATTERN
    }
  },
  required: ['state']
};

/**
 * フロントエンドへ移動するページを返す
 *
 * 認可画面の CSP (form-action) はこのサーバーまでしか許可していない。
 * フォームの送信後のリダイレクトにも適用されるので、302 で別のドメインへ移動するとブラウザに止められる
 */
const getRedirectPage = (params: Record<string, string>) => {
  const query = new URLSearchParams(params).toString().replace(/&/g, '&amp;');
  const url = `${frontendUrl}/auth/callback?${query}`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="0;url=${url}">
<title>KnzkLive</title>
</head>
<body><a href="${url}">Continue to KnzkLive</a></body>
</html>
`;
};

export const v1AuthMycroblogCallback: APIRoute<'domain', Params> = ctx => {
  const query = ctx.request.query;
  if (
    !validateWithType(schema, query) ||
    // 応答したサーバーの URL (RFC 9207)。必ず付いてくる
    query.iss !== `https://${ctx.params.domain}`
  ) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  ctx.type = 'html';
  ctx.set('Cache-Control', 'no-store');
  ctx.set('Referrer-Policy', 'no-referrer');
  ctx.set('Content-Security-Policy', "default-src 'none'");

  // code がないのは、認可画面でキャンセルした場合など。
  // ログインを始めたサーバーと一致するかをフロントエンドで確認する
  ctx.body = getRedirectPage(
    query.code
      ? {
          code: query.code,
          state: query.state,
          domain: ctx.params.domain || ''
        }
      : { error: 'access_denied' }
  );
};

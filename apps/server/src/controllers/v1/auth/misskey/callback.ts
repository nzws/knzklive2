import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/misskey/callback/_domain@string';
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

export const v1AuthMisskeyCallback: APIRoute<'domain', Params> = ctx => {
  const query = ctx.request.query;
  if (
    !validateWithType(schema, query) ||
    // 応答したサーバーの URL (RFC 9207)
    (query.iss && query.iss !== `https://${ctx.params.domain}`)
  ) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  if (!query.code) {
    // 認可画面でキャンセルした場合など
    ctx.redirect(`${frontendUrl}/auth/callback?error=access_denied`);
    return;
  }

  // ログインを始めたサーバーと一致するかをフロントエンドで確認する
  const params = new URLSearchParams({
    code: query.code,
    state: query.state,
    domain: ctx.params.domain || ''
  });

  ctx.redirect(`${frontendUrl}/auth/callback?${params.toString()}`);
};

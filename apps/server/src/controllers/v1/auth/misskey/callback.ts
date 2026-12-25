import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/misskey/callback/_domain@string';
import { STATE_PATTERN, frontendUrl } from '../../../../utils/constants';
import type { APIRoute } from '../../../../utils/types';
import { validateWithType } from '../../../../utils/validate';

type Params = Methods['get']['query'];

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    session: {
      type: 'string',
      minLength: 1
    },
    state: {
      type: 'string',
      pattern: STATE_PATTERN
    }
  },
  required: ['session', 'state'],
  additionalProperties: false
};

export const v1AuthMisskeyCallback: APIRoute<'domain', Params> = ctx => {
  const query = ctx.request.query;
  if (!validateWithType(schema, query)) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  // ログインを始めたサーバーと一致するかをフロントエンドで確認する
  const params = new URLSearchParams({
    code: query.session,
    state: query.state,
    domain: ctx.params.domain || ''
  });

  ctx.redirect(`${frontendUrl}/auth/callback?${params.toString()}`);
};

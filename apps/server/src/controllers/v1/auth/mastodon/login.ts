import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/mastodon/login';
import {
  AuthMastodon,
  UnsupportedServerError
} from '../../../../services/auth-providers/mastodon';
import { STATE_PATTERN, frontendUrl } from '../../../../utils/constants';
import type { APIRoute } from '../../../../utils/types';
import { validateWithType } from '../../../../utils/validate';

type Params = Methods['get']['query'];
type Response = Methods['get']['resBody'];

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    domain: {
      type: 'string',
      minLength: 1
    },
    state: {
      type: 'string',
      pattern: STATE_PATTERN
    }
  },
  required: ['domain', 'state'],
  additionalProperties: false
};

export const v1AuthMastodonLogin: APIRoute<
  never,
  Params,
  never,
  Response
> = async ctx => {
  const query = ctx.request.query;
  if (!validateWithType(schema, query)) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }

  let url: string;
  try {
    const provider = new AuthMastodon(query.domain);
    url = await provider.getAuthUrl(query.state);
  } catch (e) {
    console.warn(e);
    // 相手のサーバーが一時的に落ちているだけなら、対応していないとは言わない
    const error =
      e instanceof UnsupportedServerError
        ? 'unsupported_server'
        : 'server_not_found';
    ctx.redirect(`${frontendUrl}/auth/callback?error=${error}`);
    return;
  }

  ctx.redirect(url);
};

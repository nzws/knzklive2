import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/mycroblog/login';
import { AuthMycroblog } from '../../../../services/auth-providers/mycroblog';
import {
  CODE_CHALLENGE_PATTERN,
  STATE_PATTERN,
  frontendUrl
} from '../../../../utils/constants';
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
    },
    codeChallenge: {
      type: 'string',
      pattern: CODE_CHALLENGE_PATTERN
    }
  },
  required: ['domain', 'state', 'codeChallenge'],
  additionalProperties: false
};

export const v1AuthMycroblogLogin: APIRoute<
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

  const provider = new AuthMycroblog(query.domain);
  if (!(await provider.isSupported())) {
    ctx.redirect(`${frontendUrl}/auth/callback?error=unsupported_server`);
    return;
  }

  ctx.redirect(provider.getAuthUrl(query.state, query.codeChallenge));
};

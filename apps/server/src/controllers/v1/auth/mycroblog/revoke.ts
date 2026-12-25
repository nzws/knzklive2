import type { JSONSchemaType } from 'ajv';
import { Methods } from 'api-types/api/v1/auth/mycroblog/revoke';
import { UserToken } from '../../../../services/redis/user-token';
import { ProviderToken } from '../../../../services/redis/provider-token';
import { MycroblogSession } from '../../../../services/redis/mycroblog-session';
import type { APIRoute } from '../../../../utils/types';
import { validateWithType } from '../../../../utils/validate';

export type Params = Methods['post']['reqBody'];
export type Response = Methods['post']['resBody'];

const userToken = new UserToken();
const providerToken = new ProviderToken();

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    domain: {
      type: 'string',
      minLength: 1,
      nullable: true
    },
    mycroblogToken: {
      type: 'string',
      minLength: 1,
      nullable: true
    },
    liveToken: {
      type: 'string',
      minLength: 1,
      nullable: true
    }
  },
  additionalProperties: false
};

export const v1AuthMycroblogRevoke: APIRoute<
  never,
  never,
  Params,
  Response
> = async ctx => {
  if (!validateWithType(schema, ctx.request.body)) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_request'
    };
    return;
  }
  const query = ctx.request.body;

  if (query.domain && query.mycroblogToken) {
    try {
      await new MycroblogSession(query.domain).revoke(query.mycroblogToken);
    } catch (e) {
      console.warn(e);
    }
  }

  if (query.domain && query.mycroblogToken) {
    try {
      await providerToken.revoke(query.domain, query.mycroblogToken);
    } catch (e) {
      console.warn(e);
    }
  }

  if (query.liveToken) {
    try {
      await userToken.revoke(query.liveToken);
    } catch (e) {
      console.warn(e);
    }
  }

  ctx.body = {
    success: true
  };
};

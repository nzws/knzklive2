import type { JSONSchemaType } from 'ajv';
import type { Methods } from 'api-types/api/v1/auth/server';
import { detectServer } from '../../../services/auth-providers/detect';
import { checkRateLimit } from '../../../services/redis/rate-limit';
import { parseDomain } from '../../../utils/domain';
import { getIP } from '../../../utils/ip';
import type { APIRoute } from '../../../utils/types';
import { validateWithType } from '../../../utils/validate';

type Params = Methods['get']['query'];
type Response = Methods['get']['resBody'];

const schema: JSONSchemaType<Params> = {
  type: 'object',
  properties: {
    domain: {
      type: 'string',
      minLength: 1,
      maxLength: 500
    }
  },
  required: ['domain'],
  additionalProperties: false
};

/** ログイン画面へ移動する前に、ログインできるサーバーかを確認する */
export const getV1AuthServer: APIRoute<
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

  const domain = parseDomain(query.domain);
  if (!domain) {
    ctx.status = 400;
    ctx.body = {
      errorCode: 'invalid_domain'
    };
    return;
  }

  if (!(await checkRateLimit(`detectServer:${getIP(ctx)}`, 30, 60))) {
    ctx.status = 429;
    ctx.body = {
      errorCode: 'too_many_requests'
    };
    return;
  }

  const result = await detectServer(domain);
  if ('errorCode' in result) {
    ctx.status = 422;
  }
  ctx.body = result;
};

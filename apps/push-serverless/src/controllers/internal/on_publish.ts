import { Middleware } from 'koa';
import { SRSPublishCallback } from '../../types';
import { checkToken } from '../../utils/api';
import { Action } from '../../services/action';

export const apiInternalOnPublish: Middleware = async ctx => {
  const body = ctx.request.body as SRSPublishCallback;
  console.log('on_publish', body.client_id, body.stream?.split('_')[0]);
  if (body.action !== 'on_publish') {
    ctx.status = 400;
    ctx.body = {
      code: 400,
      message: 'Invalid action'
    };
    return;
  }

  const [LiveId, watchToken, ...rest] = body.stream.split('_');
  const liveId = parseInt(LiveId, 10);
  // todo: 仮
  const token = body.param.replace('?token=', '');
  if (!liveId || !token || rest.length) {
    ctx.status = 400;
    ctx.body = {
      code: 400,
      message: 'Invalid liveId or token'
    };
    return;
  }

  const endedCount = Action.getEndedCount(liveId);
  if (
    !(await checkToken(liveId, watchToken, token)) ||
    Action.getEndedCount(liveId) !== endedCount
  ) {
    ctx.status = 401;
    ctx.body = {
      code: 401,
      message: 'Invalid token'
    };
    return;
  }

  const isStarted = await Action.startStream(
    liveId,
    watchToken,
    body.client_id,
    body.stream_id
  );
  if (!isStarted) {
    ctx.status = 409;
    ctx.body = {
      code: 409,
      message: 'Stream was replaced or ended'
    };
    return;
  }

  ctx.status = 200;
  ctx.body = {
    code: 0,
    message: 'OK'
  };
};

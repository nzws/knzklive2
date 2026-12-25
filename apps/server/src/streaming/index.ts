import { Server } from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import { comments, lives } from '../models';
import { pubsub } from '../services/redis/pubsub/client';
import { getLiveUpdateKey } from '../services/redis/pubsub/keys';
import { UserToken } from '../services/redis/user-token';
import { jwtCommentViewer } from '../services/jwt';
import { LiveUpdateCommentCreated } from 'api-types/streaming/live-update';

const userToken = new UserToken();

const liveUpdateRegexp = /^\/websocket\/v1\/live\/(\d+)\/?$/;

// データベースの ID は 32bit 整数
const MAX_ID = 2 ** 31 - 1;

export class Streaming {
  constructor(server: Server) {
    const ws = new WebSocketServer({
      server
    });

    ws.on('connection', (socket, req) => {
      // 切断などのエラーはログに残す
      socket.on('error', e => console.warn('websocket error', e));

      this.handleConnection(socket, req.url || '').catch(e => {
        console.warn(e);
        socket.close();
      });
    });
  }

  private async handleConnection(socket: WebSocket, Url: string) {
    const url = new URL(Url, process.env.SERVER_ENDPOINT);

    const live = liveUpdateRegexp.exec(url.pathname);
    if (live) {
      const liveId = Number(live[1]);
      if (liveId > MAX_ID) {
        return this.closeConnection(socket, 'live_not_found');
      }

      return this.handleV1LiveUpdate(socket, liveId, url.searchParams);
    }

    return this.closeConnection(socket, 'invalid_path');
  }

  private async handleV1LiveUpdate(
    socket: WebSocket,
    liveId: number,
    params: URLSearchParams
  ) {
    const token = params.get('token');
    const commentAfter = Number(params.get('commentAfter') || 0);
    if (
      !Number.isInteger(commentAfter) ||
      commentAfter < 0 ||
      commentAfter > MAX_ID
    ) {
      return this.closeConnection(socket, 'invalid_comment_after');
    }
    const verifyAsViewer =
      token && (await jwtCommentViewer.verifyToken(token, liveId));

    if (!verifyAsViewer) {
      let userId: number | undefined;
      if (token) {
        userId = await userToken.get(token);
        if (!userId) {
          return this.closeConnection(socket, 'invalid_token');
        }
      }
      const live = await lives.get(liveId);
      if (!live) {
        return this.closeConnection(socket, 'live_not_found');
      }
      const isAccessible = await lives.isAccessibleInformationByUser(
        live,
        userId
      );
      if (!isAccessible) {
        return this.closeConnection(socket, 'forbidden_live');
      }
    }

    console.log('websocket connected', liveId);

    const recentComments = await comments.getComments(liveId, commentAfter);
    socket.send(
      JSON.stringify({
        type: 'comment:created',
        data: recentComments
          .map(comments.getPublic)
          .filter(item => item !== undefined)
      } satisfies LiveUpdateCommentCreated)
    );

    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    const handle = {
      event: getLiveUpdateKey(liveId),
      callback: (message: string) => {
        socket.send(message);
      }
    };

    socket.on('message', message => {
      // oxlint-disable-next-line typescript/no-base-to-string
      if (message.toString() === 'ping') {
        socket.send('pong');
      }
    });

    socket.once('close', () => {
      console.log('websocket closed');
      pubsub.off(handle);
    });

    await pubsub.on(handle);
  }

  private closeConnection(socket: WebSocket, error?: string) {
    if (error) {
      socket.send(JSON.stringify({ error }));
    }
    socket.close();
  }
}

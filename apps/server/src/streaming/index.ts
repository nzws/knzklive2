import { Server } from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import { comments, lives } from '../models';
import { pubsub } from '../services/redis/pubsub/client';
import { getLiveUpdateKey } from '../services/redis/pubsub/keys';
import { UserToken } from '../services/redis/user-token';
import { jwtCommentViewer } from '../services/jwt';
import {
  LiveUpdateCommentCreated,
  LiveUpdateMessage
} from 'api-types/streaming/live-update';

const userToken = new UserToken();

const liveUpdateRegexp = /^\/websocket\/v1\/live\/(\d+)\/?$/;

// データベースの ID は 32bit 整数
const MAX_ID = 2 ** 31 - 1;

// 受信するのは ping だけなので、大きなメッセージは受け付けない
const MAX_PAYLOAD = 1024;
// 受け取られないまま溜まったデータがこの量を超えたら切断する
const MAX_BUFFERED = 1024 * 1024;
const HEARTBEAT_INTERVAL = 30 * 1000;

export class Streaming {
  constructor(server: Server) {
    const ws = new WebSocketServer({
      server,
      maxPayload: MAX_PAYLOAD
    });

    const alive = new WeakSet<WebSocket>();
    const heartbeat = setInterval(() => {
      ws.clients.forEach(socket => {
        // 前回の確認に応答がなければ、相手がいなくなったとみなす
        if (!alive.delete(socket)) {
          socket.terminate();
          return;
        }
        socket.ping();
      });
    }, HEARTBEAT_INTERVAL);
    ws.on('close', () => clearInterval(heartbeat));

    ws.on('connection', (socket, req) => {
      alive.add(socket);
      socket.on('pong', () => alive.add(socket));

      // 切断などのエラーはログに残す
      socket.on('error', e => console.warn('websocket error', e));

      this.handleConnection(socket, req.url || '').catch(e => {
        console.warn(e);
        socket.close();
      });
    });
  }

  private async handleConnection(socket: WebSocket, Url: string) {
    const url = new URL(Url, 'http://localhost');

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
    let userId: number | undefined;
    let isStreamer = false;
    let isViewer = false;

    const initialize = async () => {
      isViewer =
        !!token && !!(await jwtCommentViewer.verifyToken(token, liveId));
      if (!isViewer) {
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
        isStreamer = live.userId === userId;
      }

      console.log('websocket connected', liveId);

      const recentComments = await comments.getComments(liveId, commentAfter);
      // 取得している間に公開範囲が変わっていないかを確認する
      if (
        !isViewer &&
        !isStreamer &&
        !(await this.checkAccessible(liveId, userId))
      ) {
        return this.closeConnection(socket, 'forbidden_live');
      }
      this.send(
        socket,
        JSON.stringify({
          type: 'comment:created',
          data: recentComments
            .map(comments.getPublic)
            .filter(item => item !== undefined)
        } satisfies LiveUpdateCommentCreated)
      );
    };

    const handleMessage = async (message: string) => {
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }
      const data = JSON.parse(message) as LiveUpdateMessage;

      // 非表示のコメントは配信者だけが確認できる
      if (data.type === 'comment:created' && !isStreamer) {
        const visible = data.data.filter(comment => !comment.isHidden);
        if (visible.length > 0) {
          this.send(socket, JSON.stringify({ ...data, data: visible }));
        }
        return;
      }

      // 公開範囲が変わったら、引き続き見られるかを確認する
      if (
        data.type === 'live:update' &&
        data.data.privacy !== 'Public' &&
        !isViewer &&
        !isStreamer &&
        !(await this.checkAccessible(liveId, userId))
      ) {
        this.closeConnection(socket, 'forbidden_live');
        return;
      }

      this.send(socket, message);
    };

    // 確認が終わる前に届いたものを先に送らないよう、1件ずつ順番に処理する
    let queue = Promise.resolve();
    const handle = {
      event: getLiveUpdateKey(liveId),
      callback: (message: string) => {
        queue = queue
          .then(() => handleMessage(message))
          .catch(e => {
            console.warn(e);
            socket.close();
          });
      },
      // 受け取れなかった通知があるので、つなぎ直してもらう
      onMissed: () => socket.close()
    };

    socket.on('message', message => {
      // oxlint-disable-next-line typescript/no-base-to-string
      if (message.toString() === 'ping') {
        this.send(socket, 'pong');
      }
    });

    socket.once('close', () => {
      console.log('websocket closed');
      pubsub.off(handle);
    });

    // 確認している間の変更も届くように、先に購読する
    queue = pubsub.on(handle).then(initialize);
    await queue;
  }

  private async checkAccessible(liveId: number, userId?: number) {
    const live = await lives.get(liveId);

    return !!live && lives.isAccessibleInformationByUser(live, userId);
  }

  private send(socket: WebSocket, message: string) {
    if (socket.bufferedAmount > MAX_BUFFERED) {
      socket.terminate();
      return;
    }

    socket.send(message);
  }

  private closeConnection(socket: WebSocket, error?: string) {
    if (error) {
      socket.send(JSON.stringify({ error }));
    }
    socket.close();
  }
}

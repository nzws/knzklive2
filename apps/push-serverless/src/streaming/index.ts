import { Server } from 'http';
import { WebSocketServer } from 'ws';
import WebSocket from 'ws';
import { Encoder } from '../services/encoder';
import { Readable } from 'stream';
import { checkToken } from '../utils/api';
import { ConnectionOrder } from '../utils/connection-order';
import { describeError, withoutQuery } from '../utils/redact';

const streamPushRegexp =
  /^\/api\/externals\/websocket\/v1\/stream-push\/(\d+)\/?$/;
const streamWatchRegexp =
  /^\/api\/externals\/websocket\/v1\/stream-watch\/(\d+)\/?$/;

// ブラウザーが1回に送る映像の上限
const MAX_PAYLOAD = 1024 * 1024 * 16;
// ffmpeg に渡す前に溜めておく映像の上限
const PUSH_BUFFER = 1024 * 1024 * 4;
// 映像が届かない、または受け取られないまま待つ時間
const IDLE_TIMEOUT = 60 * 1000;

export class Streaming {
  /** ブラウザーから配信中の接続 */
  private pushing = new Map<number, WebSocket>();
  private connections = new ConnectionOrder();

  constructor(server: Server) {
    const ws = new WebSocketServer({
      server,
      maxPayload: MAX_PAYLOAD
    });

    ws.on('connection', (socket, req) => {
      // 切断などのエラーはログに残す
      socket.on('error', e => console.warn('websocket error', e));

      void (async () => {
        try {
          console.log('websocket connected', withoutQuery(req.url || ''));

          if (req.url) {
            await this.handleConnection(socket, req.url);
          }
        } catch (e) {
          console.warn(describeError(e));
          socket.close();
        }
      })();
    });
  }

  private async handleConnection(socket: WebSocket, Url: string) {
    const url = new URL(Url, 'http://localhost');
    const watchToken = url.searchParams.get('watchToken') || undefined;
    const token = url.searchParams.get('token') || undefined;

    if (watchToken && !/^\w+$/.test(watchToken)) {
      return this.closeConnection(socket, 'invalid_token');
    }

    const streamPush = streamPushRegexp.exec(url.pathname);
    const streamWatch = streamWatchRegexp.exec(url.pathname);

    if (streamPush) {
      const liveId = Number(streamPush[1]);
      if (!token || !watchToken) {
        return this.closeConnection(socket, 'Token is required');
      }
      try {
        await this.handleV1Push(socket, liveId, watchToken, token);
        return;
      } catch (e) {
        console.error(e);
        return this.closeConnection(socket, 'An error occurred');
      }
    } else if (streamWatch) {
      const liveId = Number(streamWatch[1]);
      if (!token || !watchToken) {
        return this.closeConnection(socket, 'Token is required');
      }
      try {
        await this.handleV1Watch(socket, liveId, watchToken, token);
        return;
      } catch (e) {
        console.error(e);
        return this.closeConnection(socket, 'An error occurred');
      }
    }

    return this.closeConnection(socket, 'invalid_path');
  }

  private async handleV1Push(
    socket: WebSocket,
    liveId: number,
    watchToken: string,
    token: string
  ) {
    const order = this.connections.next();
    if (!(await checkToken(liveId, watchToken, token))) {
      return this.closeConnection(socket, 'invalid_token');
    }
    // 確認を待つ間に切断された場合
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    if (!this.connections.accept(liveId, order)) {
      return this.closeConnection(socket);
    }

    // つなぎ直した場合は、前の接続を閉じて置き換える
    this.pushing.get(liveId)?.close();
    this.pushing.set(liveId, socket);

    const encoder = new Encoder(liveId, watchToken, token);
    const stream = new Readable({
      highWaterMark: PUSH_BUFFER,
      read() {
        socket.resume();
      }
    });
    const idle = setTimeout(() => socket.terminate(), IDLE_TIMEOUT);

    console.log('websocket connected', liveId);

    socket.on('message', (data: WebSocket.Data) => {
      idle.refresh();
      if (data instanceof Buffer && !stream.push(data)) {
        // 変換が追いつくまで受信を止める
        socket.pause();
      }
    });

    socket.on('close', () => {
      console.log('websocket closed', liveId);
      clearTimeout(idle);
      if (this.pushing.get(liveId) === socket) {
        this.pushing.delete(liveId);
      }
      stream.destroy();
      void encoder.cleanup(false);
    });

    stream.on('end', () => {
      console.log('stream ended', liveId);
      socket.close();
    });

    const ffmpeg = encoder.publishToRtmp(stream);

    ffmpeg.on('error', (err: unknown) => {
      if (err instanceof Error && !err.message.includes('SIGKILL')) {
        this.closeConnection(socket, 'An error occurred in encoder');
      }
    });

    socket.send(JSON.stringify({ type: 'ready' }));
  }

  private async handleV1Watch(
    socket: WebSocket,
    liveId: number,
    watchToken: string,
    token: string
  ) {
    const url = `http://localhost:8080/streaming/live/${liveId}_${watchToken}.flv?token=${encodeURIComponent(token)}`;
    console.log('websocket connected', liveId);
    const abort = new AbortController();
    socket.once('close', () => abort.abort());
    const response = await fetch(url, { signal: abort.signal });

    if (!response.ok) {
      return this.closeConnection(
        socket,
        `Failed to connect: ${response.status}`
      );
    }

    const reader = response.body?.getReader();
    if (!reader) {
      return this.closeConnection(socket, 'Failed to get reader');
    }

    // 受け取られない状態が続いたら切断する
    const idle = setTimeout(() => socket.terminate(), IDLE_TIMEOUT);
    try {
      while (socket.readyState === WebSocket.OPEN) {
        idle.refresh();
        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        // 送り終えるまで次を読まない（視聴者の回線が遅くても、データを溜め込まない）
        await new Promise<void>((resolve, reject) =>
          socket.send(value, err => (err ? reject(err) : resolve()))
        );
      }
    } catch (e) {
      // 視聴者が切断した場合は、読み込みや送信が途中で終わる
      if (!abort.signal.aborted) {
        throw e;
      }
    } finally {
      clearTimeout(idle);
      abort.abort();
      socket.close();
    }

    console.log('websocket closed', liveId);
  }

  private closeConnection(socket: WebSocket, error?: string) {
    if (error) {
      socket.send(JSON.stringify({ error }));
    }
    socket.close();
  }
}

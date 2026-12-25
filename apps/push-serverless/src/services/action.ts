import {
  lives,
  rejectSession,
  sessions,
  waitForClosing
} from '../utils/sessions';
import { Encoder } from './encoder';
import { generateToken } from '../utils/token';
import { client, serverToken } from '../utils/api';
import { getStream } from './srs-api';
import { notifyStream } from './notify';
import { describeError } from '../utils/redact';

export class Action {
  /** 配信ごとの、終了の操作を受けた回数 */
  private static ended = new Map<number, number>();

  /** 認証を待つ間に配信が終了していないかを確かめるための値 */
  static getEndedCount(liveId: number) {
    return this.ended.get(liveId) ?? 0;
  }

  /** 開始できたら true。待つ間に別の接続に置き換わったか、終了していれば false */
  static async startStream(
    liveId: number,
    watchToken: string,
    clientId: string,
    streamId: string
  ) {
    if (sessions.has(liveId)) {
      void rejectSession(liveId);
    }

    const internalToken = generateToken();
    const encoder = new Encoder(liveId, watchToken, internalToken);

    const sendHeartbeat = async () => {
      const streamInfo = await getStream(streamId);
      if (sessions.get(liveId) !== session) {
        return;
      }
      const stats = streamInfo?.stream;
      if (!stats) {
        console.warn('stream not found', streamId, liveId);
        return;
      }

      void client.v1.internals.push.action.$post({
        body: {
          liveId,
          action: 'stream:heartbeat',
          serverToken,
          stats: stats
        }
      });
    };

    const heartbeatInterval = setInterval(
      () => void sendHeartbeat().catch(e => console.warn(describeError(e))),
      1000 * 15
    );

    // 同時に始まった配信どうしで上書きしないよう、待つ前に登録する
    const session = { clientId, encoder, internalToken, heartbeatInterval };
    sessions.set(liveId, session);
    await waitForClosing(liveId);
    if (sessions.get(liveId) !== session) {
      return false;
    }
    notifyStream(liveId, 'stream:start');

    setTimeout(() => {
      if (sessions.get(liveId) !== session) {
        return;
      }

      Promise.all([
        encoder.encodeToHighQualityHls(),
        encoder.encodeToLowQualityHls(),
        encoder.encodeToAudio(),
        sendHeartbeat()
      ]).catch(e => console.warn(describeError(e)));

      // this.startRecording(liveId);
    }, 500);

    return true;
  }

  /** つなぎ直した後に古い接続の終了通知が届いても、新しい配信は止めない */
  static async stopStream(liveId: number, clientId: string) {
    if (sessions.get(liveId)?.clientId !== clientId) {
      return;
    }

    await this.closeSession(liveId);
  }

  private static async closeSession(liveId: number) {
    const session = await rejectSession(liveId);
    // 待つ間に新しい配信が始まっていれば、そちらの状態を残す
    if (session && !sessions.has(liveId)) {
      notifyStream(liveId, 'stream:stop');
    }
  }

  static startLive(liveId: number, isRecording: boolean) {
    lives.set(liveId, {
      isRecording: isRecording,
      recordingSeconds: 0
    });
  }

  static async endLive(liveId: number) {
    lives.delete(liveId);
    this.ended.set(liveId, this.getEndedCount(liveId) + 1);
    await this.closeSession(liveId);
  }
}

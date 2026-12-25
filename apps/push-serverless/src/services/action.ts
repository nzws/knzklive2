import { lives, rejectSession, sessions } from '../utils/sessions';
import { Encoder } from './encoder';
import { generateToken } from '../utils/token';
import { client, serverToken } from '../utils/api';
import { getStream } from './srs-api';

export class Action {
  static async startStream(
    liveId: number,
    watchToken: string,
    clientId: string,
    streamId: string
  ) {
    const rejected = sessions.has(liveId) ? rejectSession(liveId) : undefined;

    const internalToken = generateToken();
    const encoder = new Encoder(liveId, watchToken, internalToken);

    const sendHeartbeat = async () => {
      const streamInfo = await getStream(streamId);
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
      () => void sendHeartbeat(),
      1000 * 15
    );

    // 同時に始まった配信どうしで上書きしないよう、待つ前に登録する
    const session = { clientId, encoder, internalToken, heartbeatInterval };
    sessions.set(liveId, session);
    await rejected;

    setTimeout(() => {
      if (sessions.get(liveId) !== session) {
        return;
      }

      void encoder.encodeToHighQualityHls();
      void encoder.encodeToLowQualityHls();
      void encoder.encodeToAudio();

      void sendHeartbeat();

      // this.startRecording(liveId);
    }, 500);
  }

  /** つなぎ直した後に古い接続の終了通知が届いても、新しい配信は止めない */
  static async stopStream(liveId: number, clientId: string) {
    if (sessions.get(liveId)?.clientId !== clientId) {
      return false;
    }

    await rejectSession(liveId);
    return true;
  }

  static startLive(liveId: number, isRecording: boolean) {
    lives.set(liveId, {
      isRecording: isRecording,
      recordingSeconds: 0
    });
  }

  static async endLive(liveId: number) {
    lives.delete(liveId);
    await rejectSession(liveId);
  }
}

import { Encoder } from '../services/encoder';
import { kickoffClient } from '../services/srs-api';
import { describeError } from './redact';

export const sessions = new Map<
  number,
  {
    clientId: string;
    encoder: Encoder;
    internalToken: string;
    heartbeatInterval?: NodeJS.Timeout;
  }
>();

export const lives = new Map<
  number,
  {
    isRecording: boolean;
    recordingSeconds: number;
    lastRecordStartAt?: number;
  }
>();

/** 配信ごとの、進行中の後片付け */
const closing = new Map<number, Promise<unknown>>();

/** 前の接続の後片付けがすべて終わるまで待つ */
export const waitForClosing = async (liveId: number) => {
  // 待つ間に別の接続の後片付けが始まることもある
  while (closing.has(liveId)) {
    await closing.get(liveId);
  }
};

export const isServerIdling = () => {
  console.log('sessions', sessions.size, 'lives', lives.size);
  return sessions.size === 0 && lives.size === 0 && closing.size === 0;
};

export const rejectSession = async (liveId: number) => {
  const session = sessions.get(liveId);
  if (!session) {
    console.warn('session not found', liveId);
    return;
  }
  // 待っている間に始まった配信を消さないよう、先に取り除く
  sessions.delete(liveId);

  if (session.heartbeatInterval) {
    clearInterval(session.heartbeatInterval);
  }

  const current = Promise.all([
    // 出力先は次の配信でも使うので、消し終わるまで待つ
    closing.get(liveId),
    session.encoder
      .cleanup()
      .catch(e => console.warn('cleanup error', liveId, describeError(e))),
    kickoffClient(session.clientId).catch(e =>
      console.warn('kickoff client failed', e)
    )
  ]);
  closing.set(liveId, current);
  await current;
  if (closing.get(liveId) === current) {
    closing.delete(liveId);
  }

  return session;
};

import { client, serverToken } from '../utils/api';

const MAX_ATTEMPTS = 3;

const queues = new Map<number, Promise<void>>();

/** 送信中、または再送を待っている通知があるか */
export const isNotifying = () => queues.size > 0;

const send = async (liveId: number, action: 'stream:start' | 'stream:stop') => {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.v1.internals.push.action.$post({
        body: { liveId, action, serverToken }
      });
      return;
    } catch (e) {
      console.warn('failed to notify', liveId, action, attempt, e);
      if (attempt >= MAX_ATTEMPTS) {
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
};

/** 配信の開始と終了を、起きた順番のまま server に伝える */
export const notifyStream = (
  liveId: number,
  action: 'stream:start' | 'stream:stop'
) => {
  const queue = (queues.get(liveId) ?? Promise.resolve()).then(() =>
    send(liveId, action)
  );
  queues.set(liveId, queue);
  void queue.then(() => {
    if (queues.get(liveId) === queue) {
      queues.delete(liveId);
    }
  });
};

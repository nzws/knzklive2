import { HTTPError } from '@aspida/fetch';
import { describeError } from './redact';

const MAX_DELAY = 30 * 1000;
const RETRY_DURATION = 10 * 60 * 1000;

/** 通知を配信ごとに起きた順番で送り、相手が止まっている間は送り直す */
export class DeliveryQueue {
  private queues = new Map<number, Promise<void>>();

  /** 送信中、または再送を待っている通知があるか */
  get isActive() {
    return this.queues.size > 0;
  }

  add(liveId: number, send: () => Promise<unknown>) {
    const queue = (this.queues.get(liveId) ?? Promise.resolve()).then(() =>
      this.deliver(liveId, send)
    );
    this.queues.set(liveId, queue);
    void queue.then(() => {
      if (this.queues.get(liveId) === queue) {
        this.queues.delete(liveId);
      }
    });
  }

  private async deliver(liveId: number, send: () => Promise<unknown>) {
    const startedAt = Date.now();

    for (let delay = 1000; ; delay = Math.min(delay * 2, MAX_DELAY)) {
      try {
        await send();
        return;
      } catch (e) {
        console.warn('failed to notify', liveId, describeError(e));
        // 内容が受け付けられなかったものは、送り直しても変わらない
        const isRejected = e instanceof HTTPError && e.response.status < 500;
        if (isRejected || Date.now() - startedAt > RETRY_DURATION) {
          return;
        }
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
}

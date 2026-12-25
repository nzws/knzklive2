import Redis from 'ioredis';
import { redisUrl, family } from '../_client';

const pubClient = new Redis(redisUrl, {
  family
});
const subClient = new Redis(redisUrl, {
  family
});

type Cb = {
  event: string;
  callback: (message: string) => void;
};

class PubSub {
  private callbacks = new Map<string, Set<Cb>>();

  constructor() {
    subClient.on('message', (channel: string, message: string) => {
      this.callbacks.get(channel)?.forEach(cb => cb.callback(message));
    });
  }

  publish(channel: string, message: string) {
    return pubClient.publish(channel, message);
  }

  async on(data: Cb) {
    // 購読を待つ間に off されても残らないよう、先に登録する
    const current = this.callbacks.get(data.event);
    if (current) {
      current.add(data);
      return;
    }

    this.callbacks.set(data.event, new Set([data]));
    await subClient.subscribe(data.event);
  }

  off(data: Cb) {
    const current = this.callbacks.get(data.event);
    if (!current?.delete(data) || current.size > 0) {
      return;
    }

    this.callbacks.delete(data.event);
    subClient.unsubscribe(data.event).catch(e => console.warn(e));
  }
}

export const pubsub = new PubSub();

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
  /** 接続が切れて、その間の通知を受け取れなかったとき */
  onMissed?: () => void;
};

type Channel = {
  callbacks: Set<Cb>;
  subscribed: Promise<unknown>;
};

class PubSub {
  private channels = new Map<string, Channel>();

  constructor() {
    subClient.on('message', (channel: string, message: string) => {
      this.channels.get(channel)?.callbacks.forEach(cb => cb.callback(message));
    });

    let isReconnect = false;
    subClient.on('ready', () => {
      if (isReconnect) {
        this.channels.forEach(({ callbacks }) =>
          callbacks.forEach(cb => cb.onMissed?.())
        );
      }
      isReconnect = true;
    });
  }

  publish(channel: string, message: string) {
    return pubClient.publish(channel, message);
  }

  async on(data: Cb) {
    // 購読を待つ間に off されても残らないよう、先に登録する
    let channel = this.channels.get(data.event);
    if (channel) {
      channel.callbacks.add(data);
    } else {
      channel = {
        callbacks: new Set([data]),
        subscribed: subClient.subscribe(data.event)
      };
      this.channels.set(data.event, channel);
    }

    try {
      await channel.subscribed;
    } catch (e) {
      // 次に購読するときにやり直せるようにする
      if (this.channels.get(data.event) === channel) {
        this.channels.delete(data.event);
      }
      throw e;
    }
  }

  off(data: Cb) {
    const channel = this.channels.get(data.event);
    if (!channel?.callbacks.delete(data) || channel.callbacks.size > 0) {
      return;
    }

    this.channels.delete(data.event);
    subClient.unsubscribe(data.event).catch(e => console.warn(e));
  }
}

export const pubsub = new PubSub();

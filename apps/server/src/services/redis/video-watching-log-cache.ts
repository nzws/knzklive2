import { redis } from './_client';

// 動画の視聴ログのキャッシュ
// hash key: recordingId / field: ip / value: 最初と最後に再生していた時刻

type VideoWatchingLog = {
  first: number;
  last: number;
};

const ACTIVE_IDS_KEY = 'videoWatching:ids';
// 毎日データベースに集計する
const EXPIRE = 60 * 60 * 24 * 2;
// 1本あたりに記録する視聴者数の上限
const MAX_VIEWERS = 50000;

export class VideoWatchingLogCache {
  private readonly key: string;

  constructor(private liveId: number) {
    this.key = `videoWatching:${liveId}`;
  }

  async getActiveCount(accurate = false) {
    if (!accurate) {
      return redis.hlen(this.key);
    }

    // 最初と最後が10秒以上離れていれば見たとみなす
    const logs = await redis.hvals(this.key);
    return logs
      .map(log => JSON.parse(log) as VideoWatchingLog)
      .filter(({ first, last }) => last - first > 10000).length;
  }

  async cleanupAll() {
    await redis.multi().del(this.key).srem(ACTIVE_IDS_KEY, this.liveId).exec();
  }

  async insert(ip: string) {
    const now = Date.now();
    const log: VideoWatchingLog = { first: now, last: now };
    let current = await redis.hget(this.key, ip);
    if (!current) {
      if ((await redis.hlen(this.key)) >= MAX_VIEWERS) {
        return;
      }

      // 同時に届いた場合は、先に記録された時刻を使う
      await redis.hsetnx(this.key, ip, JSON.stringify(log));
      current = await redis.hget(this.key, ip);
    }
    if (current) {
      log.first = (JSON.parse(current) as VideoWatchingLog).first;
    }

    await redis
      .multi()
      .hset(this.key, ip, JSON.stringify(log))
      .expire(this.key, EXPIRE)
      .sadd(ACTIVE_IDS_KEY, this.liveId)
      .exec();
  }

  static async getAllActiveLiveIds() {
    const ids = await redis.smembers(ACTIVE_IDS_KEY);

    return ids.map(id => parseInt(id, 10));
  }
}

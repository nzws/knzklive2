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
    await redis.del(this.key);
    await redis.srem(ACTIVE_IDS_KEY, this.liveId);
  }

  async insert(ip: string) {
    const now = Date.now();
    const current = await redis.hget(this.key, ip);
    if (!current && (await redis.hlen(this.key)) >= MAX_VIEWERS) {
      return;
    }

    const first = current
      ? (JSON.parse(current) as VideoWatchingLog).first
      : now;

    await redis.hset(
      this.key,
      ip,
      JSON.stringify({ first, last: now } satisfies VideoWatchingLog)
    );
    await redis.expire(this.key, EXPIRE);
    await redis.sadd(ACTIVE_IDS_KEY, this.liveId);
  }

  static async getAllActiveLiveIds() {
    const ids = await redis.smembers(ACTIVE_IDS_KEY);

    return ids.map(id => parseInt(id, 10));
  }
}

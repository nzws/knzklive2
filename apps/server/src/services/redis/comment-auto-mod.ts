import { CommentAutoModPrivate } from 'api-types/common/types';
import { commentAutoMods } from '../../models';
import { redis } from './_client';

// CommentAutoMod cache
// CommentAutoModPrivate[] の JSON（途中の状態が読まれないように、まとめて1つの値にする）

const EXPIRE = 60 * 60 * 24;

export class CommentAutoModCache {
  private readonly key: string;

  constructor(private tenantId: number) {
    this.key = `commentAutoModRules:${tenantId}`;
  }

  async get(): Promise<CommentAutoModPrivate[]> {
    const cache = await redis.get(this.key);
    if (!cache) {
      const list = await this.getList();
      // 読み込んでいる間にルールが変わっていたら、新しい方を残す
      await redis.set(this.key, JSON.stringify(list), 'EX', EXPIRE, 'NX');
      return list;
    }

    return JSON.parse(cache) as CommentAutoModPrivate[];
  }

  async updateCache() {
    console.log(`[CommentAutoMod] updateCache(${this.tenantId})`);

    const list = await this.getList();
    await redis.set(this.key, JSON.stringify(list), 'EX', EXPIRE);
  }

  private async getList() {
    return (await commentAutoMods.getList(this.tenantId)).map(x =>
      commentAutoMods.getPrivate(x)
    );
  }
}

import { CommentAutoModPrivate } from 'api-types/common/types';
import { commentAutoMods } from '../../models';
import { redis } from './_client';

// CommentAutoMod cache
// CommentAutoModPrivate[] の JSON（途中の状態が読まれないように、まとめて1つの値にする）

export class CommentAutoModCache {
  private readonly key: string;

  constructor(private tenantId: number) {
    this.key = `commentAutoModRules:${tenantId}`;
  }

  async get(): Promise<CommentAutoModPrivate[]> {
    const cache = await redis.get(this.key);
    if (!cache) {
      return this.updateCache();
    }

    return JSON.parse(cache) as CommentAutoModPrivate[];
  }

  async updateCache() {
    console.log(`[CommentAutoMod] updateCache(${this.tenantId})`);

    const list = (await commentAutoMods.getList(this.tenantId)).map(x =>
      commentAutoMods.getPrivate(x)
    );
    await redis.set(this.key, JSON.stringify(list), 'EX', 60 * 60 * 24);

    return list;
  }
}

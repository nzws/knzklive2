import crypto from 'crypto';
import { redis } from './_client';

const tokenExpire = 60 * 60 * 24 * 180;

// ログイン時に Mastodon / Misskey から受け取ったトークンの持ち主
// トークンそのものは保存しない
export class ProviderToken {
  async save(domain: string, token: string, userId: number) {
    await redis.set(this.getKey(domain, token), userId, 'EX', tokenExpire);
  }

  async getUserId(domain: string, token: string) {
    const key = this.getKey(domain, token);
    const userId = await redis.get(key);
    if (!userId) {
      return;
    }

    void redis.expire(key, tokenExpire);
    return parseInt(userId, 10);
  }

  async revoke(domain: string, token: string) {
    await redis.del(this.getKey(domain, token));
  }

  private getKey(domain: string, token: string) {
    const hash = crypto
      .createHash('sha256')
      .update(`${domain.toLowerCase()}:${token}`)
      .digest('hex');

    return `providerToken:${hash}`;
  }
}

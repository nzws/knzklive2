import crypto from 'crypto';
import { setTimeout as sleep } from 'timers/promises';
import {
  AuthMycroblog,
  MycroblogTokens,
  ReauthorizationRequiredError
} from '../auth-providers/mycroblog';
import { redis } from './_client';

// リフレッシュトークンの期限と同じ
const sessionExpire = 60 * 60 * 24 * 30;
// 更新の通信が時間切れになるより長くする
const lockExpire = 30;
const margin = 60 * 1000;

/**
 * mycroblog のアクセストークンは1時間で切れ、更新のたびに別のものになるので、サーバー側で持つ。
 *
 * 利用者には代わりの鍵を渡し、トークンはその鍵で暗号化して保存する。
 * 鍵そのものは保存しないので、保存されたデータだけではトークンを取り出せない
 */
export class MycroblogSession {
  private readonly auth: AuthMycroblog;

  constructor(private readonly domain: string) {
    this.auth = new AuthMycroblog(domain);
  }

  async create(tokens: MycroblogTokens) {
    const secret = crypto.randomBytes(48).toString('hex');
    await redis.set(
      this.getKey(secret),
      this.encrypt(secret, tokens),
      'EX',
      sessionExpire
    );

    return secret;
  }

  /** 期限が近ければ更新してから返す */
  async getAccessToken(secret: string): Promise<string> {
    const lock = `${this.getKey(secret)}:lock`;

    for (let i = 0; i < 60; i++) {
      const tokens = await this.load(secret);
      if (tokens.expiresAt - margin > Date.now()) {
        return tokens.accessToken;
      }

      // 古いリフレッシュトークンを使うと連携ごと取り消されるので、同時に更新しない
      if (await redis.set(lock, '1', 'EX', lockExpire, 'NX')) {
        try {
          return await this.refresh(secret);
        } finally {
          await redis.del(lock);
        }
      }
      await sleep(250);
    }

    throw new Error('Timed out while waiting for the token to be refreshed');
  }

  async revoke(secret: string) {
    // 更新と重なっても、どちらかが最後のトークンを取り消せるように、読み込みと削除を同時に行う
    const key = this.getKey(secret);
    const [[, data] = []] =
      (await redis.multi().get(key).del(key).exec()) || [];
    if (typeof data !== 'string') {
      return;
    }

    await this.auth.revokeToken(this.decrypt(secret, data).refreshToken);
  }

  private async refresh(secret: string) {
    // 待っている間に、ほかのリクエストが更新を終えたかもしれない
    const current = await this.load(secret);
    if (current.expiresAt - margin > Date.now()) {
      return current.accessToken;
    }

    try {
      const tokens = await this.auth.refreshTokens(current.refreshToken);
      const saved = await redis.set(
        this.getKey(secret),
        this.encrypt(secret, tokens),
        'EX',
        sessionExpire,
        'XX'
      );
      if (!saved) {
        // 更新中にログアウトしたので、新しいトークンも取り消す
        await this.auth.revokeToken(tokens.refreshToken);
        throw new ReauthorizationRequiredError();
      }

      return tokens.accessToken;
    } catch (e) {
      if (e instanceof ReauthorizationRequiredError) {
        await redis.del(this.getKey(secret));
      }
      throw e;
    }
  }

  private async load(secret: string) {
    const data = await redis.get(this.getKey(secret));
    if (!data) {
      throw new ReauthorizationRequiredError();
    }

    return this.decrypt(secret, data);
  }

  private getKey(secret: string) {
    const hash = crypto
      .createHash('sha256')
      .update(`${this.domain.toLowerCase()}:${secret}`)
      .digest('hex');

    return `mycroblogSession:${hash}`;
  }

  private getEncryptionKey(secret: string) {
    return Buffer.from(
      crypto.hkdfSync('sha256', secret, '', 'mycroblogSession', 32)
    );
  }

  private encrypt(secret: string, tokens: MycroblogTokens) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(
      'aes-256-gcm',
      this.getEncryptionKey(secret),
      iv
    );
    const data = Buffer.concat([
      cipher.update(JSON.stringify(tokens)),
      cipher.final()
    ]);

    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  private decrypt(secret: string, value: string) {
    const data = Buffer.from(value, 'base64');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.getEncryptionKey(secret),
      data.subarray(0, 12)
    );
    decipher.setAuthTag(data.subarray(12, 28));

    return JSON.parse(
      Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final()
      ]).toString()
    ) as MycroblogTokens;
  }
}

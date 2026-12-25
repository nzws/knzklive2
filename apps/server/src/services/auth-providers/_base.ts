import isValidDomain from 'is-valid-domain';
import type { RequestInit } from 'undici';
import { externalFetch } from '../../utils/external-fetch';
import { isValidAccount } from '../../utils/account';

export type ExternalUser = {
  account: string; // 全プラットフォームの中でユニークになる ID (e.g. nzws@don.nzws.me, nzws_me@twitter.com)
  displayName?: string;
  avatarUrl?: string;
  url?: string;
};

export interface RelationData {
  following: boolean;
  follower: boolean;
}

const endpoint = process.env.SERVER_ENDPOINT || '';

export abstract class AuthProvider {
  // どのサーバーからの応答か区別できるように、サーバーごとに異なる URL にする
  protected readonly redirectUrl: string;
  protected readonly domain: string;

  constructor(type: string, domain: string) {
    this.domain = domain.toLowerCase();
    if (!isValidDomain(this.domain)) {
      throw new Error('Invalid domain');
    }

    this.redirectUrl = `${endpoint}/v1/auth/${type}/callback/${this.domain}`;
  }

  protected async request(path: string, init: RequestInit) {
    const url = `https://${this.domain}${path}`;
    const response = await externalFetch(url, init);
    console.log(`[${this.constructor.name}]`, url, response.status);

    return response;
  }

  protected getAccount(username: string): string {
    const account = `${username}@${this.domain}`.toLowerCase();
    if (!isValidAccount(account)) {
      throw new Error('Invalid username');
    }

    return account;
  }

  protected objToQueryString(obj: Record<string, string>): string {
    return new URLSearchParams(obj).toString();
  }

  abstract getAuthUrl(state: string): Promise<string>;

  abstract getToken(code: string): Promise<string>;

  abstract getUser(token: string): Promise<ExternalUser>;

  abstract getInternalUserIdFromAcct(
    token: string,
    acct: string
  ): Promise<string>;

  // targetId はサーバー内の採番された id なので、getInternalUserIdFromAcct で変換する必要がある
  abstract getRelation(token: string, targetId: string): Promise<RelationData>;
}

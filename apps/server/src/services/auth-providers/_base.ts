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

type OAuthMetadata = {
  authorization_endpoint?: string;
  token_endpoint?: string;
  code_challenge_methods_supported?: string[];
  client_id_metadata_document_supported?: boolean;
};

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
    const url = this.getUrl(path);
    const response = await externalFetch(url, init);
    console.log(`[${this.constructor.name}]`, url, response.status);

    return response;
  }

  protected getUrl(path: string): string {
    return `https://${this.domain}${path}`;
  }

  /** PKCE を使う OAuth に対応していれば、その情報を返す (RFC 8414) */
  protected async getOAuthMetadata(): Promise<OAuthMetadata | undefined> {
    try {
      const response = await this.request(
        '/.well-known/oauth-authorization-server',
        { method: 'GET' }
      );
      if (!response.ok) {
        return undefined;
      }
      const body = response.json() as OAuthMetadata | null;

      return body?.authorization_endpoint === this.getUrl('/oauth/authorize') &&
        body.token_endpoint === this.getUrl('/oauth/token') &&
        body.code_challenge_methods_supported?.includes('S256')
        ? body
        : undefined;
    } catch (e) {
      console.warn(e);
      return undefined;
    }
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

  abstract getUser(token: string): Promise<ExternalUser>;

  abstract getInternalUserIdFromAcct(
    token: string,
    acct: string
  ): Promise<string>;

  // targetId はサーバー内の採番された id なので、getInternalUserIdFromAcct で変換する必要がある
  abstract getRelation(token: string, targetId: string): Promise<RelationData>;
}

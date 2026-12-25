import { frontendUrl } from '../../utils/constants';
import { AuthProvider, ExternalUser, RelationData } from './_base';

export type MycroblogTokens = {
  accessToken: string;
  refreshToken: string;
  /** アクセストークンの期限（ミリ秒） */
  expiresAt: number;
};

type OauthToken = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
};

type Account = {
  id?: string;
  username?: string;
  display_name?: string;
  avatar?: { small?: { url?: string } };
  url?: string;
};

type Relationships = {
  items?: { id: string; following?: boolean; followed_by?: boolean }[];
};

// 権限が足りないと項目ごと返ってこないので、フォロー関係の確認には read:follows が必要
const scopes = ['read:follows', 'read:accounts', 'write:statuses'];

const endpoint = process.env.SERVER_ENDPOINT || '';

/** 連携が取り消されたか期限が切れたので、ログインし直す必要がある */
export class ReauthorizationRequiredError extends Error {}

// docs: https://mycroblog.dev/latest/developers/authentication/
// Mastodon の API とは互換性がない
export class AuthMycroblog extends AuthProvider {
  // アプリの登録はなく、アプリの情報を載せた JSON の URL がそのまま ID になる
  private readonly clientId: string;

  constructor(domain: string) {
    super('mycroblog', domain);
    this.clientId = `${endpoint}/v1/auth/mycroblog/client/${this.domain}`;
  }

  getClientMetadata() {
    return {
      client_id: this.clientId,
      client_name: 'KnzkLive2',
      client_uri: frontendUrl,
      logo_uri: `${frontendUrl}/static/surprized_knzk.png`,
      redirect_uris: [this.redirectUrl],
      scope: scopes.join(' '),
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    };
  }

  /** 登録なしのアプリからのログインは、サーバーの管理者が止めていることがある */
  async isSupported(): Promise<boolean> {
    const metadata = await this.getOAuthMetadata();

    return metadata?.client_id_metadata_document_supported === true;
  }

  getAuthUrl(state: string, codeChallenge: string): string {
    const query = this.objToQueryString({
      response_type: 'code',
      client_id: this.clientId,
      redirect_uri: this.redirectUrl,
      scope: scopes.join(' '),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256'
    });

    return `${this.getUrl('/oauth/authorize')}?${query}`;
  }

  getTokens(code: string, codeVerifier: string): Promise<MycroblogTokens> {
    return this.requestTokens({
      grant_type: 'authorization_code',
      redirect_uri: this.redirectUrl,
      code,
      code_verifier: codeVerifier
    });
  }

  /** 使ったリフレッシュトークンは無効になるので、必ず新しいものを保存する */
  refreshTokens(refreshToken: string): Promise<MycroblogTokens> {
    return this.requestTokens({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    });
  }

  async revokeToken(token: string): Promise<void> {
    await this.request('/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: this.objToQueryString({ client_id: this.clientId, token })
    });
  }

  async getUser(token: string): Promise<ExternalUser> {
    const body = await this.get<Account>(
      '/api/v1/accounts/verify_credentials',
      token
    );
    if (!body.username) {
      throw new Error('Failed to get user');
    }

    return {
      account: this.getAccount(body.username),
      displayName: body.display_name || undefined,
      avatarUrl: body.avatar?.small?.url,
      url: body.url
    };
  }

  async getInternalUserIdFromAcct(
    token: string,
    acct: string
  ): Promise<string> {
    const [username, host] = acct.split('@');
    const query = this.objToQueryString({
      acct: host === this.domain ? username : acct
    });
    const body = await this.get<Account>(
      `/api/v1/accounts/lookup?${query}`,
      token
    );
    if (!body.id) {
      throw new Error('Failed to get user');
    }

    return body.id;
  }

  async getRelation(token: string, targetId: string): Promise<RelationData> {
    const query = this.objToQueryString({ id: targetId });
    const body = await this.get<Relationships>(
      `/api/v1/accounts/relationships?${query}`,
      token
    );
    const relation = body.items?.find(({ id }) => id === targetId);
    if (!relation) {
      throw new Error('Failed to get relation');
    }

    return {
      following: relation.following === true,
      follower: relation.followed_by === true
    };
  }

  async createStatus(
    token: string,
    text: string,
    visibility: 'public' | 'unlisted'
  ): Promise<void> {
    const response = await this.request('/api/v1/statuses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text, visibility })
    });
    this.checkResponse(response);
  }

  private async get<T>(path: string, token: string): Promise<T> {
    const response = await this.request(path, {
      headers: { Authorization: `Bearer ${token}` },
      method: 'GET'
    });
    this.checkResponse(response);

    return (response.json() || {}) as T;
  }

  private checkResponse({ ok, status }: { ok: boolean; status: number }) {
    if (status === 401) {
      throw new ReauthorizationRequiredError();
    }
    if (!ok) {
      throw new Error(`Unexpected response: ${status}`);
    }
  }

  private async requestTokens(
    params: Record<string, string>
  ): Promise<MycroblogTokens> {
    const response = await this.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: this.objToQueryString({ ...params, client_id: this.clientId })
    });
    const body = (response.json() || {}) as OauthToken;

    if (body.error === 'invalid_grant') {
      throw new ReauthorizationRequiredError();
    }
    if (
      !response.ok ||
      !body.access_token ||
      !body.refresh_token ||
      !body.expires_in
    ) {
      throw new Error('Failed to get token');
    }

    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: Date.now() + body.expires_in * 1000
    };
  }
}

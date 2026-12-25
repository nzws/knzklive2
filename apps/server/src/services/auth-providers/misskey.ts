import { frontendUrl } from '../../utils/constants';
import { AuthProvider, ExternalUser, RelationData } from './_base';

type MisskeyApiError = {
  error: unknown;
};

type MisskeyOauthMetadata = {
  authorization_endpoint?: string;
  token_endpoint?: string;
  code_challenge_methods_supported?: string[];
};

type MisskeyOauthToken = {
  access_token?: string;
};

type MisskeyApiAccount = {
  id: string;
  username: string;
  name: string;
  avatarUrl: string;
};

// https://github.com/misskey-dev/misskey/blob/26068a3a8ffcd6cc787ff7fe15ccdd4a4bf0ae32/packages/backend/src/server/api/endpoints/users/relation.ts
type MisskeyApiUsersRelation = {
  id: string;
  isFollowing: boolean;
  isFollowed: boolean;
};

// https://misskey-hub.net/docs/api/permission.html
const scopes = ['read:following', 'read:account', 'write:notes'];

const endpoint = process.env.SERVER_ENDPOINT || '';

// docs: https://misskey-hub.net/docs/for-developers/api/token/oauth/
// OAuth に対応しているのは Misskey 2023.9.0 以降
export class AuthMisskey extends AuthProvider {
  // アプリの登録はなく、アプリの情報を載せたページの URL がそのまま ID になる
  private readonly clientId: string;

  constructor(domain: string) {
    super('misskey', domain);
    this.clientId = `${endpoint}/v1/auth/misskey/client/${this.domain}`;
  }

  /** Misskey が認可画面を出す前に読み取るページ */
  getClientPage(): string {
    return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>KnzkLive2</title>
    <link rel="redirect_uri" href="${this.redirectUrl}">
  </head>
  <body>
    <div class="h-app">
      <img class="u-logo" src="${frontendUrl}/static/surprized_knzk.png" alt="">
      <a class="u-url p-name" href="${this.clientId}">KnzkLive2</a>
    </div>
  </body>
</html>
`;
  }

  async isSupported(): Promise<boolean> {
    try {
      const response = await this.request(
        '/.well-known/oauth-authorization-server',
        { method: 'GET' }
      );
      if (!response.ok) {
        return false;
      }
      const body = response.json() as MisskeyOauthMetadata | null;

      return (
        body?.authorization_endpoint === this.getUrl('/oauth/authorize') &&
        body.token_endpoint === this.getUrl('/oauth/token') &&
        !!body.code_challenge_methods_supported?.includes('S256')
      );
    } catch (e) {
      console.warn(e);
      return false;
    }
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

  async getToken(code: string, codeVerifier: string): Promise<string> {
    const response = await this.request('/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: this.objToQueryString({
        grant_type: 'authorization_code',
        client_id: this.clientId,
        redirect_uri: this.redirectUrl,
        code,
        code_verifier: codeVerifier
      })
    });
    const body = response.json() as MisskeyOauthToken | MisskeyApiError;

    if (!response.ok || 'error' in body || !body.access_token) {
      throw new Error('Failed to get token');
    }

    return body.access_token;
  }

  async getUser(token: string): Promise<ExternalUser> {
    const response = await this.request(`/api/i`, {
      method: 'POST',
      body: JSON.stringify({
        i: token
      }),
      headers: {
        'Content-Type': 'application/json'
      }
    });
    const body = response.json() as MisskeyApiAccount | MisskeyApiError;
    if (!response.ok || 'error' in body || !body.username) {
      console.warn(body);
      throw new Error('Failed to get user');
    }

    return {
      account: this.getAccount(body.username),
      displayName: body.name,
      avatarUrl: body.avatarUrl,
      // fixme: なんか知らんけど Misskey API 上で分からない
      url: `https://${this.domain}/@${body.username}`
    };
  }

  async revokeToken(): Promise<void> {
    // :shrug:
  }

  async getInternalUserIdFromAcct(
    token: string,
    acct: string
  ): Promise<string> {
    const [username, host] = acct.split('@');
    if (!host || !username) {
      throw new Error('Invalid acct');
    }

    const response = await this.request(`/api/users/show`, {
      method: 'POST',
      body: JSON.stringify({
        i: token,
        username,
        host
      }),
      headers: {
        'Content-Type': 'application/json'
      }
    });
    const body = response.json() as MisskeyApiAccount;
    if (!response.ok || 'error' in body || !body.id) {
      console.warn(body);
      throw new Error('Failed to get user');
    }

    return body.id;
  }

  async getRelation(token: string, targetId: string): Promise<RelationData> {
    const response = await this.request(`/api/users/relation`, {
      method: 'POST',
      body: JSON.stringify({
        userId: targetId,
        i: token
      }),
      headers: {
        'Content-Type': 'application/json'
      }
    });
    const body = response.json() as MisskeyApiUsersRelation | MisskeyApiError;
    if (!response.ok || 'error' in body) {
      console.warn(body);
      throw new Error('Failed to get relation');
    }

    return {
      following: body.isFollowing,
      follower: body.isFollowed
    };
  }

  private getUrl(path: string): string {
    return `https://${this.domain}${path}`;
  }
}

import useAspidaSWR from '@aspida/swr';
import { useToast } from '@chakra-ui/react';
import { useCallback, useEffect, useState, createContext } from 'react';
import { useIntl } from 'react-intl';
import { useLocalStorage } from 'react-use';
import { UserPrivate } from 'api-types/common/types';
import { NewWindow } from '../../utils/new-window';
import { client } from '../api/client';
import { createCodeVerifier, getCodeChallenge } from '../pkce';
import { useAPIError } from '../hooks/api/use-api-error';

export enum SignInType {
  Mastodon,
  Misskey
}

type SignInResponse = { code: string; state: string; domain: string };

type PendingSignIn = {
  type: SignInType;
  domain: string;
  state: string;
  codeVerifier: string;
};

export type Returns = {
  token?: string;
  mastodonToken?: string;
  misskeyToken?: string;
  signIn: (type: SignInType, domain?: string) => Promise<void>;
  signInCallback: (response: SignInResponse) => Promise<void>;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  user?: UserPrivate;
};

const PENDING_SS = 'sign-in-pending';
const TOKEN_LS = 'knzklive-token';
const MASTODON_LS = 'knzklive-mastodon-token';
const MISSKEY_LS = 'knzklive-misskey-token';
export const MASTODON_DOMAIN_LS = 'knzklive-mastodon-domain';
export const MISSKEY_DOMAIN_LS = 'knzklive-misskey-domain';

export const useAuthInProvider = (): Returns => {
  const intl = useIntl();
  const toast = useToast();
  const [token, setToken, removeToken] = useLocalStorage<string | undefined>(
    TOKEN_LS,
    undefined,
    {
      raw: true
    }
  );
  const [mastodonToken, setMastodonToken, removeMastodonToken] =
    useLocalStorage<string | undefined>(MASTODON_LS, undefined, {
      raw: true
    });
  const [misskeyToken, setMisskeyToken, removeMisskeyToken] = useLocalStorage<
    string | undefined
  >(MISSKEY_LS, undefined, {
    raw: true
  });
  const [requiredRefresh, setRequiredRefresh] = useState(false);
  // oxlint-disable-next-line typescript/no-unsafe-assignment
  const { data: user, error } = useAspidaSWR(client.v1.users.me, {
    headers: {
      Authorization: `Bearer ${token || ''}`
    },
    key: token ? undefined : null
  });
  const [userError] = useAPIError(error);

  const handleForceUpdateToken = useCallback(() => {
    // undefined を渡しても状態は変わらないので、なくなったものは remove で消す
    const sync = (
      key: string,
      set: (value: string) => void,
      remove: () => void
    ) => {
      const value = localStorage.getItem(key);
      if (value) {
        set(value);
      } else {
        remove();
      }
      return !!value;
    };
    sync(MASTODON_LS, setMastodonToken, removeMastodonToken);
    sync(MISSKEY_LS, setMisskeyToken, removeMisskeyToken);

    return sync(TOKEN_LS, setToken, removeToken);
  }, [
    setToken,
    setMastodonToken,
    setMisskeyToken,
    removeToken,
    removeMastodonToken,
    removeMisskeyToken
  ]);

  const signIn = useCallback(
    async (type: SignInType, domain?: string) => {
      if (!domain) {
        throw new Error('domain is required');
      }

      const state = crypto.randomUUID();
      const codeVerifier = createCodeVerifier();

      // 新しいウィンドウに引き継がれ、応答が戻ってきたときに確認する
      sessionStorage.setItem(
        PENDING_SS,
        JSON.stringify({
          type,
          domain,
          state,
          codeVerifier
        } satisfies PendingSignIn)
      );
      try {
        // ポップアップブロックを避けるため、クリックされたらすぐに開く
        // 前回のウィンドウが残っていても、今回の情報を引き継ぐ新しいものにする
        const signInWindow = new NewWindow(`sign-in-${state}`);
        signInWindow.navigate(
          type === SignInType.Mastodon
            ? client.v1.auth.mastodon.login.$path({ query: { domain, state } })
            : client.v1.auth.misskey.login.$path({
                query: {
                  domain,
                  state,
                  codeChallenge: await getCodeChallenge(codeVerifier)
                }
              })
        );
        await signInWindow.waitForClose();
      } finally {
        sessionStorage.removeItem(PENDING_SS);
      }

      const isUpdated = handleForceUpdateToken();
      if (isUpdated) {
        toast({
          title: intl.formatMessage({
            id: 'auth.toast.login'
          }),
          status: 'success',
          isClosable: true
        });
      }
    },
    [handleForceUpdateToken, toast, intl]
  );

  const signInCallback = useCallback(
    async ({ code, state, domain }: SignInResponse) => {
      const raw = sessionStorage.getItem(PENDING_SS);
      sessionStorage.removeItem(PENDING_SS);
      const pending = raw ? (JSON.parse(raw) as PendingSignIn) : undefined;
      // ログインを始めたサーバーからの応答だけを受け付ける
      if (
        !pending ||
        pending.state !== state ||
        pending.domain.toLowerCase() !== domain.toLowerCase()
      ) {
        throw new Error('sign-in request is not found');
      }

      if (pending.type === SignInType.Mastodon) {
        const data = await client.v1.auth.mastodon.token.$post({
          body: {
            code,
            domain
          }
        });

        localStorage.setItem(MASTODON_DOMAIN_LS, domain);
        setToken(data.liveToken);
        setMastodonToken(data.mastodonToken);
        removeMisskeyToken();
      } else {
        const data = await client.v1.auth.misskey.token.$post({
          body: {
            code,
            codeVerifier: pending.codeVerifier,
            domain
          }
        });

        localStorage.setItem(MISSKEY_DOMAIN_LS, domain);
        setToken(data.liveToken);
        setMisskeyToken(data.misskeyToken);
        removeMastodonToken();
      }

      setRequiredRefresh(false);
    },
    [
      setToken,
      setMastodonToken,
      setMisskeyToken,
      removeMastodonToken,
      removeMisskeyToken
    ]
  );

  const signOut = useCallback(async () => {
    try {
      if (mastodonToken) {
        const domain = localStorage.getItem(MASTODON_DOMAIN_LS);
        if (!domain) {
          throw new Error('domain is required');
        }

        await client.v1.auth.mastodon.revoke.$post({
          body: {
            domain,
            mastodonToken,
            liveToken: token
          }
        });
      } else if (misskeyToken) {
        const domain = localStorage.getItem(MISSKEY_DOMAIN_LS);
        if (!domain) {
          throw new Error('domain is required');
        }

        await client.v1.auth.misskey.revoke.$post({
          body: {
            domain,
            misskeyToken,
            liveToken: token
          }
        });
      }
    } catch (e) {
      console.warn(e);
    }

    toast({
      title: intl.formatMessage({ id: 'auth.toast.logout' }),
      status: 'success',
      isClosable: true
    });

    removeToken();
    removeMastodonToken();
    removeMisskeyToken();
  }, [
    removeToken,
    removeMastodonToken,
    removeMisskeyToken,
    token,
    toast,
    intl,
    mastodonToken,
    misskeyToken
  ]);

  const refresh = useCallback(async () => {
    // 待つ間にログアウトしたか、別のアカウントでログインし直していれば、結果を使わない
    const discardIfChanged = () => {
      if (
        (localStorage.getItem(MASTODON_LS) || undefined) === mastodonToken &&
        (localStorage.getItem(MISSKEY_LS) || undefined) === misskeyToken
      ) {
        return false;
      }
      setRequiredRefresh(false);
      handleForceUpdateToken();
      return true;
    };

    setToken(undefined);
    try {
      if (mastodonToken) {
        const domain = localStorage.getItem(MASTODON_DOMAIN_LS);
        if (!domain) {
          throw new Error('domain is required');
        }

        const data = await client.v1.auth.mastodon.refresh.$post({
          body: {
            domain,
            token: mastodonToken
          }
        });
        if (!data) {
          throw new Error('failed to get');
        }

        if (discardIfChanged()) {
          return;
        }

        setToken(data.liveToken);
        setRequiredRefresh(false);
        handleForceUpdateToken();
        return;
      } else if (misskeyToken) {
        const domain = localStorage.getItem(MISSKEY_DOMAIN_LS);
        if (!domain) {
          throw new Error('domain is required');
        }

        const data = await client.v1.auth.misskey.refresh.$post({
          body: {
            domain,
            token: misskeyToken
          }
        });
        if (!data) {
          throw new Error('failed to get');
        }

        if (discardIfChanged()) {
          return;
        }

        setToken(data.liveToken);
        setRequiredRefresh(false);
        handleForceUpdateToken();
        return;
      }
    } catch (e) {
      console.warn(e);
      if (discardIfChanged()) {
        return;
      }
    }

    await signOut();
  }, [signOut, mastodonToken, setToken, handleForceUpdateToken, misskeyToken]);

  useEffect(() => {
    if (requiredRefresh) {
      void refresh();
    }
  }, [requiredRefresh, refresh]);

  useEffect(() => {
    if (userError?.errorCode === 'unauthorized') {
      setRequiredRefresh(true);
    }
  }, [userError]);

  return {
    token,
    mastodonToken,
    misskeyToken,
    signInCallback,
    signIn,
    refresh,
    signOut,
    user
  } as const;
};

export const AuthContext = createContext<Partial<Returns>>({});

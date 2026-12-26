import useAspidaSWR from '@aspida/swr';
import { useToast } from '@chakra-ui/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  createContext
} from 'react';
import { useIntl } from 'react-intl';
import { useLocalStorage } from 'react-use';
import { ServerType, UserPrivate } from 'api-types/common/types';
import { NewWindow } from '../../utils/new-window';
import { client } from '../api/client';
import { createCodeVerifier, getCodeChallenge } from '../pkce';
import { getAPIError, useAPIError } from '../hooks/api/use-api-error';

type SignInResponse = { code: string; state: string; domain: string };

type PendingSignIn = {
  type: ServerType;
  domain: string;
  state: string;
  codeVerifier: string;
};

/** ログインに使った Mastodon などのアカウント */
export type ExternalAccount = {
  type: ServerType;
  domain: string;
  token: string;
};

export type Returns = {
  token?: string;
  externalAccount?: ExternalAccount;
  signIn: (type: ServerType, domain: string) => Promise<void>;
  signInCallback: (response: SignInResponse) => Promise<void>;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  user?: UserPrivate;
};

const PENDING_SS = 'sign-in-pending';
const TOKEN_LS = 'knzklive-token';
const MASTODON_LS = 'knzklive-mastodon-token';
const MISSKEY_LS = 'knzklive-misskey-token';
const MYCROBLOG_LS = 'knzklive-mycroblog-token';
const DOMAIN_LS: Record<ServerType, string> = {
  mastodon: 'knzklive-mastodon-domain',
  misskey: 'knzklive-misskey-domain',
  mycroblog: 'knzklive-mycroblog-domain'
};
const LAST_DOMAIN_LS = 'knzklive-last-domain';

/** 前回ログインしたサーバー */
export const getLastDomain = () =>
  [LAST_DOMAIN_LS, ...Object.values(DOMAIN_LS)]
    .map(key => localStorage.getItem(key))
    .find(Boolean) || '';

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
  const [mycroblogToken, setMycroblogToken, removeMycroblogToken] =
    useLocalStorage<string | undefined>(MYCROBLOG_LS, undefined, {
      raw: true
    });
  const externalAccount = useMemo((): ExternalAccount | undefined => {
    const [type, token] = mastodonToken
      ? (['mastodon', mastodonToken] as const)
      : misskeyToken
        ? (['misskey', misskeyToken] as const)
        : (['mycroblog', mycroblogToken] as const);
    const domain = token && localStorage.getItem(DOMAIN_LS[type]);

    return domain ? { type, domain, token } : undefined;
  }, [mastodonToken, misskeyToken, mycroblogToken]);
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
    sync(MYCROBLOG_LS, setMycroblogToken, removeMycroblogToken);

    return sync(TOKEN_LS, setToken, removeToken);
  }, [
    setToken,
    setMastodonToken,
    setMisskeyToken,
    setMycroblogToken,
    removeToken,
    removeMastodonToken,
    removeMisskeyToken,
    removeMycroblogToken
  ]);

  const stopWaitingRef = useRef<() => void>(undefined);
  const signIn = useCallback(
    async (type: ServerType, domain: string) => {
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

      stopWaitingRef.current?.();
      const abort = new AbortController();
      stopWaitingRef.current = () => abort.abort();
      const finish = () => {
        // 終わったら1回だけ反映する
        if (abort.signal.aborted || !handleForceUpdateToken()) {
          return;
        }
        abort.abort();
        toast({
          title: intl.formatMessage({
            id: 'auth.toast.login'
          }),
          status: 'success',
          isClosable: true
        });
      };
      // 認可画面が COOP を付けていると、ウィンドウが開いていても閉じたように見える。
      // その場合も、あとでログインが終わったら反映する
      const finished = new Promise<void>(resolve => {
        window.addEventListener(
          'storage',
          ({ key, newValue }) => {
            if (key === TOKEN_LS && newValue) {
              finish();
              resolve();
            }
          },
          { signal: abort.signal }
        );
      });

      try {
        // ポップアップブロックを避けるため、クリックされたらすぐに開く
        // 前回のウィンドウが残っていても、今回の情報を引き継ぐ新しいものにする
        const signInWindow = new NewWindow(`sign-in-${state}`);
        signInWindow.navigate(
          type === 'mastodon'
            ? client.v1.auth.mastodon.login.$path({ query: { domain, state } })
            : client.v1.auth[type].login.$path({
                query: {
                  domain,
                  state,
                  codeChallenge: await getCodeChallenge(codeVerifier)
                }
              })
        );
        await Promise.race([finished, signInWindow.waitForClose()]);
      } finally {
        sessionStorage.removeItem(PENDING_SS);
      }

      finish();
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

      const { type, codeVerifier } = pending;
      let liveToken: string;
      // ほかのタブがトークンの変化を受け取ったときには、ドメインも変わっているようにする
      const saveDomain = () => {
        localStorage.setItem(DOMAIN_LS[type], domain);
        localStorage.setItem(LAST_DOMAIN_LS, domain);
      };
      if (type === 'mastodon') {
        const data = await client.v1.auth.mastodon.token.$post({
          body: { code, domain }
        });
        saveDomain();
        liveToken = data.liveToken;
        setMastodonToken(data.mastodonToken);
        removeMisskeyToken();
        removeMycroblogToken();
      } else if (type === 'misskey') {
        const data = await client.v1.auth.misskey.token.$post({
          body: { code, codeVerifier, domain }
        });
        saveDomain();
        liveToken = data.liveToken;
        setMisskeyToken(data.misskeyToken);
        removeMastodonToken();
        removeMycroblogToken();
      } else {
        const data = await client.v1.auth.mycroblog.token.$post({
          body: { code, codeVerifier, domain }
        });
        saveDomain();
        liveToken = data.liveToken;
        setMycroblogToken(data.mycroblogToken);
        removeMastodonToken();
        removeMisskeyToken();
      }

      setToken(liveToken);
      setRequiredRefresh(false);
    },
    [
      setToken,
      setMastodonToken,
      setMisskeyToken,
      setMycroblogToken,
      removeMastodonToken,
      removeMisskeyToken,
      removeMycroblogToken
    ]
  );

  const signOut = useCallback(async () => {
    try {
      if (externalAccount) {
        const { type, domain, token: externalToken } = externalAccount;
        const body = { domain, liveToken: token };

        if (type === 'mastodon') {
          await client.v1.auth.mastodon.revoke.$post({
            body: { ...body, mastodonToken: externalToken }
          });
        } else if (type === 'misskey') {
          await client.v1.auth.misskey.revoke.$post({
            body: { ...body, misskeyToken: externalToken }
          });
        } else {
          await client.v1.auth.mycroblog.revoke.$post({
            body: { ...body, mycroblogToken: externalToken }
          });
        }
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
    removeMycroblogToken();
  }, [
    removeToken,
    removeMastodonToken,
    removeMisskeyToken,
    removeMycroblogToken,
    token,
    toast,
    intl,
    externalAccount
  ]);

  const refresh = useCallback(async () => {
    // 待つ間にログアウトしたか、別のアカウントでログインし直していれば、結果を使わない
    const discardIfChanged = () => {
      if (
        (localStorage.getItem(MASTODON_LS) || undefined) === mastodonToken &&
        (localStorage.getItem(MISSKEY_LS) || undefined) === misskeyToken &&
        (localStorage.getItem(MYCROBLOG_LS) || undefined) === mycroblogToken
      ) {
        return false;
      }
      setRequiredRefresh(false);
      handleForceUpdateToken();
      return true;
    };

    setToken(undefined);
    try {
      if (externalAccount) {
        const { type, domain, token } = externalAccount;
        const data = await client.v1.auth[type].refresh.$post({
          body: { domain, token }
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
      const errorCode = (await getAPIError(e))?.errorCode;
      if (discardIfChanged()) {
        return;
      }
      // 相手のサーバーが一時的に落ちているだけなら連携は残し、次に開いたときに試し直す
      if (
        externalAccount?.type === 'mycroblog' &&
        errorCode !== 'user_not_found'
      ) {
        setRequiredRefresh(false);
        toast({
          title: intl.formatMessage({ id: 'toast.api-error.title' }),
          description: intl.formatMessage({
            id: 'auth.toast.server-unavailable'
          }),
          status: 'error',
          isClosable: true
        });
        return;
      }
    }

    await signOut();
  }, [
    signOut,
    externalAccount,
    mastodonToken,
    misskeyToken,
    mycroblogToken,
    setToken,
    handleForceUpdateToken,
    toast,
    intl
  ]);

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
    externalAccount,
    signInCallback,
    signIn,
    refresh,
    signOut,
    user
  } as const;
};

export const AuthContext = createContext<Partial<Returns>>({});

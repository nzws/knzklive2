import type { APIError, ServerType } from 'api-types/common/types';
import { useCallback, useEffect, useState } from 'react';
import { client } from '~/utils/api/client';
import { getAPIError } from './use-api-error';

const DEBOUNCE = 500;

type Result = {
  input: string;
  server?: { type: ServerType; domain: string };
  errorCode?: APIError['errorCode'];
};

/** 入力が止まったら、ログインできるサーバーかを確認する */
export const useLoginServer = (value: string) => {
  const input = value.trim();
  const [result, setResult] = useState<Result>();
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount(count => count + 1), []);

  useEffect(() => {
    if (!input) {
      return;
    }

    // 入力が変わったら、前の入力への応答は使わない
    let isCurrent = true;
    const timer = setTimeout(() => {
      void (async () => {
        let next: Result;
        try {
          const server = await client.v1.auth.server.$get({
            query: { domain: input }
          });
          next = { input, server };
        } catch (e) {
          console.warn(e);
          next = {
            input,
            errorCode:
              (await getAPIError(e))?.errorCode || 'internal_server_error'
          };
        }
        if (isCurrent) {
          setResult(next);
        }
      })();
    }, DEBOUNCE);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
      setResult(undefined);
    };
  }, [input, retryCount]);

  const current = result?.input === input ? result : undefined;

  return {
    server: current?.server,
    errorCode: current?.errorCode,
    isChecking: !!input && !current,
    retry
  };
};

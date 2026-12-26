import { Center, Spinner, Text } from '@chakra-ui/react';
import { NextPage } from 'next';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultGetStaticPaths } from '~/utils/data-fetching/default-static-paths';
import { defaultStaticProps } from '~/utils/data-fetching/default-static-props';
import { useIntl } from 'react-intl';
import { useAPIError } from '~/utils/hooks/api/use-api-error';
import { useAuth } from '~/utils/hooks/use-auth';

const Page: NextPage = () => {
  const { signInCallback } = useAuth();
  const [error, setError] = useState<Error>();
  useAPIError(error);
  const intl = useIntl();
  const { query } = useRouter();
  const isStarted = useRef(false);
  const [isFinished, setIsFinished] = useState(false);

  const closeWindow = useCallback(() => {
    window.close();
    // 認可画面によっては、自分では閉じられなくなる
    setTimeout(() => setIsFinished(true), 1000);
  }, []);

  useEffect(() => {
    const { code, state, domain } = query;
    if (
      typeof code !== 'string' ||
      typeof state !== 'string' ||
      typeof domain !== 'string' ||
      !signInCallback ||
      isStarted.current
    ) {
      return;
    }
    isStarted.current = true;

    void (async () => {
      try {
        await signInCallback({ code, state, domain });
      } catch (e) {
        setError(e as Error);
        return;
      }

      closeWindow();
    })();
  }, [query, signInCallback, closeWindow]);

  useEffect(() => {
    // ログインをキャンセルした
    if (query.error === 'access_denied') {
      closeWindow();
    }
  }, [query.error, closeWindow]);

  const errorMessage =
    query.error === 'unsupported_server'
      ? 'auth.unsupported-server'
      : query.error === 'server_not_found'
        ? 'api-error.server_not_found'
        : isFinished
          ? 'auth.close-window'
          : undefined;
  if (errorMessage) {
    return (
      <Center width="100vw" height="100vh" padding={6}>
        <Text>{intl.formatMessage({ id: errorMessage })}</Text>
      </Center>
    );
  }

  return (
    <Center width="100vw" height="100vh">
      <Spinner size="xl" />
    </Center>
  );
};

export const getStaticPaths = defaultGetStaticPaths;
export const getStaticProps = defaultStaticProps;

export default Page;

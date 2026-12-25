import { useToast } from '@chakra-ui/react';
import { useCallback } from 'react';
import { useIntl } from 'react-intl';
import {
  MisskeyRequestReSignError,
  postToExternal,
  Visibility
} from '~/utils/api/post-to-external';
import { useAuth } from '../use-auth';
import { getAPIError } from './use-api-error';

/** ログインに使ったアカウントで投稿する */
export const usePostToExternal = () => {
  const toast = useToast();
  const intl = useIntl();
  const { externalAccount, refresh } = useAuth();

  return useCallback(
    async (text: string, visibility: Visibility) => {
      if (!externalAccount) {
        throw new Error('Not logged in');
      }

      try {
        await postToExternal(externalAccount, text, visibility);
      } catch (e) {
        if (e instanceof MisskeyRequestReSignError) {
          toast({
            title: intl.formatMessage({ id: 'toast.api-error.title' }),
            description: intl.formatMessage({
              id: 'live.comment-post.permission-denied'
            }),
            status: 'error',
            duration: 10000,
            isClosable: true
          });
          return;
        }
        // 連携の期限が切れていれば、ログインし直してもらう
        if (
          externalAccount.type === 'mycroblog' &&
          (await getAPIError(e))?.errorCode === 'unauthorized'
        ) {
          await refresh?.();
        }
        throw e;
      }
    },
    [externalAccount, refresh, toast, intl]
  );
};

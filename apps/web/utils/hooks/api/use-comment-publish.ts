import { useCallback } from 'react';
import { client } from '~/utils/api/client';
import { Visibility } from '~/utils/api/post-to-external';
import { useAuth } from '../use-auth';
import { usePostToExternal } from './use-post-to-external';

export const useCommentPublish = (liveId: number, hashtag?: string) => {
  const { headers } = useAuth();
  const postToExternal = usePostToExternal();

  const handlePublish = useCallback(
    async (external: boolean, content: string) => {
      if (external) {
        if (!hashtag) {
          throw new Error('hashtag is required');
        }

        await postToExternal(`${content} #${hashtag}`, Visibility.Home);
      } else {
        if (!headers) {
          throw new Error('Not logged in');
        }

        await client.v1.lives._liveId(liveId).comments.post({
          body: {
            content
          },
          headers
        });
      }
    },
    [headers, liveId, hashtag, postToExternal]
  );

  return { handlePublish } as const;
};

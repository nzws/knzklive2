import { HTTPError } from '@aspida/fetch';
import { MastodonStatusVisibility } from 'api-types/external-mastodon/api/v1/statuses';
import { MisskeyNoteVisibility } from 'api-types/external-misskey/api/notes/create';
import type { ExternalAccount } from '../contexts/auth';
import { client as apiClient } from './client';
import { getMastodonClient } from './external-mastodon';
import { getMisskeyClient } from './external-misskey';

export enum Visibility {
  Public,
  Home
}

export const postToExternal = async (
  account: ExternalAccount,
  text: string,
  visibility: Visibility
) => {
  const { type, domain, token } = account;

  if (type === 'mastodon') {
    const client = getMastodonClient(domain);

    await client.api.v1.statuses.post({
      body: {
        status: text,
        visibility:
          visibility === Visibility.Public
            ? MastodonStatusVisibility.Public
            : MastodonStatusVisibility.Unlisted
      },
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
  } else if (type === 'misskey') {
    const client = getMisskeyClient(domain);

    try {
      await client.api.notes.create.post({
        body: {
          text,
          visibility:
            visibility === Visibility.Public
              ? MisskeyNoteVisibility.Public
              : MisskeyNoteVisibility.Home,
          i: token
        }
      });
    } catch (e) {
      if (e instanceof HTTPError) {
        const body = (await e.response.json()) as {
          error?: {
            message?: string;
            code?: string;
            id?: string;
          };
        };

        if (body.error?.code === 'PERMISSION_DENIED') {
          throw new MisskeyRequestReSignError();
        }
      }
      throw e;
    }
  } else {
    // API がほかのサイトからの呼び出しに対応していないので、サーバーに送ってもらう
    await apiClient.v1.auth.mycroblog.statuses.$post({
      body: {
        domain,
        token,
        text,
        visibility: visibility === Visibility.Public ? 'public' : 'unlisted'
      }
    });
  }
};

export class MisskeyRequestReSignError extends Error {
  constructor() {
    super('MisskeyRequestReSignError');
  }
}

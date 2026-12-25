import { mkdir, rm, stat } from 'fs/promises';
import { client, serverToken } from '../utils/api';
import { download } from './downloader';
import { Encoder, getDirectory } from './encoder';
import { sessions } from '../utils/sessions';
import { getDirectorySize, getQuotaFreeSize } from './file-io';
import { describeError } from '../utils/redact';

export class Action {
  static async publishRecording(
    liveId: number,
    watchToken: string,
    originalVideoUrl: string,
    originalBytes: string
  ) {
    const path = `/home/node/recordings/${liveId}_${watchToken}.mp4`;

    try {
      // 完了の通知より後に届かないように待つ
      await client.v1.internals.video.signal
        .$post({
          body: {
            liveId,
            action: 'record:processing',
            serverToken
          }
        })
        .catch(e => console.warn(describeError(e)));

      await mkdir(`/home/node/recordings`, { recursive: true });
      await download(originalVideoUrl, path);
      const { size } = await stat(path, { bigint: true });
      if (size.toString() !== originalBytes) {
        console.warn({
          expected: originalBytes,
          actual: size.toString()
        });
        throw new Error('downloaded file size mismatch');
      }

      const encoder = new Encoder(path, liveId, watchToken);
      sessions.set(liveId, {
        encoder
      });

      await encoder.encodeToHqHls();

      await (async () => {
        try {
          await encoder.encodeToHqHls();

          await client.v1.internals.video.signal.$post({
            body: {
              liveId,
              action: 'record:done',
              serverToken,
              type: 'hq'
            }
          });
        } catch {
          void client.v1.internals.video.signal.$post({
            body: {
              liveId,
              action: 'record:failed',
              serverToken,
              type: 'hq'
            }
          });
        }
      })();

      try {
        await rm(path);
      } catch (e) {
        console.warn(describeError(e));
      }

      const currentCacheSize = await getDirectorySize(
        getDirectory(liveId, watchToken)
      );

      void client.v1.internals.video.signal.$post({
        body: {
          liveId,
          action: 'record:done',
          serverToken,
          cacheSize: currentCacheSize.toString()
        }
      });

      void Action.checkQuota();
    } catch (e) {
      console.warn(describeError(e));
      // 途中まで保存したものを残さない
      await rm(path, { force: true }).catch(e =>
        console.warn(describeError(e))
      );

      void client.v1.internals.video.signal.$post({
        body: {
          liveId,
          action: 'record:failed',
          serverToken
        }
      });
    } finally {
      sessions.delete(liveId);
    }
  }

  static async checkQuota() {
    try {
      console.log('checkQuota start');
      const free = await getQuotaFreeSize();

      if (free > BigInt(0)) {
        console.log('checkQuota: not exceeded');
        return;
      }

      const { outdatedLives } =
        await client.v1.internals.video.check_outdated.$post({
          body: {
            serverToken,
            exceededSize: free.toString()
          }
        });
      console.log(
        'checkQuota: outdatedLives',
        outdatedLives.map(live => live.liveId)
      );

      if (outdatedLives.length === 0) {
        console.warn('checkQuota: no outdated lives, but quota exceeded');
        return;
      }

      for (const live of outdatedLives) {
        void Action.unpublishRecording(live.liveId, live.watchToken);
      }
    } catch (e) {
      console.warn('checkQuota failed', describeError(e));
    }
  }

  static async unpublishRecording(liveId: number, watchToken: string) {
    try {
      const encoder = sessions.get(liveId)?.encoder;
      if (encoder) {
        encoder.killAll();
        sessions.delete(liveId);
      }

      await rm(getDirectory(liveId, watchToken), { recursive: true });

      void client.v1.internals.video.signal.$post({
        body: {
          liveId,
          action: 'record:deleted',
          serverToken
        }
      });
    } catch (e) {
      console.warn(describeError(e));

      void client.v1.internals.video.signal.$post({
        body: {
          liveId,
          action: 'record:failed',
          serverToken
        }
      });
    } finally {
      sessions.delete(liveId);
    }
  }
}

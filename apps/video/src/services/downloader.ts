import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';
import { ReadableStream } from 'stream/web';

// データが届かないまま待つ時間
const IDLE_TIMEOUT = 60 * 1000;

export const download = async (
  downloadUrl: string,
  path: string
): Promise<void> => {
  const abort = new AbortController();
  const idle = setTimeout(
    () => abort.abort(new Error('Download timed out')),
    IDLE_TIMEOUT
  );

  try {
    const response = await fetch(downloadUrl, { signal: abort.signal });
    if (!response.ok || !response.body) {
      throw new Error('Download failed');
    }

    await pipeline(
      response.body as ReadableStream<Uint8Array>,
      async function* (source) {
        for await (const chunk of source) {
          idle.refresh();
          yield chunk;
        }
      },
      createWriteStream(path),
      { signal: abort.signal }
    );
  } finally {
    clearTimeout(idle);
  }
};

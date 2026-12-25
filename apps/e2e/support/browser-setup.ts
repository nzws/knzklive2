import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { MOCK_URL, PORTS, ROOT, SERVER_URL, TMP, WEB_URL } from './config.ts';
import { realFfmpeg } from './agent.ts';
import {
  hook,
  start,
  startMock,
  startServer,
  stopAll,
  waitFor
} from './process.ts';

/** 再生テスト用の動画 */
const prepareMedia = () => {
  mkdirSync(path.join(TMP, 'media'), { recursive: true });
  for (const [name, format] of [
    ['stream.flv', 'flv'],
    ['segment.ts', 'mpegts']
  ]) {
    const file = path.join(TMP, 'media', name);
    if (existsSync(file)) {
      continue;
    }
    execFileSync(
      realFfmpeg(),
      // prettier-ignore
      [
        '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440',
        '-t', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30',
        '-preset', 'ultrafast', '-c:a', 'aac', '-ar', '44100', '-f', format, file
      ],
      { stdio: 'ignore' }
    );
  }
};

const web = path.join(ROOT, 'apps/web');

export default async () => {
  if (!existsSync(path.join(web, '.next/BUILD_ID'))) {
    throw new Error(
      `先に NEXT_PUBLIC_SERVER_ENDPOINT=${SERVER_URL} yarn workspace web build を実行してください`
    );
  }

  prepareMedia();
  await startMock();
  await startServer();
  const next = createRequire(path.join(web, 'package.json')).resolve(
    'next/dist/bin/next'
  );
  start(
    'web',
    ['--require', hook, next, 'start', '-p', String(PORTS.web)],
    {
      E2E_MOCK_URL: MOCK_URL
    },
    web
  );
  await waitFor(WEB_URL);

  return stopAll;
};

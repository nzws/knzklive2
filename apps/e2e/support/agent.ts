import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ROOT, TMP } from './config.ts';
import { until } from './helpers.ts';

/** インストール済みの静的ビルド。なければ PATH 上の ffmpeg を使う */
export const realFfmpeg = () => {
  if (process.env.E2E_FFMPEG_PATH) {
    return process.env.E2E_FFMPEG_PATH;
  }
  try {
    const require = createRequire(path.join(ROOT, 'apps/video/package.json'));
    const found = require('ffmpeg-static') as string;
    if (existsSync(found)) {
      return found;
    }
  } catch {
    // 依存から外れている場合
  }
  return execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim();
};

type Entry = { pid: number; args?: string[]; quit?: boolean };

export const createFakeFfmpeg = (name: string) => {
  const log = path.join(TMP, `${name}-ffmpeg.log`);
  rmSync(log, { force: true });
  const entries = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          // 書き込み途中の行は読まない
          .split('\n')
          .slice(0, -1)
          .map(line => JSON.parse(line) as Entry)
      : [];

  return {
    path: path.join(ROOT, 'apps/e2e/support/fake-ffmpeg.mjs'),
    stdinPath: `${log}.stdin`,
    env: { FAKE_FFMPEG_LOG: log, REAL_FFMPEG: realFfmpeg() },
    entries,
    /** 引数に text を含む起動を待つ */
    waitForRun: (text: string, index = 0) =>
      until(() => {
        const entry = entries().filter(e =>
          e.args?.some(a => a.includes(text))
        )[index];
        return entry && { pid: entry.pid, args: entry.args || [] };
      })
  };
};

export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    // 親に回収される前のゾンビは終了済みとみなす
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};

/** 実行ごとに変わる時刻を置き換える */
export const normalize = (args: string[]) =>
  args.map(a => a.replace(/\b\d{10}(?=[-.])/g, '<time>'));

export const mask = (args: string[], values: Record<string, string>) =>
  Object.entries(values).reduce(
    (result, [from, to]) => result.map(a => a.replaceAll(from, to)),
    args
  );

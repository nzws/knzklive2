#!/usr/bin/env node
/**
 * ffmpeg の代役。
 * - 渡された引数を FAKE_FFMPEG_LOG に1行ずつ記録する
 * - RTMP サーバーが不要になるよう、入力が rtmp:// の場合はダミーを出力する
 * - 情報の問い合わせや、ローカルファイルだけの処理は本物に任せる
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, createWriteStream } from 'node:fs';

const real = process.env.REAL_FFMPEG;
const log = process.env.FAKE_FFMPEG_LOG;
const args = process.argv.slice(2);
const input = args[args.indexOf('-i') + 1];
const output = args[args.length - 1];

const record = event =>
  appendFileSync(log, JSON.stringify({ pid: process.pid, ...event }) + '\n');

if (!args.includes('-i')) {
  const { status } = spawnSync(real, args, { stdio: 'inherit' });
  process.exit(status ?? 1);
}

record({ args });

if (input.startsWith('pipe:')) {
  // ブラウザ配信: 標準入力に届いたものをそのまま保存し、終了を待つ
  process.stdin.pipe(createWriteStream(`${log}.stdin`));
  setInterval(() => {}, 1000);
} else if (!input.startsWith('rtmp://')) {
  const child = spawn(real, args, { stdio: 'inherit' });
  child.on('exit', code => process.exit(code ?? 1));
} else if (/\.(png|mp4)$/.test(output)) {
  // prettier-ignore
  const { status } = spawnSync(real, [
    '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10',
    ...(output.endsWith('.png')
      ? ['-frames:v', '1']
      : ['-f', 'lavfi', '-i', 'sine', '-t', '1', '-pix_fmt', 'yuv420p']),
    output
  ]);
  if (output.endsWith('.png')) {
    process.exit(status ?? 1);
  }
  // 録画は "q" を受け取ったら正常終了する
  process.stdin.on('data', data => {
    if (data.toString().includes('q')) {
      record({ quit: true });
      setTimeout(() => process.exit(0), 200);
    }
  });
} else {
  // HLS への変換: 止められるまで動き続ける
  setInterval(() => {}, 1000);
}

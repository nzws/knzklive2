import { mkdir, rm } from 'fs/promises';
import { Readable } from 'stream';
import { describeError } from '../utils/redact';
import { Ffmpeg } from './ffmpeg';

const ffmpegPath = process.env.FFMPEG_PATH;

if (!ffmpegPath) {
  throw new Error('ffmpeg path not found');
}
const ffmpeg = (args: string[], input?: Readable) =>
  new Ffmpeg(ffmpegPath, args, input);

type HlsOutput = {
  codec: string[];
  /** 残しておくセグメントの数。1つは約1秒 */
  listSize: string;
  options?: string[];
};

const HLS_OUTPUTS = {
  high: { listSize: '10', codec: ['-acodec', 'copy', '-vcodec', 'copy'] },
  low: {
    // 不安定な回線で遅れても続きを読めるように、長めに残す
    listSize: '20',
    codec: [
      '-acodec',
      'aac',
      '-b:a',
      '128k',
      '-vcodec',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-b:v',
      '800k'
    ],
    options: ['-filter:v', 'fps=30']
  },
  audio: { listSize: '10', codec: ['-acodec', 'copy', '-vn'] }
} satisfies Record<string, HlsOutput>;
type HlsType = keyof typeof HLS_OUTPUTS;

const HLS_STABLE_TIME = 60 * 1000;
const HLS_MAX_RETRY_DELAY = 30 * 1000;
const NO_STREAM_MESSAGE = 'does not contain any stream';

const THUMBNAIL_TIMEOUT = 20 * 1000;

export class Encoder {
  private rtmp: string;
  private dir: string;
  private isClosed = false;
  /** 出力先を準備している処理 */
  private preparing = new Set<Promise<string>>();
  /** 再開を待っている変換 */
  private retryTimers = new Set<NodeJS.Timeout>();
  private streams: {
    type: string;
    stream: Ffmpeg;
    onRequestClose: () => Promise<void>;
  }[] = [];

  constructor(
    private liveId: number,
    watchToken: string,
    pushToken: string
  ) {
    this.rtmp = `rtmp://localhost:1935/live/${liveId}_${watchToken}?token=${pushToken}`;
    this.dir = `/tmp/knzklive/static/live/${liveId}_${watchToken}`;
  }

  async cleanup(removeDir = true) {
    this.isClosed = true;
    this.retryTimers.forEach(timer => clearTimeout(timer));
    this.retryTimers.clear();
    await Promise.allSettled(this.preparing);
    await Promise.all(this.streams.map(s => s.onRequestClose()));

    if (removeDir) {
      try {
        await rm(this.dir, { recursive: true });
      } catch {
        //
      }
    }
  }

  private async prepareOutput(name: string, keepFiles = false) {
    const task = this.prepareDirectory(name, keepFiles);
    this.preparing.add(task);
    try {
      return await task;
    } finally {
      this.preparing.delete(task);
    }
  }

  private async prepareDirectory(name: string, keepFiles: boolean) {
    const path = `${this.dir}/${name}`;

    if (!keepFiles) {
      await rm(path, { recursive: true, force: true });
    }
    await mkdir(path, { recursive: true });

    return path;
  }

  /** HLS への変換を始める。途中で止まっても、配信が続いている間は再開する */
  startHls() {
    for (const type of Object.keys(HLS_OUTPUTS) as HlsType[]) {
      void this.runHls(type);
    }
  }

  private async runHls(type: HlsType, failures = 0) {
    const startedAt = Date.now();
    const retry = () => {
      if (this.isClosed) {
        return;
      }
      // しばらく動いていれば、続けて失敗したとはみなさない
      const count = Date.now() - startedAt > HLS_STABLE_TIME ? 0 : failures;
      const timer = setTimeout(
        () => {
          this.retryTimers.delete(timer);
          void this.runHls(type, count + 1);
        },
        Math.min(1000 * 2 ** count, HLS_MAX_RETRY_DELAY)
      );
      this.retryTimers.add(timer);
    };

    const isRestart = failures > 0;
    let path: string;
    try {
      // 再開するときは、視聴中のプレイヤーが続きを読めるように残しておく
      path = await this.prepareOutput(type, isRestart);
    } catch (e) {
      console.warn('Error HLS', type, this.liveId, describeError(e));
      retry();
      return;
    }
    if (this.isClosed) {
      return;
    }

    const { listSize, codec, options = [] }: HlsOutput = HLS_OUTPUTS[type];
    const idx = Math.round(startedAt / 1000);
    const flags = ['delete_segments', 'omit_endlist'];
    if (isRestart) {
      flags.push('append_list');
    }
    const stream = ffmpeg([
      '-re',
      '-i',
      this.rtmp,
      '-y',
      ...codec,
      '-f',
      'hls',
      '-g',
      '30',
      '-hls_time',
      '1',
      '-hls_list_size',
      listSize,
      '-hls_flags',
      flags.join('+'),
      '-hls_segment_filename',
      `${path}/${idx}-%d.ts`,
      ...options,
      `${path}/stream.m3u8`
    ]);

    const remove = () => {
      this.streams = this.streams.filter(s => s.stream !== stream);
    };

    stream.on('start', cmd => {
      console.log('Start HLS', type, this.liveId, cmd);
    });

    stream.on('error', err => {
      remove();
      if (this.isClosed) {
        return;
      }
      console.warn('Error HLS', type, this.liveId, err);
      // 音声だけ、映像だけの配信では、もう片方の変換はできない
      if (!err.message.includes(NO_STREAM_MESSAGE)) {
        retry();
      }
    });

    stream.on('end', () => {
      console.log('End HLS', type, this.liveId);
      remove();
      retry();
    });

    this.streams.push({
      type,
      stream,
      onRequestClose: () => stream.stop()
    });
    stream.run();
  }

  publishToRtmp(pipe: Readable) {
    const stream = ffmpeg(
      [
        '-re',
        '-i',
        'pipe:0',
        '-acodec',
        'aac',
        '-b:a',
        '128k',
        '-vcodec',
        'libx264',
        '-b:v',
        '1000k',
        '-f',
        'flv',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        this.rtmp
      ],
      pipe
    );

    stream.on('start', cmd => {
      console.log('Start RTMP', this.liveId, cmd);
    });

    stream.on('error', err => {
      console.warn('Error RTMP', this.liveId, err);
    });

    stream.on('end', () => {
      console.log('End RTMP', this.liveId);
      this.streams = this.streams.filter(s => s.stream !== stream);
    });

    stream.run();
    this.streams.push({
      type: 'rtmp',
      stream,
      onRequestClose: () => stream.stop()
    });

    return stream;
  }

  async generateThumbnail() {
    const path = await this.prepareOutput('thumbnails');

    return new Promise<string>((resolve, reject) => {
      const file = `${Math.round(Date.now() / 1000)}.png`;

      const stream = ffmpeg([
        '-i',
        this.rtmp,
        '-y',
        '-an',
        '-f',
        'image2',
        '-vframes',
        '1',
        '-vcodec',
        'png',
        '-f',
        'rawvideo',
        '-s',
        '1920x1080',
        '-ss',
        '00:00:01',
        `${path}/${file}`
      ]);
      // 映像が届かない場合に待ち続けないようにする
      const timeout = setTimeout(
        () => stream.kill('SIGKILL'),
        THUMBNAIL_TIMEOUT
      );

      stream.on('start', cmd => {
        console.log('Start Thumbnail', this.liveId, cmd);
      });

      stream.on('error', err => {
        clearTimeout(timeout);
        console.warn('Error Thumbnail', this.liveId, err);

        if (err.message.includes(NO_STREAM_MESSAGE)) {
          resolve('');
        } else {
          reject(err);
        }
      });

      stream.on('end', () => {
        clearTimeout(timeout);
        console.log('End Thumbnail', this.liveId);

        resolve(`${path}/${file}`);
      });

      stream.run();
    });
  }
}

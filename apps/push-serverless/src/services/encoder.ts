import { mkdir, rm } from 'fs/promises';
import { Readable } from 'stream';
import { Ffmpeg } from './ffmpeg';

const ffmpegPath = process.env.FFMPEG_PATH;

if (!ffmpegPath) {
  throw new Error('ffmpeg path not found');
}
const ffmpeg = (args: string[], input?: Readable) =>
  new Ffmpeg(ffmpegPath, args, input);

const LIVE_INPUT = ['-re', '-preset', 'ultrafast', '-tune', 'zerolatency'];

const THUMBNAIL_TIMEOUT = 20 * 1000;

export class Encoder {
  private rtmp: string;
  private dir: string;
  private isClosed = false;
  /** 出力先を準備している処理 */
  private preparing = new Set<Promise<string>>();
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

  private async cleanupDirectory(name: string) {
    const task = this.prepareDirectory(name);
    this.preparing.add(task);
    try {
      return await task;
    } finally {
      this.preparing.delete(task);
    }
  }

  private async prepareDirectory(name: string) {
    const path = `${this.dir}/${name}`;

    try {
      await rm(path, { recursive: true });
    } catch {
      //
    }
    await mkdir(path, { recursive: true });

    return path;
  }

  async encodeToHighQualityHls() {
    if (this.streams.find(s => s.type === 'high')) {
      return;
    }

    const idx = Math.round(Date.now() / 1000);
    const path = await this.cleanupDirectory('high');
    if (this.isClosed) {
      return;
    }

    const stream = ffmpeg([
      ...LIVE_INPUT,
      '-i',
      this.rtmp,
      '-y',
      '-acodec',
      'copy',
      '-vcodec',
      'copy',
      '-f',
      'hls',
      '-g',
      '30',
      '-hls_time',
      '1',
      '-hls_list_size',
      '10',
      '-hls_flags',
      'delete_segments+omit_endlist',
      '-hls_segment_filename',
      `${path}/${idx}-%d.ts`,
      `${path}/stream.m3u8`
    ]);

    stream.on('start', cmd => {
      console.log('Start HQ-HLS', this.liveId, cmd);
    });

    stream.on('error', err => {
      console.warn('Error HQ-HLS', this.liveId, err);
    });

    stream.on('end', () => {
      console.log('End HQ-HLS', this.liveId);
      this.streams = this.streams.filter(s => s.stream !== stream);
    });

    stream.run();
    this.streams.push({
      type: 'high',
      stream,
      onRequestClose: () => stream.stop()
    });

    return stream;
  }

  async encodeToLowQualityHls() {
    if (this.streams.find(s => s.type === 'low')) {
      return;
    }

    const idx = Math.round(Date.now() / 1000);
    const path = await this.cleanupDirectory('low');
    if (this.isClosed) {
      return;
    }

    const stream = ffmpeg([
      ...LIVE_INPUT,
      '-i',
      this.rtmp,
      '-y',
      '-acodec',
      'aac',
      '-b:a',
      '128k',
      '-vcodec',
      'libx264',
      '-b:v',
      '800k',
      '-f',
      'hls',
      '-g',
      '30',
      '-hls_time',
      '2',
      '-hls_list_size',
      '10',
      '-hls_flags',
      'delete_segments+omit_endlist',
      '-hls_segment_filename',
      `${path}/${idx}-%d.ts`,
      '-filter:v',
      'fps=30',
      `${path}/stream.m3u8`
    ]);

    stream.on('start', cmd => {
      console.log('Start LQ-HLS', this.liveId, cmd);
    });

    stream.on('error', err => {
      console.warn('Error LQ-HLS', this.liveId, err);
    });

    stream.on('end', () => {
      console.log('End LQ-HLS', this.liveId);
      this.streams = this.streams.filter(s => s.stream !== stream);
    });

    stream.run();
    this.streams.push({
      type: 'low',
      stream,
      onRequestClose: () => stream.stop()
    });

    return stream;
  }

  async encodeToAudio() {
    if (this.streams.find(s => s.type === 'audio')) {
      return;
    }

    const idx = Math.round(Date.now() / 1000);
    const path = await this.cleanupDirectory('audio');
    if (this.isClosed) {
      return;
    }

    const stream = ffmpeg([
      ...LIVE_INPUT,
      '-i',
      this.rtmp,
      '-y',
      '-acodec',
      'copy',
      '-vn',
      '-f',
      'hls',
      '-g',
      '30',
      '-hls_time',
      '1',
      '-hls_list_size',
      '10',
      '-hls_flags',
      'delete_segments+omit_endlist',
      '-hls_segment_filename',
      `${path}/${idx}-%d.ts`,
      `${path}/stream.m3u8`
    ]);

    stream.on('start', cmd => {
      console.log('Start Audio', this.liveId, cmd);
    });

    stream.on('error', err => {
      console.warn('Error Audio', this.liveId, err);
    });

    stream.on('end', () => {
      console.log('End Audio', this.liveId);
      this.streams = this.streams.filter(s => s.stream !== stream);
    });

    stream.run();
    this.streams.push({
      type: 'audio',
      stream,
      onRequestClose: () => stream.stop()
    });

    return stream;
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
    const path = await this.cleanupDirectory('thumbnails');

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

        if (err.message.includes('does not contain any stream')) {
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

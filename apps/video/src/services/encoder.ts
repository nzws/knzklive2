import ffmpegStatic from 'ffmpeg-static';
import { mkdir, rm } from 'fs/promises';
import { Ffmpeg } from './ffmpeg';
import { describeError } from '../utils/redact';

if (!ffmpegStatic) {
  throw new Error('ffmpeg-static path not found');
}
const ffmpegPath: string = ffmpegStatic;

const ffmpeg = (args: string[]) => new Ffmpeg(ffmpegPath, args);

export const getDirectory = (liveId: number, watchToken: string) =>
  `/home/node/static/${liveId}_${watchToken}`;

export class Encoder {
  private dir: string;
  private streams: {
    type: string;
    stream: Ffmpeg;
  }[] = [];

  constructor(
    private videoPath: string,
    private liveId: number,
    watchToken: string
  ) {
    this.dir = getDirectory(liveId, watchToken);
  }

  killAll() {
    this.streams.forEach(stream => {
      stream.stream.kill('SIGKILL');
    });
  }

  private async cleanupDirectory(name: string) {
    const path = `${this.dir}/${name}`;

    try {
      await rm(path, { recursive: true });
    } catch {
      //
    }
    await mkdir(path, { recursive: true });

    return path;
  }

  async encodeToHqHls() {
    if (this.streams.find(s => s.type === 'hq')) {
      return;
    }
    const dir = await this.cleanupDirectory('hq');

    const stream = ffmpeg([
      '-i',
      this.videoPath,
      '-y',
      '-f',
      'hls',
      '-hls_time',
      '5',
      '-hls_list_size',
      '0',
      `${dir}/index.m3u8`
    ]);

    this.streams.push({
      type: 'hq',
      stream
    });

    return new Promise<void>((resolve, reject) => {
      stream.on('start', cmd => {
        console.log('Start HQ', this.liveId, cmd);
      });

      stream.on('progress', status => {
        console.log('Progress HQ', this.liveId, status);
      });

      stream.on('error', err => {
        console.warn('Error HQ', this.liveId, err);
        this.streams = this.streams.filter(s => s.stream !== stream);
        // 次の生成でも同じ場所を使うので、片付けが終わってから失敗を伝える
        void this.cleanupDirectory('hq')
          .catch(e => console.warn(describeError(e)))
          .then(() => reject(err));
      });

      stream.on('end', () => {
        console.log('End HQ', this.liveId);
        this.streams = this.streams.filter(s => s.stream !== stream);
        resolve();
      });

      stream.run();
    });
  }
}

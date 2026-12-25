import ffmpegStatic from 'ffmpeg-static';
import { mkdir, readdir, rm } from 'fs/promises';
import { Readable } from 'stream';
import { Ffmpeg } from './ffmpeg';

if (!ffmpegStatic) {
  throw new Error('ffmpeg path not found');
}
const ffmpegPath: string = ffmpegStatic;
const ffmpeg = (args: string[], input?: Readable) =>
  new Ffmpeg(ffmpegPath, args, input);

const LIVE_INPUT = ['-re', '-preset', 'ultrafast', '-tune', 'zerolatency'];

export class Encoder {
  private rtmp: string;
  private dir: string;
  private persistentDir: string;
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
    this.rtmp = `rtmp://srs:1935/live/${liveId}_${watchToken}?token=${pushToken}`;
    this.dir = `/home/node/static/live/${liveId}_${watchToken}`;
    this.persistentDir = `/home/node/persistent/${liveId}_${watchToken}`;
  }

  async cleanup(removeDir = true) {
    await Promise.all(this.streams.map(s => s.onRequestClose()));

    if (removeDir) {
      try {
        await rm(this.dir, { recursive: true });
      } catch (e) {
        //
      }
    }
  }

  private async cleanupDirectory(name: string) {
    const path = `${this.dir}/${name}`;

    try {
      await rm(path, { recursive: true });
    } catch (e) {
      //
    }
    await mkdir(path, { recursive: true });

    return path;
  }

  async encodeToRecording(remainingSeconds: number) {
    if (this.streams.find(s => s.type === 'recording')) {
      return;
    }

    const chunkDir = this.persistentDir + '/chunks';
    await mkdir(chunkDir, { recursive: true });

    const timestamp = Math.round(Date.now() / 1000);

    const stream = ffmpeg([
      '-i',
      this.rtmp,
      '-y',
      '-acodec',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-vcodec',
      'libx264',
      '-b:v',
      '2500k',
      '-f',
      'mp4',
      '-async',
      '1',
      '-vsync',
      '1',
      '-filter:v',
      'fps=30',
      '-t',
      String(remainingSeconds),
      `${chunkDir}/${timestamp}.mp4`
    ]);

    stream.on('start', cmd => {
      console.log(
        'Start Recording',
        this.liveId,
        `remaining: ${remainingSeconds}s`,
        cmd
      );
    });

    stream.on('error', err => {
      console.warn('Error Recording', this.liveId, err);
    });

    stream.on('end', () => {
      console.log('End Recording', this.liveId);
      this.streams = this.streams.filter(s => s.stream !== stream);
    });

    stream.run();
    this.streams.push({
      type: 'recording',
      stream,
      onRequestClose: () => {
        return new Promise((resolve, reject) => {
          console.log('Request close Recording', this.liveId);
          const timeout = setTimeout(
            () => {
              console.warn('Timeout Recording', this.liveId);
              stream.kill('SIGKILL');
            },
            1000 * 60 * 5
          ); // 5 minutes

          stream.on('end', () => {
            clearTimeout(timeout);
            resolve();
          });

          stream.on('error', err => {
            clearTimeout(timeout);
            reject(err);
          });

          stream.quit();
        });
      }
    });

    return stream;
  }

  async mergeRecording() {
    const recordingStream = this.streams.find(s => s.type === 'recording');
    if (recordingStream) {
      recordingStream.stream.kill('SIGKILL');
    }

    const chunkDir = this.persistentDir + '/chunks';
    const files = (await readdir(chunkDir))
      .map(f => parseInt(f.split('.')[0], 10))
      .sort((a, b) => a - b)
      .map(f => `${chunkDir}/${f}.mp4`);
    if (files.length === 0) {
      return;
    }

    if (files.length === 1) {
      return files[0];
    }

    return new Promise<string>((resolve, reject) => {
      const filePath = `${this.persistentDir}/recording.mp4`;
      // 録画は必ず映像と音声を 1 つずつ持つ（encodeToRecording を参照）
      const stream = ffmpeg([
        ...files.flatMap(f => ['-i', f]),
        '-y',
        '-filter_complex',
        `concat=n=${files.length}:v=1:a=1`,
        filePath
      ]);

      stream.on('start', cmd => {
        console.log('Start Merge Recording', this.liveId, cmd);
      });

      stream.on('progress', status => {
        console.log('Progress Merge Recording', this.liveId, status);
      });

      stream.on('error', err => {
        console.warn('Error Merge Recording', this.liveId, err);
        reject(err);
      });

      stream.on('end', () => {
        console.log('End Merge Recording', this.liveId);

        resolve(filePath);
      });

      stream.run();
    });
  }

  async cleanupMergedRecording() {
    await rm(this.persistentDir, { recursive: true });
  }

  async encodeToLowQualityHls() {
    if (this.streams.find(s => s.type === 'low')) {
      return;
    }

    const idx = Math.round(Date.now() / 1000);
    const path = await this.cleanupDirectory('low');

    const stream = ffmpeg([
      ...LIVE_INPUT,
      '-i',
      this.rtmp,
      '-y',
      '-acodec',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-vcodec',
      'libx264',
      '-b:v',
      '800k',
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
      onRequestClose() {
        stream.kill('SIGKILL');

        return Promise.resolve();
      }
    });

    return stream;
  }

  async encodeToAudio() {
    if (this.streams.find(s => s.type === 'audio')) {
      return;
    }

    const idx = Math.round(Date.now() / 1000);
    const path = await this.cleanupDirectory('audio');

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
      onRequestClose() {
        stream.kill('SIGKILL');

        return Promise.resolve();
      }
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
        '-ac',
        '2',
        '-vcodec',
        'libx264',
        '-b:v',
        '1500k',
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
      onRequestClose() {
        stream.kill('SIGKILL');

        return Promise.resolve();
      }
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

      stream.on('start', cmd => {
        console.log('Start Thumbnail', this.liveId, cmd);
      });

      stream.on('error', err => {
        console.warn('Error Thumbnail', this.liveId, err);

        if (err.message.includes('does not contain any stream')) {
          resolve('');
        } else {
          reject(err);
        }
      });

      stream.on('end', () => {
        console.log('End Thumbnail', this.liveId);

        resolve(`${path}/${file}`);
      });

      stream.run();
    });
  }
}

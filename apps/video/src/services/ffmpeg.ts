import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import { redact } from '../utils/redact';

type Events = {
  start: [command: string];
  progress: [status: string];
  error: [error: Error];
  end: [];
};

/** ffmpeg を起動し、終了を `end`（成功）か `error`（失敗・強制終了）で通知する */
export class Ffmpeg extends EventEmitter<Events> {
  private process?: ChildProcess;
  /** エラーの原因を伝えるための、出力の末尾 */
  private lastLines: string[] = [];
  /** 改行がまだ届いていない行 */
  private pendingLine = '';
  private readonly closed: Promise<void>;

  constructor(
    private readonly path: string,
    private readonly args: string[],
    private readonly input?: Readable
  ) {
    super();
    this.closed = new Promise(resolve => {
      this.once('end', () => resolve());
      this.once('error', () => resolve());
    });
  }

  run() {
    const child = spawn(this.path, this.args, {
      stdio: ['pipe', 'ignore', 'pipe']
    });
    this.process = child;

    let isSettled = false;
    const settle = (error?: Error) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      if (error) {
        this.emit('error', error);
      } else {
        this.emit('end');
      }
    };

    child.on('spawn', () =>
      this.emit('start', redact([this.path, ...this.args].join(' ')))
    );
    // 元のエラーには引数がすべて含まれる
    child.on('error', (e: NodeJS.ErrnoException) =>
      settle(new Error(`failed to start ffmpeg: ${e.code}`))
    );
    child.on('close', (code, signal) => {
      this.handleOutput('\n');
      if (signal) {
        settle(new Error(`ffmpeg was killed with signal ${signal}`));
      } else if (code) {
        settle(
          new Error(
            `ffmpeg exited with code ${code}: ${this.lastLines.join('\n')}`
          )
        );
      } else {
        settle();
      }
    });

    // ffmpeg が先に終了した場合の書き込みエラー。結果は close で通知する
    child.stdin.on('error', () => undefined);
    this.input?.pipe(child.stdin);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => this.handleOutput(chunk));
  }

  kill(signal: NodeJS.Signals) {
    this.process?.kill(signal);
  }

  /** 強制終了し、プロセスが終わるまで待つ */
  async stop() {
    this.kill('SIGKILL');
    await this.closed;
  }

  /** 出力ファイルを正しく閉じてから終了させる */
  quit() {
    this.process?.stdin?.write('q');
  }

  private handleOutput(chunk: string) {
    const lines = (this.pendingLine + chunk).split(/[\r\n]+/);
    this.pendingLine = lines.pop() || '';

    for (const line of lines.map(l => l.trim())) {
      if (line.startsWith('frame=')) {
        this.emit('progress', line);
      } else if (line) {
        this.lastLines = [...this.lastLines, redact(line)].slice(-10);
      }
    }
  }
}

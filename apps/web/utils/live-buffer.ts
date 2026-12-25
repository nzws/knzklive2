/** 何秒ぶんの揺れを見て余裕を決めるか */
const WINDOW = 5 * 60 * 1000;
/** 直近の最大の落ち込みに足す余裕（秒） */
const MARGIN = 0.3;
const MIN_TARGET = 0.4;
const MAX_TARGET = 2;
/** 目標よりこれ以上遅れたら、早送りではなくシークで追いつく（秒） */
const JUMP_THRESHOLD = 4;
const STALL_MS = 300;

type Action = { rate: number; jump: boolean };

/**
 * 受信バッファをどれだけ残して再生するかを、回線の揺れに合わせて決める。
 *
 * 残量が普段の水準からどれだけ落ち込んだかを記録し、直近で一番大きい落ち込みを
 * 吸収できる量を目標にする。揺れない回線では短く、揺れる回線では止まらない長さになる。
 */
export class LiveBuffer {
  private dips: { at: number; size: number }[] = [];
  private average: number | undefined;
  private rate = 1;

  constructor(now: number) {
    // 回線の様子が分かるまでの初期値。最初の20秒だけ効く
    this.dips.push({ at: now - WINDOW + 20 * 1000, size: 0.4 });
  }

  get target() {
    const worst = Math.max(0, ...this.dips.map(d => d.size));
    return Math.min(MAX_TARGET, Math.max(MIN_TARGET, worst + MARGIN));
  }

  /** ahead: 再生位置より先にあるバッファの秒数 */
  update(now: number, ahead: number): Action {
    this.dips = this.dips.filter(d => now - d.at < WINDOW);

    if (ahead > this.target + JUMP_THRESHOLD) {
      this.average = undefined;
      this.rate = 1;
      return { rate: 1, jump: true };
    }

    this.average =
      this.average === undefined ? ahead : this.average * 0.9 + ahead * 0.1;
    this.record(now, this.average - ahead);

    const diff = this.average - this.target;
    if (diff > 1) {
      this.rate = 1.15;
    } else if (diff > 0.25) {
      this.rate = 1.05;
    } else if (diff < -0.5) {
      this.rate = 0.9;
    } else if (diff < -0.2) {
      this.rate = 0.95;
    } else if ((this.rate > 1 && diff <= 0) || (this.rate < 1 && diff >= 0)) {
      this.rate = 1;
    }

    return { rate: this.rate, jump: false };
  }

  /** 再生が止まってから動き出すまでの秒数を、足りなかった分として記録する */
  stalled(now: number, seconds: number) {
    this.record(now, (this.average ?? 0) + seconds);
    this.average = undefined;
  }

  private record(now: number, size: number) {
    // 小さい記録は後から来た大きい記録に隠れるので持たない
    this.dips = this.dips.filter(d => d.size > size);
    this.dips.push({ at: now, size });
  }
}

/** ライブ再生中の video の速度と位置を調整し続ける */
export const attachLiveBuffer = (video: HTMLVideoElement) => {
  const buffer = new LiveBuffer(performance.now());
  let lastTime = -1;
  let lastMovedAt = performance.now();
  let started = false;

  const seekToLive = () => {
    const { buffered } = video;
    if (buffered.length) {
      const last = buffered.length - 1;
      const position = Math.max(
        buffered.start(last),
        buffered.end(last) - buffer.target
      );
      // すでに最新に近いときは戻さない
      if (position > video.currentTime) {
        video.currentTime = position;
      }
    }
  };

  const timer = setInterval(() => {
    const now = performance.now();
    const { buffered, currentTime } = video;
    if (!buffered.length || video.paused || video.seeking) {
      lastTime = currentTime;
      lastMovedAt = now;
      return;
    }

    if (currentTime === lastTime) {
      if (now - lastMovedAt < STALL_MS) {
        return;
      }
      // データの欠けた箇所で止まったら、続きのある位置まで飛ばす
      for (let i = 0; i < buffered.length; i++) {
        if (buffered.start(i) > currentTime) {
          video.currentTime = buffered.start(i) + 0.01;
          lastTime = video.currentTime;
          return;
        }
      }
      return;
    }

    // このタイマー自体が遅れることもあるので、再生が進んだ分は除く
    const playedMs = ((currentTime - lastTime) / video.playbackRate) * 1000;
    const stoppedMs = now - lastMovedAt - playedMs;
    if (started && stoppedMs >= STALL_MS && !document.hidden) {
      buffer.stalled(now, stoppedMs / 1000);
    }
    started = true;
    lastTime = currentTime;
    lastMovedAt = now;

    const ahead = buffered.end(buffered.length - 1) - currentTime;
    const { rate, jump } = buffer.update(now, ahead);
    if (video.playbackRate !== rate) {
      video.playbackRate = rate;
    }
    if (jump) {
      seekToLive();
    }
  }, 100);

  return {
    seekToLive,
    destroy: () => {
      clearInterval(timer);
      video.playbackRate = 1;
    }
  };
};

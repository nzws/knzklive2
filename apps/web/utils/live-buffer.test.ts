import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachLiveBuffer, LiveBuffer } from './live-buffer';

const SECOND = 1000;

/** 0.1秒ごとに ahead(経過秒) を渡し、最後の結果を返す */
const run = (
  buffer: LiveBuffer,
  from: number,
  to: number,
  ahead: (t: number) => number
) => {
  let result = { rate: 1, jump: false };
  for (let t = from; t < to; t += 0.1) {
    result = buffer.update(t * SECOND, ahead(t));
  }
  return result;
};

describe('LiveBuffer', () => {
  it('揺れない回線では余裕を短くする', () => {
    const buffer = new LiveBuffer(0);
    expect(buffer.target).toBeCloseTo(0.7);
    run(buffer, 0, 30, () => 0.7);
    expect(buffer.target).toBeCloseTo(0.4);
  });

  it('止まった長さを吸収できるだけ余裕を増やし、落ち着いたら戻す', () => {
    const buffer = new LiveBuffer(0);
    run(buffer, 0, 30, () => 0.5);
    buffer.stalled(30 * SECOND, 1);
    expect(buffer.target).toBeCloseTo(1.8);

    run(buffer, 30, 320, () => 1.8);
    expect(buffer.target).toBeCloseTo(1.8);
    run(buffer, 320, 340, () => 1.8);
    expect(buffer.target).toBeCloseTo(0.4);
  });

  it('止まる前の落ち込みも余裕に反映する', () => {
    const buffer = new LiveBuffer(0);
    run(buffer, 0, 30, t => (Math.abs(t - 25) < 0.05 ? 0.1 : 1.5));
    expect(buffer.target).toBeGreaterThan(1.4);
  });

  it('余裕は2秒を超えない', () => {
    const buffer = new LiveBuffer(0);
    buffer.stalled(0, 20);
    expect(buffer.target).toBe(2);
  });

  it('遅れたら早送り、足りなければゆっくり再生する', () => {
    const buffer = new LiveBuffer(0);
    expect(run(buffer, 0, 5, () => 1.2).rate).toBe(1.05);
    expect(run(buffer, 5, 15, () => 2.5).rate).toBe(1.15);
    expect(run(buffer, 15, 25, () => 0.3).rate).toBeLessThan(1);
  });

  it('大きく遅れたときだけシークする', () => {
    const buffer = new LiveBuffer(0);
    expect(buffer.update(0, 4).jump).toBe(false);
    expect(buffer.update(100, 6)).toEqual({ rate: 1, jump: true });
  });
});

describe('attachLiveBuffer', () => {
  afterEach(() => vi.useRealTimers());

  /** 0.1秒ごとに進むタイマーを、every 回に1回だけ動かす */
  const play = (every: number, isPlaying: (tick: number) => boolean) => {
    let tick: () => void = () => {};
    vi.useFakeTimers({ toFake: ['performance', 'setInterval'] });
    vi.spyOn(globalThis, 'setInterval').mockImplementationOnce(callback => {
      tick = callback as () => void;
      return 0 as unknown as ReturnType<typeof setInterval>;
    });
    const video = {
      currentTime: 0,
      playbackRate: 1,
      paused: false,
      seeking: false,
      buffered: {
        length: 1,
        start: () => 0,
        end: () => video.currentTime + 0.7
      }
    };
    const rates = new Set<number>();
    attachLiveBuffer(video as unknown as HTMLVideoElement);
    for (let i = 1; i <= 100; i++) {
      vi.advanceTimersByTime(100);
      if (isPlaying(i)) {
        video.currentTime += 0.1 * video.playbackRate;
      }
      if (i % every === 0) {
        tick();
        rates.add(video.playbackRate);
      }
    }
    return Math.min(...rates);
  };

  it('タイマーが遅れただけなら、止まったとはみなさない', () => {
    expect(play(4, () => true)).toBe(1);
  });

  it('再生が止まったら余裕を増やす', () => {
    expect(play(1, i => i < 40 || i > 50)).toBeLessThan(1);
  });
});

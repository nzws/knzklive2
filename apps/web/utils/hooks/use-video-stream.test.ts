import { act, renderHook, waitFor } from '@testing-library/react';
import { LiveUrls } from 'api-types/api/v1/lives/_liveId@number/url';
import { beforeEach, expect, test, vi } from 'vitest';

const flv = vi.hoisted(() => ({ supported: true, created: [] as string[] }));
const hls = vi.hoisted(() => ({
  loaded: [] as string[],
  syncPosition: null as number | null
}));

vi.mock('./api/use-api-error', () => ({ useAPIError: () => undefined }));
vi.mock('mpegts.js', () => ({
  default: {
    getFeatureList: () => ({ mseLivePlayback: flv.supported }),
    createPlayer: ({ url }: { url: string }) => {
      flv.created.push(url);
      return { attachMediaElement() {}, load() {}, destroy() {} };
    }
  }
}));
vi.mock('hls.js', () => ({
  default: class {
    static Events = { ERROR: 'error' };
    static isSupported = () => true;
    constructor(readonly config: { liveSyncDuration?: number }) {}
    get liveSyncPosition() {
      return hls.syncPosition;
    }
    loadSource(url: string) {
      hls.loaded.push(url);
    }
    attachMedia() {}
    startLoad() {}
    on() {}
    destroy() {}
  }
}));

const KEY = 'knzklive-live-selected-play-type';
const urls = {
  flvWs: 'flv-ws',
  flvHttp: 'flv-http',
  hlsHq: 'hls-hq',
  hlsLq: 'hls-lq',
  audio: 'audio'
} satisfies LiveUrls;

/** モジュールを読み直して、ページを開いた直後の状態にする */
const openPage = async () => {
  vi.resetModules();
  const { useVideoStream, LivePlayType } = await import('./use-video-stream');
  const ref = { current: document.createElement('video') };
  const mount = () =>
    renderHook(() => useVideoStream('live', ref, urls)).result;
  return { mount, LivePlayType, video: ref.current };
};

beforeEach(() => {
  localStorage.clear();
  flv.supported = true;
  flv.created = [];
  hls.loaded = [];
  hls.syncPosition = null;
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
});

test('何も選んでいなければ FLV で再生し、保存はしない', async () => {
  const { mount } = await openPage();
  expect(mount().current.playType).toBe('flvHttp');
  await waitFor(() => expect(flv.created).toEqual(['flv-http']));
  expect(localStorage.getItem(KEY)).toBeNull();
});

test('以前の保存先に残った HLS は引き継がない', async () => {
  localStorage.setItem('knzklive-live-play-type', '"hlsHq"');
  const { mount } = await openPage();
  expect(mount().current.playType).toBe('flvHttp');
});

test('FLV に対応していなければ HLS で再生し、保存はしない', async () => {
  flv.supported = false;
  const { mount } = await openPage();
  const result = mount();
  await waitFor(() => expect(hls.loaded).toEqual(['hls-hq']));
  expect(result.current.playType).toBe('hlsHq');
  expect(flv.created).toEqual([]);
  expect(localStorage.getItem(KEY)).toBeNull();

  // ブラウザが対応したら FLV に戻る
  flv.supported = true;
  expect((await openPage()).mount().current.playType).toBe('flvHttp');
});

test('自動で下げた画質は再マウントでは保ち、開き直すと戻る', async () => {
  const { mount, LivePlayType } = await openPage();
  const first = mount();
  act(() => first.current.setPlayType(LivePlayType.HlsHq));
  act(() => void first.current.handleToLowerQuality());
  expect(first.current.playType).toBe('hlsLq');
  expect(mount().current.playType).toBe('hlsLq');

  expect((await openPage()).mount().current.playType).toBe('hlsHq');
});

test('選んだ方式は、自動で下げた画質より優先し、次回も使う', async () => {
  const { mount, LivePlayType } = await openPage();
  const result = mount();
  act(() => void result.current.handleToLowerQuality());
  expect(result.current.playType).toBe('flvWs');
  act(() => result.current.setPlayType(LivePlayType.Audio));
  expect(result.current.playType).toBe('audio');

  expect((await openPage()).mount().current.playType).toBe('audio');
});

test('保存された値が不正なら標準に戻す', async () => {
  localStorage.setItem(KEY, '"unknown"');
  const { mount } = await openPage();
  expect(mount().current.playType).toBe('flvHttp');
});

test('低画質では、大きく遅れているときだけ余裕を残した位置まで飛ばす', async () => {
  localStorage.setItem(KEY, '"hlsLq"');
  const { mount, video } = await openPage();
  const result = mount();
  await waitFor(() => expect(hls.loaded).toEqual(['hls-lq']));

  video.currentTime = 10;
  hls.syncPosition = 10.5;
  act(() => result.current.seekToLive());
  expect(video.currentTime).toBe(10);

  hls.syncPosition = 15;
  act(() => result.current.seekToLive());
  expect(video.currentTime).toBe(15);
});

import type Mpegts from 'mpegts.js';
import type Hls from 'hls.js';
import { RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { LiveUrls } from 'api-types/api/v1/lives/_liveId@number/url';
import { useAPIError } from './api/use-api-error';
import { VideoUrls } from 'api-types/api/v1/videos/_liveId@number';
import type { HlsConfig } from 'hls.js';
import { useLocalStorage } from 'react-use';
import { attachLiveBuffer } from '../live-buffer';

export enum LivePlayType {
  FlvHttp = 'flvHttp',
  FlvWs = 'flvWs',
  HlsHq = 'hlsHq',
  HlsLq = 'hlsLq',
  Audio = 'audio'
}

const LowLatency = [
  LivePlayType.FlvHttp,
  LivePlayType.FlvWs,
  LivePlayType.HlsHq,
  LivePlayType.Audio
];

export enum VideoPlayType {
  HlsHq = 'hlsHq'
}

export type PlayType<T> = T extends 'live' ? LivePlayType : VideoPlayType;
type UrlType<T> = T extends 'live' ? LiveUrls : VideoUrls;

let hlsInterface: typeof Hls | undefined;
let mpegtsInterface: typeof Mpegts | undefined;

const isLivePlayType = (type: string | undefined): type is LivePlayType =>
  Object.values(LivePlayType).includes(type as LivePlayType);

const isPlayType = <T extends 'live' | 'video'>(
  entityType: T,
  type: string | undefined
): type is PlayType<T> =>
  entityType === 'live'
    ? isLivePlayType(type)
    : Object.values(VideoPlayType).includes(type as VideoPlayType);

// 自動で切り替えた再生方式。URL の更新による再マウントでは保持し、
// ページを読み込み直したら選んだ方式に戻すため、保存はしない
let liveFallback: LivePlayType | undefined;

export const useVideoStream = <T extends 'live' | 'video'>(
  entityType: T,
  videoTagRef: RefObject<HTMLVideoElement | null>,
  url?: UrlType<T>
) => {
  const mpegtsPlayerRef = useRef<Mpegts.Player | undefined>(undefined);
  const liveBufferRef = useRef<ReturnType<typeof attachLiveBuffer>>(undefined);
  const hlsPlayerRef = useRef<Hls | undefined>(undefined);
  // 以前の `-play-type` には自動で切り替えた結果も保存されていたため、引き継がない
  const [selected, setSelected] = useLocalStorage<PlayType<T>>(
    `knzklive-${entityType}-selected-play-type`
  );
  const [fallback, setFallbackState] = useState(
    entityType === 'live' ? liveFallback : undefined
  );
  const defaultPlayType = (
    entityType === 'live' ? LivePlayType.FlvHttp : VideoPlayType.HlsHq
  ) as PlayType<T>;
  const playType =
    (fallback as PlayType<T> | undefined) ??
    (isPlayType(entityType, selected) ? selected : defaultPlayType);
  const [error, setError] = useState<unknown>();
  useAPIError(error);

  const setFallback = useCallback((type: LivePlayType | undefined) => {
    liveFallback = type;
    setFallbackState(type);
  }, []);

  /** 視聴者が選んだ再生方式に切り替え、次回も使う */
  const setPlayType = useCallback(
    (type: PlayType<T>) => {
      setFallback(undefined);
      setSelected(type);
    },
    [setFallback, setSelected]
  );

  const play = useCallback(async () => {
    if (mpegtsPlayerRef.current) {
      await mpegtsPlayerRef.current.play();
    } else {
      await videoTagRef.current?.play();
    }
  }, [videoTagRef]);

  /** 最新の位置まで飛ばす */
  const seekToLive = useCallback(() => {
    const video = videoTagRef.current;
    if (liveBufferRef.current) {
      liveBufferRef.current.seekToLive();
    } else if (video && hlsPlayerRef.current?.config.liveSyncDuration) {
      // 溜めた分を使い切らない位置まで。すでに最新に近いときは動かさない
      const position = hlsPlayerRef.current.liveSyncPosition;
      if (position && position - video.currentTime > 1) {
        video.currentTime = position;
      }
    } else if (video?.buffered.length) {
      video.currentTime = video.buffered.end(video.buffered.length - 1) - 2;
    }
  }, [videoTagRef]);

  const destroyFlv = useCallback(() => {
    liveBufferRef.current?.destroy();
    liveBufferRef.current = undefined;
    mpegtsPlayerRef.current?.destroy();
    mpegtsPlayerRef.current = undefined;
  }, []);

  const handleFlv = useCallback(
    async (playType: LivePlayType, url: string) => {
      if (!videoTagRef.current) {
        return;
      }

      destroyFlv();

      try {
        const Mpegts = mpegtsInterface || (await import('mpegts.js')).default;
        mpegtsInterface = Mpegts;

        if (!Mpegts.getFeatureList().mseLivePlayback) {
          throw new FlvNotSupportedError();
        }

        // 遅れの調整は attachLiveBuffer で行うので、mpegts.js 側の機能は使わない
        const flvConfig: Partial<Mpegts.Config> = {
          enableWorker: true,
          enableWorkerForMSE: true,
          enableStashBuffer: false,
          autoCleanupSourceBuffer: true
        };

        const player = Mpegts.createPlayer(
          {
            type: playType === LivePlayType.FlvWs ? 'mse' : 'flv',
            isLive: true,
            url
          },
          flvConfig
        );
        mpegtsPlayerRef.current = player;

        player.attachMediaElement(videoTagRef.current);
        player.load();
        liveBufferRef.current = attachLiveBuffer(videoTagRef.current);
      } catch (e) {
        if (e instanceof FlvNotSupportedError) {
          throw e;
        }

        setError(e);
      }
    },
    [videoTagRef, destroyFlv]
  );

  const handleHls = useCallback(
    async (
      url: string,
      playType: LivePlayType | VideoPlayType,
      isLive: boolean
    ) => {
      if (!videoTagRef.current) {
        return;
      }
      if (hlsPlayerRef.current) {
        hlsPlayerRef.current.destroy();
        hlsPlayerRef.current = undefined;
      }

      let player: Hls;
      try {
        const Hls = hlsInterface || (await import('hls.js')).default;
        hlsInterface = Hls;

        if (Hls.isSupported()) {
          if (isLive) {
            let hlsConfig: Partial<HlsConfig> = {
              enableWorker: true,
              liveDurationInfinity: true,
              startFragPrefetch: true,
              progressive: true,
              autoStartLoad: true
            };

            if (LowLatency.includes(playType as LivePlayType)) {
              hlsConfig = {
                ...hlsConfig,
                liveSyncDuration: 0,
                liveMaxLatencyDuration: 5,
                highBufferWatchdogPeriod: 1
              };
            } else {
              // 遅い回線でも止まりにくいように、少し溜めてから再生する
              hlsConfig = {
                ...hlsConfig,
                liveSyncDuration: 4,
                liveMaxLatencyDuration: 10,
                maxLiveSyncPlaybackRate: 1.1
              };
            }

            player = new Hls(hlsConfig);
          } else {
            player = new Hls({
              enableWorker: true
            });
          }
          hlsPlayerRef.current = player;

          player.loadSource(url);
          player.attachMedia(videoTagRef.current);
          player.startLoad();

          player.on(Hls.Events.ERROR, (event, data) => {
            console.warn(event, data);

            if (!data.fatal) {
              return;
            }

            switch (data.type) {
              case Hls.ErrorTypes.NETWORK_ERROR: {
                if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
                  setTimeout(() => {
                    player.loadSource(url);
                    player.startLoad();
                  }, 1000);
                } else {
                  setTimeout(() => {
                    player.startLoad();
                  }, 1000);
                }
                break;
              }
              case Hls.ErrorTypes.MEDIA_ERROR:
                setTimeout(() => {
                  player.recoverMediaError();
                }, 1000);
                break;
              default:
                player.destroy();
                break;
            }
          });
        } else if (
          videoTagRef.current.canPlayType('application/vnd.apple.mpegurl')
        ) {
          videoTagRef.current.src = url;
          return;
        } else {
          throw new Error('HLS is not supported');
        }
      } catch (e) {
        setError(e);
      }
    },
    [videoTagRef]
  );

  const handleToLowerQuality = useCallback(() => {
    if (isLivePlayType(playType)) {
      const qualities = Object.values(LivePlayType);
      const currentIndex = qualities.indexOf(playType);
      const nextQuality = qualities[currentIndex + 1];
      if (nextQuality && nextQuality !== LivePlayType.Audio) {
        setFallback(nextQuality);

        return true;
      }
    }

    return false;
  }, [playType, setFallback]);

  useEffect(() => {
    const video = videoTagRef.current;
    if (!video || !url) {
      return;
    }

    if (entityType === 'live') {
      const live = url as LiveUrls;
      if (playType === LivePlayType.FlvHttp) {
        void (async () => {
          try {
            await handleFlv(playType, live.flvHttp);
          } catch (e) {
            if (e instanceof FlvNotSupportedError) {
              setFallback(LivePlayType.HlsHq);
            }
          }
        })();
      } else if (playType === LivePlayType.FlvWs) {
        void (async () => {
          try {
            await handleFlv(playType, live.flvWs);
          } catch (e) {
            if (e instanceof FlvNotSupportedError) {
              setFallback(LivePlayType.HlsHq);
            }
          }
        })();
      } else if (playType === LivePlayType.HlsHq) {
        void handleHls(live.hlsHq, playType, true);
      } else if (playType === LivePlayType.HlsLq) {
        void handleHls(live.hlsLq, playType, true);
      } else if (playType === LivePlayType.Audio) {
        void handleHls(live.audio, playType, true);
      }
    } else {
      const video = url;
      if (playType === VideoPlayType.HlsHq) {
        // todo: lq でフォールバック？
        if (video.hlsHq) {
          void handleHls(video.hlsHq, playType, false);
        }
      }
    }

    return () => {
      destroyFlv();
      if (hlsPlayerRef.current) {
        hlsPlayerRef.current.destroy();
        hlsPlayerRef.current = undefined;
      }
      if (video) {
        video.pause();
        video.src = '';
      }
    };
  }, [
    videoTagRef,
    url,
    playType,
    destroyFlv,
    handleFlv,
    handleHls,
    entityType,
    setFallback
  ]);

  return {
    playType,
    setPlayType,
    play,
    seekToLive,
    handleToLowerQuality
  } as const;
};

class FlvNotSupportedError extends Error {
  constructor() {
    super('FLV is not supported');
  }
}

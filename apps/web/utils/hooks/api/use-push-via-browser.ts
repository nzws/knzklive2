import { useCallback, useEffect, useRef, useState } from 'react';
import { client } from '~/utils/api/client';
import { useAuth } from '../use-auth';
import { useAPIError } from './use-api-error';

// 始めるときに、受け付けられる前に切れてもつなぎ直す回数
const MAX_CONNECT_ATTEMPTS = 5;

export const usePushViaBrowser = (liveId?: number, isEnded = false) => {
  const { token } = useAuth();
  const [isConnectingWs, setIsConnectingWs] = useState(false);
  const [isConnectedWs, setIsConnectedWs] = useState(false);
  const [isVoiceMuted, setIsVoiceMuted] = useState(false);
  const webSocketRef = useRef<WebSocket | undefined>(undefined);
  const timeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const [audioStream, setAudioStream] = useState<MediaStream>();
  const [websocketError, setWebsocketError] = useState<unknown>();
  const requestConnectingRef = useRef(false);
  // 接続や切断のたびに増やし、古い処理の結果を無視する
  const generationRef = useRef(0);
  // connect の結果を待っている処理に、一度だけ結果を伝える
  const settleRef = useRef<((isReady: boolean) => void) | undefined>(undefined);
  const attemptsRef = useRef(0);
  useAPIError(websocketError);
  const [error, setError] = useState<unknown>();
  useAPIError(error);

  const settle = useCallback((isReady: boolean) => {
    settleRef.current?.(isReady);
    settleRef.current = undefined;
  }, []);

  const reset = useCallback(() => {
    generationRef.current++;
    requestConnectingRef.current = false;
    setIsConnectingWs(false);
    setIsConnectedWs(false);
    try {
      if (webSocketRef.current) {
        webSocketRef.current.close();
        webSocketRef.current = undefined;
      }
    } catch (e) {
      console.warn(e);
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
  }, []);

  const disconnect = useCallback(() => {
    reset();
    settle(false);
  }, [reset, settle]);

  /** 接続を待っている間だけ、始めるのをやめる */
  const cancelConnect = useCallback(() => {
    if (settleRef.current) {
      disconnect();
    }
  }, [disconnect]);

  // 別の配信に移ったときや、画面を離れたときに切断する
  useEffect(() => disconnect, [disconnect, liveId]);

  // 別の端末などで配信が終了したら、マイクの送信と再接続を止める
  const isEndedRef = useRef(isEnded);
  useEffect(() => {
    isEndedRef.current = isEnded;
    if (isEnded) {
      disconnect();
    }
  }, [disconnect, isEnded, liveId]);

  const getPushUrl = useCallback(async () => {
    if (!liveId || !token) {
      throw new Error('liveId/token is required');
    }

    const { body } = await client.v1.streams._liveId(liveId).url.get({
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    return body.websocket.url;
  }, [liveId, token]);

  const open = useCallback(async () => {
    reset();
    const generation = generationRef.current;
    const isCurrent = () => generationRef.current === generation;

    try {
      const url = await getPushUrl();
      if (!isCurrent()) {
        return;
      }
      const ws = new WebSocket(url);
      webSocketRef.current = ws;
      requestConnectingRef.current = true;
      setIsConnectingWs(true);

      ws.onopen = () => {
        console.log('open');
        if (!isCurrent()) {
          return;
        }
        setIsConnectingWs(false);
      };

      ws.onmessage = e => {
        if (!e.data || !isCurrent()) {
          return;
        }

        const data = JSON.parse(e.data as string) as {
          error?: string;
          type?: 'ready';
        };
        if ('error' in data) {
          setWebsocketError(data?.error);
          requestConnectingRef.current = false;
          settle(false);
          return;
        }
        if (data.type === 'ready') {
          setIsConnectedWs(true);
          settle(true);
          return;
        }
      };

      ws.onclose = () => {
        console.log('close');
        if (!isCurrent()) {
          return;
        }
        setIsConnectingWs(false);
        setIsConnectedWs(false);
        webSocketRef.current = undefined;
        if (!requestConnectingRef.current) {
          settle(false);
        } else if (
          settleRef.current &&
          ++attemptsRef.current >= MAX_CONNECT_ATTEMPTS
        ) {
          requestConnectingRef.current = false;
          setError(new Error('配信サーバーに接続できませんでした'));
          settle(false);
        } else {
          timeoutRef.current = setTimeout(() => void open(), 1000);
        }
      };
    } catch (e) {
      console.warn(e);
      if (isCurrent()) {
        setError(e);
        settle(false);
      }
    }
  }, [reset, settle, getPushUrl]);

  /** 配信サーバーに受け付けられたら true、始められなければ false を返す */
  const connect = useCallback(async (): Promise<boolean> => {
    disconnect();
    if (!liveId || isEndedRef.current) {
      return false;
    }

    return new Promise(resolve => {
      settleRef.current = resolve;
      attemptsRef.current = 0;
      void open();
    });
  }, [liveId, disconnect, open]);

  useEffect(() => {
    if (!audioStream) {
      return;
    }

    const tracks = audioStream.getTracks();
    tracks.forEach(track => {
      track.enabled = !isVoiceMuted;
    });
  }, [audioStream, isVoiceMuted]);

  useEffect(() => {
    if (!isConnectedWs) {
      return;
    }

    let recorder: MediaRecorder | undefined;
    let audioStream: MediaStream;
    let isDisposed = false;

    void (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
        // 許可を待つ間に切断された
        if (isDisposed) {
          media.getTracks().forEach(track => track.stop());
          return;
        }

        audioStream = new MediaStream();
        const audioTracks = media.getAudioTracks();
        audioTracks.forEach(track => {
          audioStream.addTrack(track);
        });
        setAudioStream(audioStream);

        const stream = new MediaStream();
        audioStream.getTracks().forEach(track => {
          stream.addTrack(track);
        });

        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = event => {
          if (event.data.size > 0 && !isDisposed) {
            webSocketRef.current?.send(event.data);
          }
        };

        recorder.start(1000 / 30);
      } catch (e) {
        console.error(e);
        if (isDisposed) {
          return;
        }
        setError(e);
        setIsVoiceMuted(true);
      }
    })();

    return () => {
      isDisposed = true;
      try {
        audioStream?.getTracks().forEach(track => track.stop());
        setAudioStream(undefined);
      } catch (e) {
        console.error(e);
      }

      try {
        recorder?.stop();
      } catch (e) {
        console.warn(e);
      }
    };
  }, [isConnectedWs]);

  return {
    isConnectingWs,
    isConnectedWs,
    isVoiceMuted,
    setIsVoiceMuted,
    connect,
    cancelConnect,
    disconnect
  } as const;
};

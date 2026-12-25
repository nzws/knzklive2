import { useCallback, useEffect, useRef, useState } from 'react';
import { client } from '~/utils/api/client';
import { useAuth } from '../use-auth';
import { useAPIError } from './use-api-error';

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
  useAPIError(websocketError);
  const [error, setError] = useState<unknown>();
  useAPIError(error);

  const disconnect = useCallback(() => {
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

  /** 接続を始められたら true を返す */
  const connect = useCallback(async (): Promise<boolean> => {
    disconnect();
    if (!liveId || isEndedRef.current) {
      return false;
    }
    const generation = generationRef.current;
    const isCurrent = () => generationRef.current === generation;

    try {
      const url = await getPushUrl();
      if (!isCurrent()) {
        return false;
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
          return;
        }
        if (data.type === 'ready') {
          setIsConnectedWs(true);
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
        if (requestConnectingRef.current) {
          timeoutRef.current = setTimeout(() => void connect(), 1000);
        }
      };

      return true;
    } catch (e) {
      console.warn(e);
      if (isCurrent()) {
        setError(e);
      }
      return false;
    }
  }, [liveId, disconnect, getPushUrl]);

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
    disconnect
  } as const;
};

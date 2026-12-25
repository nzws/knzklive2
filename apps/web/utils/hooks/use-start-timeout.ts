import { RefObject, useEffect, useRef } from 'react';

/** キーフレームを待つ間（ブラウザ配信では約8秒）に切り替えない長さ */
const START_TIMEOUT = 12 * 1000;

/**
 * 再生を始められないまま時間がたったら onTimeout を呼ぶ。
 * key が変わると数え直し、undefined の間は数えない。
 */
export const useStartTimeout = (
  videoRef: RefObject<HTMLVideoElement | null>,
  key: string | undefined,
  onTimeout: () => void
) => {
  const onTimeoutRef = useRef(onTimeout);
  useEffect(() => {
    onTimeoutRef.current = onTimeout;
  }, [onTimeout]);

  useEffect(() => {
    if (!key) {
      return;
    }

    let waited = 0;
    const timer = setInterval(() => {
      // 裏のタブでは、ブラウザが読み込みを遅らせることがある
      if (document.hidden) {
        return;
      }
      waited += 1000;
      // 映像が届いていれば、別の方式にしても変わらない
      if (waited >= START_TIMEOUT && !videoRef.current?.buffered.length) {
        clearInterval(timer);
        onTimeoutRef.current();
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [key, videoRef]);
};

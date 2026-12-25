import type { Methods } from 'api-types/api/v1/internals/video/signal';
import { client, serverToken } from '../utils/api';
import { DeliveryQueue } from '../utils/delivery-queue';

type Signal = Omit<Methods['post']['reqBody'], 'liveId' | 'serverToken'>;

const queue = new DeliveryQueue();

/** 録画の状態を server に伝える */
export const notifyRecording = (liveId: number, signal: Signal) =>
  queue.add(liveId, () =>
    client.v1.internals.video.signal.$post({
      body: { liveId, ...signal, serverToken }
    })
  );

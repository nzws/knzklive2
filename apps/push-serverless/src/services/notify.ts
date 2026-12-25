import { client, serverToken } from '../utils/api';
import { DeliveryQueue } from '../utils/delivery-queue';

const queue = new DeliveryQueue();

export const isNotifying = () => queue.isActive;

/** 配信の開始と終了を server に伝える */
export const notifyStream = (
  liveId: number,
  action: 'stream:start' | 'stream:stop'
) =>
  queue.add(liveId, () =>
    client.v1.internals.push.action.$post({
      body: { liveId, action, serverToken }
    })
  );

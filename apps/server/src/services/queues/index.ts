import { botFollowQueue, botFollowWorker } from './bot-follow';
import { cronQueue, cronWorker, initializeCronQueue } from './cron';
import { backgroundQueue, webhookQueue, webhookWorkers } from './webhook';

export const queues = [
  webhookQueue,
  backgroundQueue,
  botFollowQueue,
  cronQueue
];

export const initializeQueues = async () => {
  await Promise.all(
    [...queues, ...webhookWorkers, botFollowWorker, cronWorker].map(item =>
      item.waitUntilReady()
    )
  );
  await initializeCronQueue();
};

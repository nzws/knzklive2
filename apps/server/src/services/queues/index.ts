import { cronQueue, cronWorker, initializeCronQueue } from './cron';
import { backgroundQueue, webhookQueue, webhookWorkers } from './webhook';

export const queues = [webhookQueue, backgroundQueue, cronQueue];

export const initializeQueues = async () => {
  await Promise.all(
    [...queues, ...webhookWorkers, cronWorker].map(item =>
      item.waitUntilReady()
    )
  );
  await initializeCronQueue();
};

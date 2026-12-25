import { cronQueue, cronWorker, initializeCronQueue } from './cron';
import { backgroundQueue, webhookQueue, webhookWorkers } from './webhook';

export const queues = [webhookQueue, backgroundQueue, cronQueue];

export const initializeQueues = async () => {
  await Promise.all(
    [...webhookWorkers, cronWorker].map(worker => worker.waitUntilReady())
  );
  await initializeCronQueue();
};

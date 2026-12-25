import { cronQueue } from './cron';
import { backgroundQueue, webhookQueue } from './webhook';

export const queues = [webhookQueue, backgroundQueue, cronQueue];

import { Queue, Worker } from 'bullmq';
import { queueRedis } from '../redis/_client';
import { VideoWatchingLogCache } from '../redis/video-watching-log-cache';
import { liveRecordings } from '../../models';

export type Event = 'daily_video_watching_log';

const name = 'cron';

export const cronQueue = new Queue<undefined, void, Event>(name, {
  connection: queueRedis,
  defaultJobOptions: {
    removeOnComplete: 20,
    removeOnFail: 20
  }
});

const dailyVideoWatchingLog = async () => {
  const ids = await VideoWatchingLogCache.getAllActiveLiveIds();
  await Promise.all(
    ids.map(async id => {
      const cache = new VideoWatchingLogCache(id);
      const count = await cache.getActiveCount(true);

      await liveRecordings.incrementCount(id, count);
      await cache.cleanupAll();
    })
  );

  console.log('dailyVideoWatchingLog', ids);
};

export const cronWorker = new Worker<undefined, void, Event>(
  name,
  async job => {
    const name = job.name;

    if (name === 'daily_video_watching_log') {
      await dailyVideoWatchingLog();
    }
  },
  { connection: queueRedis }
);

cronWorker.on('error', err => {
  console.error('worker error', err);
});

// BullMQ 5 以前の繰り返しジョブは「名前:id:endDate:tz:pattern」というキーで Redis に残っていて、
// BullMQ 6 はこれを見つけるとエラーにするので、残っていれば予約済みのジョブごと消す
const removeLegacyRepeatableJobs = async () => {
  const isLegacy = (key?: string) => !!key?.includes(':');

  const repeatKey = cronQueue.toKey('repeat');
  const keys = await queueRedis.zrange(repeatKey, 0, -1);
  const legacyKeys = keys.filter(isLegacy);
  if (legacyKeys.length === 0) {
    return;
  }

  await queueRedis.zrem(repeatKey, ...legacyKeys);

  const jobs = await cronQueue.getDelayed();
  await Promise.all(
    jobs.filter(job => isLegacy(job.repeatJobKey)).map(job => job.remove())
  );
};

export const initializeCronQueue = async () => {
  await removeLegacyRepeatableJobs();
  await cronQueue.upsertJobScheduler(
    'daily_video_watching_log',
    { pattern: '10 0 * * *' },
    { name: 'daily_video_watching_log' }
  );
};

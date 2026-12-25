import { Job as BullJob, Queue, Worker } from 'bullmq';
import { images, lives } from '../../../models';
import { externalFetch } from '../../../utils/external-fetch';
import { queueRedis } from '../../redis/_client';
import { JobData, JobSystemPushThumbnail, Job } from './types';

type JobResult = {
  success: boolean;
  message?: string;
};

const createQueue = (name: string) =>
  new Queue<JobData['data'], JobResult, JobData['name']>(name, {
    connection: queueRedis,
    defaultJobOptions: {
      removeOnComplete: 20,
      removeOnFail: 20
    }
  });

/** 登録した順に1件ずつ処理する。配信の開始や終了の通知に使う */
export const webhookQueue = createQueue('webhook');
/** 順番を問わず、時間がかかっても他の処理を待たせないもの */
export const backgroundQueue = createQueue('background');

const doPostAction = async <U extends JobData>(
  name: U['name'],
  item: U['data']
) => {
  if (name === 'system:push:thumbnail') {
    const { postBody, data } = item as JobSystemPushThumbnail['data'];
    const live = await lives.get(postBody.liveId);
    if (!live) {
      throw new Error('Live not found');
    }
    await images.createForGeneratedLiveThumbnail(live, data.storageKey);
  } else {
    // do nothing
  }
};

const post = async (
  name: JobData['name'],
  { url, postBody, timeout = 5000 }: Job['data']
) => {
  const init = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: postBody ? JSON.stringify(postBody) : undefined
  };

  // user: は配信者が URL を指定したもの
  return name.startsWith('user:')
    ? externalFetch(
        url,
        { ...init, redirect: 'follow' },
        { timeout, maxBytes: 0 }
      )
    : fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
};

const processor = async (
  job: BullJob<JobData['data'], JobResult, JobData['name']>
): Promise<JobResult> => {
  const response = await post(job.name, job.data);
  if (!response.ok) {
    throw new Error(response.statusText);
  }

  await doPostAction(job.name, job.data);
  return { success: true };
};

export const webhookWorkers = [
  new Worker(webhookQueue.name, processor, { connection: queueRedis }),
  new Worker(backgroundQueue.name, processor, {
    connection: queueRedis,
    concurrency: 10
  })
];
webhookWorkers.forEach(worker =>
  worker.on('error', err => {
    console.error('worker error', err);
  })
);

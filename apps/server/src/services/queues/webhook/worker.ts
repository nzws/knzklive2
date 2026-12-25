import {
  Job as BullJob,
  JobsOptions,
  Queue,
  UnrecoverableError,
  Worker
} from 'bullmq';
import { images, lives } from '../../../models';
import { externalFetch } from '../../../utils/external-fetch';
import { queueRedis } from '../../redis/_client';
import {
  JobData,
  JobSystemPushAction,
  JobSystemPushThumbnail,
  Job
} from './types';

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

/** 必ず届ける必要がある指示の設定。間隔を延ばしながら、約8分間送り直す */
export const RETRY_OPTIONS = {
  attempts: 10,
  backoff: { type: 'exponential', delay: 1000 }
} satisfies JobsOptions;

/** 送り直している間に配信が終了していたら、開始の指示は送らない */
const isOutdated = async (name: JobData['name'], data: JobData['data']) => {
  if (name !== 'system:push:action') {
    return false;
  }
  const { action, liveId } = (data as JobSystemPushAction['data']).postBody;

  return action === 'start' && !!(await lives.get(liveId))?.endedAt;
};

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
  if (await isOutdated(job.name, job.data)) {
    return { success: true, message: 'outdated' };
  }

  const response = await post(job.name, job.data);
  if ([400, 401, 403].includes(response.status)) {
    // 内容が受け付けられなかったので、送り直しても変わらない
    throw new UnrecoverableError(response.statusText);
  }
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

import { Queue, RateLimitError, UnrecoverableError, Worker } from 'bullmq';
import { queueRedis, redis } from '../redis/_client';

// リモートの投稿は、MASTODON_DOMAIN のサーバーの誰かがその人をフォローしていないと届かないことがある。
// ログインした人のハッシュタグ付きの投稿をコメントとして拾えるように、
// ストリーミングに使っているアカウント（bot）でフォローする

const token = process.env.MASTODON_ACCESS_TOKEN || '';
const mastodonDomain = (process.env.MASTODON_DOMAIN || '').toLowerCase();
const isEnabled =
  process.env.ENABLE_BOT_FOLLOW === 'true' && !!token && !!mastodonDomain;

// 知らないアカウントの場合、相手のサーバーへの問い合わせが終わるまで応答が返らない
const TIMEOUT = 30 * 1000;
// 相手のサーバーが一時的に落ちていることがあるので、間隔を延ばしながら約2時間試す
const ATTEMPTS = 8;
// それでも失敗したときに、次のログインで改めて試すまでの時間（秒）
const RETRY_INTERVAL = 60 * 60 * 24;
const MIN_RATE_LIMIT_WAIT = 60 * 1000;
const MAX_RATE_LIMIT_WAIT = 60 * 60 * 1000;

type JobData = { userId: number; account: string };

type MastodonAccount = {
  id: string;
  username: string;
  acct: string;
  url?: string | null;
};

const name = 'bot-follow';

export const botFollowQueue = new Queue<JobData, void, 'follow'>(name, {
  connection: queueRedis,
  defaultJobOptions: {
    attempts: ATTEMPTS,
    backoff: { type: 'exponential', delay: 60 * 1000 },
    removeOnComplete: 20,
    removeOnFail: 20
  }
});

/** フォローが済んでいるか、しばらく試さないことの記録 */
const getKey = (userId: number) => `botFollow:${mastodonDomain}:${userId}`;

/**
 * ログインした人を bot でフォローする処理を予約する
 *
 * 一度フォローした人は、その後フォローが外れていてもフォローし直さない。
 * キューに追加できるまで時間がかかることがあるので、ログインの処理では完了を待たない
 */
export const requestBotFollow = async (user: {
  id: number;
  account: string;
}) => {
  // 同じサーバーの人の投稿は、フォローしなくても届く
  if (!isEnabled || user.account.endsWith(`@${mastodonDomain}`)) {
    return;
  }

  try {
    if (await redis.exists(getKey(user.id))) {
      return;
    }
    await botFollowQueue.add(
      'follow',
      { userId: user.id, account: user.account },
      // 処理が終わるまで、同じ人の分は追加しない
      { deduplication: { id: String(user.id) } }
    );
  } catch (e) {
    console.warn('failed to request bot follow', e);
  }
};

const request = async (method: 'GET' | 'POST', path: string) => {
  const response = await fetch(`https://${mastodonDomain}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT)
  });

  if (response.status === 429) {
    const reset = Date.parse(response.headers.get('X-RateLimit-Reset') || '');
    const wait = (reset || 0) - Date.now();
    await botFollowQueue.rateLimit(
      Math.min(Math.max(wait, MIN_RATE_LIMIT_WAIT), MAX_RATE_LIMIT_WAIT)
    );
    throw Worker.RateLimitError();
  }

  return response;
};

/** 検索結果には似た名前のアカウントも含まれる */
const isSameAccount = (account: string, found: MastodonAccount) => {
  const [username, domain] = account.split('@');
  if (found.username.toLowerCase() !== username) {
    return false;
  }

  // Web とアカウントのドメインが異なるサーバーでは、acct のドメインがログイン先と一致しない
  return (
    found.acct.toLowerCase() === account ||
    (!!found.url &&
      URL.canParse(found.url) &&
      new URL(found.url).host === domain)
  );
};

const createError = (action: string, response: Response, error?: string) => {
  const message = `${action}: ${response.status} ${error || ''}`;

  if ([401, 403].includes(response.status)) {
    // 設定を直した後、次のログインで試せるように、ここでは何も記録しない
    console.error(
      'bot follow: check the scopes of MASTODON_ACCESS_TOKEN (read:accounts, write:follows)',
      message
    );
    return new UnrecoverableError(message);
  }

  return new Error(message);
};

const getError = async (response: Response) =>
  ((await response.json().catch(() => null)) as { error?: string } | null)
    ?.error;

const follow = async ({ userId, account }: JobData) => {
  if (await redis.exists(getKey(userId))) {
    return;
  }

  const query = new URLSearchParams({
    q: account,
    resolve: 'true',
    limit: '5'
  }).toString();
  const search = await request('GET', `/api/v1/accounts/search?${query}`);
  if (!search.ok) {
    throw createError('search', search, await getError(search));
  }

  const found = ((await search.json()) as MastodonAccount[]).find(item =>
    isSameAccount(account, item)
  );
  if (!found) {
    throw new Error('Account not found');
  }

  // フォロー済みの場合は何も変わらない。承認制のアカウントには申請を送った状態になる
  const response = await request(
    'POST',
    `/api/v1/accounts/${encodeURIComponent(found.id)}/follow`
  );
  if (!response.ok) {
    const error = await getError(response);
    // ブロックされているなど、相手をフォローできない。権限の不足も 403 だが、文言が異なる
    const isRefused =
      response.status === 403 && error === 'This action is not allowed';
    if (!isRefused) {
      throw createError('follow', response, error);
    }
  }

  await redis.set(getKey(userId), 'done');
};

export const botFollowWorker: Worker<JobData, void, 'follow'> = new Worker(
  name,
  async job => {
    try {
      await follow(job.data);
    } catch (e) {
      const isTemporary = !(
        e instanceof UnrecoverableError || e instanceof RateLimitError
      );
      if (isTemporary && job.attemptsMade + 1 >= ATTEMPTS) {
        await redis.set(
          getKey(job.data.userId),
          'failed',
          'EX',
          RETRY_INTERVAL
        );
      }
      throw e;
    }
  },
  {
    connection: queueRedis,
    // 無効にしている間は、残っている分を取り出さない
    autorun: isEnabled,
    // bot のサーバーの回数制限（5分で300回）を使い切らないようにする
    limiter: { max: 20, duration: 60 * 1000 }
  }
);

botFollowWorker.on('error', err => {
  console.error('worker error', err);
});

import { redis } from './_client';

/** 一定時間内の回数を数え、上限を超えたら false を返す */
export const checkRateLimit = async (
  key: string,
  limit: number,
  seconds: number
) => {
  const window = Math.floor(Date.now() / 1000 / seconds);
  const name = `rateLimit:${key}:${window}`;
  const results = await redis
    .multi()
    .incr(name)
    .expire(name, seconds * 2)
    .exec();

  return Number(results?.[0][1]) <= limit;
};

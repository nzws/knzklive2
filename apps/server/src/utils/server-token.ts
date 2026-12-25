import crypto from 'crypto';

const hash = (value: string) =>
  crypto.createHash('sha256').update(value).digest();

/** 設定が空の場合は、どんな値も受け付けない */
export const verifyServerToken = (token: unknown) => {
  const serverToken = process.env.SERVER_TOKEN;

  return (
    !!serverToken &&
    typeof token === 'string' &&
    crypto.timingSafeEqual(hash(token), hash(serverToken))
  );
};

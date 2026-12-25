import { USERNAME_REGEX } from './constants';

/** `ユーザー名@ドメイン` の形になっているか */
export const isValidAccount = (account: string) => {
  const [username, domain, ...rest] = account.split('@');

  return USERNAME_REGEX.test(username) && !!domain && rest.length === 0;
};

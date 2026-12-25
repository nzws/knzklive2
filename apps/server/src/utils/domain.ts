import isValidDomain from 'is-valid-domain';
import { domainToASCII } from 'url';

/**
 * 利用者が入力した文字列からサーバーのドメインを取り出す
 *
 * `https://example.com/@user` や `@user@example.com`、全角や大文字、国際化ドメインも受け付ける
 */
export const parseDomain = (input: string) => {
  const host = input
    .normalize('NFKC')
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split(/[/?#\\]/)[0]
    .split('@')
    .slice(-1)[0]
    .trim();
  // ポート番号などは domainToASCII が読み飛ばすことがある
  const domain = /[:\s%]/.test(host)
    ? ''
    : domainToASCII(host).replace(/\.$/, '');

  return isValidDomain(domain) ? domain : undefined;
};

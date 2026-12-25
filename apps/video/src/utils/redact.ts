import { inspect } from 'util';

/** ログに残す文字列から、視聴や配信に使えるトークンを取り除く */
export const redact = (text: string) =>
  text
    .replace(/([?&]\w*token=)[^&\s"']+/gi, '$1***')
    .replace(/\b(\d+)_\w{16,}/g, '$1_***');

/** エラーにはパスや引数も含まれるので、文字列にしてから取り除く */
export const describeError = (e: unknown) => redact(inspect(e));

/** クエリを含まない URL */
export const withoutQuery = (url: string) => redact(url.split('?')[0]);

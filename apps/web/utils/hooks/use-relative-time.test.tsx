import { renderHook } from '@testing-library/react';
import { FC, PropsWithChildren } from 'react';
import { IntlProvider } from 'react-intl';
import { expect, test } from 'vitest';
import ja from '~/locales/ja.json';
import en from '~/locales/en.json';
import { useRelativeTime } from './use-relative-time';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const render = (ago: number, locale: 'ja' | 'en') => {
  const Wrapper: FC<PropsWithChildren> = ({ children }) => (
    <IntlProvider locale={locale} messages={{ ja, en }[locale]}>
      {children}
    </IntlProvider>
  );
  const date = new Date(Date.now() - ago);
  return renderHook(() => useRelativeTime(date), { wrapper: Wrapper }).result
    .current;
};

test.each([
  [30 * SECOND, '数秒前'],
  [5 * MINUTE + SECOND, '5 分前'],
  [3 * HOUR + SECOND, '3 時間前'],
  [49 * HOUR, '2 日前']
])('%d ミリ秒前 → %s', (ago, text) => {
  expect(render(ago, 'ja')).toBe(text);
});

test('英語', () => {
  expect(render(5 * MINUTE + SECOND, 'en')).toBe('5 minutes ago');
});

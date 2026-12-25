import { expect, test } from 'vitest';
import { parseDomain } from './domain';

test.each([
  ['example.com', 'example.com'],
  [' Example.COM ', 'example.com'],
  ['example.com.', 'example.com'],
  ['example.com。', 'example.com'],
  ['https://example.com/@user?a=b', 'example.com'],
  ['@user@example.com', 'example.com'],
  ['user@example.com', 'example.com'],
  ['ｅｘａｍｐｌｅ．ｃｏｍ', 'example.com'],
  ['＠user＠example。com', 'example.com'],
  ['日本語.jp', 'xn--wgv71a119e.jp'],
  ['https://日本語.jp/', 'xn--wgv71a119e.jp']
])('%s から %s を取り出す', (input, expected) => {
  expect(parseDomain(input)).toBe(expected);
});

test.each([
  '',
  '   ',
  '@user',
  'localhost',
  '127.0.0.1',
  '0x7f.1',
  '[::1]',
  'https://',
  'exa mple.com',
  'example.com:3000',
  'example.com%2f.example.net'
])('%s は受け付けない', input => {
  expect(parseDomain(input)).toBeUndefined();
});

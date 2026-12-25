import { expect, test } from 'vitest';
import en from './en.json';
import ja from './ja.json';

test('日本語と英語で同じキーを持つ', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
});

test('埋め込む変数が一致する', () => {
  const variables = (text: string) =>
    Array.from(new Set(text.match(/\{\w+/g))).sort();
  for (const key of Object.keys(ja) as (keyof typeof ja)[]) {
    expect([key, variables(en[key])]).toEqual([key, variables(ja[key])]);
  }
});

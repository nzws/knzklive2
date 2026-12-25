import type { JSONSchemaType } from 'ajv';
import { expect, test } from 'vitest';
import { validate, validateWithType } from './validate';

type Body = { id: number; name?: string };

const schema: JSONSchemaType<Body> = {
  type: 'object',
  properties: {
    id: { type: 'number' },
    name: { type: 'string', maxLength: 3, nullable: true }
  },
  required: ['id'],
  additionalProperties: false
};

test('クエリ文字列の数値を変換して受け付ける', () => {
  const data: unknown = { id: '12' };
  expect(validateWithType(schema, data)).toBe(true);
  expect(data).toEqual({ id: 12 });
});

test.each([
  [{}],
  [{ id: 'abc' }],
  [{ id: 1, name: 'long' }],
  [{ id: 1, extra: true }],
  [undefined],
  ['text']
])('不正な値を拒否する: %j', data => {
  expect(validateWithType(schema, data)).toBe(false);
});

test('エラーの内容を返す', () => {
  expect(validate(schema, {} as Body)).toEqual({
    valid: false,
    errors: "data must have required property 'id'"
  });
});

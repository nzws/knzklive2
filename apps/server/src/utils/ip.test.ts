import { expect, test } from 'vitest';
import { normalizeIP } from './ip';

test.each([
  ['192.0.2.1', '192.0.2.1'],
  [' 192.0.2.1 ', '192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
  ['2001:db8:1:2::1', '2001:db8:1:2::/64'],
  ['2001:db8::1', '2001:db8:0:0::/64'],
  ['::1', '0:0:0:0::/64'],
  ['::ffff:192.0.2.1', '192.0.2.1'],
  ['', undefined],
  ['unknown', undefined],
  ['192.0.2.1, 192.0.2.2', undefined]
])('%s を %s にそろえる', (value, expected) => {
  expect(normalizeIP(value)).toBe(expected);
});

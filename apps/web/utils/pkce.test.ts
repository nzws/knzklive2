import { expect, it } from 'vitest';
import { createCodeVerifier, getCodeChallenge } from './pkce';

it('RFC 7636 の例と同じ値になる', async () => {
  expect(
    await getCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
  ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

it('毎回異なる 43 文字の値を作る', () => {
  const verifier = createCodeVerifier();
  expect(verifier).toMatch(/^[\w-]{43}$/);
  expect(createCodeVerifier()).not.toBe(verifier);
});

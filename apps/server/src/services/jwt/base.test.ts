import * as jose from 'jose';
import { expect, test } from 'vitest';
import { alg, JWT } from './_base';

class TestJWT extends JWT {
  create(payload: jose.JWTPayload, expire = '1h') {
    return this.sign(payload, expire);
  }
}

const createKeys = async () => {
  const pair = await jose.generateKeyPair(alg, { extractable: true });
  const encode = async (key: typeof pair.publicKey) =>
    Buffer.from(JSON.stringify(await jose.exportJWK(key))).toString('base64');
  return [await encode(pair.privateKey), await encode(pair.publicKey)] as const;
};

test('保存した鍵で署名し、別のインスタンスで検証できる', async () => {
  const keys = await createKeys();
  const token = await new TestJWT('a', ...keys).create({ liveId: 1 });
  expect(await new TestJWT('a', ...keys).verify(token)).toMatchObject({
    liveId: 1,
    sub: 'a',
    iss: 'github.com/nzws/knzklive2'
  });
});

test('用途・鍵・期限・署名のいずれかが違えば拒否する', async () => {
  const keys = await createKeys();
  const jwt = new TestJWT('a', ...keys);
  const token = await jwt.create({ liveId: 1 });

  expect(await new TestJWT('b', ...keys).verify(token)).toBeUndefined();
  expect(
    await new TestJWT('a', ...(await createKeys())).verify(token)
  ).toBeUndefined();
  expect(
    await jwt.verify(await jwt.create({ liveId: 1 }, '-1s'))
  ).toBeUndefined();

  const [header, , signature] = token.split('.');
  const forged = Buffer.from(
    JSON.stringify({ ...jose.decodeJwt(token), liveId: 2 })
  ).toString('base64url');
  expect(
    await jwt.verify([header, forged, signature].join('.'))
  ).toBeUndefined();
  expect(
    await jwt.verify(new jose.UnsecuredJWT({ liveId: 1 }).encode())
  ).toBeUndefined();
});

test('公開鍵だけを書き出す', async () => {
  const jwk = await new TestJWT('a', ...(await createKeys())).exportPublicKey();
  expect(Object.keys(jwk).sort()).toEqual(['e', 'kty', 'n']);
});

import { beforeEach, expect, it } from 'vitest';
import { deflateSync, crc32 } from 'node:zlib';
import {
  api,
  control,
  createLive,
  loginAsStreamer,
  recorded,
  type TestStreamer
} from '../support/helpers.ts';
import { MOCK_URL } from '../support/config.ts';

beforeEach(() => control('reset', {}));

const png = (width: number, height: number, alpha: number) => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 4, alpha);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0))
  ]);
};

const upload = (streamer: TestStreamer, file: Buffer, tenantId?: number) => {
  const form = new FormData();
  form.append('tenantId', String(tenantId ?? streamer.tenantId));
  form.append('file', new Blob([new Uint8Array(file)]), 'image.png');
  return api('POST', '/v1/streams/thumbnail', {
    token: streamer.token,
    body: form
  });
};

it.each([
  ['jpeg', 255, 'ffd8ff'],
  ['png', 128, '89504e47']
])(
  '画像を縮小し %s でアップロードして、配信のサムネイルに使える',
  async (extension, alpha, magic) => {
    const streamer = await loginAsStreamer();
    const { status, body } = await upload(streamer, png(3840, 1000, alpha));
    expect(status).toBe(200);
    expect(body).toEqual({
      id: expect.any(Number),
      publicUrl: expect.stringMatching(
        new RegExp(
          `^${MOCK_URL}/s3/static-bucket/live_thumbnails/${streamer.tenantId}/custom/[0-9a-f-]{36}\\.${extension}$`
        )
      )
    });

    const [put] = await recorded('/s3/');
    expect(put.method).toBe('PUT');
    expect(put.headers['x-amz-acl']).toBe('private');
    // R2 など互換ストレージ向けに、新しい SDK 既定のチェックサムは付けない
    expect(
      Object.keys(put.headers).filter(h => /checksum|trailer/.test(h))
    ).toEqual([]);
    const file = Buffer.from(put.bodyBase64, 'base64');
    expect(file.subarray(0, magic.length / 2).toString('hex')).toBe(magic);
    if (extension === 'png') {
      expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([
        1920, 500
      ]);
    }

    const live = await createLive(streamer, {
      customThumbnailId: body.id,
      config: { preferThumbnailType: 'custom' }
    });
    expect(live.thumbnail).toEqual(body);
  }
);

it('画像でないファイル、他人のテナント、大きすぎるファイルは拒否する', async () => {
  const streamer = await loginAsStreamer();
  const other = await loginAsStreamer();
  expect((await upload(streamer, Buffer.from('not image'))).status).toBe(500);
  expect(await upload(streamer, png(1, 1, 255), other.tenantId)).toMatchObject({
    status: 400,
    body: { errorCode: 'tenant_not_found' }
  });
  expect(
    (await upload(streamer, Buffer.alloc(5 * 1024 * 1024 + 1))).status
  ).toBeGreaterThanOrEqual(400);
  expect(await recorded('/s3/')).toEqual([]);
});

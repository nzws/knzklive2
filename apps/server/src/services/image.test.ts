import sharp from 'sharp';
import { expect, test } from 'vitest';
import { formatImage } from './image';

const create = (width: number, height: number, alpha: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha }
    }
  })
    .png()
    .toBuffer();

test.each([
  ['縦横比を保って縮小する', 4000, 1000, 1, [1920, 480, 'jpeg']],
  ['拡大はしない', 100, 50, 1, [100, 50, 'jpeg']],
  ['透過画像は PNG のまま', 100, 50, 0.5, [100, 50, 'png']]
] as const)('%s', async (_, width, height, alpha, expected) => {
  const result = await formatImage(await create(width, height, alpha));
  const output = await sharp(result.buffer).metadata();
  expect([output.width, output.height, output.format]).toEqual(expected);
  expect(result.extension).toBe(expected[2]);
  expect(result.metadata.width).toBe(width);
});

test('カメラの向きの情報どおりに回してから保存する', async () => {
  const photo = await sharp(await create(400, 200, 1))
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const output = await sharp((await formatImage(photo)).buffer).metadata();
  expect([output.width, output.height, output.orientation]).toEqual([
    200,
    400,
    undefined
  ]);
});

test('画像以外は失敗する', async () => {
  await expect(formatImage(Buffer.from('not an image'))).rejects.toThrow();
});

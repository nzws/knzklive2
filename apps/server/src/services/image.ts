import sharp from 'sharp';

const FORMATS = ['jpeg', 'png', 'webp', 'gif', 'heif'];
// 8K の1.5倍
const MAX_PIXELS = 50_000_000;

export const formatImage = async (buffer: Buffer) => {
  const image = sharp(buffer, { limitInputPixels: MAX_PIXELS }).timeout({
    seconds: 20
  });
  const metadata = await image.metadata();
  if (!FORMATS.includes(metadata.format)) {
    throw new Error(`Unsupported image format: ${metadata.format}`);
  }
  if (metadata.width * metadata.height > MAX_PIXELS) {
    throw new Error('Image is too large');
  }
  const stats = await image.stats();

  const extension = stats.isOpaque ? 'jpeg' : 'png';
  const newBuffer = await image
    // 向きの情報は保存時に消えるので、先に画像そのものを回しておく
    .autoOrient()
    .resize({
      width: 1920,
      height: 1080,
      fit: 'inside',
      withoutEnlargement: true
    })
    .toFormat(extension)
    .toBuffer();

  return {
    buffer: newBuffer,
    extension,
    metadata
  };
};

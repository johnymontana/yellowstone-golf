/** public/icons/*.png from icon.svg: node tools/icons.mjs */
import sharp from 'sharp';

for (const size of [180, 192, 512])
  await sharp('public/icons/icon.svg', { density: (72 * size) / 32 })
    .resize(size)
    .flatten({ background: '#0b0a0a' })
    .png({ palette: true })
    .toFile(`public/icons/${size}.png`);

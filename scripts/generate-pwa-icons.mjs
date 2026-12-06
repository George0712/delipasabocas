// Genera los íconos PNG a partir de public/favicon.svg.
//   npm run icons
import sharp from 'sharp';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');
const outDir = join(publicDir, 'icons');
const sizes = [72, 96, 128, 144, 152, 192, 384, 512];

const svg = await readFile(join(publicDir, 'favicon.svg'), 'utf8');

// Versión a sangre (sin esquinas redondeadas) para iOS y los íconos
// "maskable": el sistema recorta la forma, y la empanada queda dentro
// de la zona segura (80 % central).
const fullBleed = svg
  .replace('<rect width="64" height="64" rx="15" fill="url(#bg)" />', '<rect width="64" height="64" fill="url(#bg)" />')
  .replace('<rect width="64" height="64" rx="15" fill="url(#glow)" />', '<rect width="64" height="64" fill="url(#glow)" />')
  .replace(/<rect x="0.75"[^>]*\/>/, '')
  .replace('<!-- Empanada dorada con repulgue -->', '<g transform="translate(32 32) scale(0.78) translate(-32 -32)">')
  .replace('</svg>', '</g>\n</svg>');

async function render(source, size, out) {
  const density = Math.ceil((72 * size) / 64) * 2;
  await sharp(Buffer.from(source), { density })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(join(publicDir, out));
  console.log(out);
}

await mkdir(outDir, { recursive: true });
await render(svg, 32, 'favicon-32.png');
await render(fullBleed, 180, 'apple-touch-icon.png');
for (const size of sizes) {
  await render(fullBleed, size, `icons/icon-${size}x${size}.png`);
}

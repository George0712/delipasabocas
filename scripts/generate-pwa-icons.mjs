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

// Ícono pequeño de las notificaciones (Android lo pinta de un solo color:
// solo cuenta la silueta). Empanada blanca sobre fondo transparente.
const crimp = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="3.6" \/>/g)]
  .map(([, cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="3.6" />`)
  .join('');
const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 8 48 48">
  <g fill="#fff" transform="translate(32 32) scale(1.05) translate(-32 -30)">${crimp}<path d="M13 41a19 19 0 0 1 38 0Z" /></g>
</svg>`;
await render(badge, 96, 'icons/badge-96x96.png');


// Después de compilar: deja en version.json qué commit es esta versión. Con eso
// se sabe qué hay publicado (https://delisana.netlify.app/version.json) y a cuál
// se vuelve si algo sale mal. ANTERIOR la pone publicar.yml: lo publicado hasta ahora.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const git = (...args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const version = {
  commit: git('rev-parse', 'HEAD') || null,
  compilada: new Date().toISOString(),
  // Compilada en un equipo con cambios sin subir: no es exactamente ese commit.
  ...(git('status', '--porcelain', '--untracked-files=no') ? { conCambios: true } : {}),
  anterior: process.env.ANTERIOR || null,
};
writeFileSync('dist/delipasabocas/browser/version.json', JSON.stringify(version) + '\n');
console.log(`version.json: ${version.commit}`);

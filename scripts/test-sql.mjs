// Crea una base local desde cero (esquema + migraciones en orden) y corre
// las pruebas de supabase/tests. Necesita psql y un Postgres local:
//   npm run test:sql        (usa PGHOST, PGPORT, PGUSER y PGPASSWORD)
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const host = process.env.PGHOST ?? '127.0.0.1';
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  // Borra y crea una base: nunca contra un servidor que no sea este equipo.
  console.error(`Solo se corre contra un Postgres local, no contra ${host}.`);
  process.exit(1);
}
const DB = 'delipasabocas_pruebas';
const env = { ...process.env, PGHOST: host, PGUSER: process.env.PGUSER ?? 'postgres', PGCLIENTENCODING: 'UTF8' };

function psql(database, sql, name) {
  const run = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', database, '-f', '-'], {
    input: sql,
    encoding: 'utf8',
    env,
  });
  if (run.status !== 0) {
    console.error(`✗ ${name}\n${run.stderr || run.error}`);
    process.exit(1);
  }
}

const read = (path) => readFileSync(path, 'utf8');
const list = (dir, end) => readdirSync(dir).filter((f) => f.endsWith(end)).sort();

psql('postgres', `drop database if exists ${DB};\ncreate database ${DB};`, 'crear la base');
psql(DB, read('supabase/tests/entorno-local.sql'), 'entorno-local.sql');
psql(DB, read('supabase/schema.sql'), 'schema.sql');
psql(DB, "insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001');\n" +
  "insert into profiles (id, role) values ('00000000-0000-0000-0000-000000000001', 'admin');", 'perfil de prueba');
for (const file of list('supabase/migrations', '.sql')) {
  // pg_net no existe fuera de Supabase: entorno-local.sql trae un reemplazo.
  const sql = read(`supabase/migrations/${file}`).replace(/^create extension if not exists pg_net.*$/gm, '');
  psql(DB, `begin;\n${sql}\ncommit;`, file);
}
for (const file of list('supabase/tests', '.test.sql')) {
  psql(DB, read(`supabase/tests/${file}`), file);
  console.log(`✓ ${file}`);
}
psql('postgres', `drop database ${DB};`, 'borrar la base');

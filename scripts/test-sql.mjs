// Crea una base local desde cero (esquema + migraciones en orden) y corre
// las pruebas de supabase/tests. Necesita psql y un Postgres local:
//   npm run test:sql        (usa PGHOST, PGPORT, PGUSER y PGPASSWORD)
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

import { restoreSql } from './restaurar-copia.mjs';

const host = process.env.PGHOST ?? '127.0.0.1';
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  // Borra y crea una base: nunca contra un servidor que no sea este equipo.
  console.error(`Solo se corre contra un Postgres local, no contra ${host}.`);
  process.exit(1);
}
const DB = 'delipasabocas_pruebas';
const env = { ...process.env, PGHOST: host, PGUSER: process.env.PGUSER ?? 'postgres', PGCLIENTENCODING: 'UTF8' };

function psql(database, sql, name) {
  const run = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', database, '-f', '-'], {
    input: sql,
    encoding: 'utf8',
    env,
  });
  if (run.status !== 0) {
    console.error(`✗ ${name}\n${run.stderr || run.error}`);
    process.exit(1);
  }
  return run.stdout;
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

// La copia del panel vuelve entera a una base vacía, sin avisos ni usos de cupón de más.
const TABLES = ['orders', 'order_items', 'payments', 'status_history', 'products', 'campaigns', 'coupons', 'business_settings'];
const everything = `select json_build_object(${TABLES.map(
  (t) => `'${t}', (select coalesce(json_agg(x order by x.id), '[]') from public.${t} x)`,
).join(', ')});`;
const RESTORED = `${DB}_restaurada`;
psql('postgres', `drop database if exists ${RESTORED};\ncreate database ${RESTORED} template ${DB};`, 'crear la base para restaurar');
psql(DB, `
  insert into campaigns (id, name, headline, starts_on, ends_on) values (md5('c')::uuid, 'Amor y amistad', 'Dilo con ''pasabocas'' \\ 100%', '2027-09-01', '2027-09-20');
  insert into products (id, name, price, campaign_id) values (md5('p')::uuid, 'Combo "especial"', 60000, md5('c')::uuid);
  insert into coupons (id, code, max_uses, used_count) values (md5('u')::uuid, 'COPIA1', 1, 1);
  insert into orders (id, order_number, customer_name, customer_phone, address, notes, delivery_date, subtotal, shipping_cost, total, status, coupon_code, shipping_discount)
    values (md5('o')::uuid, 'DPB-COPIA', 'D''Angelo 🎁', '3000000001', 'Calle 1', E'Línea 1\\nLínea 2 \\\\ $q$', '2027-09-10', 60000, 0, 60000, 'delivered', 'COPIA1', 4000);
  insert into order_items (order_id, product_id, product_name, quantity, unit_price, subtotal) values (md5('o')::uuid, md5('p')::uuid, 'Combo "especial"', 1, 60000, 60000);
  insert into payments (order_id, method, validated, validated_at) values (md5('o')::uuid, 'nequi', true, now());
  insert into status_history (order_id, status) values (md5('o')::uuid, 'payment_validated'), (md5('o')::uuid, 'delivered');
  update business_settings set nequi = '3001112222', shipping_zones = '[{"name": "El Concorde", "town": "Malambo", "cost": 3000}]';`, 'datos para la copia');
const tables = psql(DB, everything, 'sacar la copia');
const restore = restoreSql({ app: 'delipasabocas', version: 1, tables: JSON.parse(tables) });
const jobs = () => psql(RESTORED, 'select count(*) from push_jobs;', 'contar avisos');
const before = jobs();
psql(RESTORED, restore, 'restaurar la copia');
psql(RESTORED, restore, 'restaurar la copia otra vez');
if (psql(RESTORED, everything, 'leer lo restaurado') !== tables || jobs() !== before) {
  console.error('✗ lo restaurado no es igual a la copia');
  process.exit(1);
}
console.log('✓ restaurar-copia.mjs');
psql('postgres', `drop database ${RESTORED};\ndrop database ${DB};`, 'borrar las bases');

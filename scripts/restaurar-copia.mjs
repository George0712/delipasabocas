// Convierte una copia guardada desde el panel (Ajustes → Copia y ventas) en el SQL que la devuelve a la base:
//   node scripts/restaurar-copia.mjs delisana-copia-2027-01-15.json > restaurar.sql
// Se corre en el SQL Editor de Supabase, en una base que ya tenga schema.sql y las migraciones.
// Solo agrega lo que falta: no pisa ni borra ninguna fila que ya exista. Los ajustes sí vuelven a los de la copia.
// Las fotos no están en la copia, solo su dirección.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** En este orden cada fila encuentra a la que apunta. */
const ORDER = ['campaigns', 'products', 'coupons', 'orders', 'order_items', 'payments', 'status_history'];

const literal = (rows) => `'${JSON.stringify(rows).replaceAll("'", "''")}'`;

/** Solo las columnas que trae la copia: las que se agregaron después quedan con su valor de siempre. */
function insert(table, rows, conflict) {
  if (rows.length === 0) {
    return `-- ${table}: sin filas`;
  }
  const columns = Object.keys(rows[0]).map((column) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(column)) {
      throw new Error(`Columna con un nombre raro en ${table}: ${column}`);
    }
    return column;
  });
  const list = columns.join(', ');
  return `insert into public.${table} (${list})\nselect ${list} from json_populate_recordset(null::public.${table}, ${literal(rows)})\n${conflict(columns)};`;
}

export function restoreSql(backup) {
  if (backup?.app !== 'delipasabocas' || backup.version !== 1) {
    throw new Error('Ese archivo no es una copia de la tienda.');
  }
  const { tables } = backup;
  return [
    'begin;',
    // Sin esto, cada pedido restaurado mandaría un aviso de pedido nuevo y movería los cupones.
    'set local session_replication_role = replica;',
    ...ORDER.map((table) => insert(table, tables[table], () => 'on conflict (id) do nothing')),
    insert('business_settings', tables.business_settings, (columns) =>
      `on conflict (id) do update set ${columns.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`),
    'commit;',
    '',
  ].join('\n\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) {
    console.error('Falta el archivo: node scripts/restaurar-copia.mjs copia.json > restaurar.sql');
    process.exit(1);
  }
  process.stdout.write(restoreSql(JSON.parse(readFileSync(process.argv[2], 'utf8'))));
}

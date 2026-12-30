-- =====================================================================
-- Prueba de 20270107_registro_de_errores.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos ni manda
-- avisos: todo ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de registro de errores: OK».
-- =====================================================================
begin;

do $$
declare
  v_row public.app_errors%rowtype;
  v_job public.push_jobs%rowtype;
  v_claim jsonb;
  v_admin uuid := (select id from public.profiles where role = 'admin' limit 1);
begin
  assert v_admin is not null, 'la prueba necesita un perfil administrador';
  -- Sin llamar a Netlify.
  update public.push_config set function_url = null;
  delete from public.push_jobs;
  delete from public.app_errors;
  delete from public.admin_push_subscriptions;
  insert into public.admin_push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_admin, 'https://fcm.googleapis.com/fcm/send/prueba-errores', 'x', 'x');
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.120"}', true);

  -- Dos veces lo mismo es una fila; ningún dato del cliente queda escrito.
  for i in 1..2 loop
    perform public.report_error('entrega', 'order', E'Falló 300 123 4567 de ana@correo.co\n (57) 3001234567 en 10:30', 'main-ABCD1234.js:1:52301', 'main-ABCD1234.js');
  end loop;
  select * into strict v_row from public.app_errors;
  assert v_row.times = 2 and v_row.place = 'main-ABCD1234.js:1:52301' and v_row.version = 'main-ABCD1234.js', format('%s', v_row);
  assert v_row.message !~ '\d{3}' and v_row.message not like '%@%' and v_row.message like 'Falló #%', v_row.message;
  assert not exists (select 1 from public.push_jobs), 'dos veces todavía no avisa';

  -- A la tercera avisa a los celulares del panel; a la cuarta ya no.
  for i in 1..2 loop
    perform public.report_error('entrega', 'order', E'Falló 300 123 4567 de ana@correo.co\n (57) 3001234567 en 10:30', 'main-ABCD1234.js:1:52301', 'x');
  end loop;
  select * into strict v_job from public.push_jobs;
  assert v_job.kind = 'store_error' and v_job.payload->>'body' = 'No se pudo hacer un pedido · Entrega y pago · 3 veces hoy', v_job.payload::text;
  v_claim := public.claim_push_job(v_job.id, v_job.token);
  assert jsonb_array_length(v_claim->'subscriptions') = 1, 'va a todos los celulares del panel';

  -- Lo que no está en la lista no se anota, y un lugar o una versión raros se omiten.
  perform public.report_error('otra', 'order', 'x');
  perform public.report_error('entrega', 'Ve a esta página', 'x');
  perform public.report_error(null, null, null);
  assert (select count(*) from public.app_errors) = 1, 'solo la lista fija';
  perform public.report_error('inicio', 'menu', null, 'Calle 10 # 12', 'Ana');
  assert exists (select 1 from public.app_errors where screen = 'inicio' and message = '' and place = '' and version = ''), 'campos raros vacíos';

  perform public.report_error('inicio', 'unexpected', E'Unexpected token A in JSON: "Ana Pérez,\n Calle" x');
  assert exists (select 1 from public.app_errors where message = 'Unexpected token A in JSON: #'), 'lo citado se quita';

  -- El panel anota, pero no avisa. Uno al día por conexión y nunca más de 3 en total.
  for i in 1..6 loop
    perform set_config('request.headers', format('{"cf-connecting-ip": "203.0.113.%s"}', 130 + i), true);
    perform public.report_error('panel', 'unexpected', 'x');
    perform public.report_error('inicio', 'menu', 'x');
    perform public.report_error('confirmacion', 'payment', 'x');
    perform public.report_error('seguimiento', 'tracking', 'x');
    assert (select count(*) from public.push_jobs) = least(3, greatest(1, i - 1)), format('avisos tras la conexión %s', i);
  end loop;
  assert (select count(*) from public.push_jobs) = 3 and not exists (select 1 from public.push_jobs where payload->>'tag' like '%panel%'), 'tope de avisos';

  -- Topes: 40 por conexión y 200 distintos al día.
  delete from public.app_errors;
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.140"}', true);
  for i in 1..45 loop
    perform public.report_error('inicio', 'unexpected', 'error ' || chr(64 + i));
  end loop;
  assert (select count(*) from public.app_errors) = 40, 'tope por conexión';
  insert into public.app_errors (day, screen, what, message)
  select (now() at time zone 'America/Bogota')::date, 'inicio', 'unexpected', 'relleno ' || n from generate_series(1, 160) n;
  perform set_config('request.headers', '{"cf-connecting-ip": "203.0.113.141"}', true);
  perform public.report_error('inicio', 'unexpected', 'uno más');
  assert (select count(*) from public.app_errors) = 200, 'tope del día';

  -- Lo de hace más de 30 días se borra al llegar uno nuevo.
  update public.app_errors set day = day - 31, last_at = last_at - interval '31 days';
  perform public.report_error('inicio', 'unexpected', 'nuevo');
  assert (select count(*) from public.app_errors) = 1, 'se borran a los 30 días';
  perform set_config('request.headers', '', true);
end $$;

-- La tienda anota, pero no puede leer ni escribir la tabla.
set local role anon;
do $$
begin
  perform public.report_error('inicio', 'menu', 'sin sesión');
  begin
    perform 1 from public.app_errors;
    raise exception 'sin sesión no debió leerse';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
-- Con sesión, pero sin ser del panel, tampoco se ve nada.
set local role authenticated;
do $$
begin
  assert not exists (select 1 from public.app_errors), 'solo el panel los lee';
  begin
    delete from public.app_errors;
    raise exception 'no debió borrarse';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select 'Pruebas de registro de errores: OK' as resultado;

rollback;

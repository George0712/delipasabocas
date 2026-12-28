-- =====================================================================
-- Prueba de 20261231_avisos_por_celular.sql
-- Correr en el SQL Editor DESPUÉS de la migración. No deja datos ni envía
-- avisos: todo ocurre dentro de una transacción que se deshace al final.
-- Si todo está bien, termina con «Pruebas de avisos por celular: OK».
-- =====================================================================
begin;

do $$
declare
  v_admin uuid;
  v_job uuid;
  v_token text;
  v_claim jsonb;
  v_a text := 'https://fcm.googleapis.com/fcm/send/prueba-a';
  v_b text := 'https://fcm.googleapis.com/fcm/send/prueba-b';
begin
  select id into v_admin from public.profiles where role = 'admin' limit 1;
  assert v_admin is not null, 'la prueba necesita un perfil administrador';
  -- Solo los dos celulares de la prueba, y sin llamar a Netlify.
  delete from public.admin_push_subscriptions;
  update public.push_config set function_url = null;
  delete from public.push_jobs;
  insert into public.admin_push_subscriptions (user_id, endpoint, p256dh, auth)
  values (v_admin, v_a, 'x', 'x'), (v_admin, v_b, 'x', 'x');

  insert into public.push_jobs (kind, payload, attempts, dispatched_at)
  values ('new_order', '{"tag": "prueba"}', 1, now())
  returning id, token into v_job, v_token;

  -- Primer intento: llega a uno y falla el otro.
  v_claim := public.claim_push_job(v_job, v_token);
  assert jsonb_array_length(v_claim->'subscriptions') = 2, 'primero, a los dos';
  assert public.claim_push_job(v_job, v_token) is null, 'no se reclama dos veces';
  perform public.finish_push_job(v_job, v_token, 1, 1, '{}', array[v_a]);

  -- Pasa el tiempo: se reintenta solo con el que falta.
  update public.push_jobs set finished_at = now() - interval '2 minutes' where id = v_job;
  assert public.retry_push_jobs() = 1, 'debe reintentar el que falta';
  v_claim := public.claim_push_job(v_job, v_token);
  assert jsonb_array_length(v_claim->'subscriptions') = 1
     and v_claim->'subscriptions'->0->>'endpoint' = v_b, 'solo al que no le llegó';
  perform public.finish_push_job(v_job, v_token, 1, 0, '{}', array[v_b]);
  assert (select sent = 2 and failed = 0 from public.push_jobs where id = v_job), 'llegó a los dos';
  update public.push_jobs set finished_at = now() - interval '10 minutes' where id = v_job;
  assert public.retry_push_jobs() = 0, 'ya no hay nada que reintentar';

  -- Función de Netlify anterior (no dice a cuáles llegó): como antes.
  insert into public.push_jobs (kind, payload, attempts) values ('new_order', '{"tag": "vieja"}', 1)
  returning id, token into v_job, v_token;
  perform public.claim_push_job(v_job, v_token);
  perform public.finish_push_job(v_job, v_token, 1, 1, '{}');
  update public.push_jobs set finished_at = now() - interval '10 minutes' where id = v_job;
  assert public.retry_push_jobs() = 0, 'sin saber a cuáles llegó no se repite';

  -- Un celular vencido se borra y no deja el aviso reintentando sin fin.
  insert into public.push_jobs (kind, payload, attempts) values ('new_order', '{"tag": "vencido"}', 1)
  returning id, token into v_job, v_token;
  perform public.claim_push_job(v_job, v_token);
  perform public.finish_push_job(v_job, v_token, 1, 1, array[v_b], array[v_a]);
  assert not exists (select 1 from public.admin_push_subscriptions where endpoint = v_b), 'se borra';
  update public.push_jobs set finished_at = now() - interval '10 minutes' where id = v_job;
  perform public.retry_push_jobs();
  v_claim := public.claim_push_job(v_job, v_token);
  assert jsonb_array_length(v_claim->'subscriptions') = 0, 'no queda a quién enviar';
  perform public.finish_push_job(v_job, v_token, 0, 0, '{}', '{}');
  assert (select sent from public.push_jobs where id = v_job) = 1, 'conserva a cuántos llegó';
  update public.push_jobs set finished_at = now() - interval '10 minutes' where id = v_job;
  assert public.retry_push_jobs() = 0, 'y termina';

  assert has_function_privilege('anon', 'public.finish_push_job(uuid,text,int,int,text[],text[])', 'execute'), 'la usa Netlify';
  assert not has_function_privilege('anon', 'public.retry_push_jobs()', 'execute'), 'función interna';
  raise notice 'Pruebas de avisos por celular: OK';
end $$;

select 'Pruebas de avisos por celular: OK' as resultado;

rollback;

-- Tracker de tiempo sin corte por inactividad (31/12/2026). Migración
-- time_tracking_sin_inactividad, sobre lo que crea supabase_time_tracking.sql.
--
-- Antes: a los 20 minutos sin clics en el backoffice se cortaba en el último clic.
-- El equipo trabaja casi siempre fuera del backoffice, así que las horas no servían.
-- Ahora: el reloj corre desde que se inicia hasta que se pausa o se termina, aunque
-- la pestaña esté cerrada. Para los olvidos, la jornada se cierra sola al llegar a
-- time_settings.max_work_hours horas TRABAJADAS (las pausas no cuentan) y queda
-- auto_cerrada (= "a revisar" en Control de jornada). Las pausas olvidadas se
-- siguen cerrando como antes (cambio de día o stale_hours).
--
-- heartbeat() y pausar_por_inactividad() se conservan solo para las pestañas que
-- todavía tengan abierto el front anterior. Tests: supabase_tests/time_tracking_test.sql.

alter table public.time_settings
  add column max_work_hours int not null default 10 check (max_work_hours between 1 and 24);

-- Segundos trabajados de una jornada. El tramo abierto se cuenta hasta ahora, sin
-- pasar el tope. Los tramos cerrados no se recortan (una corrección puede superarlo).
create or replace function public.time_jornada_segundos(j public.jornadas) returns integer
language sql security definer set search_path = public as $$
  select (x.cerrado + least(x.abierto, greatest(0, s.max_work_hours * 3600 - x.cerrado)))::integer
  from public.time_settings s
  cross join lateral (
    select coalesce(sum(greatest(0, extract(epoch from (t.fin - t.inicio)))) filter (where t.fin is not null), 0) as cerrado,
           coalesce(sum(greatest(0, extract(epoch from (public.time_now() - t.inicio)))) filter (where t.fin is null), 0) as abierto
    from public.tramos t where t.jornada_id = j.id and t.tipo = 'trabajo'
  ) x
  where s.id = 1
$$;

create or replace function public.time_tramo_segundos(t public.tramos, j public.jornadas) returns integer
language sql security definer set search_path = public as $$
  select greatest(0, case
           when t.fin is not null then extract(epoch from (t.fin - t.inicio))
           else least(
             extract(epoch from (public.time_now() - t.inicio)),
             s.max_work_hours * 3600 - coalesce((select sum(extract(epoch from (o.fin - o.inicio))) from public.tramos o
                                                 where o.jornada_id = j.id and o.tipo = 'trabajo' and o.fin is not null), 0))
         end)::integer
  from public.time_settings s where s.id = 1
$$;

create or replace function public.time_barrido(p_user uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
  cfg public.time_settings;
  v_now timestamptz := public.time_now();
  v_tope timestamptz;
  j public.jornadas;
  n integer := 0;
begin
  select * into cfg from public.time_settings where id = 1;

  -- 1) "trabajando" que llegó al tope de horas: se cierra justo en el tope.
  for j in
    select * from public.jornadas
    where estado = 'trabajando' and (p_user is null or user_id = p_user)
    for update skip locked
  loop
    select t.inicio + make_interval(secs => greatest(0, cfg.max_work_hours * 3600 - coalesce(
             (select sum(extract(epoch from (o.fin - o.inicio))) from public.tramos o
              where o.jornada_id = j.id and o.tipo = 'trabajo' and o.fin is not null), 0))::double precision)
      into v_tope
      from public.tramos t where t.jornada_id = j.id and t.fin is null;
    if v_tope is not null and v_now >= v_tope then
      perform public.time_finalizar(j.id, v_tope, 'auto_cierre', true);
      n := n + 1;
    end if;
  end loop;

  -- 2) pausa olvidada.
  for j in
    select * from public.jornadas
    where estado = 'pausa'
      and (fecha < public.time_ba_date(v_now) or ultima_actividad < v_now - make_interval(hours => cfg.stale_hours))
      and (p_user is null or user_id = p_user)
    for update skip locked
  loop
    perform public.time_finalizar(j.id, j.ultima_actividad, 'auto_cierre', true);
    n := n + 1;
  end loop;

  return n;
end $$;

create or replace function public.time_estado() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v_now timestamptz;
  cfg public.time_settings;
  j public.jornadas;
  v_hoy integer; v_count integer; v_ext integer := 0; v_tareas jsonb;
begin
  if uid is null then raise exception 'no_autenticado'; end if;
  v_now := public.time_now();
  perform public.time_barrido(uid);
  select * into cfg from public.time_settings where id = 1;
  select * into j from public.jornadas where user_id = uid and estado <> 'finalizada';
  select coalesce(sum(public.time_jornada_segundos(x)), 0)::integer, count(*)::integer
    into v_hoy, v_count
    from public.jornadas x
    where x.user_id = uid and (x.fecha = public.time_ba_date(v_now) or x.estado <> 'finalizada');
  select coalesce(jsonb_agg(jsonb_build_object('tipo', g.entity_type, 'id', g.entity_id, 'label', g.label, 'segundos', g.segs) order by g.segs desc), '[]'::jsonb)
    into v_tareas
    from (
      select t.entity_type, t.entity_id, max(t.entity_label) as label, sum(public.time_tramo_segundos(t, jj))::integer as segs
      from public.tramos t join public.jornadas jj on jj.id = t.jornada_id
      where jj.user_id = uid and t.tipo = 'trabajo' and t.entity_id is not null
        and (jj.fecha = public.time_ba_date(v_now) or jj.estado <> 'finalizada')
      group by t.entity_type, t.entity_id
    ) g;
  if j.id is not null and j.estado = 'trabajando' then
    v_ext := greatest(0, cfg.max_work_hours * 3600 - public.time_jornada_segundos(j));
  end if;
  return jsonb_build_object(
    'server_now', v_now,
    'settings', jsonb_build_object(
      -- inactivity_minutes enorme: así el front anterior nunca abre "¿Seguís trabajando?".
      'inactivity_minutes', 100000,
      'modal_response_seconds', cfg.modal_response_seconds,
      'heartbeat_seconds', cfg.heartbeat_seconds,
      'max_work_hours', cfg.max_work_hours),
    'jornada', case when j.id is null then null else jsonb_build_object(
      'id', j.id, 'estado', j.estado, 'inicio', j.inicio, 'session_id', j.session_id,
      'ultima_actividad', j.ultima_actividad,
      'owner_vivo', j.ultimo_heartbeat > v_now - make_interval(secs => cfg.heartbeat_seconds * 3)) end,
    'tarea', case when j.tarea_tipo is null then null else jsonb_build_object('tipo', j.tarea_tipo, 'id', j.tarea_id, 'label', j.tarea_label) end,
    'tareas_hoy', v_tareas,
    'hoy_segundos', v_hoy,
    'jornadas_hoy', v_count,
    'puede_extender_segundos', v_ext
  );
end $$;

create or replace function public.pausar_por_inactividad(p_session text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'no_autenticado'; end if;
  return public.time_estado();
end $$;

-- Una jornada en curso ocupa hasta ahora (antes, hasta la última actividad).
create or replace function public.time_hay_superposicion(p_user uuid, p_excluir uuid, p_inicio timestamptz, p_fin timestamptz)
returns boolean language sql security definer set search_path = public as $$
  select exists (
    select 1 from public.jornadas o
    where o.user_id = p_user and (p_excluir is null or o.id <> p_excluir)
      and tstzrange(o.inicio, greatest(o.inicio, coalesce(o.fin, case when o.estado = 'trabajando' then public.time_now() else o.ultima_actividad end)))
          && tstzrange(p_inicio, p_fin)
  )
$$;

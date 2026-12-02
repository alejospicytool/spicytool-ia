-- Rol de solo lectura para el reporte diario automático (2/12/2026). YA CREADO en el proyecto real (khuavhbraikzreyhptog).
-- La contraseña NO está acá (se generó al crearlo y se entregó a Nico). Para rotarla: alter role reporte_ro password '<nueva>';  Para quitar el acceso: drop owned by reporte_ro; drop role reporte_ro;
-- Conexión: usuario reporte_ro.khuavhbraikzreyhptog · host aws-1-us-east-1.pooler.supabase.com · puerto 6543 (transacción) o 5432 (sesión) · base postgres · SSL.
--
-- Qué puede: SELECT en dev_tasks, dev_task_status_history, entity_assignees, subtasks, user_roles, tickets, ticket_status_history y jornadas. Nada más.
-- Las funciones time* NO se le dieron: las de reporte (time_jornadas, time_reporte, time_por_tarea…) exigen un usuario admin con sesión y no andan sin ella, y varias time*
-- escriben (crear/editar/finalizar jornadas, barrido, auditoría). Si hace falta calcular horas por tramo, habría que sumarle SELECT en `tramos`.

create role reporte_ro login password '<<generar una>>' nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls connection limit 5;
alter role reporte_ro set default_transaction_read_only = on;
alter role reporte_ro set statement_timeout = '30s';
alter role reporte_ro set idle_in_transaction_session_timeout = '30s';

grant usage on schema public to reporte_ro;
grant select on public.dev_tasks, public.dev_task_status_history, public.entity_assignees, public.subtasks, public.user_roles, public.tickets, public.ticket_status_history, public.jornadas to reporte_ro;

-- Las tablas tienen RLS y sus políticas son solo para "authenticated": sin una política propia este rol vería 0 filas.
do $$
declare t text;
begin
  foreach t in array array['dev_tasks','dev_task_status_history','entity_assignees','subtasks','user_roles','tickets','ticket_status_history','jornadas']
  loop
    execute format('drop policy if exists %I on public.%I', 'Reporte: solo lectura', t);
    execute format('create policy %I on public.%I for select to reporte_ro using (true)', 'Reporte: solo lectura', t);
  end loop;
end $$;

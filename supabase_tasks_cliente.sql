-- Tareas con cliente opcional (14/12/2026).
-- ESTADO: YA APLICADO en el proyecto real (khuavhbraikzreyhptog) el 2026-12-14 (probado antes en una transacción que se deshizo). Solo suma dos columnas opcionales; las tareas de siempre quedan igual (las dos en null).
--
-- company_id   = la cuenta de Spicytool (company) a la que se refiere la tarea. Es el mismo id que usa la Ficha 360 y Seguimiento.
-- company_name = el nombre de esa cuenta al momento de elegirla (para mostrarlo sin buscarla). Si la cuenta cambia de nombre, se actualiza al volver a elegirla.
-- Las dos van juntas o las dos en null. Las tareas automáticas de Seguimiento ya nacen con cliente.
-- Los permisos no cambian: la política de tasks ya deja a cualquier usuario con sesión leer y escribir tareas.

begin;

alter table public.tasks add column if not exists company_id text;
alter table public.tasks add column if not exists company_name text;
alter table public.tasks drop constraint if exists tasks_company_pair;
alter table public.tasks add constraint tasks_company_pair check ((company_id is null) = (company_name is null));
create index if not exists tasks_company_id_idx on public.tasks (company_id) where company_id is not null;

-- Las tareas de Seguimiento que ya existen: el cliente sale de source_ref ("<company_id>:<fecha>").
update public.tasks t
set company_id = f.company_id, company_name = f.company_name
from public.client_followup f
where t.source = 'followup' and t.company_id is null
  and f.company_id = regexp_replace(t.source_ref, ':[^:]*$', '')
  and f.company_name is not null;

commit;

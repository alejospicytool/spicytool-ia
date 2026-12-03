-- Notas: tipo "Reunión", fecha, etiquetados y visibilidad (3/12/2026). Migración "notas_reuniones".
-- kind:            libre | reunion. La reunión guarda sus bloques (temas, decisiones, próximos pasos) en blocks (jsonb);
--                  content sigue teniendo el texto completo aplanado, así el buscador y las vistas previas funcionan igual para los dos tipos.
-- note_date:       fecha de la nota / de la reunión (día en Argentina).
-- tagged_user_ids: personas etiquetadas (sin límite). La nota la ve quien la escribió, los admins y, según visibility, el resto.
-- visibility:      privada (autor + admins) | etiquetados (autor + etiquetados + admins) | todos (todo el equipo).
--                  Las notas que ya existían quedan en 'todos' (para que nadie pierda acceso a accesos, URLs y procedimientos);
--                  las nuevas arrancan en 'etiquetados'.
-- Editar y borrar sigue siendo solo del autor o de un admin.
alter table public.notes add column if not exists kind text not null default 'libre';
alter table public.notes add column if not exists note_date date;
alter table public.notes add column if not exists tagged_user_ids uuid[] not null default '{}';
alter table public.notes add column if not exists visibility text not null default 'todos';
alter table public.notes add column if not exists blocks jsonb;
update public.notes set note_date = (created_at at time zone 'America/Argentina/Buenos_Aires')::date where note_date is null;
alter table public.notes alter column note_date set not null;
alter table public.notes alter column note_date set default (now() at time zone 'America/Argentina/Buenos_Aires')::date;
alter table public.notes alter column visibility set default 'etiquetados';
alter table public.notes drop constraint if exists notes_kind_check;
alter table public.notes add constraint notes_kind_check check (kind in ('libre', 'reunion'));
alter table public.notes drop constraint if exists notes_visibility_check;
alter table public.notes add constraint notes_visibility_check check (visibility in ('privada', 'etiquetados', 'todos'));

drop policy if exists "Todos los auth leen notas" on public.notes;
drop policy if exists "Notas: ver según visibilidad" on public.notes;
create policy "Notas: ver según visibilidad" on public.notes for select to authenticated using (
  visibility = 'todos'
  or author_id = auth.uid()
  or public.get_my_role() = 'admin'
  or (visibility = 'etiquetados' and auth.uid() = any (tagged_user_ids))
);

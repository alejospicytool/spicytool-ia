-- Prioridad de las ideas (3/12/2026). Migración "ideas_prioridad" — YA APLICADA en el proyecto real (khuavhbraikzreyhptog).
-- priority: null (sin prioridad) | alta | media | baja. La pone o cambia solo quien puede ordenar las ideas (can_write_ops: admin, dev, editor).
-- El autor de una idea no se la puede poner a sí mismo: lo hace cumplir el trigger ideas_priority_guard.
alter table public.ideas add column if not exists priority text;
alter table public.ideas drop constraint if exists ideas_priority_check;
alter table public.ideas add constraint ideas_priority_check check (priority is null or priority in ('alta', 'media', 'baja'));

create or replace function public.ideas_priority_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.priority is not null) or (tg_op = 'UPDATE' and new.priority is distinct from old.priority) then
    if not coalesce(public.can_write_ops(), false) then
      raise exception 'Solo admin, dev o editor pueden cambiar la prioridad de una idea' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ideas_priority_guard on public.ideas;
create trigger ideas_priority_guard before insert or update on public.ideas for each row execute function public.ideas_priority_guard();

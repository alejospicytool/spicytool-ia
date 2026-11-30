-- Editor igual que dev + el vendedor no borra (30/11/2026). Migración "roles_editor_como_dev_y_vendedor_sin_borrar". YA APLICADA en el proyecto real (khuavhbraikzreyhptog).
-- · can_delete_ops(): admin, dev y editor (antes el editor no podía borrar). check_fibonacci_edit_permission(): también el editor.
-- · CRM: las políticas de crm_deals / crm_tasks se separan en ver / crear / editar / borrar; el vendedor ve, crea y edita lo suyo pero NO borra.

create or replace function public.can_delete_ops() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.get_my_role() in ('admin', 'dev', 'editor')
$$;

create or replace function public.check_fibonacci_edit_permission() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.fibonacci_score is distinct from old.fibonacci_score then
    if get_my_role() not in ('dev','editor','admin') then
      raise exception 'solo usuarios dev, editor o admin pueden editar el puntaje fibonacci';
    end if;
  end if;
  return new;
end;
$$;

drop policy if exists "CRM: acceso a deals" on public.crm_deals;
drop policy if exists "CRM: acceso a tareas" on public.crm_tasks;
create policy "CRM: ver deals" on public.crm_deals for select to authenticated using (public.crm_row_visible(data, created_by));
create policy "CRM: crear deals" on public.crm_deals for insert to authenticated with check (public.crm_row_visible(data, created_by));
create policy "CRM: editar deals" on public.crm_deals for update to authenticated using (public.crm_row_visible(data, created_by)) with check (public.crm_row_visible(data, created_by));
create policy "CRM: borrar deals" on public.crm_deals for delete to authenticated using (public.crm_row_visible(data, created_by) and not public.is_vendedor());
create policy "CRM: ver tareas" on public.crm_tasks for select to authenticated using (public.crm_row_visible(data, created_by));
create policy "CRM: crear tareas" on public.crm_tasks for insert to authenticated with check (public.crm_row_visible(data, created_by));
create policy "CRM: editar tareas" on public.crm_tasks for update to authenticated using (public.crm_row_visible(data, created_by)) with check (public.crm_row_visible(data, created_by));
create policy "CRM: borrar tareas" on public.crm_tasks for delete to authenticated using (public.crm_row_visible(data, created_by) and not public.is_vendedor());

-- Propuestas y archivos de los negocios del CRM (2/12/2026). Migraciones "crm_propuestas_archivos_y_links" y "crm_propuestas_tipo_entidad". YA APLICADAS en el proyecto real (khuavhbraikzreyhptog).
-- Cada negocio tiene una sección "Propuestas y archivos": archivos (bucket privado "attachments", carpeta crm_deal/<id del negocio>/, hasta 20 MB) y links (Canva, Drive…).
-- La metadata va en la tabla attachments con entity_type = 'crm_deal' (url = el link; storage_path = null para los links).
-- QUIÉN VE QUÉ: los demás roles, como siempre. Un VENDEDOR solo ve y sube lo de los negocios que ve en el CRM, y no edita ni borra adjuntos. Esto también cierra un hueco
-- que había: antes cualquier usuario con sesión leía y subía en todo el bucket (incluida la carpeta de facturas); al vendedor ya no.

alter table public.attachments alter column storage_path drop not null;
alter table public.attachments add column if not exists url text;
alter table public.attachments drop constraint if exists attachments_archivo_o_link;
alter table public.attachments add constraint attachments_archivo_o_link check (storage_path is not null or url is not null);
alter table public.attachments drop constraint if exists attachments_entity_type_check;
alter table public.attachments add constraint attachments_entity_type_check check (entity_type = any (array['ticket','dev_task','task','crm_deal']));

-- Quien puede ver un negocio del CRM puede subirle propuestas (no hace falta poder escribir en tickets/tareas)
drop policy if exists "CRM: subir propuestas" on public.attachments;
create policy "CRM: subir propuestas" on public.attachments for insert to authenticated
  with check (entity_type = 'crm_deal' and exists (select 1 from public.crm_deals d where d.id = entity_id and public.crm_row_visible(d.data, d.created_by)));

drop policy if exists "Vendedor: sin acceso" on public.attachments;
create policy "Vendedor: sin acceso" on public.attachments as restrictive for select to authenticated
  using (public.get_my_role() is distinct from 'vendedor'
         or (entity_type = 'crm_deal' and exists (select 1 from public.crm_deals d where d.id = entity_id and public.crm_row_visible(d.data, d.created_by))));
drop policy if exists "Vendedor: no edita adjuntos" on public.attachments;
drop policy if exists "Vendedor: no borra adjuntos" on public.attachments;
create policy "Vendedor: no edita adjuntos" on public.attachments as restrictive for update to authenticated using (public.get_my_role() is distinct from 'vendedor') with check (public.get_my_role() is distinct from 'vendedor');
create policy "Vendedor: no borra adjuntos" on public.attachments as restrictive for delete to authenticated using (public.get_my_role() is distinct from 'vendedor');

-- Archivos (storage.objects): al vendedor solo las carpetas crm_deal/<negocio que ve>/, y nada de borrar ni editar.
drop policy if exists "Vendedor: solo archivos de sus negocios (leer)" on storage.objects;
drop policy if exists "Vendedor: solo archivos de sus negocios (subir)" on storage.objects;
drop policy if exists "Vendedor: no edita archivos" on storage.objects;
drop policy if exists "Vendedor: no borra archivos" on storage.objects;
create policy "Vendedor: solo archivos de sus negocios (leer)" on storage.objects as restrictive for select to authenticated
  using (not public.is_vendedor()
         or (bucket_id = 'attachments' and (storage.foldername(name))[1] = 'crm_deal'
             and exists (select 1 from public.crm_deals d where d.id = (storage.foldername(name))[2] and public.crm_row_visible(d.data, d.created_by))));
create policy "Vendedor: solo archivos de sus negocios (subir)" on storage.objects as restrictive for insert to authenticated
  with check (not public.is_vendedor()
         or (bucket_id = 'attachments' and (storage.foldername(name))[1] = 'crm_deal'
             and exists (select 1 from public.crm_deals d where d.id = (storage.foldername(name))[2] and public.crm_row_visible(d.data, d.created_by))));
create policy "Vendedor: no edita archivos" on storage.objects as restrictive for update to authenticated using (not public.is_vendedor()) with check (not public.is_vendedor());
create policy "Vendedor: no borra archivos" on storage.objects as restrictive for delete to authenticated using (not public.is_vendedor());

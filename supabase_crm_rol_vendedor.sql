-- Rol "vendedor" y CRM solo con lo propio (30/11/2026). Migración "crm_rol_vendedor".
-- ESTADO: aplicar en el proyecto real (khuavhbraikzreyhptog) ANTES de desplegar el front nuevo (el CRM lee la config por la función crm_config_for_me).
--
-- QUÉ PASA CON UN USUARIO DE ROL "vendedor"
--   · Entra solo a Inicio y CRM (el menú lo filtra el front; la base además le cierra las tablas de trabajo: tickets, tareas, onboarding, seguimiento, notas, ideas…).
--   · En el CRM ve y edita SOLO los negocios y tareas que creó él o que tienen su nombre en "vendedor". La regla es de la base (RLS), no un filtro de pantalla.
--   · No ve la configuración del CRM ni los números del equipo (MRR real, meta, churn): la función crm_config_for_me() se los saca y deja como única opción de vendedor su propio nombre.
-- Los demás roles (admin, dev, editor, reader) con acceso al CRM siguen viendo todo, como hasta hoy.
--
-- CÓMO SE ASOCIA UN NEGOCIO CON UN USUARIO
--   La pantalla sigue guardando el nombre ("Hernán") en data.vendedor. Un trigger guarda además data.vendedorId = el usuario cuyo nombre coincide
--   (sin acentos ni mayúsculas, y solo si es único). Lo recalcula en cada guardado, así nadie puede falsearlo y sirve para cualquier camino de carga
--   (pantalla, Edge Functions, importaciones). created_by = quién lo creó (default auth.uid()).
--   Los negocios de antes se rellenan acá abajo (Hernán, Alejo, Santiago ↔ sus usuarios).
-- Cuando alguien pasa a rol vendedor, su nombre se suma solo a la lista de vendedores del CRM (config.sellers). Si deja de serlo el nombre queda en la
-- lista hasta que un admin lo quite desde Configuración (puede tener negocios asignados).

begin;

-- 1) El rol
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role = any (array['admin','dev','editor','reader','vendedor']));

-- 2) Funciones de apoyo
create or replace function public.crm_norm(t text) returns text language sql immutable as $$
  select lower(btrim(translate(coalesce(t, ''), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun')))
$$;

create or replace function public.is_vendedor() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.get_my_role() = 'vendedor'
$$;
revoke all on function public.is_vendedor() from public, anon;
grant execute on function public.is_vendedor() to authenticated;

-- El vendedor también tiene acceso al CRM (admin, vendedor o quien tenga la sección CRM)
create or replace function public.has_crm_access() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    public.get_my_role() in ('admin', 'vendedor')
    or exists (select 1 from public.allowed_sections a where a.user_id = auth.uid() and a.section = 'CRM')
  )
$$;

-- Usuario al que corresponde un nombre de vendedor: el que tiene ese nombre (o, sin nombre cargado, ese inicio de mail). Solo si es único.
create or replace function public.crm_seller_user(seller text) returns uuid
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then (array_agg(user_id))[1] end
  from public.user_roles
  where public.crm_norm(seller) <> ''
    and (public.crm_norm(first_name) = public.crm_norm(seller)
         or (btrim(coalesce(first_name, '')) = '' and public.crm_norm(split_part(email, '@', 1)) = public.crm_norm(seller)))
$$;
revoke all on function public.crm_seller_user(text) from public, anon;
grant execute on function public.crm_seller_user(text) to authenticated;

-- Nombre con el que figura la persona logueada en la lista de vendedores del CRM (null si no figura)
create or replace function public.crm_my_seller_name() returns text
language sql stable security definer set search_path = public as $$
  select s.name
  from public.crm_config c, jsonb_array_elements_text(coalesce(c.data -> 'sellers', '[]'::jsonb)) as s(name)
  where c.id = 1 and public.crm_seller_user(s.name) = auth.uid()
  limit 1
$$;
revoke all on function public.crm_my_seller_name() from public, anon;
grant execute on function public.crm_my_seller_name() to authenticated;

-- 3) Quién creó cada negocio / tarea y a qué usuario pertenece (vendedorId)
alter table public.crm_deals add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.crm_tasks add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.crm_deals alter column created_by set default auth.uid();
alter table public.crm_tasks alter column created_by set default auth.uid();

create or replace function public.crm_set_vendedor_id() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  uid := public.crm_seller_user(new.data ->> 'vendedor');
  if uid is null then new.data := new.data - 'vendedorId';
  else new.data := jsonb_set(new.data, '{vendedorId}', to_jsonb(uid::text)); end if;
  return new;
end $$;
drop trigger if exists crm_deals_vendedor_id on public.crm_deals;
drop trigger if exists crm_tasks_vendedor_id on public.crm_tasks;
create trigger crm_deals_vendedor_id before insert or update on public.crm_deals for each row execute function public.crm_set_vendedor_id();
create trigger crm_tasks_vendedor_id before insert or update on public.crm_tasks for each row execute function public.crm_set_vendedor_id();

-- Relleno de lo que ya existe (sin tocar updated_at/updated_by: se apaga el trigger de "última modificación" un momento)
alter table public.crm_deals disable trigger crm_deals_touch;
alter table public.crm_tasks disable trigger crm_tasks_touch;
update public.crm_deals set data = data;
update public.crm_tasks set data = data;
alter table public.crm_deals enable trigger crm_deals_touch;
alter table public.crm_tasks enable trigger crm_tasks_touch;

-- 4) Quién ve qué fila
create or replace function public.crm_row_visible(d jsonb, creator uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_crm_access() and (
    public.get_my_role() is distinct from 'vendedor'
    or creator = auth.uid()
    or d ->> 'vendedorId' = auth.uid()::text
  )
$$;
revoke all on function public.crm_row_visible(jsonb, uuid) from public, anon;
grant execute on function public.crm_row_visible(jsonb, uuid) to authenticated;

drop policy if exists "CRM: acceso a deals" on public.crm_deals;
drop policy if exists "CRM: acceso a tareas" on public.crm_tasks;
create policy "CRM: acceso a deals" on public.crm_deals for all to authenticated using (public.crm_row_visible(data, created_by)) with check (public.crm_row_visible(data, created_by));
create policy "CRM: acceso a tareas" on public.crm_tasks for all to authenticated using (public.crm_row_visible(data, created_by)) with check (public.crm_row_visible(data, created_by));

-- La configuración (metas, MRR real, churn, lista de vendedores) NO la lee el vendedor directo: pasa por crm_config_for_me()
drop policy if exists "CRM: acceso a config" on public.crm_config;
create policy "CRM: acceso a config" on public.crm_config for all to authenticated using (public.has_crm_access() and not public.is_vendedor()) with check (public.has_crm_access() and not public.is_vendedor());

create or replace function public.crm_config_for_me() returns table (data jsonb, version int)
language plpgsql stable security definer set search_path = public as $$
declare r record; me_name text;
begin
  if not public.has_crm_access() then return; end if;
  select c.data as d, c.version as v into r from public.crm_config c where c.id = 1;
  if not found then return; end if;
  if not public.is_vendedor() then return query select r.d, r.v; return; end if;
  me_name := public.crm_my_seller_name();
  return query select (r.d - 'mrrActual' - 'metaMrr' - 'metaMes' - 'churnPct') || jsonb_build_object('sellers', case when me_name is null then '[]'::jsonb else jsonb_build_array(me_name) end), r.v;
end $$;
revoke all on function public.crm_config_for_me() from public, anon;
grant execute on function public.crm_config_for_me() to authenticated;

-- 5) Quien pasa a rol vendedor se suma solo a la lista de vendedores del CRM
create or replace function public.crm_sync_seller() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if new.role = 'vendedor' then
    nm := coalesce(nullif(btrim(new.first_name), ''), nullif(btrim(split_part(new.email, '@', 1)), ''));
    if nm is not null then
      update public.crm_config
         set data = jsonb_set(data, '{sellers}', coalesce(data -> 'sellers', '[]'::jsonb) || to_jsonb(nm)), version = version + 1
       where id = 1
         and not exists (select 1 from jsonb_array_elements_text(coalesce(data -> 'sellers', '[]'::jsonb)) s where public.crm_norm(s) = public.crm_norm(nm));
    end if;
  end if;
  return new;
end $$;
drop trigger if exists user_roles_crm_seller on public.user_roles;
create trigger user_roles_crm_seller after insert or update of role, first_name on public.user_roles for each row execute function public.crm_sync_seller();

-- 6) El vendedor no lee ni escribe las tablas de trabajo del resto del equipo (hoy cualquier usuario con sesión las lee).
--    Política RESTRICTIVA: se suma (AND) a las que ya existen, no las reemplaza.
do $$
declare t text;
begin
  foreach t in array array['attachments','client_followup','client_links','client_touches','clients','comments','dev_task_status_history','dev_tasks','entity_assignees',
                           'idea_images','idea_votes','ideas','notes','onboarding','onboarding_stage_history','subtasks','task_comments','tasks','ticket_status_history','tickets']
  loop
    execute format('drop policy if exists %I on public.%I', 'Vendedor: sin acceso', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.get_my_role() is distinct from ''vendedor'') with check (public.get_my_role() is distinct from ''vendedor'')', 'Vendedor: sin acceso', t);
  end loop;
end $$;

commit;

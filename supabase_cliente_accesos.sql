-- Ficha del usuario (Admin Spicy) → pestaña "Accesos y notas": con qué mail/usuario se entra a cada portal del cliente (Kiteprop, Zonaprop,
-- Argenprop, Mercado Libre…) y notas libres. NO guarda contraseñas: solo mail o usuario, link y un comentario (la app avisa si el texto parece una clave).
-- ESTADO: ver la fecha en el commit; se aplica con apply_migration en el proyecto real (khuavhbraikzreyhptog). Es solo una tabla nueva: no toca nada existente.
--
-- company_id = id de la company de Spicytool (Mongo), el mismo que usan client_links y la Ficha 360. Los accesos son de la company, no de un usuario suelto.
-- kind: 'acceso' (portal obligatorio; login/url/notes opcionales) | 'nota' (solo notes, obligatorio).
-- Permisos (usa has_section, de supabase_permisos_metricas_admin.sql; los admins pasan siempre):
--   leer              → sección 'Admin Spicy'
--   crear/editar/borrar → secciones 'Admin Spicy' y 'Admin Spicy: acciones'. Las NOTAS solo las edita o borra quien las escribió (o un admin);
--                         los accesos son del equipo: los edita cualquiera con acciones.
--   crear siempre a nombre propio (created_by = auth.uid() y el mail del JWT).

begin;

create table if not exists public.client_accesses (
  id text primary key,
  company_id text not null check (char_length(company_id) between 1 and 100),
  kind text not null check (kind in ('acceso', 'nota')),
  portal text check (portal is null or char_length(portal) between 1 and 60),
  login text check (login is null or char_length(login) <= 200),
  url text check (url is null or char_length(url) <= 300),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_by uuid references auth.users(id) on delete set null,
  created_by_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'acceso' and portal is not null) or (kind = 'nota' and notes is not null and char_length(btrim(notes)) > 0))
);
create index if not exists client_accesses_company on public.client_accesses (company_id);

alter table public.client_accesses enable row level security;

drop policy if exists "Accesos: leer (Admin Spicy)" on public.client_accesses;
drop policy if exists "Accesos: crear a nombre propio (acciones)" on public.client_accesses;
drop policy if exists "Accesos: editar (acciones)" on public.client_accesses;
drop policy if exists "Accesos: borrar (acciones)" on public.client_accesses;

create policy "Accesos: leer (Admin Spicy)" on public.client_accesses for select to authenticated
  using (public.has_section('Admin Spicy'));

create policy "Accesos: crear a nombre propio (acciones)" on public.client_accesses for insert to authenticated
  with check (public.has_section('Admin Spicy') and public.has_section('Admin Spicy: acciones')
              and created_by = auth.uid() and lower(created_by_email) = lower(auth.jwt() ->> 'email'));

create policy "Accesos: editar (acciones)" on public.client_accesses for update to authenticated
  using (public.has_section('Admin Spicy') and public.has_section('Admin Spicy: acciones')
         and (kind = 'acceso' or created_by = auth.uid() or public.get_my_role() = 'admin'))
  with check (public.has_section('Admin Spicy') and public.has_section('Admin Spicy: acciones')
              and (kind = 'acceso' or created_by = auth.uid() or public.get_my_role() = 'admin'));

create policy "Accesos: borrar (acciones)" on public.client_accesses for delete to authenticated
  using (public.has_section('Admin Spicy') and public.has_section('Admin Spicy: acciones')
         and (kind = 'acceso' or created_by = auth.uid() or public.get_my_role() = 'admin'));

commit;

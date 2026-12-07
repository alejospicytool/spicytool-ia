-- CRM: comentarios en cada negocio, con @ a usuarios (7/12/2026). Migración "crm_comentarios".
-- Pedido de un comercial: poder etiquetar con @ a otras personas de Spicytool. Decisiones de Nico: solo se menciona dentro de comentarios; mencionar a alguien
-- le da LECTURA del negocio (también al vendedor, que de otro modo solo ve lo suyo); puede comentar, pero no editar el negocio.
--
-- crm_deal_comments: un comentario por fila. Quién lo ve = quien ve el negocio (la política mira crm_deals, que ya aplica el filtro del vendedor).
--   mentions = ids de usuarios mencionados (la base descarta a quien no tiene acceso al CRM y al propio autor).
-- crm_deal_mentioned(deal): ¿me mencionaron en algún comentario de este negocio? Se calcula en vivo: si se borra el comentario, se pierde el acceso.
-- crm_deals_readonly(): negocios que veo SOLO porque me mencionaron (el front los muestra sin poder editarlos).
-- crm_mentionable_users(): a quién se puede mencionar (admins, vendedores y quienes tienen la sección CRM).

create table if not exists public.crm_deal_comments (
  id text primary key,
  deal_id text not null references public.crm_deals(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_email text not null,
  author_name text,
  body text not null check (length(btrim(body)) between 1 and 4000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists crm_deal_comments_deal_idx on public.crm_deal_comments (deal_id, created_at);
create index if not exists crm_deal_comments_mentions_idx on public.crm_deal_comments using gin (mentions);

create or replace function public.crm_user_has_access(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles r where r.user_id = uid and r.role in ('admin', 'vendedor'))
      or exists (select 1 from public.allowed_sections a where a.user_id = uid and a.section = 'CRM')
$$;
revoke all on function public.crm_user_has_access(uuid) from public, anon, authenticated;

create or replace function public.crm_deal_mentioned(p_deal text) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.has_crm_access()
     and exists (select 1 from public.crm_deal_comments c where c.deal_id = p_deal and auth.uid() = any (c.mentions))
$$;
revoke all on function public.crm_deal_mentioned(text) from public, anon;
grant execute on function public.crm_deal_mentioned(text) to authenticated;

-- Quien fue mencionado ve el negocio (solo lectura: editar y borrar siguen con crm_row_visible).
drop policy if exists "CRM: ver deals" on public.crm_deals;
create policy "CRM: ver deals" on public.crm_deals for select to authenticated
  using (public.crm_row_visible(data, created_by) or public.crm_deal_mentioned(id));

create or replace function public.crm_deals_readonly() returns setof text
language sql stable set search_path = public as $$
  select d.id from public.crm_deals d where public.crm_deal_mentioned(d.id) and not public.crm_row_visible(d.data, d.created_by)
$$;
revoke all on function public.crm_deals_readonly() from public, anon;
grant execute on function public.crm_deals_readonly() to authenticated;

create or replace function public.crm_mentionable_users() returns table (user_id uuid, email text, first_name text)
language sql stable security definer set search_path = public as $$
  select r.user_id, r.email, r.first_name from public.user_roles r
  where public.has_crm_access() and public.crm_user_has_access(r.user_id)
$$;
revoke all on function public.crm_mentionable_users() from public, anon;
grant execute on function public.crm_mentionable_users() to authenticated;

-- Antes de guardar: solo se mencionan personas con acceso al CRM, sin repetir, sin el autor y hasta 10; y se marca la edición.
create or replace function public.crm_comment_prepare() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.mentions := coalesce((select array_agg(u) from (select distinct u from unnest(coalesce(new.mentions, '{}')) u
                            where u <> new.author_id and public.crm_user_has_access(u) limit 10) z), '{}');
  if tg_op = 'UPDATE' then
    new.author_id := old.author_id; new.deal_id := old.deal_id; new.created_at := old.created_at;
    if new.body is distinct from old.body then new.updated_at := now(); end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_comment_prepare on public.crm_deal_comments;
create trigger crm_comment_prepare before insert or update on public.crm_deal_comments for each row execute function public.crm_comment_prepare();

alter table public.crm_deal_comments enable row level security;
revoke all on public.crm_deal_comments from anon;
grant select, insert, update, delete on public.crm_deal_comments to authenticated;
drop policy if exists "Comentarios CRM: ver" on public.crm_deal_comments;
drop policy if exists "Comentarios CRM: crear" on public.crm_deal_comments;
drop policy if exists "Comentarios CRM: editar propios" on public.crm_deal_comments;
drop policy if exists "Comentarios CRM: borrar" on public.crm_deal_comments;
create policy "Comentarios CRM: ver" on public.crm_deal_comments for select to authenticated
  using (public.has_crm_access() and exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy "Comentarios CRM: crear" on public.crm_deal_comments for insert to authenticated
  with check (author_id = auth.uid() and public.has_crm_access() and exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy "Comentarios CRM: editar propios" on public.crm_deal_comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "Comentarios CRM: borrar" on public.crm_deal_comments for delete to authenticated
  using (author_id = auth.uid() or public.get_my_role() = 'admin');

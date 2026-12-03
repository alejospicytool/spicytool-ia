-- Edición del organigrama desde la pantalla (3/12/2026). Migración "organigrama_edicion". Se aplica después de supabase_organigrama.sql.
-- Quién puede modificar el organigrama: los admins y quien un admin marque en la tabla org_chart_editors (se maneja desde la pantalla del organigrama).
-- Todos los usuarios con sesión pueden ver la lista (así la pantalla sabe si mostrar el botón Editar); solo un admin la cambia.
-- También pasa las flechas del dibujo inicial al formato "de una caja a otra" (from/to): el recorrido se calcula solo.
create table if not exists public.org_chart_editors (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null default auth.uid(),
  added_at timestamptz not null default now()
);
alter table public.org_chart_editors enable row level security;
revoke all on public.org_chart_editors from anon;
grant select, insert, delete on public.org_chart_editors to authenticated;
drop policy if exists "Editores del organigrama: lectura" on public.org_chart_editors;
drop policy if exists "Editores del organigrama: alta (admin)" on public.org_chart_editors;
drop policy if exists "Editores del organigrama: baja (admin)" on public.org_chart_editors;
create policy "Editores del organigrama: lectura" on public.org_chart_editors for select to authenticated using (true);
create policy "Editores del organigrama: alta (admin)" on public.org_chart_editors for insert to authenticated with check (public.get_my_role() = 'admin');
create policy "Editores del organigrama: baja (admin)" on public.org_chart_editors for delete to authenticated using (public.get_my_role() = 'admin');

create or replace function public.can_edit_org_chart() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (public.get_my_role() = 'admin' or exists (select 1 from public.org_chart_editors e where e.user_id = auth.uid()))
$$;
revoke all on function public.can_edit_org_chart() from public, anon;
grant execute on function public.can_edit_org_chart() to authenticated;

drop policy if exists "Organigrama: alta (admin)" on public.org_chart;
drop policy if exists "Organigrama: edición (admin)" on public.org_chart;
drop policy if exists "Organigrama: alta (quien puede editar)" on public.org_chart;
drop policy if exists "Organigrama: edición (quien puede editar)" on public.org_chart;
create policy "Organigrama: alta (quien puede editar)" on public.org_chart for insert to authenticated with check (public.can_edit_org_chart());
create policy "Organigrama: edición (quien puede editar)" on public.org_chart for update to authenticated using (public.can_edit_org_chart()) with check (public.can_edit_org_chart());

-- Hernán (rol editor) puede editar desde el principio
insert into public.org_chart_editors (user_id, added_by) select user_id, null from public.user_roles where lower(email) = 'hernan@spicytool.net' on conflict do nothing;

-- Dibujo con las flechas en el formato nuevo
update public.org_chart set data = '{"title":"Organigrama Spicytool","subtitle":"Cada área, un dueño. Cada persona, un jefe.","width":1200,"height":580,"groups":[{"id":"comite","label":"Comité de socios","x":20,"y":45,"w":1160,"h":150}],"nodes":[{"id":"hernan","x":50,"y":85,"w":270,"h":80,"tone":"green","lines":[{"t":"Hernán Racciatti","b":true},{"t":"Co-founder"},{"t":"Comercial, clientes y cobros"}]},{"id":"alejo","x":465,"y":85,"w":270,"h":80,"tone":"orange","lines":[{"t":"Alejo Dogliani","b":true},{"t":"CEO · Co-founder"},{"t":"Dirección, Producto y Growth"}]},{"id":"nico","x":880,"y":85,"w":270,"h":80,"tone":"green","lines":[{"t":"Nicolás Eliceche","b":true},{"t":"Co-founder · COO"},{"t":"Operaciones y Onboarding"}]},{"id":"ventas","x":50,"y":230,"w":270,"h":150,"tone":"green","align":"left","lines":[{"t":"• Ventas, partners y eventos"},{"t":"• Cobros a clientes"},{"t":"• Customer Success (ciclo completo)"},{"t":"• Revenue Ops (en parte)"},{"t":"• Planning y forecast"}]},{"id":"santiago","x":50,"y":430,"w":270,"h":80,"tone":"green","lines":[{"t":"Santiago Calvo","b":true},{"t":"SDR · reuniones en Uruguay"},{"t":"y freemium"}]},{"id":"joaquin","x":335,"y":230,"w":125,"h":70,"tone":"green","lines":[{"t":"Joaquín","b":true},{"t":"Product Owner"}]},{"id":"jhona","x":490,"y":230,"w":190,"h":70,"tone":"green","lines":[{"t":"Jhona","b":true},{"t":"CTO"}]},{"id":"marketing","x":720,"y":230,"w":190,"h":70,"tone":"vacant","lines":[{"t":"Marketing","b":true},{"t":"Vacante"}]},{"id":"franco","x":490,"y":380,"w":190,"h":70,"tone":"green","lines":[{"t":"Franco","b":true},{"t":"Dev"}]},{"id":"lucas","x":830,"y":380,"w":230,"h":100,"tone":"green","lines":[{"t":"Lucas","b":true},{"t":"Operaciones + dev"},{"t":"Jefe: Nicolás · apoyo a Jhona"}]}],"edges":[{"id":"hernan-ventas","from":"hernan","to":"ventas"},{"id":"ventas-santiago","from":"ventas","to":"santiago"},{"id":"alejo-joaquin","from":"alejo","to":"joaquin"},{"id":"alejo-jhona","from":"alejo","to":"jhona"},{"id":"alejo-marketing","from":"alejo","to":"marketing"},{"id":"jhona-franco","from":"jhona","to":"franco"},{"id":"jhona-lucas","from":"jhona","to":"lucas","dashed":true},{"id":"nico-lucas","from":"nico","to":"lucas"}],"legend":"Sin relleno: puesto vacante. Línea punteada: apoyo parcial."}'::jsonb where id = 1;

-- Organigrama de Spicytool (3/12/2026). Migración "organigrama".
-- Una sola fila (id = 1) con todo el dibujo en JSON (cajas, flechas, textos). La lee cualquier usuario con sesión (también el vendedor);
-- la escribe solo un admin. Todavía no hay pantalla de edición: por ahora se cambia desde la base (o pidiéndolo).
begin;

create table if not exists public.org_chart (
  id int primary key check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.org_chart enable row level security;
revoke all on public.org_chart from anon;
grant select on public.org_chart to authenticated;
grant insert, update on public.org_chart to authenticated;

drop policy if exists "Organigrama: lectura" on public.org_chart;
drop policy if exists "Organigrama: alta (admin)" on public.org_chart;
drop policy if exists "Organigrama: edición (admin)" on public.org_chart;
create policy "Organigrama: lectura" on public.org_chart for select to authenticated using (true);
create policy "Organigrama: alta (admin)" on public.org_chart for insert to authenticated with check (public.get_my_role() = 'admin');
create policy "Organigrama: edición (admin)" on public.org_chart for update to authenticated using (public.get_my_role() = 'admin') with check (public.get_my_role() = 'admin');

create or replace function public.org_chart_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists org_chart_touch on public.org_chart;
create trigger org_chart_touch before insert or update on public.org_chart for each row execute function public.org_chart_touch();

-- Dibujo inicial (el mismo de src/organigrama/orgData.js → ORG_SEED)
insert into public.org_chart (id, data) values (1, '{"title":"Organigrama Spicytool","subtitle":"Cada área, un dueño. Cada persona, un jefe.","width":1200,"height":580,"groups":[{"id":"comite","label":"Comité de socios","x":20,"y":45,"w":1160,"h":150}],"nodes":[{"id":"hernan","x":50,"y":85,"w":270,"h":80,"tone":"green","lines":[{"t":"Hernán Racciatti","b":true},{"t":"Co-founder"},{"t":"Comercial, clientes y cobros"}]},{"id":"alejo","x":465,"y":85,"w":270,"h":80,"tone":"orange","lines":[{"t":"Alejo Dogliani","b":true},{"t":"CEO · Co-founder"},{"t":"Dirección, Producto y Growth"}]},{"id":"nico","x":880,"y":85,"w":270,"h":80,"tone":"green","lines":[{"t":"Nicolás Eliceche","b":true},{"t":"Co-founder · COO"},{"t":"Operaciones y Onboarding"}]},{"id":"ventas","x":50,"y":230,"w":270,"h":150,"tone":"green","align":"left","lines":[{"t":"• Ventas, partners y eventos"},{"t":"• Cobros a clientes"},{"t":"• Customer Success (ciclo completo)"},{"t":"• Revenue Ops (en parte)"},{"t":"• Planning y forecast"}]},{"id":"santiago","x":50,"y":430,"w":270,"h":80,"tone":"green","lines":[{"t":"Santiago Calvo","b":true},{"t":"SDR · reuniones en Uruguay"},{"t":"y freemium"}]},{"id":"joaquin","x":335,"y":230,"w":125,"h":70,"tone":"green","lines":[{"t":"Joaquín","b":true},{"t":"Product Owner"}]},{"id":"jhona","x":490,"y":230,"w":190,"h":70,"tone":"green","lines":[{"t":"Jhona","b":true},{"t":"CTO"}]},{"id":"marketing","x":720,"y":230,"w":190,"h":70,"tone":"vacant","lines":[{"t":"Marketing","b":true},{"t":"Vacante"}]},{"id":"franco","x":490,"y":380,"w":190,"h":70,"tone":"green","lines":[{"t":"Franco","b":true},{"t":"Dev"}]},{"id":"lucas","x":830,"y":380,"w":230,"h":100,"tone":"green","lines":[{"t":"Lucas","b":true},{"t":"Operaciones + dev"},{"t":"Jefe: Nicolás · apoyo a Jhona"}]}],"edges":[{"id":"hernan-ventas","points":[[185,165],[185,230]]},{"id":"ventas-santiago","points":[[185,380],[185,430]]},{"id":"alejo-joaquin","points":[[465,125],[397,125],[397,230]]},{"id":"alejo-jhona","points":[[585,165],[585,230]]},{"id":"alejo-marketing","points":[[640,165],[640,200],[815,200],[815,230]]},{"id":"jhona-franco","points":[[585,300],[585,380]]},{"id":"jhona-lucas","dashed":true,"points":[[650,300],[650,340],[945,340],[945,380]]},{"id":"nico-lucas","points":[[1000,165],[1000,380]]}],"legend":"Sin relleno: puesto vacante. Línea punteada: apoyo parcial."}'::jsonb) on conflict (id) do nothing;

commit;

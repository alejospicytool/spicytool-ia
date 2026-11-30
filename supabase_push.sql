-- Avisos push (30/11/2026): "te asignaron algo" llega como notificación al navegador / celular.
-- ESTADO: aplicar en el proyecto real (khuavhbraikzreyhptog).
--
-- push_subscriptions: un renglón por dispositivo/navegador que activó los avisos (la clave es el endpoint que da el navegador).
-- push_sent: asignaciones que ya se avisaron (para no avisar dos veces la misma). Se limpia sola (el servidor borra lo de más de 7 días).
-- Las dos tablas tienen RLS SIN políticas: solo el servidor (clave de servicio) las lee y escribe; ninguna persona las ve desde el navegador.
-- entity_assignees.assigned_by: quién hizo la asignación (si es la misma persona, no se le avisa de lo que hizo ella). null = la asignó el sistema (ej. Seguimiento).

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

create table if not exists public.push_sent (
  id text primary key,
  sent_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;
alter table public.push_sent enable row level security;

alter table public.entity_assignees add column if not exists assigned_by uuid;

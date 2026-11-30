-- Tareas que se crean solas desde Seguimiento de clientes (30/11/2026).
-- ESTADO: aplicar en el proyecto real (khuavhbraikzreyhptog). Es solo sumar dos columnas; las tareas de siempre quedan igual (las dos en null).
--
-- source     = quién creó la tarea ('followup' = el seguimiento de un cliente). null = la cargó una persona a mano.
-- source_ref = de qué cliente y de qué fecha es: "<company_id>:<AAAA-MM-DD>" (la fecha en que le tocaba el contacto).
-- El id de estas tareas es fijo ("fu_<company_id>_<fecha>"): así, aunque el servidor corra dos veces, nunca se duplican.
-- Las crea, finaliza y reasigna el servidor (server/followupSync.js) con la clave de servicio.

alter table public.tasks add column if not exists source text;
alter table public.tasks add column if not exists source_ref text;
create index if not exists tasks_source_ref_idx on public.tasks (source_ref) where source is not null;

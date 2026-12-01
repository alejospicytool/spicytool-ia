-- Aviso de precios nuevos sin clasificar (1/12/2026). Migración "revenue_planes_aviso". YA APLICADA en el proyecto real (khuavhbraikzreyhptog).
-- notified_at = cuándo el servidor (server/pushNotify.js, runPlanes) avisó por push de un precio nuevo sin clasificar que ya está en uso (null = todavía no).
-- Los planes que ya existían se marcan como avisados para no mandar de golpe los viejos.
alter table public.rev_plans add column if not exists notified_at timestamptz;
update public.rev_plans set notified_at = now() where notified_at is null;

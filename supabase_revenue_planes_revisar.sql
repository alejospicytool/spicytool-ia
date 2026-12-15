-- Métricas → precios nuevos: ahora entran SUMANDO como SaaS y quedan "a revisar" (antes entraban sin clasificar y en 0).
-- por_revisar = true mientras nadie confirmó la clasificación. Se limpia al tocar la categoría o "Suma al MRR", o con el botón "Confirmar" en Planes.
-- Los precios que ya existen quedan como están (por_revisar = false).
alter table public.rev_plans add column if not exists por_revisar boolean not null default false;
-- Para deshacer: alter table public.rev_plans drop column por_revisar;  (los precios ya registrados siguen como SaaS: se pueden pasar a mano a sin_clasificar)

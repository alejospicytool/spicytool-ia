-- CRM: etapa nueva "Reunión realizada" entre "Demo agendada" y "Propuesta" (3/12/2026). Migración "crm_etapa_reunion_realizada".
-- Pedido de un vendedor: medir cuántas reuniones se hacen por período. La fecha en que cada negocio entra a cada etapa ya se guarda sola (trail) al mover la tarjeta;
-- con esta etapa la reunión realizada queda registrada de forma exacta. Los negocios viejos que hoy están más adelante cuentan como que pasaron por ella (ver src/crm/crmMetrics.js).
-- Se puede volver a correr: no hace nada si la etapa ya existe. Sube la versión de crm_config para que quien tenga el CRM abierto recargue.
update public.crm_config set
  data = jsonb_set(data, '{stages}', (
    select jsonb_agg(e order by o) from (
      select e, o * 2 as o from jsonb_array_elements(data -> 'stages') with ordinality as t(e, o)
      union all
      select '{"id":"demo_re","name":"Reunión realizada","prob":45,"kind":"open","color":"#74A9D0","rot":7}'::jsonb,
             (select o * 2 + 1 from jsonb_array_elements(data -> 'stages') with ordinality as t(e, o) where e ->> 'id' = 'demo_ag')
    ) z)),
  version = version + 1
where id = 1
  and not exists (select 1 from jsonb_array_elements(data -> 'stages') e where e ->> 'id' = 'demo_re')
  and exists (select 1 from jsonb_array_elements(data -> 'stages') e where e ->> 'id' = 'demo_ag');

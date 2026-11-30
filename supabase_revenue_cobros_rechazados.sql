-- Cobros rechazados SIN factura (30/11/2026). Migración "revenue_cobros_rechazados".
-- ESTADO: aplicar en el proyecto real (khuavhbraikzreyhptog) ANTES de desplegar la Edge Function revenue-sync nueva.
--
-- Por qué: cuando desde el backoffice se asigna un plan con cobro, Spicytool hace un cargo directo a la tarjeta (sin factura de Stripe).
-- Si el banco lo rechaza, Stripe NO manda invoice.payment_failed (no hay factura) y el rechazo nunca llegaba a "Pagos fallidos".
-- Ahora el webhook también recibe charge.failed (y charge.succeeded para saber cuándo se pudo cobrar) y guarda ese cobro acá.
--
-- kind        = 'invoice' (factura de Stripe, como siempre) | 'charge' (cobro directo sin factura; invoice_id guarda el id del cargo "ch_…").
-- notified_at = cuándo el servidor mandó el aviso push de este fallo (null = todavía no). Las filas que ya existen se marcan como avisadas
--               para que, al prender los avisos, no lleguen de golpe las 160 facturas viejas.

alter table public.rev_payment_failures add column if not exists kind text not null default 'invoice' check (kind in ('invoice','charge'));
alter table public.rev_payment_failures add column if not exists notified_at timestamptz;
update public.rev_payment_failures set notified_at = now() where notified_at is null;

-- Un admin puede DESCARTAR (status → 'void') un cobro rechazado sin factura que ya no hay que perseguir. Es lo único que puede escribir desde el front.
revoke update on public.rev_payment_failures from authenticated;
grant update (status, resolved_at) on public.rev_payment_failures to authenticated;
drop policy if exists "Revenue: admins descartan cobros rechazados" on public.rev_payment_failures;
create policy "Revenue: admins descartan cobros rechazados" on public.rev_payment_failures for update to authenticated
  using (public.is_admin() and kind = 'charge' and status = 'open')
  with check (public.is_admin() and kind = 'charge' and status = 'void');

-- Velocidad de Finanzas: las reglas de "transactions" llamaban a get_my_role() / has_section() una vez POR FILA.
-- Envueltas en (select ...) Postgres las evalúa una sola vez por consulta. Los permisos no cambian.
alter policy "Finanzas: leer con sección Finanzas o Referidos" on public.transactions
  using ((select public.has_section('Finanzas')) or (select public.has_section('Referidos')));

alter policy "Solo admins pueden escribir transacciones" on public.transactions
  using ((select public.get_my_role()) = 'admin')
  with check ((select public.get_my_role()) = 'admin');

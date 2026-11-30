# Avisos push (te asignaron algo) y tareas de Seguimiento

## Qué hace
- **Avisos push**: cuando te asignan un ticket, una tarea o una tarea de dev, te llega una notificación al navegador o al celular, aunque tengas el backoffice cerrado. Cada persona los activa en cada dispositivo desde el renglón **Avisos** del pie del menú lateral. No se avisa de lo que uno mismo se asignó.
- **Cobros rechazados** (30/11/2026): cuando entra un cobro rechazado nuevo (una factura de un cliente con suscripción viva o un cobro directo sin factura) le llega el aviso a los admins y al responsable de Seguimiento de ese cliente. Toca y abre Métricas → Pagos fallidos (`/?cobros=1`). Lo hace `server/pushNotify.js` (`runFailures`) mirando `rev_payment_failures.notified_at is null`; se marca antes de mandar. No avisa fallos con la primera falla de hace más de 3 días. Más de 3 de golpe → un solo resumen.
- **Seguimiento → tareas**: el día que a un cliente le toca contacto se crea sola una tarea en Tareas, a nombre del responsable del cliente. Se finaliza sola al registrar el contacto. Si cambia el responsable, la tarea pasa a la persona nueva. Como es una tarea real, también aparece en Google Calendar y en "Para hacer hoy" del Inicio, y dispara el aviso push.

## Puesta en marcha de los avisos (una sola vez, en el droplet)
1. Generar las claves: `cd /var/www/spicytool-finanzas/server && node generar-claves-push.mjs`
2. Pegar las dos líneas que imprime (`VAPID_PUBLIC_KEY=…` y `VAPID_PRIVATE_KEY=…`) en `/etc/spicytool-backoffice.env` (`nano`), sin comillas ni espacios.
3. Reiniciar: `pm2 restart backoffice-api --update-env`
4. En el log tiene que decir `Avisos push: activos` (`pm2 logs backoffice-api --lines 20`).
- No regenerar las claves sin motivo: si cambian, cada dispositivo tiene que volver a activar los avisos.
- `VAPID_SUBJECT` (opcional): contacto que se manda al servicio de push. Por defecto, la dirección del backoffice.
- iPhone / iPad: los avisos solo funcionan si el backoffice está agregado a la pantalla de inicio (Safari → compartir → "Agregar a pantalla de inicio") y se abre desde ese ícono.

## Cómo está armado
- `server/webPush.js`: envío Web Push sin librerías (cifrado RFC 8291 + firma VAPID). Solo acepta suscripciones de Google, Mozilla, Apple y Microsoft.
- `server/pushNotify.js`: cada minuto mira `entity_assignees` (últimos 30 min), anota lo avisado en `push_sent` ANTES de mandar (nunca repite) y manda. Más de 3 de golpe → un aviso resumen. Los dispositivos vencidos (404/410) se borran solos.
- Tablas `push_subscriptions` y `push_sent` (RLS sin políticas: solo el servidor). `entity_assignees.assigned_by` = quién asignó (null = el sistema).
- `public/sw.js` (service worker) muestra el aviso y abre el link al tocarlo; `public/manifest.webmanifest` permite instalarlo en el celular.
- `server/followupSync.js` + `src/seguimiento/followupTasks.js`: crean / finalizan / reasignan las tareas de Seguimiento cada 10 min y cuando se guarda algo en Seguimiento (`POST /api/admin/followup/sync`). Columnas `tasks.source` / `tasks.source_ref`; id fijo `fu_<company>_<fecha>` (no se duplican).
- Si alguien finaliza a mano la tarea sin registrar el contacto, no se vuelve a crear para esa fecha: el cliente sigue "vencido" en Seguimiento.

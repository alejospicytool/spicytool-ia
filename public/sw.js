// Service worker del backoffice: solo recibe los avisos push y los muestra. No guarda nada en caché ni cambia cómo carga la app.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  const options = { body: data.body || "", icon: "/favicon.png", badge: "/favicon.png", data: { url: data.url || "/" } };
  if (data.tag) options.tag = data.tag; // el mismo tag reemplaza el aviso anterior en vez de apilarlo
  event.waitUntil(self.registration.showNotification(data.title || "Backoffice Spicy", options));
});

// Al tocar el aviso: si el backoffice ya está abierto se usa esa pestaña (y va al link), si no se abre una.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  if (target.origin !== self.location.origin) return; // solo links propios
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      if (new URL(c.url).origin !== target.origin) continue;
      try { await c.focus(); await c.navigate(target.href); } catch { /* si no se puede navegar, al menos quedó al frente */ }
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});

# Rol Vendedor del CRM (30/11/2026)

## Cómo darle acceso a un vendedor
1. **Supabase → Authentication → Users → Add user**: su mail y una contraseña (se la pasás por fuera).
2. **Backoffice → Usuarios → Agregar usuario**: nombre, apellido, mail y rol **vendedor**.
   El nombre es importante: así se asocian sus negocios con él (sin acentos ni mayúsculas; si hay dos personas con el mismo nombre no se puede distinguir).
3. Se suma solo a la lista de vendedores del CRM. Ya puede entrar.

## Qué ve y qué no
- Solo **Inicio** y **CRM** en el menú. Todo lo demás (tickets, tareas, onboarding, seguimiento, notas, ideas, finanzas, métricas…) está cerrado también en la base.
- En el CRM ve, crea y edita **solo los negocios y tareas que creó o que tienen su nombre en "vendedor"**. **No puede borrar** (el botón no aparece y la base lo bloquea). Es una regla de la base de datos (RLS), no un filtro de pantalla.
- No ve **Forecast** ni **Configuración**, ni el MRR real / meta / churn del equipo. Los números que ve se calculan solo con lo suyo.
- En "Vendedor" de un negocio solo puede elegirse a sí mismo.
- Si se asigna un negocio a otro vendedor, lo sigue viendo (porque lo creó); si le asignan uno que creó otro, lo ve desde ese momento.

## Propuestas y archivos de cada negocio (2/12/2026)
- En la ficha de un negocio (ya creado) hay una sección **Propuestas y archivos**: **Subir archivo** (PDF, Word, PowerPoint, Excel, imágenes… hasta 20 MB) o **Pegar link** (Canva, Drive…). Cada uno muestra quién lo subió y cuándo; se abre con un click (el archivo con una dirección temporal de 60 segundos).
- El vendedor ve y sube solo lo de **sus** negocios y **no borra**. Los demás roles ven todo y pueden subir a cualquier negocio; borran admin, dev y editor.
- Al borrar un negocio se borran sus propuestas. Archivos en `crm_deal/<id del negocio>/…` del bucket privado `attachments`; metadata en la tabla `attachments` (`entity_type='crm_deal'`, `url` para links). Código: `src/crm/CrmFiles.jsx`, `crmFiles.js`, `src/attachmentsRules.js`. SQL: `supabase_crm_propuestas.sql`.
- De paso se cerró un hueco: antes cualquier usuario con sesión leía y subía en todo el almacén (incluida la carpeta de facturas); al vendedor ya no.
- Pendiente: mostrarlas también en la ficha del cliente (Cliente 360).

## Cómo está armado (supabase_crm_rol_vendedor.sql)
- `crm_deals.created_by` / `crm_tasks.created_by` (default `auth.uid()`), y un trigger que guarda `data.vendedorId` = el usuario cuyo nombre coincide con `data.vendedor`. Lo recalcula en cada guardado (no se puede falsear) y cubre cualquier camino de carga.
- Política `crm_row_visible(data, created_by)` en deals y tareas: los demás roles ven todo como antes; el vendedor solo lo creado o asignado a él.
- `crm_config` solo se lee por la función `crm_config_for_me()` (al vendedor le saca `mrrActual`, `metaMrr`, `metaMes`, `churnPct` y deja solo su nombre en `sellers`).
- Políticas restrictivas "Vendedor: sin acceso" en las tablas de trabajo.
- Trigger en `user_roles`: quien pasa a vendedor se suma a `config.sellers`. Si deja de serlo, el nombre queda hasta que un admin lo quite en CRM → Configuración → Vendedores.
- **La lista de vendedores ya no se escribe a mano** (30/11): en CRM → Configuración → Vendedores se elige entre los usuarios del backoffice (`src/crm/crmSellers.js`). Cada fila muestra su usuario; si un nombre no corresponde a un usuario único aparece "sin usuario vinculado".
- Hernán, Alejo y Santiago (los vendedores de antes) siguen con su rol y ven todo el CRM. Sus negocios quedaron asociados a sus usuarios; si alguno pasa a rol vendedor, verá solo lo suyo.

## Pendiente conocido
- Si un usuario cambia su nombre, los negocios que ya tenía quedan con el nombre viejo y dejan de asociarse a él al próximo guardado (los que creó él los sigue viendo).
- Los avisos de Google Calendar y de push no cambian.

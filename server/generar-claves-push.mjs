// Genera las claves de los avisos push (VAPID). Se corre UNA sola vez:  node generar-claves-push.mjs
// Después hay que pegar las dos líneas que imprime en /etc/spicytool-backoffice.env y reiniciar backoffice-api.
// Si se cambian más adelante, todos los dispositivos tienen que volver a activar los avisos: por eso no hay que regenerarlas sin motivo.
import { generateVapidKeys } from "./webPush.js";

const k = generateVapidKeys();
console.log("\nCopiá estas dos líneas al archivo /etc/spicytool-backoffice.env (cada una en su renglón, sin comillas ni espacios):\n");
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}\n`);
console.log("La clave PRIVADA es secreta: no la compartas ni la subas a GitHub.\n");

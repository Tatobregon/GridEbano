# CLAUDE.md — Contexto del proyecto

> Este archivo lo lee Claude Code automáticamente al abrir la carpeta. Es el mapa del proyecto:
> qué es, cómo está armado HOY, qué se decidió y qué trampas ya conocemos. Si algo acá contradice
> al código, manda el código (y hay que corregir este archivo).

## Objetivo

Auto-hospedar **AsTeRICS Grid** (app de Comunicación Aumentativa y Alternativa, open source,
AGPL-3.0) en una versión **congelada y estable** para los usuarios de Ébano Soluciones (~100/año),
para que las actualizaciones del upstream no rompan lo que usan personas reales. Se actualiza a
mano, solo cuando una versión nueva esté probada.

- Upstream: https://github.com/asterics/AsTeRICS-Grid — release pineado `release-2026-06-03-09.11/+0200`
- Este repo (público, por AGPL): https://github.com/Tatobregon/GridEbano

## Fase actual

- **Producción: EN MARCHA desde el 23/09/2026**, en https://comunicador.ebano-soluciones.com.ar,
  sobre un Cloud Server de DonWeb (Ubuntu 24.04) con HTTPS vía Caddy. **Ya tiene usuarios reales**:
  todo lo que toque el servidor se hace con cuidado. El despliegue y la operación están en
  `docs/runbook-prod.md`.
- **Local (PC Windows + Docker Desktop + Git Bash):** entorno de pruebas, sin Caddy y sin nada
  publicado a internet (solo `http://localhost:9095`).

> **Para retomar el trabajo, empezá por [`avances/estado-2026-11-04.md`](avances/estado-2026-11-04.md):**
> dónde estamos, qué falta, el plan de acción abierto y cómo verificar el estado real del
> servidor. Este archivo (CLAUDE.md) explica **cómo** está armado el sistema; ese otro, **dónde**
> estamos parados.

La **app que ven los usuarios quedó como se quiere** (branding, reloj de dwell, solo-login, tableros
propios). Los cambios de infraestructura no deben alterar ese comportamiento visible.

## Arquitectura (igual en local y en prod)

```
Navegador ──HTTPS──► Caddy (solo prod; en la PC, directo a localhost:9095) ──► nginx (servicio frontend, :80)
   nginx = puerta única, same-origin:
     /                          → build estático de AsTeRICS Grid + mirror de tableros /Asterics-AAC-Data/
     /auth/login|logout|logout-all|refresh → couch-auth:3000   (resto de /auth/ → 404)
     /admin/*, /crear-usuario-ebano-soluciones → panel de admin (couch-auth): alta de usuarios
                                y recuperación de comunicadores (.grd)
     /couchdb/<base de usuario> → couchdb:5984   (/couchdb/_* → 404: sin Fauxton ni _session públicos)
     /licencias/*, /admin/licencias/* → licencias:3100 (Controlador Ebano; resuelto en cada pedido)
     /couchdb/licencias-controlador, /user/*, /api/*, /.git, /node_modules → 404
```

Servicios en `docker-compose.yml` (proyecto con `name: asterics-grid` fijo):
- **couchdb** (couchdb:3.4) — una base por usuario (`asterics-grid-data$<hash>`), volumen
  `asterics-grid_couchdb-data`. Puerto solo en 127.0.0.1:5984.
- **couch-auth** (node:22, `superlogin/start.js` del upstream + patches) — login, crea las bases de
  usuario, endpoints del panel de admin. Monta `./backups/historial:/historial:ro`. 127.0.0.1:3000.
- **licencias** (node:22, `licencias/server.js`, sin dependencias) — licencias de Controlador Ebano
  (el mouse con la mirada): códigos de activación, firma Ed25519 y registro en la base
  `licencias-controlador`. Sin puertos publicados. Ver `docs/licencias-controlador.md`.
- **frontend** (nginx:stable-alpine) — app + reverse proxy. 127.0.0.1:9095.
- **caddy** (caddy:2, **perfil `prod`**) — HTTPS automático. Solo arranca con `COMPOSE_PROFILES=prod`
  en el `.env` (el server). Puertos públicos 80/443.

Configuración por entorno en `.env` (no versionado; plantilla en `.env.example`):
`COUCHDB_PASSWORD`, `REGISTER_SECRET`, `ADMIN_UI_PASSWORD` (solo letras y números: van dentro de
URLs), `LICENCIAS_CLAVE_PRIVADA` (64 hex; NO se genera en el server: sale de la PC de Ebano),
`AUTH_BASE_URL` (https://dominio, sin barra final; se HORNEA en el bundle), `ASTERICS_VERSION`,
y en prod `COMPOSE_PROFILES=prod`, `SITE_DOMAIN`, `ACME_EMAIL`, `RCLONE_DESTINO`, `BACKUP_PING_URL`.
`DB_SERVER_PUBLIC_URL` ya no va en el `.env`: el compose la arma como `${AUTH_BASE_URL}/couchdb/`.

## Decisiones tomadas (no re-litigar sin avisar al usuario)

1. **Modo online** con sync (respaldo del lado servidor), no solo-offline.
2. **Cuentas creadas solo por el admin** (panel web o `scripts/crear-usuario.sh`). Registro público
   bloqueado en couch-auth (guard con `X-Register-Secret`, fail-closed) y en nginx.
3. **Sin email/SMTP** (`start.js` ya trae `sendConfirmEmail: false`).
4. **Política de contraseñas "admin custodia"**: el admin guarda las contraseñas de los usuarios en
   un gestor (ver `docs/politica-contrasenas.md`).
5. **Backups en dos capas:** cron nocturno (00:30) con `backup.sh --consistente` → `.tgz` del volumen
   de CouchDB en `backups/` (14 días), y las **Copias de Seguridad de DonWeb** (plan Premium Diario,
   30 copias del server entero en infraestructura separada) se llevan esos `.tgz`. `backup-offsite.sh`
   (rclone) queda para la PC o para copiar a otro proveedor.
6. **Versión congelada**: tag del upstream + commit de tableros (`BOARDS_COMMIT`) + dependencias
   congeladas en `locks/` (se instalan con `npm ci`).
7. **Recuperación por usuario = archivo `.grd` desde el panel de admin** (no cirugía en la base). El
   servidor entrega los documentos CIFRADOS y el **navegador del admin los descifra** con la
   contraseña del usuario: esa contraseña nunca llega al servidor. El `.grd` se restaura con la
   función propia de la app ("Gestionar tableros → Restaurar copia de seguridad"), que reemplaza la
   configuración y le pone ids nuevos a los tableros, así no hay conflictos de sync.
   Se puede recuperar el **estado actual** o el de una **fecha anterior**. Las fechas salen de
   `scripts/dump-usuarios.sh` (cron 00:45): vuelca los documentos cifrados de cada usuario a
   `backups/historial/<usuario>/<fecha>.json.gz`, **solo de los usuarios que cambiaron** (compara
   `update_seq` contra el volcado anterior más cercano). Retención 30 días contados desde el volcado
   más nuevo de cada usuario, y **nunca se borra el último**. couch-auth monta esa carpeta `:ro`;
   quien escribe es un contenedor descartable. Ver `docs/runbook-prod.md`.
8. **Licencias de Controlador Ebano en un servicio APARTE** (`licencias`), no metido en couch-auth:
   si falla, el login y el sync del comunicador no se enteran. Una computadora se activa una vez con
   un código de 8 caracteres del panel (la clave del panel nunca se escribe en la PC del paciente);
   la licencia va firmada (Ed25519), no vence y no se desactiva a distancia. La clave privada vive en
   el `.env` y en el pendrive de Ebano; nunca en git (este repo es público). Ver
   `docs/licencias-controlador.md`.
9. **No se borran usuarios** (decidido el 04/11/2026, ya con usuarios reales). Tampoco los de prueba.
   `scripts/borrar-usuario.sh` sigue en el repo, pero no se usa.

## Modificaciones al upstream (todas en tiempo de build, sin fork)

`Dockerfile.frontend` (cada `sed` va seguido de un `grep -q` que hace fallar el build si no aplicó;
los patches `.js` abortan si no encuentran su ancla):
1. `loginService.js`: URL de login de la fundación → `AUTH_BASE_URL`.
2. `constants.js` + `boardService.js`: tableros → `/Asterics-AAC-Data/` (mirror propio, same-origin).
3. `pouchDbAdapter.js`: `retry: false` → `retry: true`. **Efecto conocido:** con el server caído el
   ícono de la nube puede quedar en verde (PouchDB informa la falla como `paused`). Pendiente de
   decisión del usuario; no cambiar sin avisar.
4. `serviceWorker.js`: `APP_CACHE_NAME` versionado con `ASTERICS_VERSION` → **al cambiar el frontend,
   subir `ASTERICS_VERSION`**.
5. Placeholders de entorno → `PROD` + versión.
6. Patches JS (`scripts/patch-*.js`): link a la fuente en "Acerca de" (AGPL), limpieza del SW,
   neutralización de podcast/CORS-proxy de la fundación, UI solo-login (sin registro ni usuario
   offline), indicador de dwell en hovering (reloj, círculo o cortinas, con el color que elija cada
   usuario; se guarda en `InputConfig`), branding EBANO, quitar "Acerca de" y "Ayuda" del menú, y
   voces naturales de **Voces Ebano** (`patch-voz-local.js`, paso 1l): la URL del servicio de voz
   externo (`http://127.0.0.1:5555`) por defecto solo dentro de Comunicador Ebano, reintento si las
   voces arrancan después que el comunicador, voz del sistema si no responden, volumen respetado y la
   voz elegida no se pierde. Y `patch-voz-bienvenida.js` (paso 1m): "Bienvenido" al entrar el
   usuario; si el navegador tiene el audio bloqueado, antes el aviso "Tocá la pantalla una vez para
   activar la voz".
7. `node_modules/` y `.git/` se borran antes de copiar al nginx (no se publican).

`Dockerfile.couchauth`: `patch-couchauth.js` (guard de registro) y `patch-admin-endpoints.js`
(4 endpoints, todos con `ADMIN_UI_PASSWORD`):
- `/admin/verificar` — valida la clave de acceso del panel.
- `/admin/crear-usuario` — crea la cuenta; el hash de la contraseña replica al de la app
  (`sha256('STATIC_USER_PW_SALT' + clave)`), si no el login nunca matchea.
- `/admin/listar-usuarios` — nombres existentes (para el desplegable del panel).
- `/admin/datos-usuario` — documentos de un usuario **tal cual, cifrados** (GridData/MetaData/
  Dictionary). No descifra nada y no recibe la contraseña del usuario. Con `punto` los lee de un
  volcado del historial en vez de la base viva.
- `/admin/puntos-recuperacion` — fechas disponibles de un usuario (lee los `.meta.json`).
Runtime en `node:22-bookworm-slim`, usuario `node`.

## Trampas conocidas (ya resueltas; no reintroducir)

- **Vista `view-usernames` en `auth-users` es obligatoria**: sin ella couch-auth crashea en loop.
  La crea `scripts/arrancar.sh`.
- **Usuarios creados sin el hash de la app no pueden entrar.** Crear solo con el panel o el script.
- **`name: asterics-grid` en el compose**: los scripts de backup/restore usan el volumen
  `asterics-grid_couchdb-data`. Sin el nombre fijo, el volumen dependía de la carpeta y el backup
  salía vacío.
- **`docker.ini` se monta SIN `:ro`** (el entrypoint de couchdb hace chown y con `:ro` muere sin logs)
  y como `00-custom.ini` (así CouchDB no escribe el hash del admin en nuestro archivo).
- **nginx cachea las IPs internas**: si se recrea couch-auth/couchdb, reiniciar `frontend`
  (`arrancar.sh` ya lo hace).
- **Scripts**: comparten `scripts/lib.sh`; andan en Git Bash (Windows) y en Linux. En Windows hace
  falta `MSYS_NO_PATHCONV=1` (lo exporta `lib.sh`) y `docker compose` con `cd` en vez de `-f`.
  Tienen que estar commiteados como ejecutables (`git update-index --chmod=+x scripts/*.sh`).
- **Cifrado**: la clave de cifrado de los datos se deriva del mismo hash que la app manda al login,
  así que NO es E2E frente a quien opera el servidor. No prometer eso a clientes.
- **Restore** (`restore.sh`) restaura TODO el volumen; no sirve para recuperar lo que borró un solo
  usuario (su dispositivo re-sube el borrado: el borrado es una revisión MÁS NUEVA y gana). Para un
  solo usuario se usa el `.grd` del panel de admin (decisión 7).
- **El `$` del nombre de la base va como `%24` en las URLs de CouchDB.** Sin escapar da 404. Afecta
  a `borrar-usuario.sh` y al endpoint `/admin/datos-usuario`.
- **El nombre de la base NUNCA se arma con texto del navegador**: se resuelve desde `auth-users`
  (`doc.key` = usuario, claves de `doc.personalDBs` = bases). Así no se puede pedir una base ajena.
- **El panel de admin hace varios pedidos por operación**: la zona de rate limit `admin` está en
  20r/m con burst 10. Con 6r/m el propio admin se trababa.
- **`/admin/datos-usuario` puede devolver varios MB** (imágenes de tableros en base64): la location
  `/admin/` necesita `proxy_read_timeout 300s`.
- **El "punto" (fecha) se valida con `^\d{4}-\d{2}-\d{2}_\d{4}$` ANTES de tocar el disco.** Es lo
  único que impide pedir un archivo fuera de `backups/historial/`.
- **`backups/historial/` tiene que existir** antes de levantar el stack (couch-auth la monta). Está
  en `.gitignore`, así que un clon nuevo no la trae: la crea `arrancar.sh`.
- **El volcado nocturno corre a las 00:45, después del backup**: `backup.sh --consistente` para
  CouchDB ~10 s y si coincidieran, el volcado fallaría.
- **El CouchDB temporal de `historial-desde-tgz.sh` usa la MISMA imagen que producción** (couchdb:3.4)
  porque el nombre de nodo tiene que coincidir con el de los datos del backup; si no, las bases no
  se montan. El script lo detecta (chequea que aparezca `auth-users`) y saltea ese backup.
- **Las locations de licencias usan `resolver 127.0.0.11` + variable en `proxy_pass`**: así nginx
  resuelve `licencias` en cada pedido y ARRANCA aunque ese servicio esté caído. Con un
  `proxy_pass http://licencias:3100` fijo, un servicio de licencias caído tiraría todo el sitio.
  No agregar `licencias` al `depends_on` del frontend, por lo mismo.
- **`/licencias/` responde 429 cuando se insiste** (`limit_req_status 429`): el programa lo muestra
  como "demasiados intentos". Las demás zonas siguen con el 503 por defecto de nginx.
- **La base `licencias-controlador` tiene `_security` solo admin** (la pone el servicio al arrancar)
  y además nginx devuelve 404 en `/couchdb/licencias-controlador`.
- **La URL de las voces va por defecto SOLO dentro de Comunicador Ebano** (lo reconoce por
  `window.chrome.webview`, que trae su motor de Edge). En Chrome/Edge común, que la página pública le
  pida algo a 127.0.0.1 muestra el permiso de "acceso a la red local" (Chrome 142+) a cada usuario;
  Comunicador Ebano lo concede solo. Voces Ebano (el programa de las voces, repo Mouse-Tracker) solo
  atiende al origen del comunicador (`origenes_permitidos` en su `voz/voces.json`): **si cambia el
  dominio, hay que cambiarlo también ahí**, o las voces responden 403 y se oye la voz del sistema.
- **La licencia que firma el servidor tiene que ser idéntica a la del programa** para los mismos
  datos (orden de los campos del JSON incluido): `scripts/test-licencias.js` y `tests/test_license.py`
  del repo del programa esperan el mismo texto.
- **El firewall que cuenta es el del panel de DonWeb**: está por delante del server y bloquea todo lo
  que no tenga regla. `ufw` queda inactivo después de cada reinicio (su servicio no arranca solo), así
  que `ufw status` no dice qué está expuesto: para eso hay que mirar el panel. No se activa `ufw` a
  propósito: no agrega protección y Docker se lo saltea igual.
- **Chrome y Edge bloquean la voz hasta el primer clic, toque o tecla**: la voz del sistema da
  `not-allowed` y el audio de las Voces Ebano queda suspendido. Con la superposición puede no haber
  ningún clic. Comunicador Ebano lo evita con `--autoplay-policy=no-user-gesture-required` (en
  `comunicador/MainForm.cs` del repo Mouse-Tracker); en los navegadores lo cubre el aviso de
  `patch-voz-bienvenida.js`.

## Archivos

```
docker-compose.yml        stack (couchdb, couch-auth, licencias, frontend, caddy[prod])
Dockerfile.frontend       build del frontend con todas las modificaciones
Dockerfile.couchauth      couch-auth + patches
Dockerfile.licencias      servicio de licencias de Controlador Ebano
licencias/server.js       ese servicio (un archivo, sin dependencias)
caddy/Caddyfile           HTTPS de producción
nginx/default.conf        puerta única: proxy, lista blanca de rutas, headers, rate limits, IP real
nginx/admin-crear-usuario.html   panel de admin: alta de usuarios + recuperar comunicador (.grd)
                                 + licencias de Controlador Ebano
couchdb-config/docker.ini single-node (sin CORS: todo es same-origin)
locks/                    package-lock.json congelados (frontend y couch-auth)
scripts/lib.sh            funciones comunes de los scripts
scripts/arrancar.sh       levanta + inicializa bases/vista + verifica (PC y server)
scripts/preparar-server.sh    prepara un Ubuntu 24.04 nuevo (Docker, firewall, fail2ban, swap...)
scripts/verificar-sitio.sh    chequeo desde afuera: lo necesario anda, lo sensible da 404
scripts/crear-usuario.sh / borrar-usuario.sh
scripts/backup.sh / backup-offsite.sh / restore.sh / parchear.sh
scripts/dump-usuarios.sh + .js     volcado nocturno por usuario (puntos de recuperación)
scripts/historial-desde-tgz.sh     rellena el historial a partir de los .tgz ya existentes
scripts/test-recuperar-comunicador.js   prueba el descifrado y el armado del .grd (sin stack)
scripts/test-endpoints-admin.js         prueba los endpoints de admin contra un CouchDB simulado
scripts/test-dump-usuarios.js           prueba el volcado: cambios, retención, nada descifrado
scripts/test-licencias.js               prueba el servicio de licencias contra un CouchDB simulado
docs/runbook-prod.md      despliegue y operación en DonWeb (paso a paso)
docs/licencias-controlador.md   licencias de Controlador Ebano: puesta en marcha, uso, qué pasa si...
docs/checklist-operacion.md   rescate en la PC local
avances/estado-2026-11-04.md   ESTADO ACTUAL + plan de acción abierto (leer al retomar)
avances/                  historial: estados anteriores, auditorías y revisiones
```

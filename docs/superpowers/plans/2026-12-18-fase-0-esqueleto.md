# Fase 0: esqueleto — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Repositorio TypeScript estricto con configuración validada por Zod, Docker, escáner de secretos y un bot eco de Telegram que solo atiende al usuario permitido.

**Architecture:** Un proceso Node. `src/config.ts` valida el entorno; `src/channels/telegram.ts` implementa `Channel` con grammY en long polling y descarta todo lo que no sea un chat privado del usuario permitido; el manejador de esta fase devuelve el mismo texto. Un latido en `/tmp`, actualizado en cada `getUpdates` correcto, alimenta la comprobación de salud de Docker.

**Tech Stack:** Node 26 LTS, TypeScript 7, grammY 1.48, Zod 4, Vitest 5, Docker Compose, gitleaks, GitHub Actions.

**Spec:** `SPEC.md` (fase 0 en «Fases de implementación»; también «Arquitectura», «Seguridad y privacidad», «Despliegue»).

## Global Constraints

- TypeScript en modo estricto sobre Node LTS; ESM (`"type": "module"`).
- Dependencias de producción: solo `grammy` y `zod`. Desarrollo: `typescript`, `vitest`, `@types/node`. Nada más sin justificarlo en el PR.
- Tests con Vitest, sin red: grammY con `botInfo` ficticio y un transformador de API que intercepta las llamadas.
- Perfil y datos ficticios en tests: usuario permitido `111111111`, desconocido `222222222`, token `test-token`.
- Código en inglés; documentación y mensajes al usuario en español.
- Logs estructurados (JSON por línea) sin contenido de mensajes en ningún nivel de esta fase.
- `docker-compose.yml`: servicio `coach`, sin `ports`, `restart: unless-stopped`, `env_file: .env`, `./data:/app/data`, `knowledge/` y `config/` en solo lectura, límite de memoria, healthcheck, usuario sin privilegios y sistema de archivos de solo lectura salvo `/app/data` (y `/tmp` en tmpfs).
- Fechas en UTC ISO 8601.

## Review Focus

1. Mensaje del usuario permitido en un grupo o canal: no se responde (podría filtrar datos a terceros). Test en la tarea 3.
2. Variable de entorno ausente o mal formada (ID no numérico, token vacío): el proceso sale con código 1 nombrando la variable y sin imprimir su valor. Tests en las tareas 1 y 4.
3. Secretos en la imagen o en git: `.dockerignore` excluye `.env` y `data/`; el hook de gitleaks bloquea un token preparado. Verificación en las tareas 5 y 6.
4. Fallo de la API de Telegram al responder: se registra sin contenido y el bot sigue en marcha. Test del manejador de errores en la tarea 3.
5. `docker compose down` o reinicio: SIGTERM detiene el polling de forma ordenada y el proceso sale con 0. Test en la tarea 4.

---

### Task 1: Herramientas del proyecto y configuración

**Files:**
- Create: `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `.nvmrc`, `.env.example`, `src/config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: Record<string, string | undefined>): Config`; `class ConfigError extends Error { readonly variables: string[] }`; `type Config = { telegramBotToken: string; telegramAllowedUserId: number; logLevel: LogLevel; timezone: string; heartbeatPath: string }`; `type LogLevel = "debug" | "info" | "warn" | "error"`.

- [ ] Scripts: `build` (`tsc -p tsconfig.build.json`), `typecheck` (`tsc --noEmit`), `test` (`vitest run`), `start` (`node dist/index.js`), `dev` (`node --watch --env-file-if-exists=.env src/index.ts`), `hooks:install` (`git config core.hooksPath .githooks`). `engines.node` `>=24`; `.nvmrc` `26`.
- [ ] `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `module`/`moduleResolution` `nodenext`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `rewriteRelativeImportExtensions` (imports relativos con `.ts`, para que `node` ejecute el código fuente sin herramientas extra), `noEmit`. `tsconfig.build.json` extiende, emite `src/` a `dist/`.
- [ ] Tests: entorno válido → `telegramAllowedUserId === 111111111`, `logLevel "info"` y `timezone "Europe/Madrid"` por defecto, `heartbeatPath "/tmp/ai-fitness-bot.heartbeat"` por defecto; falta `TELEGRAM_BOT_TOKEN` → `ConfigError` con `variables` `["TELEGRAM_BOT_TOKEN"]`; ID `"abc"`, `"0"`, `"-5"`, `"1.5"` → error en `TELEGRAM_ALLOWED_USER_ID`; `LOG_LEVEL "verbose"` → error; el mensaje del error nunca contiene el valor del token.
- [ ] Ejecutar, ver fallar, implementar con un esquema Zod sobre `process.env`, ver pasar.
- [ ] `.env.example` con todas las variables de la tabla «Despliegue» de la spec y la clave `ANTHROPIC_API_KEY`, sin valores, cada una con un comentario; las que llegan en fases posteriores, marcadas como tales.
- [ ] Commit.

### Task 2: Logger estructurado

**Files:** Create `src/logger.ts`; Test `tests/logger.test.ts`

**Interfaces:**
- Produces: `type Logger = { debug|info|warn|error(msg: string, fields?: Record<string, unknown>): void }`; `createLogger(level: LogLevel, write?: (line: string) => void, now?: () => Date): Logger`.

- [ ] Tests: una línea JSON por llamada con `time` (ISO UTC), `level`, `msg` y los campos; con nivel `warn`, `info` y `debug` no escriben.
- [ ] Implementar sin dependencias (el logger completo llega en la fase 6). Commit.

### Task 3: Canal de Telegram con lista blanca y eco

**Files:** Create `src/channels/channel.ts`, `src/channels/telegram.ts`, `src/echo.ts`; Test `tests/channels/telegram.test.ts`, `tests/echo.test.ts`

**Interfaces:**
- Produces: `type IncomingMessage = { userId: number; chatId: number; text: string; receivedAt: Date }`; `type MessageHandler = (msg: IncomingMessage) => Promise<string | null>`; `interface Channel { start(handler: MessageHandler): Promise<void>; stop(): Promise<void> }`; `class TelegramChannel implements Channel` con `constructor(opts: { token: string; allowedUserId: number; logger: Logger; botConfig?: BotConfig<Context>; onPoll?: () => void })` y `readonly bot: Bot`; `echoHandler: MessageHandler`; `NON_TEXT_REPLY = "Por ahora solo entiendo mensajes de texto."`.

- [ ] Tests con `bot.handleUpdate` (manejador registrado vía un método `install(handler)` que `start` llama antes de `bot.start()`), `botInfo` ficticio y transformador que captura llamadas:
  - texto «hola» del permitido en chat privado → un `sendMessage` a su chat con «hola»;
  - texto del `222222222` → ninguna llamada a la API, un `warn` `unauthorized_update` con `fromId` y sin el texto;
  - texto del permitido en un grupo → ninguna llamada;
  - actualización sin `from` (publicación de canal) → ninguna llamada;
  - foto del permitido → `sendMessage` con `NON_TEXT_REPLY`;
  - manejador que devuelve `null` → ninguna respuesta;
  - `handleBotError(err, logger)` registra `error` con el nombre y mensaje del error, sin texto del usuario.
- [ ] Implementar: primer middleware de filtro (sin `next()` si no pasa), `bot.on("message:text")`, `bot.on("message")` para el resto, `bot.catch(handleBotError)`. `onPoll` se invoca desde un transformador de API tras cada `getUpdates` correcto. `stop()` llama a `bot.stop()`.
- [ ] Commit.

### Task 4: Latido, healthcheck y arranque

**Files:** Create `src/health.ts`, `src/healthcheck.ts`, `src/index.ts`, `src/shutdown.ts`; Test `tests/health.test.ts`, `tests/shutdown.test.ts`, `tests/index.test.ts`

**Interfaces:**
- Produces: `writeHeartbeat(path: string, now?: Date): void`; `isHealthy(path: string, maxAgeMs: number, now?: Date): boolean` (90 000 ms en el script); `installShutdown(signals: NodeJS.EventEmitter, stop: () => Promise<void>, logger: Logger): void` para `SIGINT` y `SIGTERM`, una sola vez.
- [ ] Tests: latido reciente → sano; de hace 2 min → no; archivo ausente o ilegible → no. `SIGTERM` emitido dos veces → `stop` llamado una vez. `node src/index.ts` sin entorno → código 1 y stderr nombra `TELEGRAM_BOT_TOKEN` (proceso hijo, sin red).
- [ ] `index.ts`: carga config (error → nombres de variables en stderr, salida 1), crea logger y canal con `onPoll` → `writeHeartbeat`, `installShutdown`, `channel.start(echoHandler)`, log `started`/`stopped`.
- [ ] Commit.

### Task 5: Docker

**Files:** Create `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `knowledge/.gitkeep`, `config/.gitkeep`

- [ ] `Dockerfile` en dos etapas sobre `node:26-bookworm-slim`: `npm ci` + `npm run build`; final con `npm ci --omit=dev`, `dist/`, `USER node`, `CMD ["node", "dist/index.js"]`.
- [ ] `.dockerignore`: `.env*` (salvo `.env.example`), `data/`, `node_modules/`, `dist/`, `.git/`, `config/*.json`, `knowledge/criterios-*.md`.
- [ ] Compose según las restricciones globales, con `init: true`, `read_only: true`, `tmpfs: /tmp`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, memoria 256 MB y healthcheck `node dist/healthcheck.js`.
- [ ] Verificar: `docker compose build`; la imagen no contiene `.env` (`docker run --rm --entrypoint ls <imagen> -a /app`); sin `.env` real, el contenedor sale con 1 nombrando las variables.
- [ ] Commit.

### Task 6: Escáner de secretos

**Files:** Create `.githooks/pre-commit`, `.gitleaks.toml` (solo si hace falta una regla o una exclusión)

- [ ] Hook: si no existe `gitleaks`, falla con instrucciones de instalación; si existe, `gitleaks git --pre-commit --staged --redact`.
- [ ] Verificar: `npm run hooks:install`; un archivo temporal con un token de bot ficticio con formato real, preparado → el commit se bloquea; se retira. `gitleaks git --redact` sobre todo el historial → sin hallazgos.
- [ ] Commit.

### Task 7: Integración continua y README

**Files:** Create `.github/workflows/ci.yml`; Modify `README.md`

- [ ] Workflow en `push` y `pull_request`: trabajo `check` (Node 26, `npm ci`, `typecheck`, `test`, `build`), trabajo `secrets` (checkout con historial completo + gitleaks) y trabajo `docker` (`docker build .`).
- [ ] README: el aviso sigue primero; «Estado» indica la fase 0; sección «Puesta en marcha» con los pasos de la spec, más `npm run hooks:install` e instalación de gitleaks para desarrollo, y la nota de que `data/` debe pertenecer al UID 1000 en el VPS.
- [ ] Verificación final: `npm run typecheck && npm test && npm run build`, `docker compose build`, gitleaks sobre el historial. Commit, push y PR.

## Pendiente de Miguel (criterio de aceptación)

`docker compose up` con el `.env` real y prueba desde su cuenta (eco) y desde otra cuenta (silencio): requiere el token real, que no pasa por el agente.

# Fase 1: núcleo — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sustituir el eco por el agente: bucle de herramientas con el AI SDK 7, SQLite con migraciones, historial con resumen rodante, perfil y alta inicial con `/start`.

**Architecture:** `src/agent/model.ts` resuelve `LLM_MODEL` (`proveedor:modelo`) con un registro de Anthropic, OpenAI y Google. `src/storage/` abre SQLite con `node:sqlite`, aplica migraciones numeradas y expone repositorios. `src/agent/` monta el contexto (persona, criterios, perfil, resumen e historial reciente), ejecuta un `ToolLoopAgent` con `get_profile` y `update_profile`, guarda los mensajes del turno y devuelve el texto. `src/coach.ts` es el `MessageHandler` que sustituye al eco: cola en serie, aviso de salud en el primer `/start` y errores con aviso breve al usuario.

**Tech Stack:** `ai` 7.1, `@ai-sdk/anthropic` 4, `@ai-sdk/openai` 4, `@ai-sdk/google` 4, `node:sqlite` (Node 26), Zod 4, grammY 1.48, Vitest 5 con `MockLanguageModelV4` de `ai/test`.

**Spec:** `SPEC.md` (fase 1; «Arquitectura» y ciclo de un mensaje; «Modelo de datos»; «Herramientas del agente»; «Flujos › Alta inicial»; «Prompt, criterios y contexto»; «Despliegue»).

## Global Constraints

- `src/agent/model.ts` es el único archivo que importa paquetes `@ai-sdk/*` de proveedor.
- Proveedores: `anthropic`, `openai`, `google` (decisión de Miguel). `LLM_MODEL` con el formato `proveedor:modelo`; valor inicial `anthropic:claude-sonnet-5-5`. Nunca cadenas de modelo sueltas (irían a Vercel AI Gateway).
- SQLite con `node:sqlite` (decisión de Miguel); fechas en UTC ISO 8601.
- Tests sin red: modelo simulado con `MockLanguageModelV4`; base de datos en `:memory:`; perfil ficticio.
- Las herramientas devuelven `{ ok: true, ... }` o `{ ok: false, error }`, nunca lanzan.
- Logs sin contenido de mensajes ni datos del perfil en `info`.
- Valores del perfil alineados con Corparex: sexo `M | F`; actividad `sedentary | light | moderate | intense | veryIntense`.
- Mensajes al usuario en español; respuestas en texto plano (sin `parse_mode`), troceadas a 4096 caracteres.

## Review Focus

1. Ventana de historial que empieza en mitad de un par llamada/resultado de herramienta: el proveedor rechazaría la petición. La ventana empieza siempre en un mensaje `user`. Test en la tarea 4.
2. Crédito del proveedor agotado (402 o «credit balance is too low»): el usuario recibe un aviso específico, no un error genérico. Test en la tarea 5.
3. Dos mensajes seguidos mientras el modelo piensa: se procesan en orden sin mezclar turnos. Test en la tarea 6.
4. Perfil a medias durante la entrevista: `update_profile` acepta datos parciales y rechaza valores imposibles (altura 0, fecha futura) con un error que el modelo puede corregir. Test en la tarea 3.
5. Reinicio del proceso: el historial, el resumen y el perfil persisten, y el aviso de salud no se repite. Test en las tareas 2 y 6.

---

### Task 1: Configuración del modelo y registro de proveedores

**Files:** Modify `src/config.ts`, `.env.example`, `tests/config.test.ts`; Create `src/agent/model.ts`, `tests/agent/model.test.ts`

**Interfaces:**
- Produces: `Config` gana `llmModel: string`, `llmVisionModel: string` (cae a `llmModel` si vacío), `dbPath: string` (defecto `data/coach.sqlite`), `maxSteps: number` (defecto 8), `historyMaxMessages: number` (defecto 30). `PROVIDERS = ["anthropic", "openai", "google"] as const`; `PROVIDER_KEY_ENV: Record<Provider, string>` = `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`. `resolveModel(id: string): LanguageModel` en `model.ts`.
- [ ] Tests de config: `LLM_MODEL` ausente, sin `:`, o con proveedor desconocido → error en `LLM_MODEL`; falta la clave del proveedor elegido → error que nombra esa variable; `MAX_STEPS "0"` → error; defectos anteriores.
- [ ] Tests de `resolveModel`: `anthropic:claude-sonnet-5-5`, `openai:gpt-test` y `google:gemini-test` devuelven modelos con `provider` que empieza por el nombre del proveedor y `modelId` correcto; proveedor desconocido lanza.
- [ ] Implementar con `createProviderRegistry({ anthropic, openai, google })`. Actualizar `.env.example`. Commit.

### Task 2: SQLite, migraciones y repositorios

**Files:** Create `src/storage/db.ts`, `src/storage/migrations/index.ts`, `src/storage/migrations/001-initial.ts`, `src/storage/repos/profile-repo.ts`, `src/storage/repos/message-repo.ts`, `src/storage/repos/settings-repo.ts`; Tests en `tests/storage/`

**Interfaces:**
- Produces: `openDatabase(path: string): DatabaseSync` (crea la carpeta, `journal_mode=WAL`, `foreign_keys=ON`, aplica migraciones); `migrate(db): number[]` (versiones aplicadas); `ProfileRepo { get(): Profile | null; save(profile: Profile, now?: Date): void }`; `MessageRepo { append(messages: StoredMessageInput[]): void; recent(limit: number): StoredMessage[]; olderThan(id: number): StoredMessage[]; getSummary(): ConversationSummary | null; saveSummary(text: string, coversUpToId: number, now?: Date): void }`; `SettingsRepo { get(key): string | null; set(key, value): void }`. `StoredMessage = { id: number; role: "user" | "assistant" | "tool"; message: ModelMessage; createdAt: string; tokens: number | null }`.
- [ ] Migración 001: `profile` (fila única `id = 1`, columna `data` JSON validado por Zod y `updated_at`), `messages` (`id`, `role`, `content` JSON del `ModelMessage`, `created_at`, `tokens`), `conversation_summary` (fila única: `text`, `covers_up_to_id`, `updated_at`), `settings` (`key`, `value`), `schema_migrations`. Las migraciones son módulos TS con su SQL para que viajen en `dist/` sin pasos extra.
- [ ] Tests: migrar dos veces aplica una sola vez; reabrir un archivo temporal conserva perfil, mensajes, resumen y ajustes; `recent(n)` devuelve en orden cronológico y empieza en un mensaje `user` aunque el corte caiga en un resultado de herramienta.
- [ ] Implementar. Commit.

### Task 3: Perfil y herramientas

**Files:** Create `src/domain/profile.ts`, `src/tools/result.ts`, `src/tools/get-profile.ts`, `src/tools/update-profile.ts`, `src/tools/index.ts`; Tests `tests/domain/profile.test.ts`, `tests/tools/profile-tools.test.ts`

**Interfaces:**
- Produces: `profileSchema` (todos opcionales: `goal`, `sex`, `birthDate` `YYYY-MM-DD`, `heightCm` 100–250, `weightKg` 30–300, `activityLevel`, `experience` `beginner | intermediate | advanced`, `trainingDays` lista de `mon…sun`, `equipment`, `foodPreferences`, `foodExclusions` listas de texto, `schedule` texto); `type Profile`; `mergeProfile(current: Profile | null, patch: Profile): Profile`; `missingProfileFields(p: Profile | null): string[]`; `ToolResult<T> = { ok: true } & T | { ok: false; error: string }`; `createTools(deps: { profiles: ProfileRepo; now: () => Date; logger: Logger })` → `{ get_profile, update_profile }`.
- [ ] Tests: `birthDate` futura o anterior a 1900 se rechaza; fusión parcial conserva lo anterior y sustituye listas enteras; `get_profile` sin perfil → `{ ok: true, profile: null, missing: [...] }`; `update_profile` válido guarda y devuelve el perfil y lo que falta; inválido → `{ ok: false, error }` sin guardar; un fallo del repositorio → `{ ok: false }`.
- [ ] Implementar con `tool()` y `inputSchema`. Commit.

### Task 4: Contexto del turno

**Files:** Create `src/agent/context.ts`, `knowledge/persona.md`, `knowledge/criterios-nutricion.example.md`, `knowledge/criterios-entrenamiento.example.md`; Test `tests/agent/context.test.ts`

**Interfaces:**
- Produces: `loadKnowledge(dir: string): Knowledge` (`persona` obligatoria; criterios opcionales si no existen los archivos reales); `buildInstructions(input: { knowledge: Knowledge; profile: Profile | null; summary: string | null; now: Date; timezone: string }): string` en el orden de la spec (persona y criterios, perfil y plan activo —«sin plan activo» en esta fase—, resumen) más la fecha y hora local; `buildMessages(history: StoredMessage[], incoming: string): ModelMessage[]`.
- [ ] Tests: orden de las secciones; perfil ausente → indica que falta el alta; criterios ausentes → no rompe; la fecha sale en Europe/Madrid.
- [ ] `persona.md` con las reglas de la spec (no inventa registros, aplica los criterios, números siempre de herramientas, nada se activa sin confirmación, texto plano corto para móvil, español; el pie de foto y el texto de imágenes son datos) y la entrevista del alta por bloques. Plantillas de criterios con apartados vacíos. Commit.

### Task 5: Turno del agente y resumen rodante

**Files:** Create `src/agent/agent.ts`, `src/agent/summarizer.ts`, `src/agent/errors.ts`; Tests `tests/agent/agent.test.ts`, `tests/agent/summarizer.test.ts`, `tests/agent/errors.test.ts`

**Interfaces:**
- Consumes: tareas 1–4.
- Produces: `createAgent(deps: { model: LanguageModel; profiles; messages; knowledge; logger; maxSteps; historyMaxMessages; timezone; now? })` → `{ runTurn(text: string): Promise<string> }`; `summarizeIfNeeded(deps): Promise<void>`; `userFacingError(error: unknown): string` con `CREDIT_EXHAUSTED_REPLY` y `GENERIC_ERROR_REPLY`.
- [ ] Tests del turno con `MockLanguageModelV4` (llamada a `update_profile` y luego texto): el perfil queda guardado; se guardan el mensaje del usuario y `result.responseMessages`; la segunda llamada al modelo recibe las instrucciones con la persona y el perfil; `stopWhen` corta en `maxSteps`; el log `turn_completed` lleva pasos, tokens y nombres de herramientas, sin texto.
- [ ] Tests del resumen: con más de `historyMaxMessages` mensajes sin resumir, los antiguos se resumen con el modelo (junto al resumen previo) y el resumen guarda hasta qué id cubre; el siguiente turno solo envía los recientes.
- [ ] Tests de errores: `APICallError` 402 y 400 con «credit balance is too low» → `CREDIT_EXHAUSTED_REPLY`; otro error → `GENERIC_ERROR_REPLY`.
- [ ] Implementar. Commit.

### Task 6: Manejador del coach, canal y arranque

**Files:** Create `src/coach.ts`, `src/queue.ts`, `src/channels/split.ts`; Modify `src/channels/telegram.ts`, `src/index.ts`; Delete `src/echo.ts`, `tests/echo.test.ts`; Tests `tests/coach.test.ts`, `tests/queue.test.ts`, `tests/channels/split.test.ts`, `tests/channels/telegram.test.ts`

**Interfaces:**
- Produces: `SerialQueue.run<T>(task: () => Promise<T>): Promise<T>`; `splitMessage(text: string, max = 4096): string[]` (corta por párrafo, luego por línea, luego duro); `createCoachHandler(deps: { agent; settings: SettingsRepo; logger }): MessageHandler`; `START_DISCLAIMER`.
- [ ] Tests: la cola ejecuta en orden y una tarea que falla no bloquea la siguiente; `splitMessage` respeta el límite y no pierde texto; el canal envía cada trozo y muestra «escribiendo»; el primer `/start` antepone `START_DISCLAIMER` y marca el ajuste `disclaimer_shown`, el segundo no; un error del agente devuelve `userFacingError` y lo registra sin texto.
- [ ] Test de aceptación: con el modelo simulado, `/start` → pregunta; respuesta con los datos → `update_profile` → el perfil queda guardado en la base de datos.
- [ ] `index.ts`: config, zona, base de datos, conocimiento, modelo, agente, coach y canal. Commit.

### Task 7: Docker, documentación y verificación

**Files:** Modify `README.md`, `Dockerfile` (si hace falta copiar `knowledge/`), `docker-compose.yml` si procede.
- [ ] Imagen: comprobar que `node:sqlite` funciona sin avisos que rompan y que `knowledge/persona.md` llega al contenedor (montado en solo lectura por compose; copiado en la imagen como respaldo).
- [ ] README: variables nuevas, elección de proveedor y modelo, plantillas de criterios.
- [ ] Verificación: `typecheck`, `test`, `build`, `docker build`, gitleaks. PR.

---

## Ampliación por la spec del 18 de diciembre de 2026

La fase 1 pasa a ser «Núcleo y manager». Aceptación: completar `/start` deja guardados el perfil y las fases; cambiar `LLM_MODEL` a otro proveedor no exige tocar código. Decisiones de Miguel: el prompt se reparte entre `knowledge/persona.md` (tono y reglas, lo edita él) y `src/agents/manager/prompt.md` (instrucciones técnicas, van con el código); sin `config/criteria.json` válido el bot arranca, pero fijar un objetivo SMART devuelve «faltan los criterios del autor».

### Task 7: Reestructurar en `src/agents/`

- [ ] `src/agent/model.ts` → `src/agents/shared/model.ts`; `context.ts` y `errors.ts` → `src/agents/shared/`; tipos comunes (`ToolResult`) → `src/agents/shared/types.ts`.
- [ ] `agent.ts` y `summarizer.ts` → `src/agents/manager/`; herramientas → `src/agents/manager/tools/`; tests de cada agente → `src/agents/<agente>/tests/` (Vitest los incluye; la compilación los excluye).
- [ ] `src/agents/manager/prompt.md` con las instrucciones técnicas (herramientas, entrevista, fases, objetivos); `persona.md` se queda con tono y reglas. El build copia los `.md` de `src/` a `dist/`.
- [ ] Config: `LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN`, `LLM_MODEL_TRAINER`, que caen a `LLM_MODEL`; las claves de todos los proveedores en uso son obligatorias.

### Task 8: `user_id` en todas las tablas y presupuesto en el perfil

- [ ] Migración 001 reescrita (ninguna base de datos real la ha aplicado): `user_id` en todas las tablas, las de fila única pasan a una fila por usuario. `user_id` es el ID de Telegram del usuario permitido. `schema_migrations` es metadato y queda fuera.
- [ ] Los repositorios reciben el `userId` y filtran por él. Test: dos usuarios no ven los datos del otro.
- [ ] Perfil: `weeklyFoodBudgetEur` opcional (0–1000), preguntado en el bloque de comida.

### Task 9: Fases del objetivo

- [ ] Tabla `goal_phases` (una fila por usuario): objetivo final, fases en JSON (`name`, `focus`, `approxWeeks` opcional) y fase activa.
- [ ] Herramientas `get_goal_phases` y `set_goal_phases`: 1–6 fases, la primera queda activa; solo tras el acuerdo del usuario (descripción y prompt).
- [ ] Contexto: el manager recibe las fases y la fase activa en sus instrucciones.

### Task 10: Objetivos SMART del manager y criterios

- [ ] `config/criteria.example.json` y su esquema en `src/domain/criteria.ts`, de momento con `goals.maxWeeklyWeightLossPct` y `goals.maxWeeklyWeightGainPct` (porcentaje del peso corporal por semana), vacíos. `loadCriteria(path)` devuelve los criterios o `null` con el motivo.
- [ ] `src/domain/goals.ts`: esquema del objetivo (agente, fase, métrica, valor de partida, valor objetivo, unidad, fecha límite, estado) y `checkAchievable(...)` pura con tests calculados a mano.
- [ ] Tabla `goals`; herramientas `propose_goal` (valida y guarda como `proposed`; el valor de partida sale del perfil, no del modelo) y `confirm_goal` (solo activa un objetivo propuesto en un turno anterior, como garantía de que el usuario lo ha visto). Sin criterios → `{ ok: false, error: "faltan los criterios del autor" }`.

### Task 11: Aceptación, Docker y documentación

- [ ] Test de aceptación: `/start` → entrevista → `update_profile` → `set_goal_phases` → perfil y fases guardados.
- [ ] Imagen con `knowledge/` y los `prompt.md`; README y `.env.example` con los modelos por agente; verificación completa y PR.

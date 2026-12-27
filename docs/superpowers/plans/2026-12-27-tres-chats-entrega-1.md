# Tres chats, entrega 1: plan de implementación

> Para agentes: ejecutar tarea a tarea con superpowers:executing-plans. Un commit por tarea.

**Goal:** El entrenador y la nutricionista atienden su propio bot de Telegram, con memoria compartida y las mismas protecciones que el manager.

**Architecture:** Un proceso, tres `TelegramChannel` y una cola común. El historial se separa por chat. El turno (historial, bucle del modelo, deshacer, guardar) se extrae del manager a `src/agents/shared/turn.ts` y lo usan los tres. Un registro de propuestas entregadas decide qué confirma un «sí».

**Tech Stack:** TypeScript, AI SDK 7, grammY, `node:sqlite`, Zod, Vitest. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-27-tres-chats-design.md`

## Global Constraints

- Sin `TELEGRAM_BOT_TOKEN_TRAINER` ni `TELEGRAM_BOT_TOKEN_DIETITIAN`, el comportamiento es el actual.
- Código e identificadores en inglés; textos al usuario y documentación en español. Ni los personajes ni su obra se nombran.
- Tests con el modelo simulado y un perfil ficticio; ninguna llamada real.
- Toda tabla lleva `user_id`. Las migraciones aplicadas no se editan.

## Review Focus

- Un «sí» en el mismo segundo que la entrega: vale (Telegram da la hora en segundos). Tarea 2.
- Un envío fallido: la propuesta no cuenta como vista; se vuelve a enseñar y el siguiente «sí» vale. Tarea 2.
- Una propuesta anterior a la migración: se puede confirmar en el principal. Tarea 1.
- El token de un especialista no vale: los otros bots siguen. Tarea 6.
- Una lesión contada en el mismo mensaje en que se pide la rutina: la rutina se revisa. Tarea 4.

### Tarea 1: historial por chat

**Files:** `src/storage/migrations/024-chats.ts`, `src/storage/repos/message-repo.ts`, `src/storage/repos/proposals-repo.ts`; tests en `tests/storage/chats.test.ts`.

**Interfaces:** `type Chat = "manager" | "dietitian" | "trainer"`; `new MessageRepo(db, userId, chat = "manager")`; `recentTexts(limit): { role: "user" | "assistant"; text: string; createdAt: string }[]`; tabla `shown_proposals (user_id, kind, ref_id, changed_at, chat, shown_at)`; `ProposalsRepo.changedSince(since)`, `.markShown(proposals, chat, now)`, `.shown(kind, id)`.

- [ ] Tests: dos chats no ven los mensajes ni el resumen del otro; una base en la versión 23 conserva conversación y resumen como `manager`, y su borrador pendiente consta como enseñado ahí; `/exportar` incluye el chat.
- [ ] Implementar, `npm test` en verde y commit.

### Tarea 2: un «sí» solo confirma lo entregado

**Files:** `src/agents/shared/proposals.ts`, `src/channels/{channel,telegram,console}.ts`, `src/coach.ts`, herramientas `plans.ts`, `meals.ts` e `injuries.ts` del manager; tests en `src/agents/shared/tests/proposals.test.ts` y `tests/channels/`.

**Interfaces:** `OutgoingMessage.onDelivered?: () => void`, llamado tras enviar el texto; `createProposalTracker({ repo, now })` con `begin(chat, receivedAt)`, `check({ kind, id, changedAt }, named?): string | null`, `failed()` y `seal(): (() => void) | undefined`.

- [ ] Tests: «sí» enviado antes de la entrega, rechazado; en el mismo segundo, aceptado; en otro chat, rechazado salvo `named: true`; tras un rechazo la propuesta se vuelve a enseñar y el siguiente «sí» vale; una corrección anula la entrega anterior.
- [ ] Implementar, conectar en `app.ts` y commit.

### Tarea 3: turno común y contexto compartido

**Files:** `src/agents/shared/{turn,summarizer,other-chats,active-plans}.ts`; `src/agents/manager/agent.ts` pasa a usarlos.

**Interfaces:** `runTurn(deps, { text, stored?, instructions, tools, maxSteps, undo }): Promise<TurnResult>`; `otherChatsSection(others, now, timezone): Section | null` (como mucho 6 mensajes de 300 caracteres y un resumen de 1.200 por chat); `activeDietSection(plans)`, `activeRoutineSection(plans)`.

- [ ] Tests: la sección respeta los topes, omite las llamadas a herramientas y es `null` sin mensajes; el manager ve lo hablado con el entrenador; los tests actuales del manager pasan sin cambios.
- [ ] Implementar y commit.

### Tarea 4: modo chat de los especialistas

**Files:** `src/agents/shared/chat.ts` (herramientas y protecciones comunes), `src/agents/{trainer,dietitian}/chat.ts` y `chat.md`, `knowledge/voz-{entrenador,nutricionista}.md`, `knowledge/persona.md`, prompts.

**Interfaces:** `createTrainerChat(deps): ChatAgent` y `createDietitianChat(deps): ChatAgent`; `ChatAgent.runTurn(text, { stored? }): Promise<{ text: string; activatedPlanIds: number[] }>`.

- [ ] Tests: herramientas exactas de cada chat según la tabla de la spec; activar solo el tipo propio; plan genérico solo con el aceptado; aviso de acudir a un profesional; revisión de la rutina con reparos (el usuario recibe el texto corregido) y fallida (sin borrador); deshacer al fallar; dieta fuera de rango retirada; el modo encargo no carga la voz.
- [ ] Implementar y commit.

### Tarea 5: el chat por fuera del modelo

**Files:** `src/specialist-coach.ts`; tests en `tests/specialist-coach.test.ts`.

**Interfaces:** `createSpecialistHandler(deps): MessageHandler`.

- [ ] Tests: aviso de salud en el primer mensaje de cada chat; `/entreno`, `/hoy` y `/pdf` del propio plan sin modelo; los demás comandos remiten al principal; notas de voz; foto de comida, etiqueta y otra en cada chat; PDF al activar; sin etiqueta de agente.
- [ ] Implementar y commit.

### Tarea 6: tres bots en un proceso

**Files:** `src/config.ts`, `src/app.ts`, `src/run.ts`, `src/index.ts`, `src/chat.ts`, `.env.example`.

**Interfaces:** `Config.specialistBotTokens: { trainer: string | null; dietitian: string | null }`; `createCoach().specialists: Record<"trainer" | "dietitian", MessageHandler>`; `runCoach({ coach, channel, chatId, specialists?, logger? })`.

- [ ] Tests: tokens repetidos son un error que no enseña su valor; un especialista que no arranca no para a los demás; se cierran todos antes que la base de datos; de extremo a extremo, entrenar y activar una rutina en el chat del entrenador sin llamar al manager.
- [ ] Implementar y commit.

### Tarea 7: documentación

- [ ] `SPEC.md`, `AGENTS.md` y `README.md`: tres chats, reglas de orquestación, tablas, variables, pasos de BotFather y fases 10 y 11. Commit.

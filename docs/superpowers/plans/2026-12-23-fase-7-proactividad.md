# Fase 7: proactividad — plan

> Ejecución nativa con TDD (superpowers:executing-plans). Spec: `docs/superpowers/specs/2026-12-23-fase-7-proactividad-design.md`.

**Restricciones globales:** sin dependencias nuevas; ningún test llama a un modelo ni a una API; perfil ficticio; todas las tablas con `user_id`; fechas en UTC, mostradas en Europe/Madrid; ningún plan se activa sin confirmación.

## Review Focus

- Cambio de hora: un aviso a las 9:00 sigue a las 9:00 en verano y en invierno, y no se repite la noche de octubre.
- Reinicio en el minuto del aviso: ni se pierde ni se duplica.
- Aviso que vence durante un turno largo del modelo.
- El usuario habla de otra cosa con un check-in abierto.
- Fallo de Telegram al enviar.

## Tareas

- [x] **1. Horario.** `src/domain/schedule.ts`: `Schedule {time, days}`, `toCron`, `fromCron`, `lastDue(schedule, now, tz)`, `QuietHours {from,to}`, `isQuiet(time, quiet)`, `localTime(now, tz)`. Tests: `tests/domain/schedule.test.ts` (cambios de hora incluidos).
- [x] **2. Almacenamiento.** Migración 016 (`reminders`, `checkins`), `RemindersRepo`, `CheckinsRepo`, `ProgressSource` y `ProfileProgressSource`. Tests: `tests/storage/`.
- [x] **3. Semana y objetivo.** `src/domain/checkin.ts`: `weekRange`, `plannedSessions`, `mealAverages`, `evaluateWeightGoal`. Tests con casos calculados a mano.
- [x] **4. Programador.** `src/scheduler/jobs.ts` (textos y condiciones) y `scheduler.ts` (vencidos, silencio, pausa, recuperación). `Channel.send` en Telegram y consola.
- [x] **5. Manager.** Herramientas de recordatorios y de check-in, sección «Check-in semanal», datos adjuntos a los especialistas, `prompt.md`.
- [x] **6. Comandos y arranque.** `/checkin`, `/recordatorios`, `/pausa`; `app.ts`, `index.ts`, `chat.ts`; cola compartida y parada ordenada.
- [x] **7. Aceptación y documentación.** `tests/acceptance/proactivity.test.ts`, `SPEC.md`, `README.md`.

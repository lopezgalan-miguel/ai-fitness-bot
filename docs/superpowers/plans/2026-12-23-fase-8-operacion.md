# Fase 8: plan

**Spec:** `docs/superpowers/specs/2026-12-23-fase-8-operacion-design.md`. Sin dependencias nuevas. Test que falla primero en cada tarea.

- [ ] **1. Gasto.** Migración 017 (`model_usage`), `UsageRepo`, `src/agents/shared/spend.ts` (`createSpend`, `SpendLimitError`), configuración, aviso al usuario.
- [ ] **2. Copias.** `src/backup/backup.ts` (`createBackup`), `src/backup/nightly.ts` (hora, reintento, aviso, resumen de uso), montaje de `copias/`.
- [ ] **3. Restaurar.** `deploy/restore.sh`.
- [ ] **4. Comandos.** `/exportar` (`src/export.ts`) y `/gasto`.
- [ ] **5. Aceptación y documentación.** Restaurar en una instalación limpia; el tope corta las llamadas de todo el equipo.

## Review Focus

- El tope llega a mitad de un turno, con un especialista trabajando o con llamadas en paralelo.
- La copia coincide con un turno que escribe, o con la parada del bot.
- La carpeta de copias no existe o no se puede escribir.
- Restaurar sobre una instalación con datos, o desde una copia incompleta.
- El cambio de día y de hora en Madrid.

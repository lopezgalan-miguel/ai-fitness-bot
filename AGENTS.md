# ai-fitness-bot

Agente de IA preparador físico personal por Telegram, para un único usuario. La especificación completa está en `SPEC.md` y manda sobre cualquier otra fuente: léela antes de escribir código.

## Reglas de trabajo

- Implementa por fases, en el orden de la sección «Fases de implementación» de `SPEC.md`. No empieces una fase hasta que la anterior cumpla su criterio de aceptación.
- Una fase por rama y por pull request, con sus tests.
- Ante una ambigüedad de la spec, pregunta antes de decidir. Las «Decisiones cerradas» no se reabren sin consultarlo.
- Consulta la documentación vigente del AI SDK y de grammY antes de usar su API; no te fíes de la API recordada.
- No añadas dependencias fuera de las que nombra la spec sin justificarlo en el pull request.

## Principios que no se rompen

- Los números los calcula el código: requerimientos, totales y validaciones salen de funciones puras en `src/domain/` con tests. El modelo nunca hace aritmética nutricional.
- Los criterios profesionales son del autor. No rellenes `config/criteria.json`, `config/foods.seed.json` ni los archivos de criterios con valores propios: entrega solo las plantillas `.example` vacías.
- Ningún plan se activa sin confirmación explícita del usuario.
- El bot solo atiende al `TELEGRAM_ALLOWED_USER_ID`.
- `src/agent/model.ts` es el único archivo que conoce los proveedores del modelo de lenguaje.

## Repositorio público

- Este repositorio es público. Nunca entran en git: `.env`, `data/`, los criterios reales, la lista real de alimentos, logs ni capturas con datos reales.
- Los tests y los ejemplos usan un perfil ficticio, nunca datos del autor.
- No escribas claves, tokens ni identificadores reales en el código, los tests o la documentación.
- El `README.md` conserva el aviso de salud al principio.

## Convenciones

- TypeScript en modo estricto sobre Node LTS.
- Tests con Vitest y el modelo de lenguaje simulado; ninguna llamada real a un modelo ni a APIs externas en los tests.
- Validación con Zod para el entorno, las entradas de herramientas y los planes.
- Código y nombres de identificadores en inglés; documentación y mensajes al usuario en español.
- Fechas guardadas en UTC (ISO 8601) y mostradas en Europe/Madrid.

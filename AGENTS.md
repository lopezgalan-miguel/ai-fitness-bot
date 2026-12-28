# ai-fitness-bot

Equipo de agentes de preparación física por Telegram, para un único usuario: un manager que coordina a una dietista, a un entrenador personal y a un fisioterapeuta. La especificación completa está en `SPEC.md` y manda sobre cualquier otra fuente: léela antes de escribir código.

## Reglas de trabajo

- Implementa por fases, en el orden de la sección «Fases de implementación» de `SPEC.md`. No empieces una fase hasta que la anterior cumpla su criterio de aceptación.
- Una fase por rama y por pull request, con sus tests.
- Ante una ambigüedad de la spec, pregunta antes de decidir. Las «Decisiones cerradas» no se reabren sin consultarlo.
- Consulta la documentación vigente del AI SDK y de grammY antes de usar su API; no te fíes de la API recordada.
- No añadas dependencias fuera de las que nombra la spec sin justificarlo en el pull request.
- El bot real corre en el VPS y cada merge en `main` con la CI en verde se despliega solo. Las pruebas locales se hacen con `npm run chat`; no lances `npm run dev` ni `npm start` con el token del bot real: Telegram solo admite un proceso por token.

## Principios que no se rompen

- Los números los calcula el código: requerimientos, totales y validaciones salen de funciones puras en `src/domain/` con tests. El modelo nunca hace aritmética nutricional.
- Los criterios profesionales son de cada especialista, no del usuario, que es el paciente. Viven en `knowledge/criterios-*.md`, en git, se redactan a partir de guías reconocidas y citan sus fuentes; el especialista los adapta a cada persona dentro de los límites de `config/criteria.json`. No inventes valores ni fuentes: lo que sea criterio práctico se dice. En `config/` solo van a git las plantillas `.example`.
- Ningún plan se activa sin confirmación explícita del usuario.
- El bot solo atiende al `TELEGRAM_ALLOWED_USER_ID`.
- `src/agents/shared/model.ts` es el único archivo que conoce los proveedores del modelo de lenguaje.
- Cada agente vive en su carpeta dentro de `src/agents/`, con su definición, su prompt, sus herramientas y sus tests.
- Cada chat lo lleva su agente: el principal, el manager; los otros dos, el entrenador y la dietista. En el principal, los especialistas se invocan como herramientas del manager; en su propio chat, un especialista solo puede llamar al fisioterapeuta y consultar una vez por mensaje al otro especialista, que entonces solo lee (`src/agents/shared/consult.ts`). Siempre con entrada y salida estructuradas y un solo nivel de delegación: el llamado no llama a nadie y los agentes no conversan entre sí. Única excepción, acotada: la revisión de la rutina por el fisioterapeuta, que coordina el código (`src/agents/shared/routine-review.ts`).
- Una protección del turno (deshacer, aviso sanitario, confirmaciones, retirada de dietas) vale en los tres chats: si cambias una, cámbiala en todos.
- Un «sí» solo confirma lo que ya se había entregado al usuario en ese chat (`src/agents/shared/proposals.ts`).
- Las voces de `knowledge/` describen un carácter: no nombran a ningún personaje ni obra.
- Los objetivos SMART se validan por esquema y contra `config/criteria.json`; ninguno se fija sin confirmación del usuario.
- Qué alimento es alternativa de otro lo deciden los grupos de intercambio del autor, no el modelo.
- Todas las tablas llevan `user_id`, aunque la v1 tenga un solo usuario.

## Repositorio público

- Este repositorio es público. Nunca entran en git: `.env`, `data/`, los valores reales de `config/`, la lista real de alimentos, logs ni capturas con datos reales.
- Los tests y los ejemplos usan un perfil ficticio, nunca datos del autor.
- No escribas claves, tokens ni identificadores reales en el código, los tests o la documentación.
- El `README.md` conserva el aviso de salud al principio.

## Convenciones

- TypeScript en modo estricto sobre Node LTS.
- Tests con Vitest y el modelo de lenguaje simulado; ninguna llamada real a un modelo ni a APIs externas en los tests.
- Validación con Zod para el entorno, las entradas de herramientas y los planes.
- Código y nombres de identificadores en inglés; documentación y mensajes al usuario en español.
- Fechas guardadas en UTC (ISO 8601) y mostradas en Europe/Madrid.

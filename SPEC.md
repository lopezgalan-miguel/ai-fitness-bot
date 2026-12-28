# Spec: agente preparador físico en Telegram

Versión del 18 de diciembre de 2026, revisada el 22 de diciembre de 2026 (búsqueda web de la fase 6, entrevista antes de los planes, otros datos del perfil, memoria, fisioterapeuta, decisiones de la fase 3 y PDF de la fase 4) y el 27 de diciembre de 2026 (un chat para cada especialista)

## Objetivo y alcance

El bot es un equipo de preparación física para un único usuario, Miguel: un manager que coordina a una dietista, a un entrenador personal y a un fisioterapeuta. Miguel habla con él por Telegram y el proceso corre en su VPS. Este documento es la especificación para implementarlo con Claude Code, fase a fase.

Qué hace la primera versión:

- Fija un objetivo por fases y coordina dieta y entrenamiento para cumplirlo.
- Crea y ajusta una dieta según los objetivos y el presupuesto del usuario, con su lista de la compra.
- Crea y ajusta una rutina de entrenamiento, registra los entrenos y sigue la progresión.
- Registra lesiones y molestias, recomienda siempre acudir a un profesional sanitario y adapta la rutina a ellas.
- Entrega la dieta y la rutina en PDF.
- Estima calorías y macros de una comida a partir de una foto y la guarda tras confirmación.
- Escribe por iniciativa propia: check-in semanal y recordatorios configurables.
- Envía por correo los planes, los informes y la evolución, solo cuando el usuario lo pide (añadido el 27 de diciembre de 2026).
- Entiende notas de voz, que pasa a texto (añadido el 27 de diciembre de 2026).
- Atiende en tres chats, cada uno con su bot: el principal, el del entrenador y el de la nutricionista (añadido el 27 de diciembre de 2026).

Qué queda fuera de la primera versión:

- WhatsApp e interfaz web.
- Varios usuarios y uso por otros preparadores. La v1 solo deja `user_id` en todas las tablas y la cabecera del PDF configurable, para no cerrar esa puerta.

Principio de diseño: los números los calcula el código y los criterios profesionales son de cada especialista, que los adapta a Miguel, que es el paciente. El LLM conversa, redacta y decide qué herramienta usar.

## Decisiones cerradas

Estas decisiones no se reabren durante la implementación; cualquier cambio pasa antes por Miguel.

| Aspecto | Decisión | Motivo |
| --- | --- | --- |
| Canal | Telegram, bots propios creados con BotFather (el principal y, opcionales, los del entrenador y la nutricionista), long polling con [grammY](https://github.com/grammyjs/grammy) | Conexión saliente: sin dominio, HTTPS ni puertos abiertos |
| Lenguaje | TypeScript en modo estricto sobre Node LTS | Stack habitual de Miguel |
| LLM | [AI SDK](https://vercel.com/blog/ai-sdk-7), con proveedor y modelo en variables de entorno; proveedor inicial: Claude por API | Agnóstico al LLM; cambiar de modelo no toca código |
| Persistencia | SQLite en un volumen de Docker | Un solo usuario; la copia de seguridad es un archivo |
| Tareas programadas | Cron dentro del proceso, zona Europe/Madrid, definiciones guardadas en SQLite | Sobreviven a reinicios sin servicios extra |
| Validación | Zod para entorno, entradas de herramientas y planes | Un único esquema para tipos y validación |
| Tests | Vitest con el LLM simulado | Sin llamadas reales ni coste en los tests |
| Despliegue | Docker Compose, un único servicio | Aislado del resto de webs y agentes del VPS |

Nota de versiones: a 16 de diciembre de 2026 el AI SDK va por la versión 7 (junio de 2026) y su API cambia entre versiones mayores. El bucle de herramientas se construye hoy con `ToolLoopAgent`. Antes de escribir código hay que consultar la documentación vigente del AI SDK y de grammY, no la API recordada.

## Equipo de agentes

El bot son cuatro agentes: un manager y tres especialistas a los que delega. El entrenador y la dietista pueden, además, atender su propio chat (ver «Un chat para cada especialista»). Aparte, un agente pequeño de apoyo, el traductor, al que solo llama el código.

| Agente | Responsabilidad | Herramientas propias | Instrucciones |
| --- | --- | --- | --- |
| Manager | Conversa, enruta cada mensaje, mantiene el objetivo por fases y coordina el check-in | `get_profile`, `update_profile`, `set_goal_phases`, objetivos SMART, `ask_dietitian`, `ask_trainer`, `ask_physio`, `activate_plan`, `confirm_injury_restrictions`, recordatorios, check-ins, `get_progress` | `knowledge/persona.md`, `knowledge/manager.md` |
| Dietista | Requerimientos, dieta, comidas, presupuesto y lista de la compra | `calculate_requirements`, planes de dieta, `list_foods`, `classify_foods`, `lookup_food`, `add_food`, `save_price`, comidas, `estimate_plan_cost`, `build_shopping_list`, `search_web` | `knowledge/dietista.md` y `criterios-nutricion.md` |
| Entrenador | Rutina, registro de entrenos y progresión | Planes de rutina (`save_plan`, `get_active_plan`), catálogo (`list_exercises`, `find_exercise`, `add_exercise`), `estimate_loads`, `log_workout`, `log_activity`, `correct_workout`, `correct_activity`, `delete_log`, `get_workout_history`, `get_exercise_progress`, `search_web` | `knowledge/entrenador.md` y `criterios-entrenamiento.md` |
| Fisioterapeuta | Lesiones y molestias: las registra, recomienda acudir a un profesional sanitario y fija las restricciones que respeta la rutina | `record_injury`, `update_injury`, `list_injuries` y, en casos excepcionales, `search_web`; el perfil y la rutina activa le llegan en el contexto | `knowledge/fisioterapeuta.md` y `criterios-fisioterapia.md` |
| Traductor | Traduce al español los nombres en inglés de los alimentos de USDA. No es un especialista del manager: lo llama el código de `lookup_food`, por lotes y con salida estructurada; solo traduce y nunca toca cifras | Ninguna | `src/agents/translator/prompt.md` |

Reglas de orquestación:

- Cada chat lo lleva su agente: el principal, el manager; los otros dos, su especialista. En el principal, los especialistas se invocan como herramientas (`ask_dietitian`, `ask_trainer`, `ask_physio`), con entrada y salida estructuradas, y no conversan entre sí.
- Hay un solo nivel de delegación: un agente al que llaman nunca llama a otro. Un especialista solo llama a alguien cuando atiende su propio chat: al fisioterapeuta y, una vez por mensaje, al otro especialista para consultarle (ver «Un chat para cada especialista»).
- Única excepción, acotada: la revisión de la rutina entre el entrenador y el fisioterapeuta (ver «Revisión de la rutina por el fisioterapeuta»). La coordina el código, dentro de `ask_trainer` o del turno del chat del entrenador, no los agentes: ninguno llama al otro ni conversa con él; el código pasa la rutina al fisioterapeuta y sus reparos al entrenador, con entrada y salida estructuradas.
- El estado compartido vive en SQLite. Un especialista recibe la petición y lee lo que necesita con sus herramientas; no recibe la conversación entera.
- Fisioterapeuta y entrenador trabajan juntos a través del estado compartido: las lesiones activas y sus restricciones entran en el contexto del entrenador, y la validación de la rutina rechaza los ejercicios que las incumplen. Si se registra una lesión con una rutina activa, la rutina no se retira: el código calcula qué ejercicios chocan, el manager lo ve en su contexto y ofrece adaptarla.
- Cuando una decisión cruza dos áreas, el manager consulta a los especialistas implicados y resuelve. Ejemplos: repartir hidratos según los días de entreno o reducir volumen con un déficit alto.
- Cada agente tiene su modelo: `LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN`, `LLM_MODEL_TRAINER`, `LLM_MODEL_PHYSIO` y `LLM_MODEL_TRANSLATOR` (pensado para un modelo pequeño y barato, como Claude Haiku). Si falta alguno, usa `LLM_MODEL`.
- Cada agente vive en su propia carpeta dentro de `src/agents/` (`manager/`, `dietitian/`, `trainer/`, `physio/` y `translator/`), con su definición, su prompt, sus herramientas y sus tests. Añadir un agente es añadir una carpeta. `src/agents/shared/` guarda lo común: `model.ts`, `context.ts` y `types.ts`.
- Los tests cubren el enrutado con el modelo simulado: qué especialista recibe cada tipo de mensaje.

Entradas que no pasan por el manager, para ahorrar una llamada al modelo:

- Una foto va directa a la dietista. `analyze_meal_photo` la clasifica primero: plato de comida, etiqueta nutricional u otra cosa.
- Un plato sigue el flujo de comida por foto. Una etiqueta se lee y su alimento se guarda en `foods_own`. Cualquier otra imagen pasa al manager.
- Una nota de voz se pasa antes a texto con `LLM_TRANSCRIPTION_MODEL` (`src/agents/transcriber/`, sin prompt ni herramientas) y llega al manager como un mensaje del usuario, con la marca «[Nota de voz]». La respuesta empieza por lo que se ha entendido, para que el usuario corrija una cifra mal oída. Hasta 5 minutos; cuenta en el tope diario de llamadas. Sin esa variable, el bot avisa de que no puede escuchar audios.
- Los comandos van directos a su especialista: `/entreno` al entrenador y `/hoy` a la dietista. Ninguno llama al modelo: `/entreno` muestra la sesión que toca hoy según la rutina activa, con la etiqueta del entrenador; `/hoy`, las comidas confirmadas de hoy frente a la dieta activa, la comida pendiente y el entreno del día, con la etiqueta de la dietista. El código guarda la respuesta en el historial para que el manager la vea, igual que el intercambio de una foto. Con el perfil incompleto, el formulario sigue teniendo prioridad.
- Cada respuesta lleva arriba la etiqueta del agente que la ha preparado (icono y nombre: manager, dietista, entrenador o fisioterapeuta), en Telegram y en cualquier otro canal. El manager da la respuesta de un especialista con su propia voz: las cifras son exactamente las suyas y los avisos, restricciones, reparos y fuentes van siempre; el cálculo y el desglose, si el usuario los pide o los necesita para confirmar algo. El formato y el tono son comunes a todos. Si en un turno responde con éxito exactamente un especialista y el manager no cambia nada por su cuenta, la respuesta lleva la etiqueta del especialista y se escribe en su primera persona («te sugiero», nunca «el entrenador sugiere»). Lleva la del manager si no responde ninguno, si responden varios o si el manager, además, conduce el turno con una herramienta propia que cambia algo con éxito (guardar las fases, proponer o confirmar un objetivo, confirmar unas restricciones, activar un plan…); las que solo leen (`get_profile`, `get_goal_phases`, `get_goals`) no cuentan. Las preguntas sobre lesiones forman parte del alta: mientras la entrevista tenga pendientes, la respuesta que escribe el manager tras consultar al fisioterapeuta lleva la etiqueta del manager, que conduce la entrevista. Así, un mensaje del alta que resume el perfil, traslada lo del fisioterapeuta y adelanta las fases no va firmado por el fisioterapeuta. Una dieta o una rutina genérica pedida durante el alta conserva la etiqueta de su especialista.
- Red de seguridad del aviso sanitario: si la respuesta de un turno sobre una lesión no recomienda acudir a un profesional, el código añade la recomendación. Cuenta como recomendación, en cualquier redacción, un verbo de acudir, ir, consultar, ver, valorar o pedir cita seguido, en la misma frase y a pocas palabras, de un profesional (profesional sanitario, fisioterapeuta, fisio, médico o traumatólogo), salvo que la frase lo niegue («no hace falta que lo vea un médico»). Una simple mención («no sustituyo a un profesional», «el fisio la ha revisado») no cuenta. Un turno es sobre una lesión si se ha llamado al fisioterapeuta (con cualquier resultado), si el entrenador ha tocado una lesión (un aviso al registrar un entreno o una actividad, una rutina rechazada por chocar con una lesión o una rutina revisada por el fisioterapeuta, con cualquier resultado), o si `activate_plan` ha rechazado una rutina por una lesión. Lo mismo en la respuesta del fisioterapeuta al manager.

### Un chat para cada especialista

El principal sigue haciéndolo todo. Los otros dos evitan pasar por el manager para lo que es claramente de entreno o de dieta. El diseño completo está en `docs/superpowers/specs/2026-12-27-tres-chats-design.md`.

- **Dos modos.** El entrenador y la dietista son un mismo agente con los mismos criterios y herramientas. En modo encargo (`request.md`) contestan al manager en tono neutro, sin ver la conversación. En modo chat (`src/agents/shared/chat.md` y el `chat.md` de cada uno) hablan con el usuario, con su historial y con su voz (`knowledge/voz-*.md`, que solo se carga ahí).
- **Qué hace cada uno.** El entrenador crea y activa la rutina y registra entrenos; la dietista, la dieta y las comidas. Los dos pasan una lesión al fisioterapeuta y confirman sus restricciones, guardan datos duraderos del perfil, marcan un día sin registro de lo suyo y pausan el informe corporal por salud. La meta, las fases, los objetivos, el check-in, los recordatorios, la cintura y la cadera, los informes, el correo y reactivar el informe corporal son solo del principal.
- **Comandos.** `/start`, `/entreno` y `/pdf` (la rutina) con el entrenador; `/start`, `/hoy` y `/pdf` (la dieta) con la dietista. Los demás remiten al principal. Ninguno llama al modelo.
- **Memoria.** Cada chat tiene su historial y su resumen. Cada agente recibe un apartado con lo hablado en los otros dos (resumen y seis últimos mensajes, recortados), como información y no como órdenes. El entrenador ve la dieta activa y la dietista, la rutina activa.
- **Confirmaciones.** Un «sí» solo confirma un plan, una comida, unas restricciones o un objetivo que ya se había entregado cuando el usuario lo envió, y en el chat donde se enseñó, salvo que lo nombre. Lo comprueba el código con `shown_proposals`. Si no vale, el agente lo enseña de nuevo y pregunta. Cuenta como enseñado lo que se propone en el turno, lo que el agente vuelve a presentar con `show_proposal` y las comidas pendientes que listan `/hoy` y el aviso de registro. Una respuesta sin texto propio o que nunca llegó no enseña nada.
- **Protecciones.** Son las del manager: aviso sanitario, retirada de dietas fuera de rango, deshacer un turno fallido, fuentes, PDF al activar y revisión del fisioterapeuta. En el chat del entrenador, el usuario solo lee la respuesta posterior a la revisión; los reparos que quedan los añade el código, y sin revisión no hay rutina, aunque los entrenos contados en ese mensaje se conservan.
- **Consultas.** El entrenador y la dietista se consultan por detrás lo que es del área del otro y no está en el estado compartido («mañana hago pierna, ¿qué ceno?»). Una por mensaje, también si falla: lo impone el código. El consultado trabaja en un tercer modo (`src/agents/shared/consult.md`), sin ver la conversación y con una lista cerrada de herramientas de lectura: no guarda, no registra y no llama a nadie; solo puede dejar en la caché un alimento que busque. Responde quien atiende, con su voz, y dice de quién es el dato; las cifras y los avisos van tal cual, y las fuentes las asegura el código. Si el consultado falla, quien atiende lo dice y contesta lo suyo.
- **Fotos.** La dietista estima las comidas y guarda las etiquetas; el entrenador remite las dos cosas. Las demás se describen a quien atiende.
- **Operación.** Un proceso atiende los tres bots y una sola cola ordena sus turnos y los avisos, que salen siempre del principal. Si falla el bot de un especialista, queda en el log (`specialist_bot_failed`) y los demás siguen. Las respuestas de sus chats no llevan la etiqueta del agente.

## Objetivos SMART

Cada agente trabaja contra objetivos SMART de su área, guardados como datos y revisados por código en cada check-in.

| Agente | Ámbito del objetivo | Forma del objetivo |
| --- | --- | --- |
| Manager | Objetivo de la fase activa | Una métrica corporal con valor objetivo y fecha de fin de fase |
| Dietista | Adherencia y nutrición | Porcentaje de días dentro del rango calórico durante un número de semanas |
| Entrenador | Rendimiento y constancia | Carga o repeticiones en un ejercicio para una fecha; sesiones por semana |

Reglas:

- La tabla `goals` guarda agente responsable, fase, métrica, valor de partida, valor objetivo, unidad, fecha límite y estado.
- Un objetivo sin métrica, valor objetivo o fecha límite no se guarda: lo específico, lo medible y lo temporal los exige el esquema.
- Lo alcanzable se valida contra el rango saludable de `criteria.json` para el ritmo semanal de pérdida o ganancia de peso: un ritmo por encima del máximo se rechaza, y uno por debajo del mínimo se acepta con el aviso de que es lento.
- El peso objetivo también tiene que ser saludable: nunca por debajo de `bodyComposition.minTargetBmi`. Perder peso hacia la salud se acepta aunque el objetivo siga en sobrepeso; ganar peso hasta `overweightBmi` o más solo se acepta con una medición de grasa corporal por debajo del umbral de obesidad, porque el IMC no distingue el músculo de la grasa.
- Lo relevante se garantiza enlazando cada objetivo a la fase activa.
- Los objetivos los propone el agente y los confirma el usuario; nunca se fijan solos.
- En el check-in, el código calcula el avance de cada objetivo y el manager lo resume: cumplido, en curso o en riesgo. Un objetivo de peso está en riesgo si el ritmo que haría falta desde hoy supera el máximo de `criteria.json`, si ha llegado su fecha límite, o si el peso no se ha acercado al objetivo desde el check-in anterior (o desde el peso de partida, si el objetivo es posterior). Un objetivo de mantener el peso está cumplido en su fecha si la diferencia cabe en una semana al ritmo máximo. Por ahora solo se evalúa el de peso: los de la dietista y del entrenador están por hacer.
- El check-in informa, pero no cambia el estado guardado de un objetivo: el siguiente lo propone el manager y lo confirma el usuario.
- Un objetivo en riesgo dos semanas seguidas obliga al agente responsable a proponer un ajuste del plan o del propio objetivo.

El check-in semanal pide el peso; `ProgressSource` lo une con las medidas corporales que dé el usuario.

## Arquitectura

El agente es un único proceso Node dividido en capas; el núcleo no sabe nada de Telegram ni de qué LLM hay detrás.

| Capa | Carpeta | Responsabilidad |
| --- | --- | --- |
| Canal | `src/channels/` | Traduce Telegram a un mensaje interno y al revés. Interfaz `Channel`; en v1 solo `TelegramChannel` |
| Agente | `src/agents/` | Manager y especialistas: montan el contexto, ejecutan el bucle de herramientas con el LLM y devuelven la respuesta |
| Herramientas | `src/agents/*/tools/` | Funciones tipadas con esquema Zod que el LLM puede invocar |
| Dominio | `src/domain/` | Cálculos puros sin entrada ni salida: requerimientos, macros, volumen de entreno, progresión |
| Almacenamiento | `src/storage/` | Repositorios sobre SQLite y migraciones |
| Programador | `src/scheduler/` | Dispara check-ins y recordatorios como eventos internos |
| Progreso | `src/progress/` | Puerto `ProgressSource` y evolución corporal |

Estructura del repositorio, autocontenido en una carpeta:

```text
ai-fitness-bot/
  src/
    index.ts              arranque: config, db, canal, programador
    config.ts             variables de entorno validadas con Zod
    channels/             channel.ts, telegram.ts
    agents/
      manager/            agent.ts, prompt.md, tools/, tests/
      dietitian/          agent.ts, chat.ts, prompt.md, request.md, chat.md, tools/, tests/
      trainer/            agent.ts, chat.ts, prompt.md, request.md, chat.md, tools/, tests/
      physio/             agent.ts, prompt.md, tools/, tests/
      translator/         agent.ts, prompt.md, tests/ (sin herramientas; lo llama el código)
      transcriber/        agent.ts, tests/ (notas de voz; lo llama el código)
      shared/             model.ts, context.ts, types.ts, turn.ts, chat.ts, proposals.ts
    foods/                fuentes de alimentos: usda.ts, off.ts, lookup.ts, translation.ts
    email/                envío por correo: service.ts, gmail.ts
    web/                  búsqueda web: search.ts (interfaz), brave.ts
    domain/               nutrition.ts, training.ts
    storage/              db.ts, migrations/, repos/
    scheduler/            scheduler.ts, jobs.ts, describe.ts
    coach.ts              el chat principal: comandos, formulario, fotos y audios
    specialist-coach.ts   lo mismo para el chat de un especialista
    run.ts                une el equipo, el canal y el programador, y los cierra en orden
    progress/             progress-source.ts, profile-source.ts
    pdf/                  render.ts, document.ts, config.ts, service.ts, templates/ (dieta, rutina)
  knowledge/              persona.md, manager.md, dietista.md, entrenador.md, fisioterapeuta.md, criterios-*.md
  config/                 criteria.example.json (el real, fuera de git)
  tests/
  webapp/                 perfil.html: formulario del perfil (Mini App), publicado en GitHub Pages
  data/                   SQLite (volumen, fuera de git)
  Dockerfile
  docker-compose.yml
  .env.example
  .gitignore
  README.md               abre con el aviso de salud
  LICENSE
  AGENTS.md
  SPEC.md
```

Ciclo de un mensaje:

1. Telegram entrega la actualización; el canal descarta todo lo que no venga del usuario permitido.
2. El canal la convierte en `IncomingMessage` (texto, imagen o audio opcionales, fecha); si trae foto o audio, lo descarga en memoria.
3. Una cola en memoria procesa los mensajes de uno en uno, para no cruzar turnos.
4. El agente que atiende ese chat monta el contexto: persona, criterios, perfil, plan activo resumido, resumen e historial reciente, y lo hablado en los otros chats.
5. El LLM responde o llama herramientas en bucle, con un máximo de pasos por turno.
6. Se guardan el turno y las llamadas a herramientas; el canal envía la respuesta, troceada si supera los 4096 caracteres de Telegram.
7. Ante un error, el usuario recibe un aviso breve y el detalle va al log.

Los mensajes del programador pasan por la misma cola, pero los redacta el código, sin modelo: no gastan tokens y llegan aunque falle el proveedor. Quedan en el historial tras una marca «[Aviso automático: …]», para que el manager entienda la respuesta del usuario.

## Modelo de datos

Todo el estado vive en un archivo SQLite, con migraciones SQL numeradas que se aplican al arrancar.

| Tabla | Contenido | Reglas |
| --- | --- | --- |
| `profile` | Fila única: objetivo, sexo, fecha de nacimiento, altura, peso actual, grasa corporal medida por el usuario (opcional), nivel de actividad, experiencia, días y equipamiento disponibles, preferencias y exclusiones de comida, horarios, presupuesto, si ha seguido dietas antes y otros datos | Los campos de lista van en JSON; «otros datos» es un texto libre de hechos duraderos |
| `injuries` | Zona, descripción, si está diagnosticada y el diagnóstico que da el usuario, restricciones (patrones de movimiento y grupos musculares que evitar, de listas cerradas, y matices en texto libre), si el usuario las ha confirmado, estado (`active` o `resolved`), fechas | El bot nunca diagnostica; solo registra lo que cuenta el usuario. Las restricciones se aplican desde que se registran, aunque estén pendientes de confirmar; cambiarlas las devuelve a pendientes |
| `plans` | Tipo (`diet` o `training`), versión, estado (`draft`, `active`, `archived`), contenido JSON, motivo del cambio, fecha | Un solo plan activo por tipo; nunca se sobrescribe, se versiona |
| `exercises` | Catálogo: nombre canónico, alias, grupo muscular principal, grupos secundarios, patrones de movimiento y origen (`seed` o `user`) | Evita duplicados por escribir el mismo ejercicio de formas distintas: ni un nombre ni un alias se repiten |
| `workout_sessions` | Fecha local (Europe/Madrid), día de la rutina al que corresponde, notas, esfuerzo percibido, duración si el usuario la dice | Una sesión por entreno |
| `workout_sets` | Sesión, ejercicio, número de serie, repeticiones, carga en kg (vacía si es con el peso corporal), RIR opcional | Una fila por serie |
| `meals` | Tipo (desayuno, almuerzo, comida, merienda, cena o extra; vacío en las anteriores a los tipos), fecha y hora, descripción, alimentos estimados en JSON, kcal, proteínas, hidratos, grasas, origen (`photo` o `text`), confianza, confirmada, la registrada a la que corrige y cuándo se preguntó si borrarla | Solo cuentan en los totales las confirmadas |
| `checkins` | Fecha, estado (`asked`, `answered`, `done`, `skipped`), cifras de la semana, respuestas, evaluación del objetivo de peso, resumen, ajustes propuestos y borradores hechos con él | Uno automático por semana; `/checkin` puede añadir otro. Un ajuste de plan está aceptado si su borrador se activó |
| `model_usage` | Llamadas, fallos y tokens por día y agente | De aquí sale el tope diario, que sobrevive a un reinicio |
| `day_marks` | Fecha, tipo (`no_training`, `meals_closed`) | Lo que el usuario dice de un día sin registro: no entrenó, o no apunta más comidas |
| `reminders` | Tipo (`workout`, `meal`, `log`, `checkin`, `report`), expresión cron (con `L`, el último día del mes), texto, activo, si llega también en el silencio, y desde cuándo cuenta (`since`: su última ejecución o su último cambio) | El programador los lee en cada pasada |
| `messages` | Chat (`manager`, `dietitian`, `trainer`), rol, contenido, fecha, tokens usados | Un historial por chat |
| `conversation_summary` | Resumen rodante del historial antiguo | Una fila por chat, se reescribe |
| `shown_proposals` | Qué plan, comida, borrado o restricciones se enseñaron, en qué chat y cuándo se entregó el mensaje | Una fila por propuesta: la última vez. De aquí sale si un «sí» la confirma |
| `settings` | Pares clave-valor: zona horaria, franja de silencio, pausa de recordatorios | — |

Las fechas se guardan en UTC (ISO 8601) y se muestran en Europe/Madrid. El contenido de cada plan se valida con un esquema Zod antes de guardarse. Las fotos de comidas no se guardan: se analizan en memoria y se descartan.

La composición de alimentos usa tres tablas más: `foods_own` para los alimentos propios de Miguel, `foods_usda` y `foods_off` como caché de cada fuente externa. Todas guardan nombre, alias y valores por 100 g.

El equipo de agentes añade estos datos:

- Todas las tablas llevan `user_id`, aunque la v1 tenga un solo usuario.
- `profile` añade el presupuesto semanal de comida.
- `foods_own` guarda en `source_url` la página de un valor estimado sacado de la web. `food_prices` guarda, por referencia de alimento, los precios que llegan por chat: los del usuario (`user`) y los estimados de la web (`web`), estos siempre con su URL.
- `goal_phases` guarda el objetivo final y sus fases, con la fase activa.
- `foods_own` añade un precio por kilo opcional y el grupo de intercambio de cada alimento.
- `activity_sessions` registra las sesiones que no son de series y repeticiones, como artes marciales o cardio: tipo, duración, intensidad y día de la rutina al que corresponden.
- El bot trae un catálogo base en git (`src/domain/base-exercises.ts`): ejercicios sin máquinas, variantes de calistenia, trabajo de potencia y de combate y los menos habituales de gimnasio, sin nada del usuario. Las etiquetas (patrones, material y niveles) se comprueban con tests, porque de ellas depende descartar un ejercicio por una lesión. La lista de Miguel va por encima: si un ejercicio está en las dos, manda la suya y solo toma de la base los datos opcionales que le faltan.
- Un ejercicio puede llevar, además, qué más necesita (`needs`: banco, barra de dominadas o paralelas), si se mide en segundos (`measure`), si es explosivo y su familia y nivel de variante.
- El catálogo inicial de ejercicios vive en `config/exercises.seed.json`, fuera de git, con plantilla `config/exercises.seed.example.json` en el repositorio; lo escribe Miguel. Se carga en cada arranque sin pisar los ejercicios que el entrenador añade por chat.
- `documents` guarda los PDF generados: tipo, plan y versión del plan, nombre del archivo, motivo (`activation` o `command`) y fecha. No guarda el archivo: se regenera desde el plan, que nunca se sobrescribe.

## Herramientas del agente

El LLM solo lee y escribe datos a través de estas herramientas; nunca hace aritmética nutricional por su cuenta.

| Herramienta | Qué hace | Escribe |
| --- | --- | --- |
| `get_profile`, `update_profile` | Lee y actualiza el perfil | Sí |
| `calculate_requirements` | Calcula TMB, TDEE, objetivo calórico y macros con el perfil y `criteria.json` | No |
| `save_plan` | Valida un plan de dieta o de rutina y lo guarda como borrador | Sí |
| `activate_plan` | Activa un borrador y archiva el plan anterior | Sí, con confirmación |
| `get_active_plan` | Devuelve el plan activo de un tipo | No |
| `ask_dietitian`, `ask_trainer`, `ask_physio` | El manager delega una petición en un especialista y recibe su respuesta. En su propio chat, el entrenador y la dietista solo tienen `ask_physio` | Según el especialista |
| `consult_dietitian`, `consult_trainer` | En su propio chat, el entrenador consulta a la dietista y la dietista al entrenador, una vez por mensaje | No |
| `show_proposal` | Indica que la respuesta vuelve a enseñar algo que ya estaba pendiente de confirmar, para que el «sí» siguiente valga en ese chat | Sí |
| `accept_generic_plan` | En el chat de un especialista, permite guardar en ese turno un plan genérico que el usuario acaba de aceptar | No |
| `confirm_injury_restrictions` | Confirma las restricciones de una lesión que el usuario vio en un mensaje anterior | Sí, con confirmación |
| `delete_meal` | El manager, o la dietista en su chat, descarta una comida pendiente o borra una registrada, tras preguntar al usuario en un mensaje anterior | Sí, con confirmación |
| `find_exercise`, `add_exercise` | Busca un ejercicio en el catálogo por nombre o alias, y añade uno nuevo | Sí |
| `log_workout` | Guarda una sesión con sus series y el día de la rutina, la compara con la anterior de cada ejercicio, sugiere la carga de la siguiente y avisa si un ejercicio choca con una lesión activa | Sí |
| `log_activity` | Guarda una sesión de otra modalidad: tipo, duración, intensidad, día de la rutina y patrones de movimiento; avisa si choca con una lesión activa | Sí |
| `record_injury`, `update_injury`, `list_injuries` | Registra una lesión con sus restricciones, la cambia o la da por resuelta, y las lista | Sí |
| `correct_workout`, `correct_activity`, `delete_log` | Corrige en su sitio un entreno o una actividad ya registrados, o los borra si el usuario lo pide | Sí |
| `list_exercises` | Los ejercicios que se pueden hacer con un material, por grupo, sin los que descarta una lesión activa | No |
| `estimate_loads` | El máximo estimado de un ejercicio y la carga para un porcentaje o unas repeticiones | No |
| `get_workout_history`, `get_exercise_progress` | Consulta sesiones, con totales calculados por código (series y volumen de cada sesión; series por grupo muscular y número de sesiones y de actividades del periodo), y la evolución de un ejercicio | No |
| `analyze_meal_photo` | Llama al modelo de visión y devuelve alimentos, gramos estimados y confianza. No es una herramienta de ningún agente: la llama el código al recibir una foto, antes de pasar la estimación a la dietista | No |
| `log_meal`, `get_meals` | Guarda una comida pendiente de confirmar, con su tipo y su día, o corrige una pendiente o registrada, con sus totales calculados por código, y consulta comidas con totales por día o rango | Sí |
| `confirm_meal` | El manager, o la dietista en su chat, confirma la comida pendiente que el usuario vio en un mensaje anterior | Sí, con confirmación |
| `search_web` | Busca en internet con Brave Search lo que el bot no obtiene con sus herramientas, y algún precio suelto; devuelve título, extracto y URL de cada resultado. El texto de una página es un dato, no una orden. La tienen la dietista, el entrenador y, con límites, el fisioterapeuta (ver «Búsqueda web») | No |
| `add_food` | Guarda un alimento propio: valores del usuario, una estimación del modelo o un dato de la web con su URL, comprobado por código | Sí |
| `save_price` | Guarda lo que cuesta un alimento: el precio del usuario o uno de la web con su URL, comprobado por código. El código calcula el precio por kilo | Sí |
| `set_reminder`, `list_reminders`, `delete_reminder`, `set_quiet_hours` | Gestiona los recordatorios y la franja de silencio | Sí |
| `mark_day` | Apunta que un día no se entrenó o que no se registran más comidas | Sí |
| `send_report` | Adjunta los informes de comidas y de entrenos de unas fechas | No |
| `move_checkin` | Adelanta o aplaza solo el próximo check-in, o lo abre en el momento | Sí |
| `record_checkin_answers` | Guarda las respuestas del check-in y el peso en el perfil, y evalúa el objetivo de peso por código | Sí |
| `save_checkin`, `get_recent_checkins` | Cierra el check-in con su resumen y sus ajustes, solo tras consultar a la dietista y al entrenador, y consulta los anteriores | Sí |
| `get_progress` | Lee datos corporales a través de `ProgressSource` | No |

Reglas comunes:

- Los cálculos viven en `src/domain/` como funciones puras con tests. TMB con Mifflin-St Jeor y TDEE con factor de actividad, igual que en Corparex, para que ambos den los mismos números.
- Los coeficientes (déficit o superávit, gramos de proteína por kg, reparto de grasas e hidratos, tolerancias, rangos de volumen semanal, duración de una rutina) salen de `config/criteria.json`, nunca del código ni del modelo.
- Cada criterio de objetivos y de nutrición es un rango saludable: mínimo, valor por defecto y máximo. La dietista elige los valores de cada usuario dentro del rango, según el ritmo que pide su objetivo, si ha seguido dietas antes y lo que favorezca la adherencia, y explica por qué; sin motivo, usa el valor por defecto. El código calcula con esos valores y rechaza cualquiera fuera de rango, sin excepciones, ni con la confirmación del usuario. Además, un déficit nunca quita al gasto diario más kcal que `maxDailyDeficitKcal` ni deja las calorías por debajo de `minDailyKcal` (el mínimo para adultos, por sexo), sea cual sea su %: si se pasa, el código dice el % más profundo que admite ese gasto. La proteína se calcula sobre un peso de referencia: el real, salvo con obesidad, en que se usa el peso que daría `bodyComposition.obesityBmi`. Si el usuario trae su propia medición de grasa corporal (`bodyFatPct`, opcional), decide ella si hay obesidad, con los umbrales por sexo de `obesityBodyFatPct`, porque el IMC no distingue el músculo de la grasa. El bot es solo para adultos: el perfil rechaza una fecha de nacimiento de menor de 18 años y el cálculo no hace dietas para menores.
- Cada dieta guarda los valores con que se hizo y su motivo. Al empezar cada turno, el código retira la dieta activa y los borradores con algún valor fuera de los rangos vigentes, o sin valores que comprobar, y el manager avisa al usuario en ese mensaje.
- `save_plan` recalcula los totales del plan y lo rechaza si se desvía del objetivo más que la tolerancia; devuelve la desviación para que el modelo corrija.
- `activate_plan` solo se ejecuta si el usuario ha confirmado de forma explícita en su último mensaje. Una rutina se vuelve a comprobar contra las lesiones activas al activarla: si choca con una registrada después del borrador, se rechaza con el detalle.
- Si un turno falla, sus borradores de dieta o de rutina se descartan, porque el usuario no los ha visto, y también los entrenos y las actividades registrados en él, porque el usuario los volverá a contar y quedarían duplicados; lo mismo si falla una llamada al entrenador. Las lesiones registradas en él se conservan: proteger va primero.
- Si el manager no llega a escribir una respuesta pero en el turno respondió un solo especialista, el usuario recibe la respuesta de ese especialista con su etiqueta.
- Las herramientas devuelven los errores como datos (`{ ok: false, error }`), no como excepciones, para que el modelo pueda reaccionar.
- Toda entrada se valida con Zod y cada llamada queda registrada con su resultado.

### Composición de alimentos

Los valores nutricionales salen de datos, no del modelo: el modelo identifica el alimento y los gramos, `lookup_food` devuelve kcal y macros por 100 g y el código multiplica.

`lookup_food` busca en este orden y se queda con el primer acierto:

1. Alimentos propios de Miguel, cargados al arrancar desde una lista inicial de alimentos comunes.
2. Caché local de consultas anteriores.
3. API externa, según el tipo de alimento.
4. Estimación del modelo, solo como último recurso y marcada como estimada.

| Fuente | Para qué | Acceso | Licencia |
| --- | --- | --- | --- |
| [USDA FoodData Central](https://fdc.nal.usda.gov/api-guide) | Alimentos genéricos: arroz, pollo, aceite, fruta | Clave gratuita; 1.000 peticiones por hora | CC0, con petición de citar la fuente |
| [Open Food Facts](https://openfoodfacts.github.io/openfoodfacts-server/api) | Productos envasados, por código de barras | Sin clave; User-Agent propio; 15 lecturas de producto y 10 búsquedas por minuto | ODbL: atribución y compartir igual |

Reglas:

- Todo alimento resuelto por API se guarda en la caché; cuando se repite, no se vuelve a consultar. La caché también recuerda el nombre en español con el que se buscó, para que una traducción distinta al inglés no provoque otra consulta. Solo los alimentos genéricos se recuerdan por nombre: un código de barras identifica el producto de una marca.
- Cada fuente tiene su propia tabla. Los datos de Open Food Facts no se mezclan con los de otras fuentes.
- USDA devuelve alimentos que coinciden con cualquier palabra de la búsqueda, también solo con la forma de cocinado («patata asada» traía pollo asado). El código descarta los que no coinciden con ninguna palabra del nombre del alimento, ordena primero los que coinciden con más y, si no queda ninguno, repite la búsqueda sin la forma de cocinado, solo con crudo o cocinado (`src/foods/relevance.ts`).
- USDA está en inglés: el modelo traduce el nombre para buscar y distingue crudo de cocinado. Si hay varios candidatos, el agente pregunta. El nombre que se muestra (plan, respuestas, PDF, lista de la compra y coste) se traduce al español con el agente traductor y se guarda en la caché; el inglés se conserva para buscar y para citar la fuente. Se traducen, en una sola llamada, los candidatos de cada búsqueda antes de devolverlos a la dietista, y al arrancar, en segundo plano y por lotes, los alimentos de la caché que aún no tienen nombre en español. Si la traducción falla, se usa el nombre en inglés, se registra `food_translation_failed` y se reintenta la próxima vez. Open Food Facts (`product_name_es`) y los alimentos propios ya vienen en español y no se traducen.
- Alimentos que se cuentan por piezas (un huevo, una pieza de fruta): el peso de una pieza (`unitWeightG`) sale de la lista del autor, del usuario (`add_food`) o, para USDA, de sus porciones: la pieza mediana, o la grande o la pequeña si no hay mediana; nunca una taza, una onza o una ración. Las porciones de un alimento de USDA se leen una sola vez, al devolverlo como candidato o, para la caché anterior, al arrancar en segundo plano; si fallan, se registra `food_units_failed` y se reintenta la próxima vez. El menú y la lista de la compra del PDF muestran las unidades junto a los gramos: en el menú, las piezas redondeadas («110 g (2 ud.)»); en la lista, las de la semana redondeadas hacia arriba, porque se compran enteras. Los gramos siguen siendo la cantidad del plan.
- La lista inicial vive en `config/foods.seed.json`, con plantilla `.example` en el repositorio. Puede generarse con `npm run foods:seed` desde `config/foods.seed.sources.json`, también fuera de git: el nombre en español y el identificador de USDA de cada alimento se fijan a mano una vez; los valores por 100 g, el peso de una pieza y el rendimiento de los cocinados salen de USDA y del código, y cada alimento guarda el de USDA del que salen sus valores para citarlo.
- Miguel puede corregir o añadir un alimento hablando con el bot; su valor pasa a alimentos propios y tiene prioridad.
- Cada comida guarda de qué fuente salió cada valor.
- Cada alimento tiene un grupo de una lista cerrada (`foodGroup`, en `src/domain/food-groups.ts`: ave, carne roja, pescado blanco, pescado azul, cereal integral, cereal refinado, tubérculo…) y una familia (`foodFamily`: pasta, arroz). Dice qué es el alimento y distingue los hidratos complejos, los refinados y los simples; el grupo de intercambio dice por cuál se puede cambiar. En la lista inicial los da la lista; los demás los clasifica la dietista con `classify_foods` antes de usarlos en una dieta, una sola vez.
- La clave va en `USDA_API_KEY` y el identificador en `OFF_USER_AGENT`, ambos en `.env`. El `README.md` cita las dos fuentes.

### Presupuesto y lista de la compra

La dietista ajusta la dieta al presupuesto semanal del usuario y entrega con ella la lista de la compra. Ambos salen de código, no del modelo.

- `estimate_plan_cost` suma el coste semanal del plan con el precio por kilo de `foods_own`. Un alimento sin precio cuenta como desconocido y el bot lo avisa.
- Si el coste supera el presupuesto, `save_plan` lo devuelve como desviación y la dietista sustituye alimentos hasta entrar.
- `build_shopping_list` suma los gramos de cada alimento en la semana, convierte peso cocinado a crudo cuando aplica y agrupa por sección de tienda.
- Los precios los mantiene Miguel en su lista de alimentos; Open Prices cubre los que falten. El coste se presenta siempre como aproximado.

El precio de un alimento se busca en este orden:

1. Precio que el usuario ha dado por chat (`food_prices`).
2. Precio por kilo de `foods_own`, que mantiene Miguel.
3. Caché local de precios ya consultados.
4. [Open Prices](https://openfoodfacts.github.io/open-prices/), a través de la interfaz `PriceSource`.
5. Precio estimado de la web, con su URL (`food_prices`).
6. Si no hay precio, la dietista busca un alimento del mismo grupo de intercambio que sí lo tenga y lo propone como alternativa; por ejemplo, pavo por pollo.

Reglas de las alternativas:

- Los grupos de intercambio los define Miguel en la lista de alimentos; el modelo no decide qué es equivalente.
- El código ajusta los gramos de la alternativa para igualar los macros del original dentro de la tolerancia.
- Una alternativa nunca sustituye sola: se propone y el usuario elige. Si prefiere el original, su coste cuenta como desconocido.
- Las alternativas respetan las exclusiones y preferencias del perfil.
- El mismo mecanismo sirve para entrar en presupuesto: cambiar un alimento por otro más barato de su grupo.
- Los precios de la lista inicial toman Mercadona como única referencia. El bot no compara supermercados.
- `PriceSource` admite más implementaciones sin tocar a la dietista; Open Prices es la primera.
- Los precios de Open Prices llevan licencia ODbL, van en tabla propia y el `README.md` cita la fuente.

### Búsqueda web

`search_web` busca con [Brave Search](https://brave.com/search/api/) detrás de la interfaz `WebSearchSource`, solo para lo que un especialista no obtiene con sus herramientas y algún precio suelto. El manager no la tiene: delega.

- Sin `BRAVE_SEARCH_API_KEY`, ningún agente tiene la herramienta y no sale ninguna petición.
- Límite por encargo, contando las búsquedas que fallan: tres la dietista, tres el entrenador y una el fisioterapeuta. Cada búsqueda devuelve hasta cinco resultados; el bot lee los extractos y no abre las páginas.
- El fisioterapeuta es un caso excepcional: el código solo le deja buscar con una lesión activa que tenga un diagnóstico escrito dado por el usuario, y con un término de ese diagnóstico en la consulta, nunca a partir de síntomas; no puede buscar al revisar una rutina.
- Un valor nutricional o un precio de la web se guarda como estimado y con su URL, solo si la URL es un resultado de ese encargo y todas las cifras aparecen en su título o su extracto. El código convierte a 100 g o a precio por kilo. Los valores por mililitros no se admiten. El precio y su cantidad tienen que ir juntos: un precio por kilo no vale para el envase, ni al revés. Si falta alguna cifra, se le pide el dato al usuario. Tras una búsqueda, un dato solo se guarda como del usuario si sus cifras están en la petición.
- Un dato de la web sustituye a una estimación del modelo, nunca a un valor del autor o del usuario. Si el usuario lo corrige, pasa a ser suyo, pierde la URL y ninguna búsqueda posterior lo cambia.
- Cada comida guarda la URL de los valores con que se contó. El coste de la dieta nombra los precios estimados de internet: la herramienta con su URL y el PDF con el sitio.
- Red de seguridad de las fuentes: si la respuesta no cita las páginas de los datos guardados, el código las añade como «Fuentes»; si no se guardó nada y no cita ninguna, añade hasta tres como «Resultados consultados».
- Los resultados viven en memoria durante el encargo: no hay caché. El log registra el agente, el resultado y el número de resultados, nunca la consulta.

### Generador de PDF

El PDF es un servicio común del código en `src/pdf/`, sin modelo: recibe un plan ya guardado y devuelve el archivo. No es una herramienta del modelo (`generate_pdf` no existe): el PDF se envía solo al activar un plan y con `/pdf`, así que el modelo no tiene nada que decidir.

- Un modelo de documento puro (`src/pdf/templates/`) convierte el plan guardado en secciones, tablas y textos. Todas las cifras salen del código existente: los totales de cada alimento y de cada día (`dailyTotals`), la lista de la compra (`buildShoppingList`), el coste (`estimateCost`) y las series semanales que `save_plan` guardó con la rutina.
- `renderPdf(template, data)` lo maqueta con `@react-pdf/renderer`, la misma librería que Corparex, con dos plantillas:
  - Dieta, con cada parte en su página: el objetivo diario y las notas; el menú semanal, en una cuadrícula apaisada de comidas y días, solo con alimentos y cantidades; la preparación; los macronutrientes, con el reparto de la energía de cada día (4, 4 y 9 kcal por gramo) y los totales frente al objetivo; el detalle por día, con las kcal y los macros de cada alimento; y la lista de la compra con su coste, agrupada por sección de la tienda, con los gramos de la semana de cada alimento (comprados en crudo cuando corresponde), una casilla vacía junto a cada producto, el coste aproximado frente al presupuesto y los alimentos sin precio. Si no se puede calcular, la sección lo dice en vez de desaparecer.
  - Preparación: sale del campo opcional `preparation` de cada comida del plan, que escribe la dietista (300 caracteres como máximo). El código rechaza el que lleve gramos o kcal, porque ajusta las cantidades después, y el que nombre un alimento excluido. Junta los días que repiten una comida y pone el peso en crudo de lo que se pesa cocinado. Una dieta guardada sin preparación lo dice. No es un recetario: los menús por platos y las recetas del usuario siguen aplazados.
  - Rutina: un resumen con la semana (día, sesión, contenido, músculos y duración aproximada), las notas y cómo se leen el RIR y los métodos; una página por día, con su día de la semana o su lugar en la rotación, y una ficha por ejercicio con series × repeticiones, RIR, descanso, tempo, carga, notas y material, o por actividad con duración e intensidad; y la progresión con las series semanales por grupo muscular. Los ejercicios y actividades con `caution` van con «*» y «Cuidado: …»; con lesiones activas o reparos, el PDF recomienda consultar a un profesional sanitario.
  - Cada día y cada ejercicio llevan un dibujo del cuerpo con los grupos musculares que trabajan, según el catálogo (`src/pdf/body-map.ts`). Es un dibujo propio, no fotos: sirve para cualquier ejercicio y no depende de licencias. Un ejercicio que no está en el catálogo va sin dibujo.
- Cada PDF lleva la versión del plan y la fecha de generación en Europe/Madrid, en la cabecera y al pie de cada página, junto a un resumen del aviso de salud del `README.md`.
- Estilo: banda de color con el título, Helvetica y tablas con encabezados de color, sobre una paleta neutra. Las fuentes estándar del PDF solo dibujan Latin-1 y unos pocos signos: un carácter fuera de ellas (un emoji en una nota) se omite.
- La cabecera sale de configuración, no del código: `config/pdf.json`, opcional y fuera de git, con plantilla `config/pdf.example.json`. Admite `brandName`, `subtitle`, `logoPath` (PNG o JPEG, relativo a `config/`) y `colors` (hexadecimales que sustituyen a los neutros). Se valida con Zod al arrancar; sin el archivo, o si no es válido (el log lo avisa con `pdf_config_invalid` y el campo que falla), se usan los valores neutros sin marca. En la v1 los PDF van sin marca: solo el título del documento («Dieta» o «Rutina»).
- El bot envía el PDF por Telegram como documento al activar un plan: el turno del manager que activa un plan con `activate_plan` termina enviando su PDF tras la respuesta. Si el PDF falla, la activación se mantiene, el usuario recibe la respuesta con el aviso de pedirlo con `/pdf` y el fallo va al log (`pdf_failed`).
- `/pdf` lo resuelve el código, sin el modelo: envía los PDF de la dieta y la rutina activas que existan, o dice que no hay planes activos, y lo guarda en el historial para que el manager lo vea. Con el perfil incompleto, el formulario sigue teniendo prioridad.
- Cada PDF enviado queda registrado en `documents`.

## Flujos

Todos los flujos son conversación libre; los comandos son atajos, no la única vía.

| Comando | Acción |
| --- | --- |
| `/start` | Formulario del perfil si está incompleto (también lo recibe el primer mensaje), o resumen del estado si ya hay perfil |
| `/plan` | Muestra la dieta y la rutina activas |
| `/hoy` (o `/today`) | Comidas registradas hoy frente al objetivo y entreno del día |
| `/entreno` (o `/workout`) | Sesión que toca según la rutina activa |
| `/pdf` | PDF de la dieta y de la rutina activas |
| `/checkin` | Lanza el check-in semanal a mano |
| `/recordatorios` (o `/reminders`) | Lista los recordatorios; se cambian hablando |
| `/pausa` (o `/pause`) | Silencia los mensajes proactivos; otro `/pausa` los reactiva |
| `/exportar` (o `/export`) | Envía un JSON con todos los datos |
| `/gasto` (o `/usage`) | Llamadas al modelo y tokens de hoy, por agente |
| `/informe` (o `/report`) | Informes en PDF de comidas y de entrenos de lo que va de mes |
| `/meta` (o `/goal`) | Enseña la meta, la fase activa y el objetivo de peso, y pregunta por la nueva; con texto detrás, el manager acuerda el cambio |
| `/cuerpo` (o `/body`) | Informe corporal en PDF con los últimos datos |

### Alta inicial

1. Los datos del perfil se recogen con un formulario, no con una entrevista pregunta a pregunta, para no gastar tokens del modelo en recoger datos.
2. Con el perfil incompleto, el primer mensaje del usuario, sea cual sea, y cualquier `/start` los contesta el código, sin el modelo: el aviso, una explicación breve y dos botones bajo el teclado. «📝 Rellenar mi perfil» abre el formulario dentro de Telegram (Mini App). «No se abre el formulario» envía una plantilla `.txt`, precargada con lo que ya se sabe, que el usuario rellena en el móvil y adjunta o pega en el chat.
3. El formulario es una página estática en `webapp/`, publicada en GitHub Pages, que entrega los datos al bot por Telegram con `sendData` y no los envía a ningún otro sitio. Sin `PROFILE_FORM_URL` solo se ofrece la plantilla.
4. El código valida el formulario con el mismo esquema que `update_profile`, guarda lo válido y dice qué campos no ha podido leer. Después, el manager hace un solo turno: resume lo esencial y pasa a acordar las fases. Los botones desaparecen cuando el perfil está completo.
5. Si el usuario da datos sueltos en la conversación, el manager los guarda con `update_profile`.
6. Con el perfil y las fases, el manager ofrece crear la dieta y la rutina.

### Objetivo por fases

1. En el alta, el manager recoge el objetivo final y lo divide en fases con el usuario; por ejemplo, perder grasa primero y construir después.
2. `set_goal_phases` guarda las fases y marca la activa.
3. Dietista y entrenador planifican siempre para la fase activa.
4. El paso de fase lo propone el manager en un check-in y lo confirma el usuario; entonces se regeneran la dieta y la rutina.
5. El usuario cambia de meta hablando o con `/meta`: el manager acuerda fases nuevas. Al guardarlas con otro objetivo final, otra fase activa u otro balance, el código retira el objetivo de peso anterior y hay que confirmar uno nuevo; con otro objetivo final, actualiza también el del perfil. La dieta y la rutina siguen activas hasta que se confirmen otras.

### Dieta

1. El manager delega en la dietista con `ask_dietitian`.
2. `calculate_requirements` devuelve el objetivo calórico y de macros para la fase activa.
3. La dietista lee el catálogo completo con `list_foods` (cada alimento por grupo, con sus valores, su tipo de hidratos y su precio) y propone número de comidas, reparto y un menú semanal con cantidades en gramos, dentro del presupuesto.
4. `save_plan` valida el esquema y ajusta los gramos por código hacia las calorías y los macros (`src/domain/diet-fit.ts`): cada ración entre el 60 % y el 160 % de la propuesta y dentro de lo que se come de una vez (`src/domain/portions.ts`), sin tocar verduras, fruta, huevos ni dulces. Después comprueba los totales diarios, las frecuencias semanales y el coste. Si algo no cumple, devuelve todo lo que falla a la vez; la dietista corrige y reintenta.
   - Frecuencias (`src/domain/food-rules.ts`): mínimos de verdura, fruta, legumbres, pescado y frutos secos; máximos de ave, carne roja y procesada, pescado blanco y azul, huevos, lácteos y dulces; variedad de cereales, legumbres y queso; tamaño máximo de cada ración; tope diario de pan, claras y bebida de soja; y parte de los hidratos que puede ser refinada. Las cifras y sus fuentes están en `knowledge/criterios-nutricion.md`. Un alimento que el perfil excluye, por su nombre o por su grupo («carne», «lactosa», vegetariano), no aparece en `list_foods` y `save_plan` lo rechaza; tampoco se exige el mínimo de su grupo.
   - La proteína en polvo solo se acepta si las preferencias o los otros datos del perfil la piden, y una toma al día como mucho.
5. El usuario pide cambios o confirma; al confirmar, `activate_plan`.
6. El bot envía el PDF con la dieta y la lista de la compra (ver «Generador de PDF»).

### Entrevista antes de los planes

1. Una dieta o una rutina a medida exige la entrevista completa: perfil, fases con su tipo y objetivo SMART confirmado de la fase activa. Lo comprueba el código y el manager lo ve en su contexto.
2. Si el usuario pide un plan con la entrevista pendiente, el manager le dice qué falta y le ofrece un plan genérico mientras tanto. No lo bloquea.
3. Solo si el usuario acepta en su siguiente mensaje, el especialista prepara el plan genérico: sin fases acordadas, una dieta genérica es de mantenimiento. El plan queda marcado como genérico.
4. Si no lo acepta, el manager retoma la entrevista donde se quedó. Las preguntas sueltas no necesitan la entrevista.

### Rutina

1. El manager delega en el entrenador con `ask_trainer`.
2. Con la fase activa, la experiencia, los días y el equipamiento, el entrenador propone la distribución semanal: sesiones de fuerza y de otras modalidades, ejercicios, series, rango de repeticiones y criterio de progresión.
3. `save_plan` valida el esquema, la entrevista, que estén los criterios de entrenamiento (la sección `training` de `criteria.json`), la duración de la rutina, que todos los ejercicios estén en el catálogo, la duración de la rutina activa (ver el punto 9), las restricciones de las lesiones activas y el volumen semanal por grupo muscular frente a `training.weeklySetsPerMuscleGroup`. Las restricciones se comprueban en los ejercicios, por sus patrones y grupos, y en la actividad de cada día, por los patrones de movimiento con que el entrenador la etiqueta (boxeo o saco: golpeo, impacto y carga sobre la muñeca).
4. Volumen: solo cuenta el grupo principal de cada ejercicio (una serie es una serie de ese grupo). Si todos los días llevan día de la semana, cada día cuenta una vez; si alguno no lo lleva, la rutina indica cuántas sesiones hace por semana (`sessionsPerWeek`, de 1 a 14) y las series de cada día se multiplican por sesiones por semana entre días de la rutina, redondeadas a 0,1: en una rutina A/B de cuatro sesiones, cada día cuenta dos veces. Los días disponibles del perfil no cuentan: son disponibilidad, no sesiones. Por encima del máximo se rechaza; por debajo del mínimo se acepta con una nota de volumen bajo; un grupo grande sin series no rechaza la rutina, porque la fase puede no trabajarlo, pero sale como aviso (ver el punto 13).
5. Un día de la rutina puede llevar día de la semana; si ningún día lo lleva, los días rotan en orden. `/entreno` usa esa regla para mostrar la sesión de hoy: el día de la semana local o el siguiente al último día de la rutina registrado, el más reciente por fecha y luego por orden de registro entre las sesiones y las actividades que lo tienen.
6. Duración: una rutina dura de media lo habitual, el rango `training.routineDurationWeeks` de `criteria.json` (la duración media habitual de una rutina, configurable; no es un criterio clínico). El entrenador elige la de cada rutina dentro del rango y la pasa a `save_plan` en `durationWeeks`; sin ella se usa el valor por defecto y fuera del rango se rechaza. Se guarda en el contenido del plan.
7. Semanas: la semana en curso de una rutina la calcula el código (`routineWeek`) por días naturales de Europe/Madrid desde su inicio: la semana 1 son los días 0 a 6. Una rutina nueva empieza el día local en que se activa; su contenido guarda `startedOn: null`, porque el borrador aún no conoce esa fecha, y así `activate_plan` y el versionado no cambian. Una variación pequeña continúa la serie de la activa: guarda en `startedOn` la fecha local de inicio de la serie y conserva su `durationWeeks`. Una rutina guardada antes de existir la duración cuenta desde su activación con la duración por defecto.
8. Variación pequeña (`isSmallVariation`): los mismos días, con el mismo nombre (sin tildes ni mayúsculas), en el mismo orden y con el mismo día de la semana; las mismas sesiones por semana; el mismo tipo de cada día (ejercicios o actividad, y la misma actividad); y, por día, como mucho `training.maxExerciseSwapsPerDay` ejercicios cambiados, contando lo mayor entre los ejercicios de la activa que no están en la nueva y los nuevos que no estaban, por su clave en el catálogo (un alias es el mismo ejercicio). Las series, las repeticiones, el RIR, las notas, el texto de progresión y la duración e intensidad de una actividad cambian libremente.
9. Antes del mínimo del rango, `save_plan` rechaza una rutina que no sea una variación pequeña de la activa, y explica en qué semana va, desde qué semana se puede cambiar y qué permite una variación pequeña. Se acepta igualmente una rutina nueva si la activa choca con una lesión activa, si la fase activa ya no es la de la rutina activa o si la rutina activa es genérica. `save_plan` devuelve si lo guardado es una rutina nueva (`new`) o una variación (`variation`). Una variación pequeña de la activa de la misma fase continúa siempre su serie, también después del mínimo.
10. El manager y el entrenador ven en su contexto, calculado por código, «Rutina activa: semana N de D» y, a partir de la semana D, que la rutina ha cumplido su duración: el manager ofrece entonces una rutina nueva. Antes del mínimo, ven que solo admite variaciones pequeñas. Ni el manager ni el entrenador rehacen una rutina por capricho.
11. Con lesiones activas, el fisioterapeuta revisa el borrador antes de que llegue al usuario (ver «Revisión de la rutina por el fisioterapeuta»).
12. Confirmación del usuario, `activate_plan` y envío del PDF de la rutina.
13. Revisión por código (`src/domain/routine-rules.ts`): `save_plan` devuelve y guarda `warnings`, que avisan y nunca rechazan. Cubren los grupos grandes sin trabajo o con una sola vez por semana, 48 horas entre dos días que cargan el mismo grupo, un día sin entreno exigente, pierna exigente antes de un deporte intenso, el mínimo de actividad aeróbica, los días que no están en el perfil, las sesiones demasiado largas, el volumen de un principiante y lo propio de cada objetivo. El entrenador corrige lo que tiene arreglo y explica el resto.
14. Objetivo (`goal`): salud, perder grasa, músculo, fuerza, potencia, resistencia, carrera, artes marciales, calistenia o flexibilidad. Sale de la petición o de la fase, se guarda con la rutina y aparece en su PDF. No sustituye al objetivo SMART.
15. Material (`availableEquipment`): el de la petición o, si no lo dice, el del perfil. El entrenador lo traduce a una lista cerrada (gimnasio completo, barra, mancuernas, máquina, polea, goma, banco, barra de dominadas, paralelas…) y `save_plan` rechaza los ejercicios que necesitan otra cosa. La lista vacía es solo el peso corporal.
16. Una actividad puede llevar `details`: intervalos, ritmo o asaltos.
17. Movilidad y estiramientos: son ejercicios del catálogo con `kind` (`mobility` o `stretch`). Van en el día de la rutina, el código los marca, no cuentan como series de su grupo ni como día exigente, y se añaden o quitan sin que la rutina deje de ser una variación. Aductores y cuello son grupos musculares propios, sin aviso de volumen bajo.
18. Métodos (`src/domain/training-methods.ts`): cada ejercicio puede llevar un método (pirámide, pirámide inversa, serie pesada y descarga, drop set, rest-pause, cluster o EMOM), una letra de superserie o circuito, descanso y tempo. `/entreno` y el PDF los explican. El código avisa si no cuadran con un principiante, con un levantamiento pesado o explosivo o con las repeticiones.
19. Cargas (`src/domain/loads.ts`): el máximo se estima con la fórmula de Epley y las series de las últimas ocho semanas de 12 repeticiones o menos, contando las que quedan en reserva. Con `loadPct`, `save_plan` escribe los kilos de partida; el modelo no puede escribirlos. Después manda la doble progresión.
20. Semana de descarga (`deloadWeek`), dentro de la duración: esa semana `/entreno` muestra la mitad de las series de fuerza.
21. Duración de la sesión: `save_plan` estima los minutos de cada día (trabajo, descansos y calentamiento) y avisa si pasan de los que tiene el usuario (`maxSessionMinutes`).

### Revisión de la rutina por el fisioterapeuta

El entrenador diseña la rutina teniendo ya en cuenta cada lesión activa (zona, molestia, diagnóstico y matices), no solo sus restricciones, y la revisa el fisioterapeuta, que solo señala un ejercicio si es necesario: si, tal como está planteado, puede empeorar una lesión activa; nunca por preferencia y, en caso de duda, no. Si hay reparos, el entrenador cambia esos ejercicios y se vuelve a revisar. El bucle lo coordina el código dentro de `ask_trainer` (`src/agents/shared/routine-review.ts`), no los agentes.

1. Solo hay revisión si el entrenador ha guardado un borrador de rutina y hay al menos una lesión activa (con restricciones confirmadas o pendientes). Sin lesiones activas, la rutina va directa, sin llamadas extra.
2. Ronda 1: el fisioterapeuta revisa el borrador con su conocimiento fijo (persona, papel, prompt y criterios) más las lesiones activas, sus restricciones y la rutina. Devuelve una salida estructurada, validada con Zod: `{ concerns: [{ day, exercise, reason, suggestion }] }`; la lista vacía es que está bien. Solo pone reparos ligados a las lesiones activas, concretos y por ejercicio (o por la actividad de un día), sin diagnosticar. El código descarta un reparo sobre un día o un ejercicio que la rutina no tiene.
3. Con reparos y menos de tres revisiones hechas, el código pide al entrenador que corrija ese borrador: la petición lleva los reparos literales y el id del borrador, y le dice que cambie solo los ejercicios señalados y guarde con `save_plan`, como variación o como rutina nueva. El fisioterapeuta revisa el borrador nuevo. Si el entrenador no guarda un borrador nuevo, el bucle termina con los reparos pendientes.
4. Como máximo hay tres revisiones del fisioterapeuta y dos correcciones del entrenador. Los reparos que quedan tras la última revisión se marcan: el código guarda una versión nueva del borrador con `caution` («Cuidado: …», el motivo del fisioterapeuta, hasta 200 caracteres) en cada ejercicio o actividad señalados. `caution` lo escribe solo el código: `save_plan` lo rechaza.
5. Las restricciones registradas siguen siendo un corte absoluto: un ejercicio que las incumple nunca entra en la rutina, ni con «Cuidado». El asterisco es solo para los reparos cualitativos del fisioterapeuta (rango de movimiento, carga, técnica…).
6. Queda pendiente solo el último borrador; los anteriores del bucle se archivan. Si falla una llamada del fisioterapeuta o del entrenador dentro del bucle, se archivan todos sus borradores y `ask_trainer` devuelve que no se pudo completar la revisión: con lesiones activas no se entrega una rutina sin revisar.
7. `ask_trainer` devuelve `review` (rondas y ejercicios con «Cuidado») y cuenta como turno sobre una lesión. La etiqueta sigue siendo la del entrenador.
8. El manager, el entrenador, el fisioterapeuta y `/entreno` muestran un ejercicio con `caution` con «*» y «Cuidado: …»; el manager recuerda que el fisioterapeuta recomienda consultar a un profesional sanitario.
9. El log `routine_review` guarda las rondas, el número de reparos de cada ronda, el resultado (`ok`, `caution` o `failed`) y los tokens del fisioterapeuta.

### Lesiones

1. El usuario cuenta una lesión ya diagnosticada o una molestia sin diagnosticar, en el chat o en el campo «Lesiones o molestias» del formulario del perfil (ese campo no se guarda en el perfil: llega al manager con el aviso del formulario). El manager delega en el fisioterapeuta con `ask_physio`. Las lesiones no van a «otros datos»: solo las registradas por el fisioterapeuta restringen la rutina.
   Si el usuario pide una rutina y menciona una lesión sin registrar, el manager llama primero al fisioterapeuta y después al entrenador, en el mismo turno, para que el código compruebe la rutina contra ella. El entrenador no guarda una rutina mientras se mencione una lesión que no está registrada.
2. El fisioterapeuta recomienda siempre acudir a un profesional sanitario, con más insistencia si no hay diagnóstico o hay señales de alarma. Esa regla vive en su prompt fijo. Como red de seguridad, el código añade el aviso solo si una respuesta sobre una lesión no recomienda ya, con sus palabras, acudir a un profesional (ver «Equipo de agentes»): la del fisioterapeuta al manager, y la respuesta final de un turno en que se llamó al fisioterapeuta (con cualquier resultado), en que el entrenador tocó una lesión (un aviso al registrar un entreno o una actividad, o una rutina rechazada por una lesión) o en que `activate_plan` rechazó una rutina por una lesión.
   Las preguntas de cribado de señales de alarma (golpe o caída, dolor nocturno o en reposo, hinchazón, bloqueo, pérdida de fuerza, hormigueo y las señales de urgencia propias de la zona, como las de la espalda) se hacen una sola vez, juntas, al registrar la lesión. El manager solo vuelve a llamar al fisioterapeuta si la respuesta del usuario cambia algo: una señal de alarma, un dato que cambia la lesión o sus restricciones, o una lesión nueva. Si solo confirma las restricciones o niega las señales de alarma, el manager lo agradece y sigue con el alta sin llamarlo, y la respuesta no es sobre una lesión.
3. Nunca diagnostica: registra con `record_injury` lo que cuenta el usuario y propone restricciones según sus criterios de fisioterapia. Las restricciones son datos de listas cerradas (patrones de movimiento como la carga axial o el golpeo, y grupos musculares), para que el código pueda rechazar los ejercicios que las incumplen; los matices van en texto libre.
4. Las restricciones se aplican desde que se registran. El manager se las presenta al usuario y, solo si las confirma en su mensaje siguiente, las fija con `confirm_injury_restrictions`. Si cambian, vuelven a quedar pendientes.
5. El entrenador ve las lesiones activas y sus restricciones; si hay una rutina activa que choca con ellas, el manager lo ve en su contexto y ofrece adaptarla. Registrar un entreno con un ejercicio restringido, o una actividad con un patrón restringido, no se rechaza: devuelve un aviso.
6. En la vuelta progresiva la lesión sigue activa con menos restricciones; cuando el usuario dice que está recuperado y entrena la zona con normalidad, `update_injury` la marca como resuelta.
7. Ante una señal de urgencia, el manager manda al 112 o a urgencias en ese mismo turno, sin llamar a ningún especialista.

### Registro de entreno

1. El usuario escribe en texto libre, por ejemplo «press banca 4x8 con 80».
2. El manager se lo pasa al entrenador, que normaliza el ejercicio contra el catálogo y pregunta solo si hay ambigüedad; si es un ejercicio nuevo y está claro, lo añade al catálogo.
3. `log_workout` guarda la sesión y las series, en la fecha local de Europe/Madrid. Artes marciales, cardio y otras modalidades van con `log_activity`. Cada registro guarda el día de la rutina al que corresponde, que el manager y el entrenador pasan siempre que lo saben; si no llega y hay una rutina activa, lo deduce el código: para un entreno, el día con más ejercicios en común (por el catálogo, al menos uno; si empatan, el del día de la semana en que se hizo o, si no es ninguno de ellos, ninguno); para una actividad, el día cuya actividad es del mismo tipo.
4. La respuesta compara con la última sesión del mismo ejercicio (serie más pesada y volumen) y da la carga sugerida para la siguiente, ambas calculadas por código.
5. Progresión doble: si todas las series a la carga de trabajo llegan al tope del rango de repeticiones, la carga sube `training.progression.upperBodyIncrementKg` o `lowerBodyIncrementKg` (tren inferior: glúteos, cuádriceps, isquiotibiales y gemelos) y se vuelve al mínimo del rango. Un ejercicio del catálogo con `equipment: "dumbbell"` sube `dumbbellIncrementKg` por mancuerna, si los criterios lo tienen. La carga nueva es siempre el siguiente múltiplo del salto por encima de la actual, para que exista en el gimnasio: con mancuernas de 2 en 2 kg, de 24 se pasa a 26, nunca a 26,5; si no, misma carga y una repetición más. El rango es el de la rutina activa para ese ejercicio o, si no está en ella, `training.progression.defaultRepRange`. El rango es el del día de la rutina en que se hizo, si el ejercicio está en varios. Sin carga, suben las repeticiones hasta el tope del rango y después se propone la siguiente variante de su familia que permitan el material y las lesiones. Un ejercicio por segundos sube de 5 en 5 segundos y no suma kilos al volumen. Sin la sección `training` de `criteria.json`, el entreno se registra y se compara, pero sin carga sugerida.

6. Un entreno contado en varios mensajes el mismo día cuenta como uno, también en el check-in, y se compara con el de un día anterior.
7. Una corrección cambia el registro que ya existe; no crea otro.

### Registro de comidas

1. Cada comida tiene un tipo (desayuno, almuerzo, comida, merienda, cena o extra) y un día; sin día, es de hoy. Las comidas de la dieta no son un máximo ni un mínimo: se registran todas las que se hagan, con las extra que haya.
2. `log_meal` sin `mealId` apunta una comida nueva. Con `mealId` corrige esa, y el código rechaza la llamada si no coinciden el tipo y el día, salvo que el usuario haya pedido cambiarlos (`changeSlot`). Así, un desayuno de hoy no ocupa el sitio de una comida pendiente de ayer.
3. Corregir una comida registrada crea una copia pendiente. La original cuenta hasta que el usuario confirma la copia, que entonces la sustituye.
4. `delete_meal` descarta una pendiente en el momento. Una registrada solo se borra si se preguntó al usuario en un mensaje anterior, de menos de 24 horas.
5. El manager y la dietista ven todas las comidas pendientes y las registradas de los tres últimos días, con su id, su tipo y su día. El código escribe el día en palabras («Desayuno de hoy, sábado 26»).

### Comida por foto

1. El usuario envía una foto, con pie opcional. La foto se procesa en memoria y no se guarda nunca.
2. `analyze_meal_photo` identifica los alimentos y estima los gramos; `lookup_food` aporta las kcal y los macros de cada uno.
3. La dietista guarda la comida con `log_meal` como pendiente, con sus totales calculados por código, y muestra la estimación con el acumulado del día si se confirma. Pide confirmación o corrección, por ejemplo «eran 150 g de arroz».
4. Una corrección llega al manager, que la pasa a la dietista con el id de la comida: `log_meal` corrige la pendiente y conserva su hora.
5. Al confirmar, en un mensaje posterior, el manager llama a `confirm_meal`; la respuesta incluye el acumulado del día frente al objetivo. Hasta entonces la comida no cuenta en los totales.

Prueba comparativa de los modelos de visión (22 de diciembre de 2026). Por decisión de Miguel se hizo con 15 platos de [Nutrition5k](https://github.com/google-research-datasets/Nutrition5k) (Google Research, CC BY 4.0), con cada ingrediente pesado, y no con platos suyos: son platos de cafetería vistos desde arriba, así que con fotos de móvil el error puede ser otro.

| Modelo | Leídos como comida | Error medio en gramos (3 pasadas) | Error medio en kcal (2 pasadas) | Sesgo en kcal por plato |
| --- | --- | --- | --- | --- |
| Claude Sonnet 5.5 | 15/15 | 21-24 % | 27-30 % | de −10 a −17 |
| Claude Opus 5.5 | 15/15 | 26-27 % | 38-41 % | de +22 a +27 |

Las kcal de la tabla emparejan a mano cada alimento con el equivalente de la lista propia, porque la búsqueda en USDA fallaba entonces con los alimentos asados (corregido después, ver «Composición de alimentos»). Resultado: Sonnet 5.5 para las fotos. Si `LLM_MODEL` es ese modelo, `LLM_VISION_MODEL` puede quedarse vacío; con otro, se fija a `anthropic:claude-sonnet-5-5`.

Una comida descrita por texto sigue el mismo flujo sin el paso de visión: el manager la pasa a la dietista con `ask_dietitian`. La estimación por foto es aproximada: se guarda siempre con su confianza y su origen. Si un turno falla, la comida que dejó pendiente se descarta.

### Check-in semanal

1. El programador lo lanza los domingos a las 9:00, o el día y la hora que elija el usuario. `/checkin` lo lanza a mano; si se cerró uno en los tres días anteriores, el automático no llega.
   - El usuario puede avisar hablando de que ese día no le viene bien: `move_checkin` abre el check-in en el momento o lo mueve a otro día y hora, antes del siguiente. Sustituye solo al de esa semana; los demás no cambian.
2. El código envía en un solo mensaje el resumen de los siete días completos anteriores (entrenos hechos frente a los previstos y media de las comidas registradas) y las preguntas: peso, adherencia, energía, hambre y sueño, del 1 al 5, y molestias.
3. Con la respuesta, `record_checkin_answers` guarda el peso en el perfil y evalúa el objetivo. Las respuestas de varios mensajes se suman. Un check-in sin respuesta caduca a los tres días; uno cerrado sin peso lo admite durante ese plazo.
4. En el mismo turno, el manager consulta a la dietista y al entrenador, y al fisioterapeuta si hay molestias. El código adjunta los datos del check-in a las peticiones a la dietista y al entrenador, para que ninguna cifra se pierda por el camino. Resume la semana y propone ajustes coordinados, o ninguno.
5. `save_checkin` cierra el flujo. El código lo rechaza si falta la respuesta de la dietista o del entrenador, o si el objetivo lleva dos semanas seguidas en riesgo y no se propone ningún ajuste.
6. Cualquier cambio de plan pasa por borrador y confirmación.
7. Si el turno que lo cierra falla, el check-in vuelve a quedar abierto con sus respuestas. Si sigue a medias cuando toca el siguiente, el bot pide terminarlo en lugar de empezar otro.

Los entrenos previstos solo se dicen si la rutina activa ya lo estaba al empezar la semana.

### Recordatorios

- Tipos: entreno del día (no llega en descanso ni si ya se ha entrenado), comidas, registro pendiente (solo si falta algo por apuntar) y check-in. También el informe de comidas y entrenos. El check-in, el informe y la pregunta de lo que falta existen desde el principio, uno de cada; los demás, solo si el usuario los pide.
- Se crean y cambian hablando («avísame a las 7:30 los días de entreno»).
- La franja de silencio, de 22:00 a 8:00 por defecto, frena lo que el bot envía por su cuenta. Un aviso que el usuario pide a una hora concreta de esa franja sí llega.
- El programador es propio y sin dependencias: cada 30 segundos mira qué ha vencido desde la última ejecución, en hora de Madrid. Los recordatorios tienen un margen de 5 minutos, que cubre el reinicio de un despliegue; pasado, se descartan.
- Tras una caída, el check-in y el informe se recuperan hasta 48 horas después, fuera del silencio.
- Lo que vence durante una pausa no se envía al reactivar.

## Prompt, criterios y contexto

El comportamiento del agente se define en archivos de texto que Miguel edita sin tocar código.

| Archivo | Contenido | Quién lo escribe |
| --- | --- | --- |
| `knowledge/persona.md` | Rol, tono directo, español, respuestas cortas para móvil, formato compatible con Telegram | Claude Code propone, Miguel revisa |
| `knowledge/manager.md` | La voz del manager, que es quien habla con el usuario: personalidad, forma de hablar y cómo acompaña. No cambia las reglas de `persona.md` ni los números | Claude Code propone, Miguel revisa |
| `knowledge/voz-entrenador.md`, `knowledge/voz-nutricionista.md` | La voz de cada especialista en su propio chat. No cambia las reglas de `persona.md` ni los números | Claude Code propone, Miguel revisa |
| `knowledge/criterios-nutricion.md` | Criterios profesionales de la dietista, con sus fuentes | Claude Code, a partir de guías reconocidas; la dietista los adapta a cada persona |
| `knowledge/entrenador.md` | Papel del entrenador | Claude Code propone, Miguel revisa |
| `knowledge/criterios-entrenamiento.md` | Criterios profesionales del entrenador, con sus fuentes | Claude Code, a partir de guías reconocidas; el entrenador los adapta a cada persona |
| `knowledge/fisioterapeuta.md` | Papel del fisioterapeuta y aviso sanitario | Claude Code propone, Miguel revisa |
| `knowledge/criterios-fisioterapia.md` | Criterios profesionales del fisioterapeuta ante lesiones y molestias, con sus fuentes | Claude Code, a partir de guías reconocidas; el fisioterapeuta los adapta a cada persona |
| `config/criteria.json` | Coeficientes numéricos que usa `src/domain/`, también los de entrenamiento: series semanales por grupo muscular, incrementos y rango de repeticiones de la progresión, duración de una rutina en semanas (`routineDurationWeeks`, la duración media habitual, configurable) y ejercicios que puede cambiar cada día una variación pequeña (`maxExerciseSwapsPerDay`) (sección `training`) | Valores de guías reconocidas, con sus fuentes en `_fuentes` |
| `config/exercises.seed.json` | Catálogo inicial de ejercicios: nombre, alias, grupos y patrones de movimiento | Miguel |

Claude Code entrega los criterios de los tres especialistas, en git, y plantillas `.example` de `criteria.json` y de las listas iniciales de alimentos y de ejercicios, con los apartados y los valores vacíos. Las plantillas se copian a sus nombres reales, que quedan fuera de git, y se rellenan. Ni el usuario ni el manager cambian un criterio profesional: el usuario da sus preferencias y el especialista decide. El agente no arranca hasta que `criteria.json` valida contra su esquema. La sección `training` es opcional, para que un `criteria.json` anterior al entrenador siga valiendo para la nutrición: sin ella, el log lo avisa al arrancar (`criteria_training_missing`), el entrenador no guarda rutinas y no sugiere cargas, la duración de la rutina no aplica, y `activate_plan` sigue comprobando las lesiones de una rutina. Si la sección está, todos sus campos son obligatorios: un `criteria.json` con `training` pero sin `routineDurationWeeks` o `maxExerciseSwapsPerDay` no valida.

Contexto de cada turno, en este orden:

1. Persona y criterios.
2. Perfil y plan activo resumido.
3. Resumen rodante de la conversación antigua.
4. Últimos mensajes, hasta un máximo configurable.

La memoria es persistente y vive en SQLite, ligada al `user_id`: perfil, otros datos, fases, objetivos, planes y lesiones entran en el contexto de cada turno; el historial y su resumen rodante cubren la conversación. Lo pasajero, como un viaje, no se guarda: basta con pedir un plan para ese periodo.

El histórico de entrenos y comidas no entra en el contexto: el modelo lo consulta con herramientas cuando lo necesita. Al superar el máximo de mensajes, los más antiguos se resumen y el resumen sustituye al anterior.

Reglas de comportamiento que debe recoger `persona.md`:

- No inventa datos de registros; si falta un dato, lo pregunta.
- Los criterios los decide el especialista de cada área; si una petición los contradice, lo dice y propone una alternativa.
- Los números de requerimientos y totales salen siempre de una herramienta.
- Ningún plan se activa sin confirmación explícita.

El modelo se elige con `LLM_MODEL` y, de forma opcional, `LLM_VISION_MODEL` para las fotos. `src/agents/shared/model.ts` es el único archivo que conoce los proveedores.

Las instrucciones de cada agente se envían en dos partes. La parte fija (persona, voz o papel, `prompt.md` y criterios) va primero y se marca para la caché de prompts del proveedor; la variable (perfil, fases, plan, resumen y fecha) va después. Así, las llamadas que llegan en menos de cinco minutos leen la parte fija de la caché a una fracción del precio. El log registra los tokens leídos y escritos en caché de cada turno.

## Informe de comidas y entrenos

Dos PDF que calcula el código, sin modelo (decisión del 26 de diciembre de 2026).

- Llegan el día 1 de cada mes a las 9:00, con el mes anterior; con `/informe`, con lo que va de mes (el día 1, el mes anterior), y hablando, con las fechas que se pidan, hasta 92 días. El envío puede ser semanal, mensual o ninguno.
- Comidas: por día, kcal previstas, ingeridas y desvío; del periodo, medias, macronutrientes y días dentro del objetivo según `kcalTolerancePct`. El objetivo de cada día es el de la dieta activa ese día (`activated_at` y `retired_at` de `plans`). Un día sin comidas apuntadas no cuenta como 0 kcal: queda fuera de las medias, igual que el día en curso.
- Entrenos: días entrenados, sesiones previstas hechas y sin hacer, tipos, tiempo, gasto estimado y evolución de las cargas. Una sesión hecha otro día de su semana cuenta como hecha. Lo que el usuario dijo que no hizo se distingue de lo que no apuntó.
- Gasto: MET × peso × horas, en `src/domain/energy.ts`, con los valores del Compendium de 2024 (Herrmann et al.). Qué valor corresponde a cada intensidad es criterio práctico del proyecto. El pádel no figura y usa el tenis de dobles. Una actividad sin valor sale «sin estimación». Si no consta la duración de una sesión de fuerza, se calcula con la de la rutina y se marca.
- A las 21:30, el recordatorio `log` pide las comidas principales y el entreno que falten. Puede ser diario, semanal o mensual; en los dos últimos repasa los días desde el anterior.
- Con el informe corporal en pausa por salud no hay informe de comidas, ni calorías en el de entrenos, ni preguntas por las comidas.

## Medidas e informe corporal

Corparex es una calculadora sin publicar y no guarda datos: en lugar de conectarla, el bot reutiliza su informe en PDF y sus fórmulas (decisión del 23 de diciembre de 2026).

- `ProgressSource` sigue siendo el único punto por el que el agente lee la evolución. `body_measurements` (cintura, cadera, peso y % de grasa medido, una fila por día) es el único registro con fechas: escriben en él el check-in, el perfil, el formulario y las medidas, y manda lo último que se dio. El perfil guarda siempre el valor más reciente.
- `src/domain/body.ts` calcula IMC, gasto en reposo y diario (con `corparex-formulas`), grasa estimada (fórmula de Palafolls, con IMC y cintura), masa magra e índices de cintura. Una medición de grasa del usuario de los últimos 60 días tiene prioridad sobre la estimación. La estimación se presenta como tal y no se califica: sale alta en casi cualquier persona con peso normal.
- La masa magra es el peso menos la grasa, para que sumen 100 %. El rango saludable de grasa depende del sexo y la edad (Gallagher et al., 2000), y el índice cintura-altura usa los tramos de NICE.
- El informe llega al guardar medidas, al pedirlo y con `/cuerpo`, sin modelo. La cintura y la cadera cuentan durante 14 días. Con embarazo o señales de un trastorno alimentario, el manager lo pone en pausa y el código no guarda medidas ni envía el informe, tampoco con `/cuerpo`. No se registra en `documents`: se regenera desde los datos.
- La dietista recibe la evolución en su contexto, calculada por código.

## Correo

Añadido el 27 de diciembre de 2026, a petición de Miguel.

- `/correo` envía todo sin modelo: dieta y rutina activas, informes de comidas y entrenos de los tres últimos meses e informe corporal con todas las mediciones. Con texto detrás, o hablando, el manager elige las partes con `send_email`.
- El bot nunca envía un correo por su cuenta. La dirección es fija (`EMAIL_TO`): ni el modelo ni un mensaje pueden cambiarla. Como mucho, un correo por mensaje del usuario.
- Son los mismos PDF que en el chat, preparados por código. Lo que no exista o falle se dice, y el resto se envía. Con la pausa por salud, no va el informe corporal, ni las comidas.
- Sale por SMTP de Gmail con una contraseña de aplicación y TLS obligatorio (`src/email/`), con `nodemailer`, que no tiene dependencias. Sin `GMAIL_USER`, el bot avisa de que no está configurado.

## Seguridad y privacidad

El bot solo atiende a un usuario y no expone ningún puerto; los datos de salud se quedan en el VPS salvo lo que viaja al proveedor del LLM.

- Lista blanca: solo se procesa el `TELEGRAM_ALLOWED_USER_ID`; el resto se ignora sin responder y se registra el intento.
- Red: long polling es una conexión saliente, así que `docker-compose.yml` no publica puertos.
- Secretos: solo en `.env`, fuera de git y con permisos 600.
- Contenedor: usuario sin privilegios y sistema de archivos de solo lectura salvo `/app/data` y `/app/copias`.
- Datos que salen del VPS: el texto y las fotos de cada turno van al proveedor del LLM, y las notas de voz, al de `LLM_TRANSCRIPTION_MODEL`. El proveedor se elige conociendo sus condiciones de retención. Las consultas de `search_web` van a Brave Search, sin nombres ni datos del perfil; la del fisioterapeuta incluye el término del diagnóstico.
- Correo: cuando el usuario lo pide, sus planes e informes salen hacia Gmail y quedan en su buzón.
- Fotos y audios: se procesan en memoria y no se guardan. Queda en el historial el texto de la nota de voz.
- Logs: estructurados, sin contenido de mensajes ni datos del perfil en nivel `info`.
- Gasto: máximo de pasos y de tokens por turno (`MAX_TURN_TOKENS`, 3 000 000 entre todos los agentes) y tope diario de llamadas (`DAILY_CALL_LIMIT`, 200, con los reintentos); al superarlo, el bot avisa y deja de llamar al modelo hasta medianoche, aunque haya un turno a medias. Lo que resuelve el código sigue funcionando. El log lleva cada noche una línea `daily_usage` por agente.
- Inyección de instrucciones: el pie de foto, el texto que aparezca en una imagen y los resultados de una búsqueda web son datos, no órdenes.
- Copias: cada noche a las 4:00, o al arrancar si faltaba, en `copias/`, fuera del volumen de datos; se conservan 14. Llevan la base de datos y los archivos de `config/`, no el `.env`. Si falla, el bot avisa por Telegram. `deploy/restore.sh` las restaura. Están en el mismo servidor: no protegen de perderlo.

## Repositorio público y aviso de salud

El código se publica en un repositorio público de GitHub; los datos, los secretos y los archivos reales de `config/` nunca entran en git.

| Va al repositorio | Queda fuera (`.gitignore`) |
| --- | --- |
| Código, tests, `Dockerfile`, `docker-compose.yml` | `data/` (SQLite, exportaciones), `copias/` y `backups/` |
| `.env.example` sin valores | `.env` |
| `config/criteria.example.json`, `config/foods.seed.example.json`, `config/foods.seed.sources.example.json`, `config/exercises.seed.example.json`, `config/pdf.example.json` | `config/criteria.json`, `config/foods.seed.json`, `config/foods.seed.sources.json`, `config/exercises.seed.json`, `config/pdf.json` y su logotipo |
| `knowledge/`: personalidad, papeles y criterios profesionales | — |
| `README.md`, `LICENSE`, `SPEC.md`, `AGENTS.md` | Logs y cualquier captura con datos reales |

Reglas para mantenerlo limpio:

- Los tests y los ejemplos usan un perfil ficticio, nunca datos de Miguel.
- Un escáner de secretos se ejecuta antes de cada commit y en la integración continua.
- Antes de hacer público el repositorio se revisa el historial completo de git, no solo el último commit.
- El repositorio se publica bajo la licencia GPLv3, de código libre y con cláusula de ausencia de garantía; el archivo LICENSE lleva su texto íntegro.

El `README.md` abre con este aviso, antes de la descripción técnica:

> **Aviso.** Este repositorio es un proyecto personal y una muestra de código. El agente está configurado por y para su autor, dietista y entrenador personal, con criterios redactados con IA a partir de guías públicas. No es un producto sanitario ni un servicio de asesoramiento nutricional, deportivo o médico, y no sustituye a un profesional. Las estimaciones de calorías y macros, sobre todo las hechas a partir de fotos, son aproximadas. Si lo despliegas, lo haces bajo tu responsabilidad: consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, en especial si tienes una patología, tomas medicación, estás embarazada o eres menor de edad. El software se ofrece «tal cual», sin garantías.

El bot muestra una versión corta del mismo aviso con el primer mensaje que recibe en una instalación nueva, sea `/start` o cualquier otro.

El aviso cubre el uso del código por terceros. Si el bot se abriera a otros usuarios, pasaría a tratar datos de salud ajenos y haría falta revisar la protección de datos con un profesional antes de hacerlo.

## Despliegue

El agente corre en el VPS como un único servicio de Docker Compose, sin puertos publicados y con los datos en un volumen.

- `Dockerfile` en varias etapas: compila TypeScript y deja una imagen final solo con dependencias de producción y usuario sin privilegios.
- `docker-compose.yml`: servicio `coach`, `restart: unless-stopped`, `env_file: .env`, volúmenes `./data:/app/data` y `./copias:/app/copias`, montaje de solo lectura de `knowledge/` y `config/`, límite de memoria y comprobación de salud.
- Las migraciones se aplican solas al arrancar.

| Variable | Uso |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Token que entrega BotFather |
| `TELEGRAM_BOT_TOKEN_TRAINER`, `TELEGRAM_BOT_TOKEN_DIETITIAN` | Tokens de los bots del entrenador y de la nutricionista; opcionales: sin ellos, todo se atiende en el principal. No pueden repetirse |
| `TELEGRAM_ALLOWED_USER_ID` | ID numérico de Telegram de Miguel |
| `LLM_MODEL` | Proveedor y modelo de texto; valor inicial: Claude Sonnet 5.5 (claude-sonnet-5-5) |
| `LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN`, `LLM_MODEL_TRAINER`, `LLM_MODEL_PHYSIO`, `LLM_MODEL_TRANSLATOR` | Modelo de cada agente, opcional; si falta, se usa `LLM_MODEL`. Para el traductor se recomienda `anthropic:claude-haiku-5-5` |
| `LLM_VISION_MODEL` | Modelo para las fotos, vacío al inicio; si falta, se usa `LLM_MODEL` |
| `LLM_TRANSCRIPTION_MODEL` | Modelo que pasa a texto las notas de voz, de `google` u `openai`; opcional: sin él no se escuchan. Recomendado: `google:gemini-transcribe-1` |
| Clave del proveedor | Clave de API de Anthropic, creada en la organización de Claude Console vinculada al plan Max de Miguel, que incluye 100 $ de crédito mensual. El crédito no se acumula y, al agotarse, las peticiones se paran hasta el ciclo siguiente: el bot debe avisar al usuario en ese caso |
| `TZ` | `Europe/Madrid` |
| `DB_PATH` | Ruta del archivo SQLite dentro del volumen |
| `MAX_STEPS`, `MAX_TURN_TOKENS`, `DAILY_CALL_LIMIT` | Límites de pasos y de tokens por turno, y de llamadas al día |
| `BACKUP_DIR` | Carpeta de las copias nocturnas; por defecto, `copias` |
| `LOG_LEVEL` | Nivel de log |
| `BRAVE_SEARCH_API_KEY` | Clave de Brave Search; opcional: sin ella no hay búsqueda web |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `EMAIL_TO` | Cuenta que envía los correos, su contraseña de aplicación y dirección que los recibe (por defecto, la misma cuenta); opcionales |
| `PROFILE_FORM_URL` | Dirección HTTPS del formulario del perfil (Mini App); opcional |

Puesta en marcha:

1. Crear el bot con BotFather y guardar el token.
2. Obtener el ID numérico de Telegram del usuario.
3. Clonar el repositorio en el VPS y crear `.env` a partir de `.env.example`.
4. Copiar las plantillas de `config/` a sus nombres reales y rellenarlas.
5. Ejecutar `docker compose up -d --build`.
6. Escribir `/start` al bot.

La actualización es automática: un temporizador del VPS (`deploy/`) despliega cada commit de `main` con la CI en verde, con copia previa de la base de datos y vuelta atrás si la versión nueva no arranca sana. A mano basta `git pull` y repetir el paso 5. El `README.md` recoge estos mismos pasos.

## Fases de implementación

La implementación va en fases, de la 0 a la 11; ninguna empieza hasta que la anterior cumple su criterio de aceptación.

| Fase | Entrega | Criterio de aceptación |
| --- | --- | --- |
| 0. Esqueleto | Repositorio, TypeScript estricto, configuración con Zod, Docker, `.gitignore`, `README.md` con el aviso, bot eco con lista blanca | `docker compose up` arranca limpio; el bot responde solo al ID permitido; el escáner de secretos pasa |
| 1. Núcleo y manager | Bucle del agente con el AI SDK, manager, SQLite con `user_id`, historial, perfil, alta inicial, objetivo por fases y objetivos SMART | Completar `/start` deja el perfil y las fases guardados; cambiar `LLM_MODEL` a otro proveedor no exige tocar código |
| 2. Dietista | `src/domain/`, `criteria.json`, especialista de dieta, planes con validación y versiones, búsqueda de alimentos con caché y lista inicial, presupuesto y lista de la compra | Las fórmulas pasan tests con casos calculados a mano; un plan fuera de tolerancia o de presupuesto se rechaza; activar exige confirmación; un alimento repetido se resuelve desde la caché; la lista de la compra suma bien |
| 3. Entrenador y fisioterapeuta | Especialista de entrenamiento, rutina, registro de entrenos y de otras actividades, catálogo de ejercicios y progresión; fisioterapeuta con registro de lesiones y restricciones | «Press banca 4x8 con 80» crea una sesión con 4 series; una sesión de artes marciales queda registrada; la respuesta compara con la sesión anterior; una rutina que incumple una restricción activa se rechaza; toda respuesta sobre una lesión recomienda acudir a un profesional; los tests de enrutado pasan |
| 4. PDF | Generador común con las plantillas de dieta y de rutina | Activar un plan envía su PDF por Telegram; el contenido del PDF coincide con el plan guardado |
| 5. Comidas por foto | Visión con salida estructurada, confirmación y totales del día; prueba comparativa de Sonnet 5.5 y Opus 5.5 con 10 a 15 platos pesados | Foto, estimación, corrección y registro funcionan de extremo a extremo; `/hoy` suma bien; el error en gramos y kcal de cada modelo queda documentado y decide el valor de `LLM_VISION_MODEL` |
| 6. Búsqueda web | Herramienta `search_web` con la API de Brave Search detrás de una interfaz `WebSearchSource`, para lo que el bot no obtiene con sus herramientas y algún precio suelto | Una búsqueda devuelve resultados con su fuente citada; un valor nutricional o un precio sacado de la web se guarda como estimado y con su URL; ninguna búsqueda sale sin `BRAVE_SEARCH_API_KEY`; los tests no llaman a la API |
| 7. Proactividad | Programador, recordatorios, franja de silencio y check-in semanal coordinado por el manager | Un recordatorio llega a su hora en Europe/Madrid y sobrevive a un reinicio; el check-in consulta a los especialistas y queda guardado |
| 8. Operación | Copias, `/exportar`, límites de gasto y logs | Restaurar una copia en una instalación limpia funciona; el tope diario corta las llamadas |
| 9. Informe corporal | Medidas, `BodyProgressSource`, informe en PDF con el diseño de Corparex y `/cuerpo` | Al dar las medidas llega el PDF; con la segunda fecha, muestra la evolución |
| 10. Un chat para cada especialista | Bots del entrenador y de la nutricionista, con su voz, historial por chat y memoria compartida | Sin los tokens nuevos nada cambia; en el chat del entrenador se registra un entreno y se activa una rutina sin llamar al manager, y lo equivalente con la dieta y las comidas; lo contado en un chat llega a los otros; las protecciones valen en los tres |
| 11. Consultas entre especialistas | Una consulta de solo lectura por mensaje entre el entrenador y la dietista | «Mañana hago pierna, ¿qué ceno?» se responde en el chat del entrenador con datos de la dietista; no hay una segunda consulta, el consultado no escribe y su fallo no tumba la respuesta |

Reglas de trabajo para Claude Code:

- Una fase por rama y por pull request, con sus tests.
- Tests con Vitest y el LLM simulado; ninguna llamada real en los tests.
- Consultar la documentación vigente del AI SDK y de grammY antes de usar su API.
- No añadir dependencias fuera de las de este documento sin justificarlo en el pull request.
- No inventar valores ni fuentes en `criteria.json` ni en los criterios: salen de guías reconocidas, y lo que sea criterio práctico se dice.
- Ante una ambigüedad de este documento, preguntar antes de decidir.

## Preguntas abiertas

Estas decisiones son de Miguel y conviene cerrarlas antes de la fase indicada.

- [x] Modelo de cada agente: los tres con Sonnet 5.5, o uno más barato para el manager. Antes de la fase 1. Resuelto: cada agente tiene su variable (`LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN`, `LLM_MODEL_TRAINER`, `LLM_MODEL_PHYSIO`) con `LLM_MODEL` de reserva; la elección se hace en `.env`, sin tocar código.
- [x] Límites de `criteria.json` para validar que un objetivo es alcanzable, como el ritmo máximo de cambio de peso. Antes de la fase 1. Resuelto: rangos saludables (mínimo, valor por defecto y máximo), déficit diario máximo, mínimo de kcal para adultos, peso objetivo saludable y proteína sobre un peso de referencia (ver «Prompt, criterios y contexto»).
- [x] Valores de `criteria.json` y contenido de los archivos de criterios. Resuelto el 23 de diciembre de 2026: Miguel decide que los criterios son del especialista y no del paciente; se redactan a partir de guías reconocidas, con sus fuentes, y van en git. Los valores de `criteria.json` siguen fuera de git, con sus fuentes anotadas.
- [x] Lista inicial de alimentos comunes para `foods.seed.json`, con su precio por kilo y su grupo de intercambio. Durante la fase 2. Resuelto: Miguel encarga la lista a Claude, que la genera con `npm run foods:seed` desde USDA (73 alimentos, con precios aproximados de supermercados españoles de diciembre de 2026); Miguel la revisa.
- [ ] Catálogo inicial de ejercicios para `exercises.seed.json`, con sus grupos y patrones de movimiento, y contenido de `criterios-fisioterapia.md`. Durante la fase 3. En parte: Miguel encarga el catálogo a Claude (74 ejercicios, fuera de git), pendiente de su revisión; `criterios-fisioterapia.md`, escrito.
- [x] Presupuesto semanal de comida. Antes de la fase 2. Resuelto: es un dato del perfil (`weeklyFoodBudgetEur`) que el usuario da en el formulario.
- [x] Diseño y cabecera de los PDF. Antes de la fase 4. Resuelto: en esta versión, sin marca (solo el título del documento), con el estilo de los informes de Corparex (banda de color con el título, Helvetica y tablas con encabezados de color) sobre una paleta neutra; nombre, subtítulo, logotipo y colores, opcionales, en `config/pdf.json` (ver «Generador de PDF»).
- [x] Día y hora del check-in semanal y franja de silencio. Antes de la fase 7. Resuelto: domingos a las 9:00 y silencio de 22:00 a 8:00 (Europe/Madrid); los dos se cambian hablando con el bot.
- [x] Dónde guarda Corparex los datos hoy y por qué vía los entregará al agente. Resuelto: no los guarda ni está publicado; el bot reutiliza su informe en PDF (ver «Medidas e informe corporal»).
- [x] Búsqueda en internet. Resuelto: fase propia después de la 5, con una API de búsqueda propia (Brave Search) detrás de una interfaz, para que funcione con cualquier modelo; solo para lo que el bot no obtiene con sus herramientas y algún precio suelto.

## Fuentes

- [AI SDK 7](https://vercel.com/blog/ai-sdk-7), blog de Vercel, 25 de junio de 2026: versión vigente y `ToolLoopAgent`.
- [grammY](https://github.com/grammyjs/grammy), repositorio oficial: entornos soportados y arranque con long polling.
- [Créditos mensuales de API para planes Max, Ultra y Team](https://support.claude.com/es/articles/17154008-creditos-mensuales-de-api-para-planes-max-ultra-y-team), soporte de Claude: importe, vinculación con Claude Console y qué ocurre al agotarse.
- [FoodData Central API Guide](https://fdc.nal.usda.gov/api-guide), USDA: límite de peticiones, clave y licencia CC0.
- [Open Food Facts API](https://openfoodfacts.github.io/openfoodfacts-server/api), documentación oficial: límites por minuto, User-Agent y licencia ODbL.

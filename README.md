# ai-fitness-bot

> **Aviso.** Este repositorio es un proyecto personal y una muestra de código. El agente está configurado por y para su autor, dietista y entrenador personal, con criterios redactados con IA a partir de guías públicas. No es un producto sanitario ni un servicio de asesoramiento nutricional, deportivo o médico, y no sustituye a un profesional. Las estimaciones de calorías y macros, sobre todo las hechas a partir de fotos, son aproximadas. Si lo despliegas, lo haces bajo tu responsabilidad: consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, en especial si tienes una patología, tomas medicación, estás embarazada o eres menor de edad. El software se ofrece «tal cual», sin garantías.

Agente de IA que hace de preparador físico personal por Telegram: crea y ajusta una dieta y una rutina de entrenamiento, registra entrenos y comidas, y hace un seguimiento semanal.

## Estado

**Un chat para cada especialista** (fase 10, opcional): además del bot principal, puedes hablar directamente con el entrenador y con la nutricionista, cada uno en su propio bot y con su voz. Comparten tu perfil, tus planes, tus lesiones y lo hablado en los otros chats, y se consultan entre ellos: pregúntale al entrenador «mañana hago pierna, ¿qué ceno?» y te responderá con lo que diga la nutricionista. El principal sigue haciéndolo todo y es el único que escribe por iniciativa propia.

Fase 9 (informe corporal): dile tu cintura, tu cadera y tu peso y recibes un informe en PDF con tu composición corporal y su evolución; también con `/cuerpo`.

**Notas de voz**: háblale al bot como le escribes. Pasa el audio a texto, te enseña lo que ha entendido («🎤 …») y te responde. Admite hasta 5 minutos y el audio no se guarda.

**Correo**: `/correo` te envía la dieta y la rutina activas, los informes de comidas y entrenos de los tres últimos meses, con la evolución de las cargas, y el informe corporal con todo tu historial de peso y medidas. También puedes pedir solo una parte («mándame la rutina por correo»). El bot nunca lo envía por su cuenta y solo escribe a la dirección configurada.

**Cambiar de meta**: `/meta` te enseña la actual y te pregunta por la nueva; también vale `/meta perder peso`, o `/goal`. El manager te propone las fases y nada cambia hasta que lo confirmas.

**Informe de comidas y entrenos**, el día 1 de cada mes a las 9:00 o cuando quieras con `/informe`, en dos PDF: las calorías de cada día frente a las de la dieta que tenías activa, y los entrenos hechos frente a los previstos, con una estimación del gasto. A las 21:30 el bot te pregunta por las comidas o el entreno que falten por apuntar; si está todo, no escribe. Las dos cosas se cambian hablando: «hazlo semanal», «pregúntame a las 21:00», «no me lo envíes».

En la fase 7 llegó la proactividad: el bot también escribe por iniciativa propia, en hora de Madrid.

- **Recordatorios** que pides hablando («avísame a las 7:30 los días de entreno»): el entreno del día, las comidas o lo que te falte por registrar. `/recordatorios` los lista y `/pausa` los corta y los reactiva. De 22:00 a 8:00 solo llegan los que pidas a una hora concreta de esa franja, que también puedes cambiar.
- **Check-in semanal**, los domingos a las 9:00 o con `/checkin`: resume tus entrenos y tus comidas y te pregunta por el peso, la adherencia, la energía, el hambre, el sueño y las molestias. Si ese día no puedes, dilo («el domingo no estoy, hagámoslo ahora», «mejor el viernes a las 18:00») y se mueve solo el de esa semana. Con tu respuesta, el manager consulta a la dietista y al entrenador y propone ajustes, o ninguno. El código dice si tu objetivo de peso va bien o está en riesgo. Los planes solo cambian si lo confirmas.
- Los avisos los escribe el código, sin llamar al modelo.

En la fase 6 llegó la búsqueda web: la dietista y el entrenador buscan en internet lo que no obtienen con sus herramientas, y algún precio suelto; el fisioterapeuta, solo sobre una lesión que un profesional ya haya diagnosticado. Citan siempre la fuente. Un valor o un precio de la web se guarda como estimado, con su URL y solo si el código encuentra las cifras en el extracto; si lo corriges, manda tu dato. Es opcional: sin clave de Brave Search no hay búsqueda.

En la fase 5 llegaron las comidas por foto: además del alta inicial, el objetivo por fases y los objetivos SMART de la fase 1, de la dietista de la fase 2, del entrenador y el fisioterapeuta de la fase 3 y de los PDF de la fase 4, el bot registra lo que comes.

- Envía una foto del plato, con un pie si quieres («después del entreno»). Un modelo de visión reconoce los alimentos y estima los gramos; la dietista busca cada alimento y calcula las kcal y los macros por código, nunca el modelo. Te muestra la estimación con lo que te quedaría del día y espera: la corriges («eran 150 g de arroz») o la confirmas, y solo cuenta cuando dices que sí. También puedes contar una comida por texto. Cada comida se guarda con su origen (foto o texto) y su confianza; la foto no se guarda nunca.
- La foto de una etiqueta nutricional guarda el producto en tus alimentos, con sus valores por 100 g. Cualquier otra imagen pasa al manager, que solo recibe una descripción.
- `/hoy` muestra, sin llamar al modelo, las comidas confirmadas de hoy, su total, lo que te queda frente a la dieta activa (o lo que va por encima), la comida pendiente si la hay y el entreno del día.
- Si un turno falla, la comida que quedó pendiente se descarta.

En la fase 4 llegaron los PDF:

- Al activar un plan, el bot te envía su PDF junto a la respuesta, y `/pdf` te reenvía los de la dieta y la rutina activas. Los genera el código a partir del plan guardado, sin llamar al modelo. El de la dieta separa cada cosa en su página: el objetivo diario, el menú semanal en una hoja apaisada, cómo se prepara cada comida, los macronutrientes de cada día frente al objetivo, el detalle de cada alimento y la lista de la compra por secciones de la tienda, con una casilla junto a cada producto y el coste aproximado. El de la rutina empieza con la semana de un vistazo y dedica una página a cada día, con una ficha por ejercicio (series × repeticiones, RIR, descanso y notas) y un dibujo de los músculos que trabaja; al final, la progresión y las series semanales por grupo muscular. Los ejercicios con un reparo del fisioterapeuta van con «*» y «Cuidado: …», y con lesiones activas recomienda consultar a un profesional. Cada PDF lleva la versión del plan, la fecha y un aviso de salud al pie. Si el PDF falla, el plan se activa igual y el bot te dice que lo pidas con `/pdf`.

En la fase 3 llegaron dos especialistas más:

- El entrenador prepara la rutina de la fase activa con ejercicios de tu catálogo y la valida por código: volumen semanal por grupo muscular dentro de tus rangos (en una rutina por rotación, según las sesiones por semana) y sin ejercicios ni actividades que choquen con una lesión activa. Cada rutina dura las semanas que fija el entrenador dentro de la duración media habitual de una rutina (configurable en `criteria.json`); antes del mínimo solo admite variaciones pequeñas, salvo por una lesión, un cambio de fase o una rutina genérica, y al cumplir su duración el manager ofrece una nueva. Registra los entrenos en texto libre («press banca 4x8 con 80») y las sesiones de otras modalidades, como las artes marciales, con el día de la rutina al que corresponden; corrige o borra un registro si lo pides; compara cada ejercicio con la sesión anterior y sugiere la carga de la siguiente, y el historial trae sus totales, todo calculado por código. `/entreno` muestra la sesión que toca hoy sin llamar al modelo. Si un turno falla, los entrenos que registró se descartan, para que no se dupliquen al repetirlo.
- La rutina se hace para lo que buscas (perder grasa, músculo, fuerza, potencia, resistencia, carrera, artes marciales, calistenia, flexibilidad o salud) y con lo que tienes: un gimnasio, algo de material en casa o solo tu cuerpo. El código rechaza los ejercicios que piden otro material y avisa al entrenador de los desequilibrios: grupos sin trabajar, falta de descanso o poca actividad aeróbica. Sin carga, propone la siguiente variante cuando completas el rango. Ante un síntoma de alarma o una enfermedad sin valorar, no hay rutina hasta que la vea un médico.
- Las rutinas llevan movilidad y estiramientos cuando aportan algo, trabajo de cuello y aductores si tu deporte lo pide, y métodos como superseries, pirámides o drop sets con su explicación. Si pides cargas por porcentaje, el código calcula los kilos con tus registros; también puede haber una semana de descarga.
- El fisioterapeuta registra lesiones y molestias, nunca diagnostica y recomienda siempre acudir a un profesional sanitario; si una respuesta sobre una lesión lo olvida, el código añade el aviso. Propone restricciones (movimientos y grupos musculares que evitar) que se aplican desde ese momento y que confirmas en el mensaje siguiente; si chocan con la rutina activa, el manager ofrece adaptarla. Con una lesión activa, revisa además cada borrador de rutina antes de que te llegue: si tiene reparos, el entrenador cambia esos ejercicios y se revisa de nuevo, hasta tres veces; lo que quede se marca con «*» y «Cuidado: …». El bucle lo coordina el código, no los agentes, y un ejercicio que incumple una restricción nunca entra en la rutina.

Si la entrevista no está completa, el bot lo avisa y ofrece una dieta o una rutina genérica. Un plan solo se activa cuando lo confirmas. El diseño completo está en [`SPEC.md`](SPEC.md).

## Comandos

Todo se puede pedir hablando; los comandos son atajos. En el chat del entrenador funcionan `/start`, `/entreno` y `/pdf`; en el de la nutricionista, `/start`, `/hoy` y `/pdf`. El resto, en el principal.

| Comando | Qué hace |
| --- | --- |
| `/start` | Abre el formulario del perfil, si aún no está completo. |
| `/meta` (o `/goal`) | Enseña tu meta y te pregunta por la nueva. También admite texto: `/meta perder peso`. |
| `/hoy` (o `/today`) | Las comidas confirmadas de hoy, su total, lo que te queda y el entreno del día. |
| `/entreno` (o `/workout`) | La sesión que toca hoy. |
| `/pdf` | Reenvía los PDF de la dieta y la rutina activas. |
| `/informe` (o `/report`) | Los informes de comidas y entrenos de lo que va de mes, en PDF. El día 1, los del mes anterior. |
| `/cuerpo` (o `/body`) | El informe de composición corporal, en PDF. |
| `/correo` (o `/email`) | Te envía por correo tus planes, tus informes y tu evolución. También admite texto: `/correo la rutina`. |
| `/checkin` | Empieza el check-in semanal cuando quieras. |
| `/recordatorios` (o `/reminders`) | Lista tus recordatorios. |
| `/pausa` (o `/pause`) | Pausa todos los avisos, también el check-in; otra vez, los reactiva. |
| `/gasto` (o `/usage`) | Lo que llevas usado del límite diario de llamadas al modelo. |
| `/exportar` (o `/export`) | Todos tus datos en un archivo JSON. |

## Qué hará

- Crear y ajustar una dieta y una rutina según los objetivos del usuario.
- Registrar lesiones y molestias, recomendar siempre acudir a un profesional sanitario y adaptar la rutina a ellas.
- Registrar entrenos (ejercicios, series, repeticiones, cargas) y seguir la progresión.
- Estimar calorías y macros de una comida a partir de una foto, con confirmación del usuario.
- Escribir por iniciativa propia: check-in semanal y recordatorios configurables.

## Cómo está planteado

- **Un equipo de agentes.** Un manager conversa y delega en una dietista, un entrenador y un fisioterapeuta. Los dos primeros pueden atender también su propio chat.
- **Un solo usuario.** El bot atiende únicamente al ID de Telegram autorizado.
- **Primero la entrevista.** Una dieta o una rutina a medida exige el perfil, las fases y el objetivo SMART; mientras falten, el bot avisa y ofrece una genérica.
- **Los números los calcula el código.** El modelo conversa y decide qué herramienta usar; los requerimientos, los totales y las validaciones salen de funciones deterministas con tests.
- **Los criterios son de cada especialista.** Están en `knowledge/criterios-*.md`, con sus fuentes; el usuario es el paciente: da sus preferencias y el especialista decide.
- **Agnóstico al modelo.** El proveedor y el modelo de lenguaje se eligen con variables de entorno.
- **Datos fuera de git.** La base de datos, las claves y los archivos reales de `config/` no se publican.

## Stack previsto

TypeScript sobre Node, grammY para Telegram, AI SDK para el modelo de lenguaje, SQLite para los datos, @react-pdf/renderer para los PDF, Vitest para los tests y Docker Compose para el despliegue.

## Puesta en marcha

Requisitos: Docker con Docker Compose.

1. Crea el bot con [BotFather](https://t.me/BotFather) y guarda el token.
2. Obtén tu ID numérico de Telegram (por ejemplo, con un bot como @userinfobot).
3. Clona el repositorio y crea `.env` a partir de `.env.example`, con permisos restringidos:

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

   Rellena como mínimo:

   - `TELEGRAM_BOT_TOKEN` y `TELEGRAM_ALLOWED_USER_ID`.
   - `LLM_MODEL`, con el formato `proveedor:modelo`; por ejemplo `anthropic:claude-sonnet-5-5`. Los proveedores disponibles son `anthropic`, `openai` y `google`, y cambiar de uno a otro no exige tocar código.
   - La clave del proveedor elegido: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` o `GOOGLE_GENERATIVE_AI_API_KEY`.

   Cada agente puede usar su propio modelo con `LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN`, `LLM_MODEL_TRAINER`, `LLM_MODEL_PHYSIO` y `LLM_MODEL_TRANSLATOR`; si falta alguno, usa `LLM_MODEL`. El traductor pasa al español los nombres de los alimentos de USDA, que llegan en inglés; basta un modelo pequeño y barato, como `anthropic:claude-haiku-5-5`.

   Opcionales, para hablar directamente con cada especialista:

   - `TELEGRAM_BOT_TOKEN_TRAINER` y `TELEGRAM_BOT_TOKEN_DIETITIAN`: crea otro bot con BotFather para cada uno, con el nombre y la foto que quieras, y pon aquí su token. Puedes activar solo uno. Tras reiniciar, abre cada bot y pulsa «Iniciar»: Telegram no deja que un bot escriba primero. El log dice cuáles están activos (`specialist_bots`) y si alguno falla (`specialist_bot_failed`).

   Opcionales, para las fuentes externas de alimentos y precios:

   - `USDA_API_KEY`: clave gratuita de [USDA FoodData Central](https://fdc.nal.usda.gov/api-key-signup). Sin ella, el bot no busca alimentos genéricos en USDA.
   - `OFF_USER_AGENT`: identificador propio para Open Food Facts y Open Prices, con el formato `NombreApp/versión (contacto)`. Sin él, no se consultan productos por código de barras ni precios.

   Opcional, para las notas de voz:

   - `LLM_TRANSCRIPTION_MODEL`: modelo que las pasa a texto, de `google` o de `openai` (Claude no transcribe audio), con la clave de ese proveedor. Recomendado: `google:gemini-transcribe-1`, con una clave de [Google AI Studio](https://aistudio.google.com/apikey). A diciembre de 2026 tiene cuota gratuita (300 audios al día) y, con facturación, cuesta unos 0,003 $ por minuto. El audio llega a ese proveedor: lee sus condiciones, porque en la cuota gratuita pueden permitirle usarlo para mejorar sus productos. Sin esta variable, el bot no escucha audios.

   Opcional, para recibir tus planes e informes por correo:

   - `GMAIL_USER` y `GMAIL_APP_PASSWORD`: cuenta de Gmail que los envía y su [contraseña de aplicación](https://myaccount.google.com/apppasswords), que exige la verificación en dos pasos y se anula al cambiar la contraseña de Google.
   - `EMAIL_TO`: dirección que los recibe; vacía, la misma cuenta. Los PDF llevan datos de salud y quedan guardados en ese buzón.

   Opcional, para buscar en internet:

   - `BRAVE_SEARCH_API_KEY`: clave de [Brave Search](https://brave.com/search/api/). A diciembre de 2026 cuesta 5 $ por cada 1.000 búsquedas, con 5 $ de crédito gratuito al mes, y el alta pide una tarjeta. Sin ella, ningún agente busca. Las consultas llegan a Brave; los agentes tienen la instrucción de no incluir datos personales, pero la del fisioterapeuta lleva el término del diagnóstico.

   Opcional, para el formulario del perfil dentro de Telegram:

   - `PROFILE_FORM_URL`: dirección de `webapp/perfil.html` publicada en HTTPS. El repositorio la publica en GitHub Pages con el flujo `.github/workflows/pages.yml` (en *Settings › Pages*, fuente «GitHub Actions»). Sin ella, el bot ofrece el formulario como archivo `.txt`.

   El resto de variables están explicadas en `.env.example`.
4. Crea la carpeta de datos. En Linux, el contenedor corre con el usuario sin privilegios `node` (UID 1000), que debe poder escribir en ella:

   ```sh
   mkdir -p data copias
   sudo chown 1000:1000 data copias
   ```

5. Copia las plantillas de `config/` a sus nombres reales y rellénalas. Los archivos reales quedan fuera de git:

   ```sh
   cp config/criteria.example.json config/criteria.json
   cp config/foods.seed.example.json config/foods.seed.json
   cp config/exercises.seed.example.json config/exercises.seed.json
   ```

   - `config/criteria.json` lleva los límites como rangos saludables (mínimo, valor por defecto y máximo): ritmo de cambio de peso de los objetivos, déficit y superávit calórico, proteína por kg y grasa; además, el déficit máximo en kcal, las calorías mínimas para adultos, los umbrales de composición corporal (IMC y % de grasa) y las tolerancias del plan. El bot es solo para adultos. La dietista ajusta cada usuario dentro de los rangos y el código retira cualquier dieta que se salga de ellos. La sección `training` lleva el rango de series semanales por grupo muscular y la progresión: kg que se suben en tren superior y en tren inferior, y el rango de repeticiones por defecto; también la duración de una rutina en semanas (`routineDurationWeeks`, un rango con la duración media habitual de una rutina, no un criterio clínico) y cuántos ejercicios puede cambiar cada día una variación pequeña (`maxExerciseSwapsPerDay`). Mientras falte o no valide, el bot funciona pero no fija objetivos SMART ni valida dietas ni rutinas, y lo avisa en el log al arrancar (`criteria_unavailable`). La sección `training` es opcional: un `criteria.json` de la fase 2, sin ella, sigue valiendo para la nutrición (y la retirada de dietas fuera de rango), pero el entrenador no guarda rutinas ni sugiere cargas (los entrenos se registran igual) y el log lo avisa al arrancar (`criteria_training_missing`). Para activarla, cópiala de la plantilla y rellénala.
   - `config/foods.seed.json` es tu lista de alimentos: valores por 100 g, precio por kilo, grupo de alimento (`foodGroup`, para las frecuencias semanales de la dieta), grupo de intercambio, sección de la tienda y, en los cocinados, su alimento crudo y su rendimiento. Se carga en cada arranque sin pisar las correcciones que hagas hablando con el bot (`foods_seed_loaded` o `foods_seed_unavailable` en el log).
     Puedes escribirla a mano o generarla desde USDA: copia `config/foods.seed.sources.example.json` a `config/foods.seed.sources.json` (fuera de git), pon por cada alimento su nombre en español y su identificador de USDA FoodData Central (`usdaFdcId`), más tus precios, grupos y secciones, y ejecuta `npm run foods:seed` con `USDA_API_KEY` en `.env`. El script trae de USDA los valores por 100 g y el peso de una pieza, calcula el rendimiento de los cocinados con el macro principal del alimento crudo y del cocinado, y escribe `config/foods.seed.json` citando el alimento de USDA de cada valor. Edita las fuentes, no la lista generada: los alimentos que añadas a mano a la lista y que no estén en las fuentes se conservan. Con la lista cargada, el bot resuelve esos alimentos sin consultar USDA ni traducir.
   - `config/exercises.seed.json` es tu catálogo de ejercicios: nombre, alias, grupo muscular principal, grupos secundarios y patrones de movimiento (las listas válidas están en la plantilla). Los patrones permiten al código rechazar los ejercicios que incumplen una lesión. Es opcional: el bot ya trae un catálogo base de más de 400 ejercicios, contrastado con [free-exercise-db](https://github.com/yuhonas/free-exercise-db), y un ejercicio de tu lista manda sobre el de la base con el mismo nombre. Se carga en cada arranque sin pisar los ejercicios que el entrenador añade hablando con el bot (`exercises_seed_loaded` o `exercises_seed_unavailable` en el log).
   - Opcional: `config/pdf.json` personaliza la cabecera de los PDF. Sin él, los PDF llevan solo su título («Dieta» o «Rutina»), sin marca y en colores neutros. Para usarlo, copia `config/pdf.example.json` a `config/pdf.json` (fuera de git) y añade los campos que quieras: `brandName` (nombre sobre el título), `subtitle`, `logoPath` (un PNG o JPEG, relativo a `config/`; también queda fuera de git) y `colors`, con colores hexadecimales que sustituyen a los neutros (los nombres están en la plantilla). Si el archivo no es válido, el bot arranca igual con los valores neutros y el log dice qué campo falla (`pdf_config_invalid`).

6. Arranca el servicio:

   ```sh
   docker compose up -d --build
   ```

7. Escribe `/start`, o cualquier mensaje, al bot desde tu cuenta de Telegram. La primera vez muestra un aviso breve y el botón «📝 Rellenar mi perfil», que abre el formulario dentro de Telegram; si no se abre, «No se abre el formulario» te lo envía como archivo para rellenarlo y devolverlo. Después, el manager acuerda contigo las fases del objetivo. Cualquier otra cuenta, grupo o canal se ignora sin respuesta.

Para actualizar a mano: `git pull` y repite el paso 6. Las migraciones de la base de datos se aplican solas al arrancar. Si falta o es inválida alguna variable, el contenedor sale con un error que nombra la variable sin mostrar su valor (`docker compose logs coach`).

El comportamiento del bot se ajusta sin tocar código en `knowledge/persona.md` (tono y reglas comunes), `knowledge/manager.md` (la voz del bot principal), `knowledge/voz-entrenador.md` y `knowledge/voz-nutricionista.md` (las de sus chats), `knowledge/dietista.md`, `knowledge/entrenador.md` y `knowledge/fisioterapeuta.md` (papel de cada especialista) y `knowledge/criterios-*.md` (sus criterios profesionales); después basta con reiniciar el servicio (`docker compose restart`). Si el servidor se actualiza solo, cámbialos por pull request: con cambios locales, deja de actualizarse. Las instrucciones técnicas de cada agente están en `src/agents/<agente>/prompt.md`.

El servicio no publica ningún puerto: usa long polling, una conexión saliente. Corre con el sistema de archivos en solo lectura salvo `data/` y `copias/`, y su comprobación de salud verifica que la conexión con Telegram sigue viva.

### Copias de seguridad

Cada noche a las 4:00 el bot guarda una copia en `copias/AAAA-MM-DD/` y conserva las 14 últimas; si estaba apagado, la hace al arrancar. Lleva la base de datos y tus archivos de `config/`. El `.env` no se copia: guarda tus claves aparte. Si una copia falla, el bot te avisa por Telegram.

Para restaurar una, en la misma instalación o en una nueva con su `.env`:

```sh
deploy/restore.sh copias/2026-01-15
```

El script para el bot, pone la copia en su sitio y lo arranca. Lo que hubiera antes queda apartado en `data/antes-de-restaurar-<fecha>/`. Los archivos de la copia son del usuario del contenedor (UID 1000): si el tuyo es otro, ejecútalo con `sudo`.

Los cambios que hagas a mano en `knowledge/` no van en la copia: esos archivos están en git.

Las copias están en el mismo servidor, así que no te protegen si lo pierdes: llévate alguna fuera de vez en cuando. `/exportar` te envía todos tus datos en un JSON para consultarlos, pero el script no restaura desde él.

### Límites de gasto

Entre todos los agentes, el bot hace como mucho 200 llamadas al modelo al día (`DAILY_CALL_LIMIT`). Al llegar, avisa y no llama más hasta medianoche; los avisos, `/hoy`, `/entreno`, `/pdf`, `/informe`, `/cuerpo` y `/exportar` siguen funcionando. `/gasto` enseña lo que llevas. `MAX_TURN_TOKENS` corta un solo mensaje que se dispare.

### Actualización automática

`deploy/` lleva un script y un temporizador de systemd para que el servidor se actualice solo. Cada 3 minutos mira si `main` tiene un commit nuevo y, si su CI está en verde, construye la imagen, para el bot, copia la base de datos en `backups/` (guarda las 10 últimas) y arranca la versión nueva. Si no llega a estar sana, vuelve al commit, la imagen y la base de datos anteriores, y no reintenta ese commit. El servidor solo hace conexiones salientes: no hay claves de despliegue ni secretos en la CI.

Con el bot ya en marcha, desde la carpeta del repositorio (revisa antes el usuario y la ruta del `.service`, y la dirección del repositorio en `update.sh` si usas un fork):

```sh
sudo install -m 755 deploy/update.sh /usr/local/bin/ai-fitness-bot-update
sudo install -m 644 deploy/ai-fitness-bot-update.service deploy/ai-fitness-bot-update.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-fitness-bot-update.timer
```

- Ver qué ha hecho: `journalctl -u ai-fitness-bot-update`.
- Pausarla: `sudo systemctl stop ai-fitness-bot-update.timer`.
- No actualiza si hay cambios locales en archivos del repositorio, como `knowledge/persona.md`: hazlos por pull request. Los archivos fuera de git (`.env`, `config/criteria.json`…) no se tocan.
- Los cambios en `deploy/` no se instalan solos: repite los comandos anteriores.

## Desarrollo

Requisitos: Node 26 LTS (ver `.nvmrc`) y npm.

```sh
npm install
npm run hooks:install   # activa el escáner de secretos antes de cada commit
npm test                # tests con Vitest, sin llamadas a Telegram ni a modelos (modelo simulado)
npm run typecheck
npm run dev             # arranca el bot leyendo .env, con recarga al guardar
npm run chat            # habla con el equipo desde la terminal, sin Telegram
npm run chat -- entrenador      # lo mismo, en el chat del entrenador (o nutricionista)
npm run bench:vision    # compara modelos de visión con platos pesados (datos en data/vision-bench/)
```

Con el bot desplegado, haz las pruebas locales con `npm run chat`. `npm run dev` necesita un bot de pruebas con su propio token: Telegram solo admite un proceso por token.

`npm run chat` monta el mismo equipo de agentes que el bot, pero lee y escribe en la terminal. Solo necesita `LLM_MODEL` y la clave de su proveedor en `.env`: no pide el token de Telegram ni tu ID. Usa un usuario ficticio y su propia base de datos (`data/chat.sqlite`, o la ruta de `CHAT_DB_PATH`), así que no toca los datos del bot. El registro va a `data/chat.log`. El formulario del perfil se recibe como archivo: el chat lo guarda en `data/perfil.txt` y lo devuelves con `/archivo data/perfil.txt`. Una foto se envía con `/foto <ruta> [pie]` y un audio, con `/audio <ruta>`. Los PDF de los planes también se guardan en `data/`. Escribe `/salir` o pulsa Ctrl+C para terminar. No forma parte de la imagen de Docker.

`npm run bench:vision` decide qué modelo lee mejor las fotos de comida. Pon en `data/vision-bench/` (fuera de git) las fotos de 10 a 15 platos que hayas pesado y un `dishes.json` con lo que dijo la báscula, alimento a alimento, con el nombre que tiene en tu lista de alimentos (el formato está al principio de `src/bench-vision.ts`). El script pasa cada foto por cada modelo (por defecto Claude Sonnet 5.5 y Claude Opus 5.5; otros, como argumentos en formato `proveedor:modelo`), busca los alimentos de la báscula y los de la estimación con la misma búsqueda que la dietista, y escribe en `data/vision-bench/` el error medio y el sesgo de cada modelo en gramos y en kcal, plato a plato. Necesita la clave de cada proveedor y, para los alimentos que no estén en tu lista, `USDA_API_KEY`. Cada ejecución cuesta las llamadas al modelo de visión.

El hook `pre-commit` ejecuta [gitleaks](https://github.com/gitleaks/gitleaks) sobre los cambios preparados: usa el binario si está instalado (`brew install gitleaks`) y, si no, su imagen de Docker. La integración continua repite el escaneo sobre todo el historial, además de los tipos, los tests y la imagen de Docker.

## Fuentes de datos nutricionales y de precios

Los valores nutricionales y los precios salen de datos. Si ninguna fuente tiene un alimento, el modelo puede estimarlo como último recurso, y queda marcado como estimado:

- [USDA FoodData Central](https://fdc.nal.usda.gov/), para alimentos genéricos. Dominio público (CC0). Fuente: U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.
- [Open Food Facts](https://world.openfoodfacts.org/), para productos envasados por código de barras. Base de datos bajo licencia [ODbL](https://opendatacommons.org/licenses/odbl/1-0/); sus datos se guardan en una tabla propia.
- [Open Prices](https://prices.openfoodfacts.org/), de Open Food Facts, para los precios que no están en tu lista de alimentos. Bajo licencia ODbL, en una tabla propia. El coste de la dieta es siempre aproximado.
- [Brave Search](https://brave.com/search/api/), opcional, para un dato o un precio que no está en las anteriores. Se guarda como estimado, con la URL de su página.

El IMC, la tasa metabólica basal y el gasto diario salen del paquete [corparex-formulas](https://github.com/lopezgalan-miguel/corparex-formulas), compartido con Corparex para que los dos den los mismos números.

## Licencia

Publicado bajo la licencia [GPLv3](LICENSE).

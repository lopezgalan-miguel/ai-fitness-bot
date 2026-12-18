# ai-fitness-bot

> **Aviso.** Este repositorio es un proyecto personal y una muestra de código. El agente está configurado por y para su autor, dietista y entrenador personal, con sus propios criterios. No es un producto sanitario ni un servicio de asesoramiento nutricional, deportivo o médico, y no sustituye a un profesional. Las estimaciones de calorías y macros, sobre todo las hechas a partir de fotos, son aproximadas. Si lo despliegas, lo haces bajo tu responsabilidad: consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, en especial si tienes una patología, tomas medicación, estás embarazada o eres menor de edad. El software se ofrece «tal cual», sin garantías.

Agente de IA que hace de preparador físico personal por Telegram: crea y ajusta una dieta y una rutina de entrenamiento, registra entrenos y comidas, y hace un seguimiento semanal.

## Estado

Fase 1 (núcleo y manager): el bot conversa con un modelo de lenguaje, guarda el historial en SQLite y, con `/start`, hace el alta inicial. Recoge el perfil, acuerda el objetivo por fases y propone un objetivo SMART de peso para la fase activa, que solo se fija cuando el usuario lo confirma. El dietista y el entrenador llegan en las fases siguientes. El diseño completo está en [`SPEC.md`](SPEC.md).

## Qué hará

- Crear y ajustar una dieta y una rutina según los objetivos del usuario.
- Registrar entrenos (ejercicios, series, repeticiones, cargas) y seguir la progresión.
- Estimar calorías y macros de una comida a partir de una foto, con confirmación del usuario.
- Escribir por iniciativa propia: check-in semanal y recordatorios configurables.

## Cómo está planteado

- **Un solo usuario.** El bot atiende únicamente al ID de Telegram autorizado.
- **Los números los calcula el código.** El modelo conversa y decide qué herramienta usar; los requerimientos, los totales y las validaciones salen de funciones deterministas con tests.
- **Los criterios profesionales son del autor.** Viven en archivos de configuración fuera del repositorio; aquí solo hay plantillas.
- **Agnóstico al modelo.** El proveedor y el modelo de lenguaje se eligen con variables de entorno.
- **Datos fuera de git.** La base de datos, las claves y los criterios reales no se publican.

## Stack previsto

TypeScript sobre Node, grammY para Telegram, AI SDK para el modelo de lenguaje, SQLite para los datos, Vitest para los tests y Docker Compose para el despliegue.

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

   Cada agente puede usar su propio modelo con `LLM_MODEL_MANAGER`, `LLM_MODEL_DIETITIAN` y `LLM_MODEL_TRAINER`; si falta alguno, usa `LLM_MODEL`. El resto de variables están explicadas en `.env.example`.
4. Crea la carpeta de datos. En Linux, el contenedor corre con el usuario sin privilegios `node` (UID 1000), que debe poder escribir en ella:

   ```sh
   mkdir -p data
   sudo chown 1000:1000 data
   ```

5. Copia las plantillas de criterios a sus nombres reales y rellénalas con los tuyos. Los archivos reales quedan fuera de git:

   ```sh
   cp config/criteria.example.json config/criteria.json
   cp knowledge/criterios-nutricion.example.md knowledge/criterios-nutricion.md
   cp knowledge/criterios-entrenamiento.example.md knowledge/criterios-entrenamiento.md
   ```

   Mientras `config/criteria.json` falte o no valide, el bot funciona pero no fija objetivos SMART, y lo avisa en el log al arrancar (`criteria_unavailable`).

6. Arranca el servicio:

   ```sh
   docker compose up -d --build
   ```

7. Escribe `/start` al bot desde tu cuenta de Telegram. La primera vez muestra un aviso breve y empieza el alta. Cualquier otra cuenta, grupo o canal se ignora sin respuesta.

Para actualizar: `git pull` y repite el paso 6. Las migraciones de la base de datos se aplican solas al arrancar. Si falta o es inválida alguna variable, el contenedor sale con un error que nombra la variable sin mostrar su valor (`docker compose logs coach`).

El comportamiento del bot se ajusta sin tocar código en `knowledge/persona.md` (tono y reglas comunes) y en tus archivos de criterios; después basta con reiniciar el servicio (`docker compose restart`). Las instrucciones técnicas de cada agente están en `src/agents/<agente>/prompt.md`.

El servicio no publica ningún puerto: usa long polling, una conexión saliente. Corre con el sistema de archivos en solo lectura salvo `data/`, y su comprobación de salud verifica que la conexión con Telegram sigue viva.

## Desarrollo

Requisitos: Node 26 LTS (ver `.nvmrc`) y npm.

```sh
npm install
npm run hooks:install   # activa el escáner de secretos antes de cada commit
npm test                # tests con Vitest, sin llamadas a Telegram ni a modelos (modelo simulado)
npm run typecheck
npm run dev             # arranca el bot leyendo .env, con recarga al guardar
```

El hook `pre-commit` ejecuta [gitleaks](https://github.com/gitleaks/gitleaks) sobre los cambios preparados: usa el binario si está instalado (`brew install gitleaks`) y, si no, su imagen de Docker. La integración continua repite el escaneo sobre todo el historial, además de los tipos, los tests y la imagen de Docker.

## Fuentes de datos nutricionales

- [USDA FoodData Central](https://fdc.nal.usda.gov/) para alimentos genéricos.
- [Open Food Facts](https://world.openfoodfacts.org/) para productos envasados, bajo licencia ODbL.

## Licencia

Publicado bajo la licencia [GPLv3](LICENSE).

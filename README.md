# ai-fitness-bot

> **Aviso.** Este repositorio es un proyecto personal y una muestra de código. El agente está configurado por y para su autor, dietista y entrenador personal, con sus propios criterios. No es un producto sanitario ni un servicio de asesoramiento nutricional, deportivo o médico, y no sustituye a un profesional. Las estimaciones de calorías y macros, sobre todo las hechas a partir de fotos, son aproximadas. Si lo despliegas, lo haces bajo tu responsabilidad: consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, en especial si tienes una patología, tomas medicación, estás embarazada o eres menor de edad. El software se ofrece «tal cual», sin garantías.

Agente de IA que hace de preparador físico personal por Telegram: crea y ajusta una dieta y una rutina de entrenamiento, registra entrenos y comidas, y hace un seguimiento semanal.

## Estado

Fase 0 (esqueleto): el bot arranca, valida su configuración y responde con eco solo al usuario autorizado. El diseño completo está en [`SPEC.md`](SPEC.md) y el resto se construye por fases.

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

   Rellena `TELEGRAM_BOT_TOKEN` y `TELEGRAM_ALLOWED_USER_ID`; el resto de variables llegan con las fases siguientes.
4. Crea la carpeta de datos. En Linux, el contenedor corre con el usuario sin privilegios `node` (UID 1000), que debe poder escribir en ella:

   ```sh
   mkdir -p data
   sudo chown 1000:1000 data
   ```

5. Arranca el servicio:

   ```sh
   docker compose up -d --build
   ```

6. Escribe al bot desde tu cuenta de Telegram. En esta fase responde con el mismo texto; cualquier otra cuenta, grupo o canal se ignora sin respuesta.

Para actualizar: `git pull` y repite el paso 5. Si falta o es inválida alguna variable, el contenedor sale con un error que nombra la variable sin mostrar su valor (`docker compose logs coach`).

El servicio no publica ningún puerto: usa long polling, una conexión saliente. Corre con el sistema de archivos en solo lectura salvo `data/`, y su comprobación de salud verifica que la conexión con Telegram sigue viva.

## Desarrollo

Requisitos: Node 26 LTS (ver `.nvmrc`) y npm.

```sh
npm install
npm run hooks:install   # activa el escáner de secretos antes de cada commit
npm test                # tests con Vitest, sin llamadas a Telegram ni a modelos
npm run typecheck
npm run dev             # arranca el bot leyendo .env, con recarga al guardar
```

El hook `pre-commit` ejecuta [gitleaks](https://github.com/gitleaks/gitleaks) sobre los cambios preparados: usa el binario si está instalado (`brew install gitleaks`) y, si no, su imagen de Docker. La integración continua repite el escaneo sobre todo el historial, además de los tipos, los tests y la imagen de Docker.

## Fuentes de datos nutricionales

- [USDA FoodData Central](https://fdc.nal.usda.gov/) para alimentos genéricos.
- [Open Food Facts](https://world.openfoodfacts.org/) para productos envasados, bajo licencia ODbL.

## Licencia

Publicado bajo la licencia [GPLv3](LICENSE).

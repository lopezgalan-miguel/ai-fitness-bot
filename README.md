# ai-fitness-bot

> **Aviso.** Este repositorio es un proyecto personal y una muestra de código. El agente está configurado por y para su autor, dietista y entrenador personal, con sus propios criterios. No es un producto sanitario ni un servicio de asesoramiento nutricional, deportivo o médico, y no sustituye a un profesional. Las estimaciones de calorías y macros, sobre todo las hechas a partir de fotos, son aproximadas. Si lo despliegas, lo haces bajo tu responsabilidad: consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, en especial si tienes una patología, tomas medicación, estás embarazada o eres menor de edad. El software se ofrece «tal cual», sin garantías.

Agente de IA que hace de preparador físico personal por Telegram: crea y ajusta una dieta y una rutina de entrenamiento, registra entrenos y comidas, y hace un seguimiento semanal.

## Estado

En fase inicial. Todavía no hay código: este repositorio se irá construyendo por fases.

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

## Fuentes de datos nutricionales

- [USDA FoodData Central](https://fdc.nal.usda.gov/) para alimentos genéricos.
- [Open Food Facts](https://world.openfoodfacts.org/) para productos envasados, bajo licencia ODbL.

## Licencia

El proyecto se publicará bajo la licencia GPLv3. El archivo `LICENSE` se añadirá junto con el primer código.

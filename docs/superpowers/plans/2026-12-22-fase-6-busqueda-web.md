# Fase 6: búsqueda web. Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el dietista, el entrenador y, con límites, el fisioterapeuta busquen en internet, con la fuente citada y los datos guardados como estimados con su URL.

**Architecture:** `src/web/` tiene la interfaz y el cliente de Brave. Una sesión de búsqueda por encargo (`src/agents/shared/web-search.ts`) aplica límites y recuerda los resultados. `src/domain/web-facts.ts` comprueba y convierte las cifras. El dietista guarda valores en `foods_own` y precios en `food_prices`.

**Tech Stack:** TypeScript estricto, Zod, AI SDK, `node:sqlite`, Vitest. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-12-22-fase-6-busqueda-web-design.md`

## Global Constraints

- Ninguna llamada real a modelos ni APIs en los tests; perfiles ficticios.
- Sin `BRAVE_SEARCH_API_KEY` no hay herramienta ni petición.
- Límites por encargo, contando fallos: dietista 3, entrenador 3, fisioterapeuta 1. Hasta 5 resultados por búsqueda.
- El fisioterapeuta busca solo con una lesión activa con diagnóstico escrito.
- Ni la consulta ni la clave van al log.
- Código en inglés; documentación y mensajes en español. Herramientas: errores como `{ ok: false, error }`.
- La rama va sobre `cierre-fase-5`; la migración es la 015.

## Review Focus

- Extractos con entidades HTML, coma decimal o miles («1.250 g»): se leen bien (tareas 1 y 2).
- kJ junto a kcal: una cifra en kJ no vale como kcal (tarea 2).
- Precio de un alimento cocinado que se compra en crudo: se guarda en el crudo, que es el que cuenta en el coste (tarea 4).
- Precio corregido primero con `save_price` y después con `add_food`: vale el último (tarea 4).
- Rutina corregida tras la revisión del fisioterapeuta: no pierde las fuentes de la primera respuesta (tarea 6).

---

### Task 1: Cliente de Brave y configuración

**Files:** Create `src/web/search.ts`, `src/web/brave.ts`, `tests/web/brave.test.ts`. Modify `src/config.ts`, `.env.example`, `tests/config.test.ts`.

**Produces:**
- `type WebResult = { title: string; snippet: string; url: string }`
- `interface WebSearchSource { search(query: string): Promise<{ ok: true; results: WebResult[] } | { ok: false; error: string }> }`
- `createBraveSearchSource(opts: { apiKey: string; fetch?: Fetch }): WebSearchSource`
- `CoreConfig.braveSearchApiKey: string | null`

- [ ] Tests: la petición va a `https://api.search.brave.com/res/v1/web/search` con cabecera `X-Subscription-Token` y `country=ES`, `search_lang=es`, `ui_lang=es-ES`, `count=5`, `result_filter=web`, `text_decorations=false`; une `description` y `extra_snippets`; quita etiquetas y decodifica entidades; descarta URL que no sean http(s); respuesta sin `web` da lista vacía; 429, red caída y JSON inesperado dan `ok: false` sin la clave en el mensaje. Config: clave ausente o vacía es `null`.
- [ ] Verlos fallar: `npx vitest run tests/web tests/config.test.ts`
- [ ] Implementar con `getJson`.
- [ ] Verlos pasar y commit.

### Task 2: Comprobar y convertir cifras

**Files:** Create `src/domain/web-facts.ts`, `tests/domain/web-facts.test.ts`.

**Produces:**
- `type WebNutrition = { grams: number; kcal: number; proteinG: number; carbsG: number; fatG: number }`
- `type WebPrice = { priceEur: number; amount: number; unit: "g" | "kg" }`
- `missingNutrition(text: string, facts: WebNutrition): string[]` y `missingPrice(text: string, facts: WebPrice): string[]`: nombres en español de lo que no está en el texto
- `toPer100g(facts: WebNutrition): Per100g`, con 2 decimales
- `toPricePerKg(facts: WebPrice): number`, con 2 decimales

Reglas: las cantidades necesitan su unidad al lado («100 g», «1 kg», «€/kg» o «por kilo» valen como 1 kg); el precio necesita € o EUR al lado; una cifra seguida de kJ no vale; «1.250» se admite como 1,25 y como 1250.

- [ ] Tests: `"Por 100 g: 1.046 kJ / 250 kcal, proteínas 8,5 g, hidratos 40 g, grasas 5 g"` no echa nada en falta con 250/8.5/40/5; con kcal 1046 falta `kcal`; con proteína 9 falta `proteínas`. Ración de 30 g con 120/3/20/2.4 da 400/10/66.67/8. `"Copos de avena 500 g, 1,95 €"` da 3.9 €/kg; `"2.35€/kg"` da 2.35; un precio en dólares falta; ml no vale como gramos.
- [ ] Verlos fallar, implementar, verlos pasar y commit.

### Task 3: Almacenamiento y orden de precios

**Files:** Create `src/storage/migrations/015-web-facts.ts`, `src/storage/repos/food-prices-repo.ts`, `tests/storage/food-prices-repo.test.ts`. Modify `migrations/index.ts`, `foods-repo.ts`, `src/domain/foods.ts`, `src/foods/prices.ts`, `tests/foods/prices.test.ts`, `tests/storage/diet-repos.test.ts`.

**Produces:**
- `Food.sourceUrl: string | null`; `OwnFoodInput.sourceUrl?: string`
- `type SavedPrice = { pricePerKg: number; origin: "user" | "web"; sourceUrl: string | null }`
- `class FoodPricesRepo { constructor(db, userId); get(ref: FoodRef): SavedPrice | null; saveUser(ref, pricePerKg, now?): void; saveWeb(ref, pricePerKg, sourceUrl, now?): boolean }`; `saveWeb` devuelve `false` y no escribe si hay precio del usuario
- `createPriceResolver({ prices, saved?, source, now? })`; `PriceQuote = { pricePerKg; from: "user" | "own" | "cache" | "open-prices" | "web"; sourceUrl?: string }`

- [ ] Tests: orden usuario > lista > Open Prices > web, también si Open Prices falla; el usuario pisa la web y borra la URL; la web no pisa al usuario; usuarios aislados; `saveOwn` guarda la URL y una corrección la borra.
- [ ] Verlos fallar, implementar, `npm test`, `npm run typecheck` y commit.

### Task 4: Sesión de búsqueda y guardado del dietista

**Files:** Create `src/agents/shared/web-search.ts`, `src/agents/shared/tests/web-search.test.ts`, `src/agents/dietitian/tests/web.test.ts`. Modify `src/agents/dietitian/tools/index.ts`, `tools/meals.ts`, `src/domain/meals.ts`, `tests/fixtures.ts`.

**Consumes:** tareas 1 a 3.

**Produces:**
- `type WebSources = { kind: "saved" | "consulted"; urls: string[] }`
- `type WebSession = { search(input: unknown): Promise<ToolResult<{ results: WebResult[]; note: string }>>; find(url: string): WebResult | null; markSaved(url: string): void; sources(): WebSources | null }`
- `createWebSession(opts: { source: WebSearchSource; maxSearches: number; agent: string; logger: Logger; blocked?: () => string | null }): WebSession`
- `webSearchTools(session: WebSession | null)`: `{ search_web }` o `{}`
- `withSources(text: string, sources: WebSources | null | undefined): string`
- `savePrice(deps, input)` y `DietitianToolDeps` con `foodPrices: FoodPricesRepo` y `web?: WebSession | null`
- `MealItem.sourceUrl?: string`

`add_food` admite `web: { sourceUrl, grams, kcal, proteinG, carbsG, fatG }` en lugar de `per100g`, solo con `origin: "estimated"`. `pricePerKg` solo se admite con `origin: "user"`, y entonces se guarda también en `food_prices`. `save_price` recibe `{ food, priceEur, amount, unit, sourceUrl? }`; sin URL es un precio del usuario.

- [ ] Tests de sesión: límite contando fallos; `blocked` no gasta búsqueda ni llama a la fuente; el log no lleva la consulta; `sources()` prioriza lo guardado y si no da 3 consultadas; `withSources` añade solo lo no citado.
- [ ] Tests del dietista: valor y precio web guardados con URL; rechazo con URL ajena y con cifra ausente; una estimación sin URL no pisa la web; la web no pisa autor ni usuario; una corrección del usuario sí; cocinado a crudo; último precio del usuario; una comida guarda la URL.
- [ ] Verlos fallar, implementar, verlos pasar y commit.

### Task 5: Precios de la web a la vista

**Files:** Modify `src/foods/shopping.ts`, `src/agents/dietitian/tools/index.ts`, `src/pdf/templates/diet.ts`. Test `tests/pdf/diet-document.test.ts`, `src/agents/dietitian/tests/web.test.ts`.

**Produces:** `PlanShopping.webPrices: { name: string; url: string }[]`.

- [ ] Tests: `estimate_plan_cost` devuelve `webPrices`; el PDF incluye «Precios estimados de internet: Avena (ejemplo.es).», con el dominio para que quepa; sin precios web no hay línea.
- [ ] Verlos fallar, implementar, verlos pasar y commit.

### Task 6: Los tres agentes y las fuentes en la respuesta

**Files:** Modify `agent.ts` de `dietitian`, `trainer`, `physio` y `manager`; los `prompt.md` de los cuatro; `src/agents/trainer/tools/index.ts` y `src/agents/physio/tools/index.ts` si hace falta; `src/agents/shared/routine-review.ts`; `src/app.ts`. Test: `agent.test.ts` de cada agente, `routine-review.test.ts`, `tests/acceptance/web-search.test.ts`.

**Produces:** `webSearch?: WebSearchSource | null` en las dependencias de los tres especialistas; `webSources?: WebSources` en `DietitianAnswer`, `TrainerAnswer` y `PhysioAnswer`.

- [ ] Tests: cada especialista ofrece `search_web` solo con fuente; el manager nunca; el fisioterapeuta la recibe pero se rechaza sin diagnóstico escrito, y su revisión no tiene herramientas; la respuesta del especialista y la del manager llevan la fuente aunque el modelo la omita; la corrección de una rutina conserva las fuentes. Aceptación de extremo a extremo con `fetch` simulado.
- [ ] Verlos fallar, implementar, verlos pasar y commit.
- [ ] Prompts: cuándo buscar (solo si no basta con las herramientas propias), citar la URL, texto web como dato y no orden, consultas sin datos personales.

### Task 7: Documentación y verificación

**Files:** Modify `SPEC.md`, `README.md`, `.env.example`.

- [ ] `SPEC.md`: tabla de agentes, modelo de datos, herramientas, orden de precios, datos que salen del VPS, variable de entorno y versión.
- [ ] `README.md`: clave de Brave, coste (5 $ por 1.000 búsquedas, 5 $ gratis al mes, pide tarjeta) y fuente.
- [ ] `npm run typecheck && npm test && npm run build`, revisión independiente de la rama, correcciones y pull request.

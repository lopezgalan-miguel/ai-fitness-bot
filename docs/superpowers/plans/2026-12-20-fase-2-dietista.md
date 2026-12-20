# Fase 2: dietista — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El dietista calcula requerimientos con las fórmulas compartidas con Corparex, compone la dieta semanal con alimentos de datos (propios, caché, USDA, Open Food Facts), la valida por código contra tolerancia y presupuesto, la versiona y entrega la lista de la compra; el manager lo invoca como herramienta y solo activa un plan con confirmación.

**Architecture:** Cálculos puros en `src/domain/` (`nutrition.ts`, `diet.ts`); fuentes de alimentos y precios en `src/foods/` con `fetch` inyectado; tablas nuevas en la migración 004, todas con `user_id`; el dietista vive en `src/agents/dietitian/` y el manager lo llama con `ask_dietitian`.

**Tech Stack:** TypeScript 7, AI SDK 7 (`ToolLoopAgent`), Zod 4, `node:sqlite`, Vitest 5, `corparex-formulas` (dependencia git fijada a `v0.1.0`).

**Spec:** `SPEC.md` (versión del 18 de diciembre de 2026), secciones «Equipo de agentes», «Herramientas del agente», «Composición de alimentos», «Presupuesto y lista de la compra», «Flujos › Dieta», «Modelo de datos».

## Global Constraints

- Los números los calcula el código; el modelo nunca hace aritmética nutricional.
- Coeficientes en `config/criteria.json`; solo se entrega la plantilla `.example` con valores vacíos. Igual para `config/foods.seed.json`.
- Ningún plan se activa sin confirmación explícita del usuario en un turno posterior.
- Todas las tablas llevan `user_id`.
- Herramientas: errores como datos (`{ ok: false, error }`), entrada validada con Zod dentro de la función pura, y una línea `tool_called` por llamada.
- Tests sin red: `fetch` simulado y modelo simulado.
- Los datos de Open Food Facts y Open Prices van en tablas propias (ODbL) y el README cita USDA, Open Food Facts y Open Prices.

## Decisiones del usuario (20-12-2026)

- TMB igual que Corparex: Mifflin-St Jeor con IMC ≥ 25 y Harris-Benedict por debajo.
- Fórmulas en el paquete público `corparex-formulas` (MIT), instalado por git en el bot y en Corparex.
- El objetivo calórico sale del tipo de la fase activa (déficit, mantenimiento o superávit) y de los porcentajes de `criteria.json`.

## Review Focus

1. Alimento con el mismo nombre en varias fuentes: gana el propio del autor (o la corrección del usuario) sobre la caché y las APIs.
2. API externa caída, lenta o sin clave: `lookup_food` devuelve un error accionable y el dietista sigue; nunca rompe el turno.
3. Plan con alimentos sin precio: el coste se marca como parcial y se avisa; no se rechaza por presupuesto lo desconocido.
4. Fases guardadas antes de esta fase, sin tipo de energía: `calculate_requirements` pide completar el tipo en vez de fallar.
5. Activar un borrador creado en el mismo turno (el usuario aún no lo ha visto): se rechaza.

---

### Task 1: Requerimientos nutricionales

**Files:** `src/domain/nutrition.ts`, `src/domain/criteria.ts`, `src/domain/goal-phases.ts`, `config/criteria.example.json`, tests en `tests/domain/`.

- `phaseSchema` añade `energy: "deficit" | "maintenance" | "surplus"`, opcional al leer (fases antiguas) y obligatorio en `set_goal_phases`.
- `criteria.nutrition`: `deficitPct`, `surplusPct`, `proteinGPerKg`, `fatPctOfKcal`, `kcalTolerancePct`, `macroTolerancePct`.
- `calculateRequirements({ profile, energy, criteria, today })` → `{ bmr, bmrFormula, tdee, activityFactor, targetKcal, proteinG, fatG, carbsG }` o error si faltan datos o los hidratos salen negativos. Factores de Atwater 4/4/9.
- Tests con casos calculados a mano.

### Task 2: Almacenamiento de alimentos, precios y planes

**Files:** `src/storage/migrations/004-diet.ts`, `src/storage/repos/{foods-repo,plans-repo,prices-repo}.ts`, `src/domain/foods.ts`, `config/foods.seed.example.json`.

- Tablas `foods_own`, `foods_usda`, `foods_off`, `food_search_cache`, `prices_open`, `plans`.
- `FoodRef` = `own:<id>` | `usda:<fdcId>` | `off:<barcode>`.
- Semilla validada con Zod y cargada al arrancar sin pisar correcciones del usuario.
- `PlansRepo`: borradores versionados por tipo, un solo activo, nunca se sobrescribe.

### Task 3: Fuentes de alimentos

**Files:** `src/foods/{usda,off,lookup,rate-limit}.ts`.

- Orden: propios → caché → API (USDA por texto en inglés, Open Food Facts por código de barras) → no encontrado (el dietista puede guardar una estimación marcada).
- Una consulta repetida se resuelve desde la caché sin red (criterio de aceptación).

### Task 4: Plan de dieta, coste, alternativas y lista de la compra

**Files:** `src/domain/diet.ts`, `src/foods/prices.ts`.

- Esquema del plan (7 días, comidas, alimentos con gramos), totales por día, desviación frente al objetivo con tolerancia.
- `PriceSource`: precio propio → caché → Open Prices (mediana de precios recientes en EUR).
- Coste semanal con desconocidos, alternativas por grupo de intercambio con gramos ajustados, lista de la compra con conversión cocinado→crudo y secciones.

### Task 5: Agente dietista

**Files:** `src/agents/dietitian/{agent.ts,prompt.md,tools/*,tests/*}`, `knowledge/dietista.md`.

- Herramientas: `get_profile`, `calculate_requirements`, `lookup_food`, `add_food`, `save_plan`, `get_active_plan`, `estimate_plan_cost`, `find_alternatives`, `build_shopping_list`.
- `save_plan` rechaza fuera de tolerancia o de presupuesto y devuelve la desviación.

### Task 6: Manager, arranque y aceptación

**Files:** `src/agents/manager/{agent.ts,prompt.md,tools/*}`, `src/config.ts`, `src/index.ts`, `README.md`, `.env.example`, `Dockerfile`, `tests/acceptance/diet.test.ts`.

- `ask_dietitian` (entrada y salida estructuradas), `activate_plan` con guardia de turno anterior, sección «Plan activo».
- Variables `USDA_API_KEY`, `OFF_USER_AGENT` (opcionales: sin ellas esa fuente se omite) y `SPECIALIST_MAX_STEPS`.
- Tests de aceptación y de enrutado.

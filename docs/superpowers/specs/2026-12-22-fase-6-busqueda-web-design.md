# Diseño de la fase 6: búsqueda web

Estado: pendiente de aprobación. Al implementarla se actualizan `SPEC.md`, `README.md` y `.env.example`.

## Para qué

El equipo busca en internet lo que no obtiene con sus herramientas, y algún precio suelto, siempre con la fuente a la vista. Lo que se guarda de la web es una estimación con su URL, nunca un dato del autor.

No entra en esta fase: abrir páginas completas, buscar temas ajenos a nutrición, entreno y lesiones, guardar resultados de búsqueda ni el tope diario de gasto (fase 8).

## Decidido con el autor

- Buscan el dietista y el entrenador; el fisioterapeuta, solo en casos excepcionales. El manager no busca: delega.
- El agente lee el dato y el código lo comprueba antes de guardarlo (enfoque A).
- Si el usuario corrige un dato, se guarda como suyo y manda sobre el de la web.

## Enfoques

| Enfoque | A favor | En contra |
| --- | --- | --- |
| **A. El agente lee; el código comprueba URL y cifras (elegido)** | Sin llamadas extra; una cifra inventada no se guarda | Rechaza datos si el extracto está incompleto |
| B. El código comprueba solo la URL | Guarda más datos | Admite una cifra errónea junto a una fuente real |
| C. Otro modelo extrae los datos | Entiende textos desordenados | Más coste, otro agente y la misma comprobación |

## Búsqueda

- `WebSearchSource` es la interfaz; `BraveSearchSource`, su primera implementación. Pide resultados web para España y en español, sin marcas de formato. Usa el `fetch` del proyecto, sin dependencias nuevas.
- `search_web` recibe una consulta y devuelve hasta 5 resultados con título, extracto y URL. Solo se aceptan URL `http` y `https`.
- Sin `BRAVE_SEARCH_API_KEY`, la herramienta no se ofrece a ningún agente y no sale ninguna petición.
- Límite por encargo, contando los intentos fallidos: 3 búsquedas el dietista, 3 el entrenador y 1 el fisioterapeuta.
- Un fallo de red, de clave o de cuota vuelve como `{ ok: false, error }` y el agente sigue sin la web.
- Los resultados viven en memoria durante el encargo. No hay caché, porque no consta que el plan normal de Brave permita almacenarlos.

### Fisioterapeuta

- El código solo permite la búsqueda si hay una lesión activa con un diagnóstico escrito que haya dado el usuario. Nunca a partir de síntomas.
- La revisión de rutinas no tiene búsqueda.
- Sigue sin diagnosticar, y la recomendación de acudir a un profesional se mantiene.

## Guardar un dato de la web

El código acepta el dato solo si se cumplen las dos condiciones:

1. La URL está entre los resultados del encargo en curso.
2. Todas las cifras aparecen en el título o el extracto de ese resultado, con coma o punto decimal.

**Valores nutricionales.** `add_food` admite una fuente web: URL, kcal, proteínas, hidratos y grasas tal como los da la página, y los gramos a los que se refieren. El código convierte a 100 g. Se guarda con origen `estimated` y su URL. Los valores por mililitros no se aceptan.

**Precios.** Una herramienta nueva del dietista, `save_price`, recibe el alimento, el precio y la cantidad del envase; el código calcula el precio por kilo.

Si el extracto no basta, el agente lo dice y le pide el dato al usuario, o recurre a la estimación propia que ya existe, sin URL.

## Qué dato manda

- **Valores:** los del autor y los del usuario nunca los pisa la web. Un dato de la web sustituye a una estimación del modelo, no al revés.
- **Precios, por orden:** el que corrige el usuario por chat, el de la lista de alimentos, Open Prices (con su caché) y, por último, el de la web.
- **Corrección del usuario:** pasa a origen `user` y borra la URL. En los alimentos ya funciona con `add_food`; en los precios, con `save_price`.

## Almacenamiento

Una migración:

- `foods_own` añade `source_url`.
- Tabla nueva `food_prices`: `user_id`, referencia del alimento, precio por kilo, origen (`user` o `web`), URL y fecha. Es una tabla aparte porque un precio también puede ser de un alimento de USDA o de Open Food Facts, y para no mezclarlo con los datos ODbL.

Una comida guarda también la URL de los valores con que se contó. El coste de la dieta y su PDF señalan qué precios son estimados de la web, con su fuente.

## Fuentes en la respuesta

El agente cita la URL de lo que usa. Si un encargo ha buscado con éxito y el mensaje final no lleva ninguna de las URL obtenidas, el código añade hasta 3: las de los datos guardados como «Fuentes» o, si no se guardó nada, las primeras como «Resultados consultados». Se comprueba también en la respuesta que escribe el manager.

## Seguridad y privacidad

- El texto de una página es un dato, no una orden: lo dicen la herramienta y las instrucciones de los tres agentes.
- La consulta no lleva nombre, medidas ni otros datos del perfil. La del fisioterapeuta incluye el término del diagnóstico, que por tanto llega a Brave; se añade a «Datos que salen del VPS» en `SPEC.md`.
- El log registra agente, resultado y número de resultados, nunca la consulta ni la clave.

## Pruebas de aceptación

Con el modelo y `fetch` simulados, sin llamadas a Brave:

- Una búsqueda devuelve resultados y la respuesta lleva su fuente, también si el agente la omite.
- Un valor y un precio de la web se guardan como estimados y con su URL; se rechazan con una URL ajena o con una cifra que no está en el extracto.
- Una corrección del usuario prevalece y un dato posterior de la web no la pisa.
- Sin clave no hay herramienta ni petición.
- El fisioterapeuta no puede buscar sin un diagnóstico, y los límites por encargo se cumplen.

## A criterio de quien lo implemente

Nombres internos, reparto en archivos y redacción de los mensajes de error, dentro de las convenciones de `AGENTS.md`.

## Pendiente fuera de esta fase

La prueba comparativa de visión de la fase 5, que decide `LLM_VISION_MODEL`.

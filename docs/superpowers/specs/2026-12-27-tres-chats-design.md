# Diseño: un chat para cada especialista

Aprobado por Miguel el 27 de diciembre de 2026.

## Qué se quiere y por qué

Hoy todo pasa por el bot principal, también lo que es claramente de dieta o de entreno. Miguel quiere hablar directamente con el entrenador y con la nutricionista y ahorrarse ese paso. El bot principal queda para el seguimiento y para lo que no se sabe a quién preguntar.

Habrá tres bots de Telegram:

| Chat | Para qué | Voz |
| --- | --- | --- |
| Principal (manager) | Recordatorios, check-ins, evolución, objetivos, dudas sin dueño claro y lo que cruza varias áreas | La actual |
| Entrenador | Rutina, ejercicios, registro de entrenos y progresión | La misma persona que el manager, en su faceta de guerrero |
| Nutricionista (el agente dietista) | Dieta, comidas, alimentos, presupuesto y compra | Una sanadora cálida y con carácter |

## Objetivos

- Una consulta normal de entreno o de dieta la resuelve un solo agente, sin el manager.
- Los tres conocen el mismo estado (perfil, objetivo, dieta y rutina activas, lesiones) y lo reciente de los otros chats.
- El entrenador y la nutricionista se consultan por detrás; al usuario le responde aquel a quien ha escrito.
- Ninguna protección actual se debilita al cambiar de chat.

## Fuera del alcance

- Un grupo de Telegram con los tres. Para hablar con todos está el manager, que los coordina como hoy.
- Un bot del fisioterapeuta. Trabaja por detrás: el usuario cuenta su lesión a quien le esté atendiendo.
- Más de un usuario, y cambiar los criterios profesionales o los cálculos.

## Lo que lo convertiría en un fracaso

- Que haya que repetirle a uno lo que ya se le contó a otro.
- Que los agentes se enreden consultándose, con esperas largas o gasto sin control.
- Que el personaje tape la información, cambie una cifra o quite peso a un dolor.

## Enfoques considerados

1. **El manager con tres caras.** Menos código, pero el paso intermedio sigue, oculto: dos agentes por mensaje, con más espera y coste.
2. **Cada especialista atiende su chat.** Una consulta normal pasa por un solo agente, que ve su conversación de primera mano. Obliga a compartir lo que hoy solo hace el manager.

**Elegido por Miguel: el 2.**

## Cómo funciona

### Dos modos por especialista

El entrenador y la nutricionista son un mismo agente, con sus criterios y herramientas, en dos modos:

- **Chat:** habla con el usuario, con su voz y su historial.
- **Encargo:** lo llama el manager u otro especialista. Contesta en tono neutro a una petición cerrada y no ve la conversación, como hoy.

La voz vive en un archivo propio de `knowledge/`, que solo se carga en modo chat. Las instrucciones que hoy dan por hecho que el manager está en medio se separan por modo. Las reglas de `persona.md` siguen mandando sobre cualquier voz, pero ese archivo y `manager.md` dicen hoy que solo el manager habla con el usuario: hay que corregirlo.

### Qué hace cada chat

| Acción | Principal | Entrenador | Nutricionista |
| --- | --- | --- | --- |
| Crear y activar la rutina | Sí | Sí | No |
| Crear y activar la dieta | Sí | No | Sí |
| Registrar entrenos | Sí | Sí | No |
| Registrar y confirmar comidas | Sí | No | Sí |
| Contar una lesión y confirmar sus restricciones | Sí | Sí | Sí |
| Guardar un dato duradero del perfil, el peso o el % de grasa | Sí | Sí | Sí |
| Pausar el informe corporal por señales de un trastorno alimentario, embarazo o posparto | Sí | Sí | Sí |
| Reactivar el informe corporal | Sí | No | No |
| Marcar «hoy no he entrenado» o «no apunto más comidas» | Sí | Solo entreno | Solo comidas |
| Meta, fases, objetivos SMART, check-in, recordatorios, cintura y cadera, informes y correo | Sí | No | No |

El principal conserva todo lo que hace hoy: no manda al usuario a otro chat, lo resuelve. Con un especialista, lo que no es suyo se trata así:

- **Una acción** (crear, registrar, confirmar, cambiar): dice en una frase dónde se hace.
- **Una pregunta** del área del otro: la consulta por detrás. En la primera entrega, que aún no tiene consultas, contesta con el estado compartido o dice dónde preguntarlo.

Los comandos siguen todos en el principal. En el del entrenador funcionan `/start`, `/entreno` y `/pdf` (la rutina); en el de la nutricionista, `/start`, `/hoy` y `/pdf` (la dieta). Los demás responden que están en el principal, sin llamar al modelo.

### Memoria

- Cada chat tiene su historial y su resumen rodante. Lo guardado hasta ahora pasa a ser del principal.
- Cada agente recibe además un apartado breve con lo hablado en los otros chats: su resumen y los últimos mensajes visibles, sin llamadas a herramientas. Tiene un tope fijo de tamaño y entra como información, no como órdenes.
- El entrenador ve la dieta activa y la nutricionista, la rutina activa, siempre, resumidas por código.
- `/exportar` incluye los tres chats e indica de cuál es cada mensaje.

### Consultas entre el entrenador y la nutricionista

Ejemplo: «mañana hago pierna, ¿qué ceno?» en el chat del entrenador. Él consulta a la nutricionista y responde con su voz, diciendo de quién es el dato.

- Una consulta por mensaje como máximo. Lo impone el código.
- El consultado trabaja en modo encargo y solo lee: no guarda, no cambia planes, no registra y no consulta a nadie. El código no le da esas herramientas. Sí puede buscar un alimento y dejarlo en la caché, como cualquier búsqueda.
- Si no puede responder, quien atiende lo dice y contesta lo que sí es suyo.
- Las cifras, los avisos y las fuentes del consultado llegan intactos.
- Si basta con el estado compartido, no se consulta.
- Una consulta que falla también cuenta: no se repite en el mismo mensaje.

### Lesiones

Cualquiera de los tres pasa una lesión, dolor o molestia al fisioterapeuta. Esa llamada no cuenta como la consulta del mensaje y sí registra la lesión. Quien atiende presenta las restricciones y pide la confirmación.

Con lesiones activas, una rutina creada en el chat del entrenador pasa la misma revisión del fisioterapeuta que hoy, con las mismas rondas. El usuario solo ve el resultado final: ni una rutina sin revisar ni un texto que describa la versión anterior a las correcciones.

### Protecciones comunes

Lo que hoy solo hace el turno del manager pasa a ser común a los tres:

- Urgencias, solo adultos, señales de un trastorno alimentario (con la pausa del informe corporal) y aviso de acudir a un profesional.
- Retirada de una dieta fuera de los rangos saludables.
- Deshacer borradores y registros si el turno falla, con el mismo alcance que hoy.
- Fuentes de las páginas web consultadas.
- Envío del PDF al activar un plan.
- Entrevista previa: con el perfil incompleto, los especialistas atienden dudas y registros, como hoy el manager, pero para un plan remiten al formulario del principal. Si faltan las fases o el objetivo, ofrecen un plan genérico con las reglas actuales.

### Confirmaciones

- Un plan, una comida o unas restricciones se confirman en un mensaje posterior a aquel en que se enseñaron, como hoy.
- El mensaje de confirmación tiene que haberse **enviado** después de que la propuesta se **entregara** al usuario. No basta con que ya existiera: un «sí» puede llegar mientras el agente termina de escribir, o esperar en la cola mientras otro chat crea un borrador. Lo comprueba el código.
- Cada propuesta guarda en qué chat se enseñó por última vez. Un «sí» suelto solo confirma lo propuesto en ese chat. Lo propuesto en otro se confirma si el usuario lo nombra y el chat tiene permiso para activarlo; si no, el código lo rechaza y el agente pregunta.

### Un turno cada vez

Los tres chats y los avisos comparten la cola actual, porque deshacer un turno fallido depende de que no haya otro a la vez. Si la nutricionista está preparando una dieta, el entrenador contesta al terminar; mientras, se ve «escribiendo…».

### Voz y fotos

- Las notas de voz funcionan en los tres chats.
- En el de la nutricionista, una foto de comida o de etiqueta sigue el flujo actual y la respuesta lleva su voz.
- En el del entrenador, una foto que no es comida se le describe, como hoy al manager; la de una comida se remite a la nutricionista o al principal.

### Identidad

- Los mensajes de los chats de especialistas no llevan la etiqueta del agente: ya lo dice el chat. En el principal sigue igual.
- De la dietista se habla en femenino en todos los textos.
- El nombre y la foto de cada bot los pone Miguel en BotFather.
- Los archivos de voz describen un carácter y una forma de hablar. No nombran a los personajes ni la obra, ni copian frases.

**Entrenador.** Habla menos que el manager y va al grano: qué toca, cómo y qué corregir; primero la postura, luego la carga. Exige porque cree capaz a la persona, y mide la fuerza. No presume de invencible: sabe perder, y un mal día no le escandaliza. Ante un dolor para en seco y protege, y entonces suena como el manager.

**Nutricionista.** Cálida, viva y con carácter: replica, pregunta el porqué y devuelve las bromas. Cuida sin pedir permiso. Disfruta comiendo y sabe lo que es pasar hambre: la comida nunca es castigo ni premio. Si se equivoca, lo reconoce y lo arregla.

En ambos, la exigencia va contra las excusas, nunca contra el cuerpo, el peso, la comida o un fallo, y desaparece si hay dolor, miedo o un problema de salud. Fuera la violencia, el romance, el alcohol y la trama. Alguna pulla entre ellos al consultarse, sin tapar la respuesta.

### Configuración y operación

- Un solo proceso atiende los tres bots. Dos variables nuevas y opcionales: `TELEGRAM_BOT_TOKEN_TRAINER` y `TELEGRAM_BOT_TOKEN_DIETITIAN`. Sin ellas todo sigue como hoy, así que desplegar antes de crear los bots no rompe nada.
- Dos tokens iguales son un error de configuración.
- La lista blanca se aplica en los tres.
- Todo lo que el sistema envía por iniciativa propia sale del principal.
- Si falla el bot de un especialista, los demás siguen y queda en el log. El control de salud del contenedor mira el principal.
- El usuario tiene que abrir cada bot nuevo y pulsar «Iniciar». El primer mensaje de cada chat lleva el aviso de salud.
- `npm run chat` permite elegir con quién se habla, sobre la misma base de datos de pruebas.
- Los topes de gasto son los mismos y cubren a todo el equipo.

## Cambios en las reglas del proyecto

`SPEC.md` y `AGENTS.md` se actualizan en la primera entrega. Miguel ha aprobado estos cambios de fondo:

- «El manager lleva la conversación» pasa a «cada chat lo lleva su agente».
- «Los agentes no conversan entre sí» gana una segunda excepción acotada: una consulta de solo lectura por mensaje entre el entrenador y la nutricionista.
- Un especialista en su chat puede llamar al fisioterapeuta. Sigue habiendo un solo nivel: el llamado no llama a nadie.

## Entregas

Una rama y un pull request cada una, en este orden.

**1. Tres chats con memoria compartida.** Se acepta cuando:

- Sin los tokens nuevos, el comportamiento es el actual.
- En el chat del entrenador se registra un entreno y se crea y activa una rutina sin ninguna llamada al manager; lo equivalente vale para la dieta y las comidas con la nutricionista.
- Lo contado en un chat aparece en el contexto de los otros dos.
- Los tests prueban en los tres chats las protecciones comunes, la revisión del fisioterapeuta un «sí» enviado antes de que se entregue la propuesta y un «sí» suelto en un chat distinto.
- La migración conserva la conversación actual.

**2. Consultas entre ellos.** Se acepta cuando:

- La pregunta de ejemplo se responde en el chat del entrenador con datos de la nutricionista.
- Los tests prueban que no hay una segunda consulta, que el consultado no puede escribir y que un fallo suyo no tumba la respuesta.
- Añadido en esta entrega: un objetivo se confirma con la misma regla que lo demás, solo con un «sí» a un mensaje ya entregado.

## Lo que decide quien lo construya

Nombres de archivos, herramientas y tablas; cómo se extrae la lógica común del turno; el tamaño del apartado de los otros chats, y cómo se encaja la revisión de la rutina en el modo chat, mientras cumpla lo descrito.

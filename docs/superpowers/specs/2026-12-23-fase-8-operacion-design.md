# Fase 8: operación

Aprobado por Miguel el 23 de diciembre de 2026.

**Objetivo.** Que perder la base de datos, un bucle o un mal día de uso no cuesten los datos ni el crédito del mes.

## Copias

- Cada noche a las 4:00 (Europe/Madrid), en `copias/AAAA-MM-DD/`, fuera del volumen de datos. Si el bot estaba apagado, al arrancar. Se conservan las 14 últimas.
- Contiene la base de datos (con la copia en caliente de SQLite, comprobada) y los archivos del autor que no están en git: `config/` y los criterios de `knowledge/`. El `.env` no se copia.
- Se escribe en una carpeta temporal y se renombra al final: una copia a medias nunca parece buena.
- Si falla, se reintenta cada hora y el bot avisa una vez por Telegram, fuera de la franja de silencio.
- `deploy/restore.sh` la restaura; lo que hubiera antes se aparta, no se borra.
- No protegen de perder el servidor. Una copia automática fuera del VPS queda para después.

## `/exportar`

Un JSON con todas las tablas del usuario, por código, sin claves ni el identificador de Telegram.

## Tope de gasto

- `DAILY_CALL_LIMIT`: 200 llamadas al modelo al día entre todos los agentes, contando los reintentos. Se comprueba antes de cada llamada; vuelve a cero a medianoche en Madrid y sobrevive a los reinicios.
- `MAX_TURN_TOKENS`: 3 000 000 tokens por mensaje del usuario, sumando manager y especialistas.
- Un turno cortado se trata como cualquier fallo del modelo: se retira lo que propuso y el usuario recibe el motivo. Si ya había activado un plan, se le dice y recibe su PDF. Lo que resuelve el código sigue funcionando.
- `/gasto` enseña las llamadas y los tokens del día, por agente.

## Logs

`daily_usage`: una línea por agente con las llamadas, los tokens y los fallos del día anterior.

## Alternativas descartadas

- Copiar con un cron del VPS: obliga a instalarlo a mano y no puede avisar por Telegram.
- Dejar acabar el turno en curso al llegar al tope: conserva el trabajo, pero el tope deja de ser un tope.

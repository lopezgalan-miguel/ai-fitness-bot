# Fase 7: proactividad — diseño

Aprobado por el autor el 23 de diciembre de 2026.

**Qué y por qué:** el bot escribe por iniciativa propia: recordatorios que pide el usuario y un check-in semanal que cierra la semana con los especialistas. Criterio de aceptación de `SPEC.md`: un recordatorio llega a su hora en Europe/Madrid y sobrevive a un reinicio; el check-in consulta a los especialistas y queda guardado.

## Decisiones del autor

- Check-in los domingos a las 9:00. Silencio de 22:00 a 8:00. Hora de Madrid.
- El silencio frena lo que el bot envía por su cuenta; un aviso que el usuario pide a una hora concreta sí llega.
- Los avisos y la pregunta del check-in los redacta el código, sin modelo. El modelo entra cuando el usuario contesta.
- Un objetivo de peso está en riesgo si el ritmo que haría falta desde hoy supera el máximo de `criteria.json`, o si el peso no se ha acercado al objetivo desde el check-in anterior. Con dos semanas seguidas en riesgo hay que proponer un ajuste.
- Programador propio, sin dependencia de cron.

## Enfoques

1. **Avisos por código y modelo solo en la respuesta (elegido):** sin tokens, y llegan aunque falle el modelo.
2. Turno del modelo en cada aviso, como sugería la spec: textos más variados, pero cada aviso cuesta y depende del proveedor.
3. Librería de cron: menos código propio, una dependencia más para «a esta hora, estos días».

## Diseño

- **Horario** (`src/domain/schedule.ts`, puro): una hora y unos días de la semana, guardados como cron de cinco campos (`0 9 * * 0`). Da la última hora vencida en la zona horaria y si un instante cae en el silencio.
- **Programador** (`src/scheduler/`): cada 30 s, dentro de la cola de turnos, mira qué ha vencido desde la última ejecución. Margen de 5 minutos, que cubre un reinicio por despliegue; pasado, el recordatorio se descarta. El check-in se recupera hasta 48 h después, fuera del silencio. La ejecución se apunta tras enviar: un envío fallido se reintenta dentro del margen.
- **Recordatorios:** `workout` (la sesión de hoy; nada en descanso o si ya ha entrenado), `meal`, `log` (solo si falta algo por apuntar) y `checkin`. No se crea ninguno por defecto, salvo el check-in. Herramientas del manager: `set_reminder`, `list_reminders`, `delete_reminder`, `set_quiet_hours`. `/recordatorios` los lista; `/pausa` corta y reactiva todos.
- **Check-in:** el código envía el resumen de los siete días completos anteriores y las preguntas. Con la respuesta, `record_checkin_answers` guarda el peso y evalúa el objetivo; el manager consulta a dietista y entrenador (el código adjunta los datos a cada petición) y al fisioterapeuta si hay molestias; `save_checkin` lo cierra, solo si se ha consultado a los dos, y exige un ajuste tras dos semanas en riesgo. `/checkin` lo lanza a mano.
- **Progreso** (`src/progress/`): `ProgressSource`; `ProfileProgressSource` devuelve los pesos de los check-ins.

## Fuera

- Objetivos SMART del dietista y del entrenador: no existen todavía.
- El check-in no cambia el estado guardado de un objetivo: cerrarlo dejaría la entrevista incompleta. El manager propone el siguiente y el usuario lo confirma.

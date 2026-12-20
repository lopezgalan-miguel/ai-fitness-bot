# Formulario de perfil: plan de implementación

**Objetivo:** recoger el perfil con un formulario y no con una entrevista pregunta a pregunta, sin gastar tokens del modelo en recoger datos.

**Decisiones del autor (20 de diciembre de 2026):**
- Opción principal: un formulario dentro de Telegram (Mini App), abierto desde un botón del teclado.
- Opción B, para clientes que no abren el formulario: un archivo que el usuario rellena en el móvil y adjunta al chat. Nada de comandos.
- Las fases y el objetivo SMART siguen siendo conversación con el manager.

**Decisiones de implementación:**
- La opción B es un `.txt`: se edita en cualquier móvil, no añade dependencias y también se puede pegar como mensaje.
- El código lee y valida los datos con el mismo esquema que `update_profile`. El modelo no los ve hasta que están guardados: entonces el manager hace un solo turno para resumir y pasar a las fases.
- El `/start` sin perfil completo lo contesta el código, sin el modelo: aviso de salud la primera vez, una explicación breve y dos botones en el teclado, «📝 Rellenar mi perfil» (Mini App) y «No se abre el formulario» (envía el `.txt`).
- Sin `PROFILE_FORM_URL` solo se ofrece el archivo.
- El teclado se quita cuando el perfil queda completo.
- La página del formulario es un HTML estático en `webapp/`, publicado con GitHub Pages desde `main`. Solo usa `telegram-web-app.js` y no envía datos a ningún otro sitio. Decisión en la ejecución: la Mini App no se precarga. El botón vive en un teclado persistente cuya URL se quedaría con datos viejos, y pondría el perfil en una URL. Lo vacío no cambia nada, y la plantilla `.txt` sí va precargada.
- En la terminal, el chat de desarrollo guarda el `.txt` en `data/` y acepta `/archivo <ruta>` para adjuntarlo.

## Tareas

1. `src/domain/profile-form.ts`: plantilla `.txt` precargada, lectura de la plantilla con valores en español y lectura de los datos JSON de la Mini App. Tests de ida y vuelta, de cada conversión y de los errores.
2. Canales:
   - `IncomingMessage.attachment`: formulario o archivo.
   - Respuesta enriquecida: teclado con el formulario, quitar teclado o documento.
   - Telegram: `web_app_data`, `.txt` adjuntos de hasta 20 KB y envío de documentos.
   - Consola: `/archivo` y guardado del documento.
   - Tests con el Telegram simulado.
3. `src/coach.ts`:
   - `/start` sin perfil contestado por el código.
   - El botón «No se abre el formulario».
   - Recepción del formulario: validar, guardar y hacer un turno del manager.
   - Errores con un mensaje fijo.
   - Teclado quitado al completar el perfil.
   - Tests y aceptación por Telegram.
4. Configuración `PROFILE_FORM_URL` (HTTPS), prompt del manager, SPEC, README y `.env.example`.
5. `webapp/perfil.html` y un flujo de GitHub Actions para Pages.

## Puntos de revisión

- Un cliente malicioso puede enviar cualquier cosa en `web_app_data`: se valida con Zod y la lista blanca de usuario sigue delante.
- Los datos del formulario nunca entran en los logs.
- Un `.txt` enorme o que no sea texto se rechaza antes de descargarlo.
- Un formulario a medias guarda lo válido y dice qué falta. Un campo mal escrito no borra el valor anterior.
- Enviar el formulario dos veces no duplica nada: las listas se sustituyen enteras.

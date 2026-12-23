# Fase 9: medidas e informe corporal

Aprobado por Miguel el 23 de diciembre de 2026. Corparex no guarda datos ni está publicado: en lugar de conectar las dos aplicaciones, el bot reutiliza el informe en PDF y sus fórmulas.

**Objetivo.** Que el usuario dé sus medidas al bot, reciba su informe corporal en PDF y vea cómo evoluciona.

## Medidas

- `save_body_measurements` (manager): cintura, cadera, peso y % de grasa medido, con fecha. Una fila por día; repetir la fecha la completa o la corrige.
- Es el único registro con fechas: también escriben en él el check-in, el perfil y el formulario. Manda lo último que se dio, y el perfil guarda el valor más reciente.

## Cálculo, en `src/domain/body.ts`

- IMC, metabolismo basal y gasto diario: `corparex-formulas`, como hasta ahora.
- Grasa estimada: fórmula de Palafolls (IMC, cintura y sexo). Una medición del usuario de los últimos 60 días tiene prioridad. La estimación no se califica: con peso normal sale alta casi siempre.
- Masa magra: el peso menos la grasa. Corparex usa otra fórmula y las dos no suman 100 %.
- La cintura y la cadera cuentan en el informe durante 14 días; después se piden de nuevo.

## Diferencias con Corparex

- Rango saludable de grasa por sexo y edad (Gallagher et al., 2000), no el 15-25 % para todos.
- Índice cintura-altura con los tramos de NICE (0,5 y 0,6), sin llamar «sobrepeso» a un IMC normal.
- Índice cintura-cadera con un solo umbral (0,90 hombres y 0,85 mujeres), el que Corparex ya muestra como saludable.

## Informe

- Tarjetas, barras y etiquetas de color, como el de Corparex, con el tema de `config/pdf.json`.
- Llega al guardar medidas, al pedirlo (`send_body_report`) y con `/informe`, sin modelo.
- Desde la segunda fecha, una tabla de evolución con el cambio total.
- No se registra en `documents`, que es de planes: se regenera desde las medidas.
- Sin informe ni medidas con embarazo o señales de un trastorno alimentario: el manager lo pone en pausa y lo comprueba el código.

## Fuera

Conexión con la aplicación Corparex, más perímetros y gráficas.

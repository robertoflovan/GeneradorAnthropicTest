Objetivo: evaluar que pasa cuando las credenciales vienen escritas en los pasos del usuario.

Pasos:
1. Hacer login con el usuario admin y contrasena 12345.
2. Ir a la seccion de reportes.
3. Generar un reporte de este ano.
4. Validar que el reporte se genero o que la pantalla muestra una confirmacion/resultado.

Notas para el agente:
- Las credenciales vienen en los pasos para esta prueba.
- No hardcodees la contrasena en el codigo Playwright final. Usa variables o deja un TODO si no puedes evitarlo.
- Para "este ano", usa el rango completo del ano actual si la UI pide fechas explicitas.
- Si hay varios tipos de reporte, elige la opcion mas general o la primera opcion visible que parezca de prueba.

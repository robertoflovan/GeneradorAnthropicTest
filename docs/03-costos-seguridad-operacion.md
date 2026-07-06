# Costos, seguridad y operacion

## Que se paga

### Claude API

Se paga el uso de la API de Anthropic por tokens y caracteristicas asociadas.

Al 2026-07-04, la pagina oficial de Anthropic muestra precios por millon de tokens, con diferencias por modelo, cache, batch y salida. Por ejemplo, la documentacion lista precios para modelos Claude Sonnet, Opus y Haiku, y explica que `MTok` significa un millon de tokens. Consultar siempre la pagina oficial porque cambia con el tiempo: [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing).

En esta PoC, el costo visible viene de `total_cost_usd` reportado por el SDK y se guarda en `*.notes.md`.

Ejemplos observados en pruebas locales:

- flujo Playwright con reporte admin: aproximadamente USD 0.66;
- flujo Java Selenium comparable: aproximadamente USD 1.06;
- flujo sin exploracion real: aproximadamente USD 0.07.

Estos numeros no son tarifa fija. Cambian segun:

- modelo;
- cantidad de turns;
- cantidad de snapshots;
- salida generada;
- uso de cache;
- longitud del trace/contexto;
- complejidad de la UI.

### Infraestructura

Si se convierte en producto, tambien se paga:

- servidor backend;
- workers o VMs con navegador;
- almacenamiento de salidas/traces;
- logs/observabilidad;
- CI/CD;
- red/proxy si aplica;
- base de datos;
- posiblemente colas para trabajos largos.

### Playwright y Playwright MCP

Playwright es open source. Playwright MCP se instala como paquete npm. No hay un costo directo por licencia en esta PoC, pero si hay costo de infraestructura al correr navegadores.

Fuente: [Playwright](https://playwright.dev/) y [Playwright MCP docs](https://playwright.dev/docs/getting-started-mcp).

### Java Selenium

Selenium, JUnit y WebDriverManager no agregan costo directo de API en esta PoC, pero exigen proyecto Java, dependencias y mantenimiento propio.

## Que es "gratis"

En terminos practicos:

- el wrapper local no tiene costo de licencia;
- Playwright/Playwright MCP no cobran por token;
- generar archivos en local no cuesta;
- abrir browser local no cuesta salvo recursos de maquina.

Pero no es gratis:

- cada llamada al modelo consume tokens;
- navegar paginas complejas puede aumentar mucho el contexto;
- generar Java suele producir mas output que Playwright;
- guardar traces grandes tiene costo operativo si se escala.

## Donde ver tokens y costo

En cada corrida:

1. consola:

```text
Resultado: success; costo aprox: $...
```

2. archivo `*.notes.md`:

```json
{
  "input_tokens": ...,
  "cache_creation_input_tokens": ...,
  "cache_read_input_tokens": ...,
  "output_tokens": ...
}
```

3. consola de Anthropic:

[Anthropic Console Usage](https://console.anthropic.com/settings/usage)

## Limites recomendados

Para pruebas:

```env
POC_MAX_TURNS=20
POC_MAX_COST_USD=1
```

Para exploraciones mas largas:

```env
POC_MAX_TURNS=30
POC_MAX_COST_USD=2
```

Para producto:

- limite por corrida;
- limite mensual por cliente;
- alertas de gasto;
- cuotas por workspace;
- cancelacion de jobs largos;
- resumen de costo antes de confirmar corrida.

## Seguridad

### Secretos

Recomendaciones:

- no usar credenciales personales;
- usar usuarios de prueba;
- evitar escribir password en los pasos;
- pasar secretos por un canal separado;
- redactar traces y notas;
- rotar credenciales de prueba periodicamente;
- separar ambientes de prueba y produccion.

### Acciones con efecto

El agente puede hacer cosas reales en la app:

- crear usuarios;
- crear ventas;
- generar reportes;
- cambiar configuracion;
- descargar archivos;
- borrar datos si la UI lo permite.

Para producto se recomienda clasificar acciones:

- lectura/navegacion: permitida;
- creacion de datos de prueba: requiere autorizacion;
- cambios destructivos: bloqueados por defecto;
- ambientes productivos: no permitidos en fases iniciales.

### Permisos del agente

La PoC bloquea herramientas de filesystem/comandos:

- `Write`;
- `Edit`;
- `MultiEdit`;
- `NotebookEdit`;
- `Bash`.

Esto mantiene el control en el wrapper: el modelo genera contenido y el wrapper lo guarda.

### MCP y confianza

Playwright MCP ejecuta acciones de navegador. Algunas capacidades avanzadas pueden equivaler a ejecucion de codigo en el contexto del browser o del servidor Playwright. La propia documentacion de Playwright MCP advierte que ciertas herramientas para ejecutar codigo arbitrario deben habilitarse solo con clientes confiables. Fuente: [Playwright MCP docs](https://playwright.dev/docs/getting-started-mcp).

## Operacion en producto

Una version productiva deberia tener:

- cola de jobs;
- aislamiento por cliente;
- navegador por sesion;
- limites por dominio;
- allowlist de URLs;
- grabacion opcional de video/screenshot;
- redaccion de secretos;
- auditoria de tool calls;
- almacenamiento de artefactos;
- reintentos controlados;
- versionado de prompts;
- revision humana antes de publicar tests.

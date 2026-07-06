# Conceptos clave

## No es solo "llamar modulos"

La PoC tiene varias capas:

- modelo: razona, decide acciones y escribe codigo;
- Agent SDK: administra el loop de agente;
- MCP: conecta el agente con herramientas externas;
- Playwright MCP: herramienta de navegador;
- wrapper: nuestra capa de producto, control, seguridad y salida.

Sin wrapper, la experiencia seria demasiado abierta para producto. Con wrapper, se puede convertir en una API o SaaS controlado.

## Agentic loop

El agentic loop es el ciclo:

```text
pensar -> usar herramienta -> observar resultado -> decidir siguiente accion -> repetir
```

En esta PoC no lo programamos manualmente. Lo provee Claude Agent SDK.

El wrapper solo configura el loop:

- que modelo usar;
- que herramientas estan disponibles;
- que limites aplicar;
- que salida esperar;
- que permisos bloquear.

## MCP

MCP significa Model Context Protocol. Es un protocolo para conectar modelos/agentes con herramientas externas.

En esta PoC usamos un servidor MCP de Playwright. Ese servidor expone herramientas como:

- navegar;
- hacer click;
- llenar formularios;
- tomar snapshots;
- inspeccionar elementos;
- ejecutar algunas evaluaciones en pagina.

El modelo no controla el navegador directamente. El modelo pide una accion; el SDK ejecuta esa accion via MCP; MCP controla Playwright; Playwright controla el navegador.

## Playwright MCP vs Playwright Test

Son cosas relacionadas, pero distintas.

Playwright MCP:

- sirve para que el agente explore la UI;
- se usa durante la generacion;
- devuelve observaciones al modelo.

Playwright Test:

- es un framework de testing;
- se usa para ejecutar tests ya escritos;
- puede ser el formato de salida generado.

Por eso se puede explorar con Playwright MCP y generar Java Selenium. MCP no obliga a que el output sea Playwright.

## Pensamiento, razonamiento y trace

El sistema no debe tratar el "pensamiento interno" del modelo como algo visible o auditable.

Lo que si podemos auditar:

- texto visible que el modelo emitio;
- herramientas usadas;
- entradas de herramientas;
- snapshots leidos;
- costo y tokens;
- salida estructurada;
- evidencia observada declarada.

El archivo `*.trace.json` registra eventos observables. Sirve para diagnosticar que hizo el agente, pero no es una transcripcion completa del razonamiento privado.

## Credenciales

Hay tres casos:

### Sin credenciales

El agente puede:

- detectar login;
- generar codigo que use variables de entorno;
- quedar bloqueado;
- crear TODOs;
- en algunos casos, si la app lo permite, crear un usuario local de prueba.

Para producto conviene prohibir acciones persistentes no autorizadas, como crear usuarios, a menos que el usuario lo apruebe.

### Credenciales en `.env`

Ejemplo:

```env
POC_USERNAME=admin
POC_PASSWORD=...
```

Si se usa `--share-credentials`, se comparten con el modelo para explorar. El codigo final debe seguir usando variables de entorno, no valores literales.

### Credenciales en los pasos

Ejemplo:

```text
hacer login con usuario admin pass 12345
```

Esto permite explorar, pero el texto llega al modelo como parte del prompt. La PoC redacta valores detectados en salidas futuras, pero para empresa se recomienda usar credenciales dummy o un canal separado de secretos.

## Structured output

La PoC pide al modelo un JSON con forma fija:

```json
{
  "fileName": "...",
  "code": "...",
  "notes": [],
  "assumptions": [],
  "explorationStatus": "explored",
  "observedEvidence": []
}
```

Esto es clave para producto:

- facilita guardar en base de datos;
- permite mostrar evidencia en UI;
- permite redactar antes de guardar;
- evita depender de texto libre.

## Por que bloquear Write/Edit/Bash

Claude Agent SDK puede incluir herramientas de desarrollo como lectura, escritura, edicion y comandos.

Para esta PoC queremos que:

- Claude explore;
- Claude devuelva JSON;
- el wrapper guarde archivos.

No queremos que Claude escriba directamente en el filesystem. Por eso se bloquean herramientas como:

- `Write`;
- `Edit`;
- `MultiEdit`;
- `NotebookEdit`;
- `Bash`.

Esto reduce riesgo y hace mas clara la responsabilidad de cada capa.

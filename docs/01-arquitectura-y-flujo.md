# Arquitectura y flujo

## Vista general

```mermaid
flowchart LR
    U["Usuario"] --> CLI["Wrapper local<br/>src/generate-flow.ts"]
    ENV[".env<br/>API key, modelo, limites"] --> CLI
    STEPS["--steps o flows/*.md"] --> CLI

    CLI --> SDK["Claude Agent SDK<br/>agentic loop"]
    SDK --> API["Claude API"]
    API --> MODEL["Modelo Claude"]

    SDK --> MCP["Playwright MCP Server"]
    MCP --> BROWSER["Browser real<br/>headless/headful"]
    BROWSER --> APP["App bajo prueba"]

    APP --> BROWSER
    BROWSER --> MCP
    MCP --> SDK
    SDK --> MODEL

    MODEL --> JSON["Salida estructurada JSON"]
    JSON --> CLI
    CLI --> OUT["output/*<br/>codigo, notas, trace"]
```

## Componentes

### Wrapper local

Archivo: `src/generate-flow.ts`.

Responsabilidades:

- leer argumentos CLI;
- leer `.env`;
- construir el prompt;
- configurar Claude Agent SDK;
- levantar Playwright MCP como herramienta;
- limitar permisos del agente;
- guardar codigo, notas y trace en `output/`.

El wrapper es intencionalmente la capa que controla la escritura de archivos. Claude genera contenido, pero el wrapper decide donde y como guardarlo.

### Claude Agent SDK

El Agent SDK provee el agentic loop: enviar prompt al modelo, recibir decisiones de herramienta, ejecutar herramientas, devolver observaciones al modelo y repetir hasta llegar a una respuesta final.

Segun la documentacion oficial, el Agent SDK permite construir agentes con las capacidades de Claude Code como libreria y expone el mismo loop, herramientas y manejo de contexto. Fuente: [Claude Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview).

### Claude API y modelo

La API key `ANTHROPIC_API_KEY` se usa para autenticar llamadas a Anthropic.

Importante:

- la API key no se envia como texto al modelo;
- el modelo consume tokens y genera costo;
- `POC_MODEL` define el modelo o alias usado;
- `POC_MAX_COST_USD` limita costo aproximado por corrida;
- `POC_MAX_TURNS` limita vueltas del agente.

### Playwright MCP

Playwright MCP es el servidor que permite al agente interactuar con paginas web. La documentacion oficial indica que el asistente usa herramientas MCP para abrir navegador, navegar e interactuar con elementos mediante snapshots de accesibilidad, no solo screenshots. Fuente: [Playwright MCP docs](https://playwright.dev/docs/getting-started-mcp).

En esta PoC, Playwright MCP funciona como los ojos y manos del agente.

No significa que el codigo final tenga que ser Playwright. Puede explorarse con Playwright MCP y generar salida Playwright, Java Selenium u otro formato si se le dan reglas suficientes.

## Agentic loop

```mermaid
sequenceDiagram
    participant CLI as Wrapper
    participant SDK as Claude Agent SDK
    participant Claude as Modelo Claude
    participant MCP as Playwright MCP
    participant Browser as Browser
    participant App as App

    CLI->>SDK: query(prompt + herramientas + limites)
    SDK->>Claude: instrucciones y contexto
    Claude->>SDK: quiero usar herramienta browser_navigate
    SDK->>MCP: navega a la URL
    MCP->>Browser: abre pagina
    Browser->>App: request real
    App-->>Browser: UI real
    Browser-->>MCP: snapshot accesible
    MCP-->>SDK: observacion
    SDK->>Claude: resultado de herramienta
    Claude->>SDK: siguiente accion o salida final
    SDK-->>CLI: JSON final estructurado
    CLI->>CLI: redacta, valida y guarda archivos
```

## Salidas

Cada corrida genera:

- codigo: `*.spec.ts` para Playwright o `*.java` para Java Selenium;
- notas: `*.notes.md`;
- trace opcional: `*.trace.json`.

El archivo de notas contiene:

- URL;
- modelo;
- costo aproximado;
- uso de tokens;
- si Playwright MCP fue usado;
- estado de exploracion;
- evidencia observada;
- supuestos;
- notas tecnicas.

## Modos relevantes

### Headless vs headful

Por default la PoC corre con navegador oculto.

Para verlo en vivo:

```powershell
npm run generate -- -- --steps "..." --headful --trace
```

### Playwright vs Java

Playwright TypeScript:

```powershell
npm run generate -- -- --steps "..."
```

Java Selenium/JUnit 5:

```powershell
npm run generate -- -- --steps "..." --java
```

En ambos casos la exploracion se hace con Playwright MCP. Lo que cambia es el formato de codigo final.

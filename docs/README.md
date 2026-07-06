# Documentacion de la PoC

Esta documentacion explica la PoC desde dos angulos: entender la tecnologia y preparar una propuesta interna.

## Lectura recomendada

1. [Resumen ejecutivo](./00-resumen-ejecutivo.md)
2. [Arquitectura y flujo](./01-arquitectura-y-flujo.md)
3. [Conceptos clave](./02-conceptos-clave.md)
4. [Costos, seguridad y operacion](./03-costos-seguridad-operacion.md)
5. [Viabilidad, limitaciones y roadmap](./04-viabilidad-roadmap.md)

## Estado actual de la PoC

La PoC local permite:

- recibir pasos en lenguaje natural;
- explorar una aplicacion web real con Playwright MCP;
- generar codigo Playwright TypeScript o Java Selenium/JUnit 5;
- guardar notas, evidencia observada, supuestos, costo y trace;
- ejecutar en navegador oculto o visible.

La PoC no ejecuta automaticamente el test generado como validacion final. Primero genera el codigo; despues ese codigo debe ejecutarse en el framework correspondiente.

## Fuentes principales

- [Claude Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- [Claude Agent SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Playwright MCP docs](https://playwright.dev/docs/getting-started-mcp)
- [Playwright](https://playwright.dev/)

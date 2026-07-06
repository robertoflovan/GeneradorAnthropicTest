# Resumen ejecutivo

## Idea

La idea de la PoC es construir un generador asistido por IA para flujos de automatizacion.

El usuario escribe algo como:

```text
hacer login con usuario admin pass ***** y hacer un reporte de la primera quincena de este mes
```

El sistema:

1. abre la aplicacion real en un navegador;
2. explora la UI;
3. identifica rutas, botones, campos, filtros y resultados;
4. genera codigo de automatizacion reutilizable;
5. entrega notas sobre que observo, que asumio y que no pudo verificar.

## Resultado esperado

El objetivo no es que la IA reemplace completamente al QA automation engineer, sino acelerar la creacion de un primer borrador razonable:

- Playwright TypeScript para equipos modernos de E2E;
- Java Selenium/JUnit 5 para equipos que ya tienen stack Java;
- notas y evidencia para revision humana.

## Por que es interesante

Este enfoque puede reducir el tiempo de arranque de automatizaciones cuando:

- los casos de prueba llegan en lenguaje natural;
- hay poca documentacion tecnica de la UI;
- el equipo necesita descubrir selectores y flujos reales;
- se busca generar codigo base para revisar, ajustar y versionar.

## Lo que demostro la PoC

Las pruebas locales mostraron tres comportamientos importantes:

- con pasos muy genericos y sin credenciales, el agente puede quedarse bloqueado o generar un flujo parcial con TODOs;
- con credenciales de un rol adecuado, el agente puede explorar pantallas reales y generar codigo util;
- el mismo proceso de exploracion puede producir salidas distintas, por ejemplo Playwright TypeScript o Java Selenium.

## Decision recomendada

La PoC es viable para seguir explorando, pero antes de convertirla en producto conviene formalizar:

- limites de permisos del agente;
- manejo de secretos;
- costos por corrida;
- politicas de datos;
- convenciones de codigo por framework;
- revision humana obligatoria antes de usar el codigo en CI.

## Mensaje para la empresa

No se esta comprando una herramienta magica que entiende cualquier sistema. Se esta construyendo un orquestador que combina:

- modelos Claude para razonar y generar codigo;
- Playwright MCP para interactuar con la UI real;
- reglas propias de la empresa para seguridad, salida, estilo y control.

El valor comercial esta en el producto que envuelve estas capacidades, no solo en llamar una API.

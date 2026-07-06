# Viabilidad, limitaciones y roadmap

## Viabilidad

La PoC es viable para seguir avanzando.

Lo demostrado:

- el agente puede navegar una app real;
- puede usar credenciales de un rol adecuado;
- puede descubrir rutas, campos y botones;
- puede distinguir entre lo observado y lo supuesto;
- puede generar Playwright TypeScript;
- puede generar Java Selenium/JUnit 5;
- puede dejar TODOs cuando el flujo no existe o falta informacion.

## Limitaciones actuales

### Ambiguedad del usuario

Pasos como:

```text
hacer login y hacer un reporte
```

son insuficientes si:

- hay varios reportes;
- hay varios roles;
- faltan credenciales;
- hay filtros obligatorios;
- la funcionalidad esta en otra app;
- la UI requiere datos de negocio.

Solucion propuesta:

- modo "explorar e inferir";
- modo "preguntar antes de actuar";
- modo "generar TODOs";
- schema de insumos esperados por flujo.

### Costos

Los flujos agenticos son mas caros que una sola llamada al modelo porque incluyen varios turns y snapshots.

Posibles optimizaciones:

- reducir `maxTurns`;
- pedir objetivo mas acotado;
- reutilizar sesiones;
- cachear mapas de navegacion;
- separar exploracion de generacion;
- generar codigo mas corto;
- evitar trace salvo que sea necesario;
- usar modelo mas barato para tareas de baja complejidad.

### Calidad del codigo

La calidad depende de:

- accesibilidad de la UI;
- existencia de `data-testid` o ids estables;
- claridad de pasos;
- rol/credenciales usadas;
- framework target;
- convenciones indicadas en el prompt.

Playwright suele salir mas limpio porque sus locators son expresivos. Java Selenium es viable, pero tiende a ser mas verboso y sensible a selectores.

### Mantenimiento

El codigo generado no debe entrar directo a CI sin revision.

Necesita:

- revision de selectores;
- limpieza de convenciones;
- posible Page Object Model;
- separacion de fixtures;
- manejo de datos de prueba;
- ejecucion real en pipeline;
- retries y reportes segun estandar del equipo.

## Comparacion de enfoques

### Manual QA automation

Pros:

- mayor control;
- codigo mas consistente;
- mejor conocimiento de negocio.

Contras:

- mas lento para arrancar;
- requiere encontrar selectores manualmente;
- depende mucho de disponibilidad del equipo.

### Playwright Codegen tradicional

Pros:

- rapido para grabar interacciones;
- no usa tokens;
- util para flujos concretos.

Contras:

- no interpreta lenguaje natural;
- no razona sobre ambiguedad;
- puede generar selectores fragiles;
- requiere operador humano.

### Agente con Playwright MCP + Claude

Pros:

- entiende pasos generales;
- explora la UI;
- documenta supuestos;
- puede generar varios formatos;
- puede funcionar como producto web.

Contras:

- cuesta por tokens;
- puede tomar acciones no deseadas si no se limita;
- necesita politicas de seguridad;
- no garantiza codigo perfecto;
- requiere observabilidad y revision.

### Java Selenium como salida

Pros:

- encaja en empresas con stack Java;
- facil integracion con JUnit/TestNG/Maven/Gradle;
- conocido por equipos legacy.

Contras:

- mas verboso;
- selectores menos expresivos;
- mas boilerplate;
- mas mantenimiento;
- generalmente mayor output token cost.

## Roadmap sugerido

### Fase 1: PoC controlada

- seguir probando apps internas;
- comparar Playwright vs Java;
- medir costo por flujo;
- registrar patrones de fallo;
- mejorar prompts;
- documentar casos buenos/malos.

### Fase 2: Producto minimo interno

- UI web simple para capturar pasos;
- formulario de credenciales de prueba separado del prompt;
- selector de target: Playwright, Java Selenium;
- job queue;
- pantalla de progreso;
- artefactos descargables;
- historial de corridas;
- politicas de URL allowlist.

### Fase 3: Endurecimiento empresarial

- integracion con vault/secrets manager;
- aislamiento por cliente/proyecto;
- permisos por rol;
- presupuesto por usuario;
- auditoria de tool calls;
- redaccion robusta de PII/secretos;
- plantillas por framework;
- salida Page Object Model;
- integracion con repositorios y pull requests.

### Fase 4: Calidad y CI

- ejecutar automaticamente el test generado en sandbox;
- adjuntar video/screenshot;
- reportar pass/fail;
- pedir autocorreccion si falla;
- crear PR con cambios;
- generar casos negativos;
- mapear test cases a Azure DevOps/Jira.

## Recomendacion tecnica

Para avanzar, mantener dos carriles:

1. Playwright TypeScript como target principal de investigacion.
2. Java Selenium como target empresarial opcional.

Playwright deberia ser el baseline porque permite validar la idea con menos friccion. Java Selenium debe evaluarse cuando exista una necesidad real de integracion con estandares de la empresa.

## Preguntas para la empresa

- Que frameworks de automatizacion ya usan?
- Hay estandar de Page Object Model?
- Donde viven credenciales de prueba?
- Que ambientes puede tocar el agente?
- Que acciones deben requerir aprobacion?
- Se permite enviar snapshots de UI a un proveedor externo?
- Que tipos de datos sensibles aparecen en la UI?
- Cual es el costo maximo aceptable por flujo generado?
- El codigo generado debe abrir PR o solo descargarse?
- Quien aprueba que un test generado pase a CI?

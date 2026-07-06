# PoC: pasos en lenguaje natural a Playwright

Esta carpeta prueba una idea concreta: darle a Claude pasos generales, permitirle explorar una app con Playwright MCP y guardar un `.spec.ts` de Playwright para evaluar si el codigo generado sirve como base reutilizable.

Para entender la arquitectura, costos, seguridad, limitaciones y roadmap, revisa [docs/README.md](./docs/README.md).

## Setup rapido

```powershell
npm install
Copy-Item .env.example .env
notepad .env
```

En `.env`, pega tu `ANTHROPIC_API_KEY`. Usa credenciales de prueba, nunca credenciales personales o productivas.

## Primera corrida sin credenciales

```powershell
npm run generate -- -- --url https://example.com --steps "Abrir la pagina principal y verificar que carga"
```

## Corrida contra tu app

```powershell
npm run generate -- -- --url http://localhost:3000 --steps-file flows/example.md
```

Si el flujo necesita login real, pon `POC_USERNAME` y `POC_PASSWORD` en `.env` y agrega `--share-credentials`:

```powershell
npm run generate -- -- --url http://localhost:3000 --steps-file flows/example.md --share-credentials
```

Ese flag manda esas credenciales de prueba al modelo para que pueda navegar durante la exploracion. El archivo generado sigue usando `process.env.POC_USERNAME` y `process.env.POC_PASSWORD`; no deberia hardcodear los valores.

## Preanalisis barato del repo de la app

La rama experimental permite generar un manifest compacto del repo de desarrollo de la app bajo prueba. La idea es pasar al agente rutas, pantallas, controles, ids y `data-testid` relevantes para que explore con mas punteria.

```powershell
npm run analyze-repo -- -- --app-repo C:\ruta\a\la\app --query-file flows/reporte-quincena-generico.md --out output\app-manifest.json
```

Luego se puede correr el generador usando ese contexto:

```powershell
npm run generate -- -- --url http://localhost:3000 --steps-file flows/reporte-quincena-generico.md --repo-manifest output\app-manifest.json --trace
```

Para comparar, ejecuta el mismo flujo una vez sin `--repo-manifest` y otra vez con `--repo-manifest`, revisando en `*.notes.md` los turns, costo aproximado, tokens reportados y calidad de selectores/evidencia.

## Salida

Cada corrida crea archivos en `output/`:

- `*.spec.ts` o `*.java`: el codigo generado, segun el target.
- `*.notes.md`: notas, supuestos, costo aproximado y estado de la corrida.

## Opciones utiles

```powershell
npm run generate -- -- --help
```

Alternativa directa, sin la particularidad de `npm run`:

```powershell
npx tsx src/generate-flow.ts --url http://localhost:3000 --steps-file flows/example.md
```

Las mas importantes:

- `--max-cost-usd 2`: sube el techo de costo para flujos largos.
- `--max-turns 30`: permite mas iteraciones del agente.
- `--headful`: abre navegador visible en vez de headless.
- `--test-id-attribute data-qa`: cambia el atributo de test id.
- `--ignore-https-errors`: util para ambientes internos con certificados raros.
- `--dry-run`: imprime el prompt redacted sin llamar a Anthropic.
- `--repo-manifest output/app-manifest.json`: agrega contexto estatico del repo de la app.
- `--java`: genera Java Selenium/JUnit 5 en vez de Playwright TypeScript.
- `--target playwright|java-selenium`: forma explicita de elegir el target.

## Generar Java Selenium

Playwright MCP sigue explorando la UI real, pero Claude puede convertir esa evidencia a otro framework de salida:

```powershell
npm run generate -- -- --steps "hacer login con usuario admin pass 12345 y hacer un reporte de la primera quincena de este mes" --java --trace --headful
```

La salida sera `output/*.java`. Para ejecutarla en un proyecto Java real necesitaras agregar dependencias como Selenium, JUnit 5 y, si el codigo lo usa, WebDriverManager.

## Que estamos evaluando

Para esta PoC, lo importante no es que el test pase a la primera. Lo que queremos medir es:

- si detecta selectores razonables (`getByRole`, `getByLabel`, `getByTestId`);
- si evita waits fragiles;
- si organiza el flujo de forma mantenible;
- si documenta bien los huecos cuando los pasos fueron demasiado generales;
- cuanto cuesta generar un flujo real.

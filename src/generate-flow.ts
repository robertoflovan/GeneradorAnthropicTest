import "dotenv/config";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { query } from "@anthropic-ai/claude-agent-sdk";

type OutputTarget = "playwright" | "java-selenium";

type CliOptions = {
  url?: string;
  steps?: string;
  stepsFile?: string;
  repoManifest?: string;
  outDir: string;
  model?: string;
  maxTurns: number;
  maxCostUsd?: number;
  headful: boolean;
  shareCredentials: boolean;
  testIdAttribute: string;
  browser?: string;
  viewportSize: string;
  timeoutAction: number;
  timeoutNavigation: number;
  ignoreHttpsErrors: boolean;
  dryRun: boolean;
  trace: boolean;
  outputTarget: OutputTarget;
  help: boolean;
};

type GeneratedFlow = {
  fileName: string;
  code: string;
  notes: string[];
  assumptions: string[];
  explorationStatus?: "explored" | "partial" | "not_explored";
  observedEvidence?: string[];
};

type TraceEvent = {
  at: string;
  type: string;
  data: unknown;
};

const runtimeSecretValues = new Set<string>();

const outputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["fileName", "code", "notes", "assumptions", "explorationStatus", "observedEvidence"],
  properties: {
    fileName: {
      type: "string",
      description: "Safe generated code file name using the requested target extension.",
    },
    code: {
      type: "string",
      description: "Complete test automation code in the requested target language/framework.",
    },
    notes: {
      type: "array",
      items: { type: "string" },
      description: "Useful notes for a human QA engineer reviewing the generated code.",
    },
    assumptions: {
      type: "array",
      items: { type: "string" },
      description: "Assumptions made because the natural-language steps were underspecified.",
    },
    explorationStatus: {
      type: "string",
      enum: ["explored", "partial", "not_explored"],
      description: "Whether the real app was explored through Playwright MCP.",
    },
    observedEvidence: {
      type: "array",
      items: { type: "string" },
      description: "Concrete UI facts actually observed through Playwright MCP. Empty if not explored.",
    },
  },
};

function buildSystemPrompt(outputTarget: OutputTarget) {
  const targetRules =
    outputTarget === "java-selenium"
      ? `
Target de salida:
- Genera Java Selenium WebDriver con JUnit 5.
- El archivo debe terminar en .java y la clase publica debe llamarse igual que el archivo.
- Incluye imports completos.
`.trim()
      : `
Target de salida:
- Genera un unico archivo TypeScript para @playwright/test.
- El archivo debe terminar en .spec.ts.
`.trim();

  return `
Eres un QA automation engineer senior. Tu tarea es explorar una aplicacion web con Playwright MCP y devolver codigo de automatizacion para el flujo solicitado.

${targetRules}
`.trim();
}

main().catch((error) => {
  console.error("\nError:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const baseUrl = options.url ?? process.env.APP_UNDER_TEST_URL;
  if (!baseUrl) {
    throw new Error("Falta --url o APP_UNDER_TEST_URL en .env.");
  }

  if (!options.steps && !options.stepsFile) {
    throw new Error("Falta --steps o --steps-file.");
  }

  if (!process.env.ANTHROPIC_API_KEY && !options.dryRun) {
    throw new Error("Falta ANTHROPIC_API_KEY. Copia .env.example a .env y pega tu key.");
  }

  const steps = options.steps ?? (await readFile(path.resolve(options.stepsFile!), "utf8"));
  registerRuntimeSecrets(steps);
  const repoManifestContext = options.repoManifest ? await buildRepoManifestContext(options.repoManifest, steps) : undefined;
  const prompt = buildPrompt(baseUrl, steps, options.shareCredentials, options.outputTarget, repoManifestContext);
  const mcpArgs = buildPlaywrightMcpArgs(options);

  if (options.dryRun) {
    console.log("Playwright MCP args:");
    console.log(JSON.stringify(mcpArgs, null, 2));
    console.log("\nPrompt redacted:");
    console.log(redactSecrets(prompt));
    return;
  }

  console.log("Iniciando agente con Playwright MCP...");
  console.log(`URL: ${baseUrl}`);
  console.log(`Modelo: ${options.model ?? "default del SDK"}`);
  console.log(`Salida: ${labelForTarget(options.outputTarget)}`);
  if (options.repoManifest) {
    console.log(`Repo manifest: ${options.repoManifest}`);
  }
  console.log(`Max turns: ${options.maxTurns}`);
  if (options.maxCostUsd !== undefined) {
    console.log(`Max cost USD: ${options.maxCostUsd}`);
  }

  let finalMessage: any;
  let usedPlaywrightMcp = false;
  const traceEvents: TraceEvent[] = [];

  const stream = query({
    prompt,
    options: {
      cwd: process.cwd(),
      model: options.model,
      maxTurns: options.maxTurns,
      maxBudgetUsd: options.maxCostUsd,
      mcpServers: {
        playwright: {
          command: "npx",
          args: mcpArgs,
        },
      },
      allowedTools: ["mcp__playwright__*"],
      disallowedTools: ["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash"],
      permissionMode: "dontAsk",
      strictMcpConfig: true,
      settingSources: [],
      systemPrompt: buildSystemPrompt(options.outputTarget),
      outputFormat: {
        type: "json_schema",
        schema: outputSchema,
      },
      env: {
        ...process.env,
        CLAUDE_AGENT_SDK_CLIENT_APP: "playwright-flow-poc",
        API_TIMEOUT_MS: process.env.API_TIMEOUT_MS ?? "180000",
        CLAUDE_CODE_MAX_RETRIES: process.env.CLAUDE_CODE_MAX_RETRIES ?? "2",
      },
      stderr: (data: string) => {
        const clean = data.trim();
        if (clean) {
          console.error(`[sdk] ${clean}`);
        }
      },
    },
  });

  for await (const message of stream) {
    if (options.trace) {
      const traceEvent = toTraceEvent(message);
      if (traceEvent) {
        traceEvents.push(traceEvent);
      }
    }

    if (messageUsesPlaywrightMcp(message)) {
      usedPlaywrightMcp = true;
    }

    printProgress(message);
    if ((message as any).type === "result") {
      finalMessage = message;
    }
  }

  if (!finalMessage) {
    throw new Error("El SDK termino sin devolver result.");
  }

  if (finalMessage.subtype !== "success") {
    throw new Error(`La corrida no termino correctamente: ${finalMessage.subtype}`);
  }

  const generated = redactGeneratedFlow(getGeneratedFlow(finalMessage));
  const outDir = path.resolve(options.outDir);
  await mkdir(outDir, { recursive: true });

  const safeName = ensureTargetFileName(generated.fileName || defaultFileNameForTarget(options.outputTarget), options.outputTarget);
  const codePath = path.join(outDir, safeName);
  const notesPath = sidecarPath(codePath, ".notes.md");
  const tracePath = sidecarPath(codePath, ".trace.json");

  await writeFile(codePath, `${normalizeCode(generated.code)}\n`, "utf8");
  await writeFile(notesPath, buildNotes(finalMessage, generated, baseUrl, options, usedPlaywrightMcp), "utf8");
  if (options.trace) {
    await writeFile(tracePath, `${JSON.stringify(traceEvents, null, 2)}\n`, "utf8");
  }

  console.log("\nListo.");
  console.log(`Codigo: ${codePath}`);
  console.log(`Notas: ${notesPath}`);
  if (options.trace) {
    console.log(`Trace: ${tracePath}`);
  }
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    outDir: "output",
    model: process.env.POC_MODEL,
    maxTurns: numberFromEnv("POC_MAX_TURNS", 18),
    maxCostUsd: optionalNumberFromEnv("POC_MAX_COST_USD"),
    headful: false,
    shareCredentials: false,
    testIdAttribute: "data-testid",
    viewportSize: "1365x768",
    timeoutAction: 10000,
    timeoutNavigation: 60000,
    ignoreHttpsErrors: false,
    dryRun: false,
    trace: false,
    outputTarget: "playwright",
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--") {
      continue;
    }

    switch (arg) {
      case "--url":
        options.url = takeValue(argv, ++i, arg);
        break;
      case "--steps":
        options.steps = takeValue(argv, ++i, arg);
        break;
      case "--steps-file":
        options.stepsFile = takeValue(argv, ++i, arg);
        break;
      case "--repo-manifest":
        options.repoManifest = takeValue(argv, ++i, arg);
        break;
      case "--out-dir":
        options.outDir = takeValue(argv, ++i, arg);
        break;
      case "--model":
        options.model = takeValue(argv, ++i, arg);
        break;
      case "--max-turns":
        options.maxTurns = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--max-cost-usd":
        options.maxCostUsd = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--headful":
        options.headful = true;
        break;
      case "--share-credentials":
        options.shareCredentials = true;
        break;
      case "--test-id-attribute":
        options.testIdAttribute = takeValue(argv, ++i, arg);
        break;
      case "--browser":
        options.browser = takeValue(argv, ++i, arg);
        break;
      case "--viewport-size":
        options.viewportSize = takeValue(argv, ++i, arg);
        break;
      case "--timeout-action":
        options.timeoutAction = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--timeout-navigation":
        options.timeoutNavigation = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--ignore-https-errors":
        options.ignoreHttpsErrors = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--trace":
        options.trace = true;
        break;
      case "--java":
        options.outputTarget = "java-selenium";
        break;
      case "--playwright":
        options.outputTarget = "playwright";
        break;
      case "--target":
        options.outputTarget = parseOutputTarget(takeValue(argv, ++i, arg));
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`Opcion no reconocida: ${arg}`);
    }
  }

  return options;
}

function buildPrompt(
  baseUrl: string,
  steps: string,
  shareCredentials: boolean,
  outputTarget: OutputTarget,
  repoManifestContext?: string
) {
  const credentialReference =
    outputTarget === "java-selenium"
      ? 'System.getenv("POC_USERNAME") y System.getenv("POC_PASSWORD")'
      : "process.env.POC_USERNAME y process.env.POC_PASSWORD";
  const credentialContext = shareCredentials
    ? `
Credenciales de prueba para exploracion:
- POC_USERNAME: ${process.env.POC_USERNAME ?? ""}
- POC_PASSWORD: ${process.env.POC_PASSWORD ?? ""}

Estas credenciales se comparten solo para navegar ahora. No las hardcodees en el codigo generado; usa ${credentialReference}.
`
    : `
No se comparten valores reales de credenciales en esta corrida. Si el flujo requiere login, genera codigo que use ${credentialReference}, y documenta cualquier parte que no pudiste explorar.
`;
  const repoContext = repoManifestContext
    ? `
Contexto estatico del repo de desarrollo:
${repoManifestContext}

Como usar este contexto:
- Es evidencia estatica extraida del codigo, no una observacion runtime.
- Usalo para priorizar rutas, pantallas y selectores durante la exploracion.
- Valida los datos importantes con Playwright MCP antes de afirmarlos como observedEvidence.
- Si la UI real contradice el repo, confia en la UI real y documenta la diferencia.
`
    : "";

  return `
URL base:
${baseUrl}

${credentialContext}

${repoContext}

Pasos del cliente:
${steps}

Entrega:
- Devuelve codigo ${labelForTarget(outputTarget)} listo para revisar.
- El test debe empezar navegando a la URL base.
- Usa nombres de test y variables legibles para negocio.
- Si el flujo permite crear datos, usa nombres claramente marcados como prueba.
`.trim();
}

async function buildRepoManifestContext(manifestPath: string, steps: string) {
  const raw = await readFile(path.resolve(manifestPath), "utf8");
  const manifest = JSON.parse(raw) as any;
  const queryTokens = tokenizeRepoContext(steps);
  const screens = Array.isArray(manifest.screens)
    ? manifest.screens
        .map((screen: any) => ({
          ...screen,
          score: scoreRepoScreen(screen, queryTokens),
        }))
        .sort((a: any, b: any) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 6)
        .map(compactScreenForPrompt)
    : [];
  const routes = Array.isArray(manifest.routes)
    ? manifest.routes
        .map((route: any) => ({
          ...route,
          score: scoreRepoText(`${route.path ?? ""} ${route.sourceFile ?? ""}`, queryTokens),
        }))
        .sort((a: any, b: any) => (b.score ?? 0) - (a.score ?? 0))
        .slice(0, 25)
        .map((route: any) => ({
          path: route.path,
          kind: route.kind,
          sourceFile: route.sourceFile,
          score: route.score,
        }))
    : [];

  const compact = {
    source: "static_repo_preanalysis",
    manifestFile: path.basename(manifestPath),
    packageName: manifest.packageName,
    frameworks: manifest.frameworks,
    filesAnalyzed: manifest.filesAnalyzed,
    rankedScreens: screens,
    routeCandidates: routes,
  };
  const serialized = JSON.stringify(compact, null, 2);
  const maxChars = 12000;

  return serialized.length <= maxChars ? serialized : `${serialized.slice(0, maxChars)}\n... [manifest truncado]`;
}

function compactScreenForPrompt(screen: any) {
  return {
    name: screen.name,
    route: screen.route,
    sourceFile: screen.sourceFile,
    score: screen.score,
    headings: Array.isArray(screen.headings) ? screen.headings.slice(0, 5) : [],
    controls: Array.isArray(screen.controls) ? screen.controls.slice(0, 18).map(compactControlForPrompt) : [],
    keywords: Array.isArray(screen.keywords) ? screen.keywords.slice(0, 25) : [],
  };
}

function compactControlForPrompt(control: any) {
  return Object.fromEntries(
    ["kind", "name", "selector", "testId", "id", "role", "type"]
      .map((key) => [key, control[key]])
      .filter(([, value]) => value !== undefined && value !== "")
  );
}

function scoreRepoScreen(screen: any, queryTokens: string[]) {
  return scoreRepoText(
    [
      screen.name,
      screen.route,
      screen.sourceFile,
      ...(Array.isArray(screen.headings) ? screen.headings : []),
      ...(Array.isArray(screen.keywords) ? screen.keywords : []),
      ...(Array.isArray(screen.controls)
        ? screen.controls.flatMap((control: any) => [
            control.name,
            control.selector,
            control.testId,
            control.id,
            control.role,
          ])
        : []),
    ]
      .filter(Boolean)
      .join(" "),
    queryTokens
  );
}

function scoreRepoText(value: string, queryTokens: string[]) {
  if (queryTokens.length === 0) {
    return 0;
  }

  const tokens = new Set(tokenizeRepoContext(value));
  let score = 0;

  for (const queryToken of queryTokens) {
    if (tokens.has(queryToken)) {
      score += 4;
      continue;
    }

    if (Array.from(tokens).some((token) => token.includes(queryToken) || queryToken.includes(token))) {
      score += 1;
    }
  }

  return score;
}

function tokenizeRepoContext(value: string) {
  return (
    value
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g) ?? []
  );
}

function buildPlaywrightMcpArgs(options: CliOptions) {
  const args = [
    "-y",
    "@playwright/mcp@latest",
    "--isolated",
    "--codegen",
    options.outputTarget === "playwright" ? "typescript" : "none",
    "--test-id-attribute",
    options.testIdAttribute,
    "--viewport-size",
    options.viewportSize,
    "--timeout-action",
    String(options.timeoutAction),
    "--timeout-navigation",
    String(options.timeoutNavigation),
  ];

  if (!options.headful) {
    args.push("--headless");
  }

  if (options.browser) {
    args.push("--browser", options.browser);
  }

  if (options.ignoreHttpsErrors) {
    args.push("--ignore-https-errors");
  }

  return args;
}

function printProgress(message: unknown) {
  const msg = message as any;

  if (msg.type === "assistant") {
    const blocks = Array.isArray(msg.message?.content) ? msg.message.content : [];
    const toolNames = blocks
      .filter((block: any) => block.type === "tool_use")
      .map((block: any) => block.name)
      .filter(Boolean);
    const text = blocks
      .filter((block: any) => block.type === "text")
      .map((block: any) => block.text)
      .join("\n")
      .trim();

    if (toolNames.length > 0) {
      console.log(`Herramientas: ${toolNames.join(", ")}`);
    }

    if (text) {
      console.log(`Claude: ${text.slice(0, 220)}${text.length > 220 ? "..." : ""}`);
    }
  }

  if (msg.type === "result") {
    const cost = typeof msg.total_cost_usd === "number" ? `$${msg.total_cost_usd.toFixed(4)}` : "n/d";
    console.log(`Resultado: ${msg.subtype}; costo aprox: ${cost}; turns: ${msg.num_turns ?? "n/d"}`);
  }
}

function toTraceEvent(message: unknown): TraceEvent | undefined {
  const msg = message as any;
  const base = {
    at: new Date().toISOString(),
    type: String(msg.type ?? "unknown"),
  };

  if (msg.type === "assistant") {
    const blocks = Array.isArray(msg.message?.content) ? msg.message.content : [];
    const text = blocks
      .filter((block: any) => block.type === "text")
      .map((block: any) => block.text)
      .join("\n")
      .trim();
    const toolUses = blocks
      .filter((block: any) => block.type === "tool_use")
      .map((block: any) => ({
        name: block.name,
        input: redactSensitive(block.input),
      }));

    if (!text && toolUses.length === 0) {
      return undefined;
    }

    return {
      ...base,
      data: {
        text,
        toolUses,
      },
    };
  }

  if (msg.type === "tool_use_summary") {
    return {
      ...base,
      data: {
        summary: msg.summary,
        precedingToolUseIds: msg.preceding_tool_use_ids,
      },
    };
  }

  if (msg.type === "tool_progress") {
    return {
      ...base,
      data: {
        toolName: msg.tool_name,
        elapsedTimeSeconds: msg.elapsed_time_seconds,
      },
    };
  }

  if (msg.type === "system" && msg.subtype === "thinking_tokens") {
    return {
      ...base,
      type: "thinking_tokens",
      data: {
        estimatedTokens: msg.estimated_tokens,
        estimatedTokensDelta: msg.estimated_tokens_delta,
      },
    };
  }

  if (msg.type === "result") {
    return {
      ...base,
      data: {
        subtype: msg.subtype,
        numTurns: msg.num_turns,
        totalCostUsd: msg.total_cost_usd,
        stopReason: msg.stop_reason,
        usage: msg.usage,
      },
    };
  }

  return undefined;
}

function getGeneratedFlow(finalMessage: any): GeneratedFlow {
  const structured = finalMessage.structured_output;
  if (structured && typeof structured === "object") {
    return validateGeneratedFlow(structured);
  }

  if (typeof finalMessage.result === "string") {
    return validateGeneratedFlow(JSON.parse(extractJson(finalMessage.result)));
  }

  throw new Error("No pude leer la salida estructurada del agente.");
}

function validateGeneratedFlow(value: any): GeneratedFlow {
  if (!value || typeof value !== "object") {
    throw new Error("La salida estructurada no es un objeto.");
  }

  return {
    fileName: String(value.fileName ?? "generated-flow.spec.ts"),
    code: String(value.code ?? ""),
    notes: Array.isArray(value.notes) ? value.notes.map(String) : [],
    assumptions: Array.isArray(value.assumptions) ? value.assumptions.map(String) : [],
    explorationStatus: normalizeExplorationStatus(value.explorationStatus),
    observedEvidence: Array.isArray(value.observedEvidence) ? value.observedEvidence.map(String) : [],
  };
}

function redactGeneratedFlow(flow: GeneratedFlow): GeneratedFlow {
  return {
    ...flow,
    code: redactSecrets(flow.code),
    notes: flow.notes.map((note) => redactSecrets(note)),
    assumptions: flow.assumptions.map((assumption) => redactSecrets(assumption)),
    observedEvidence: flow.observedEvidence?.map((evidence) => redactSecrets(evidence)),
  };
}

function buildNotes(finalMessage: any, generated: GeneratedFlow, baseUrl: string, options: CliOptions, usedPlaywrightMcp: boolean) {
  const cost = typeof finalMessage.total_cost_usd === "number" ? `$${finalMessage.total_cost_usd.toFixed(4)}` : "n/d";
  const usage = finalMessage.usage ? JSON.stringify(finalMessage.usage, null, 2) : "n/d";

  return `# Notas de generacion

- URL: ${baseUrl}
- Modelo: ${options.model ?? "default del SDK"}
- Salida: ${labelForTarget(options.outputTarget)}
- Turns: ${finalMessage.num_turns ?? "n/d"}
- Costo aproximado: ${cost}
- Credenciales compartidas con el modelo: ${options.shareCredentials ? "si, desde variables POC_*" : "no"}
- Repo manifest usado: ${options.repoManifest ?? "no"}
- Playwright MCP usado: ${usedPlaywrightMcp ? "si" : "no"}
- Estado de exploracion reportado: ${generated.explorationStatus ?? "no_reportado"}

## Evidencia observada

${formatList(generated.observedEvidence ?? [])}

## Supuestos

${formatList(generated.assumptions)}

## Notas

${formatList(generated.notes)}

## Uso reportado por el SDK

\`\`\`json
${usage}
\`\`\`
`;
}

function messageUsesPlaywrightMcp(message: unknown) {
  const msg = message as any;
  if (msg.type !== "assistant") {
    return false;
  }

  const blocks = Array.isArray(msg.message?.content) ? msg.message.content : [];
  return blocks.some((block: any) => block.type === "tool_use" && typeof block.name === "string" && block.name.startsWith("mcp__playwright__"));
}

function normalizeExplorationStatus(value: unknown) {
  if (value === "explored" || value === "partial" || value === "not_explored") {
    return value;
  }

  return undefined;
}

function normalizeCode(code: string) {
  const trimmed = code.trim();
  const fenced = trimmed.match(/^```(?:ts|typescript)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function extractJson(text: string) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) {
    return fenced[1];
  }

  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    return trimmed.slice(first, last + 1);
  }

  return trimmed;
}

function sanitizeFileName(fileName: string) {
  return path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "-");
}

function ensureTargetFileName(fileName: string, outputTarget: OutputTarget) {
  const safeName = sanitizeFileName(fileName);
  const extension = extensionForTarget(outputTarget);
  if (safeName.endsWith(extension)) {
    return safeName;
  }

  const baseName = safeName.replace(/\.(spec\.ts|ts|java)$/i, "");
  return `${baseName}${extension}`;
}

function sidecarPath(codePath: string, sidecarExtension: ".notes.md" | ".trace.json") {
  return codePath.replace(/\.(spec\.ts|ts|java)$/i, sidecarExtension);
}

function defaultFileNameForTarget(outputTarget: OutputTarget) {
  return outputTarget === "java-selenium" ? "GeneratedFlowTest.java" : "generated-flow.spec.ts";
}

function extensionForTarget(outputTarget: OutputTarget) {
  return outputTarget === "java-selenium" ? ".java" : ".spec.ts";
}

function labelForTarget(outputTarget: OutputTarget) {
  return outputTarget === "java-selenium" ? "Java Selenium/JUnit 5" : "Playwright TypeScript";
}

function parseOutputTarget(value: string): OutputTarget {
  const normalized = value.toLowerCase();
  if (normalized === "java" || normalized === "selenium" || normalized === "java-selenium") {
    return "java-selenium";
  }

  if (normalized === "playwright" || normalized === "ts" || normalized === "typescript") {
    return "playwright";
  }

  throw new Error(`Target no soportado: ${value}. Usa playwright o java-selenium.`);
}

function formatList(values: string[]) {
  if (values.length === 0) {
    return "- Ninguno.";
  }

  return values.map((value) => `- ${value}`).join("\n");
}

function takeValue(argv: string[], index: number, flag: string) {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`Falta valor para ${flag}.`);
  }

  return value;
}

function parseNumber(value: string, flag: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${flag} debe ser numerico.`);
  }

  return parsed;
}

function numberFromEnv(name: string, fallback: number) {
  const value = process.env[name];
  if (!value) {
    return fallback;
  }

  return parseNumber(value, name);
}

function optionalNumberFromEnv(name: string) {
  const value = process.env[name];
  return value ? parseNumber(value, name) : undefined;
}

function redactSecrets(text: string) {
  let output = text;
  for (const secret of [process.env.ANTHROPIC_API_KEY, process.env.POC_PASSWORD, ...runtimeSecretValues]) {
    if (secret) {
      output = output.split(secret).join("[REDACTED]");
    }
  }

  return output;
}

function registerRuntimeSecrets(text: string) {
  for (const value of extractInlineCredentialValues(text)) {
    runtimeSecretValues.add(value);
  }
}

function extractInlineCredentialValues(text: string) {
  const values = new Set<string>();
  const patterns = [
    /\b(?:password|pass|pwd|contrasena|contraseña)\b\s*(?:=|:|es|de)\s*["']?([^\s"',.;]+)/gi,
    /\b(?:clave|secret)\b\s*(?:=|:|es|de)\s*["']?([^\s"',.;]+)/gi,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1]?.trim();
      if (value && value.length >= 3) {
        values.add(value);
      }
    }
  }

  return values;
}

function redactSensitive(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item));
  }

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    if (hasSensitiveDescriptor(record)) {
      return Object.fromEntries(
        Object.entries(record).map(([key, nestedValue]) => {
          if (/^(value|text)$/i.test(key)) {
            return [key, "[REDACTED]"];
          }

          return [key, redactSensitive(nestedValue)];
        })
      );
    }

    return Object.fromEntries(
      Object.entries(record).map(([key, nestedValue]) => {
        if (/password|pass|contrase|secret|token|api.?key/i.test(key)) {
          return [key, "[REDACTED]"];
        }

        return [key, redactSensitive(nestedValue)];
      })
    );
  }

  return value;
}

function hasSensitiveDescriptor(record: Record<string, unknown>) {
  return ["name", "element", "label", "target"].some((key) => {
    const value = record[key];
    return typeof value === "string" && /password|pass|contrase|secret|token|api.?key/i.test(value);
  });
}

function printHelp() {
  console.log(`
Uso:
  npm run generate -- -- --url <url> --steps "1. login 2. hacer venta"
  npm run generate -- -- --url <url> --steps-file flows/example.md

Alternativa:
  npx tsx src/generate-flow.ts --url <url> --steps-file flows/example.md

Opciones:
  --url <url>                 URL base de la app. Alternativa: APP_UNDER_TEST_URL.
  --steps <texto>             Pasos en lenguaje natural.
  --steps-file <ruta>         Archivo markdown/texto con pasos.
  --repo-manifest <ruta>      Manifest compacto generado por analyze-repo.
  --out-dir <ruta>            Carpeta de salida. Default: output.
  --model <modelo>            Alias o modelo Claude. Default: POC_MODEL o SDK.
  --max-turns <n>             Maximo de vueltas agenticas. Default: POC_MAX_TURNS o 18.
  --max-cost-usd <n>          Techo de costo aproximado. Default: POC_MAX_COST_USD.
  --share-credentials         Comparte POC_USERNAME/POC_PASSWORD con el modelo.
  --headful                   Abre navegador visible.
  --browser <nombre>          chrome, firefox, webkit o msedge.
  --test-id-attribute <attr>  Atributo usado por getByTestId. Default: data-testid.
  --viewport-size <WxH>       Viewport MCP. Default: 1365x768.
  --ignore-https-errors       Ignora errores TLS del browser.
  --dry-run                   Muestra config/prompt sin llamar a Anthropic.
  --trace                     Guarda output/*.trace.json con eventos observables.
  --help                      Muestra esta ayuda.
`);
}

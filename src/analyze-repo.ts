import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

type CliOptions = {
  repo: string;
  out: string;
  query?: string;
  queryFile?: string;
  maxFiles: number;
  maxScreens: number;
  maxControlsPerFile: number;
  help: boolean;
};

type RouteCandidate = {
  path: string;
  kind: string;
  sourceFile: string;
  score?: number;
};

type ControlCandidate = {
  kind: string;
  name?: string;
  selector?: string;
  testId?: string;
  id?: string;
  role?: string;
  type?: string;
};

type ScreenCandidate = {
  name: string;
  route?: string;
  sourceFile: string;
  headings: string[];
  controls: ControlCandidate[];
  keywords: string[];
  score?: number;
};

type PackageInfo = {
  name?: string;
  frameworks: string[];
};

const sourceExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".vue", ".svelte", ".html", ".astro"]);

const excludedDirs = new Set([
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".playwright-mcp",
  "coverage",
  "dist",
  "build",
  "node_modules",
  "output",
  "playwright-report",
  "test-results",
]);

const maxFileBytes = 300_000;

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

  const repoRoot = path.resolve(options.repo);
  const query = options.query ?? (options.queryFile ? await readFile(path.resolve(options.queryFile), "utf8") : undefined);
  const queryTokens = tokenize(query ?? "");
  const packageInfo = await readPackageInfo(repoRoot);
  const sourceFiles = (await collectSourceFiles(repoRoot, repoRoot)).slice(0, options.maxFiles);

  const screens: ScreenCandidate[] = [];
  const routeCandidates: RouteCandidate[] = [];

  for (const filePath of sourceFiles) {
    const relativeFile = toPosix(path.relative(repoRoot, filePath));
    const source = await readFile(filePath, "utf8");
    const facts = analyzeSourceFile(relativeFile, source, queryTokens, options.maxControlsPerFile);

    routeCandidates.push(...facts.routes);
    if (facts.screen) {
      screens.push(facts.screen);
    }
  }

  const routes = uniqueRoutes(routeCandidates)
    .map((route) => ({
      ...route,
      score: scoreText(`${route.path} ${route.sourceFile}`, queryTokens),
    }))
    .sort(byScoreThenPath)
    .slice(0, 120);

  const rankedScreens = screens
    .map((screen) => ({
      ...screen,
      score: screen.score ?? scoreScreen(screen, queryTokens),
    }))
    .sort(byScoreThenScreen)
    .slice(0, options.maxScreens);

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    repoRootName: path.basename(repoRoot),
    packageName: packageInfo.name,
    frameworks: packageInfo.frameworks,
    filesAnalyzed: sourceFiles.length,
    query: query ? compactText(query, 500) : undefined,
    routes,
    screens: rankedScreens,
  };

  const outPath = path.resolve(options.out);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  console.log("Analisis listo.");
  console.log(`Repo: ${repoRoot}`);
  console.log(`Archivos analizados: ${sourceFiles.length}`);
  console.log(`Rutas candidatas: ${routes.length}`);
  console.log(`Pantallas candidatas: ${rankedScreens.length}`);
  console.log(`Manifest: ${outPath}`);
}

function analyzeSourceFile(sourceFile: string, source: string, queryTokens: string[], maxControlsPerFile: number) {
  const scanText = stripComments(source);
  const routes = extractRoutes(scanText, sourceFile);
  const headings = uniqueStrings(extractHeadings(scanText)).slice(0, 12);
  const controls = uniqueControls(extractControls(scanText)).slice(0, maxControlsPerFile);

  const hasUiFacts = routes.length > 0 || headings.length > 0 || controls.length > 0;
  const screen = hasUiFacts
    ? buildScreenCandidate(sourceFile, routes, headings, controls, queryTokens)
    : undefined;

  return { routes, screen };
}

function buildScreenCandidate(
  sourceFile: string,
  routes: RouteCandidate[],
  headings: string[],
  controls: ControlCandidate[],
  queryTokens: string[]
): ScreenCandidate {
  const route = routes[0]?.path;
  const name = headings[0] ?? route ?? titleFromFile(sourceFile);
  const keywordSource = [
    sourceFile,
    route ?? "",
    ...headings,
    ...controls.flatMap((control) => [
      control.kind,
      control.name ?? "",
      control.selector ?? "",
      control.testId ?? "",
      control.id ?? "",
      control.role ?? "",
    ]),
  ].join(" ");

  const keywords = Array.from(new Set(tokenize(keywordSource))).slice(0, 45);

  return {
    name,
    route,
    sourceFile,
    headings,
    controls,
    keywords,
    score: scoreText(keywordSource, queryTokens),
  };
}

async function collectSourceFiles(currentDir: string, repoRoot: string): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      if (excludedDirs.has(entry.name)) {
        continue;
      }

      files.push(...(await collectSourceFiles(fullPath, repoRoot)));
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const extension = path.extname(entry.name).toLowerCase();
    if (!sourceExtensions.has(extension)) {
      continue;
    }

    const fileStat = await stat(fullPath);
    if (fileStat.size > maxFileBytes) {
      continue;
    }

    files.push(fullPath);
  }

  return files.sort((a, b) => toPosix(path.relative(repoRoot, a)).localeCompare(toPosix(path.relative(repoRoot, b))));
}

async function readPackageInfo(repoRoot: string): Promise<PackageInfo> {
  try {
    const packageJson = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8")) as {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = {
      ...(packageJson.dependencies ?? {}),
      ...(packageJson.devDependencies ?? {}),
    };

    return {
      name: packageJson.name,
      frameworks: detectFrameworks(Object.keys(deps)),
    };
  } catch {
    return { frameworks: [] };
  }
}

function detectFrameworks(dependencyNames: string[]) {
  const detected = new Set<string>();
  const names = new Set(dependencyNames);

  if (names.has("react")) detected.add("react");
  if (names.has("react-router") || names.has("react-router-dom")) detected.add("react-router");
  if (names.has("vue")) detected.add("vue");
  if (names.has("vue-router")) detected.add("vue-router");
  if (names.has("@angular/core")) detected.add("angular");
  if (names.has("svelte")) detected.add("svelte");
  if (names.has("@sveltejs/kit")) detected.add("sveltekit");
  if (names.has("next")) detected.add("next");
  if (names.has("nuxt")) detected.add("nuxt");
  if (names.has("astro")) detected.add("astro");

  return Array.from(detected).sort();
}

function extractRoutes(source: string, sourceFile: string): RouteCandidate[] {
  const routes: RouteCandidate[] = [];
  const specs = [
    { kind: "jsx-route-path", regex: /<Route\b[^>]*\bpath\s*=\s*(?:"([^"]+)"|'([^']+)'|{["'`]([^"'`]+)["'`]})/gi },
    { kind: "route-object-path", regex: /\bpath\s*:\s*["'`]([^"'`]+)["'`]/gi },
    { kind: "router-link-to", regex: /\bto\s*=\s*(?:"([^"]+)"|'([^']+)'|{["'`]([^"'`]+)["'`]})/gi },
    { kind: "href", regex: /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|{["'`]([^"'`]+)["'`]})/gi },
    { kind: "navigate-call", regex: /\bnavigate\s*\(\s*["'`]([^"'`]+)["'`]/gi },
    { kind: "hash-route-literal", regex: /["'`](#\/[^"'`]+)["'`]/gi },
  ];

  for (const spec of specs) {
    for (const match of source.matchAll(spec.regex)) {
      const value = firstGroup(match);
      if (value && looksLikeRoute(value)) {
        routes.push({
          path: normalizeRoute(value),
          kind: spec.kind,
          sourceFile,
        });
      }
    }
  }

  return uniqueRoutes(routes);
}

function extractControls(source: string): ControlCandidate[] {
  return [
    ...extractButtons(source),
    ...extractLinks(source),
    ...extractInputs(source),
    ...extractLabels(source),
    ...extractElementsWithStableAttributes(source),
  ];
}

function extractButtons(source: string): ControlCandidate[] {
  const controls: ControlCandidate[] = [];

  for (const match of source.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const name = cleanText(readAttribute(attrs, ["aria-label", "title"]) ?? stripTags(body));

    controls.push({
      kind: "button",
      name: name || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: readAttribute(attrs, ["type"]),
    });
  }

  for (const match of source.matchAll(/<([A-Z][\w.]*Button|Button|BaseButton|IconButton)\b([^>]*)\/?>/g)) {
    const attrs = match[2] ?? "";
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const name = cleanText(readAttribute(attrs, ["aria-label", "label", "title", "text"]));

    controls.push({
      kind: "button",
      name: name || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: readAttribute(attrs, ["type", "variant"]),
    });
  }

  return controls;
}

function extractLinks(source: string): ControlCandidate[] {
  const controls: ControlCandidate[] = [];

  for (const match of source.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    const href = readAttribute(attrs, ["href"]);
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const name = cleanText(readAttribute(attrs, ["aria-label", "title"]) ?? stripTags(body));

    controls.push({
      kind: "link",
      name: name || href || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: href,
    });
  }

  for (const match of source.matchAll(/<([A-Z][\w.]*Link|Link|NavLink|RouterLink)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const attrs = match[2] ?? "";
    const body = match[3] ?? "";
    const to = readAttribute(attrs, ["to", "href"]);
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const name = cleanText(readAttribute(attrs, ["aria-label", "label", "title"]) ?? stripTags(body));

    controls.push({
      kind: "link",
      name: name || to || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: to,
    });
  }

  return controls;
}

function extractInputs(source: string): ControlCandidate[] {
  const controls: ControlCandidate[] = [];

  for (const match of source.matchAll(/<(input|textarea|select)\b([^>]*)>/gi)) {
    const tag = (match[1] ?? "input").toLowerCase();
    const attrs = match[2] ?? "";
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const inputType = readAttribute(attrs, ["type"]) ?? (tag === "select" ? "select" : tag === "textarea" ? "textarea" : "text");
    const name = cleanText(readAttribute(attrs, ["aria-label", "placeholder", "label", "name"]) ?? id ?? testId);

    controls.push({
      kind: tag === "select" ? "select" : "textbox",
      name: name || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: inputType,
    });
  }

  for (const match of source.matchAll(/<([A-Z][\w.]*Input|Input|TextField|Select|Textarea|DatePicker)\b([^>]*)\/?>/g)) {
    const tag = match[1] ?? "Input";
    const attrs = match[2] ?? "";
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const name = cleanText(readAttribute(attrs, ["aria-label", "placeholder", "label", "name"]) ?? id ?? testId);

    controls.push({
      kind: /select/i.test(tag) ? "select" : "textbox",
      name: name || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: readAttribute(attrs, ["type"]),
    });
  }

  return controls;
}

function extractLabels(source: string): ControlCandidate[] {
  const controls: ControlCandidate[] = [];

  for (const match of source.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/gi)) {
    const attrs = match[1] ?? "";
    const text = cleanText(stripTags(match[2] ?? ""));
    const forId = readAttribute(attrs, ["for", "htmlFor"]);

    if (!text && !forId) {
      continue;
    }

    controls.push({
      kind: "label",
      name: text || forId,
      selector: forId ? `#${forId}` : undefined,
      id: forId,
    });
  }

  return controls;
}

function extractElementsWithStableAttributes(source: string): ControlCandidate[] {
  const controls: ControlCandidate[] = [];

  for (const match of source.matchAll(/<([a-zA-Z][\w.-]*)\b([^>]*)>/g)) {
    const tag = (match[1] ?? "").toLowerCase();
    const attrs = match[2] ?? "";
    const id = readAttribute(attrs, ["id"]);
    const testId = readAttribute(attrs, ["data-testid", "data-test-id", "data-qa", "data-cy"]);
    const ariaLabel = cleanText(readAttribute(attrs, ["aria-label", "title"]));

    if (!id && !testId && !ariaLabel) {
      continue;
    }

    controls.push({
      kind: tagToControlKind(tag),
      name: ariaLabel || testId || id,
      selector: id ? `#${id}` : undefined,
      testId,
      id,
      role: readAttribute(attrs, ["role"]),
      type: readAttribute(attrs, ["type"]),
    });
  }

  return controls;
}

function extractHeadings(source: string) {
  const headings: string[] = [];

  for (const match of source.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi)) {
    const text = cleanText(stripTags(match[1] ?? ""));
    if (text) {
      headings.push(text);
    }
  }

  for (const match of source.matchAll(/<(Heading|Title|PageTitle|CardTitle)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const text = cleanText(stripTags(match[2] ?? ""));
    if (text) {
      headings.push(text);
    }
  }

  return headings;
}

function readAttribute(attrs: string, names: string[]) {
  for (const name of names) {
    const escaped = escapeRegExp(name);
    const regex = new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*["'\`]([^"'\`]*)["'\`]\\s*\\})`, "i");
    const match = attrs.match(regex);
    const value = firstGroup(match);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

function tagToControlKind(tag: string) {
  if (tag === "a") return "link";
  if (tag === "button") return "button";
  if (tag === "input" || tag === "textarea") return "textbox";
  if (tag === "select") return "select";
  return "element";
}

function looksLikeRoute(value: string) {
  const normalized = value.trim();

  if (!normalized || normalized.length > 160) return false;
  if (/^(https?:|mailto:|tel:|javascript:)/i.test(normalized)) return false;
  if (/\s/.test(normalized)) return false;
  if (/[{};]/.test(normalized)) return false;

  return (
    normalized.startsWith("/") ||
    normalized.startsWith("#/") ||
    normalized.startsWith("./") ||
    /^[a-z0-9_-]+(\/[a-z0-9_:@.-]+)+$/i.test(normalized)
  );
}

function normalizeRoute(value: string) {
  return value.trim().replace(/\/+$/, "") || "/";
}

function stripComments(source: string) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function stripTags(value: string) {
  return value
    .replace(/\{[\s\S]*?\}/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function cleanText(value?: string) {
  if (!value) return undefined;

  const cleaned = value
    .replace(/\s+/g, " ")
    .replace(/^[{("'\s]+|[})"'\s]+$/g, "")
    .trim();

  if (!cleaned || cleaned.length > 120) {
    return undefined;
  }

  if (/^[.:;,_\-{}()[\]]+$/.test(cleaned)) {
    return undefined;
  }

  return cleaned;
}

function compactText(value: string, maxLength: number) {
  const compacted = value.replace(/\s+/g, " ").trim();
  return compacted.length <= maxLength ? compacted : `${compacted.slice(0, maxLength - 3)}...`;
}

function titleFromFile(sourceFile: string) {
  const base = path.basename(sourceFile, path.extname(sourceFile));
  return base
    .replace(/[-_.]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

function uniqueRoutes(routes: RouteCandidate[]) {
  const seen = new Set<string>();
  const unique: RouteCandidate[] = [];

  for (const route of routes) {
    const key = `${route.path}|${route.kind}|${route.sourceFile}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    unique.push(route);
  }

  return unique;
}

function uniqueControls(controls: ControlCandidate[]) {
  const seen = new Set<string>();
  const unique: ControlCandidate[] = [];

  for (const control of controls) {
    const key = [
      control.kind,
      control.name ?? "",
      control.selector ?? "",
      control.testId ?? "",
      control.id ?? "",
      control.role ?? "",
      control.type ?? "",
    ].join("|");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    unique.push(removeUndefined(control));
  }

  return unique;
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function removeUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, nestedValue]) => nestedValue !== undefined && nestedValue !== "")) as T;
}

function tokenize(value: string) {
  const normalized = value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

  return normalized.match(/[a-z0-9]{3,}/g) ?? [];
}

function scoreScreen(screen: ScreenCandidate, queryTokens: string[]) {
  return scoreText(
    [
      screen.name,
      screen.route ?? "",
      screen.sourceFile,
      ...screen.headings,
      ...screen.keywords,
      ...screen.controls.flatMap((control) => [
        control.name ?? "",
        control.selector ?? "",
        control.testId ?? "",
        control.id ?? "",
        control.role ?? "",
      ]),
    ].join(" "),
    queryTokens
  );
}

function scoreText(value: string, queryTokens: string[]) {
  if (queryTokens.length === 0) {
    return 0;
  }

  const tokens = new Set(tokenize(value));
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

function byScoreThenScreen(a: ScreenCandidate, b: ScreenCandidate) {
  return (b.score ?? 0) - (a.score ?? 0) || a.sourceFile.localeCompare(b.sourceFile);
}

function byScoreThenPath(a: RouteCandidate, b: RouteCandidate) {
  return (b.score ?? 0) - (a.score ?? 0) || a.path.localeCompare(b.path);
}

function firstGroup(match: RegExpMatchArray | RegExpExecArray | null) {
  if (!match) {
    return undefined;
  }

  for (let i = 1; i < match.length; i += 1) {
    if (match[i] !== undefined) {
      return match[i];
    }
  }

  return undefined;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toPosix(value: string) {
  return value.split(path.sep).join("/");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    repo: ".",
    out: "output/app-manifest.json",
    maxFiles: 800,
    maxScreens: 80,
    maxControlsPerFile: 60,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--") {
      continue;
    }

    switch (arg) {
      case "--repo":
      case "--app-repo":
        options.repo = takeValue(argv, ++i, arg);
        break;
      case "--out":
        options.out = takeValue(argv, ++i, arg);
        break;
      case "--query":
        options.query = takeValue(argv, ++i, arg);
        break;
      case "--query-file":
        options.queryFile = takeValue(argv, ++i, arg);
        break;
      case "--max-files":
        options.maxFiles = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--max-screens":
        options.maxScreens = parseNumber(takeValue(argv, ++i, arg), arg);
        break;
      case "--max-controls-per-file":
        options.maxControlsPerFile = parseNumber(takeValue(argv, ++i, arg), arg);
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

function takeValue(argv: string[], index: number, flag: string) {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`Falta valor para ${flag}.`);
  }

  return value;
}

function parseNumber(value: string, flag: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${flag} debe ser numerico y positivo.`);
  }

  return parsed;
}

function printHelp() {
  console.log(`
Uso:
  npm run analyze-repo -- -- --repo <ruta-app> --query-file flows/reporte-quincena-generico.md --out output/app-manifest.json

Opciones:
  --repo <ruta>                    Repo local de la app a analizar. Default: .
  --app-repo <ruta>                Alias de --repo.
  --out <ruta>                     Archivo JSON de salida. Default: output/app-manifest.json.
  --query <texto>                  Texto del flujo para rankear pantallas candidatas.
  --query-file <ruta>              Archivo con pasos del flujo para rankear pantallas.
  --max-files <n>                  Maximo de archivos fuente analizados. Default: 800.
  --max-screens <n>                Maximo de pantallas candidatas en el manifest. Default: 80.
  --max-controls-per-file <n>      Maximo de controles por archivo. Default: 60.
  --help                           Muestra esta ayuda.
`);
}

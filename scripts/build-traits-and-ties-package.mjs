// Build the Traits and Ties package: join the rules with the server and client sources, stamp the manifest, agent stub
// and locale, write a reproducible artifact and update the catalog family.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { catalogArtworkUrl } from "./catalog-artwork.mjs";
import { readCatalogFamily, writeCatalogFamily } from "./catalog-lanes.mjs";
import { withPackageActivationGuidance } from "./catalog-package-guidance.mjs";
import { createDeterministicZip } from "./deterministic-zip.mjs";
import { readPackageEngineBoundary } from "./package-engine-boundary.mjs";
import { writeEnglishPackageLocale } from "./package-locales.mjs";

const ID = "traits-and-ties";
const NAME = "Traits and Ties";
const VERSION = "0.1.0";
const BASE_DESCRIPTION =
  "Game Mode with numbers for what people are good at and how they feel about each other, all invented for your world. Skill checks are worked out from them, and you can see the maths.";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageRoot = join(repoRoot, "packages", ID);
const source = (path) => readFile(join(packageRoot, "src", path), "utf8");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const boundary = await readPackageEngineBoundary({
  boundaryPath: join(packageRoot, "engine-boundary.json"),
  displayName: NAME,
  capabilityApi: { major: 1, minor: 838 },
});

// The server and the browser work the values out with the same rules, so both files start with them.
const banner = `// ${NAME} ${VERSION}. Built from packages/${ID}/src by scripts/build-${ID}-package.mjs; edit src/ and rebuild.\n`;
const rules = (await source("rules.mjs")).replaceAll(/^export (?=const|function|async function)/gmu, "");
const serverSource = await source("server.mjs");
const server = serverSource.replace(/^import \{[^}]*\} from "\.\/rules\.mjs";\r?\n/mu, "");
if (server === serverSource || /from "\./u.test(server) || /^export /mu.test(rules)) {
  throw new Error(
    `${NAME}: server.mjs must import only ./rules.mjs and Node modules, and rules.mjs must export only declarations`,
  );
}
const clientParts = (await readdir(join(packageRoot, "src/client"))).filter((name) => name.endsWith(".js")).sort();
const client = (await Promise.all(clientParts.map((name) => source(`client/${name}`)))).join("\n");
const serverBuffer = Buffer.from(`${banner}${rules}\n${server}`);
const clientBuffer = Buffer.from(`${banner}(() => {\n"use strict";\n${rules}\n${client}\n})();\n`);
// A syntax error stops the build here, before anything is written.
for (const buffer of [serverBuffer, clientBuffer]) await transform(buffer.toString("utf8"), { loader: "js" });

const description = withPackageActivationGuidance(ID, BASE_DESCRIPTION);
// The catalogue needs an agent definition; the add-on runs no agent.
const agent = {
  id: ID,
  name: NAME,
  description,
  author: "adunato",
  phase: "pre_generation",
  enabledByDefault: false,
  category: "misc",
  runtimeDisabled: true,
  libraryHidden: true,
  modeAllowlist: ["game"],
  defaultTools: [],
  defaultSettings: {},
  defaultPromptTemplate: "",
  execution: "feature",
};
const payloads = [
  ["agents.json", Buffer.from(`${JSON.stringify([agent], null, 2)}\n`)],
  ["server.mjs", serverBuffer],
  ["client.js", clientBuffer],
  // The Engine reads the event tag from this exact name.
  [
    "gm-verbs.json",
    Buffer.from(`${JSON.stringify(JSON.parse(await readFile(join(packageRoot, "gm-verbs.json"), "utf8")), null, 2)}\n`),
  ],
];

const manifest = {
  schemaVersion: 2,
  capabilityApi: boundary.capabilityApi,
  builtAgainst: boundary.builtAgainst,
  id: ID,
  name: NAME,
  version: VERSION,
  description,
  engine: { min: "2.5.3", maxExclusive: "4.0.0" },
  kind: ["agent"],
  entrypoints: { agents: "agents.json", server: "server.mjs", client: "client.js" },
  contributions: {
    slots: ["game-surface"],
    gameSurface: {
      surfaceClass: "traits-and-ties-surface",
      prepareBeforeStart: true,
      setup: {},
      provides: { checks: { tool: "check" }, reputation: true },
      keepOnScreen: ["map", "party", "widgets", "clocks"],
    },
    assets: { paths: ["gm-verbs.json"] },
  },
  files: payloads.map(([path, buffer]) => ({ path, sha256: sha256(buffer), bytes: buffer.byteLength })),
  permissions: ["chat-read", "chat-write", "prompt-context", "tools", "ui"],
  restartRequired: true,
};
const manifestBuffer = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);

for (const [path, buffer] of [["manifest.json", manifestBuffer], ...payloads])
  await writeFile(join(packageRoot, path), buffer);
await writeEnglishPackageLocale(packageRoot, manifest, [agent]);

const archive = createDeterministicZip(
  [["manifest.json", manifestBuffer], ...payloads].map(([name, data]) => ({ name, data })),
);
await mkdir(join(repoRoot, "artifacts"), { recursive: true });
await writeFile(join(repoRoot, `artifacts/${ID}-${VERSION}.zip`), archive);

const { catalog } = await readCatalogFamily(repoRoot);
catalog.packages = catalog.packages.filter((entry) => entry.manifest.id !== ID);
catalog.packages.push({
  manifest,
  category: "misc",
  iconUrl: catalogArtworkUrl(ID),
  artifact: {
    url: `https://raw.githubusercontent.com/Pasta-Devs/Marinara-Agents/main/artifacts/${ID}-${VERSION}.zip`,
    sha256: sha256(archive),
    bytes: archive.byteLength,
  },
  documentationUrl: `https://github.com/Pasta-Devs/Marinara-Agents/blob/main/packages/${ID}/README.md`,
});
catalog.packages.sort((left, right) => left.manifest.name.localeCompare(right.manifest.name));
await writeCatalogFamily(repoRoot, catalog);
console.log(
  `built ${ID} ${VERSION}: client ${clientBuffer.byteLength}, server ${serverBuffer.byteLength}, artifact ${archive.byteLength} bytes`,
);

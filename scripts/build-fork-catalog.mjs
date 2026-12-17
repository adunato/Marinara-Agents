// Fork-only (adunato/Marinara-Agents, CR077). Copies the generated catalog family into fork-catalog/ with every
// Marinara-Agents URL pointed at this fork, so an Engine whose MARINARA_AGENT_CATALOG_URL names
// fork-catalog/v<N>/catalog.json downloads the fork's artifacts. catalog/ itself stays exactly as the upstream builders
// write it, so upstream validation passes and syncs never conflict there. Rerun after every package build or sync.
// The sidecars' relative store paths (../../store/...) resolve the same from fork-catalog/ as from catalog/.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const forkRepo = process.env.MARINARA_FORK_REPO || "adunato/Marinara-Agents";
const sourceDir = join(repoRoot, "catalog");
const targetDir = join(repoRoot, "fork-catalog");
const prefixes = [
  ["https://raw.githubusercontent.com/Pasta-Devs/Marinara-Agents/", `https://raw.githubusercontent.com/${forkRepo}/`],
  ["https://github.com/Pasta-Devs/Marinara-Agents/", `https://github.com/${forkRepo}/`],
  ["https://github.com/Pasta-Devs/Marinara-Agents#", `https://github.com/${forkRepo}#`],
];

const rewrite = (value) => {
  if (typeof value === "string") {
    const match = prefixes.find(([from]) => value.startsWith(from));
    return match ? match[1] + value.slice(match[0].length) : value;
  }
  if (Array.isArray(value)) return value.map(rewrite);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewrite(item)]));
  return value;
};

// The published lanes and the legacy alias; the staging preview overlay is never read through a custom catalog.
async function jsonFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && /^v\d+$/u.test(entry.name)) files.push(...(await jsonFiles(path)));
    else if (entry.isFile() && entry.name.endsWith(".json")) files.push(path);
  }
  return files;
}

await rm(targetDir, { recursive: true, force: true });
const written = [];
for (const file of await jsonFiles(sourceDir)) {
  const target = join(targetDir, relative(sourceDir, file));
  await mkdir(dirname(target), { recursive: true });
  const data = rewrite(JSON.parse(await readFile(file, "utf8")));
  await writeFile(target, `${JSON.stringify(data, null, 2)}\n`);
  written.push(relative(repoRoot, target).replaceAll("\\", "/"));
}
console.log(`fork catalog for ${forkRepo}: ${written.length} files in fork-catalog/`);

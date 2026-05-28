#!/usr/bin/env node
/**
 * Build a self-contained .mcpb bundle for the Writing Lens stdio MCP server.
 *
 * Stages the built dist/mcp/ (server bundle + viewer.html) + manifest + docs
 * into a clean temp dir, runs a fresh non-workspace `npm install --omit=dev`
 * so the runtime deps (@modelcontextprotocol/*, zod) are present, syncs the
 * manifest version to package.json, then runs `mcpb pack`.
 *
 * Requires the `mcpb` CLI (`npm i -g @anthropic-ai/mcpb`). Run `npm run build` first.
 */
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const stage = path.join(here, ".mcpb-stage");
const out = path.join(here, "writing-lens-mcp.mcpb");

for (const required of ["index.js", "viewer.html"]) {
  if (!existsSync(path.join(here, "dist", "mcp", required))) {
    console.error(`dist/mcp/${required} missing — run \`npm run build:mcp\` first.`);
    process.exit(1);
  }
}

const pkg = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(here, "manifest.json"), "utf8"));
manifest.version = pkg.version;

// Minimal package.json for the bundle: only what the stdio server needs at runtime.
const stagePkg = {
  name: pkg.name,
  version: pkg.version,
  type: "module",
  dependencies: pkg.dependencies,
};

rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, "dist"), { recursive: true });
cpSync(path.join(here, "dist", "mcp"), path.join(stage, "dist", "mcp"), { recursive: true });
for (const f of ["README.md", "LICENSE"]) {
  if (existsSync(path.join(here, f))) cpSync(path.join(here, f), path.join(stage, f));
}
writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
writeFileSync(path.join(stage, "package.json"), JSON.stringify(stagePkg, null, 2));

const run = (cmd) => execSync(cmd, { cwd: stage, stdio: "inherit" });
run("npm install --omit=dev --omit=optional --no-audit --no-fund --no-package-lock");
run(`npx --yes @anthropic-ai/mcpb pack . "${out}"`);

rmSync(stage, { recursive: true, force: true });
console.log(`\nBundled: ${out}`);

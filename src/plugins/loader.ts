/**
 * Dynamic artifact-type plugin loader (v0.2 completion of the plugin architecture —
 * the moat: coding scenarios are openapi today, anything else is a new plugin tomorrow).
 *
 * Convention: drop a self-contained .mjs file into the plugin dir. It must
 * `export default` an object conforming to ArtifactTypePlugin:
 *   { type: string, validate(content) -> {ok, errors?},
 *     summarize(content, tokenBudget) -> string,
 *     diff?(v1, v2) -> {breaking[], compatible[], summary} | Promise,
 *     resolveAnchor?(content, path) -> string | null }
 *
 * Trust model: plugins run in the hub process — same trust domain as the hub
 * owner (it's their hub, their machine). Fault isolation: a plugin that throws
 * at load time is skipped with a warning and never crashes the hub.
 */
import { readdirSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import type { ArtifactTypePlugin } from "../domain/types.js";
import { registerArtifactType } from "./artifacts/registry.js";

export function defaultPluginDir(): string {
  return join(homedir(), ".parley", "plugins");
}

function conforms(p: any): p is ArtifactTypePlugin {
  return p && typeof p.type === "string" && p.type.length > 0
    && typeof p.validate === "function" && typeof p.summarize === "function";
}

export async function loadExternalPlugins(dir?: string): Promise<{ loaded: string[]; failed: { file: string; error: string }[] }> {
  const pluginDir = dir ?? process.env.PARLEY_PLUGIN_DIR ?? defaultPluginDir();
  const result = { loaded: [] as string[], failed: [] as { file: string; error: string }[] };
  if (!existsSync(pluginDir)) return result;
  for (const file of readdirSync(pluginDir)) {
    if (!/\.(mjs|js)$/.test(file) || file.startsWith(".")) continue;
    const full = resolve(pluginDir, file);
    try {
      const mod = await import(pathToFileURL(full).href);
      const plugin = mod.default ?? mod.plugin ?? mod;
      if (!conforms(plugin)) {
        result.failed.push({ file, error: "does not conform to ArtifactTypePlugin (need default export with type/validate/summarize)" });
        continue;
      }
      registerArtifactType(plugin);
      result.loaded.push(`${plugin.type} (${file})`);
    } catch (e) {
      result.failed.push({ file, error: (e as Error).message });
    }
  }
  return result;
}

export function ensurePluginDir(dir?: string): string {
  const pluginDir = dir ?? defaultPluginDir();
  mkdirSync(pluginDir, { recursive: true });
  return pluginDir;
}

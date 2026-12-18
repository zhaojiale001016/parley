/**
 * Artifact type plugin registry. MVP: compile-time registry (npm dynamic loading in v0.2).
 * Kernel invariant: no coding-scenario assumptions — plugins carry all domain semantics.
 */
import type { ArtifactTypePlugin } from "../../domain/types.js";
import { ParleyError } from "../../domain/types.js";

const registry = new Map<string, ArtifactTypePlugin>();

export function registerArtifactType(plugin: ArtifactTypePlugin): void {
  registry.set(plugin.type, plugin);
}

export function getArtifactType(type: string): ArtifactTypePlugin {
  const p = registry.get(type);
  if (!p) throw new ParleyError("unknown_artifact_type", `no plugin registered for type "${type}"`, 400);
  return p;
}

export function listArtifactTypes(): string[] {
  return [...registry.keys()];
}

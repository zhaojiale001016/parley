/**
 * json-schema artifact type — generic structured contracts.
 * MVP: JSON parse validation + schema meta-validation-lite; diff via structural comparison later.
 */
import type { ArtifactTypePlugin } from "../../domain/types.js";

export const jsonSchemaPlugin: ArtifactTypePlugin = {
  type: "json-schema",

  validate(content) {
    try {
      const doc = JSON.parse(content);
      if (typeof doc !== "object" || doc === null) return { ok: false, errors: ["document is not a JSON object"] };
      if (!doc.type && !doc.properties && !doc.$ref && !doc.anyOf && !doc.oneOf && !doc.allOf)
        return { ok: false, errors: ["not recognizable as a JSON Schema (no type/properties/$ref/combinators at root)"] };
      return { ok: true };
    } catch (e) {
      return { ok: false, errors: [`invalid JSON: ${(e as Error).message}`] };
    }
  },

  summarize(content, tokenBudget) {
    try {
      const doc = JSON.parse(content);
      const props = doc.properties ? Object.keys(doc.properties) : [];
      const required = Array.isArray(doc.required) ? doc.required : [];
      const out = `[json-schema] root type: ${doc.type ?? "composite"}; properties: ${props.length} (required: ${required.length})\n` +
        props.slice(0, 30).map((p) => `- ${p}${required.includes(p) ? " (required)" : ""}: ${doc.properties[p]?.type ?? "?"}`).join("\n");
      return out.slice(0, Math.floor(tokenBudget * 3.5));
    } catch {
      return "[json-schema] (unparseable)";
    }
  },
};

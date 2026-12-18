/**
 * Example external artifact-type plugin: GraphQL schema contracts.
 * Install: parley plugin install examples/plugins/graphql-schema.mjs
 * Zero dependencies — validates structural shape, summarizes type inventory.
 */
export default {
  type: "graphql-schema",

  validate(content) {
    const errors = [];
    if (!content.trim()) return { ok: false, errors: ["empty schema"] };
    if (!/\btype\s+Query\b/.test(content)) errors.push("no Query root type found");
    if (/^\s*type\s+\w+\s*{\s*}\s*$/m.test(content)) errors.push("empty type body found");
    const braces = (content.match(/{/g) ?? []).length - (content.match(/}/g) ?? []).length;
    if (braces !== 0) errors.push(`unbalanced braces (${braces > 0 ? "+" : ""}${braces})`);
    return errors.length ? { ok: false, errors } : { ok: true };
  },

  summarize(content, tokenBudget) {
    const types = [...content.matchAll(/^\s*type\s+(\w+)/gm)].map((m) => m[1]);
    const queries = [...(content.match(/type\s+Query\s*{([^}]*)}/s)?.[1]?.matchAll(/^\s*(\w+)\s*[(:]/gm) ?? [])].map((m) => m[1]);
    const mutations = [...(content.match(/type\s+Mutation\s*{([^}]*)}/s)?.[1]?.matchAll(/^\s*(\w+)\s*[(:]/gm) ?? [])].map((m) => m[1]);
    const out = `[graphql-schema] ${types.length} types, ${queries.length} queries, ${mutations.length} mutations\n` +
      `types: ${types.join(", ")}\nqueries: ${queries.join(", ") || "-"}\nmutations: ${mutations.join(", ") || "-"}`;
    return out.slice(0, Math.floor(tokenBudget * 3.5));
  },

  resolveAnchor(content, path) {
    // path convention: type name, e.g. "Refund"
    const m = content.match(new RegExp(`^\\s*type\\s+${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*{[^}]*}`, "m"));
    return m ? m[0] : null;
  },
};

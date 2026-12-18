/**
 * markdown artifact type — generic structured documents (non-coding scenarios included).
 * MVP summarize = heading outline extraction; block-level semantic diff later via prose-diff.
 */
import type { ArtifactTypePlugin, SemanticDiff } from "../../domain/types.js";

export const markdownPlugin: ArtifactTypePlugin = {
  type: "markdown",

  validate(content) {
    if (!content.trim()) return { ok: false, errors: ["empty document"] };
    if (!/^#{1,6}\s/m.test(content)) return { ok: false, errors: ["no markdown heading found — structured documents must have at least one heading"] };
    return { ok: true };
  },

  summarize(content, tokenBudget) {
    const lines = content.split("\n");
    const outline: string[] = [];
    for (const line of lines) {
      const m = line.match(/^(#{1,6})\s+(.*)/);
      if (m) outline.push(`${m[1]} ${m[2].trim()}`);
      if (outline.join("\n").length > tokenBudget * 3.5) break; // rough char-per-token budget
    }
    const headings = outline.length;
    const words = content.length;
    return `[markdown: ${headings} headings, ${words} chars]\n${outline.slice(0, 40).join("\n")}`;
  },

  resolveAnchor(content, path) {
    // path convention: section heading text, e.g. "缓存一致性方案"
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/^#{1,6}\s/.test(lines[i]) && lines[i].includes(path)) {
        const section = [lines[i]];
        for (let j = i + 1; j < lines.length && !/^#{1,6}\s/.test(lines[j]); j++) section.push(lines[j]);
        return section.join("\n");
      }
    }
    return null;
  },
};

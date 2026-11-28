import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { defineRule } from "@oxlint/plugins";
import type { Context, ESTree } from "@oxlint/plugins";
import { createCandidateCollector, duplicateOptions } from "./rules/no-duplicate-logic.ts";

const extensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);

function isDirectorySetting(value: Context["settings"][string] | undefined): value is string {
  return Object.prototype.toString.call(value) === "[object String]";
}

const collectFunctions = defineRule({
  meta: {
    type: "suggestion",
    schema: [{
      type: "object",
      additionalProperties: false,
      properties: {
        minLines: { type: "integer", minimum: 1 },
        minTokens: { type: "integer", minimum: 1 },
      },
    }],
  },
  create(context) {
    if (!extensions.has(extname(context.filename).toLowerCase())) return {};
    const directory = context.settings.duplicateLogicCandidateDirectory;

    if (!isDirectorySetting(directory)) {
      throw new Error("Run the duplicate-logic collector through lint-duplicates.mjs.");
    }

    const source = context.sourceCode;
    const collector = createCandidateCollector(source, duplicateOptions(context.options[0]));

    const candidates: Array<{
      fingerprint: string;
      name?: string;
      start: number;
      end: number;
      line: number;
      column: number;
    }> = [];

    function collect(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
      const candidate = collector.functionCandidate(node);

      if (candidate === undefined) return;
      const { line, column } = source.getLocFromIndex(candidate.start);
      candidates.push({ ...candidate, line, column: column + 1 });
    }

    return {
      FunctionDeclaration: collect,
      FunctionExpression: collect,
      ArrowFunctionExpression: collect,
      "Program:exit"() {
        if (candidates.length === 0) return;
        writeFileSync(join(directory, randomUUID() + ".json"), JSON.stringify({
          filename: context.filename,
          candidates,
        }), { flag: "wx" });
      },
    };
  },
});

export default {
  meta: { name: "duplicate-logic-collector" },
  rules: { "collect-functions": collectFunctions },
};

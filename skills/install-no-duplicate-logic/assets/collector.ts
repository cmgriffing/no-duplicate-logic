import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { defineRule } from "@oxlint/plugins";
import type { Context, ESTree, Visitor } from "@oxlint/plugins";
import type { CandidateFile } from "./matching.ts";
import { createCandidateCollector, duplicateOptions } from "./rules/no-duplicate-logic.ts";

const extensions = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]);

function isDirectorySetting(value: Context["settings"][string] | undefined): value is string {
  return Object.prototype.toString.call(value) === "[object String]";
}

const collectCandidates = defineRule({
  meta: {
    type: "suggestion",
    schema: [{
      type: "object",
      additionalProperties: false,
      properties: {
        minLines: { type: "integer", minimum: 1 },
        minTokens: { type: "integer", minimum: 1 },
        includeBlocks: { type: "boolean" },
      },
    }],
  },
  create(context) {
    if (!extensions.has(extname(context.filename).toLowerCase())) return {};
    const directory = context.settings.duplicateLogicCandidateDirectory;

    if (!isDirectorySetting(directory)) {
      throw new Error("Run the duplicate-logic collector through lint-duplicates.mjs.");
    }

    const options = duplicateOptions(context.options[0]);
    const collector = createCandidateCollector(context.sourceCode, options);
    const file: CandidateFile = { filename: context.filename, functions: [], blocks: [] };

    function collectFunction(node: ESTree.Function | ESTree.ArrowFunctionExpression) {
      const candidate = collector.functionCandidate(node);

      if (candidate !== undefined) {
        file.functions.push(candidate);
      }
    }

    function collectStatements(node: Parameters<typeof collector.statementLists>[0]) {
      file.blocks.push(...collector.statementLists(node));
    }

    const visitors: Visitor = {
      FunctionDeclaration: collectFunction,
      FunctionExpression: collectFunction,
      ArrowFunctionExpression: collectFunction,
      "Program:exit"() {
        if (file.functions.length > 0 || file.blocks.length > 0) {
          writeFileSync(join(directory, randomUUID() + ".json"), JSON.stringify(file), { flag: "wx" });
        }
      },
    };

    if (options.includeBlocks) {
      visitors.Program = collectStatements;
      visitors.BlockStatement = collectStatements;
      visitors.StaticBlock = collectStatements;
      visitors.SwitchCase = collectStatements;
    }

    return visitors;
  },
});

export default {
  meta: { name: "duplicate-logic-collector" },
  rules: { "collect-candidates": collectCandidates },
};

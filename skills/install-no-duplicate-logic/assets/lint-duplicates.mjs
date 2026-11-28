#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findDuplicateGroups, sourceOrder } from "./matching.ts";
import { duplicateOptions } from "./rules/no-duplicate-logic.ts";

const require = createRequire(import.meta.url);

const help = [
  "Usage: node lint-duplicates.mjs [options] <path> [<path> ...]",
  "",
  "  -c, --config FILE     Read shared rule options from this Oxlint config (Oxlint 1.94+)",
  "  --min-lines N         Override minimum token-bearing lines per match (fallback 5)",
  "  --min-tokens N        Override minimum tokens per match (fallback 20)",
  "  --min-occurrences N   Override minimum occurrences across at least two files (fallback 2)",
  "  --include-blocks      Also match consecutive statements across files.",
  "  --no-include-blocks   Compare whole functions only.",
  "  --ignore-pattern GLOB   Exclude files. May be specified more than once.",
  "  --deny-warnings       Return 1 when duplicates are found.",
  "  -h, --help            Show this help.",
  "",
  "Matching options use CLI flags, then the project's no-duplicate-logic rule options, then defaults.",
].join("\n");

function minimum(value, option, lower) {
  if (value === undefined) return undefined;
  const number = Number(value);

  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < lower) {
    throw new Error("--" + option + " must be an integer of at least " + lower + ".");
  }

  return number;
}

function runOxlint(binary, args) {
  const result = spawnSync(process.execPath, [binary, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  if (result.error) {
    throw result.error;
  }
  if (result.signal) {
    throw new Error("Oxlint terminated with signal " + result.signal + ".");
  }

  return result;
}

function projectRuleOptions(binary, configFile) {
  const args = ["--print-config"];
  if (configFile !== undefined) {
    args.push("--config=" + configFile);
  }

  const result = runOxlint(binary, args);
  if (result.status !== 0) {
    throw new Error("Could not resolve the Oxlint config.\n" + result.stdout.trim());
  }

  const { rules = {} } = JSON.parse(result.stdout);
  const defaultRule = "duplicate-logic/no-duplicate-logic";
  const aliases = Object.keys(rules).filter(name => name.endsWith("/no-duplicate-logic"));
  if (!Object.hasOwn(rules, defaultRule) && aliases.length > 1) {
    throw new Error("Multiple no-duplicate-logic rules are configured. Use the duplicate-logic alias to select the scanner's thresholds.");
  }

  const entry = rules[defaultRule] ?? rules[aliases[0]];
  return Array.isArray(entry) ? entry[1] : undefined;
}

function readCandidates(directory) {
  const files = readdirSync(directory).map(filename => JSON.parse(readFileSync(join(directory, filename), "utf8")));
  return files.sort((left, right) => left.filename.localeCompare(right.filename));
}

function printGroup(group) {
  console.log("Duplicate " + group[0].kind + " logic (" + group.length + " occurrences)");

  for (const { filename, line, column, name } of group) {
    const path = relative(process.cwd(), filename).split(sep).join("/");
    console.log("  " + path + ":" + line + ":" + (column + 1) + (name === undefined ? "" : "  " + name));
  }
}

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      config: { type: "string", short: "c" },
      "min-lines": { type: "string" },
      "min-tokens": { type: "string" },
      "min-occurrences": { type: "string" },
      "include-blocks": { type: "boolean" },
      "ignore-pattern": { type: "string", multiple: true },
      "deny-warnings": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    console.log(help);

    return 0;
  }

  if (positionals.length === 0) throw new Error("Pass at least one file or directory. See --help.");

  const cliMinLines = minimum(values["min-lines"], "min-lines", 1);
  const cliMinTokens = minimum(values["min-tokens"], "min-tokens", 1);
  const cliMinOccurrences = minimum(values["min-occurrences"], "min-occurrences", 2);
  const binary = join(dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
  const [major, minor] = require("oxlint/package.json").version.split(".").map(Number);
  // Oxlint 1.94 first included JavaScript plugin rules in --print-config output.
  const canReadRules = major > 1 || (major === 1 && minor >= 94);
  if (values.config !== undefined && !canReadRules) {
    throw new Error("--config requires Oxlint 1.94 or newer. Set matching options with CLI flags on earlier versions.");
  }

  const configured = duplicateOptions(canReadRules ? projectRuleOptions(binary, values.config) : undefined);
  const options = {
    minLines: cliMinLines ?? configured.minLines,
    minTokens: cliMinTokens ?? configured.minTokens,
    minOccurrences: cliMinOccurrences ?? configured.minOccurrences,
    includeBlocks: values["include-blocks"] ?? configured.includeBlocks,
  };
  const { minLines, minTokens, includeBlocks } = options;
  const plugin = fileURLToPath(new URL("./collector.ts", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-"));

  try {
    const directory = join(scratch, "candidates");
    const config = join(scratch, "oxlint.json");
    mkdirSync(directory);
    writeFileSync(config, JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [{ name: "duplicate-logic-collector", specifier: plugin }],
      settings: { duplicateLogicCandidateDirectory: directory },
      rules: { "duplicate-logic-collector/collect-candidates": ["warn", { minLines, minTokens, includeBlocks }] },
    }));

    const ignore = (values["ignore-pattern"] ?? []).map(pattern => "--ignore-pattern=" + pattern);

    const result = runOxlint(binary, ["--config", config, "--disable-nested-config", ...ignore, "--", ...positionals]);

    if (result.status !== 0) {
      if (result.stdout) {
        process.stderr.write(result.stdout);
      }

      return result.status ?? 2;
    }

    const groups = findDuplicateGroups(readCandidates(directory), options, true);
    groups.sort((left, right) => sourceOrder(left[0], right[0]));

    for (const group of groups) printGroup(group);

    return values["deny-warnings"] && groups.length > 0 ? 1 : 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  process.exitCode = run();
} catch (error) {
  console.error("Duplicate logic scan failed. " + error.message);
  process.exitCode = 2;
}

#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const require = createRequire(import.meta.url);

const help = [
  "Usage: node lint-duplicates.mjs [options] <path> [<path> ...]",
  "",
  "  --min-lines N         Minimum token-bearing body lines (default 5)",
  "  --min-tokens N        Minimum body tokens (default 20)",
  "  --min-occurrences N   Minimum occurrences across at least two files (default 2)",
  "  --ignore-pattern GLOB   Exclude files. May be specified more than once.",
  "  --deny-warnings       Return 1 when duplicates are found.",
  "  -h, --help            Show this help.",
].join("\n");

function minimum(value, option, lower) {
  if (value === undefined) return undefined;
  const number = Number(value);

  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < lower) {
    throw new Error("--" + option + " must be an integer of at least " + lower + ".");
  }

  return number;
}

function sourceOrder(left, right) {
  if (left.filename !== right.filename) return left.filename < right.filename ? -1 : 1;

  return left.start - right.start || right.end - left.end;
}

function findGroups(directory, minOccurrences) {
  const byFingerprint = new Map();

  for (const filename of readdirSync(directory)) {
    const batch = JSON.parse(readFileSync(join(directory, filename), "utf8"));

    for (const { fingerprint, ...candidate } of batch.candidates) {
      let candidatesByFile = byFingerprint.get(fingerprint);

      if (candidatesByFile === undefined) {
        candidatesByFile = new Map();
        byFingerprint.set(fingerprint, candidatesByFile);
      }

      let candidates = candidatesByFile.get(batch.filename);

      if (candidates === undefined) {
        candidates = [];
        candidatesByFile.set(batch.filename, candidates);
      }

      candidates.push({ ...candidate, filename: batch.filename });
    }
  }

  const groups = [];

  for (const candidatesByFile of byFingerprint.values()) {
    if (candidatesByFile.size < 2) continue;
    const group = [];

    for (const candidates of candidatesByFile.values()) {
      let end = 0;
      // Earliest finish leaves room for the largest set of distinct spans.
      candidates.sort((left, right) => left.end - right.end || left.start - right.start);

      for (const candidate of candidates) {
        if (candidate.start < end) continue;
        group.push(candidate);
        end = candidate.end;
      }
    }

    if (group.length >= minOccurrences) groups.push(group.sort(sourceOrder));
  }

  return groups.sort((left, right) => sourceOrder(left[0], right[0]));
}

function printGroup(group) {
  console.log("Duplicate function logic (" + group.length + " occurrences)");

  for (const { filename, line, column, name } of group) {
    const path = relative(process.cwd(), filename).split(sep).join("/");
    console.log("  " + path + ":" + line + ":" + column + (name === undefined ? "" : "  " + name));
  }
}

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "min-lines": { type: "string" },
      "min-tokens": { type: "string" },
      "min-occurrences": { type: "string" },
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

  const minLines = minimum(values["min-lines"], "min-lines", 1);
  const minTokens = minimum(values["min-tokens"], "min-tokens", 1);
  const minOccurrences = minimum(values["min-occurrences"], "min-occurrences", 2) ?? 2;
  const binary = join(dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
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
      rules: { "duplicate-logic-collector/collect-functions": ["warn", { minLines, minTokens }] },
    }));

    const ignore = (values["ignore-pattern"] ?? []).map(pattern => "--ignore-pattern=" + pattern);

    const result = spawnSync(process.execPath, [
      binary, "--config", config, "--disable-nested-config", ...ignore, "--", ...positionals,
    ], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

    if (result.stderr) process.stderr.write(result.stderr);

    if (result.status !== 0) {
      if (result.stdout) process.stderr.write(result.stdout);

      if (result.error) throw result.error;

      if (result.signal) throw new Error("Oxlint terminated with signal " + result.signal + ".");

      return result.status ?? 2;
    }

    const groups = findGroups(directory, minOccurrences);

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

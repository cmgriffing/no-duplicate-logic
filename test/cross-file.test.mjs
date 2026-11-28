import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const runner = fileURLToPath(new URL("../skills/install-no-duplicate-logic/assets/lint-duplicates.mjs", import.meta.url));
const installer = fileURLToPath(new URL("../skills/install-no-duplicate-logic/scripts/install.mjs", import.meta.url));
const first = "test/fixtures/first.ts";
const second = "test/fixtures/second.ts";

function scan(...args) {
  return spawnSync(process.execPath, [runner, ...args], { cwd: root, encoding: "utf8" });
}

function blockImplementation(name, parameter, local, result, finishArgument = local) {
  return `function ${name}(${parameter}, spare) {
  const ${local} = ${parameter}.value;
  prepare(${local});
  finish(${finishArgument});
  return ${result};
}\n`;
}

test("groups both renamed unwrap helpers at default thresholds in stable order", () => {
  const result = scan(first, second);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, [
    "Duplicate function logic (2 occurrences)",
    "  test/fixtures/first.ts:3:1  unwrapParenthesizedExpression",
    "  test/fixtures/second.ts:3:1  unwrapParentheses",
    "",
  ].join("\n"));
  const reversed = scan(second, first);
  assert.equal(reversed.status, 0, reversed.stderr);
  assert.equal(reversed.stdout, result.stdout);
  const denied = scan("--deny-warnings", first, second);
  assert.equal(denied.status, 1, denied.stderr);
  assert.equal(denied.stdout, result.stdout);
  const blocksEnabled = scan("--include-blocks", first, second);
  assert.equal(blocksEnabled.status, 0, blocksEnabled.stderr);
  assert.equal(blocksEnabled.stdout, result.stdout);
});

test("applies the size, occurrence, path and ignore filters", () => {
  for (const args of [
    [first],
    ["--min-occurrences", "3", first, second],
    ["--min-lines", "6", first, second],
    ["--min-tokens", "25", first, second],
    ["--ignore-pattern", "**/second.ts", "test/fixtures"],
  ]) {
    const result = scan(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("runs the vendored scanner in a CommonJS consumer", () => {
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-consumer-"));

  try {
    writeFileSync(join(scratch, "package.json"), JSON.stringify({ type: "commonjs" }));
    symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"), "junction");
    cpSync(join(root, "test/fixtures"), join(scratch, "src"), { recursive: true });

    const install = spawnSync(process.execPath, [installer], { cwd: scratch, encoding: "utf8" });
    assert.equal(install.status, 0, install.stderr);

    const result = spawnSync(process.execPath, ["tools/duplicate-logic/lint-duplicates.mjs", "src"], {
      cwd: scratch, encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /src\/first\.ts:3:1  unwrapParenthesizedExpression/);
    assert.match(result.stdout, /src\/second\.ts:3:1  unwrapParentheses/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("inherits shared Oxlint thresholds and lets CLI flags override each one", () => {
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-config-"));

  try {
    cpSync(join(root, "test/fixtures"), join(scratch, "src"), { recursive: true });
    const rule = "clones/no-duplicate-logic";
    const jsPlugins = [{ name: "clones", specifier: new URL("../skills/install-no-duplicate-logic/assets/index.ts", import.meta.url).href }];
    const shared = {
      jsPlugins,
      rules: { [rule]: ["warn", { minLines: 6, minTokens: 25, minOccurrences: 3, includeBlocks: true }] },
    };
    writeFileSync(join(scratch, "shared.json"), JSON.stringify(shared));
    writeFileSync(join(scratch, ".oxlintrc.jsonc"), '// Project config\n{"extends":["./shared.json"],"ignorePatterns":["src/**"]}');
    writeFileSync(join(scratch, "alternate.ts"), "export default " + JSON.stringify({ jsPlugins, rules: { [rule]: "warn" } }));

    function scanConfig(...args) {
      const result = spawnSync(process.execPath, [runner, ...args, "src"], { cwd: scratch, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    }

    const overrides = [["--min-lines", "5"], ["--min-tokens", "20"], ["--min-occurrences", "2"]];
    assert.equal(scanConfig(), "");
    for (const omitted of overrides) {
      assert.equal(scanConfig(...overrides.filter(flag => flag !== omitted).flat()), "", omitted[0]);
    }
    const overridden = scanConfig(...overrides.flat());
    assert.match(overridden, /Duplicate function logic \(2 occurrences\)/);
    assert.equal(scanConfig("--config", "alternate.ts"), overridden);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("matches statement sequences across files while preserving binding relationships", () => {
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-blocks-"));

  try {
    const rule = "duplicate-logic/no-duplicate-logic";
    const specifier = new URL("../skills/install-no-duplicate-logic/assets/index.ts", import.meta.url).href;
    function configure(includeBlocks) {
      writeFileSync(join(scratch, ".oxlintrc.json"), JSON.stringify({
        jsPlugins: [{ name: "duplicate-logic", specifier }],
        rules: { [rule]: ["warn", { minLines: 3, minTokens: 12, minOccurrences: 3, includeBlocks }] },
      }));
    }

    const firstFile = blockImplementation("first", "input", "value", 1) + blockImplementation("again", "input", "value", 2);
    writeFileSync(join(scratch, "a.ts"), firstFile);
    writeFileSync(join(scratch, "b.ts"), blockImplementation("third", "other", "entry", 3));
    writeFileSync(join(scratch, "c.ts"), blockImplementation("wrong", "other", "entry", 4, "spare"));

    function scanBlocks(args, status = 0) {
      const result = spawnSync(process.execPath, [runner, ...args], { cwd: scratch, encoding: "utf8" });
      assert.equal(result.status, status, result.stderr);
      return result.stdout;
    }

    const expected = "Duplicate block logic (3 occurrences)\n  a.ts:2:3\n  a.ts:8:3\n  b.ts:2:3\n";
    configure(false);
    assert.equal(scanBlocks(["."]), "");
    assert.equal(scanBlocks(["--include-blocks", "."]), expected);
    configure(true);
    assert.equal(scanBlocks(["--deny-warnings", "c.ts", "b.ts", "a.ts"], 1), expected);
    assert.equal(scanBlocks(["--no-include-blocks", "."]), "");
    assert.equal(scanBlocks(["--min-occurrences", "2", "a.ts"]), "");
    assert.equal(scanBlocks(["--min-lines", "4", "."]), "");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("propagates parse errors and discards partial findings", () => {
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-test-"));

  try {
    const invalid = join(scratch, "invalid.ts");
    writeFileSync(invalid, "function {");
    const result = scan(first, second, invalid);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /invalid\.ts/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

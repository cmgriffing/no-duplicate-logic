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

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
  return scanFrom(root, args);
}

function scanFrom(cwd, args) {
  return spawnSync(process.execPath, [runner, ...args], { cwd, encoding: "utf8" });
}

function createScanFixture(t, files, config = {}) {
  const scratch = mkdtempSync(join(tmpdir(), "duplicate-logic-fixture-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));

  function write(name, source) {
    writeFileSync(join(scratch, name), source);
  }

  write(".oxlintrc.json", JSON.stringify(config));
  for (const [name, source] of Object.entries(files)) {
    write(name, source);
  }

  function scan(args, status = 0) {
    const result = scanFrom(scratch, args);
    assert.equal(result.status, status, `${args.join(" ")}\n${result.stderr}`);
    return result.stdout;
  }

  return { write, scan };
}

function twoCallFunction(name, parameter) {
  return `function ${name}(${parameter}) {
  prepare(${parameter});
  save(${parameter});
}\n`;
}

function twoCallFunctionWithProperties(name, firstCall = "prepare") {
  return `function ${name}(job) {
  ${firstCall}(job.id, job.owner);
  save(job, job.owner);
}\n`;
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

test("applies inclusive size thresholds to each whole function and block", t => {
  // The assertion adds two tokens to the first copy but preserves its runtime fingerprint.
  const firstBody = twoCallFunction("first", "job").replace("prepare(job);", "prepare(job as Job);");
  const secondBody = twoCallFunction("second", "item");
  const { scan, write } = createScanFixture(t, { "a.ts": firstBody });
  const paths = ["a.ts", "b.ts"];

  for (const { body, flags, expected } of [
    {
      body: secondBody,
      flags: [],
      expected: "Duplicate function logic (2 occurrences)\n  a.ts:1:1  first\n  b.ts:1:1  second\n",
    },
    {
      body: secondBody.replace("save(item);", "save(item);\n  return item;"),
      flags: ["--include-blocks"],
      expected: "Duplicate block logic (2 occurrences)\n  a.ts:2:3\n  b.ts:2:3\n",
    },
  ]) {
    write("b.ts", body);
    assert.equal(scan([...flags, "--min-lines", "2", "--min-tokens", "10", ...paths]), expected);
    assert.equal(scan([...flags, "--min-lines", "3", "--min-tokens", "10", ...paths]), "", expected);
    assert.equal(scan([...flags, "--min-lines", "2", "--min-tokens", "11", ...paths]), "", expected);

    write("b.ts", body.replace("prepare(item);\n  save(item);", "prepare(item); save(item);"));
    assert.equal(scan([...flags, "--min-lines", "2", "--min-tokens", "10", ...paths]), "", expected);
  }
});

test("counts three distinct function occurrences across at least two files", t => {
  const firstCopy = twoCallFunction("first", "job");
  const secondCopy = twoCallFunction("again", "item");
  const thirdCopy = twoCallFunction("third", "entry");
  const { scan, write } = createScanFixture(t, { "a.ts": firstCopy + secondCopy, "b.ts": thirdCopy });
  const flags = ["--min-lines", "2", "--min-tokens", "10", "--min-occurrences", "3"];

  assert.equal(scan([...flags, "a.ts", "b.ts"]), [
    "Duplicate function logic (3 occurrences)",
    "  a.ts:1:1  first",
    "  a.ts:5:1  again",
    "  b.ts:1:1  third",
    "",
  ].join("\n"));

  write("a.ts", firstCopy + secondCopy + thirdCopy);
  assert.equal(scan([...flags, "a.ts"]), "");

  write("a.ts", firstCopy);
  assert.equal(scan([...flags, "a.ts", "b.ts", "a.ts"]), "");
});

test("matches renamed blocks within separate switch cases and respects fallthrough boundaries", t => {
  const firstSwitch = `function first(job) {
  switch (job.kind) {
    case "ready":
      prepare(job);
      save(job.id);
      break;
  }
}\n`;
  const secondSwitch = `function second(entry) {
  switch (entry.state) {
    case "queued":
      prepare(entry);
      save(entry.id);
      return 1;
  }
}\n`;
  const { scan, write } = createScanFixture(t, { "a.ts": firstSwitch, "b.ts": secondSwitch });
  const args = ["--min-lines", "2", "--min-tokens", "12", "a.ts", "b.ts"];

  assert.equal(scan(args), "");
  assert.equal(scan(["--include-blocks", ...args]), "Duplicate block logic (2 occurrences)\n  a.ts:4:7\n  b.ts:4:7\n");

  write("b.ts", secondSwitch.replace("      save(entry.id);", '    case "persist":\n      save(entry.id);'));
  assert.equal(scan(["--include-blocks", ...args]), "");
});

test("counts only disjoint block spans and reports them in stable order", t => {
  const firstBody = `function first(job) {
  flush(job);
  flush(job);
  flush(job);
}\n`;
  const secondBody = `function second(item) {
  flush(item);
  flush(item);
}\n`;
  const { scan, write } = createScanFixture(t, { "a.ts": firstBody, "b.ts": secondBody });
  const flags = ["--include-blocks", "--min-lines", "2", "--min-tokens", "10", "--min-occurrences", "3"];

  assert.equal(scan([...flags, "a.ts", "b.ts"]), "");

  write("a.ts", firstBody.replace("\n}", "\n  flush(job);\n}"));
  const expected = "Duplicate block logic (3 occurrences)\n  a.ts:2:3\n  a.ts:4:3\n  b.ts:2:3\n";
  assert.equal(scan([...flags, "a.ts", "b.ts"]), expected);
  assert.equal(scan([...flags, "b.ts", "a.ts"]), expected);
});

test("matches top-level statements with a class static block across files", t => {
  const { scan } = createScanFixture(t, {
    "a.ts": "prepare(job);\nsave(job);",
    "b.ts": `class Worker {
  static {
    prepare(job);
    save(job);
  }
}`,
  });
  const args = ["--min-lines", "2", "--min-tokens", "10", "."];
  assert.equal(scan(args), "");
  assert.equal(scan(["--include-blocks", ...args]), "Duplicate block logic (2 occurrences)\n  a.ts:1:1\n  b.ts:3:5\n");
});

test("suppresses covered block groups and reports equally frequent disjoint groups", t => {
  const firstBody = `function first(job) {
  prepare(job);
  save(job);
  notify(job);
  audit(job);
}`;
  const secondBody = `function second(item) {
  prepare(item);
  save(item);
  archive(item);
  audit(item);
}`;
  const { scan, write } = createScanFixture(t, { "a.ts": firstBody, "b.ts": secondBody });
  const args = ["--include-blocks", "--min-lines", "1", "--min-tokens", "5", "."];
  const longer = "Duplicate block logic (2 occurrences)\n  a.ts:2:3\n  b.ts:2:3\n";
  const audit = "Duplicate block logic (2 occurrences)\n  a.ts:5:3\n  b.ts:5:3\n";

  assert.equal(scan(args), longer + audit);

  write("c.ts", "function suffix(entry) {\n  save(entry);\n}\n");
  const suffix = "Duplicate block logic (3 occurrences)\n  a.ts:3:3\n  b.ts:3:3\n  c.ts:2:3\n";
  assert.equal(scan(args), longer + suffix + audit);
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

test("combines a partial project config, one CLI override, and the default token floor", t => {
  const { scan } = createScanFixture(t, {
    "a.ts": twoCallFunctionWithProperties("first") + twoCallFunctionWithProperties("again") +
      twoCallFunction("shortFirst", "job") + twoCallFunction("shortAgain", "item") +
      twoCallFunctionWithProperties("pairA", "queue"),
    "b.ts": twoCallFunctionWithProperties("third") + twoCallFunction("shortThird", "entry") +
      twoCallFunctionWithProperties("pairB", "queue"),
  }, {
    jsPlugins: [{ name: "duplicate-logic", specifier: new URL("../skills/install-no-duplicate-logic/assets/index.ts", import.meta.url).href }],
    rules: { "duplicate-logic/no-duplicate-logic": ["warn", { minOccurrences: 3 }] },
  });
  const flags = ["--min-lines", "2"];
  const main = [
    "Duplicate function logic (3 occurrences)",
    "  a.ts:1:1  first",
    "  a.ts:5:1  again",
    "  b.ts:1:1  third",
    "",
  ].join("\n");
  const short = [
    "Duplicate function logic (3 occurrences)",
    "  a.ts:9:1  shortFirst",
    "  a.ts:13:1  shortAgain",
    "  b.ts:5:1  shortThird",
    "",
  ].join("\n");
  const pair = "Duplicate function logic (2 occurrences)\n  a.ts:17:1  pairA\n  b.ts:9:1  pairB\n";

  assert.equal(scan(["."]), "");
  assert.equal(scan([...flags, "."]), main);
  assert.equal(scan([...flags, "--min-tokens", "10", "."]), main + short);
  assert.equal(scan([...flags, "--min-occurrences", "2", "."]), main + pair);
});

test("rejects invalid size and occurrence thresholds before reporting findings", () => {
  for (const [flag, value] of [
    ["--min-occurrences", "1"],
    ["--min-lines", "2.5"],
    ["--min-tokens", "9007199254740992"],
  ]) {
    const result = scan(flag, value, first, second);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, new RegExp(`${flag}\\b`));
    assert.equal(result.stdout, "", flag);
  }
});

test("applies every ignore pattern before deciding whether to deny warnings", t => {
  const { scan } = createScanFixture(t, {
    "a.ts": twoCallFunction("first", "job"),
    "b.ts": twoCallFunction("second", "item"),
    "c.ts": twoCallFunction("third", "entry"),
  });
  const flags = ["--deny-warnings", "--min-lines", "2", "--min-tokens", "10"];
  const ignoreA = ["--ignore-pattern", "**/a.ts"];
  const ignoreB = ["--ignore-pattern", "**/b.ts"];

  assert.equal(scan([...flags, ...ignoreA, "."], 1),
    "Duplicate function logic (2 occurrences)\n  b.ts:1:1  second\n  c.ts:1:1  third\n");
  assert.equal(scan([...flags, ...ignoreB, "."], 1),
    "Duplicate function logic (2 occurrences)\n  a.ts:1:1  first\n  c.ts:1:1  third\n");
  assert.equal(scan([...flags, ...ignoreA, ...ignoreB, "."]), "");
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

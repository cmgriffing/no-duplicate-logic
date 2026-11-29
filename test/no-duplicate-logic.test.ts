import { RuleTester } from "oxlint/plugins-dev";

import { noDuplicateLogicRule } from "../skills/install-no-duplicate-logic/assets/rules/no-duplicate-logic.ts";

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const short = [{ minLines: 1, minTokens: 1 }];
const blocks = [{ minLines: 1, minTokens: 4, includeBlocks: true }];
const error = { messageId: "duplicate" };

const boundary = `function first(x) {
  let a = x;
  a++;
  a++;
  a += 2;
  return a * 2;
}
function second(y) {
  let b = y;
  b++;
  b++;
  b += 2;
  return b * 2;
}`;

const partial = `function first(input) {
  initialize();
  let result = input;
  while (result.ready) {
    result = result.next;
  }
  return result;
}
function second(value) {
  let current = value;
  while (current.ready) {
    current = current.next;
  }
  return finish(current);
}`;

const twoCalls = `function first(job) {
  prepare(job);
  save(job);
}
function second(item) {
  prepare(item);
  save(item);
}`;
const twoCallsWithComments = twoCalls.replaceAll("\n  save(", "\n\n  // Persist the prepared item.\n  save(");
const twoCallSize = { minLines: 2, minTokens: 10 };
const boundedBlock = twoCalls.replace("save(item);", "save(item);\n  return item;");
const boundedBlockOptions = { ...twoCallSize, includeBlocks: true };

const propertyBlock = `function first(job, spare) {
  prepare(job);
  save(job.id);
  return 1;
}
function second(entry, spare) {
  prepare(entry);
  save(entry.id);
  return 2;
}`;
const propertyBlockOptions = { minLines: 2, minTokens: 12, includeBlocks: true };

const switchBlocks = `function first(job) {
  switch (job.kind) {
    case "ready":
      prepare(job);
      save(job.id);
      break;
  }
}
function second(entry) {
  switch (entry.state) {
    case "queued":
      prepare(entry);
      save(entry.id);
      return 1;
  }
}`;

const overlapping = `function flushAll() {
  repeat();
  repeat();
  repeat();
}`;
const overlapOptions = [{ minLines: 1, minTokens: 8, includeBlocks: true }];

tester.run("duplicate-logic/no-duplicate-logic", noDuplicateLogicRule, {
  valid: [
    { code: boundary, options: [{ minLines: 6 }] },
    { code: boundary, options: [{ minTokens: 21 }] },
    { code: boundary, options: [{ minOccurrences: 3 }] },
    {
      name: "blank lines and comments do not contribute to size",
      code: boundary.replaceAll("  a++;", "\n  // Comment\n  a++;").replaceAll("  b++;", "\n  // Comment\n  b++;"),
      options: [{ minLines: 6 }],
    },
    {
      name: "comments, blank lines and outer braces cannot satisfy a third function body line",
      code: twoCallsWithComments,
      options: [{ ...twoCallSize, minLines: 3 }],
    },
    {
      name: "comments and outer braces cannot supply an eleventh function body token",
      code: twoCallsWithComments,
      options: [{ ...twoCallSize, minTokens: 11 }],
    },
    {
      name: "each function body must have two token-bearing lines",
      code: twoCalls.replace("prepare(item);\n  save(item);", "prepare(item); save(item);"),
      options: [twoCallSize],
    },
    {
      name: "distinct binding references",
      code: "function a(x, y) { return x + x; } function b(u, v) { return u + v; }",
      options: short,
    },
    {
      name: "shadowed binding versus outer binding",
      code: "function a(x) { { let x = 1; use(x); } return x; } function b(y) { { let z = 1; use(y); } return y; }",
      options: short,
    },
    { code: "const a = x => x.kind === 'first'; const b = y => y.kind === 'second';", options: short },
    { code: "const a = x => x.first === 1; const b = y => y.second === 1;", options: short },
    { code: "const a = x => ({x}); const b = y => ({y});", options: short },
    { code: "const a = (x, z) => x + z; const b = (y, w) => y * w;", options: short },
    { code: "const a = async x => x; const b = y => y;", options: short },
    { code: "const a = (x = 1) => x; const b = (y = 2) => y;", options: short },
    { code: "const a = ({x}) => x; const b = ({y}) => y;", options: short },
    { code: "const a = x => externalA(x); const b = y => externalB(y);", options: short },
    { code: "const a = x => x?.value; const b = y => y.value;", options: short },
    { code: "const a = x => /a/g.test(x); const b = y => /a/i.test(y);", options: short },
    {
      name: "non-finite numbers stay distinct from null",
      code: "const a = () => 1e999; const b = () => null;",
      options: short,
    },
    { name: "whole-function mode", code: partial, options: [{ ...blocks[0], includeBlocks: false }] },
    {
      name: "the renamed property sequence requires block matching",
      code: propertyBlock,
      options: [{ ...propertyBlockOptions, includeBlocks: false }],
    },
    {
      name: "block comparisons preserve the property name",
      code: propertyBlock.replace("save(entry.id);", "save(entry.ownerId);"),
      options: [propertyBlockOptions],
    },
    {
      name: "block comparisons preserve references across statements",
      code: propertyBlock.replace("save(entry.id);", "save(spare.id);"),
      options: [propertyBlockOptions],
    },
    {
      name: "fallthrough does not join statements from separate switch cases",
      code: switchBlocks.replace("      save(entry.id);", '    case "persist":\n      save(entry.id);'),
      options: [propertyBlockOptions],
    },
    {
      name: "each block occurrence must have two token-bearing lines",
      code: boundedBlock.replace("prepare(item);\n  save(item);", "prepare(item); save(item);"),
      options: [boundedBlockOptions],
    },
    {
      name: "a ten-token block does not meet the eleven-token floor",
      code: boundedBlock,
      options: [{ ...boundedBlockOptions, minTokens: 11 }],
    },
    {
      name: "overlapping blocks do not reach the occurrence threshold",
      code: overlapping,
      options: overlapOptions,
    },
  ],
  invalid: [
    {
      name: "inclusive size and repeat thresholds",
      code: boundary,
      errors: [{ message: "Duplicate logic in function 'second' matches 'first' at 1:1.", line: 8, column: 0 }],
    },
    {
      name: "function bodies qualify at exactly two lines and ten tokens",
      code: twoCalls,
      options: [twoCallSize],
      errors: [{ message: "Duplicate logic in function 'second' matches 'first' at 1:1.", line: 5, column: 0 }],
    },
    {
      name: "comments and blank lines preserve a function match at the thresholds",
      code: twoCallsWithComments,
      options: [twoCallSize],
      errors: [{ message: "Duplicate logic in function 'second' matches 'first' at 1:1.", line: 7, column: 0 }],
    },
    {
      name: "three occurrences include the first match",
      code: boundary + "\n" + boundary.slice(boundary.indexOf("function second")).replace("second", "third"),
      options: [{ minOccurrences: 3 }],
      errors: [{ ...error, line: 8 }, { ...error, line: 15 }],
    },
    {
      name: "consistent renames with type-only differences and shadowing",
      code: `function first(x: number): number {
  let result = x;
  { let x = 1; result += x; }
  return result;
}
function second(y: SomeType) {
  // A comment does not affect the fingerprint.
  let sum = y as AnotherType;
  {
    let shadow = 1;
    sum += shadow;
  }
  return sum;
}`,
      options: short,
      errors: [{ ...error, line: 6 }],
    },
    {
      name: "method, parameter default, and renamed destructured local",
      code: "const a = { first({key: x} = input) { return x; } }; const b = { second({key: y} = input) { return y; } };",
      options: short,
      errors: [error],
    },
    {
      name: "recursive function names",
      code: "function a(x) { return x && a(x - 1); } function b(y) { return y && b(y - 1); }",
      options: short,
      errors: [error],
    },
    {
      name: "bigint literals can be fingerprinted",
      code: "const a = () => 9007199254740993n; const b = () => 9007199254740993n;",
      options: short,
      errors: [error],
    },
    {
      name: "a block embedded in different functions",
      code: partial,
      options: blocks,
      errors: [{ message: "Duplicate logic in block matches 3:3.", line: 10, column: 2 }],
    },
    {
      name: "a block matches when the receiver is consistently renamed",
      code: propertyBlock,
      options: [propertyBlockOptions],
      errors: [{ message: "Duplicate logic in block matches 2:3.", line: 7, column: 2 }],
    },
    {
      name: "blocks match within different switch cases",
      code: switchBlocks,
      options: [propertyBlockOptions],
      errors: [{ message: "Duplicate logic in block matches 4:7.", line: 12, column: 6 }],
    },
    {
      name: "a class static block matches top-level statements",
      code: `prepare(job);
save(job);
class Worker {
  static {
    prepare(job);
    save(job);
  }
}`,
      options: [boundedBlockOptions],
      errors: [{ message: "Duplicate logic in block matches 1:1.", line: 5, column: 4 }],
    },
    {
      name: "blocks qualify at exactly two lines and ten tokens",
      code: boundedBlock,
      options: [boundedBlockOptions],
      errors: [{ message: "Duplicate logic in block matches 2:3.", line: 6, column: 2 }],
    },
    {
      name: "a fourth statement allows two disjoint copies of a two-statement block",
      code: overlapping.replace("\n}", "\n  repeat();\n}"),
      options: overlapOptions,
      errors: [{ message: "Duplicate logic in block matches 2:3.", line: 4, column: 2 }],
    },
    {
      name: "a shorter sequence has an additional occurrence",
      code: `function a(x) {
  start(x);
  finish(x);
}
function b(y) {
  start(y);
  finish(y);
}
function c(z) {
  unrelated();
  finish(z);
}`,
      options: blocks,
      errors: [
        { ...error, line: 5 }, { ...error, line: 7 }, { ...error, line: 11 },
      ],
    },
  ],
});

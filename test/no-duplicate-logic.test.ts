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
    { name: "whole-function mode", code: partial },
    {
      name: "block comparisons preserve references across statements",
      code: "function a(x, y) { one(x); two(x); } function b(u, v) { one(u); two(v); }",
      options: [{ minLines: 1, minTokens: 10, includeBlocks: true }],
    },
    {
      name: "overlapping blocks do not reach the occurrence threshold",
      code: "function f() { repeat(); repeat(); repeat(); }",
      options: [{ minLines: 1, minTokens: 8, includeBlocks: true }],
    },
  ],
  invalid: [
    {
      name: "inclusive size and repeat thresholds",
      code: boundary,
      errors: [{ message: "Duplicate logic in function 'second' matches 'first' at 1:1.", line: 8, column: 0 }],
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

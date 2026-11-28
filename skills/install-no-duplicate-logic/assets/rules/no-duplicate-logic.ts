// Adapted from dmmulroy/anti-slop at a216219cbc7e3ae26081843b4e97cd8f1320e5ae. See ../LICENSE.
import { defineRule } from "@oxlint/plugins";
import type { Context, ESTree, SourceCode, Variable } from "@oxlint/plugins";
import { canonicalFingerprint, findDuplicateGroups, sourceOrder } from "../matching.ts";
import type { CandidateFile, DuplicateOptions, Fingerprint, Occurrence, StatementCandidate } from "../matching.ts";

const defaultOptions = { minLines: 5, minTokens: 20, minOccurrences: 2, includeBlocks: false } satisfies DuplicateOptions;

type RuleOption = Context["options"][number] | undefined;

function isOptionsObject(value: RuleOption): value is Context["settings"] {
  return Object.prototype.toString.call(value) === "[object Object]";
}

export function duplicateOptions(value: RuleOption): DuplicateOptions {
  const options = isOptionsObject(value) ? value : {};

  return {
    minLines: minimum(options.minLines, 1, defaultOptions.minLines),
    minTokens: minimum(options.minTokens, 1, defaultOptions.minTokens),
    minOccurrences: minimum(options.minOccurrences, 2, defaultOptions.minOccurrences),
    includeBlocks: options.includeBlocks === true,
  };
}

function isSafeInteger(value: RuleOption): value is number {
  return Number.isSafeInteger(value);
}

function minimum(value: RuleOption, lower: number, fallback: number): number {
  return isSafeInteger(value) && value >= lower ? value : fallback;
}

type RuntimeFunction = ESTree.Function | ESTree.ArrowFunctionExpression;
type StatementOwner = ESTree.Program | ESTree.BlockStatement | ESTree.StaticBlock | ESTree.SwitchCase;

const ignoredFields = new Set([
  "start", "end", "range", "loc", "parent", "typeAnnotation", "typeParameters", "returnType",
  "typeArguments", "superTypeArguments", "implements", "abstract", "declare", "definite",
  "accessibility", "override", "readonly", "importKind", "exportKind",
]);

function typeOnly(node: ESTree.Node): boolean {
  return [
    "TSInterfaceDeclaration", "TSTypeAliasDeclaration", "TSDeclareFunction", "TSThisParameter",
    "TSIndexSignature", "TSAbstractMethodDefinition", "TSAbstractPropertyDefinition", "TSAbstractAccessorProperty",
  ].includes(node.type) || ("declare" in node && node.declare === true);
}

function unwrapRuntime(node: ESTree.Node): ESTree.Node {
  while (
    node.type === "ParenthesizedExpression" || node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" || node.type === "TSTypeAssertion" ||
    node.type === "TSNonNullExpression" || node.type === "TSInstantiationExpression"
  ) {
    node = node.expression;
  }

  return node;
}

function isNode(value: unknown): value is ESTree.Node {
  return value !== null && value !== undefined && Object.hasOwn(value, "type") &&
    Object.hasOwn(value, "start") && Object.hasOwn(value, "end");
}

function bindingIndex(source: SourceCode): Map<ESTree.Node, Variable> {
  const bindings = new Map<ESTree.Node, Variable>();

  for (const scope of source.scopeManager.scopes) {
    for (const variable of scope.variables) {
      for (const identifier of variable.identifiers) bindings.set(identifier, variable);
    }

    for (const reference of scope.references) {
      if (reference.resolved !== null) bindings.set(reference.identifier, reference.resolved);
    }
  }

  return bindings;
}

function isWithin(node: ESTree.Node, container: ESTree.Node): boolean {
  return node.start >= container.start && node.end <= container.end;
}

function functionName(node: RuntimeFunction): string | undefined {
  if (node.id !== null) return node.id.name;
  const parent = node.parent;

  if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;

  if ((parent.type === "MethodDefinition" || parent.type === "Property") && !parent.computed) {
    if (parent.key.type === "Identifier" || parent.key.type === "PrivateIdentifier") return parent.key.name;
  }
}

function blockOwner(node: ESTree.Node): ESTree.Node {
  let current = node;

  while (current.parent !== null) {
    if (
      current.type === "FunctionDeclaration" || current.type === "FunctionExpression" ||
      current.type === "ArrowFunctionExpression"
    ) return current;
    current = current.parent;
  }

  return current;
}

export function createCandidateCollector(source: SourceCode, options: DuplicateOptions) {
  let bindings: Map<ESTree.Node, Variable> | undefined;
  const bindingFor = (node: ESTree.Node) => (bindings ??= bindingIndex(source)).get(node);
  // File-local IDs survive serialization. The matcher renumbers them per occurrence.
  const bindingIds = new Map<Variable, number>();

  function bindingId(binding: Variable): number {
    const existing = bindingIds.get(binding);
    if (existing !== undefined) {
      return existing;
    }

    const id = bindingIds.size;
    bindingIds.set(binding, id);
    return id;
  }

  function fingerprintOf(root: ESTree.Node, owner: ESTree.Node, rootFunction?: RuntimeFunction): Fingerprint {
    const self = rootFunction?.id ? bindingFor(rootFunction.id) : undefined;
    const parts: Fingerprint["parts"] = [];
    let text = "";

    function appendNode(input: ESTree.Node): void {
      const node = unwrapRuntime(input);

      if (node.type === "Identifier") {
        const binding = bindingFor(node);

        if (binding !== undefined && binding === self) {
          text += '"self"';
        } else if (
          binding !== undefined && binding.defs.length > 0 &&
          binding.scope.type !== "global" && binding.scope.type !== "module" &&
          isWithin(binding.scope.block, owner)
        ) {
          parts.push({ prefix: text, binding: bindingId(binding) });
          text = "";
        } else {
          text += JSON.stringify(["name", node.name]);
        }

        return;
      }

      const fields: Array<[key: string, value: unknown]> = Object.entries(node);
      fields.sort(([left], [right]) => {
        if (left === right) {
          return 0;
        }

        return left < right ? -1 : 1;
      });
      text += "{";

      for (const [key, value] of fields) {
        if (ignoredFields.has(key) || (key === "id" && node === rootFunction)) continue;

        if (key === "raw" && node.type === "Literal") continue;

        if (key === "optional" && node.type !== "MemberExpression" && node.type !== "CallExpression") continue;

        if (value === undefined || (Array.isArray(value) && value.length === 0 && key === "decorators")) continue;
        text += `${JSON.stringify(key)}:`;

        if (Array.isArray(value)) {
          const items: ReadonlyArray<unknown> = value;
          text += "[";

          for (const item of items) {
            if (isNode(item)) {
              if (typeOnly(item)) {
                continue;
              }

              appendNode(item);
            } else {
              text += JSON.stringify(item);
            }

            text += ",";
          }

          text += "]";
        } else if (isNode(value)) {
          appendNode(value);
        } else if (key === "value" && node.type === "Literal" && "bigint" in node) {
          text += `bigint:${node.value};`;
        } else if (value === Infinity || value === -Infinity || Number.isNaN(value)) {
          text += `number:${String(value)};`;
        } else {
          text += JSON.stringify(value);
        }

        text += ",";
      }

      text += "}";
    }

    appendNode(root);

    return { parts, tail: text };
  }

  function measure(node: ESTree.Node, excludeBraces = false) {
    const tokens = source.getTokens(node);
    const start = excludeBraces ? 1 : 0;
    const end = excludeBraces ? tokens.length - 1 : tokens.length;
    let firstLine = 0;
    let lastLine = 0;
    let lines = 0;

    for (let index = start; index < end; index++) {
      const token = tokens[index];
      const first = source.getLocFromIndex(token.start).line;
      const last = source.getLocFromIndex(token.end - 1).line;

      if (firstLine === 0) firstLine = first;
      lines += last - Math.max(first, lastLine + 1) + 1;
      lastLine = last;
    }

    return { lines, tokens: end - start, firstLine, lastLine };
  }

  function positionedSpan({ start, end }: ESTree.Node) {
    return { start, end, ...source.getLocFromIndex(start) };
  }

  return {
    functionCandidate(node: RuntimeFunction) {
      if (node.body === null || typeOnly(node)) return;
      const size = measure(node.body, node.body.type === "BlockStatement");

      if (size.lines < options.minLines || size.tokens < options.minTokens) return;
      const parent = node.parent;

      const method = parent.type === "MethodDefinition" ? [parent.kind, parent.static]
        : parent.type === "Property" && (parent.method || parent.kind !== "init") ? [parent.kind] : [];

      return {
        ...positionedSpan(node),
        name: functionName(node),
        fingerprint: JSON.stringify(method) + canonicalFingerprint(fingerprintOf(node, node, node)),
      };
    },
    statementLists(owner: StatementOwner) {
      if (!options.includeBlocks) {
        return [];
      }

      const nodes = owner.type === "SwitchCase" ? owner.consequent : owner.body;
      const lists: Array<Array<StatementCandidate>> = [];
      const enclosing = blockOwner(owner);
      let list: Array<StatementCandidate> = [];

      for (const node of nodes) {
        if (
          typeOnly(node) || node.type === "EmptyStatement" || node.type === "FunctionDeclaration" ||
          node.type === "ImportDeclaration" || node.type.startsWith("Export") ||
          (node.type === "ExpressionStatement" && node.directive !== null && node.directive !== undefined)
        ) {
          if (list.length > 0) lists.push(list);
          list = [];
          continue;
        }

        list.push({
          ...positionedSpan(node),
          ...measure(node),
          fingerprint: fingerprintOf(node, enclosing),
        });
      }

      if (list.length > 0) lists.push(list);

      // Discard lists that cannot supply even one eligible span.
      return lists.filter(statements => {
        let tokens = 0;
        let lines = 0;
        let lastLine = 0;

        for (const statement of statements) {
          tokens += statement.tokens;
          lines += statement.lines - Number(lastLine === statement.firstLine);
          lastLine = statement.lastLine;
        }

        return lines >= options.minLines && tokens >= options.minTokens;
      });
    },
  };
}

type Finding = { first: Occurrence; repeated: Occurrence };

function findDuplicateLogic(file: CandidateFile, options: DuplicateOptions): Finding[] {
  const findings: Finding[] = [];

  for (const [first, ...rest] of findDuplicateGroups([file], options, false)) {
    for (const repeated of rest) findings.push({ first, repeated });
  }

  return findings.sort((a, b) => sourceOrder(a.repeated, b.repeated) || sourceOrder(a.first, b.first));
}

/** Report repeated function bodies and opt-in statement sequences within a file. */
export const noDuplicateLogicRule = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Report duplicated function implementations and optional repeated statement sequences." },
    schema: [{
      type: "object",
      additionalProperties: false,
      properties: {
        minLines: { type: "integer", minimum: 1 },
        minTokens: { type: "integer", minimum: 1 },
        minOccurrences: { type: "integer", minimum: 2 },
        includeBlocks: { type: "boolean" },
      },
    }],
    defaultOptions: [defaultOptions],
    messages: { duplicate: "Duplicate logic in {{subject}} matches {{counterpart}}." },
  },
  createOnce(context) {
    let options: DuplicateOptions;
    let collector: ReturnType<typeof createCandidateCollector> | undefined;
    const functions: CandidateFile["functions"] = [];
    const blocks: CandidateFile["blocks"] = [];

    function collectFunction(node: RuntimeFunction) {
      const candidate = collector?.functionCandidate(node);

      if (candidate !== undefined) functions.push(candidate);
    }

    function collectStatements(node: StatementOwner) {
      if (collector !== undefined) {
        blocks.push(...collector.statementLists(node));
      }
    }

    return {
      before() {
        options = duplicateOptions(context.options[0]);
        collector = createCandidateCollector(context.sourceCode, options);
      },
      after() {
        functions.length = 0;
        blocks.length = 0;
        collector = undefined;
      },
      FunctionDeclaration: collectFunction,
      FunctionExpression: collectFunction,
      ArrowFunctionExpression: collectFunction,
      Program: collectStatements,
      BlockStatement: collectStatements,
      StaticBlock: collectStatements,
      SwitchCase: collectStatements,
      "Program:exit"() {
        const source = context.sourceCode;

        const file = { filename: context.filename, functions, blocks };
        for (const finding of findDuplicateLogic(file, options)) {
          const { first, repeated } = finding;
          const { line, column, end } = repeated;
          const name = first.name === undefined ? "" : `'${first.name}' at `;
          context.report({
            loc: { start: { line, column }, end: source.getLocFromIndex(end) },
            messageId: "duplicate",
            data: {
              subject: repeated.name === undefined ? repeated.kind : `function '${repeated.name}'`,
              counterpart: `${name}${first.line}:${first.column + 1}`,
            },
          });
        }
      },
    };
  },
});

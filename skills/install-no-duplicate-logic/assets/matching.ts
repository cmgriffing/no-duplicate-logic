export interface DuplicateOptions {
  minLines: number;
  minTokens: number;
  minOccurrences: number;
  includeBlocks: boolean;
}

interface SourceSpan {
  start: number;
  end: number;
  line: number;
  column: number;
}

export interface FunctionCandidate extends SourceSpan {
  fingerprint: string;
  name?: string;
}

export interface StatementCandidate extends SourceSpan {
  firstLine: number;
  lastLine: number;
  lines: number;
  tokens: number;
  fingerprint: Fingerprint;
}

export interface Fingerprint {
  parts: Array<{ prefix: string; binding: number }>;
  tail: string;
}

export interface CandidateFile {
  filename: string;
  functions: Array<FunctionCandidate>;
  blocks: Array<Array<StatementCandidate>>;
}

export interface Occurrence extends SourceSpan {
  filename: string;
  kind: "function" | "block";
  name?: string;
}

type Group = Array<Occurrence>;

export function canonicalFingerprint(value: Fingerprint, bindings = new Map<number, number>()): string {
  let fingerprint = "";

  for (const { prefix, binding } of value.parts) {
    let id = bindings.get(binding);

    if (id === undefined) {
      id = bindings.size;
      bindings.set(binding, id);
    }

    fingerprint += `${prefix}#${id};`;
  }

  return fingerprint + value.tail;
}

function fileOrder(a: Occurrence, b: Occurrence): number {
  if (a.filename === b.filename) {
    return 0;
  }

  return a.filename < b.filename ? -1 : 1;
}

export function sourceOrder(a: Occurrence, b: Occurrence): number {
  return fileOrder(a, b) || a.start - b.start || b.end - a.end;
}

/** Earliest finish leaves room for the largest number of distinct occurrences per file. */
function distinctOccurrences(matches: Group, minimum: number, crossFile: boolean): Group {
  if (matches.length < minimum) {
    return [];
  }

  let filename: string | undefined;
  let end = 0;
  let fileCount = 0;

  matches.sort((a, b) => fileOrder(a, b) || a.end - b.end || a.start - b.start);
  const distinct = matches.filter(match => {
    if (match.filename !== filename) {
      filename = match.filename;
      end = 0;
      fileCount++;
    }

    if (match.start < end) {
      return false;
    }
    end = match.end;

    return true;
  });

  return distinct.length >= minimum && (!crossFile || fileCount >= 2) ? distinct.sort(sourceOrder) : [];
}

function addToGroup<K, V>(groups: Map<K, Array<V>>, key: K, value: V) {
  const group = groups.get(key);

  if (group === undefined) {
    groups.set(key, [value]);
  } else {
    group.push(value);
  }
}

function matchingFunctions(files: Array<CandidateFile>, minimum: number, crossFile: boolean): Array<Group> {
  // Map indexes the fingerprint and checks exact string equality on hash collisions.
  const groups = new Map<string, Group>();

  for (const { filename, functions } of files) {
    for (const { fingerprint, ...candidate } of functions) {
      addToGroup(groups, fingerprint, { ...candidate, filename, kind: "function" });
    }
  }

  const matches: Array<Group> = [];

  for (const group of groups.values()) {
    const distinct = distinctOccurrences(group, minimum, crossFile);

    if (distinct.length > 0) {
      matches.push(distinct);
    }
  }

  return matches;
}

interface BlockStart {
  filename: string;
  statements: Array<StatementCandidate>;
  index: number;
  bindings: Map<number, number>;
  lines: number;
  tokens: number;
}

function matchingBlocks(files: Array<CandidateFile>, options: DuplicateOptions, crossFile: boolean): Array<Group> {
  const starts: Array<BlockStart> = [];

  for (const { filename, blocks } of files) {
    for (const statements of blocks) {
      for (let index = 0; index < statements.length; index++) {
        starts.push({ filename, statements, index, bindings: new Map(), lines: 0, tokens: 0 });
      }
    }
  }

  const matches: Array<Group> = [];
  let prefixes = [starts];

  for (let length = 0; prefixes.length > 0; length++) {
    const nextPrefixes: Array<Array<BlockStart>> = [];

    for (const prefix of prefixes) {
      const extensions = new Map<string, Array<BlockStart>>();

      for (const start of prefix) {
        const statement = start.statements[start.index + length];

        if (statement === undefined) {
          continue;
        }
        const previous = start.statements[start.index + length - 1];
        start.lines += statement.lines - Number(length > 0 && previous.lastLine === statement.firstLine);
        start.tokens += statement.tokens;
        const fingerprint = canonicalFingerprint(statement.fingerprint, start.bindings);
        addToGroup(extensions, fingerprint, start);
      }

      // Each extension shares the full prefix, including binding IDs from earlier statements.
      for (const extension of extensions.values()) {
        if (extension.length < options.minOccurrences ||
          (crossFile && !extension.some(start => start.filename !== extension[0].filename))) {
          continue;
        }
        const spans: Group = [];

        for (const start of extension) {
          if (start.lines < options.minLines || start.tokens < options.minTokens) {
            continue;
          }
          const first = start.statements[start.index];
          const last = start.statements[start.index + length];
          spans.push({ kind: "block", filename: start.filename, start: first.start, end: last.end, line: first.line, column: first.column });
        }

        const distinct = distinctOccurrences(spans, options.minOccurrences, crossFile);

        if (distinct.length > 0) {
          matches.push(distinct);
        }
        nextPrefixes.push(extension);
      }
    }

    prefixes = nextPrefixes;
  }

  return matches;
}

function withoutCoveredBlocks(functions: Array<Group>, blocks: Array<Group>): Array<Group> {
  const retained = [...functions];

  // A covering group spans at least as many characters, even across nested statement lists.
  const bySize = blocks.map(group => ({
    group, size: group.reduce((sum, span) => sum + span.end - span.start, 0),
  })).sort((a, b) => b.size - a.size || sourceOrder(a.group[0], b.group[0]));

  for (const { group } of bySize) {
    const covered = retained.some(longer => longer.length >= group.length && coversGroup(longer, group));

    if (!covered) {
      retained.push(group);
    }
  }

  return retained;
}

function coversGroup(longer: Group, shorter: Group): boolean {
  let index = 0;

  for (const outer of longer) {
    const inner = shorter[index];

    if (outer.filename === inner.filename && outer.start <= inner.start && inner.end <= outer.end) {
      index++;
    }

    if (index === shorter.length) {
      return true;
    }
  }

  return false;
}

export function findDuplicateGroups(files: Array<CandidateFile>, options: DuplicateOptions, crossFile: boolean): Array<Group> {
  const functions = matchingFunctions(files, options.minOccurrences, crossFile);
  return options.includeBlocks ? withoutCoveredBlocks(functions, matchingBlocks(files, options, crossFile)) : functions;
}


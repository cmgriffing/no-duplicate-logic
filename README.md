# Oxlint duplicate logic

Find matching JavaScript and TypeScript function implementations and, optionally, repeated statement sequences. Oxlint reports matches within a file, and `lint:duplicates` groups matches across files and prints their source locations. Both support consistent renames of parameters and local bindings.

## Install

Once the skill is on the repository's default branch, add it with `npx skills add cmgriffing/no-duplicate-logic --skill install-no-duplicate-logic`. Invoke `install-no-duplicate-logic` in the target project to vendor the scanner, add `lint:duplicates` to `package.json`, and register the rule in Oxlint.

For a manual install from a local checkout, run the copy helper from your project root, then merge the package script and Oxlint settings in the [skill instructions](skills/install-no-duplicate-logic/SKILL.md).

~~~sh
node /path/to/this-repo/skills/install-no-duplicate-logic/scripts/install.mjs
~~~

Use Node 22.18+ on the Node 22 release line, or Node 24+. Install a matching pair of `oxlint` and `@oxlint/plugins`. The scanner has been tested with both packages pinned to 1.78.0 and with both pinned to 1.95.0.

## Configure the rule

Put an options object after the severity for `duplicate-logic/no-duplicate-logic` in the top-level `rules` of your Oxlint config. On Oxlint 1.94 or newer, `lint:duplicates` inherits these options from the enabled rule.

~~~json
{
  "rules": {
    "duplicate-logic/no-duplicate-logic": ["warn", {
      "minLines": 3,
      "minTokens": 12,
      "minOccurrences": 3,
      "includeBlocks": true
    }]
  }
}
~~~

All options are optional. A severity alone, such as `"warn"`, uses all defaults.

| Option | Default | Accepted values | Effect |
| --- | --- | --- | --- |
| `minLines` | `5` | Safe integer ≥ `1` | Minimum number of lines containing tokens in each function body or statement sequence. |
| `minTokens` | `20` | Safe integer ≥ `1` | Minimum number of tokens in each function body or statement sequence. |
| `minOccurrences` | `2` | Safe integer ≥ `2` | Minimum number of non-overlapping matches in a group, including the first occurrence. |
| `includeBlocks` | `false` | `true` or `false` | Also check for repeated sequences of consecutive statements, including sequences in functions with different implementations. |

Blank lines and comments do not count toward the size thresholds. For whole functions, the outer body braces are excluded from both counts. Inline lint suppressions apply to ordinary Oxlint diagnostics.

## Run the cross-file scanner

The scanner compares whole functions by default. With `includeBlocks` enabled, it also compares statement sequences. Both kinds of matches must span at least two distinct files. The scanner omits a block group when a larger reported group covers all of its occurrences.

The scanner takes its scope from the supplied file or directory paths and `--ignore-pattern` flags. Use CLI flags for one-off overrides or when using Oxlint versions before 1.94. Use `--config` to select an alternate Oxlint config on Oxlint 1.94 or newer.

~~~sh
node tools/duplicate-logic/lint-duplicates.mjs --include-blocks --min-occurrences 3 src packages
~~~

For a recurring scan, save the flags and paths in your `package.json` script. This example skips `*.test.ts` files and fails when it finds a qualifying group.

~~~json
{
  "scripts": {
    "lint:duplicates": "node tools/duplicate-logic/lint-duplicates.mjs --ignore-pattern '**/*.test.ts' --deny-warnings src packages"
  }
}
~~~

Replace `src` and `packages` with your source paths, then run `pnpm lint:duplicates` or `npm run lint:duplicates`.

| Flag | Fallback | Effect |
| --- | --- | --- |
| `-c`, `--config FILE` | Oxlint config in the working directory | Read rule options from the specified config. |
| `--min-lines N` | `5` | Require at least `N` lines containing tokens in each function body or statement sequence. `N` must be a safe integer of at least `1`. |
| `--min-tokens N` | `20` | Require at least `N` tokens in each function body or statement sequence. `N` must be a safe integer of at least `1`. |
| `--min-occurrences N` | `2` | Require at least `N` non-overlapping matches in total, including the first occurrence, across at least two distinct files. `N` must be a safe integer of at least `2`. |
| `--include-blocks`, `--no-include-blocks` | Off | Enable or disable statement sequence matching for this scan. |
| `--ignore-pattern GLOB` | None | Exclude files matching the glob. Repeat the flag to add more patterns. |
| `--deny-warnings` | Off | Exit with status `1` when a group is found. Findings are advisory by default. |
| `-h`, `--help` | Off | Print usage and exit. |

Review matches before refactoring. Functions that refer to imports or globals with the same name may behave differently if those names resolve to different values.

## Develop

~~~sh
pnpm install
pnpm check
pnpm lint
pnpm lint:duplicates test/fixtures
~~~

`pnpm lint` runs the Cloudflare Oxlint preset for this repository. `pnpm lint:duplicates` runs the cross-file scanner with its dedicated configuration.

## Provenance

The same-file rule and its tests were adapted from `anti-slop` commit `a216219cbc7e3ae26081843b4e97cd8f1320e5ae` on `kepler/detect-duplicate-logic`. The unwrap fixtures come from `no-chained-type-assertions.ts` and `no-conditional-empty-object-spread.ts` at that revision. [Upstream repository](https://github.com/dmmulroy/anti-slop)

The skill's `assets/` directory contains the portable source and Dillon Mulroy's original MIT license notice. The installer copies both into the consumer project.

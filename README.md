# Oxlint duplicate logic

Find matching JavaScript and TypeScript function implementations across files. Consistent renames of parameters and local bindings are supported. The command uses your installed Oxlint for parsing and prints groups with their source locations.

## Install and run

Once the skill is on the repository's default branch, add it with `npx skills add cmgriffing/no-duplicate-logic --skill install-no-duplicate-logic`. Invoke `install-no-duplicate-logic` in the target project to vendor the scanner, add `lint:duplicates` to `package.json`, and register the same-file rule in Oxlint.

For a manual install from a local checkout, run the copy helper from your project root, then merge the package script and Oxlint settings in the [skill instructions](skills/install-no-duplicate-logic/SKILL.md).

~~~sh
node /path/to/this-repo/skills/install-no-duplicate-logic/scripts/install.mjs
~~~

Use Node 22.18+ on the Node 22 release line, or Node 24+. Install a matching pair of `oxlint` and `@oxlint/plugins`. The scanner has been tested with both packages pinned to 1.78.0 and with both pinned to 1.95.0.

~~~sh
node tools/duplicate-logic/lint-duplicates.mjs --help
node tools/duplicate-logic/lint-duplicates.mjs --min-occurrences 3 --ignore-pattern '**/*.test.ts' src
~~~

The scanner runs Oxlint once with a dedicated config, then groups matching functions from at least two files. The dedicated config isolates the scan from project Oxlint rules and config-defined ignore patterns. Inline lint suppressions apply to ordinary Oxlint diagnostics. Pass paths and `--ignore-pattern` to choose what the scanner includes.

Findings are advisory by default. Use `--deny-warnings` to fail CI when a group is found. The defaults require five token-bearing body lines, 20 body tokens, and two occurrences.

Review matches before refactoring. Functions that refer to imports or globals with the same name may behave differently if those names resolve to different values.

## Same-file rule options

`duplicate-logic/no-duplicate-logic` checks for matching function implementations within each file. To customize the rule after registering the plugin, put an options object after the severity in your Oxlint config's `rules` entry.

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
| `minOccurrences` | `2` | Safe integer ≥ `2` | Minimum number of non-overlapping matches in one file, including the first occurrence. |
| `includeBlocks` | `false` | `true` or `false` | Also check repeated sequences of consecutive statements, including sequences in different functions in the same file. |

Blank lines and comments do not count toward the size thresholds. For whole functions, the outer body braces are excluded from both counts.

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

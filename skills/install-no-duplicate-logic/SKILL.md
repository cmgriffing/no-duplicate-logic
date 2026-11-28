---
name: install-no-duplicate-logic
description: Install and configure duplicate-logic checks for JavaScript and TypeScript projects. Use when asked to add the vendored cross-file scanner and its package script or enable the same-file Oxlint rule.
---

# Install no-duplicate-logic

1. From the target package root, find the active Oxlint config, package manager, source directories, and any existing installation. Reuse a vendored copy already referenced by a package script or `jsPlugins`.
2. Use Node 22.18+ on the Node 22 release line, or Node 24+. Use the project's package manager to match `@oxlint/plugins` to the project's resolved `oxlint` version. For projects adding Oxlint, use the verified version, 1.95.0. Add missing packages as exact dev dependencies.
3. For a fresh install, run `node <skill-directory>/scripts/install.mjs` to copy the scanner, plugin, and license to `tools/duplicate-logic`. Pass a relative destination if the project already has a tooling directory. The installer preserves an existing destination.
4. Add a package script for cross-file matching. Replace `src` with the project's source paths and adjust the runner path to the installation destination. Preserve a script that already runs the scanner. If `lint:duplicates` serves another purpose, choose a free script name.

   ```json
   {
     "scripts": {
       "lint:duplicates": "node tools/duplicate-logic/lint-duplicates.mjs src"
     }
   }
   ```

5. Register the same-file rule in the active Oxlint config. Create a root `.oxlintrc.json` if the project has no config. Merge the entries below into the existing plugins, rules, and ignore patterns. Resolve the specifier and ignore pattern relative to the config. Reuse an existing plugin alias and preserve any existing rule severity and options. Set `includeBlocks` to `true` in the rule options if the project wants repeated statement sequences checked as well.

   ```json
   {
     "jsPlugins": [
       { "name": "duplicate-logic", "specifier": "./tools/duplicate-logic/index.ts" }
     ],
     "rules": {
       "duplicate-logic/no-duplicate-logic": "warn"
     },
     "ignorePatterns": ["tools/duplicate-logic/**"]
   }
   ```

6. Run the package script for cross-file matching and the project's regular Oxlint command for same-file diagnostics. If the project lacks a lint script, run the installed Oxlint against the source paths. Report configuration errors and duplicate findings. On Oxlint 1.94 or newer, the scanner shares all options from the enabled top-level rule, including `includeBlocks`. Use `--include-blocks` or `--no-include-blocks` and the CLI threshold flags for per-run overrides or when using older Oxlint versions. Pass `--ignore-pattern` to scope the cross-file scan and `--deny-warnings` when cross-file findings should fail the command.

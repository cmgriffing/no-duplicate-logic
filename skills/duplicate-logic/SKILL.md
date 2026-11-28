---
name: duplicate-logic
description: Install or run the vendored Oxlint duplicate-logic scanner for matching JavaScript and TypeScript functions across files. Use when asked to find duplicate logic or add this cross-file check to a repository.
---

# Duplicate logic

## Install

1. Run from the target project's root. Confirm Node is 22.18+ on the Node 22 release line, or 24+. Check the target's installed `oxlint` and `@oxlint/plugins` versions. They must match. The bundled implementation is verified against 1.78.0. If the project has Oxlint but lacks the plugin helpers, add `@oxlint/plugins` at the exact resolved Oxlint version with the project's package manager. If neither is installed, add both at 1.78.0. Preserve a project's existing Oxlint pin and verify compatibility with the smoke test.
2. Run `node <skill-directory>/scripts/install.mjs`. The default destination is `tools/duplicate-logic`. For a project with an established tooling directory, pass a destination as the first argument. The installer preserves an existing destination. To update one, stage a fresh copy in another directory and merge any local changes after reviewing the diff.
3. Run `node tools/duplicate-logic/lint-duplicates.mjs src` from the target root, substituting the paths the user wants to scan. The command supports `--help` and `--ignore-pattern`. Edit package scripts or CI only when requested.

## Run an existing installation

Run the vendored command from the project root. Pass one or more source files or directories. Report the source locations and function names for each group. Offer extraction or refactoring only if the user requests it. Use `--deny-warnings` when the user asks for a failing CI check.

#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../assets/", import.meta.url));
const [destination = "tools/duplicate-logic"] = process.argv.slice(2);
const target = resolve(destination);

if (existsSync(target)) {
  console.error("Destination already exists. Stage the new files in a separate directory to update " + target);
  process.exitCode = 1;
} else {
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true, errorOnExist: true, force: false });
  console.log("Installed " + join(destination, "lint-duplicates.mjs"));
}

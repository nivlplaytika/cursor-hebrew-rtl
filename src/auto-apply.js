#!/usr/bin/env node
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { applyToTree } = require("./patch");

const HOME = os.homedir();
const LOG_PATH = path.join(HOME, ".cursor", "hebrew-rtl.log");

function log(message) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19);
    fs.appendFileSync(LOG_PATH, `${stamp} ${message}\n`, "utf8");
  } catch (_err) {
    // Ignore logging errors.
  }
}

function discoverAppRoots() {
  const candidates = [];
  if (process.env.CURSOR_APP) {
    candidates.push(process.env.CURSOR_APP);
  }
  const appDirs = ["/Applications", path.join(HOME, "Applications")];
  for (const dir of appDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch (_err) {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith(".app")) continue;
      if (!/cursor|grok\s*build/i.test(entry)) continue;
      candidates.push(path.join(dir, entry));
    }
  }

  const seen = new Set();
  const roots = [];
  for (const appPath of candidates) {
    let realApp;
    try {
      realApp = fs.realpathSync(appPath);
    } catch (_err) {
      continue; // Broken symlink or missing app
    }
    const appRoot = path.join(realApp, "Contents", "Resources", "app");
    const htmlPath = path.join(
      appRoot,
      "out",
      "vs",
      "code",
      "electron-sandbox",
      "workbench",
      "workbench.html"
    );
    if (!fs.existsSync(htmlPath)) continue;
    if (seen.has(appRoot)) continue;
    seen.add(appRoot);
    roots.push({ appName: path.basename(realApp), appRoot });
  }
  return roots;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run") || args.has("--check");
  const verbose = args.has("--verbose") || dryRun;

  const roots = discoverAppRoots();
  if (roots.length === 0) {
    if (verbose) console.log("No Cursor / Grok Build installations found.");
    return 0;
  }

  let exitCode = 0;
  for (const { appName, appRoot } of roots) {
    const result = applyToTree(appRoot, { dryRun });
    if (result.reason) {
      log(`[${appName}] error: ${result.reason}`);
      console.error(`[${appName}] error: ${result.reason}`);
      exitCode = 1;
      continue;
    }
    if (result.changed) {
      const msg = `[${appName}] ${dryRun ? "would apply" : "applied"}: ${result.applied.join("; ")}`;
      if (!dryRun) log(msg);
      if (verbose) console.log(msg);
    } else if (verbose) {
      console.log(`[${appName}] already up to date.`);
    }
  }
  return exitCode;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { discoverAppRoots };

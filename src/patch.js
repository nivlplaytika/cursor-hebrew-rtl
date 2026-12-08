const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const CSS = fs.readFileSync(path.join(__dirname, "rtl.css"), "utf8");
const SCRIPT = fs.readFileSync(path.join(__dirname, "rtl-page.js"), "utf8");
const START = "<!-- hebrew-rtl-start -->";
const END = "<!-- hebrew-rtl-end -->";
const BLOCK_RE = /<!-- hebrew-rtl-start -->[\s\S]*?<!-- hebrew-rtl-end -->\n*/;

const HTML_REL = "out/vs/code/electron-sandbox/workbench/workbench.html";
const PAGE_SCRIPT_NAME = "hebrew-rtl.js";
const PAGE_SCRIPT_REL = "out/vs/code/electron-sandbox/workbench/" + PAGE_SCRIPT_NAME;

const BUNDLE_RELS = [
  "out/vs/workbench/workbench.desktop.main.js",
  "out/vs/workbench/workbench.glass.main.js",
  "out/vs/workbench/workbench.anysphere-ui.js",
];

const CHECKSUM_KEYS = {
  "vs/code/electron-sandbox/workbench/workbench.html": HTML_REL,
  "vs/workbench/workbench.desktop.main.js": "out/vs/workbench/workbench.desktop.main.js",
  "vs/workbench/workbench.glass.main.js": "out/vs/workbench/workbench.glass.main.js",
  "vs/workbench/workbench.anysphere-ui.js": "out/vs/workbench/workbench.anysphere-ui.js",
};

function majority(param, fallback) {
  return (
    "let rtlCount=0,ltrCount=0,first,rtlRe=/[\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF]/," +
    "ltrRe=/\\p{L}/u;for(let ch of " +
    param +
    '){if(rtlRe.test(ch)){first!=null||(first="rtl");' +
    'rtlCount++;continue}ltrRe.test(ch)&&(first!=null||(first="ltr"),ltrCount++)}' +
    'return rtlCount>0?"rtl":ltrCount>0?"ltr":' +
    fallback
  );
}

function humanDir(partsName) {
  return (
    '(function(parts){let text="";for(let part of parts)part&&part.kind==="text"' +
    '&&typeof part.text=="string"&&(text+=part.text);' +
    majority("text", '"ltr"') +
    "})(" +
    partsName +
    ")"
  );
}

// Version-independent structural rules. Each rule must match at most once per bundle.
const REGEX_PATCHES = [
  {
    name: "markdown-default-dir",
    pattern:
      /(mode:[A-Za-z0-9_$]+="streaming",dir:[A-Za-z0-9_$]+)(,parseIncompleteMarkdown:[A-Za-z0-9_$]+=!0)/g,
    replace: '$1="auto"$2',
  },
  {
    name: "streaming-dir-plugin",
    pattern:
      /([A-Za-z0-9_$]+==="auto")&&[A-Za-z0-9_$]+==="static"&&(\([A-Za-z0-9_$]+=\[\.\.\.[A-Za-z0-9_$]+,[A-Za-z0-9_$]+\]\))/g,
    replace: "$1&&$2",
  },
  {
    name: "any-hebrew-majority",
    pattern:
      /return ([A-Za-z0-9_$]+)>([A-Za-z0-9_$]+)\?"rtl":\2>\1\?"ltr":[A-Za-z0-9_$]+\?\?"ltr"/g,
    replace: 'return $1>0?"rtl":"ltr"',
  },
  {
    name: "any-hebrew-majority-null",
    pattern: /return rtlCount>ltrCount\?"rtl":ltrCount>rtlCount\?"ltr":first\?\?null/g,
    replace: 'return rtlCount>0?"rtl":ltrCount>0?"ltr":null',
  },
  {
    name: "any-hebrew-majority-ltr",
    pattern: /return rtlCount>ltrCount\?"rtl":ltrCount>rtlCount\?"ltr":first\?\?"ltr"/g,
    replace: 'return rtlCount>0?"rtl":ltrCount>0?"ltr":"ltr"',
  },
  {
    name: "keep-inline-code-for-dir",
    pattern: /(\.replace\(\/\(\\\*\{1,3\}\|_\{1,3\}\)\/g,""\))\.replace\(\/`\[\^`\]\*`\/g,""\)/g,
    replace: "$1",
  },
  {
    name: "collect-inline-code-text",
    pattern:
      /([A-Za-z0-9_$]+)\.type==="element"&&![A-Za-z0-9_$]+\.has\(\1\.tagName\)\?([A-Za-z0-9_$]+)\(\1\):""/g,
    replace: '$1.type==="element"?$2($1):""',
  },
  {
    name: "first-char-to-any-hebrew",
    pattern:
      /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{return [A-Za-z0-9_$]+\.test\(\2\)\?"rtl":[A-Za-z0-9_$]+\.test\(\2\)\?"ltr":null\}/g,
    replace: (_m, fnName, argName) => `function ${fnName}(${argName}){${majority(argName, "null")}}`,
  },
  {
    name: "human-message-dir",
    pattern:
      /dir:"auto"(,style:\{margin:0,lineHeight:"inherit"\},children:[A-Za-z0-9_$]+\("span",\{"data-lexical-text":"true",children:)([A-Za-z0-9_$]+)\.map\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>\3\.kind==="text"\?\3\.text:/g,
    replace: (_m, styleAndSpan, partsName, itemName, idxName) =>
      `dir:${humanDir(partsName)}${styleAndSpan}${partsName}.map((${itemName},${idxName})=>${itemName}.kind==="text"?${itemName}.text:`,
  },
  {
    name: "repair-human-message",
    pattern: /for\(let ch of parts\)\{if\(rtlRe\.test\(ch\)\)\{/g,
    replace:
      'let text="";for(let part of parts)part&&part.kind==="text"&&typeof part.text=="string"&&(text+=part.text);for(let ch of text){if(rtlRe.test(ch)){',
  },
];

function applyRegexOnce(text, rule, applied) {
  const matches = text.match(rule.pattern);
  if (!matches || matches.length === 0) return text;
  if (matches.length > 1) {
    throw new Error(`patch "${rule.name}" matched ${matches.length} times`);
  }
  const next = text.replace(rule.pattern, rule.replace);
  if (next !== text) applied.push(rule.name);
  return next;
}

function isDirectionReady(text) {
  const hasAnyHebrew =
    text.includes('rtlCount>0?"rtl"') || /return [A-Za-z0-9_$]+>0\?"rtl":"ltr"/.test(text);
  const hasOldMajority =
    text.includes("rtlCount>ltrCount") ||
    /return ([A-Za-z0-9_$]+)>([A-Za-z0-9_$]+)\?"rtl":\2>\1\?"ltr":[A-Za-z0-9_$]+\?\?"ltr"/.test(
      text
    );
  const hasStaticOnly =
    /[A-Za-z0-9_$]+==="auto"&&[A-Za-z0-9_$]+==="static"&&\([A-Za-z0-9_$]+=\[\.\.\.[A-Za-z0-9_$]+,[A-Za-z0-9_$]+\]\)/.test(
      text
    );
  const hasBrokenHuman = text.includes("for(let ch of parts)");
  return hasAnyHebrew && !hasOldMajority && !hasStaticOnly && !hasBrokenHuman;
}

function patchBundle(original) {
  const applied = [];
  let text = original;
  try {
    for (const rule of REGEX_PATCHES) {
      text = applyRegexOnce(text, rule, applied);
    }
  } catch (error) {
    return { text: original, applied: [], supported: false, reason: error.message };
  }

  // Safety guard: ensure human message text renderer wasn't corrupted.
  const humanTextRe = /\.kind==="text"\?[A-Za-z0-9_$]+\.text:/;
  if (humanTextRe.test(original) && !humanTextRe.test(text)) {
    return {
      text: original,
      applied: [],
      supported: false,
      reason: "The message text would have been dropped.",
    };
  }

  if (!isDirectionReady(text)) {
    return {
      text: original,
      applied: [],
      supported: false,
      reason: "This Cursor bundle structure was not recognized.",
    };
  }

  return { text, applied, supported: true, reason: "" };
}

function pageBlock() {
  // Load rtl-page.js as an external 'self' script so workbench.html CSP
  // (script-src 'self' 'unsafe-eval' blob:) allows it without violations.
  return (
    START +
    "\n<style>" +
    CSS +
    "</style>\n<script src=\"./" +
    PAGE_SCRIPT_NAME +
    "\" defer></script>\n" +
    END +
    "\n"
  );
}

function injectHtml(html) {
  const stripped = html.replace(BLOCK_RE, "");
  if (!stripped.includes("</html>")) {
    throw new Error("workbench.html has no </html>");
  }
  return stripped.replace("</html>", pageBlock() + "</html>");
}

function checksum(data) {
  return crypto.createHash("sha256").update(data).digest("base64").replace(/=+$/, "");
}

function patchHtml(html) {
  const next = injectHtml(html);
  if (next === html) return { html, changed: false };
  return { html: next, changed: true };
}

function applyToTree(root, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const productPath = path.join(root, "product.json");
  const htmlPath = path.join(root, HTML_REL);
  const scriptPath = path.join(root, PAGE_SCRIPT_REL);
  const bundles = BUNDLE_RELS.map((rel) => path.join(root, rel)).filter((file) =>
    fs.existsSync(file)
  );

  if (!fs.existsSync(htmlPath)) {
    return {
      changed: false,
      supported: false,
      reason: "Cursor's workbench.html was not found.",
      applied: [],
      bundleStatus: {},
    };
  }

  const originals = new Map();
  const pending = [];
  const bundleStatus = {};

  // 1. External CSP-safe script next to workbench.html
  const existingScript = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, "utf8") : null;
  if (existingScript !== SCRIPT) {
    pending.push([scriptPath, Buffer.from(SCRIPT, "utf8"), PAGE_SCRIPT_NAME]);
  }

  // 2. Inject CSS + <script src="./hebrew-rtl.js" defer> into workbench.html
  const htmlResult = patchHtml(fs.readFileSync(htmlPath, "utf8"));
  if (htmlResult.changed) {
    pending.push([htmlPath, Buffer.from(htmlResult.html, "utf8"), "workbench.html"]);
  }

  // 3. Patch JS bundles (desktop, glass, anysphere-ui)
  for (const bundle of bundles) {
    const baseName = path.basename(bundle);
    const original = fs.readFileSync(bundle, "utf8");
    const result = patchBundle(original);
    bundleStatus[baseName] = {
      supported: result.supported,
      applied: result.applied,
      reason: result.reason,
    };
    if (!result.supported || result.text === original) continue;
    pending.push([bundle, Buffer.from(result.text, "utf8"), `${baseName} (${result.applied.join(", ")})`]);
  }

  // 4. Check if product.json checksums need updating (even if files were already patched)
  let productNext = null;
  if (fs.existsSync(productPath)) {
    let product = fs.readFileSync(productPath, "utf8");
    let productChanged = false;
    const pendingMap = new Map(pending.map(([file, data]) => [file, data]));

    for (const [key, relative] of Object.entries(CHECKSUM_KEYS)) {
      const file = path.join(root, relative);
      if (!fs.existsSync(file) && !pendingMap.has(file)) continue;
      if (!product.includes('"' + key + '"')) continue;
      const content = pendingMap.has(file) ? pendingMap.get(file) : fs.readFileSync(file);
      const digest = checksum(content);
      const pattern = new RegExp(
        '("' + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '":\\s*")[^"]+(")'
      );
      if (!pattern.test(product)) continue;
      const next = product.replace(pattern, "$1" + digest + "$2");
      if (next !== product) {
        product = next;
        productChanged = true;
      }
    }
    if (productChanged) {
      productNext = product;
    }
  }

  if (pending.length === 0 && productNext === null) {
    return { changed: false, supported: true, reason: "", applied: [], bundleStatus };
  }

  if (dryRun) {
    const applied = pending.map((item) => item[2]);
    if (productNext !== null) applied.push("checksums");
    return { changed: true, supported: true, reason: "", applied, bundleStatus, dryRun: true };
  }

  try {
    for (const [file] of pending) {
      originals.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
    }
    for (const [file, data] of pending) {
      fs.writeFileSync(file, data);
    }
    if (productNext !== null) {
      originals.set(productPath, fs.readFileSync(productPath));
      fs.writeFileSync(productPath, productNext, "utf8");
    }
  } catch (error) {
    for (const [file, data] of originals) {
      try {
        if (data === null) {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } else {
          fs.writeFileSync(file, data);
        }
      } catch (_rollbackErr) {
        // Best-effort rollback.
      }
    }
    return {
      changed: false,
      supported: true,
      reason: error.message,
      applied: [],
      bundleStatus,
    };
  }

  const applied = pending.map((item) => item[2]);
  if (productNext !== null) applied.push("checksums");

  return {
    changed: true,
    supported: true,
    reason: "",
    applied,
    bundleStatus,
  };
}

module.exports = {
  CSS,
  SCRIPT,
  REGEX_PATCHES,
  PAGE_SCRIPT_NAME,
  applyToTree,
  checksum,
  humanDir,
  injectHtml,
  isDirectionReady,
  patchBundle,
  patchHtml,
};

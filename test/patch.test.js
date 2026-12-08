const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const test = require("node:test");
const {
  PAGE_SCRIPT_NAME,
  SCRIPT,
  applyToTree,
  isDirectionReady,
  patchBundle,
  patchHtml,
} = require("../src/patch");
const { discoverAppRoots } = require("../src/auto-apply");

const DESKTOP_OLD = [
  'mode:t="streaming",dir:n,parseIncompleteMarkdown:i=!0',
  'n==="auto"&&t==="static"&&(Ge=[...Ge,HVf])',
  'function Bb_(e){return qQu.test(e)?"rtl":zQu.test(e)?"ltr":null}',
  'return r>i?"rtl":i>r?"ltr":n??"ltr"',
  '.replace(/(\\*{1,3}|_{1,3})/g,"").replace(/`[^`]*`/g,"")',
  't.type==="element"&&!xLs.has(t.tagName)?sWl(t):""',
  'k_("p",{dir:"auto",style:{margin:0,lineHeight:"inherit"},children:k_("span",{"data-lexical-text":"true",children:e.map((n,i)=>n.kind==="text"?n.text:chip)})})',
].join("\n");

// Simulated future Cursor 3.99 with completely different minified variable names
const FUTURE_DESKTOP = [
  'function Zz9(q){return ReA.test(q)?"rtl":ReB.test(q)?"ltr":null}',
  'el("p",{dir:"auto",style:{margin:0,lineHeight:"inherit"},children:el("span",{"data-lexical-text":"true",children:arr.map((it,ix)=>it.kind==="text"?it.text:chip)})})',
].join("\n");

const FUTURE_ANYSPHERE_UI = [
  'const B=({children:c,mode:m="streaming",dir:d,parseIncompleteMarkdown:p=!0})=>{',
  'd==="auto"&&m==="static"&&(pl=[...pl,dirPlg]);',
  'function detect(s){let t=s.replace(/(\\*{1,3}|_{1,3})/g,"").replace(/`[^`]*`/g,""),f,l=0,r=0;for(let ch of t){if(/[\\u0590-\\u05FF]/.test(ch)){f!=null||(f="rtl");r+=1;continue}/[a-zA-Z]/.test(ch)&&(f!=null||(f="ltr"),l+=1)}return r>l?"rtl":l>r?"ltr":f??"ltr"}',
  'function txt(n){return n.children.map(x=>x.type==="text"?x.value:x.type==="element"&&!skipSet.has(x.tagName)?txt(x):"").join("")}',
  "return {detect,txt};",
  "};",
].join("\n");

test("syntax check: rtl-page.js is valid JavaScript", () => {
  assert.doesNotThrow(() => new vm.Script(SCRIPT));
});

test("legacy desktop bundle becomes right-to-left for any Hebrew word", () => {
  const result = patchBundle(DESKTOP_OLD);
  assert.equal(result.supported, true);
  assert.equal(result.text.includes('rtlCount>0?"rtl"'), true);
  assert.equal(result.text.includes("rtlCount>ltrCount"), false);
  assert.equal(result.text.includes('return r>0?"rtl":"ltr"'), true);
  assert.equal(result.text.includes('.replace(/`[^`]*`/g,"")'), false);
  assert.equal(result.text.includes('n.kind==="text"?n.text:'), true);
  assert.equal(isDirectionReady(result.text), true);
});

test("future renamed Cursor bundles auto-adapt and execute with valid JS semantics", () => {
  const desktopRes = patchBundle(FUTURE_DESKTOP);
  assert.equal(desktopRes.supported, true);
  assert.deepEqual(
    desktopRes.applied.sort(),
    ["first-char-to-any-hebrew", "human-message-dir"].sort()
  );

  // Execute the patched desktop code in a VM to verify runtime behavior
  let capturedDir = null;
  const ctx = {
    el: (_tag, props) => {
      if (props && props.dir) capturedDir = props.dir;
      return props;
    },
    arr: [
      { kind: "text", text: "Check this table " },
      { kind: "chip", label: "daily_user" },
      { kind: "text", text: " בבקשה" },
    ],
    chip: "CHIP",
  };
  vm.runInNewContext(desktopRes.text + "\n;globalThis.__fn = Zz9;", ctx);
  assert.equal(capturedDir, "rtl");
  assert.equal(ctx.__fn("hello שלום world"), "rtl");
  assert.equal(ctx.__fn("only english text"), "ltr");
  assert.equal(ctx.__fn("12345"), null);

  // Verify English-only human message stays LTR
  ctx.arr = [{ kind: "text", text: "Only English message" }];
  capturedDir = null;
  vm.runInNewContext(desktopRes.text, ctx);
  assert.equal(capturedDir, "ltr");

  // Patch & execute future anysphere-ui bundle
  const uiRes = patchBundle(FUTURE_ANYSPHERE_UI);
  assert.equal(uiRes.supported, true);
  assert.equal(uiRes.applied.length, 5);
  assert.equal(uiRes.text.includes('dir:d="auto"'), true);
  assert.equal(uiRes.text.includes('m==="static"'), false);

  const uiCtx = { pl: [], dirPlg: {}, skipSet: new Set(["code", "pre"]) };
  vm.runInNewContext(uiRes.text + "\n;globalThis.__res = B({children: ''});", uiCtx);
  assert.equal(uiCtx.__res.detect("Please check `שלום` in SQL"), "rtl");
  assert.equal(uiCtx.__res.detect("Please check `hello` in SQL"), "ltr");
  assert.equal(
    uiCtx.__res.txt({
      children: [
        { type: "text", value: "Run " },
        { type: "element", tagName: "code", children: [{ type: "text", value: "שלום" }] },
      ],
    }),
    "Run שלום"
  );
});

test("patching twice is a no-op (idempotent)", () => {
  const once = patchBundle(FUTURE_ANYSPHERE_UI);
  const twice = patchBundle(once.text);
  assert.equal(twice.supported, true);
  assert.equal(twice.text, once.text);
  assert.deepEqual(twice.applied, []);
});

test("unknown bundle is left untouched", () => {
  const result = patchBundle("function notCursor(){return 1}");
  assert.equal(result.supported, false);
  assert.equal(result.text, "function notCursor(){return 1}");
});

test("HTML injection uses external CSP-safe script and removes old inline script", () => {
  const oldHtml =
    "<html><body></body>\n<!-- hebrew-rtl-start -->\n<style>old</style>\n<script>alert(1)</script>\n<!-- hebrew-rtl-end -->\n</html>";
  const first = patchHtml(oldHtml);
  assert.equal(first.changed, true);
  assert.equal(first.html.includes(`<script src="./${PAGE_SCRIPT_NAME}" defer></script>`), true);
  assert.equal(first.html.includes("<script>alert(1)</script>"), false);
  assert.equal(/<script>[\s\S]+<\/script>/.test(first.html), false);
  const second = patchHtml(first.html);
  assert.equal(second.changed, false);
});

test("DOM simulation of rtl-page.js sets RTL/LTR accurately and protects code blocks", () => {
  // Minimal DOM implementation to run rtl-page.js end-to-end
  class FakeEl {
    constructor(tag, attrs = {}, text = "") {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
      this.children = [];
      this.parentElement = null;
      if (text) this.appendChild({ nodeType: 3, nodeValue: text, parentElement: this });
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    get firstElementChild() {
      return this.children.find((c) => c.nodeType === 1) || null;
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const sibs = this.parentElement.children;
      const idx = sibs.indexOf(this);
      for (let i = idx + 1; i < sibs.length; i++) {
        if (sibs[i].nodeType === 1) return sibs[i];
      }
      return null;
    }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    matches(sel) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (s.startsWith(".")) {
          const cls = (this.attrs.class || "").split(/\s+/);
          return cls.includes(s.slice(1));
        }
        if (s.startsWith("[") && s.endsWith("]")) {
          const inner = s.slice(1, -1);
          if (inner.includes("=")) {
            const [k, v] = inner.split("=");
            return this.getAttribute(k) === v.replace(/['"]/g, "");
          }
          return this.getAttribute(inner) !== null;
        }
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.nodeType === 1) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
  }

  const body = new FakeEl("body");
  const root = body.appendChild(new FakeEl("div", { class: "markdown-root" }));
  const pHeb = root.appendChild(new FakeEl("p", {}, "בדיקה בעברית"));
  const pEng = root.appendChild(new FakeEl("p", {}, "English only paragraph"));
  const pMix = root.appendChild(new FakeEl("p", {}, "Run this query בבקשה now"));
  const pInlineCode = root.appendChild(new FakeEl("p"));
  pInlineCode.appendChild({ nodeType: 3, nodeValue: "הקובץ ", parentElement: pInlineCode });
  const inlineCode = pInlineCode.appendChild(new FakeEl("code", {}, "workbench.html"));
  const pre = root.appendChild(new FakeEl("pre"));
  const codeBlock = pre.appendChild(new FakeEl("code"));
  const codeLineDiv = codeBlock.appendChild(new FakeEl("div", { class: "line" }, "// הערה בעברית"));
  const btn = root.appendChild(new FakeEl("button", {}, "העתק"));

  let observerCb = null;
  const rafQueue = [];

  const ctx = {
    window: {},
    Set,
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    requestAnimationFrame: (fn) => rafQueue.push(fn),
    MutationObserver: class {
      constructor(cb) {
        observerCb = cb;
      }
      observe() {}
    },
    document: {
      body,
      querySelectorAll: (sel) => body.querySelectorAll(sel),
      addEventListener: () => {},
      createTreeWalker: (el, _what, filter) => {
        const textNodes = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.nodeType === 3) {
              if (filter.acceptNode(c) === 1) textNodes.push(c);
            } else if (c.nodeType === 1) {
              walk(c);
            }
          }
        };
        walk(el);
        let idx = -1;
        return {
          get currentNode() {
            return textNodes[idx];
          },
          nextNode() {
            idx += 1;
            return idx < textNodes.length;
          },
        };
      },
    },
  };
  ctx.window = ctx;

  vm.runInNewContext(SCRIPT, ctx);

  assert.equal(pHeb.getAttribute("dir"), "rtl");
  assert.equal(pEng.getAttribute("dir"), "ltr");
  assert.equal(pMix.getAttribute("dir"), "rtl");
  assert.equal(pInlineCode.getAttribute("dir"), "rtl");
  assert.equal(inlineCode.getAttribute("dir"), "ltr");
  assert.equal(pre.getAttribute("dir"), "ltr");
  assert.equal(codeBlock.getAttribute("dir"), "ltr");
  // Inner div inside <pre><code> must NOT be flipped to RTL!
  assert.equal(codeLineDiv.getAttribute("dir"), null);
  // Button must NOT be flipped
  assert.equal(btn.getAttribute("dir"), null);

  // Simulate streaming new Hebrew paragraph via MutationObserver
  const streamed = root.appendChild(new FakeEl("p", {}, "תשובה בזמן אמת"));
  observerCb([{ target: streamed }, { target: streamed }]);
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(streamed.getAttribute("dir"), "rtl");
});

test("applyToTree writes external script, patches all 3 bundles, updates checksums, and is idempotent", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hebrew-rtl-"));
  const htmlPath = path.join(root, "out/vs/code/electron-sandbox/workbench/workbench.html");
  const scriptPath = path.join(root, "out/vs/code/electron-sandbox/workbench", PAGE_SCRIPT_NAME);
  const desktopPath = path.join(root, "out/vs/workbench/workbench.desktop.main.js");
  const uiPath = path.join(root, "out/vs/workbench/workbench.anysphere-ui.js");

  fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
  fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
  fs.writeFileSync(htmlPath, "<html><body></body>\n</html>");
  fs.writeFileSync(desktopPath, FUTURE_DESKTOP);
  fs.writeFileSync(uiPath, FUTURE_ANYSPHERE_UI);
  fs.writeFileSync(
    path.join(root, "product.json"),
    JSON.stringify({
      checksums: {
        "vs/code/electron-sandbox/workbench/workbench.html": "old",
        "vs/workbench/workbench.desktop.main.js": "old",
      },
    })
  );

  const first = applyToTree(root);
  assert.equal(first.supported, true);
  assert.equal(first.changed, true);
  assert.equal(fs.existsSync(scriptPath), true);
  const html = fs.readFileSync(htmlPath, "utf8");
  assert.equal(html.includes(`<script src="./${PAGE_SCRIPT_NAME}" defer></script>`), true);

  const product = JSON.parse(fs.readFileSync(path.join(root, "product.json"), "utf8"));
  assert.notEqual(product.checksums["vs/code/electron-sandbox/workbench/workbench.html"], "old");
  assert.notEqual(product.checksums["vs/workbench/workbench.desktop.main.js"], "old");

  const second = applyToTree(root);
  assert.equal(second.changed, false);
  assert.equal(second.supported, true);
});

test("dry-run against installed Cursor / Grok Build succeeds with zero errors", () => {
  const roots = discoverAppRoots();
  assert.ok(roots.length >= 1, "Expected at least one installed Cursor / Grok Build app");
  for (const { appRoot } of roots) {
    const res = applyToTree(appRoot, { dryRun: true });
    assert.equal(res.supported, true);
    assert.equal(res.reason, "");
    for (const [bundle, status] of Object.entries(res.bundleStatus)) {
      assert.equal(status.supported, true, `Bundle ${bundle} failed: ${status.reason}`);
    }
  }
});

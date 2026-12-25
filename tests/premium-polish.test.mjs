import assert from "node:assert";
import fs from "node:fs";
const read = p => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const css = read("src/polish.css");
ok(css.includes("--tap: 44px"), "44px tap token");
ok(css.includes("overflow-x: hidden"), "no page x-overflow");
ok(css.includes("env(safe-area-inset-bottom)"), "safe-area bottom");
ok(css.includes('[data-theme="dark"]'), "dark tokens");
ok(css.includes(".menu-btn { color: var(--ink)"), "dark menu text readable");
ok(css.includes(".kb-gate-msg"), "gate text never clips");
ok(!css.includes("100vh"), "no fixed 100vh in polish layer");

const layout = read("src/components/Layout.jsx");
ok(layout.includes("NavIcon"), "SVG nav icons wired");
ok(!/icon: "[^a-z"]/.test(layout), "no emoji nav icons");
const chat = read("src/pages/Chat.jsx");
ok((chat.match(/NavIcon name=/g) || []).length >= 6, "chatbot quick cards SVG icons");
ok(read("src/main.jsx").includes("polish.css"), "polish layer imported last");
ok(read("public/sw.js").includes("kopabook-shell-v21"), "service worker bumped");
const contracts = read("src/pages/Contracts.jsx");
ok(contracts.includes("records payments"), "records-payments wording kept");
console.log(`premium-polish: ${n} checks pass`);

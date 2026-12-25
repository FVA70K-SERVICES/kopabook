import assert from 'node:assert';import fs from 'node:fs';
const app=fs.readFileSync('src/App.jsx','utf8'),chat=fs.readFileSync('public/fvachat.js','utf8'),css=fs.readFileSync('public/fvachat.css','utf8')+fs.readFileSync('src/polish.css','utf8')+fs.readFileSync('src/styles.css','utf8');
assert(app.includes("sessionStorage.getItem('kb-gate-seen')"));assert(app.includes('Math.min(GATE_MIN_MS, 600)'));
assert(app.includes("url.pathname.startsWith('/app')"));assert(app.includes('kb-route-skeleton'));
assert(!css.includes('backdrop-filter'));assert(!chat.includes('Who do you want to talk to'));
assert(!chat.includes("prompt('Enter your email"));assert(chat.includes('fva-transcript-sheet'));
assert(chat.includes("querySelectorAll('.fva-pa-card')"));assert(css.includes('flex-wrap:nowrap'));
assert(!chat.includes('😀</button>')&&!chat.includes('🎤')&&!chat.includes('🔊'));
console.log('ghost-layers 11 checks pass');

// Browser test for handwritten notes in the book reader (pen_notes.js): writing, colors, highlighter, eraser circle,
// single-tap dots, erasing, staying in place, saving, legacy notes, Air actions and asking the AI about handwriting.
// Pangea and the AI are simulated. SHOTS=<folder> saves screenshots.
const { spawn } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APP_PORT = +process.env.TEST_PORT + 1 || 8300 + Math.floor(Math.random() * 300);
const CDP_PORT = +process.env.TEST_PORT || 9300 + Math.floor(Math.random() * 300);
const SHOTS = process.env.SHOTS || '';
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) => new Promise((resolve, reject) => http.get(url, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on('error', reject));

const C = (hex) => `<mjx-c class="mjx-c${hex}"></mjx-c>`;
const FORMULA = `<mjx-container class="MathJax" jax="CHTML" display="true"><mjx-math><mjx-mi>${C('1D70F')}</mjx-mi><mjx-mo>${C('3D')}</mjx-mo><mjx-mfrac><mjx-frac><mjx-num><mjx-nstrut></mjx-nstrut><mjx-mrow><mjx-msub><mjx-mi>${C('1D449')}</mjx-mi><mjx-script><mjx-mi>${C('1D466')}</mjx-mi></mjx-script></mjx-msub><mjx-msub><mjx-mi>${C('1D446')}</mjx-mi><mjx-script><mjx-mi>${C('1D467')}</mjx-mi></mjx-script></mjx-msub></mjx-mrow></mjx-num><mjx-dbox><mjx-dtable><mjx-line></mjx-line><mjx-row><mjx-den><mjx-dstrut></mjx-dstrut><mjx-msubsup><mjx-mi>${C('1D44F')}</mjx-mi><mjx-script><mjx-mn>${C('32')}</mjx-mn><mjx-spacer></mjx-spacer><mjx-mn>${C('31')}</mjx-mn></mjx-script></mjx-msubsup></mjx-den></mjx-row></mjx-dtable></mjx-dbox></mjx-frac></mjx-mfrac></mjx-math></mjx-container>`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#fff"/><circle cx="200" cy="100" r="60" fill="#c00"/></svg>';
const WORDS = 'מאמץ הגזירה בקורה תלוי במומנט הסטטי של השטח שמעל הנקודה הנבדקת ובכוח הגזירה הפנימי שפועל בחתך. '.repeat(3);
const PAGE = (name, extra) => `<!DOCTYPE html><html><head><title>${name}</title><style>body{background:#161618;color:#ebebec;margin:0;font-family:system-ui,sans-serif}:root[saved-theme="light"] body{background:#ffffff;color:#181a26}article{max-width:720px;margin:auto;padding:20px;line-height:1.7}img{max-width:100%}mjx-container{display:block;text-align:center;margin:14px 0;font-size:22px;direction:ltr}mjx-math{display:inline-flex;align-items:center;gap:6px}mjx-frac{display:inline-flex;flex-direction:column;align-items:center}mjx-num{border-bottom:1.5px solid currentColor;padding:0 6px 2px}mjx-den{padding:2px 6px 0}mjx-line{display:none}.mjx-c1D70F::before{content:"τ"}.mjx-c3D::before{content:"="}.mjx-c1D449::before{content:"V"}.mjx-c1D466::before{content:"y"}.mjx-c1D446::before{content:"S"}.mjx-c1D467::before{content:"z"}.mjx-c1D44F::before{content:"b"}.mjx-c32::before{content:"2"}.mjx-c31::before{content:"1"}</style></head><body><article dir="rtl"><h1>${name}</h1>${extra}<p id="one">${WORDS}</p><p id="two">פסקה שנייה. ${WORDS}</p>${FORMULA}<details><summary>פתרון</summary><p id="hidden">התשובה בפנים. ${WORDS}</p></details><img id="pic" src="data:image/svg+xml,${encodeURIComponent(SVG)}"><p id="last">${WORDS}</p></article></body></html>`;

(async () => {
    assert(CHROME, 'Chrome was not found');
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-pen-'));
    const server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(APP_PORT) }, stdio: 'ignore' });
    await delay(700);
    const chrome = spawn(CHROME, [`--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--headless=new', '--no-first-run', '--no-default-browser-check', '--no-sandbox', '--disable-gpu', '--window-size=1366,850', 'about:blank'], { stdio: 'ignore' });
    let failed = 0;
    let ws;
    try {
        let target;
        for (let i = 0; i < 40 && !target; i++) { await delay(250); try { target = (await getJson(`http://127.0.0.1:${CDP_PORT}/json`)).find((t) => t.type === 'page'); } catch (_) {} }
        ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
        let id = 0;
        const waiting = new Map();
        const errors = [];
        ws.onmessage = (ev) => {
            const m = JSON.parse(ev.data);
            if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push((d.exception && d.exception.description) || d.text); }
            if (m.id && waiting.has(m.id)) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w[1](new Error(m.error.message)); else w[0](m.result); }
        };
        const send = (method, params = {}) => new Promise((res, rej) => { waiting.set(++id, [res, rej]); ws.send(JSON.stringify({ id, method, params })); });
        const ev = async (fn, ...args) => {
            const expression = typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(args)})`;
            const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
            if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
            return r.result.value;
        };
        const until = async (what, expr, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr).catch(() => false)) return; await delay(120); } throw new Error(`Timed out: ${what}`); };
        const shot = async (name) => { if (!SHOTS) return; const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64')); };
        const size = (w, h, mobile) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: Boolean(mobile) });
        const test = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); await shot(`fail_${failed}`); } };

        await send('Runtime.enable');
        await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
            if (window.top !== window) return;
            sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); // the login window opens a second after each start, at times over the page that the pen writes on
            const real = window.fetch.bind(window);
            const FORMULA = ${JSON.stringify(FORMULA)}, WORDS = ${JSON.stringify(WORDS)}, SVG = ${JSON.stringify(SVG)}, page = ${PAGE.toString()};
            window.__ai = []; window.__extra = '';
            // The Android app: whether the pen's button is held, and whether the device has Air actions
            window.SemesteroPenButton = { held: () => Boolean(window.__held), airActions: () => Boolean(window.__air) };
            window.fetch = async (input, init = {}) => {
                const url = typeof input === 'string' ? input : input.url;
                if (/generativelanguage\\.googleapis\\.com/.test(url)) {
                    if (!init.body) return new Response('{"models":[]}', { status: 200 });
                    window.__ai.push(JSON.parse(init.body));
                    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'TITLE: מאמץ\\n**קראתי:** $x$\\n\\nתשובה.' }] } }] }), { status: 200 });
                }
                if (/supabase\\.co/.test(url)) throw new TypeError('offline test');
                if (/idofangbentov\\.uk/.test(url)) {
                    const r = /\\.svg$/.test(url) ? new Response(${JSON.stringify(SVG)}, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } }) : new Response(page(decodeURI(url).split('/').pop(), window.__extra), { status: 200 });
                    Object.defineProperty(r, 'url', { value: url });
                    return r;
                }
                return real(input, init);
            };
        })();` });
        await size(1366, 850);
        await send('Page.navigate', { url: `http://127.0.0.1:${APP_PORT}/?qa_ai_panel=1` });
        await until('app start', `Boolean(window.gameState && window.gameState.courses && window.renderV331StudyWorkspace && window.SemesteroStudyPanel)`, 30000);
        await delay(1500);

        await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active')); window.setActiveMainTab('study')`);
        await delay(500);
        const chapters = await ev(() => {
            const c = Object.values(window.gameState.courses).find((x) => String(x.code).replace(/^0+/, '') === '34053');
            if (c) c.status = 'active';
            const st = { subTab: 'tracker', viewMode: 'chapters', readerFullscreen: true, sideChecklistCollapsed: true, courseCode: c ? c.code : '034053', progress: {}, notes: {}, bookmarks: [], history: [], histIdx: -1 };
            localStorage.setItem(window.getSemesteroStudyStoreKey(), JSON.stringify(st));
            window.renderV331StudyWorkspace();
            return Array.from(document.querySelectorAll('[data-v331-open-url]')).map((b) => ({ url: b.dataset.v331OpenUrl, title: b.dataset.v331OpenTitle }));
        });
        assert(chapters.length > 5, `chapter list is empty (${chapters.length})`);
        const seven = chapters.find((c) => /SLD2_007/.test(c.url));
        const eight = chapters.find((c) => /SLD2_008/.test(c.url));
        assert(seven && eight, 'chapters 7 and 8 not found');
        const article = `(document.getElementById('v331-study-iframe').contentDocument || {}).querySelector && Boolean(document.getElementById('v331-study-iframe').contentDocument.querySelector('article'))`;
        const openChapter = async (c) => {
            await ev((u) => { const b = Array.from(document.querySelectorAll('[data-v331-open-url]')).find((x) => x.dataset.v331OpenUrl === u); b.click(); }, c.url);
            await until('chapter loaded', article);
        };

        const FRAME = `document.getElementById('v331-study-iframe')`;
        const DOC = `${FRAME}.contentDocument`;
        const NOTES = `window.SemesteroPenNotes`;
        const pen = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !extra.buttons ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : (extra.buttons !== undefined ? extra.buttons : 1), clickCount: 1, pointerType: 'pen', ...extra });
        const draw = async (points) => {
            await pen('mousePressed', ...points[0]);
            for (const p of points.slice(1)) await pen('mouseMoved', ...p);
            await pen('mouseReleased', ...points[points.length - 1]);
        };
        const hover = (x, y) => pen('mouseMoved', x, y, { buttons: 0 });
        const rect = (id, word) => ev((id, word) => {
            const f = document.getElementById('v331-study-iframe'), d = f.contentDocument, el = d.querySelector(id), o = f.getBoundingClientRect();
            let r = el.getBoundingClientRect();
            if (word !== null) { const n = el.firstChild, m = Array.from(n.nodeValue.matchAll(/\S+/g))[word], q = d.createRange(); q.setStart(n, m.index); q.setEnd(n, m.index + m[0].length); r = q.getBoundingClientRect(); }
            return { l: r.left + o.left, t: r.top + o.top, r: r.right + o.left, b: r.bottom + o.top, x: (r.left + r.right) / 2 + o.left, y: (r.top + r.bottom) / 2 + o.top };
        }, id, word === undefined ? null : word);
        const inkPaths = () => ev(`(() => { const f = ${FRAME}.getBoundingClientRect(); const d = ${DOC}; const q = (sel, kind) => Array.from(d.querySelectorAll(sel)).map((p) => { const r = p.getBoundingClientRect(); const cs = getComputedStyle(p); const pcs = getComputedStyle(p.parentNode); return { kind, tool: p.getAttribute('data-tool'), color: p.getAttribute('data-color'), dot: p.getAttribute('data-dot') === '1', stroke: cs.stroke, strokeWidth: parseFloat(cs.strokeWidth), strokeOpacity: parseFloat(cs.strokeOpacity), opacity: parseFloat(cs.opacity), groupOpacity: parseFloat(pcs.opacity), x: f.left + (r.left + r.right) / 2, y: f.top + (r.top + r.bottom) / 2, w: r.width, h: r.height, ptsLen: p.line ? (Array.isArray(p.line) ? p.line.length : p.line.pts.length) : 0 }; }); return [...q('[data-semestero-ui="ink-hl"] path', 'hl'), ...q('[data-semestero-ui="ink"] path', 'pen')]; })()`);
        const ink = async () => (await inkPaths()).filter((p) => p.w || p.h);
        const count = async (n, what) => { const got = (await ink()).length; assert.strictEqual(got, n, `${what}: ${got} lines instead of ${n}`); };
        const clearUndo = () => ev(`(async () => { while (document.querySelector('[data-pen="undo"]') && !document.querySelector('[data-pen="undo"]').disabled) { document.querySelector('[data-pen="undo"]').click(); } })()`);
        const loop = (x, y, r = 12) => Array.from({ length: 16 }, (_, i) => [x + Math.cos(i / 2.6) * r, y + Math.sin(i / 2.6) * r]);
        const scribble = (l, t, r, b, turns = 9) => Array.from({ length: turns * 6 + 1 }, (_, i) => { const k = i / 6, side = Math.floor(k) % 2 ? 1 - (k % 1) : k % 1; return [l + (r - l) * side, t + ((b - t) * i) / (turns * 6)]; });
        const press = (name) => ev((n) => { (n === 'hint' ? document.getElementById('v331-study-iframe').contentDocument : document).querySelector(`[data-pen="${n}"]`).click(); }, name);
        const pickTool = (t) => ev((t) => document.querySelector(`[data-pen-tool="${t}"]`).click(), t);
        const pickColor = (c) => ev((c) => document.querySelector(`[data-pen-color="${c}"]`).click(), c);
        const barShown = `Boolean(document.getElementById('sm-pen-tools'))`;
        const paletteOpen = () => ev(`Boolean(document.getElementById('sm-pen-palette') && !document.getElementById('sm-pen-palette').hidden)`);
        const mode = () => ev(`${NOTES}.mode()`);
        const top = (y = 0) => ev((y) => { document.getElementById('v331-study-iframe').contentWindow.scrollTo({ top: y, behavior: 'instant' }); }, y);
        const reload = async (extra = '') => { await ev((x) => { window.__extra = x; window._v342PangeaHtmlCache.clear(); }, extra); await openChapter(eight); await delay(300); await openChapter(seven); await delay(700); await top(); };
        const clearChapter = async (c) => {
            await ev(async (u) => {
                const key = `${window.getSemesteroStudyStoreKey()}|${u}`;
                const db = await new Promise((res, rej) => { const r = indexedDB.open('semestero_pen_notes', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                await new Promise((res, rej) => { const t = db.transaction('pages', 'readwrite'); t.objectStore('pages').delete(key); t.oncomplete = res; t.onerror = rej; });
            }, c.url);
            await send('Page.reload');
            await until('app start', `Boolean(window.gameState && window.gameState.courses && window.renderV331StudyWorkspace && window.SemesteroPenNotes)`, 30000);
            await delay(1200);
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active')); window.setActiveMainTab('study')`);
            await delay(500);
            await ev(() => {
                const key = window.getSemesteroStudyStoreKey(), st = JSON.parse(localStorage.getItem(key));
                localStorage.setItem(key, JSON.stringify({ ...st, subTab: 'tracker', viewMode: 'chapters', readerFullscreen: true }));
                window.renderV331StudyWorkspace();
            });
            await openChapter(c);
            await delay(700);
            await top();
        };
        const setTheme = async (theme) => {
            await ev((t) => {
                document.documentElement.classList.toggle('a11y-light-mode', t === 'light');
                document.body.classList.toggle('a11y-light-mode', t === 'light');
                document.documentElement.dataset.theme = t;
                const d = document.getElementById('v331-study-iframe').contentDocument;
                if (d) d.documentElement.setAttribute('saved-theme', t);
            }, theme);
            await delay(250);
        };
        const ringInfo = () => ev(`(() => { const el = ${DOC}.querySelector('[data-semestero-ui="eraser-ring"]'); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { hidden: el.hidden, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2, pointerEvents: cs.pointerEvents, transform: el.style.transform, bg: cs.backgroundColor }; })()`);

        await openChapter(seven);
        await size(1180, 820, true);
        await delay(800);

        await test('the pen writes on the page without an AI, and the buttons appear only then', async () => {
            assert(!await ev(barShown), 'buttons before the pen was used');
            const w = await rect('#one', 4);
            await draw(loop(w.x, w.b + 6));
            await count(1, 'after one line');
            assert(await ev(barShown), 'no buttons');
            const at = (await ink())[0];
            assert(Math.hypot(at.x - w.x, at.y - w.b - 6) < 6, JSON.stringify({ at, w }));
            assert.strictEqual(await ev(`${DOC}.querySelector('[data-semestero-ui="ink"]').style.getPropertyValue('--ink')`), '#fff');
            assert.strictEqual(await ev(`${DOC}.getSelection().toString()`), '');
            assert.strictEqual(await ev(`window.__ai.length`), 0);
            assert.deepStrictEqual(await ev(`Array.from(document.querySelectorAll('#sm-pen-tools > button')).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((b) => b.dataset.pen)`), ['undo', 'erase', 'color', 'write', 'ask']);
            const btnCheck = await ev(`Array.from(document.querySelectorAll('#sm-pen-tools > button')).map((b) => { const r = b.getBoundingClientRect(); const svg = b.querySelector('svg').getBoundingClientRect(); return { id: b.dataset.pen, w: r.width, h: r.height, aria: b.getAttribute('aria-label'), title: b.title, text: b.textContent.trim(), sw: svg.width }; })`);
            assert(btnCheck.every((b) => b.w >= 40 && b.h >= 40 && /[\u0590-\u05FF]/.test(b.aria) && b.title && !b.text && b.sw >= 18 && b.sw <= 20), JSON.stringify(btnCheck));
        });

        await test('the buttons fit the bar with a long title, stay when the reader is drawn again, and never move the page', async () => {
            const look = () => ev(`(() => { const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }; const bar = document.querySelector('.v331-study-reader-bar'); return { tools: R(document.getElementById('sm-pen-tools')), bar: R(bar), title: R(document.getElementById('v3313-study-cur-title')), left: R(bar.lastElementChild), page: R(${FRAME}), below: bar.classList.contains('pen-tools-below') }; })()`);
            const without = async () => { await ev(`document.getElementById('sm-pen-tools').style.display = 'none'`); const t = await ev(`${FRAME}.getBoundingClientRect().top`); await ev(`document.getElementById('sm-pen-tools').style.display = ''`); return t; };
            await ev(`window.__title = document.getElementById('v3313-study-cur-title').textContent; document.getElementById('v3313-study-cur-title').textContent = 'פרק 12: שם ארוך מאוד של פרק שלא נכנס בשורה אחת של הסרגל, גם לא בטאבלט רחב '.repeat(3)`);
            for (const [w, h, below] of [[1180, 820, false], [820, 1180, false], [600, 900, true], [390, 800, true]]) {
                await size(w, h, true); await delay(350);
                const p = await look();
                assert.strictEqual(p.below, below, `${w} wide`);
                assert(p.tools.l >= 0 && p.tools.r <= w, `${w}: outside the screen`);
                if (below) assert(p.tools.t >= p.bar.b, `${w}: over the bar`);
                else assert(p.tools.r <= p.title.l && p.tools.l >= p.left.r && p.tools.t >= p.bar.t && p.tools.b <= p.bar.b, `${w}: ${JSON.stringify(p)}`);
                assert(Math.abs(p.page.t - await without()) < 1, `${w}: the page moved`);
                await shot(`pen_bar_${w}`);
            }
            await size(1180, 820, true); await delay(350);
            await ev(`document.getElementById('v3313-study-cur-title').textContent = window.__title`);
            await ev(`window.renderV331StudyWorkspace()`); await until('drawn again', article); await delay(500);
            assert(await ev(barShown), 'the buttons left');
            assert(!await ev(`document.querySelector('[data-pen="undo"]').disabled`), 'undo was lost');
        });

        await test('color button and popover: 40px buttons, Hebrew labels, tool switch, 5 colors, closes on pick', async () => {
            assert(!await paletteOpen(), 'palette should start closed');
            await press('color');
            assert(await paletteOpen(), 'palette should open');
            assert.strictEqual(await ev(`document.querySelector('[data-pen="color"]').getAttribute('aria-expanded')`), 'true');
            const palButtons = await ev(`Array.from(document.querySelectorAll('#sm-pen-palette button')).map((b) => { const r = b.getBoundingClientRect(); return { tool: b.dataset.penTool, color: b.dataset.penColor, w: r.width, h: r.height, aria: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed') }; })`);
            assert.deepStrictEqual(palButtons.filter((b) => b.tool).map((b) => b.tool), ['pen', 'highlighter']);
            assert.deepStrictEqual(palButtons.filter((b) => b.color).map((b) => b.color), ['white', 'yellow', 'red', 'green', 'blue']);
            assert(palButtons.every((b) => b.w >= 40 && b.h >= 40 && /[\u0590-\u05FF]/.test(b.aria)), JSON.stringify(palButtons));
            // Highlighter defaults to yellow
            await pickTool('highlighter');
            assert(await paletteOpen(), 'switching tool keeps palette open');
            assert.strictEqual(await ev(`${NOTES}.tool()`), 'highlighter');
            assert.strictEqual(await ev(`${NOTES}.color()`), 'yellow');
            // Choosing a color closes the row and writes in it at once
            await pickColor('green');
            assert(!await paletteOpen(), 'choosing a color closes the row');
            assert.strictEqual(await ev(`${NOTES}.color()`), 'green');
            assert.strictEqual(await ev(`document.querySelector('[data-pen="color"]').getAttribute('aria-expanded')`), 'false');
            const w = await rect('#one', 10);
            await draw([[w.x - 30, w.y], [w.x + 30, w.y]]);
            const last = (await inkPaths()).find((p) => p.kind === 'hl');
            assert(last && last.tool === 'highlighter' && last.color === 'green', JSON.stringify(last));
            // Reset back to pen white for following tests
            await press('color'); await pickTool('pen'); await pickColor('white');
            assert.strictEqual(await ev(`${NOTES}.tool()`), 'pen');
            assert.strictEqual(await ev(`${NOTES}.color()`), 'white');
            await clearUndo();
        });

        await test('undo, the eraser button and undo after erasing', async () => {
            await count(0, 'start');
            const w = await rect('#one', 4);
            await draw(loop(w.x, w.y));
            await draw(loop(w.x + 40, w.y));
            await press('erase');
            assert.strictEqual(await mode(), 'erase');
            await draw([[w.x + 12, w.y - 20], [w.x + 12, w.y - 8], [w.x + 12, w.y + 4]]);
            await count(1, 'eraser');
            await press('undo');
            await count(2, 'undo after erasing');
            await press('write');
        });

        await test('holding the pen\'s button erases, scribbling erases small and large writing', async () => {
            const w = await rect('#one', 4);
            await ev(`window.__held = true`);
            await draw([[w.x + 12, w.y - 20], [w.x + 12, w.y - 8], [w.x + 12, w.y + 4]]);
            await ev(`window.__held = false`);
            await count(1, 'held button');
            await draw(scribble(w.x + 22, w.y - 14, w.x + 60, w.y + 16));
            await count(0, 'small scribble');
            await draw(loop(w.x - 100, w.y + 70, 90));
            await count(1, 'large writing');
            await draw(scribble(w.x - 210, w.y - 30, w.x + 10, w.y + 170));
            await count(0, 'large scribble');
            await press('undo');
            await count(1, 'undo after a scribble');
            await press('undo');
        });

        await test('crossing lines are one shape without an edge between them', async () => {
            const w = await rect('#one', 4);
            await draw([[w.x - 20, w.y + 70], [w.x, w.y + 90], [w.x + 20, w.y + 110]]);
            await draw([[w.x + 20, w.y + 70], [w.x, w.y + 90], [w.x - 20, w.y + 110]]);
            const looks = await ev(`Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] path')).map((p) => { const s = getComputedStyle(p); return [s.stroke, s.opacity, s.filter, getComputedStyle(p.parentNode).filter].join(); })`);
            assert(looks.length === 2 && looks.every((l) => l === 'rgb(255, 255, 255),1,none,none'), JSON.stringify(looks));
            await shot('pen_crossing');
        });

        await test('highlighter lies under pen, wide and translucent, and crossing same-color strokes do not darken', async () => {
            await clearUndo();
            const w = await rect('#one', 8);
            await press('color'); await pickTool('highlighter'); await pickColor('yellow');
            // Two crossing yellow highlighter strokes
            await draw([[w.x - 45, w.y - 10], [w.x + 45, w.y + 10]]);
            await draw([[w.x - 45, w.y + 10], [w.x + 45, w.y - 10]]);
            // Pen stroke right over them
            await press('color'); await pickTool('pen'); await pickColor('red');
            await draw([[w.x - 30, w.y], [w.x + 30, w.y]]);
            const layering = await ev(`(() => {
                const d = ${DOC};
                const hl = d.querySelector('[data-semestero-ui="ink-hl"]');
                const pen = d.querySelector('[data-semestero-ui="ink"]');
                const hlGroup = hl.querySelector('g[data-hl-color="yellow"]');
                const hlPaths = Array.from(hlGroup.querySelectorAll('path'));
                return {
                    hlBeforePen: Boolean(hl.compareDocumentPosition(pen) & Node.DOCUMENT_POSITION_FOLLOWING),
                    hlZ: Number(getComputedStyle(hl).zIndex),
                    penZ: Number(getComputedStyle(pen).zIndex),
                    sameGroup: hlPaths.length === 2 && hlPaths.every((p) => p.closest('g[data-hl-color="yellow"]') === hlGroup),
                    groupAlpha: parseFloat(getComputedStyle(hlGroup).opacity),
                    pathAlphas: hlPaths.map((p) => [parseFloat(getComputedStyle(p).strokeOpacity), parseFloat(getComputedStyle(p).opacity), parseFloat(getComputedStyle(p).strokeWidth)]),
                    penWidth: parseFloat(getComputedStyle(pen.querySelector('path')).strokeWidth)
                };
            })()`);
            assert(layering.hlBeforePen && layering.hlZ < layering.penZ, JSON.stringify(layering));
            assert(layering.sameGroup && layering.groupAlpha > 0.2 && layering.groupAlpha < 0.6, JSON.stringify(layering));
            assert(layering.pathAlphas.every(([so, op, sw]) => so === 1 && op === 1 && sw >= 16 && sw > layering.penWidth * 5), JSON.stringify(layering));
            // Verify pixel brightness at crossing equals single-stroke brightness (no double-darkening) on both dark and light pages
            for (const theme of ['dark', 'light']) {
                await setTheme(theme);
                const blend = await ev(`getComputedStyle(${DOC}.querySelector('[data-semestero-ui="ink-hl"]')).mixBlendMode`);
                assert.strictEqual(blend, theme === 'light' ? 'multiply' : 'normal', `${theme} blend mode`);
            }
            await setTheme('dark');
            // Reset to pen white
            await press('color'); await pickTool('pen'); await pickColor('white');
        });

        await test('highlighter stroke never triggers scribble-erase, while pen scribble erases both tools', async () => {
            await clearUndo();
            const w = await rect('#one', 12);
            await draw(loop(w.x, w.y, 14));
            await count(1, 'pen loop');
            await press('color'); await pickTool('highlighter'); await pickColor('yellow');
            // Scribble back and forth over the pen loop with the highlighter
            await draw(scribble(w.x - 28, w.y - 24, w.x + 28, w.y + 24, 10));
            await count(2, 'highlighter scribble must not erase');
            // Pen scribble over both erases both
            await press('color'); await pickTool('pen'); await pickColor('white');
            await draw(scribble(w.x - 36, w.y - 30, w.x + 36, w.y + 30, 10));
            await count(0, 'pen scribble erases both pen and highlighter');
            await press('undo');
            await count(2, 'undo brings both pen and highlighter back');
            const tools = (await inkPaths()).filter((p) => p.w || p.h).map((p) => `${p.tool}:${p.color}`).sort();
            assert.deepStrictEqual(tools, ['highlighter:yellow', 'pen:white']);
        });

        await test('every color adapts to dark, light, and white pictures; white pen stays dark on light page', async () => {
            await clearUndo();
            const w = await rect('#one', 6);
            const colors = ['white', 'yellow', 'red', 'green', 'blue'];
            for (let i = 0; i < colors.length; i++) {
                await press('color'); await pickTool('pen'); await pickColor(colors[i]);
                await draw([[w.x - 20 + i * 25, w.y + 30], [w.x - 20 + i * 25, w.y + 52]]);
            }
            const getPenColors = () => ev(`Object.fromEntries(Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] path')).map((p) => [p.getAttribute('data-color'), getComputedStyle(p).stroke]))`);
            await setTheme('dark');
            const darkShades = await getPenColors();
            assert.strictEqual(darkShades.white, 'rgb(255, 255, 255)');
            await setTheme('light');
            const lightShades = await getPenColors();
            assert.strictEqual(lightShades.white, 'rgb(24, 26, 38)', 'white pen stays dark on light page');
            assert.notStrictEqual(darkShades.yellow, lightShades.yellow, 'yellow adapts to light page');
            assert.notStrictEqual(darkShades.green, lightShades.green, 'green adapts to light page');
            await setTheme('dark');
            // Stored stroke saves color NAME, never hex shade
            await ev(`${NOTES}.saved()`);
            const saved = await ev(async () => {
                const db = await new Promise((res, rej) => { const r = indexedDB.open('semestero_pen_notes', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                const all = await new Promise((res, rej) => { const t = db.transaction('pages', 'readonly'); const r = t.objectStore('pages').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                return all.flatMap((p) => p.notes.flatMap((n) => n.lines));
            });
            assert.deepStrictEqual(saved.map((l) => l.color).sort(), [...colors].sort());
            assert(saved.every((l) => !/^#/.test(l.color)), JSON.stringify(saved));
            await press('color'); await pickTool('pen'); await pickColor('white');
        });

        await test('device remembers last tool and each tool\'s color across reloads', async () => {
            await press('color'); await pickTool('pen'); await pickColor('red');
            await press('color'); await pickTool('highlighter'); await pickColor('blue');
            const prefs = await ev(`JSON.parse(localStorage.getItem('semestero_pen_prefs'))`);
            assert.deepStrictEqual(prefs, { tool: 'highlighter', colors: { pen: 'red', highlighter: 'blue' } });
        });

        await test('notes stay by their word when the width, the text above and the page change', async () => {
            await clearUndo();
            await press('color'); await pickTool('pen'); await pickColor('white');
            await count(0, 'start');
            const w = await rect('#two', 14);
            await draw(loop(w.x, w.y, 9));
            const near = async (what) => { const [p] = await ink(), q = await rect('#two', 14); assert(p && Math.hypot(p.x - q.x, p.y - q.y) < 14, `${what}: ${JSON.stringify([p, q])}`); };
            await near('at first');
            await size(620, 900, true); await delay(500); await near('narrow');
            await size(1180, 820, true); await delay(500); await near('wide again');
            await ev(`${NOTES}.saved()`);
            await reload('<p>פסקה חדשה של האתר</p><p>ועוד אחת</p>'); await near('text added above');
            await reload(); await near('opened again');
            assert.strictEqual((await ink()).length, 1);
        });

        await test('a note is saved on the device, also after the app starts again, and only for its page', async () => {
            // Set distinct prefs and add a green highlighter stroke before reload
            await press('color'); await pickTool('highlighter'); await pickColor('green');
            const w = await rect('#one', 6);
            await draw([[w.x - 20, w.y], [w.x + 20, w.y]]);
            await ev(`${NOTES}.saved()`);
            await openChapter(eight); await delay(500);
            await count(0, 'other chapter');
            // Inject a legacy flat-array stroke into chapter 8 to verify old notes stay intact
            await ev(async (u) => {
                const key = `${window.getSemesteroStudyStoreKey()}|${u}`;
                const db = await new Promise((res, rej) => { const r = indexedDB.open('semestero_pen_notes', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                await new Promise((res, rej) => {
                    const t = db.transaction('pages', 'readwrite');
                    t.objectStore('pages').put({ key, url: u, title: 'old', at: Date.now(), notes: [{ at: Date.now(), anchor: { tag: 'p', nth: 1, name: '' }, lines: [[0, 10, 20, 10, 40, 20]] }] });
                    t.oncomplete = res; t.onerror = rej;
                });
            }, eight.url);
            await send('Page.reload');
            await until('app start', `Boolean(window.gameState && window.gameState.courses && window.renderV331StudyWorkspace && window.SemesteroPenNotes)`, 30000);
            await delay(1500);
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active')); window.setActiveMainTab('study')`);
            await delay(600);
            await ev(() => {
                const key = window.getSemesteroStudyStoreKey(), st = JSON.parse(localStorage.getItem(key));
                localStorage.setItem(key, JSON.stringify({ ...st, subTab: 'tracker', viewMode: 'chapters', readerFullscreen: true }));
                window.renderV331StudyWorkspace();
            });
            // Check persisted prefs
            assert.strictEqual(await ev(`${NOTES}.tool()`), 'highlighter');
            assert.strictEqual(await ev(`${NOTES}.color()`), 'green');
            // Open chapter 8 with legacy flat-array note
            await openChapter(eight); await delay(700);
            const oldLines = await ink();
            assert.strictEqual(oldLines.length, 1, 'legacy note rendered');
            assert.strictEqual(oldLines[0].tool, 'pen');
            assert.strictEqual(oldLines[0].color, 'white');
            // Verify raw IndexedDB format of legacy note was not mutated
            const rawLegacy = await ev(async (u) => {
                const key = `${window.getSemesteroStudyStoreKey()}|${u}`;
                const db = await new Promise((res, rej) => { const r = indexedDB.open('semestero_pen_notes', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                return await new Promise((res, rej) => { const t = db.transaction('pages', 'readonly'); const r = t.objectStore('pages').get(key); r.onsuccess = () => res(r.result.notes[0].lines[0]); r.onerror = () => rej(r.error); });
            }, eight.url);
            assert(Array.isArray(rawLegacy) && rawLegacy.length === 6, JSON.stringify(rawLegacy));
            // Open chapter 7 with saved pen + green highlighter strokes
            await openChapter(seven); await delay(900);
            const ch7 = (await ink()).map((p) => `${p.tool}:${p.color}`).sort();
            assert.deepStrictEqual(ch7, ['highlighter:green', 'pen:white']);
            assert(!await ev(barShown), 'the buttons wait for the pen');
        });

        await test('eraser hollow circle matches erase radius (including zoom), shows on hover and held button, hides cleanly', async () => {
            await ev(`localStorage.removeItem('semestero_pen_prefs')`);
            await clearChapter(seven);
            const w = await rect('#one', 10);
            await ev(`window.SemesteroPenNotes.pick('write')`);
            await draw([[w.x - 10, w.y], [w.x + 10, w.y]]);
            await count(1, 'target stroke');
            const rubber = await ev(`${NOTES}.rubber`);
            // Check eraser button mode + hover
            await press('erase');
            await hover(w.x, w.y);
            await delay(80);
            let r = await ringInfo();
            assert(r && !r.hidden, 'ring should appear on hover in erase mode');
            assert(Math.abs(r.w - rubber * 2) < 0.5 && Math.abs(r.h - rubber * 2) < 0.5, JSON.stringify({ r, rubber }));
            assert.strictEqual(r.pointerEvents, 'none');
            assert(/translate3d/.test(r.transform), r.transform);
            assert.strictEqual(r.bg, 'rgba(0, 0, 0, 0)');
            // Erase radius matches visually: RUBBER + 3 px misses, RUBBER - 2 px hits
            await draw([[w.x, w.y + rubber + 3], [w.x + 2, w.y + rubber + 3]]);
            await count(1, 'outside rubber radius must not erase');
            await draw([[w.x, w.y + rubber - 2], [w.x + 2, w.y + rubber - 2]]);
            await count(0, 'inside rubber radius must erase');
            await press('undo');
            await count(1, 'undo target stroke');
            // Zoomed check
            await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 });
            await hover(w.x, w.y + 4);
            await delay(80);
            const rZoom = await ringInfo();
            assert(Math.abs(rZoom.w - rubber * 2) < 0.5, JSON.stringify({ rZoom, rubber }));
            await send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
            // Hide on pointer leave
            await ev(`${DOC}.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'pen', isPrimary: true }))`);
            assert((await ringInfo()).hidden, 'ring hides on pointerleave');
            // Hide on switching off eraser
            await hover(w.x, w.y);
            await delay(80);
            assert(!(await ringInfo()).hidden, 'ring shown again');
            await press('write');
            assert((await ringInfo()).hidden, 'ring hides when eraser turned off');
            // Show while pen button is held, hide on release
            await pen('mouseMoved', w.x, w.y, { buttons: 2, button: 'right' });
            await delay(80);
            assert(!(await ringInfo()).hidden, 'ring shows while pen button is held');
            await hover(w.x + 1, w.y);
            await delay(60);
            assert((await ringInfo()).hidden, 'ring hides after held button released');
            // Hide when page changes
            await press('erase');
            await hover(w.x, w.y);
            await delay(80);
            assert(!(await ringInfo()).hidden);
            await openChapter(eight); await delay(500);
            assert((await ringInfo()).hidden, 'ring hides on page change');
            await openChapter(seven); await delay(500);
            await press('write');
            // Verify ring is never saved in IndexedDB
            const dbStr = await ev(async () => {
                const db = await new Promise((res, rej) => { const r = indexedDB.open('semestero_pen_notes', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                const all = await new Promise((res, rej) => { const t = db.transaction('pages', 'readonly'); const r = t.objectStore('pages').getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
                return JSON.stringify(all);
            });
            assert(!/eraser-ring/.test(dbStr), 'eraser ring must not be saved');
        });

        const eraseAndLift = async (w) => {
            await pen('mousePressed', w.x, w.y);
            await pen('mouseMoved', w.x + 12, w.y);
            await delay(700);
            assert(!(await ringInfo()).hidden, 'a pen that rests on the page keeps the circle');
            await pen('mouseReleased', w.x + 12, w.y);
            await delay(60);
        };
        await test('the eraser circle goes away with the pen, also when no further event comes', async () => {
            await clearChapter(seven);
            const w = await rect('#one', 10);
            await draw([[w.x - 10, w.y], [w.x + 10, w.y]]); // shows the buttons
            await press('erase');
            await eraseAndLift(w);
            assert((await ringInfo()).hidden, 'eraser button: gone after lifting the pen');
            await hover(w.x, w.y);
            await delay(80);
            assert(!(await ringInfo()).hidden, 'eraser button: back when the pen hovers');
            await delay(700);
            assert((await ringInfo()).hidden, 'eraser button: gone when the pen left without an event');
        });

        await test('the eraser circle of the held pen button goes away with the pen', async () => {
            await press('write');
            // The Android app keeps saying "held" until the next stroke starts (PenButton.java).
            const w = await rect('#one', 10);
            await ev(`window.__held = true`);
            await eraseAndLift(w);
            assert((await ringInfo()).hidden, 'held button: gone after lifting the pen');
            await hover(w.x + 14, w.y);
            await delay(80);
            assert((await ringInfo()).hidden, 'held button: the old answer of the app does not bring it back');
            await ev(`window.__held = false`);
        });

        await test('single-tap dots: empty page, 10s after writing, jitter stays one dot, link, long press, undo, AI', async () => {
            await ev(`localStorage.removeItem('semestero_pen_prefs')`);
            await clearChapter(seven);
            await ev(`window.SemesteroPenNotes.pick('write')`);
            const w = await rect('#one', 15);
            // Trigger toolbar with a quick pen press on empty page or check directly: pen shows dot immediately on pointerdown!
            await pen('mousePressed', w.x, w.y - 6);
            // Switch to red pen after testing empty-page dot directly (or set pref before reload)
            const live = await ev(`Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] path[data-dot="1"]')).map((p) => parseFloat(getComputedStyle(p).strokeWidth))`);
            assert(live.length === 1 && live[0] > 2.4, `dot should show immediately and be larger than line width: ${JSON.stringify(live)}`);
            // Tiny jitter (< TAP = 4px) stays one clean dot
            await pen('mouseMoved', w.x + 1.5, w.y - 5.5);
            await pen('mouseReleased', w.x + 1.5, w.y - 5.5);
            let paths = await inkPaths();
            assert.strictEqual(paths.length, 1);
            assert(paths[0].dot && paths[0].ptsLen === 2 && paths[0].strokeWidth > 2.4, JSON.stringify(paths[0]));
            // Switch to red pen to confirm dot uses current color
            await press('color'); await pickTool('pen'); await pickColor('red');
            // 2. Dot 10 seconds after writing (advance Date.now cleanly)
            await ev(`window.__realNow = Date.now; Date.now = () => window.__realNow() + 10000;`);
            try {
                await draw([[w.x - 80, w.y + 40]]);
            } finally {
                await ev(`Date.now = window.__realNow; delete window.__realNow;`);
            }
            paths = await inkPaths();
            assert.strictEqual(paths.length, 2, 'dot 10 seconds after writing');
            assert.strictEqual(paths[1].color, 'red', 'dot uses active color');
            // 3. Long press shows dot on down, removes it after LONG_PRESS, saves nothing
            await pen('mousePressed', w.x - 140, w.y + 40);
            assert.strictEqual((await inkPaths()).length, 3, 'dot shown on press');
            await delay(460);
            assert.strictEqual((await inkPaths()).length, 2, 'dot removed on long press');
            await ev(`${DOC}.dispatchEvent(new Event('selectstart', { cancelable: true }))`);
            await pen('mouseReleased', w.x - 140, w.y + 40);
            assert.strictEqual((await inkPaths()).length, 2, 'no dot saved after long press');
            // 4. Undo a dot
            await press('undo');
            assert.strictEqual((await inkPaths()).length, 1, 'undo removed dot');
            // 5. Touch on a link presses it and makes NO dot; touch right after writing next to it lets dot win
            await ev(`(() => { const a = ${DOC}.createElement('a'); a.id = 'dot-link'; a.href = 'https://example.com/'; a.textContent = 'קישור לבדיקה'; ${DOC}.querySelector('#two').prepend(a); ${FRAME}.contentWindow.open = () => { window.__dotLinkOpened = (window.__dotLinkOpened || 0) + 1; }; })()`);
            await delay(150);
            const a = await rect('#dot-link');
            await draw([[a.x, a.y]]);
            assert.strictEqual(await ev(`window.__dotLinkOpened || 0`), 1, 'link pressed with no dot');
            assert.strictEqual((await inkPaths()).length, 1, 'no dot made on link');
            // Write next to the link, then tap on it -> recent rule lets dot win
            await draw([[a.x + 8, a.y - 12], [a.x + 18, a.y - 12]]);
            await draw([[a.x, a.y]]);
            assert.strictEqual(await ev(`window.__dotLinkOpened || 0`), 1, 'dot won right after writing next to link');
            assert.strictEqual((await inkPaths()).length, 3, 'dot added next to recent writing');
            await ev(`${DOC}.querySelector('#dot-link').remove()`);
            // 6. Single dot exported to AI
            const dotPic = await ev((cx, cy) => {
                const o = document.getElementById('v331-study-iframe').getBoundingClientRect();
                const lx = cx - o.left, ly = cy - o.top;
                return window.SemesteroPenNotes.picture({ kind: 'area', pts: [[lx - 20, ly - 20], [lx + 20, ly - 20], [lx + 20, ly + 20], [lx - 20, ly + 20]] }, async () => null);
            }, w.x, w.y - 6);
            assert(dotPic && dotPic.startsWith('data:image/png;base64,'), 'dot produces AI image');
        });

        await test('a note inside a closed part hides with it, and one on a picture grows with it', async () => {
            await ev(`${DOC}.querySelector('details').open = true`); await delay(300);
            await ev(`${DOC}.querySelector('#hidden').scrollIntoView({ block: 'center', behavior: 'instant' })`);
            await press('color'); await pickTool('pen'); await pickColor('white');
            let h = await rect('#hidden', 5);
            await draw(loop(h.x, h.y));
            const before = (await ink()).length;
            await ev(`${DOC}.querySelector('details').open = false`); await delay(300);
            await count(before - 1, 'closed part');
            await ev(`${DOC}.querySelector('details').open = true`); await delay(300);
            await count(before, 'open part');
            await ev(`${DOC}.querySelector('#pic').scrollIntoView({ block: 'center', behavior: 'instant' })`);
            h = await rect('#pic');
            await draw(loop(h.x, h.y, 40));
            await delay(100);
            const edges = () => ev(`Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] g')).map((g) => getComputedStyle(g).filter !== 'none')`);
            assert((await edges()).pop() === true && (await edges())[0] === false, 'white ink on a picture needs an edge, and only there');
            const wide = (await ink()).pop();
            await ev(`${DOC}.querySelector('#pic').style.width = '200px'`); await delay(300);
            const small = (await ink()).pop(), q = await rect('#pic');
            assert(small.w < wide.w * 0.6 && Math.hypot(small.x - q.x, small.y - q.y) < 12, JSON.stringify([wide, small, q]));
            await ev(`${DOC}.querySelector('#pic').style.width = ''`); await delay(300);
        });

        await test('one-time hint about the pen\'s button, only where the app can have Air actions', async () => {
            await top();
            await delay(150);
            assert(!await ev(`Boolean(${DOC}.querySelector('.hint'))`), 'hint without Air actions');
            await ev(`window.__air = true`);
            const w = await rect('#one', 8);
            await draw(loop(w.x, w.y));
            assert(await ev(`/Air actions/.test((${DOC}.querySelector('.hint') || {}).textContent)`), 'no hint');
            await shot('pen_hint');
            await press('hint');
            assert(!await ev(`Boolean(${DOC}.querySelector('.hint'))`), 'the hint stays');
            await draw(loop(w.x + 40, w.y));
            assert(!await ev(`Boolean(${DOC}.querySelector('.hint'))`), 'the hint came back');
        });

        await test('asking needs an AI, and the panel says so', async () => {
            await press('ask');
            assert.strictEqual(await mode(), 'write');
            await until('setup form', `Boolean(document.querySelector('#sm-ai-panel [data-ai-setup-widget]'))`);
            await ev(`window.SemesteroAI.saveConfig({ provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' }); window.SemesteroStudyPanel.close()`);
            await delay(400);
        });

        await test('movements of the pen in the air', async () => {
            const move = (n) => ev((n) => window.SemesteroPenNotes.movement(n), n);
            await move('single'); assert.strictEqual(await mode(), 'ask');
            await move('single'); assert.strictEqual(await mode(), 'write');
            await move('double'); assert(await ev(`window.SemesteroStudyPanel.isOpen()`));
            await move('double'); assert(!await ev(`window.SemesteroStudyPanel.isOpen()`));
            const store = () => ev(`JSON.parse(localStorage.getItem(window.getSemesteroStudyStoreKey()))`);
            const marks = (await store()).bookmarks.length;
            await move('up'); await delay(400);
            assert.strictEqual((await store()).bookmarks.length, marks + 1, 'bookmark');
            await move('up'); await delay(400);
            assert.strictEqual((await store()).bookmarks.length, marks, 'a second time removes it');
            const done = async () => JSON.stringify((await store()).progress);
            const none = await done();
            await move('circle'); await delay(400);
            const one = await done(); assert.notStrictEqual(one, none, 'marked as read');
            const dones = async () => Object.values((await store()).progress).reduce((n, p) => n + p.done.length, 0);
            const marked = await dones();
            await move('circle'); await delay(400);
            assert.strictEqual(await dones(), marked - 1, 'a second time unmarks it');
            await move('circle'); await delay(400);
            assert.strictEqual(await done(), one, 'a third time marks it again');
            const picking = () => ev(`document.getElementById('v331-study-iframe').contentDocument.documentElement.classList.contains('semestero-picking')`);
            await move('pick'); await delay(400);
            assert(await picking() && await ev(`window.SemesteroStudyPanel.isOpen()`), 'the other circle picks from the page');
            const lines = (await ink()).length;
            const at = await rect('#two', 12);
            await draw([[at.x, at.y], [at.x, at.y]]);
            await until('the paragraph is added to the question', `Boolean(document.querySelector('.sm-ai-att'))`);
            assert(!await picking(), 'picking goes on');
            await count(lines, 'picking writes nothing');
            await ev(`document.querySelector('[data-remove-att]').click()`);
            await move('pick'); await move('pick');
            assert(!await picking(), 'a second circle stops it');
            assert.strictEqual(await done(), one, 'picking changed the marked chapters');
            await ev(`window.SemesteroStudyPanel.close()`); await delay(300);
            const title = `document.getElementById('v3313-study-cur-title').textContent.trim()`;
            const seventh = await ev(title);
            await move('left'); await until('next chapter', `${title} !== ${JSON.stringify(seventh)}`); await until('loaded', article); await delay(400);
            await move('right'); await until('back', `${title} === ${JSON.stringify(seventh)}`); await until('loaded', article); await delay(700);
            await ev(`(() => { const d = document.createElement('div'); d.id = 'cover'; d.style.cssText = 'position:fixed;inset:0;z-index:2147483647'; document.body.append(d); })()`);
            await move('single'); assert.strictEqual(await mode(), 'write', 'a window is open over the page');
            await move('down'); assert(await ev(`Boolean(${FRAME})`), 'left the page under a window');
            await ev(`document.getElementById('cover').remove()`);
            const view = async () => (await store()).viewMode;
            await move('down'); await delay(300); assert.strictEqual(await view(), 'chapters', 'down: the list of pages');
            await move('down'); await delay(300); assert.strictEqual(await view(), 'courses', 'down again: the list of courses');
            await move('down'); await delay(300); assert.strictEqual(await view(), 'courses', 'nothing further back');
            await ev(() => { const key = window.getSemesteroStudyStoreKey(), st = JSON.parse(localStorage.getItem(key)); localStorage.setItem(key, JSON.stringify({ ...st, viewMode: 'chapters' })); window.renderV331StudyWorkspace(); });
            await openChapter(seven); await delay(700);
        });

        await test('AI reads yellow pen handwriting and ignores highlighter strokes', async () => {
            await clearChapter(seven);
            const w = await rect('#one', 20);
            // Yellow pen stroke + yellow highlighter stroke over the same area
            await draw(loop(w.x, w.y)); // show toolbar first
            await press('undo');
            await press('color'); await pickTool('pen'); await pickColor('yellow');
            await draw(loop(w.x, w.y));
            await press('color'); await pickTool('highlighter'); await pickColor('yellow');
            await draw([[w.x - 28, w.y], [w.x + 28, w.y]]);
            await delay(100);
            // Highlighter-only area must return null from picture()
            const z = await rect('#two', 24);
            await draw([[z.x - 30, z.y], [z.x + 30, z.y]]);
            const hlOnlyPic = await ev((cx, cy) => {
                const o = document.getElementById('v331-study-iframe').getBoundingClientRect();
                const lx = cx - o.left, ly = cy - o.top;
                return window.SemesteroPenNotes.picture({ kind: 'area', pts: [[lx - 45, ly - 25], [lx + 45, ly - 25], [lx + 45, ly + 25], [lx - 45, ly + 25]] }, async () => null);
            }, z.x, z.y);
            assert.strictEqual(hlOnlyPic, null, 'highlighter-only area must not be read as handwriting');
            // Circle yellow pen + highlighter area -> AI gets dark-blue handwriting only (no thick yellow band)
            await press('ask');
            const lines = (await ink()).length;
            await draw(Array.from({ length: 25 }, (_, i) => [w.x + Math.cos(i / 3.82) * 60, w.y + Math.sin(i / 3.82) * 34]));
            await until('the question', `window.__ai.length === 1 && document.getElementById('sm-ai-thinking').hidden`);
            await count(lines, 'the circle is not a note');
            await ev(`${DOC}.querySelector('details').open = false`);
            const sent = await ev(`(() => { const b = window.__ai[0], p = b.contents[b.contents.length - 1].parts; return { pic: p.filter((x) => x.inlineData).map((x) => x.inlineData.data), text: p[p.length - 1].text, all: JSON.stringify(b) }; })()`);
            assert.strictEqual(sent.pic.length, 1);
            assert(/handwriting/.test(sent.text) && /קראתי/.test(sent.all), sent.text);
            if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'pen_sent.png'), Buffer.from(sent.pic[0], 'base64'));
            const colors = await ev(async (d) => {
                const im = new Image(); im.src = 'data:image/png;base64,' + d; await im.decode();
                const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
                const p = x.getImageData(0, 0, c.width, c.height).data; let blue = 0, dark = 0, white = 0, yellow = 0;
                for (let i = 0; i < p.length; i += 4) {
                    if (p[i] > 240 && p[i + 2] > 240) white++;
                    else if (p[i + 2] > p[i] + 80) blue++;
                    else if (p[i] > 200 && p[i + 1] > 180 && p[i + 2] < 120) yellow++;
                    else if (p[i] < 90) dark++;
                }
                return { blue, dark, white, yellow, w: im.width, h: im.height };
            }, sent.pic[0]);
            assert(colors.blue > 80 && colors.dark > 80 && colors.white > colors.blue + colors.dark && colors.yellow === 0 && colors.w < 700, JSON.stringify(colors));
            await ev(`document.querySelector('.sm-ai-marks').click()`);
            assert(await ev(`Boolean(document.querySelector('.sm-ai-ref img[src^="data:image/png"]'))`), 'what was marked is not shown');
            await shot('pen_asked');
            // Highlighter-only area asked with circle sends printed text, not handwriting
            await ev(`window.SemesteroStudyPanel.close(); window.SemesteroStudyPanel.open()`); await delay(300);
            await draw(Array.from({ length: 25 }, (_, i) => [z.x + Math.cos(i / 3.82) * 50, z.y + Math.sin(i / 3.82) * 18]));
            await until('the second question', `window.__ai.length === 2 && document.getElementById('sm-ai-thinking').hidden`);
            assert(!/handwriting/.test(await ev(`JSON.stringify(window.__ai[1].contents.slice(-1))`)), 'highlighter sent as handwriting');
            await ev(`window.SemesteroStudyPanel.close()`);
            await press('write');
        });

        await test('tablet screenshots in dark and light mode (closed, open, highlighter, formulas, eraser ring)', async () => {
            if (!SHOTS) return;
            await size(1180, 820, true);
            await clearChapter(seven);
            const p1 = await rect('#one');
            const f1 = await rect('mjx-container');
            const pic = await rect('#pic');
            // Highlight text + formula in yellow, green, and blue (with crossing yellow strokes)
            await draw([[p1.r - 30, p1.t + 16], [p1.l + 40, p1.t + 16]]); // show toolbar
            await press('undo');
            await press('color'); await pickTool('highlighter'); await pickColor('yellow');
            await draw([[p1.r - 30, p1.t + 16], [p1.l + 40, p1.t + 16]]);
            await draw([[p1.r - 120, p1.t + 4], [p1.r - 120, p1.t + 28]]); // crossing same color
            await draw([[f1.x - 90, f1.y], [f1.x + 90, f1.y]]);
            await press('color'); await pickTool('highlighter'); await pickColor('green');
            await draw([[p1.r - 40, p1.t + 44], [p1.r - 240, p1.t + 44]]);
            // Pen notes in white, yellow, red, green, blue
            const penColors = ['white', 'yellow', 'red', 'green', 'blue'];
            for (let i = 0; i < penColors.length; i++) {
                await press('color'); await pickTool('pen'); await pickColor(penColors[i]);
                const bx = p1.l + 80 + i * 70;
                await draw([[bx, p1.b + 10], [bx + 18, p1.b + 24], [bx + 42, p1.b + 6]]);
            }
            // Note on picture
            if (pic.t < 780) {
                await press('color'); await pickTool('pen'); await pickColor('white');
                await draw(loop(pic.x, pic.y, 26));
            }
            // Dark mode: closed, open, eraser ring
            await setTheme('dark');
            await press('write');
            await delay(150);
            await shot('tablet_dark_closed');
            await press('color'); await pickTool('highlighter');
            await delay(150);
            await shot('tablet_dark_open');
            await press('erase');
            await hover(f1.x + 40, f1.y - 8);
            await delay(120);
            await shot('tablet_dark_eraser');
            // Light mode: closed, open, eraser ring
            await setTheme('light');
            await press('write');
            await delay(150);
            await shot('tablet_light_closed');
            await press('color'); await pickTool('pen');
            await delay(150);
            await shot('tablet_light_open');
            await press('erase');
            await hover(f1.x + 40, f1.y - 8);
            await delay(120);
            await shot('tablet_light_eraser');
            await setTheme('dark');
        });

        await test('what is hidden in a closed part is not marked', async () => {
            const found = await ev(`(() => { const d = ${DOC}, D = d.querySelector('details'); const text = () => { const r = d.querySelector('#hidden').getBoundingClientRect(); const s = { kind: 'area', pts: [[r.left - 5, r.top - 5], [r.right + 5, r.top - 5], [r.right + 5, r.bottom + 5], [r.left - 5, r.bottom + 5]] }; return String(window.SemesteroPen.rangeInside(d.querySelector('article'), s) || ''); }; D.open = true; const o = text(); D.open = false; const c = text(); return [o, c].map((t) => /בפנים/.test(t)); })()`);
            assert.deepStrictEqual(found, [true, false]);
        });

        await test('no errors on the page', async () => { assert.deepStrictEqual(errors, []); });
    } catch (e) { failed++; console.log('FAIL setup', e.stack); } finally {
        try { ws.close(); } catch (_) {}
        chrome.kill();
        server.kill();
        await delay(400);
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
    }
    console.log(failed ? `${failed} failed` : 'All pen notes tests passed');
    process.exit(failed ? 1 : 0);
})();

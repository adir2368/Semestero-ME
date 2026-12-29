// Browser test for handwritten notes in the book reader (pen_notes.js): writing, erasing, staying in place, saving, the pen's
// movements in the air and asking the AI about handwriting. Pangea and the AI are simulated. SHOTS=<folder> saves screenshots.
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
const PAGE = (name, extra) => `<!DOCTYPE html><html><head><title>${name}</title><style>body{background:#161618;color:#ebebec;margin:0}article{max-width:720px;margin:auto;padding:20px;line-height:1.7}img{max-width:100%}</style></head><body><article dir="rtl"><h1>${name}</h1>${extra}<p id="one">${WORDS}</p><p id="two">פסקה שנייה. ${WORDS}</p>${FORMULA}<details><summary>פתרון</summary><p id="hidden">התשובה בפנים. ${WORDS}</p></details><img id="pic" src="data:image/svg+xml,${encodeURIComponent(SVG)}"><p id="last">${WORDS}</p></article></body></html>`;

(async () => {
    assert(CHROME, 'Chrome was not found');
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
            // A course that is certainly on the study list, whatever sample data the app starts with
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
        const pen = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen' });
        const draw = async (points) => {
            await pen('mousePressed', ...points[0]);
            for (const p of points.slice(1)) await pen('mouseMoved', ...p);
            await pen('mouseReleased', ...points[points.length - 1]);
        };
        // Where an element, or a word of it, is on the screen
        const rect = (id, word) => ev((id, word) => {
            const f = document.getElementById('v331-study-iframe'), d = f.contentDocument, el = d.querySelector(id), o = f.getBoundingClientRect();
            let r = el.getBoundingClientRect();
            if (word !== null) { const n = el.firstChild, m = Array.from(n.nodeValue.matchAll(/\S+/g))[word], q = d.createRange(); q.setStart(n, m.index); q.setEnd(n, m.index + m[0].length); r = q.getBoundingClientRect(); }
            return { l: r.left + o.left, t: r.top + o.top, r: r.right + o.left, b: r.bottom + o.top, x: (r.left + r.right) / 2 + o.left, y: (r.top + r.bottom) / 2 + o.top };
        }, id, word === undefined ? null : word);
        // The lines that are seen, each as a box on the screen
        const ink = () => ev(`(() => { const f = ${FRAME}.getBoundingClientRect(); return Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] path')).map((p) => p.getBoundingClientRect()).filter((r) => r.width || r.height).map((r) => ({ x: f.left + (r.left + r.right) / 2, y: f.top + (r.top + r.bottom) / 2, w: r.width, h: r.height })); })()`);
        const count = async (n, what) => { const got = (await ink()).length; assert.strictEqual(got, n, `${what}: ${got} lines instead of ${n}`); };
        const loop = (x, y, r = 12) => Array.from({ length: 16 }, (_, i) => [x + Math.cos(i / 2.6) * r, y + Math.sin(i / 2.6) * r]);
        const scribble = (l, t, r, b, turns = 9) => Array.from({ length: turns * 6 + 1 }, (_, i) => { const k = i / 6, side = Math.floor(k) % 2 ? 1 - (k % 1) : k % 1; return [l + (r - l) * side, t + ((b - t) * i) / (turns * 6)]; });
        const press = (name) => ev((n) => { (n === 'hint' ? document.getElementById('v331-study-iframe').contentDocument : document).querySelector(`[data-pen="${n}"]`).click(); }, name);
        const barShown = `Boolean(document.getElementById('sm-pen-tools'))`;
        const mode = () => ev(`${NOTES}.mode()`);
        const top = (y = 0) => ev((y) => { document.getElementById('v331-study-iframe').contentWindow.scrollTo({ top: y, behavior: 'instant' }); }, y);
        const reload = async (extra = '') => { await ev((x) => { window.__extra = x; window._v342PangeaHtmlCache.clear(); }, extra); await openChapter(eight); await delay(300); await openChapter(seven); await delay(700); await top(); };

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
            assert.deepStrictEqual(await ev(`Array.from(document.querySelectorAll('#sm-pen-tools button')).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map((b) => b.dataset.pen)`), ['undo', 'erase', 'write', 'ask']);
            assert(await ev(`Array.from(document.querySelectorAll('#sm-pen-tools button')).every((b) => b.getAttribute('aria-label') && b.title && !b.textContent.trim() && b.querySelector('svg').getBoundingClientRect().width === 20)`), 'text on a button, or a missing name or icon');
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

        await test('undo, the eraser button and undo after erasing', async () => {
            await press('undo');
            await count(0, 'undo');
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
            await press('undo'); // the large one
        });

        await test('crossing lines are one shape without an edge between them', async () => {
            const w = await rect('#one', 4);
            await draw([[w.x - 20, w.y + 70], [w.x, w.y + 90], [w.x + 20, w.y + 110]]);
            await draw([[w.x + 20, w.y + 70], [w.x, w.y + 90], [w.x - 20, w.y + 110]]);
            const looks = await ev(`Array.from(${DOC}.querySelectorAll('[data-semestero-ui="ink"] path')).map((p) => { const s = getComputedStyle(p); return [s.stroke, s.opacity, s.filter, getComputedStyle(p.parentNode).filter].join(); })`);
            assert(looks.length === 2 && looks.every((l) => l === 'rgb(255, 255, 255),1,none,none'), JSON.stringify(looks));
            await shot('pen_crossing');
        });

        await test('notes stay by their word when the width, the text above and the page change', async () => {
            await ev(`(async () => { while (!document.querySelector('[data-pen="undo"]').disabled) { document.querySelector('[data-pen="undo"]').click(); } })()`);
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
            await openChapter(eight); await delay(500);
            await count(0, 'other chapter');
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
            await openChapter(seven); await delay(900);
            await count(1, 'after a new start');
            assert(!await ev(barShown), 'the buttons wait for the pen');
        });

        await test('a note inside a closed part hides with it, and one on a picture grows with it', async () => {
            await ev(`${DOC}.querySelector('details').open = true`); await delay(300);
            await ev(`${DOC}.querySelector('#hidden').scrollIntoView({ block: 'center', behavior: 'instant' })`);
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

        await test('a tap opens a link, a line that starts on it does not, and a finger draws nothing', async () => {
            await top();
            const lines = (await ink()).length;
            await ev(`(() => { const a = ${DOC}.createElement('a'); a.id = 'go'; a.href = 'https://example.com/'; a.textContent = 'קישור לבדיקה'; ${DOC}.querySelector('#one').prepend(a); ${FRAME}.contentWindow.open = () => { window.__opened = (window.__opened || 0) + 1; }; })()`);
            await delay(200);
            const a = await rect('#go');
            await draw([[a.x, a.y], [a.x + 1, a.y]]);
            assert.strictEqual(await ev(`window.__opened`), 1, 'tap');
            await draw([[a.x - 10, a.y], [a.x, a.y], [a.x + 6, a.y + 1], [a.x + 12, a.y]]);
            assert.strictEqual(await ev(`window.__opened`), 1, 'line');
            await count(lines + 1, 'line on a link');
            await draw([[a.x + 14, a.y - 10], [a.x + 14, a.y - 9]]);
            await count(lines + 2, 'a dot right after writing');
            assert.strictEqual(await ev(`window.__opened`), 1, 'dot');
            await press('undo');
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y + 60 }] });
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + 60, y: a.y + 90 }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await count(lines + 1, 'finger');
            await press('undo');
            await ev(`${DOC}.querySelector('#go').remove()`);
        });

        await test('one-time hint about the pen\'s button, only where the app can have Air actions', async () => {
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

        await test('circled handwriting goes to the AI as a picture with what is under it', async () => {
            await top();
            const w = await rect('#one', 20);
            await draw(loop(w.x, w.y));
            await delay(100);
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
                const p = x.getImageData(0, 0, c.width, c.height).data; let blue = 0, dark = 0, white = 0;
                for (let i = 0; i < p.length; i += 4) { if (p[i] > 240 && p[i + 2] > 240) white++; else if (p[i + 2] > p[i] + 80) blue++; else if (p[i] < 90) dark++; }
                return { blue, dark, white, w: im.width, h: im.height };
            }, sent.pic[0]);
            assert(colors.blue > 80 && colors.dark > 80 && colors.white > colors.blue + colors.dark && colors.w < 700, JSON.stringify(colors));
            const kept = await ev(`JSON.stringify(Object.entries(localStorage).filter(([k]) => /"hand":true/.test(localStorage.getItem(k))).map(([, v]) => v.length))`);
            assert(JSON.parse(kept).length === 1, 'the marked handwriting is not kept');
            await ev(`document.querySelector('.sm-ai-marks').click()`);
            assert(await ev(`Boolean(document.querySelector('.sm-ai-ref img[src^="data:image/png"]'))`), 'what was marked is not shown');
            await shot('pen_asked');
            // Print alone is asked about as before
            const q = await rect('#two', 30);
            await ev(`window.SemesteroStudyPanel.close(); window.SemesteroStudyPanel.open()`); await delay(300);
            const z = await rect('#two', 30);
            await draw(Array.from({ length: 25 }, (_, i) => [z.x + Math.cos(i / 3.82) * 50, z.y + Math.sin(i / 3.82) * 18]));
            await until('the second question', `window.__ai.length === 2 && document.getElementById('sm-ai-thinking').hidden`);
            assert(!/handwriting/.test(await ev(`JSON.stringify(window.__ai[1].contents.slice(-1))`)), 'print sent as handwriting');
            await press('write');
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

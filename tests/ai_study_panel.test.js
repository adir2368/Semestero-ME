// Browser test for the AI side panel, reader page tracking, answer rendering and the course edit form.
// AI replies are simulated and Pangea is served from a small local fixture. Set LIVE_PANGEA=1 to use the real site,
// and SHOTS=<folder> to save screenshots.
const { spawn } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APP_PORT = +process.env.TEST_PORT + 1 || 8300 + Math.floor(Math.random() * 300);
const CDP_PORT = +process.env.TEST_PORT || 9300 + Math.floor(Math.random() * 300);
const LIVE = process.env.LIVE_PANGEA === '1';
const SHOTS = process.env.SHOTS || '';
const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) => new Promise((resolve, reject) => http.get(url, (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } }); }).on('error', reject));

const C = (hex) => `<mjx-c class="mjx-c${hex}"></mjx-c>`;
const FORMULA = `<mjx-container class="MathJax" jax="CHTML" display="true"><mjx-math><mjx-mi>${C('1D70F')}</mjx-mi><mjx-mo>${C('3D')}</mjx-mo><mjx-mfrac><mjx-frac><mjx-num><mjx-nstrut></mjx-nstrut><mjx-mrow><mjx-msub><mjx-mi>${C('1D449')}</mjx-mi><mjx-script><mjx-mi>${C('1D466')}</mjx-mi></mjx-script></mjx-msub><mjx-msub><mjx-mi>${C('1D446')}</mjx-mi><mjx-script><mjx-mi>${C('1D467')}</mjx-mi></mjx-script></mjx-msub></mjx-mrow></mjx-num><mjx-dbox><mjx-dtable><mjx-line></mjx-line><mjx-row><mjx-den><mjx-dstrut></mjx-dstrut><mjx-msubsup><mjx-mi>${C('1D44F')}</mjx-mi><mjx-script><mjx-mn>${C('32')}</mjx-mn><mjx-spacer></mjx-spacer><mjx-mn>${C('31')}</mjx-mn></mjx-script></mjx-msubsup></mjx-den></mjx-row></mjx-dtable></mjx-dbox></mjx-frac></mjx-mfrac></mjx-math></mjx-container>`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#fff"/><circle cx="100" cy="50" r="30"/></svg>';
const FIXTURE = (name) => `<!DOCTYPE html><html><head><title>${name}</title></head><body><article><h1>${name}</h1><p id="t1">מאמץ הגזירה בקורה תלוי במומנט הסטטי.</p>${FORMULA}<p>תרשים:</p><img src="https://idofangbentov.uk/Technion/SLD2/d.excalidraw.svg" class="full-invert"></article><footer><a id="next" href="./NEXT">הבא</a></footer></body></html>`;

const ANSWER = '### הסבר\n**נוסחת הגזירה** היא $\\tau = \\frac{V_y S_z}{b I_z}$ בקורה.\n\n$$\\tau_{max} = \\frac{3V}{2A} + \\int_0^L q(x)\\,dx + \\sum_{i=1}^{n} \\frac{\\partial M_i}{\\partial x_i} + \\frac{V_y \\cdot S_z^{*}}{I_z \\cdot b(y)} - \\frac{M_t \\cdot r}{J_p}$$\n\n---\n* פריט ראשון עם $b$\n* פריט שני\n\n1. שלב אחד\n2. שלב שני\n\n| סימון | משמעות |\n|---|---|\n| $V_y$ | כוח גזירה |\n\n<img src=x onerror="window.__xss=1">';

(async () => {
    assert(CHROME, 'Chrome was not found');
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-ai-'));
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
            const live = ${LIVE};
            const page = ${FIXTURE.toString()}; const FORMULA = ${JSON.stringify(FORMULA)};
            window.__ai = []; window.__aiDelay = 0; window.__aiFail = ''; window.__offline = false; window.__noPictures = false;
            window.__proxyUrl = false;
            window.fetch = async (input, init = {}) => {
                const url = typeof input === 'string' ? input : input.url;
                if (/generativelanguage\\.googleapis\\.com/.test(url)) {
                    if (!init.body) return new Response('{"models":[]}', { status: 200 });
                    if (window.__offline) throw new Error('Unable to resolve host "generativelanguage.googleapis.com": No address associated with hostname');
                    window.__ai.push(JSON.parse(init.body));
                    await new Promise((res, rej) => { const t = setTimeout(res, window.__aiDelay); if (init.signal && !window.__deaf) init.signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); }); });
                    if (window.__parts) {
                        window.__partsUrl = url;
                        const enc = new TextEncoder();
                        const list = window.__parts;
                        return new Response(new ReadableStream({ async start(c) {
                            for (const p of list) { await new Promise((r) => setTimeout(r, p.wait || 0)); while (p.gate > (window.__gate || 0)) await new Promise((r) => setTimeout(r, 30)); if (p.hang) return; c.enqueue(typeof p.raw === 'object' ? new Uint8Array(p.raw) : enc.encode(p.raw)); }
                            c.close();
                        } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
                    }
                    if (window.__aiFail) return new Response(window.__aiFail, { status: window.__aiStatus || 500 });
                    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: window.__answer || ${JSON.stringify(ANSWER)} }] } }] }), { status: 200 });
                }
                if (/supabase\\.co/.test(url)) throw new TypeError('offline test');
                if (/idofangbentov\\.uk/.test(url) && !live) {
                    let r;
                    if (/\\.svg$/.test(url) && window.__noPictures) throw new TypeError('Failed to fetch');
                    if (/\\.svg$/.test(url)) r = new Response(${JSON.stringify(SVG)}, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
                    else r = new Response(page(decodeURI(url).split('/').pop()).replace('./NEXT', window.__next || '#'), { status: 200 });
                    Object.defineProperty(r, 'url', { value: window.__proxyUrl ? location.origin + '/_capacitor_http_interceptor_?u=' + encodeURIComponent(url) : url });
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
        const uniq = chapters.filter((c, i) => /SLD2_0/.test(c.url) && chapters.findIndex((x) => x.url === c.url) === i);
        const seven = uniq.find((c) => /SLD2_007/.test(c.url));
        const eight = uniq.find((c) => /SLD2_008/.test(c.url));
        assert(seven && eight, 'chapters 7 and 8 not found');
        const readerTitle = `document.getElementById('v3313-study-cur-title').textContent.trim()`;
        const article = `(document.getElementById('v331-study-iframe').contentDocument || {}).querySelector && Boolean(document.getElementById('v331-study-iframe').contentDocument.querySelector('article'))`;
        const openChapter = async (c) => {
            await ev((u) => { const b = Array.from(document.querySelectorAll('[data-v331-open-url]')).find((x) => x.dataset.v331OpenUrl === u); b.click(); }, c.url);
            await until('chapter loaded', article);
        };

        await test('the AI button is visible without a saved key and opens the setup form', async () => {
            await ev((next) => { window.__next = encodeURI(next); }, eight.url);
            await openChapter(seven);
            await size(1180, 820);
            assert(await ev(`(() => { const r = document.getElementById('v340-ai-pangea-btn').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`), 'button hidden');
            await ev(`document.getElementById('v340-ai-pangea-btn').click()`);
            await until('setup form', `Boolean(document.querySelector('#sm-ai-panel [data-ai-setup-widget]'))`);
            await shot('01_tablet_setup');
            await ev(`window.SemesteroAI.saveConfig({ provider: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash' })`);
            await until('composer', `!document.getElementById('sm-ai-compose').hidden && !document.querySelector('#sm-ai-panel [data-ai-setup-widget]')`);
        });

        await test('the panel sits on the left of the material', async () => {
            const b = await ev(`(() => { const p = document.getElementById('sm-ai-panel').getBoundingClientRect(), f = document.getElementById('v331-study-iframe').getBoundingClientRect(); return { pl: p.left, pr: p.right, fl: f.left, fw: f.width }; })()`);
            assert(b.pr <= b.fl + 1 && b.pl < 30 && b.fw > 500, JSON.stringify(b));
        });

        await test('thinking state is animated and the answer is formatted', async () => {
            await ev(`window.__aiDelay = 1600; document.getElementById('sm-ai-q').value = 'מה זה מאמץ גזירה?'; document.getElementById('sm-ai-send').click();`);
            await until('thinking', `!document.getElementById('sm-ai-thinking').hidden && Boolean(document.querySelector('#sm-ai-orb canvas')) && document.querySelector('.sm-ai-flow .is-now').textContent === 'חושב' && document.querySelectorAll('.sm-ai-flow .is-done').length === 2`);
            await delay(1150);
            assert(await ev(`/[1-9]|אחת/.test(document.getElementById('sm-ai-elapsed').textContent)`), 'timer does not move');
            await shot('02_tablet_thinking');
            await until('answer', `Boolean(document.querySelector('.sm-ai-answer .katex')) && document.getElementById('sm-ai-thinking').hidden`);
            const r = await ev(`(() => { const a = document.querySelector('.sm-ai-answer'); const c = a.cloneNode(true); c.querySelectorAll('.sm-math').forEach(x => x.remove()); const b = a.querySelector('.sm-math-block'); return { text: c.textContent, h: a.querySelectorAll('h5,h4,h3').length, strong: a.querySelectorAll('strong').length, li: a.querySelectorAll('ul>li').length, ol: a.querySelectorAll('ol>li').length, hr: a.querySelectorAll('hr').length, td: a.querySelectorAll('td').length, k: a.querySelectorAll('.katex').length, err: a.querySelectorAll('.katex-error').length, dir: getComputedStyle(b).direction, scroll: b.scrollWidth > b.clientWidth, wide: a.scrollWidth <= a.clientWidth + 1, xss: Boolean(window.__xss || a.querySelector('img')) }; })()`);
            assert(!/[$\\]|\*\*|###|---/.test(r.text), `raw symbols left: ${r.text}`);
            assert(r.h === 1 && r.strong === 1 && r.li === 2 && r.ol === 2 && r.hr === 1 && r.td === 2 && r.k === 4 && r.err === 0, JSON.stringify(r));
            assert(r.dir === 'ltr' && r.scroll && r.wide && !r.xss, JSON.stringify(r));
            await shot('03_tablet_answer');
            const sys = await ev(`JSON.stringify(window.__ai[0])`);
            assert(sys.includes('<page>') && sys.includes('\\\\frac'), 'page text with formulas was not sent');
        });

        await test('a text selection can be sent to the AI', async () => {
            await ev(`(() => { const d = document.getElementById('v331-study-iframe').contentDocument; const p = Array.from(d.querySelectorAll('article p')).find(x => x.textContent.trim().length > 20); p.scrollIntoView({block:'center'}); const r = d.createRange(); r.selectNodeContents(p); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); window.__sel = p.textContent.trim().slice(0, 12); })()`);
            await until('ask button', `(() => { const b = document.getElementById('v331-study-iframe').contentDocument.querySelector('[data-semestero-ui=ask]'); if (!b || b.style.display !== 'block') return false; const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= document.getElementById('v331-study-iframe').clientHeight; })()`);
            await shot('04_tablet_selection');
            await ev(`document.getElementById('v331-study-iframe').contentDocument.querySelector('[data-semestero-ui=ask]').click()`);
            await until('text attachment', `document.querySelectorAll('.sm-ai-att').length >= 1`);
        });

        await test('a formula and a diagram can be picked and are sent', async () => {
            const pick = async (sel) => {
                await ev(`document.querySelector('#sm-ai-panel [data-act=pick]').click()`);
                await ev(`(() => { const d = document.getElementById('v331-study-iframe').contentDocument; const el = d.querySelector(${JSON.stringify(sel)}); el.dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true, cancelable: true })); })()`);
            };
            const n = await ev(`document.querySelectorAll('.sm-ai-att').length`);
            await pick('article mjx-container[display=true] mjx-c');
            await until('formula attachment', `document.querySelectorAll('.sm-ai-att').length === ${n + 1} && Boolean(document.querySelector('.sm-ai-att .katex'))`);
            await pick('article img');
            await until('diagram attachment', `Boolean(document.querySelector('.sm-ai-att img'))`);
            assert(await ev(`!document.querySelector('.sm-ai-pickbar')`), 'pick bar stayed');
            await shot('05_tablet_attachments');
            await ev(`window.__aiDelay = 100; document.getElementById('sm-ai-q').value = 'הסבר את אלה'; document.getElementById('sm-ai-send').click();`);
            await until('second answer', `document.querySelectorAll('.sm-ai-entry').length === 2`);
            const body = await ev(`window.__ai[window.__ai.length - 1]`);
            const parts = body.contents[body.contents.length - 1].parts;
            assert(parts[0].inlineData && parts[0].inlineData.mimeType === 'image/png' && parts[0].inlineData.data.length > 200, 'image missing');
            const prompt = parts[parts.length - 1].text;
            assert(prompt.includes('Formula: $$') && prompt.includes(await ev('window.__sel')), prompt);
            if (!LIVE) assert(prompt.includes('\\tau=\\frac{V_{y}S_{z}}{b_{1}^{2}}'), prompt);
            assert(body.contents.length === 3, 'earlier question was not sent as context');
        });

        await test('cancel and errors give the question back', async () => {
            await ev(`window.__aiDelay = 5000; document.getElementById('sm-ai-q').value = 'שאלה לביטול'; document.getElementById('sm-ai-send').click();`);
            await until('thinking', `!document.getElementById('sm-ai-thinking').hidden`);
            await ev(`document.querySelector('[data-act=cancel]').click()`);
            await until('cancelled', `document.getElementById('sm-ai-thinking').hidden && document.getElementById('sm-ai-q').value === 'שאלה לביטול' && !document.getElementById('sm-ai-send').disabled`);
            assert(await ev(`document.querySelectorAll('.sm-ai-entry').length`) === 2, 'cancelled question was saved');
        });

        await test('cancel frees the panel at once, also when the request goes on', async () => {
            const n = await ev(`document.querySelectorAll('.sm-ai-entry').length`);
            await ev(`window.__deaf = true; window.__aiDelay = 1500; document.getElementById('sm-ai-q').value = 'שאלה שבוטלה'; document.getElementById('sm-ai-send').click();`);
            await until('thinking', `!document.getElementById('sm-ai-thinking').hidden`);
            await delay(200);
            await ev(`document.querySelector('[data-act=cancel]').click()`);
            await until('free again', `document.getElementById('sm-ai-thinking').hidden && !document.getElementById('sm-ai-send').disabled`, 400);
            await delay(1700);
            assert(await ev(`document.querySelectorAll('.sm-ai-entry').length`) === n, 'the late answer was saved');
            await ev(`window.__deaf = false; window.__aiDelay = 50; document.getElementById('sm-ai-q').value = '';`);
        });

        await test('a request that never answers ends by itself, and the next question works', async () => {
            const n = await ev(`document.querySelectorAll('.sm-ai-entry').length`);
            await ev(`window.__deaf = true; window.__aiDelay = 60000; window.SemesteroStudyPanel.quietSeconds = 2; document.getElementById('sm-ai-q').value = 'שאלה בלי תשובה'; document.getElementById('sm-ai-send').click();`);
            await until('the wait ends', `document.getElementById('sm-ai-thinking').hidden && !document.getElementById('sm-ai-send').disabled && document.getElementById('sm-ai-notice').textContent.includes('לא ענה')`, 6000);
            assert(await ev(`document.getElementById('sm-ai-q').value`) === 'שאלה בלי תשובה', 'the question was lost');
            await ev(`window.__deaf = false; window.__aiDelay = 50; document.querySelector('#sm-ai-notice [data-act=retry]').click();`);
            await until('answered', `document.querySelectorAll('.sm-ai-entry').length === ${n + 1}`);
            await ev(`document.querySelector('.sm-ai-entry.is-open [data-delete-entry]').click(); document.querySelector('.sm-ai-entry.is-open [data-delete-entry]').click();`);
        });

        await test('an answer that arrives slowly but steadily is not cut off', async () => {
            const n = await ev(`document.querySelectorAll('.sm-ai-entry').length`);
            const part = (text, end) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...(end ? { finishReason: 'STOP' } : {}) }] })}\r\n\r\n`;
            // One Hebrew letter is cut in the middle between two parts
            const cut = Buffer.from(part('שלום '));
            const at = cut.indexOf(Buffer.from('ש')) + 1;
            await ev((parts) => { window.__parts = parts; window.__viaBrowser = 0; const f = window.fetch; window.CapacitorWebFetch = (...a) => { window.__viaBrowser++; return f(...a); }; },
                [{ raw: [...cut.subarray(0, at)] }, { wait: 1200, raw: [...cut.subarray(at)] }, { wait: 1200, raw: part('לכל ') }, { wait: 1200, raw: part('הסטודנטים') }, { wait: 1200, raw: part('.', true) }]);
            await ev(`document.getElementById('sm-ai-q').value = 'שאלה ארוכה'; document.getElementById('sm-ai-send').click();`);
            await until('answered', `document.querySelectorAll('.sm-ai-entry').length === ${n + 1}`);
            const got = await ev(`({ text: document.querySelector('.sm-ai-entry.is-open .sm-ai-answer').textContent.trim(), url: window.__partsUrl, via: window.__viaBrowser })`);
            assert(got.text === 'שלום לכל הסטודנטים.' && /:streamGenerateContent\?alt=sse&key=/.test(got.url) && got.via === 1, JSON.stringify(got));
            await ev(`document.querySelector('.sm-ai-entry.is-open [data-delete-entry]').click(); document.querySelector('.sm-ai-entry.is-open [data-delete-entry]').click();`);
            // The connection is lost in the middle: half an answer is not saved
            await ev((parts) => { window.__parts = parts; }, [{ raw: part('חצי ') }]);
            await ev(`document.getElementById('sm-ai-q').value = 'שאלה שנקטעה'; document.getElementById('sm-ai-send').click();`);
            await until('cut off', `document.getElementById('sm-ai-notice').textContent.includes('נקטע')`);
            assert(await ev(`document.querySelectorAll('.sm-ai-entry').length`) === n, 'half an answer was saved');
            await ev(`window.__parts = null; delete window.CapacitorWebFetch; window.SemesteroStudyPanel.quietSeconds = 90; document.getElementById('sm-ai-q').value = '';`);
        });

        await test('only Gemini models that work with the key are used, and failed ones are remembered', async () => {
            const day = JSON.stringify({ error: { code: 429, details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' }] }, { retryDelay: '30s' }] } });
            const run = (status) => ev(async (st) => {
                const real = window.fetch;
                const asked = [];
                let lists = 0;
                window.fetch = async (u, o) => {
                    const m = (/models\/([^:?]+):/.exec(u) || [])[1];
                    if (!m) { lists++; return new Response(JSON.stringify({ models: ['gemini-3.7-flash', 'gemini-4-argon', 'gemini-2.5-flash', 'gemini-4-carbon', 'gemini-3.5-flash-lite', 'gemini-helium', 'gemini-nano-banana-3', 'gemini-3.8-flash', 'gemini-old'].map((id) => ({ name: 'models/' + id, displayName: id, supportedGenerationMethods: ['generateContent'], description: id === 'gemini-old' ? 'Deprecated' : '' })) }), { status: 200 }); }
                    asked.push(m);
                    const [code, body] = st[m] || [200, ''];
                    return new Response(code === 200 ? JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) : body, { status: code });
                };
                const text = await window.SemesteroAI.callAI({ userPrompt: 'q', configOverride: { provider: 'gemini', apiKey: 'models-key', model: 'gemini-3.8-flash' } }).catch((e) => e.message).finally(() => { window.fetch = real; });
                return { asked, lists, text };
            }, status);
            await ev(`localStorage.removeItem('semestero_ai_gemini_models_v1')`);
            // The daily quota is used up, and the next model is not there: both are tried once, and not again
            const used = { 'gemini-3.8-flash': [429, day], 'gemini-helium': [404, ''] };
            assert.deepStrictEqual(await run(used), { asked: ['gemini-3.8-flash', 'gemini-helium', 'gemini-3.5-flash-lite'], lists: 1, text: 'ok' });
            assert.deepStrictEqual(await run(used), { asked: ['gemini-3.5-flash-lite'], lists: 0, text: 'ok' });
            // Nothing is left: the message says when it starts again, and a paid model is never used by itself
            const none = await run({ ...used, 'gemini-3.5-flash-lite': [429, day] });
            assert(/המכסה היומית.*\d\d:\d\d/.test(none.text) && !none.asked.includes('gemini-4-carbon'), JSON.stringify(none));
            // The next day the chosen model is used again
            await ev(`(() => { const m = JSON.parse(localStorage.getItem('semestero_ai_gemini_models_v1')); m.off['gemini-3.8-flash'].until = Date.now() - 1; localStorage.setItem('semestero_ai_gemini_models_v1', JSON.stringify(m)); })()`);
            assert.deepStrictEqual(await run({}), { asked: ['gemini-3.8-flash'], lists: 0, text: 'ok' });
            // A short overload gets one more try
            const busy = await run({ 'gemini-3.8-flash': [503, ''] });
            assert.deepStrictEqual(busy.asked.slice(0, 2), ['gemini-3.8-flash', 'gemini-3.8-flash']);
            // A wrong key is not a matter of models
            const wrong = await run({ 'gemini-3.8-flash': [400, 'API key not valid'], 'gemini-3.5-flash-lite': [400, 'API key not valid'] });
            assert(/לא מקבל את מפתח ה-AI/.test(wrong.text) && wrong.asked.length === 1, JSON.stringify(wrong));
            assert(!(await ev(`localStorage.getItem('semestero_ai_gemini_models_v1')`)).includes('models-key'), 'the key itself was stored');
            await ev(`localStorage.removeItem('semestero_ai_gemini_models_v1')`);
        });

        await test('OpenAI and Claude answers are read in parts', async () => {
            const data = (list) => list.map((d) => `data: ${typeof d === 'string' ? d : JSON.stringify(d)}\n\n`).join('');
            const got = await ev(async (openai, claude) => {
                const real = window.fetch;
                const out = [];
                for (const [provider, body] of [['openai', openai], ['anthropic', claude]]) {
                    const seen = [];
                    let sent;
                    window.fetch = async (u, o) => { sent = JSON.parse(o.body).stream; return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }); };
                    const text = await window.SemesteroAI.callAI({ userPrompt: 'q', configOverride: { provider, apiKey: 'k', model: 'm' }, onText: (t) => seen.push(t) }).finally(() => { window.fetch = real; });
                    out.push({ text, seen, sent });
                }
                return out;
            }, data([{ choices: [{ delta: { role: 'assistant' } }] }, { choices: [{ delta: { content: 'א' } }] }, { choices: [{ delta: { content: 'ב' }, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]']),
            `event: message_start\n${data([{ type: 'message_start' }, { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'x' } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'א' } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'ב' } }, { type: 'message_stop' }])}`);
            got.forEach((g) => assert.deepStrictEqual(g, { text: 'אב', seen: ['א', 'אב'], sent: true }));
        });

        await test("Pangea's own link updates title, progress, bookmark and AI history", async () => {
            const before = await ev(readerTitle);
            await ev(`(() => { const d = document.getElementById('v331-study-iframe').contentDocument; const a = Array.from(d.querySelectorAll('a[href]')).find(x => { try { return decodeURI(x.href).includes('SLD2_008'); } catch (_) { return false; } }); a.dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, view: d.defaultView })); })()`);
            await until('title change', `${readerTitle} !== ${JSON.stringify(before)} && ${readerTitle}.includes('8')`);
            await until('chapter 8 loaded', article);
            await delay(500);
            assert(await ev(readerTitle) === eight.title, `${await ev(readerTitle)} != ${eight.title}`);
            assert(await ev(`document.querySelectorAll('.sm-ai-entry').length === 0 && document.getElementById('sm-ai-page').textContent.trim()`) === eight.title, 'AI panel did not follow');
            await shot('06_tablet_next_page');
            await ev(`document.getElementById('v338-study-mark-done-btn').click()`);
            const st = await ev(`JSON.parse(localStorage.getItem(window.getSemesteroStudyStoreKey()))`);
            assert(JSON.stringify(st.progress).includes('8') && !/\b7\b/.test(JSON.stringify((Object.values(st.progress).find((x) => (x.done || []).length) || {}).done)), JSON.stringify(st.progress));
            await ev(`window._v333OnPangeaRootBack()`);
            await until('back to 7', `${readerTitle} === ${JSON.stringify(seven.title)} && document.querySelectorAll('.sm-ai-entry').length === 2`);
        });

        await test('an answer is saved to the page where it was asked', async () => {
            await until('chapter 7 loaded', article);
            await ev(`window.__aiDelay = 900; document.getElementById('sm-ai-q').value = 'שאלה לפני מעבר'; document.getElementById('sm-ai-send').click();`);
            await openChapter(eight);
            await delay(1500);
            assert(await ev(`document.querySelectorAll('.sm-ai-entry').length`) === 0, 'answer landed on the wrong page');
            await openChapter(seven);
            await until('three saved', `document.querySelectorAll('.sm-ai-entry').length === 3`);
        });

        await test('history survives a reload', async () => {
            await send('Page.reload');
            await delay(500);
            await until('app start', `Boolean(window.gameState && window.gameState.courses && window.SemesteroStudyPanel && window.renderV331StudyWorkspace)`, 30000);
            await delay(1500);
            await ev((next) => { window.__next = encodeURI(next); window.setActiveMainTab('study'); }, eight.url);
            await delay(500);
            await ev(() => { const k = window.getSemesteroStudyStoreKey(); const st = JSON.parse(localStorage.getItem(k)); st.viewMode = 'reader'; localStorage.setItem(k, JSON.stringify(st)); window.renderV331StudyWorkspace(); });
            await until('reader', `Boolean(document.getElementById('v340-ai-pangea-btn'))`);
            await ev(`document.getElementById('v340-ai-pangea-btn').click()`);
            await until('history', `document.querySelectorAll('.sm-ai-entry').length === 3 && Boolean(document.querySelector('.sm-ai-answer .katex'))`);
        });

        await test('phone: full screen, and closes back to the reader', async () => {
            await size(390, 844, true);
            await delay(500);
            const r = await ev(`(() => { const b = document.getElementById('sm-ai-panel').getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, iw: innerWidth, ih: innerHeight, top: document.elementFromPoint(195, 400).closest('#sm-ai-panel') !== null }; })()`);
            assert(r.l === 0 && r.t === 0 && r.w === r.iw && r.h === r.ih && r.top, JSON.stringify(r));
            await shot('07_phone');
            await ev(`document.querySelector('[data-act=close]').click()`);
            assert(await ev(`!document.getElementById('sm-ai-panel') && Boolean(document.getElementById('v340-ai-pangea-btn').getClientRects().length)`));
            await shot('08_phone_reader');
        });

        const askShown = `(() => { const b = document.getElementById('v331-study-iframe').contentDocument.querySelector('[data-semestero-ui=ask]'); return Boolean(b) && b.style.display === 'block'; })()`;
        const boxes = () => ev(`(() => { const f = document.getElementById('v331-study-iframe'), d = f.contentDocument, o = f.getBoundingClientRect(); const at = (r) => ({ x: o.left + r.left, y: o.top + r.top, w: r.width, h: r.height }); const p = Array.from(d.querySelectorAll('article p')).filter((x) => x.textContent.trim().length > 20); const s = d.getSelection(); return { first: at(p[0].getBoundingClientRect()), last: at(p[p.length - 1].getBoundingClientRect()), sel: s.rangeCount ? at(s.getRangeAt(0).getBoundingClientRect()) : null, text: String(s), ask: at(d.querySelector('[data-semestero-ui=ask]').getBoundingClientRect()), bottom: o.bottom }; })()`);
        const clearSelection = async () => { await ev(`document.getElementById('v331-study-iframe').contentDocument.getSelection().removeAllRanges()`); await delay(300); };
        const other = uniq.find((c) => !/SLD2_00[78]/.test(c.url));
        const penWords = async (mobileScreen) => {
            // The sign-in window that a guest gets after a while would take the taps
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active'))`); await delay(400);
            await send('Emulation.setTouchEmulationEnabled', { enabled: mobileScreen, maxTouchPoints: 5 });
            await ev(`document.getElementById('v340-ai-pangea-btn').click()`);
            await until('the panel', `Boolean(document.querySelector('.sm-ai-empty'))`);
            const text = await ev(`document.querySelector('.sm-ai-empty').textContent + (document.getElementById('sm-pen-tools') ? 'עט' : '')`);
            return { text, close: () => ev(`document.querySelector('#sm-ai-panel [data-act=close]').click()`) };
        };

        if (!LIVE) await test('phone: a selected word can be asked about, the button is clear of the handles, and nothing is said about a pen', async () => {
            await openChapter(other); await delay(500);
            const p = await penWords(true);
            assert(/לסמן בו טקסט/.test(p.text) && !/עט/.test(p.text), p.text);
            await shot('07c_phone_empty');
            await p.close(); await delay(300);
            const { first } = await boxes();
            const x = first.x + 60, y = first.y + 9;
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await delay(300);
            // Chrome on a computer does not select on a long press, so the word that Android would select is selected here
            await ev(`(() => { const d = document.getElementById('v331-study-iframe').contentDocument; const t = d.querySelector('#t1').firstChild; const r = d.createRange(); r.setStart(t, 6); r.setEnd(t, 12); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
            await until('the ask button', askShown, 4000);
            await delay(400);
            const b = await boxes();
            assert(b.text.trim(), 'nothing selected');
            assert(b.ask.y >= b.sel.y + b.sel.h + 35 && b.ask.y + b.ask.h <= b.bottom, JSON.stringify(b));
            await shot('07b_phone_selection');
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.ask.x + b.ask.w / 2, y: b.ask.y + b.ask.h / 2 }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await until('the text is in the question', `document.querySelectorAll('.sm-ai-att').length === 1`);
            await shot('07d_phone_question');
            await ev(`document.querySelector('[data-remove-att]').click()`);
            await ev(`document.querySelector('#sm-ai-panel [data-act=pick]').click()`); await delay(300);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await until('a tapped paragraph is in the question', `document.querySelectorAll('.sm-ai-att').length === 1`);
            await ev(`document.querySelector('[data-remove-att]').click()`);
            await p.close();
        });
        if (!LIVE) await test('computer: dragging the mouse selects, also past the end of the material, and nothing is said about a pen', async () => {
            await size(1366, 850); await delay(500);
            const p = await penWords(false);
            assert(!/עט/.test(p.text), p.text);
            await shot('07e_computer_empty');
            await p.close(); await delay(300);
            const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
            const drag = async (x1, y1, x2, y2) => { await mouse('mousePressed', x1, y1); await mouse('mouseMoved', (x1 + x2) / 2, (y1 + y2) / 2); await mouse('mouseMoved', x2, y2); await mouse('mouseReleased', x2, y2); };
            await clearSelection();
            let b = await boxes();
            await drag(b.first.x + 20, b.first.y + 9, b.first.x + 200, b.first.y + 9);
            await until('ask button', askShown);
            b = await boxes();
            assert(b.ask.y - (b.sel.y + b.sel.h) < 20, 'the button is far from a mouse selection');
            await shot('07f_computer_selection');
            const ask = async (what) => { const c = await boxes(); await mouse('mousePressed', c.ask.x + c.ask.w / 2, c.ask.y + c.ask.h / 2); await mouse('mouseReleased', c.ask.x + c.ask.w / 2, c.ask.y + c.ask.h / 2); await until(what, `document.querySelectorAll('.sm-ai-att').length >= 1`); await ev(`document.querySelectorAll('[data-remove-att]').forEach((x) => x.click())`); await ev(`document.querySelector('#sm-ai-panel [data-act=close]').click()`); await delay(300); };
            await ask('the text is in the question');
            // From inside the material to an element after it
            await ev(`(() => { const d = document.getElementById('v331-study-iframe').contentDocument; const end = d.createElement('div'); end.id = 'after'; end.textContent = 'end'; d.body.appendChild(end); const p = Array.from(d.querySelectorAll('article p')).find((x) => x.textContent.trim().length > 20); p.scrollIntoView({ block: 'center' }); const r = d.createRange(); r.setStart(p, 0); r.setEnd(end, 1); const s = d.getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
            await until('ask button after dragging too far', askShown);
            await ev(`document.getElementById('v331-study-iframe').contentDocument.querySelector('[data-semestero-ui=ask]').click()`);
            await until('the text is in the question', `document.querySelectorAll('.sm-ai-att').length >= 1`);
            await ev(`document.getElementById('v331-study-iframe').contentDocument.getElementById('after').remove(); while (document.querySelector('[data-remove-att]')) document.querySelector('[data-remove-att]').click(); document.querySelector('#sm-ai-panel [data-act=close]').click()`);
        });
        if (!LIVE) await test('tablet: the panel tells about the pen', async () => {
            await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 1280, screenWidth: 800, screenHeight: 1280, deviceScaleFactor: 1, mobile: true }); await delay(400);
            // The release machine runs Windows, where the app waits for a real pen, so the tablet says here that it is one
            await ev(`Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 16; SM-X920)', configurable: true })`);
            const p = await penWords(true);
            assert(/עט/.test(p.text), p.text);
            await p.close();
            await ev(`delete navigator.userAgent`);
            await send('Emulation.setTouchEmulationEnabled', { enabled: false });
            await openChapter(seven); await delay(300);
        });

        await test('portrait tablet: a sheet under the page, which stays uncovered', async () => {
            await size(800, 1280);
            await delay(300);
            await ev(`document.getElementById('v340-ai-pangea-btn').click()`);
            await delay(400);
            // The app's top bar moves when the pointer first moves, and takes the page along
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 300 });
            await delay(500);
            const sheet = () => ev(`(() => { const b = document.getElementById('sm-ai-panel').getBoundingClientRect(), f = document.getElementById('v331-study-iframe').getBoundingClientRect(), g = document.getElementById('sm-ai-grip').getBoundingClientRect(); return { top: b.top, h: b.height, w: b.width, pageBottom: f.bottom, pageH: f.height, pageW: f.width, gx: g.left + g.width / 2, gy: g.top + g.height / 2 }; })()`);
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active'))`);
            await delay(300);
            const r = await sheet();
            assert(r.top >= r.pageBottom && r.pageW > 700 && r.w > 700 && r.pageH > r.h, JSON.stringify(r));
            const drag = async (from, to) => { for (const [type, y] of [['mousePressed', from], ['mouseMoved', (from + to) / 2], ['mouseMoved', to], ['mouseReleased', to]]) await send('Input.dispatchMouseEvent', { type, x: r.gx, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }); };
            await drag(r.gy, r.gy - 200);
            const tall = await sheet();
            assert(tall.h > r.h + 150 && tall.top >= tall.pageBottom, JSON.stringify(tall));
            await drag(tall.gy, tall.gy + 1000);
            const low = await sheet();
            assert(low.h >= 200 && low.h < r.h && low.top >= low.pageBottom, JSON.stringify(low));
            assert(await ev(`localStorage.getItem('semestero_ai_sheet_height')`) === '20', 'the height is not remembered');
            await drag(low.gy, r.gy);
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active'))`);
            await delay(400);
            await shot('09_tablet_portrait');
            await size(1366, 850);
            await delay(300);
            await ev(`document.querySelectorAll('.modal.active, .modal-overlay.active').forEach((m) => m.classList.remove('active')); document.body.classList.add('a11y-light-mode')`);
            await delay(300);
            await shot('10_desktop_light');
            await ev(`document.body.classList.remove('a11y-light-mode'); window.SemesteroStudyPanel.close()`);
        });

        await test('tablet: the bottom bar does not cover the page or the panel', async () => {
            await size(800, 1280);
            await ev(`(() => { document.documentElement.classList.add('is-mobile-device'); const s = document.getElementById('v335-reader-shell'); window.__wasFull = s.classList.contains('v3312-true-fullscreen'); s.classList.remove('v3312-true-fullscreen'); window.SemesteroStudyPanel.open(); })()`);
            await delay(300);
            // The earlier change of size looks like an open keyboard, which hides the bottom bar
            await ev(`document.activeElement.blur(); document.documentElement.classList.remove('mobile-keyboard-open'); document.body.classList.remove('mobile-keyboard-open'); window.dispatchEvent(new Event('resize'));`);
            await delay(500);
            const b = await ev(`(() => { const nav = document.querySelector('.nav-tabs-left').getBoundingClientRect(); return { nav: nav.top, h: nav.height, end: innerHeight, panel: document.getElementById('sm-ai-panel').getBoundingClientRect().bottom, shell: document.getElementById('v335-reader-shell').getBoundingClientRect().bottom }; })()`);
            assert(b.h > 40 && b.nav + b.h >= b.end - 1 && b.panel <= b.nav && b.shell <= b.nav && b.shell > b.nav - 40, JSON.stringify(b));
            await shot('14_tablet_bottom_bar');
            await ev(`(() => { window.SemesteroStudyPanel.close(); document.documentElement.classList.remove('is-mobile-device'); document.getElementById('v335-reader-shell').classList.toggle('v3312-true-fullscreen', window.__wasFull); })()`);
            await size(1366, 850);
            await delay(300);
        });

        if (!LIVE) await test('the Android app proxy address is accepted by the reader', async () => {
            await ev(`window._v342PangeaHtmlCache.clear(); window.__proxyUrl = true;`);
            await openChapter(eight);
            await delay(600);
            assert(await ev(article), 'fell back to the untracked site');
            assert(await ev(`document.getElementById('v331-study-iframe').hasAttribute('srcdoc')`));
        });

        // ---- Circling with a pen ----
        const FRAME = `document.getElementById('v331-study-iframe')`;
        const pen = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen' });
        // Where an element of the page is on the screen, after scrolling to it
        const placeOf = async (find) => {
            await ev(`(() => { const d = ${FRAME}.contentDocument; (${find})(d).scrollIntoView({ block: 'center', behavior: 'instant' }); })()`);
            await delay(150);
            return ev(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = (${find})(${FRAME}.contentDocument).getBoundingClientRect(); return { x: f.left + r.left + r.width / 2, y: f.top + r.top + r.height / 2, w: r.width, h: r.height }; })()`);
        };
        const draw = async (points) => {
            await pen('mousePressed', ...points[0]);
            for (const p of points.slice(1)) await pen('mouseMoved', ...p);
            await pen('mouseReleased', ...points[points.length - 1]);
        };
        const circle = (r, grow = 14) => Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * 2 * Math.PI; return [r.x + Math.cos(a) * (r.w / 2 + grow) * 1.2, r.y + Math.sin(a) * (r.h / 2 + grow) * 1.1]; });
        const lastPrompt = () => ev(`(() => { const b = window.__ai[window.__ai.length - 1]; const p = b.contents[b.contents.length - 1].parts; return { text: p[p.length - 1].text, images: p.filter((x) => x.inlineData).length, count: window.__ai.length }; })()`);
        const answered = (count) => until('answer to the circle', `window.__ai.length === ${count} && document.getElementById('sm-ai-thinking').hidden`);
        const formula = `(d) => d.querySelector('article mjx-container[display=true] mjx-math')`;
        const picture = `(d) => d.querySelector('article img')`;

        if (!LIVE) await test('pen: a circled formula or diagram is asked about at once', async () => {
            await ev(`window.SemesteroPenNotes.pick('ask')`);
            await ev(`window.__aiDelay = 50; window.__aiFail = ''; window.SemesteroStudyPanel.close(); window.__ai.length = 0;`);
            // The sample page has neither the styles of the formulas nor the real picture, so give both a size
            await ev(`(() => { const d = ${FRAME}.contentDocument; const s = d.createElement('style'); s.textContent = 'mjx-container{display:block;text-align:center;margin:30px 0} mjx-math{display:inline-block;width:160px;height:44px;overflow:hidden} article img{display:block;width:200px;height:100px;margin:30px auto} article p{margin:30px 0}'; d.head.appendChild(s); })()`);
            await draw(circle(await placeOf(formula)));
            await answered(1);
            const one = await lastPrompt();
            assert(one.text.includes('Formula: $$') && one.text.includes('הסבר לי את מה שסימנתי') && one.images === 0, one.text);
            await draw(circle(await placeOf(picture)));
            await answered(2);
            assert((await lastPrompt()).images === 1, 'the diagram was not sent');
            assert(await ev(`${FRAME}.contentDocument.getSelection().isCollapsed && ${FRAME}.contentDocument.querySelector('[data-semestero-ui=ask]').style.display !== 'block'`), 'the pen also selected text');
            await shot('11_pen');
        });

        if (!LIVE) await test('pen: only the circled words are taken', async () => {
            const words = await ev(`(() => { const d = ${FRAME}.contentDocument; const t = d.getElementById('t1').firstChild; const r = d.createRange(); const all = t.nodeValue.trim().split(' '); window.__word = (dd) => { const at = t.nodeValue.indexOf(all[1]); r.setStart(t, at); r.setEnd(t, at + all[1].length); return { scrollIntoView: (o) => dd.getElementById('t1').scrollIntoView(o), getBoundingClientRect: () => r.getBoundingClientRect() }; }; return all; })()`);
            await draw(circle(await placeOf('window.__word'), 4));
            await answered(3);
            const got = await lastPrompt();
            assert(got.text.includes(`"""${words[1]}"""`), got.text);
        });

        if (!LIVE) await test('pen: a tap, an open line, a finger and a pen without an AI send nothing', async () => {
            const at = await placeOf(formula);
            await draw([[at.x, at.y], [at.x + 2, at.y + 1]]);
            await draw([[at.x, at.y - 60], [at.x + 4, at.y - 20], [at.x, at.y + 20], [at.x + 3, at.y + 70]]);
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x - 60, y: at.y - 40, button: 'left', buttons: 1, clickCount: 1 });
            for (const p of circle(at)) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p[0], y: p[1], button: 'left', buttons: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x - 60, y: at.y - 40, button: 'left', clickCount: 1 });
            await ev(`${FRAME}.contentDocument.getSelection().removeAllRanges(); window.__cfg = window.SemesteroAI.loadConfig(); window.SemesteroAI.saveConfig({ provider: 'gemini', apiKey: '', model: '' });`);
            await draw(circle(at));
            await ev(`window.SemesteroAI.saveConfig(window.__cfg)`);
            await delay(500);
            assert(await ev(`window.__ai.length`) === 3, 'something was sent');
        });

        if (!LIVE) await test('pen: on an upright tablet the circled part stays in view above the answer', async () => {
            await ev(`window.SemesteroStudyPanel.close()`);
            await size(800, 1280);
            await delay(400);
            await ev(`(() => { const d = ${FRAME}.contentDocument; const s = d.createElement('div'); s.id = 'pad'; s.style.height = '2000px'; d.querySelector('article').append(s); d.querySelector('article').prepend(s.cloneNode()); })()`);
            // Low on the page, where the sheet is about to open
            await ev(`(() => { const d = ${FRAME}.contentDocument; const r = (${formula})(d).getBoundingClientRect(); d.defaultView.scrollBy({ top: r.bottom - d.defaultView.innerHeight + 60, behavior: 'instant' }); })()`);
            await delay(150);
            const at = await ev(`(() => { const f = ${FRAME}.getBoundingClientRect(); const r = (${formula})(${FRAME}.contentDocument).getBoundingClientRect(); return { x: f.left + r.left + r.width / 2, y: f.top + r.top + r.height / 2, w: r.width, h: r.height }; })()`);
            await draw(circle(at));
            await answered(4);
            const v = await ev(`(() => { const d = ${FRAME}.contentDocument; const r = (${formula})(d).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: d.defaultView.innerHeight }; })()`);
            assert(v.top >= 0 && v.bottom <= v.h && v.h < at.y, JSON.stringify(v));
            await shot('12_pen_upright');
            // Leaving the text box moves the page in the middle of the next circle
            await ev(`document.getElementById('sm-ai-q').focus()`);
            await delay(500);
            const before = await ev(`${FRAME}.getBoundingClientRect().top`);
            await draw(circle(await placeOf(formula)));
            await answered(5);
            assert(await ev(`${FRAME}.getBoundingClientRect().top`) !== before, 'the page did not move, so this checked nothing');
            assert((await lastPrompt()).text.includes('Formula: $$'));
            await ev(`${FRAME}.contentDocument.querySelectorAll('#pad').forEach((x) => x.remove())`);
            await size(1366, 850);
            await delay(300);
        });

        if (!LIVE) await test('pen: a question being written is not sent before its time', async () => {
            await ev(`document.getElementById('sm-ai-q').value = 'למה יש כאן שבר?'`);
            await draw(circle(await placeOf(formula)));
            await until('circled part added', `document.querySelectorAll('.sm-ai-att').length === 1`);
            await delay(300);
            assert(await ev(`window.__ai.length === 5 && document.getElementById('sm-ai-q').value`) === 'למה יש כאן שבר?');
            await ev(`document.getElementById('sm-ai-send').click()`);
            await answered(6);
            assert((await lastPrompt()).text.includes('למה יש כאן שבר?'));
        });

        const retry = () => ev(`document.querySelector('#sm-ai-notice [data-act=retry]').click()`);
        const failedOnce = () => until('message', `!document.getElementById('sm-ai-notice').hidden && document.getElementById('sm-ai-thinking').hidden`);
        if (!LIVE) await test('after a failed question the next circle and the next typed question are sent', async () => {
            await ev(`window.__offline = true`);
            await draw(circle(await placeOf(formula)));
            await failedOnce();
            assert(/אין חיבור לאינטרנט/.test(await ev(`document.getElementById('sm-ai-notice').textContent`)), 'the message is not clear');
            await shot('13_offline');
            await ev(`window.__offline = false`);
            await draw(circle(await placeOf(picture)));
            await answered(7);
            const next = await lastPrompt();
            assert(next.images === 1 && !next.text.includes('Formula: $$'), `the failed circle joined the next one: ${next.text}`);
            // The same after a typed question that failed
            await ev(`window.__offline = true; document.getElementById('sm-ai-q').value = 'שאלה שנכשלה'; document.getElementById('sm-ai-send').click();`);
            await failedOnce();
            await ev(`window.__offline = false`);
            await draw(circle(await placeOf(formula)));
            await answered(8);
            const third = await lastPrompt();
            assert(third.text.includes('Formula: $$') && !third.text.includes('שאלה שנכשלה'), third.text);
            assert(await ev(`document.getElementById('sm-ai-q').value`) === 'שאלה שנכשלה', 'the typed question was lost');
            // And a typed question after a circle that failed
            await ev(`window.__offline = true; document.getElementById('sm-ai-q').value = '';`);
            await draw(circle(await placeOf(formula)));
            await failedOnce();
            await ev(`window.__offline = false; document.getElementById('sm-ai-q').value = 'שאלה חדשה'; document.getElementById('sm-ai-send').click();`);
            await answered(9);
            const typed = await lastPrompt();
            assert(typed.text === 'Question: שאלה חדשה', typed.text);
        });

        if (!LIVE) await test('one tap sends a failed circle again', async () => {
            await ev(`window.__offline = true; document.getElementById('sm-ai-q').value = '';`);
            await draw(circle(await placeOf(formula)));
            await failedOnce();
            await ev(`document.getElementById('sm-ai-q').value = 'שאלה אחרת'; window.__offline = false;`);
            await retry();
            await answered(10);
            const got = await lastPrompt();
            assert(got.text.includes('Formula: $$') && got.text.includes('הסבר לי את מה שסימנתי') && !got.text.includes('שאלה אחרת'), got.text);
            assert(await ev(`document.getElementById('sm-ai-notice').hidden && document.getElementById('sm-ai-q').value`) === 'שאלה אחרת', 'the new question was lost');
            // A diagram that did not load is loaded again
            await ev(`document.getElementById('sm-ai-q').value = ''; window.__noPictures = true; (${picture})(${FRAME}.contentDocument).src = 'https://idofangbentov.uk/Technion/SLD2/e.excalidraw.svg';`);
            await draw(circle(await placeOf(picture)));
            await failedOnce();
            assert(await ev(`window.__ai.length`) === 10, 'sent without the diagram');
            await ev(`window.__noPictures = false`);
            await retry();
            await answered(11);
            assert((await lastPrompt()).images === 1, 'the diagram was not sent');
        });

        if (!LIVE) await test('pen: a circle left open closes itself, and a tick asks nothing', async () => {
            const n = await ev(`window.__ai.length`);
            const at = await placeOf(formula);
            // Three quarters of a circle: far from closed
            await draw(circle(at).slice(0, Math.ceil(circle(at).length * 0.72)));
            await answered(n + 1);
            assert((await lastPrompt()).text.includes('Formula: $$'));
            await draw([[at.x - 30, at.y], [at.x - 20, at.y + 8], [at.x - 10, at.y + 20], [at.x + 5, at.y], [at.x + 25, at.y - 25], [at.x + 50, at.y - 55]]);
            await delay(300);
            assert(await ev(`window.__ai.length`) === n + 1, 'a tick was sent');
        });

        if (!LIVE) await test('pen: a diagonal marks a rectangle, and a line under words marks them', async () => {
            const n = await ev(`window.__ai.length`);
            const line = (x1, y1, x2, y2, bend = 0) => Array.from({ length: 21 }, (_, i) => { const t = i / 20; const s = Math.sin(t * Math.PI) * bend; return [x1 + (x2 - x1) * t + s, y1 + (y2 - y1) * t + s]; });
            // Any of the four directions, with the bend of a hand
            const ways = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
            for (let i = 0; i < ways.length; i++) {
                const p = await placeOf(formula);
                const [a, b] = [ways[i][0] * (p.w / 2 + 14), ways[i][1] * (p.h / 2 + 14)];
                await draw(line(p.x + a, p.y + b, p.x - a, p.y - b, 7));
                await answered(n + 1 + i);
                assert((await lastPrompt()).text.includes('Formula: $$'), `direction ${i}`);
            }
            // The rectangle is seen while drawing, and it does not appear while circling
            const pic = await placeOf(picture);
            const stroke = line(pic.x - pic.w / 2 - 8, pic.y - pic.h / 2 - 8, pic.x + pic.w / 2 + 8, pic.y + pic.h / 2 + 8);
            const box = () => ev(`(() => { const p = [...${FRAME}.contentDocument.querySelectorAll('[data-semestero-ui=pen] path[stroke-dasharray]')].pop(); return p ? p.getAttribute('d') : ''; })()`);
            await pen('mousePressed', ...stroke[0]);
            for (const p of stroke.slice(1)) await pen('mouseMoved', ...p);
            assert(/^M.*L.*L.*L.*Z$/.test(await box()), 'no rectangle while drawing');
            await shot('17_rectangle');
            await pen('mouseReleased', ...stroke[20]);
            await answered(n + 5);
            assert((await lastPrompt()).images === 1, 'the diagram was not sent');
            const round = circle(await placeOf(formula));
            await pen('mousePressed', ...round[0]);
            for (const p of round.slice(1)) { await pen('mouseMoved', ...p); assert(!(await box()), 'a rectangle flickers while circling'); }
            await pen('mouseReleased', ...round[24]);
            await answered(n + 6);
            // Under one word: that word, and nothing from the line below
            const words = await ev(`${FRAME}.contentDocument.getElementById('t1').firstChild.nodeValue.trim().split(' ')`);
            const word = await placeOf('window.__word');
            await draw(line(word.x - word.w / 2, word.y + word.h / 2 + 2, word.x + word.w / 2, word.y + word.h / 2 + 4));
            await answered(n + 7);
            assert((await lastPrompt()).text.includes(`"""${words[1]}"""`), (await lastPrompt()).text);
        });

        if (!LIVE) await test('an explanation gets its own title, and shows what was marked', async () => {
            const n = await ev(`window.__ai.length`);
            await ev(`window.__answer = 'TITLE: מאמצי גזירה, רש"י\\n\\nהסבר על הנוסחה.\\n\\nNEED: התרשים של הקורה'`);
            await draw(circle(await placeOf(picture)));
            await answered(n + 1);
            const card = () => ev(`(() => { const c = document.querySelector('.sm-ai-entry.is-open'); return { title: c.querySelector('.sm-ai-q span').textContent, asked: c.querySelectorAll('.sm-ai-asked').length, answer: [...c.querySelectorAll('.sm-ai-answer')].map((a) => a.textContent.trim()), pictures: [...c.querySelectorAll('.sm-ai-ref img')].map((i) => i.naturalWidth > 0), need: (c.querySelector('.sm-ai-need span') || {}).textContent || '', turns: c.querySelectorAll('.sm-ai-turn').length }; })()`);
            let c = await card();
            assert.deepStrictEqual(c, { title: 'מאמצי גזירה, רש"י', asked: 0, answer: ['הסבר על הנוסחה.'], pictures: [], need: 'חסר ל-AI: התרשים של הקורה', turns: 1 });
            await ev(`document.querySelector('.sm-ai-entry.is-open [data-marks]').click()`);
            await delay(300);
            c = await card();
            assert.deepStrictEqual(c.pictures, [true], 'the marked diagram is not shown');
            await shot('15_title_and_marks');
            await ev(`document.querySelector('.sm-ai-entry.is-open [data-marks]').click()`);
            assert.strictEqual((await card()).pictures.length, 0, 'the second tap does not close it');
        });

        if (!LIVE) await test('a conversation goes on in the same card, with more marked for it', async () => {
            const n = await ev(`window.__ai.length`);
            const cards = await ev(`document.querySelectorAll('.sm-ai-entry').length`);
            await ev(`window.__answer = 'המשך ההסבר.'; document.querySelector('.sm-ai-entry.is-open .sm-ai-entry-foot > [data-continue]').click()`);
            assert(await ev(`!document.getElementById('sm-ai-talk').hidden && document.getElementById('sm-ai-talk').textContent.includes('מאמצי גזירה')`), 'the composer does not say what it continues');
            await draw(circle(await placeOf(formula)));
            await until('added', `document.querySelectorAll('.sm-ai-att').length === 1`);
            await delay(200);
            assert(await ev(`window.__ai.length`) === n, 'sent before its time');
            await ev(`document.getElementById('sm-ai-q').value = 'ומה עם הנוסחה?'; document.getElementById('sm-ai-send').click()`);
            await answered(n + 1);
            const sent = await ev(`(() => { const b = window.__ai[window.__ai.length - 1]; return { roles: b.contents.map((c) => c.role), first: b.contents[0].parts[0].text, last: b.contents[2].parts.map((p) => p.text || 'picture'), sys: b.systemInstruction.parts[0].text }; })()`);
            assert.deepStrictEqual(sent.roles, ['user', 'model', 'user']);
            assert(sent.last[0] === 'picture' && sent.last.length === 2 && sent.last[1].includes('Formula: $$') && sent.last[1].includes('ומה עם הנוסחה?') && !sent.sys.includes('TITLE'), JSON.stringify(sent.last));
            const c = await ev(`(() => { const c = document.querySelector('.sm-ai-entry.is-open'); return { cards: document.querySelectorAll('.sm-ai-entry').length, turns: c.querySelectorAll('.sm-ai-turn').length, asked: c.querySelector('.sm-ai-asked').textContent, need: Boolean(c.querySelector('.sm-ai-need')), talk: !document.getElementById('sm-ai-talk').hidden }; })()`);
            assert.deepStrictEqual(c, { cards, turns: 2, asked: 'ומה עם הנוסחה?', need: false, talk: true });
            await shot('16_conversation');
            // After the conversation is ended, a circle is a new question again
            await ev(`document.querySelector('[data-act=talk-end]').click()`);
            await draw(circle(await placeOf(formula)));
            await answered(n + 2);
            assert.strictEqual(await ev(`document.querySelectorAll('.sm-ai-entry').length`), cards + 1);
            await ev(`window.__answer = ''`);
        });

        if (!LIVE) await test('the answer is shown while it is written, and the steps follow it', async () => {
            const part = (text, end) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...(end ? { finishReason: 'STOP' } : {}) }] })}\n\n`;
            // Each part waits until the step before it was seen, so a slow computer misses nothing
            await ev((parts) => { window.__gate = 0; window.__parts = parts; }, [{ gate: 1, raw: part('TITLE: שיווי משקל\n\nשורה ראשונה.\n\n$$x =') }, { gate: 2, raw: part(' 1$$\n\nסוף.', true) }]);
            await ev(`document.getElementById('sm-ai-q').value = 'שאלה'; document.getElementById('sm-ai-send').click()`);
            const now = `(document.querySelector('.sm-ai-flow .is-now') || {}).textContent`;
            await until('thinking', `${now} === 'חושב'`); await ev(`window.__gate = 1`);
            await until('first line', `${now} === 'כותב תשובה' && document.getElementById('sm-ai-live').textContent.trim() === 'שורה ראשונה.'`);
            assert(await ev(`document.getElementById('sm-ai-pending-q').textContent`) === 'שיווי משקל', 'the title did not appear');
            await shot('17_writing');
            const inSight = (q) => ev(`(() => { const a = [...document.querySelectorAll('${q}')].pop().getBoundingClientRect(), b = document.getElementById('sm-ai-scroll').getBoundingClientRect(); return a.top >= b.top && a.top < b.bottom - 20; })()`);
            assert(await inSight('#sm-ai-live'), 'the answer is written out of sight');
            await ev(`window.__gate = 2`); await until('done', `document.getElementById('sm-ai-thinking').hidden`);
            const c = await ev(`(() => { const c = document.querySelector('.sm-ai-entry.is-open'); return [c.querySelector('.sm-ai-q span').textContent, c.querySelector('.sm-ai-asked').textContent, c.querySelectorAll('.katex-display').length, document.getElementById('sm-ai-live').childNodes.length]; })()`);
            assert.deepStrictEqual(c, ['שיווי משקל', 'שאלה', 1, 0]);
            assert(await inSight('.sm-ai-entry.is-open .sm-ai-answer'), 'the finished answer is out of sight');
            await ev(`window.__parts = null`);
        });

        if (!LIVE) await ev(`window.__parts = null; window.__gate = 9`); // also when the check above failed, so the next ones are not disturbed

        if (!LIVE) await test('the gear opens the AI settings and nothing written is lost', async () => {
            await ev(`document.getElementById('sm-ai-q').value = 'חצי שאלה'; document.querySelector('.sm-ai-head [data-act=settings]').click()`);
            assert(await ev(`Boolean(document.querySelector('#sm-ai-setup [data-ai-setup-widget] input')) && document.getElementById('sm-ai-list').getClientRects().length === 0`), 'the settings did not open');
            await delay(200);
            await shot('18_settings');
            await ev(`document.getElementById('sm-ai-back').click()`);
            assert(await ev(`!document.querySelector('#sm-ai-setup [data-ai-setup-widget]') && document.getElementById('sm-ai-list').getClientRects().length === 1 && document.getElementById('sm-ai-q').value`) === 'חצי שאלה', 'the question was lost');
            await ev(`document.getElementById('sm-ai-q').value = ''`);
        });

        if (!LIVE) await test('pen: the page stays still under a moving pen, and scrolls under a finger', async () => {
            const at = await placeOf(formula);
            const stopped = () => ev(`(() => { const d = ${FRAME}.contentDocument; const e = new d.defaultView.Event('touchmove', { bubbles: true, cancelable: true }); d.querySelector('article').dispatchEvent(e); return e.defaultPrevented; })()`);
            assert(await stopped() === false, 'a finger cannot scroll');
            await pen('mousePressed', at.x, at.y);
            assert(await stopped() === true, 'the page moves under the pen');
            await pen('mouseReleased', at.x, at.y);
            assert(await stopped() === false, 'scrolling stayed off');
            await ev(`window.SemesteroStudyPanel.close()`);
        });

        if (!LIVE) await test('a question that failed on another page waits there', async () => {
            await ev(`document.getElementById('v340-ai-pangea-btn').click()`);
            await ev(`window.__aiDelay = 700; window.__aiFail = 'x'; window.__aiStatus = 400; document.getElementById('sm-ai-q').value = 'שאלה שנשארת'; document.getElementById('sm-ai-send').click();`);
            await openChapter(seven);
            await delay(1200);
            assert(await ev(`document.getElementById('sm-ai-q').value`) === '', 'the question moved to another page');
            await openChapter(eight);
            await until('question back', `document.getElementById('sm-ai-q').value === 'שאלה שנשארת' && Boolean(document.querySelector('#sm-ai-notice [data-act=retry]'))`);
            await ev(`window.__aiFail = ''; window.__aiStatus = 0; window.__aiDelay = 50;`);
            await retry();
            await until('answered', `document.getElementById('sm-ai-notice').hidden && document.getElementById('sm-ai-thinking').hidden && document.getElementById('sm-ai-q').value === ''`);
            await ev(`window.SemesteroStudyPanel.close()`);
        });

        await test('course form: completing a course saves status and grade and closes the window', async () => {
            const res = await ev(async () => {
                const code = Object.keys(window.gameState.courses).find((c) => /^0?2?340?128$|^234128$|^02340128$/.test(c)) || (window.gameState.courses['234128'] = { id: '234128', code: '234128', name: 'פייתון', credits: 4, semester: 1, type: 'mandatory', prerequisites: [], tasks: [{ id: '234128_ex', title: 'מבחן', type: 'exam', completed: false }], status: 'active' }, '234128');
                const c = window.gameState.courses[code];
                Object.assign(c, { status: 'active', grade: null, isBinaryPass: false, name: c.name || 'פייתון' });
                window.openCourseDetails(code);
                document.getElementById('modal-btn-edit-course').click();
                const s = document.getElementById('course-status-initial');
                const prefilled = s.value;
                s.value = 'mastered'; s.dispatchEvent(new Event('change'));
                document.getElementById('course-initial-grade').value = '91';
                document.getElementById('form-course').requestSubmit();
                await new Promise((r) => setTimeout(r, 400));
                const saved = { ...window.gameState.courses[code] };
                const editClosed = !document.getElementById('add-course-modal').classList.contains('active');
                // Adding the same course again under its other code used to crash and leave the window open
                window.openAddCourseModal(1);
                document.getElementById('course-name').value = saved.name;
                document.getElementById('course-code').value = code.length === 8 ? '234128' : '02340128';
                s.value = 'mastered'; document.getElementById('course-initial-grade').value = '88';
                document.getElementById('form-course').requestSubmit();
                await new Promise((r) => setTimeout(r, 400));
                const same = Object.keys(window.gameState.courses).filter((k) => k.replace(/^0+/, '').replace(/^2340128$/, '234128') === '234128').length;
                return { prefilled, status: saved.status, grade: saved.grade, ts: saved.statusUpdatedAt > 0, editClosed, addClosed: !document.getElementById('add-course-modal').classList.contains('active'), same, finalGrade: window.gameState.courses[code].grade };
            });
            assert.deepStrictEqual(res, { prefilled: 'active', status: 'mastered', grade: 91, ts: true, editClosed: true, addClosed: true, same: 1, finalGrade: 88 });
        });

        await test('Panopto links use the new address', async () => {
            const r = await ev(`[window.getPanoptoCourseUrl('01140052'), window.getPanoptoCourseUrl('034053')]`);
            assert(r[0].includes('panoptotech.cloud.panopto.eu') && r[0].includes('folderID=%2202dfe45a'), r[0]);
            assert(r[1].endsWith('#query=034053'), r[1]);
        });

        await test('no uncaught errors', async () => assert.deepStrictEqual(errors, []));
    } catch (e) { failed++; console.log('FAIL setup', e.stack); } finally {
        try { ws.close(); } catch (_) {}
        chrome.kill();
        server.kill();
        await delay(400);
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
    }
    console.log(failed ? `${failed} failed` : 'All AI panel tests passed');
    process.exit(failed ? 1 : 0);
})();

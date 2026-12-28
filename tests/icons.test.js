// Every icon that the app asks for is in the list at the top of index.html, the maker of the Solar icons is credited,
// and icons.js shows listed emoji as icons on the page without touching what the student types or the release notes.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'), html = read('index.html');
const { ICONS, SIGNS } = require('../icons.js');
const scripts = fs.readdirSync(root).filter(f => f.endsWith('.js')).map(read).join('\n');
const listed = [...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map(m => m[1]);
const used = [...(html + scripts).matchAll(/<use href="#i-([\w-]+)"/g), ...scripts.matchAll(/uiIcon\('([\w-]+)'/g)].map(m => m[1]).concat(Object.keys(ICONS), Object.values(SIGNS));
assert(used.length > 80, 'the icons were not found'); assert.equal(new Set(listed).size, listed.length, 'an icon is listed twice');
used.forEach(name => assert(name === 'name' || listed.includes(name), 'missing icon: ' + name));
listed.forEach(name => assert(used.includes(name), 'unused icon: ' + name));
const emoji = Object.values(ICONS).join(' ').split(' '); assert.equal(new Set(emoji).size, emoji.length, 'an emoji has two icons');
assert(html.includes('480 Design') && html.includes('https://creativecommons.org/licenses/by/4.0/'), 'the credit is missing');

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const wait = ms => new Promise(r => setTimeout(r, ms)), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-icons-')); let browser, closeBrowser = () => {};
const stop = async code => { closeBrowser(); await wait(1000); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
setTimeout(() => { console.error('Chrome did not answer'); stop(1); }, 120000).unref();

(async () => {
    const port = +process.env.TEST_PORT || 13300 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 100 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' }), { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const run = async (fn, arg) => {
        const r = await command('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || r.exceptionDetails)); return r.result.value;
    };
    await run(html => { document.body.innerHTML = html; }, `<b id="a">⚠️ שימו לב</b><b id="lone">🗑️</b><b id="party">🦉 סיימת 👩‍💻</b><button id="add">+ הוסף</button><button id="x">×</button><b id="math">3 × 2</b><b id="grade">+5</b><b id="dot">🟢 פעיל</b>
        <b id="typed" contenteditable="true">📅 שלי</b><ul id="notes" data-keep-emoji><li>📅 גרסה</li></ul>
        <select><option id="row" value="x">🔒 נעול</option><option id="plain">🔒 נעול</option><option id="only" value="🏃">🏃</option></select>`);
    await run(code => { const s = document.createElement('script'); s.textContent = code; document.head.append(s); }, read('icons.js'));
    const got = await run(async () => {
        const $ = id => document.getElementById(id), seen = {}, icons = id => [...$(id).querySelectorAll('use')].map(u => u.getAttribute('href')).join();
        for (const id of ['a', 'lone', 'party', 'dot', 'add', 'x', 'math', 'grade', 'typed', 'notes', 'row', 'plain', 'only']) seen[id] = [icons(id), $(id).textContent];
        seen.dots = $('dot').querySelectorAll('.ico-dot').length;
        $('a').textContent = '⏳ טוען'; $('lone').innerHTML = '<i>📌</i>'; $('party').firstChild.data = '🔍 חיפוש';
        await new Promise(r => setTimeout(r));
        return { ...seen, later: ['a', 'lone', 'party'].map(icons) };
    });
    assert.deepEqual(got.a, ['#i-warning', ' שימו לב']); assert.equal(got.lone[0], '#i-trash');
    assert.deepEqual(got.party, ['', '🦉 סיימת 👩‍💻'], 'unlisted emoji stay');
    assert.deepEqual([got.dot[0], got.dot[1], got.dots], ['', ' פעיל', 1]);
    assert.deepEqual([got.add, got.x], [['#i-plus', ' הוסף'], ['#i-cross', '']]);
    assert.deepEqual([got.math[1], got.grade[1]], ['3 × 2', '+5'], 'signs in ordinary text stay');
    assert.equal(got.typed[1], '📅 שלי', 'text being edited must not change'); assert.equal(got.notes[1], '📅 גרסה');
    assert.deepEqual([got.row[1], got.plain[1], got.only[1]], ['נעול', '🔒 נעול', '🏃'], 'a row whose text is its value must not change');
    assert.deepEqual(got.later, ['#i-waiting', '#i-pin', '#i-search'], 'later changes are converted too');
    console.log(`✓ ${listed.length} icons listed, all used and credited; emoji on the page become icons`);
    await stop(0);
})().catch(e => { console.error(e); stop(1); });

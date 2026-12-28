// The site goes live before the files of the same version are built. Until then the windows that offer a file say so in one line,
// the line disappears by itself, and nothing opens or covers the app.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), NOW = require('../package.json').version, NEXT = '99.0.0';
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
let browser; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-files-'));
const stop = async code => { if (browser) browser.kill(); await wait(800); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
// In the page: GitHub's answer is made here, and the 90 seconds between two checks take half a second
const SETUP = `sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99.0.0');
    window.github = { tag: 'v0.0.1', asked: 0 }; const realFetch = window.fetch, realTimeout = window.setTimeout;
    window.fetch = (u, o) => String(u).endsWith('/releases/latest') ? (github.asked++, github.tag ? Promise.resolve(new Response(JSON.stringify({ tag_name: github.tag }))) : Promise.reject(new Error('offline'))) : realFetch(u, o);
    window.setTimeout = (f, ms, ...a) => realTimeout(f, ms === 90000 ? 500 : ms, ...a);`;
(async () => {
    const server = http.createServer((q, s) => {
        const file = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) { s.writeHead(404); return s.end(); }
        s.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }); s.end(fs.readFileSync(file));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14100 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--window-size=412,892', '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 60 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ': ' + JSON.stringify(r.exceptionDetails.exception)); return r.result && r.result.value; };
    const until = async (e, what) => { for (let i = 0; i < 75; i++) { if (await ev(e).catch(() => false)) return; await wait(200); } throw new Error(what); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    const shown = note => `(() => { const n = document.getElementById('${note}'); return !n.hidden && n.offsetHeight > 0; })()`;
    let script, visitId = 0; const visit = async extra => {
        const id = ++visitId;
        if (script) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
        script = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__filesNoteVisit = ${id};\n` + SETUP + extra })).identifier;
        await send('Page.navigate', { url: `${site}/index.html?qa_files_note=${id}` });
        await until(`window.__filesNoteVisit === ${id} && document.readyState === 'complete' && window.github && window.VersionWindow && typeof window.openDownloadModal === 'function' && window.APP_VERSION === '${NOW}'`, 'the app did not start');
    };
    await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: +process.env.SCALE || 1, mobile: true });

    await visit(''); await wait(3000);
    assert.equal(await ev(`document.querySelectorAll('.files-note:not([hidden])').length + github.asked`), 0, 'something was shown or asked before a window was opened');
    await ev(`openDownloadModal()`); await until(shown('download-files-note'), 'no note while the files are being made'); await picture('note_download');
    const r = await ev(`(() => { const n = document.getElementById('download-files-note'), b = n.getBoundingClientRect(), next = n.nextElementSibling.getBoundingClientRect(); return { version: n.textContent.includes('${NOW}'), place: getComputedStyle(n).position, over: b.bottom > next.top, wide: b.left < 0 || b.right > innerWidth, small: b.height < 90 }; })()`);
    assert.deepEqual(r, { version: true, place: 'static', over: false, wide: false, small: true });
    await ev(`github.tag = 'v${NOW}'`); await until(`!${shown('download-files-note')}`, 'the note stayed after the files were ready');
    const asked = await ev(`github.asked`); await wait(1500); assert.equal(await ev(`github.asked`), asked, 'it keeps asking after the files are ready');
    console.log('✓ the download window says when files are still being made, and the note goes away by itself');

    await visit(`github.tag = '';`); await ev(`openDownloadModal()`); await until(`github.asked > 0`, 'GitHub was not asked'); await wait(500);
    assert.equal(await ev(shown('download-files-note')), false, 'a note without knowing that files are missing'); console.log('✓ no note when GitHub does not answer');

    await visit(''); await ev(`openDownloadModal()`); await until(shown('download-files-note'), 'no note'); await ev(`closeDownloadModal()`); await wait(1000);
    const after = await ev(`github.asked`); await wait(1500); assert.equal(await ev(`github.asked`), after, 'it keeps asking after the window was closed'); console.log('✓ it asks only while the window is open');

    await visit(`window.electronAPI = {};`); await ev(`VersionWindow.showNew('${NEXT}', '${NOW}')`); await until(shown('update-files-note'), 'no note in the update window'); await picture('note_update');
    const button = `document.getElementById('btn-force-refresh-app')`;
    assert.equal(await ev(`${button}.disabled`), true, 'the button would download the old version again');
    await ev(`github.tag = 'v${NEXT}'`); await until(`!${button}.disabled && !${shown('update-files-note')}`, 'the button did not come back');
    console.log('✓ in the computer app the download button waits for the file');
    await visit(''); await ev(`VersionWindow.showNew('${NEXT}', '${NOW}')`); await wait(1000);
    assert.equal(await ev(`${button}.disabled || ${shown('update-files-note')}`), false, 'the site and the phone app update without a file'); console.log('✓ on the site and the phone, updating does not wait for files');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });

// Verifies the 12 small, safe fixes from the v3.5.2 audit recheck (#9, #10, #11, #17, #19, #21, #25, #26, #27, #28, #29, #30).
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));

// --- Static / config checks (#17, #19, #30) ---
const capCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
assert.strictEqual(capCfg.android.allowMixedContent, false, '#17: android.allowMixedContent must be false');
assert.strictEqual(capCfg.android.webContentsDebuggingEnabled, false, '#17: android.webContentsDebuggingEnabled must be false');
console.log('✓ #17 capacitor.config.json disables mixed content and WebView remote debugging');

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
assert(
    /<script[^>]+src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@\d+\.\d+\.\d+\/dist\/umd\/supabase\.min\.js"[^>]+integrity="sha384-[A-Za-z0-9+/=]+"[^>]+crossorigin="anonymous"/.test(indexHtml),
    '#19: Supabase CDN script must pin an exact version with sha384 integrity and crossorigin="anonymous"'
);
console.log('✓ #19 Supabase CDN script is version-pinned with SRI hash');

const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
assert(
    /SapSyncEngine\.syncAll\(\{\s*silent:\s*true,\s*showToastOnDiff:\s*false\s*\}\)/.test(appJs),
    '#30: Startup SAP sync must pass showToastOnDiff: false'
);
console.log('✓ #30 Startup SAP sync suppresses automatic toast');

// --- #21 server.js host binding check ---
function checkServerHost(args, envExtra, expectedText) {
    return new Promise((resolve, reject) => {
        const srv = spawn(process.execPath, ['server.js', ...args], {
            cwd: ROOT,
            env: { ...process.env, PORT: '0', ...envExtra },
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let out = '';
        const done = (err) => {
            try { srv.kill(); } catch {}
            if (err) reject(err); else resolve();
        };
        const timer = setTimeout(() => done(new Error('#21 server.js did not start in time; out=' + out)), 8000);
        srv.stdout.on('data', d => {
            out += d.toString();
            if (out.includes('http://localhost:')) {
                clearTimeout(timer);
                if (!out.includes(expectedText)) {
                    done(new Error(`#21 Expected "${expectedText}" in server.js output, got:\n${out}`));
                } else {
                    done();
                }
            }
        });
        srv.stderr.on('data', d => { out += d.toString(); });
        srv.on('error', e => { clearTimeout(timer); done(e); });
    });
}

const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

(async () => {
    await checkServerHost([], { HOST: '' }, 'Bound to 127.0.0.1 only');
    await checkServerHost(['--lan'], { HOST: '' }, 'On your phone (same Wi-Fi)');
    console.log('✓ #21 server.js binds to 127.0.0.1 by default and supports --lan');

    if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-audit-fixes-'));
    const studentObj = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/sample_student_state.json'), 'utf8'));
    const firstActive = Object.values(studentObj.courses).find(c => c.status === 'active') || Object.values(studentObj.courses)[0];
    firstActive.tasks = firstActive.tasks || [];
    firstActive.tasks.unshift({
        id: 'audit-overdue-1',
        title: 'גיליון שיעורי בית 2 - פתרון משוואות דיפרנציאליות',
        type: 'hw',
        status: 'not_started',
        completed: false,
        dueDate: '2026-12-10',
        source: 'manual'
    });
    const studentJson = JSON.stringify(studentObj);

    const reqLog = [];
    const server = http.createServer((q, s) => {
        reqLog.push(q.url);
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        const full = path.join(ROOT, file === '/' ? 'index.html' : file);
        fs.readFile(full, (e, b) => {
            if (e) { s.writeHead(404); return s.end(''); }
            const isCode = /\.(js|css)$/.test(file) && file !== '/sw.js';
            const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' };
            if (isCode) headers['cache-control'] = 'public, max-age=600';
            s.writeHead(200, headers);
            s.end(b);
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await wait(150);
    await wait(150);
    const dbgPort = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const ver = await (await fetch(`http://127.0.0.1:${dbgPort}/json/version`)).json();
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending[d.id]) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const cmd = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });

    const stop = async code => {
        try { await Promise.race([cmd('Browser.close'), wait(2500)]); } catch {}
        browser.kill();
        server.close();
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
        process.exit(code);
    };

    async function openPage(opts) {
        const { browserContextId } = await cmd('Target.createBrowserContext');
        const { targetId } = await cmd('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await cmd('Target.attachToTarget', { targetId, flatten: true });
        const send = (m, p) => cmd(m, p, sessionId);
        const ev = async expr => {
            const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || r.exceptionDetails));
            return r.result.value;
        };
        await send('Emulation.setDeviceMetricsOverride', { width: opts.w, height: opts.h, deviceScaleFactor: 1, mobile: !!opts.mobile });
        await send('Emulation.setTouchEmulationEnabled', { enabled: !!opts.mobile });
        await send('Page.enable'); await send('Network.enable');
        if (!opts.allowSw) await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*raw.githubusercontent.com*', '*semestero.me*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] });
        await send('Page.navigate', { url: site + '/blank' });
        for (let i = 0; i < 40 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        if (opts.seed !== false) {
            await ev(`localStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(studentJson)});`);
        } else {
            await ev(`localStorage.clear();`);
        }
        await send('Page.navigate', { url: site + (opts.path || '/index.html') });
        if ((opts.path || '/index.html') === '/index.html') {
            for (let i = 0; i < 150; i++) {
                await wait(150);
                if (await ev(`document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false)) break;
            }
            await wait(1500);
        } else {
            for (let i = 0; i < 80; i++) {
                await wait(100);
                if (await ev(`document.readyState === 'complete'`).catch(() => false)) break;
            }
            await wait(400);
        }
        return { ev, send, close: () => cmd('Target.disposeBrowserContext', { browserContextId }) };
    }

    try {
        // --- #25 First visit does not download JS/CSS twice with SW enabled ---
        {
            reqLog.length = 0;
            const p = await openPage({ w: 1280, h: 800, mobile: false, allowSw: true });
            await wait(2500);
            const byBase = {};
            for (const u of reqLog) {
                const base = u.split('?')[0];
                if (!/\.(js|css)$/.test(base) || base === '/sw.js') continue;
                byBase[base] = byBase[base] || [];
                byBase[base].push(u);
            }
            const dupes = Object.entries(byBase).filter(([, list]) => list.length > 1);
            assert.strictEqual(dupes.length, 0, '#25: Expected 0 duplicate JS/CSS downloads on first visit, got: ' + JSON.stringify(dupes.slice(0, 5)));
            await p.close();
            console.log('✓ #25 First visit with SW pre-caches versioned URLs (0 duplicate JS/CSS downloads)');
        }

        // --- #26, #27, #28 Dialog roles, focus, close button sizes, Esc ---
        {
            const p = await openPage({ w: 390, h: 844, mobile: true });
            const pressEsc = async () => {
                await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
                await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
                await wait(300);
            };
            const modalStats = await p.ev(`(() => {
                const list = [...document.querySelectorAll('.modal-overlay')];
                const missing = list.filter(m => m.getAttribute('role') !== 'dialog' && !m.querySelector('[role="dialog"]')).map(m => m.id);
                return { total: list.length, missing };
            })()`);
            assert.deepStrictEqual(modalStats.missing, [], '#27: Some .modal-overlay elements lack role="dialog": ' + modalStats.missing.join(', '));

            // Attendance hub modal
            await p.ev(`window.AttendanceHub.openModal()`); await wait(350);
            const att = await p.ev(`(() => {
                const m = document.getElementById('modal-attendance-hub');
                const b = m.querySelector('.btn-close-attendance-modal').getBoundingClientRect();
                return { role: m.getAttribute('role'), focusInside: m.contains(document.activeElement), btn: [Math.round(b.width), Math.round(b.height)] };
            })()`);
            assert.strictEqual(att.role, 'dialog', '#27: attendance modal lacks role=dialog');
            assert.strictEqual(att.focusInside, true, '#27: focus did not move inside attendance modal');
            assert(att.btn[0] >= 40 && att.btn[1] >= 40, '#28: attendance close btn too small: ' + JSON.stringify(att.btn));
            await pressEsc();
            assert.strictEqual(await p.ev(`!!document.getElementById('modal-attendance-hub')`), false, '#26: attendance modal ignored Esc');

            // Notification drawer
            await p.ev(`document.getElementById('btn-notification-bell').click()`); await wait(350);
            const notif = await p.ev(`(() => {
                const o = document.getElementById('notif-drawer-overlay');
                const panel = document.getElementById('notif-drawer-panel');
                const b = document.getElementById('btn-close-notif-drawer').getBoundingClientRect();
                return { role: panel.getAttribute('role'), focusInside: o.contains(document.activeElement), btn: [Math.round(b.width), Math.round(b.height)] };
            })()`);
            assert.strictEqual(notif.role, 'dialog', '#27: notif drawer panel lacks role=dialog');
            assert.strictEqual(notif.focusInside, true, '#27: focus did not move inside notif drawer');
            assert(notif.btn[0] >= 44 && notif.btn[1] >= 44, '#28: notif close btn too small on phone: ' + JSON.stringify(notif.btn));
            await pressEsc();
            assert.strictEqual(await p.ev(`getComputedStyle(document.getElementById('notif-drawer-overlay')).display`), 'none', '#26: notif drawer ignored Esc');

            // Task side peek
            await p.ev(`setActiveMainTab('tasks')`); await wait(600);
            await p.ev(`document.querySelector('tr[data-task-id] .phone-due-cell, tr[data-task-id] .notion-title-editable').click()`); await wait(350);
            const peek = await p.ev(`(() => {
                const el = document.getElementById('task-side-peek');
                const b = document.getElementById('peek-close-btn').getBoundingClientRect();
                return { active: el.classList.contains('active'), role: el.getAttribute('role'), vis: getComputedStyle(el).visibility, tabindex: el.getAttribute('tabindex'), focusTag: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null, focusInside: el.contains(document.activeElement), btn: [Math.round(b.width), Math.round(b.height)] };
            })()`);
            assert.strictEqual(peek.active, true, 'task side peek did not open');
            assert.strictEqual(peek.role, 'dialog', '#27: task side peek lacks role=dialog');
            assert.strictEqual(peek.focusInside, true, '#27: focus did not move inside task side peek: ' + JSON.stringify(peek));
            assert(peek.btn[0] >= 44 && peek.btn[1] >= 44, '#28: peek close btn too small on phone: ' + JSON.stringify(peek.btn));
            await pressEsc();
            assert.strictEqual(await p.ev(`document.getElementById('task-side-peek').classList.contains('active')`), false, '#26: task side peek ignored Esc');

            // #30 No automatic SAP toast present after startup
            assert.strictEqual(await p.ev(`[...document.querySelectorAll('.ast-toast')].some(t => t.textContent.includes('SAP'))`), false, '#30: SAP toast appeared automatically');
            await p.close();
            console.log('✓ #26/#27/#28 Dialog roles, focus move, close button sizes, and Escape handling pass');
        }

        // --- #29 widgets.html sample notice and no hardcoded Break exam ---
        {
            const pGuest = await openPage({ w: 1280, h: 800, path: '/widgets.html', seed: false });
            assert.strictEqual(await pGuest.ev(`document.getElementById('widgets-sample-banner').hidden`), false, '#29: sample banner must be visible without saved student data');
            await pGuest.close();

            const pUser = await openPage({ w: 1280, h: 800, path: '/widgets.html', seed: false });
            await pUser.ev(`localStorage.setItem('ast_logged_in_user', 'test_student'); localStorage.setItem('ast_auth_verified_v3', '1'); localStorage.setItem('ast_user_state_test_student', ${JSON.stringify(studentJson)}); renderAllWidgets();`);
            assert.strictEqual(await pUser.ev(`document.getElementById('widgets-sample-banner').hidden`), true, '#29: sample banner must be hidden when live student data exists');
            await pUser.ev(`currentPhase = 'break'; renderAllWidgets();`);
            const breakText = await pUser.ev(`document.getElementById('widget-upnext-l').innerText`);
            assert(!breakText.includes('in 115 days'), '#29: Break view still hardcodes "in 115 days" for live user');
            await pUser.close();
            console.log('✓ #29 widgets.html labels sample data and uses live nextExam in Break view');
        }

        // --- #11 Large text nav labels do not overlap at 360x780 ---
        {
            const p = await openPage({ w: 360, h: 780, mobile: true });
            await p.ev(`document.documentElement.classList.add('a11y-large-text'); document.body.classList.add('a11y-large-text');`);
            await wait(350);
            const overlaps = await p.ev(`(() => {
                const labels = [...document.querySelectorAll('.nav-tab-label')].filter(e => e.offsetWidth > 0).map(e => {
                    const r = e.getBoundingClientRect();
                    return { text: e.textContent.trim(), l: Math.round(r.left), r: Math.round(r.right) };
                });
                const bad = [];
                for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
                    if (labels[i].l < labels[j].r - 1 && labels[j].l < labels[i].r - 1) bad.push([labels[i].text, labels[j].text]);
                }
                return bad;
            })()`);
            assert.deepStrictEqual(overlaps, [], '#11: Large-text nav labels overlap: ' + JSON.stringify(overlaps));
            await p.close();
            console.log('✓ #11 Large text bottom nav labels do not overlap at 360x780');
        }

        // --- #10 Reminder chip title does not collapse on narrow fine-pointer screen ---
        {
            const p = await openPage({ w: 344, h: 882, mobile: false });
            await p.ev(`setActiveMainTab('tasks'); if (typeof renderOpenTasksRemindersBanner === 'function') renderOpenTasksRemindersBanner(); document.getElementById('tasks-reminders-banner')?.style.setProperty('display', 'block', 'important'); document.getElementById('reminders-banner-body')?.classList.remove('collapsed');`); await wait(600);
            const info = await p.ev(`(() => ({
                coarse: matchMedia('(pointer: coarse)').matches,
                bannerDisp: getComputedStyle(document.getElementById('tasks-reminders-banner')).display,
                bodyDisp: getComputedStyle(document.getElementById('reminders-banner-body')).display,
                count: document.querySelectorAll('.reminder-chip').length,
                widths: [...document.querySelectorAll('.reminder-chip .reminder-task-title')].filter(e => e.offsetWidth > 0).map(e => Math.round(e.getBoundingClientRect().width))
            }))()`);
            assert(info.widths.length > 0 && info.widths.every(w => w >= 120), '#10: Reminder chip title too narrow: ' + JSON.stringify(info));
            await p.close();
            console.log('✓ #10 Reminder chip titles stay wide on 344px screen:', info.widths.join(', '));
        }

        // --- #9 Light mode contrast >= 4.5 on repaired workspaces ---
        {
            const p = await openPage({ w: 1280, h: 800, mobile: false });
            await p.ev(`document.documentElement.classList.add('a11y-light-mode'); document.body.classList.add('a11y-light-mode');`);
            await wait(300);
            const scanFn = `
                function pc(s){const m=s.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);return m?[+m[1],+m[2],+m[3],m[4]===undefined?1:+m[4]]:[0,0,0,0];}
                function ebg(el){const L=[];for(let e=el;e;e=e.parentElement){const c=pc(getComputedStyle(e).backgroundColor);if(c[3]>0)L.push(c);if(c[3]===1)break;}let bg=[255,255,255];for(let i=L.length-1;i>=0;i--){const[r,g,b,a]=L[i];bg=[r*a+bg[0]*(1-a),g*a+bg[1]*(1-a),b*a+bg[2]*(1-a)];}return bg;}
                function lum([r,g,b]){return[r,g,b].map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);}).reduce((a,v,i)=>a+v*[0.2126,0.7152,0.0722][i],0);}
                function cr(f,b){const l1=lum(f),l2=lum(b);return +((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)).toFixed(2);}
                function scan(sel){
                    const root = document.querySelector(sel); if(!root) return [];
                    const bad=[];
                    for(const e of root.querySelectorAll('*')){
                        if(!e.offsetWidth||!e.offsetHeight) continue;
                        const txt=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join('');
                        if(!txt) continue;
                        const fg=pc(getComputedStyle(e).color), bg=ebg(e), r=cr(fg,bg);
                        if(r<4.5) bad.push({cls:(e.className||'').toString().slice(0,40), text:txt.slice(0,25), ratio:r, fg:fg.slice(0,3).join(','), bg:bg.map(Math.round).join(',')});
                    }
                    return bad;
                }
            `;
            for (const [tab, sel] of [['timetable', '#timetable-workspace'], ['tasks', '#notion-tasks-workspace'], ['planner', '#planner-workspace']]) {
                await p.ev(`setActiveMainTab('${tab}')`); await wait(600);
                const bad = await p.ev(`(() => { ${scanFn}; return scan('${sel}'); })()`);
                assert.deepStrictEqual(bad, [], `#9: Low contrast in ${tab} light mode: ${JSON.stringify(bad)}`);
            }
            await p.close();
            console.log('✓ #9 Light mode contrast >= 4.5 across timetable, tasks, and planner');
        }

        console.log('All audit 8-30 checks passed');
        await stop(0);
    } catch (e) {
        console.error('✗', e.message);
        await stop(1);
    }
})().catch(e => { console.error('✗', e.message); process.exit(1); });

// The campus map: every building name in the course list is either known or left out on purpose, and a tap on the place of a class opens
// the right building without opening the course. Search, the back button, moving the map and a failed load work too.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
global.window = {}; global.document = { addEventListener() {} }; require('../campus_map.js'); require('../campus_map_data.js');
const { find, BUILDINGS, MORE } = window.CampusMap, shapes = window.CAMPUS_MAP_SHAPES, idOf = place => { const f = find(place); return f ? f.building.id + (f.room ? ':' + f.room : '') : null; };

// 1. Names. The four that could not be confirmed must stay plain text
const UNCONFIRMED = ['מרכז קרסו לחדשנות בטכנולוגיות מזון', 'ביולוגיה אגף חדש', "מרכז להנ' חקלאית", 'סמינר ב 60'];
const names = new Set([...fs.readFileSync(path.join(ROOT, 'cheesefork_database.js'), 'utf8').matchAll(/"building":("(?:[^"\\]|\\.)+")/g)].map(m => JSON.parse(m[1])));
assert(names.size > 25, 'the building names were not found');
const unknown = [...names].filter(name => !find(name + ' 101') || !find(name));
assert.deepEqual(unknown.filter(name => !UNCONFIRMED.includes(name)), [], 'New building names: check them and add them to campus_map.js, or to the list here');
UNCONFIRMED.forEach(name => assert.equal(idOf(name + ' 7'), null, name));
assert.equal(idOf('אולמן 506'), 'ullmann:506'); assert.equal(idOf('בניין אולמן, חדר 506'), 'ullmann:506'); assert.equal(idOf('טאוב- מדמ"ח 2'), 'taub-cs:2'); assert.equal(idOf('טאוב-הומניסטים 11'), 'taub-humanities:11');
assert.equal(idOf('הנדסה כימית 1'), 'chemical:1'); assert.equal(idOf('כימיה 3'), 'chemistry:3'); assert.equal(idOf("בית צ׳רצ׳יל"), 'churchill');
['טאוב 2', 'מרכז הספורט', 'כימיה פיזיקלית', 'זום', '', null, '<b>'].forEach(place => assert.equal(idOf(place), null, String(place)));
const ALL = [...BUILDINGS, ...MORE]; assert.equal(new Set(ALL.map(b => b.id)).size, ALL.length, 'the same id twice');
assert.deepEqual(Object.keys(shapes.buildings).sort(), ALL.filter(b => b.osm && !b.area).map(b => b.id).sort(), 'shapes and list differ'); assert.deepEqual(Object.keys(shapes.areas).sort(), MORE.filter(b => b.area).map(b => b.id).sort(), 'grounds and list differ');
MORE.forEach(b => assert(b.name && b.short && b.faculty && b.onMap[0] && (b.onMap[1] || b.kind === 'gardens') && b.at.length === 2 && (b.osm || b.sign) && ['study', 'dorms', 'services', 'transport', 'gardens'].includes(b.kind), 'something is missing for ' + b.id));
// Confirmed on none of the Technion's pages, or not known where: these stay out until they are checked
assert.deepEqual(ALL.filter(b => /קרסו|קסל|הגומי/.test(b.name)), []); assert(shapes.parking.length > 5, 'parking');
// The marked spot is inside the building's own shape
ALL.filter(b => b.osm).forEach(b => {
    const X = (b.at[1] - 35.0243) * 2 * 111320 * Math.cos(32.7768 * Math.PI / 180), Y = (32.7768 - b.at[0]) * 2 * 110900; let inside = false;
    (shapes.buildings[b.id] || shapes.areas[b.id]).split('z').filter(Boolean).forEach(ring => {
        const n = ring.match(/-?\d+/g).map(Number), points = [[n[0], n[1]]]; for (let i = 2; i < n.length; i += 2) points.push([points.at(-1)[0] + n[i], points.at(-1)[1] + n[i + 1]]);
        points.forEach(([x, y], i) => { const [p, q] = points[(i || points.length) - 1]; if ((y > Y) !== (q > Y) && X < (p - x) * (Y - y) / (q - y) + x) inside = !inside; });
    });
    assert(inside, b.id + ' is marked outside its shape');
});

// 2. In the app
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-campus-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8')), tuesday = student.timetable.days.find(d => d.dayIndex === 2);
tuesday.classes[0].room = 'דן קאהן- מכונות 217'; tuesday.classes[1].room = 'סמינר ב 60 300';

(async () => {
    let blockShapes = false; const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { const no = e || (blockShapes && file === '/campus_map_data.js'); s.writeHead(no ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); s.end(no ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14300 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); }); closeBrowser = () => command('Browser.close');
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' }), { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }), send = (method, params) => command(method, params, sessionId);
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text)); return r.result.value; };
    const until = async (e, what) => { for (let i = 0; i < 60; i++) { if (await ev(e).catch(() => false)) return; await wait(100); } assert.fail(what); };
    const tap = async point => { const [x, y] = await ev(`(() => { const e = ${point}; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400); };
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Page.enable'); await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); await until(`location.pathname === '/blank'`, 'blank page');
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(student))})`);
    await send('Page.navigate', { url: site + '/index.html' }); for (let i = 0; i < 200 && !(await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false)); i++) await wait(200);
    await wait(2500); await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('timetable'); document.querySelector('#timetable-day-selector [data-day="2"]').click()`); await wait(800);
    const title = () => ev(`CampusMap.isOpen() ? document.getElementById('campus-map-title').textContent : ''`), row = text => `[...document.querySelectorAll('.campus-row')].find(r => r.textContent.includes('${text}'))`;

    // Only the confirmed place opens the map. The shapes are not loaded before they are needed
    assert.deepEqual(await ev(`[...document.querySelectorAll('.opens-map')].map(e => e.textContent.trim())`), ['דן קאהן- מכונות 217']); assert.equal(await ev(`typeof CAMPUS_MAP_SHAPES`), 'undefined');
    blockShapes = true; await tap(`document.querySelector('.opens-map')`); assert.equal(await title(), 'בניין דן קאהן');
    await until(`document.querySelector('.campus-map-note').textContent.includes('לא נטענה')`, 'no message when the map did not load'); assert(await ev(`document.querySelector('.campus-action.is-main').offsetHeight > 40`), 'no directions without the map');
    await ev(`CampusMap.close()`); blockShapes = false;

    await tap(`document.querySelector('.opens-map')`); await until(`!!document.querySelector('.campus-building.is-chosen')`, 'the map did not load the second time');
    assert.equal(await ev(`document.querySelector('.campus-building.is-chosen').dataset.building`), 'kahn'); assert(!(await ev(`document.getElementById('course-modal').classList.contains('active')`)), 'the course opened too');
    assert.equal(await ev(`document.querySelector('.campus-lesson').innerText.replace(/\\s+/g, ' ').trim()`), `${tuesday.classes[0].courseName} • חדר 217 • ${tuesday.classes[0].startTime}`);
    assert.equal(await ev(`document.querySelector('.campus-action.is-main').href`), 'https://www.google.com/maps/dir/?api=1&destination=32.77472,35.02266&travelmode=walking'); assert(await ev(`!!document.querySelector('.campus-credit[href*="openstreetmap.org/copyright"]')`), 'the credit is missing');
    await ev(`handleMobileBackAction()`); assert.equal(await title(), '', 'back did not close the window'); assert.equal(await ev(`window.currentActiveTab`), 'timetable');

    // A tap elsewhere on the card still opens the course
    await tap(`document.querySelector('.opens-map').closest('.timetable-card').querySelector('.timetable-card-title')`); assert(await ev(`document.getElementById('course-modal').classList.contains('active')`), 'the course did not open'); await ev(`document.getElementById('course-modal-close').click()`); await wait(300);

    // The list: from the menu, search by faculty, open one, back to the same search
    await tap(`document.getElementById('btn-tt-overflow-toggle')`); await tap(`[...document.querySelectorAll('#v331-tt-overflow-menu button')].find(b => b.textContent.includes('מפת הקמפוס'))`); assert.equal(await title(), 'מפת הקמפוס');
    assert.equal(await ev(`document.querySelectorAll('.campus-row').length`), ALL.length); assert(await ev(`document.querySelector('.campus-window').scrollWidth <= innerWidth && document.querySelector('.campus-list').scrollHeight > document.querySelector('.campus-list').clientHeight`), 'the list does not scroll by itself');
    const type = text => ev(`(() => { const i = document.querySelector('.campus-search input'); i.value = '${text}'; i.dispatchEvent(new Event('input')); return [...document.querySelectorAll('.campus-row')].map(r => r.dataset.building); })()`);
    assert.deepEqual((await type('חשמל')).sort(), ['fishbach', 'meyer', 'nano', 'zisapel']); assert.deepEqual(await type('קרסו'), []); assert.deepEqual((await type('טאוב')).sort(), ['computer-center', 'taub-cs', 'taub-humanities']);
    await tap(row('הומניסטיים')); assert.equal(await title(), 'בניין טאוב ללימודים הומניסטיים'); await ev(`handleMobileBackAction()`); assert.equal(await title(), 'מפת הקמפוס'); assert.equal(await ev(`document.querySelectorAll('.campus-row').length`), 3, 'the search was lost');
    await type('רפואה'); await tap(row('רפפורט')); assert(await ev(`!document.querySelector('.campus-map') && document.querySelector('.campus-away').textContent.includes('רמב״ם') && !document.querySelector('.campus-action.is-main').href.includes('walking')`), 'medicine is on another campus');
    await ev(`handleMobileBackAction()`); await type(''); await until(`document.querySelectorAll('.campus-labels [data-name]').length > 0`, 'no names on the map');

    // Every building on the map has its name and under it its faculty. Nothing is cut off or covers another name, also on a small phone and on a computer
    const inRange = BUILDINGS.filter(b => !b.away); inRange.forEach(b => assert(b.onMap && b.onMap.length === 2 && b.onMap.every(Boolean), 'two lines for ' + b.id));
    for (const [width, height] of [[360, 640], [390, 844], [876, 1180], [1440, 820]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
        const words = await ev(`(() => { const m = document.querySelector('.campus-map').getBoundingClientRect(); return [...document.querySelectorAll('.campus-labels [data-name]')].map(g => { const [a, second] = [...g.children].map(t => t.getBoundingClientRect()), b = second || a; return { id: g.dataset.name, lines: [...g.children].map(t => t.textContent), under: !second || b.y > a.y + 5 && Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 2, box: [Math.min(a.x, b.x) - m.x, a.y - m.y, Math.max(a.right, b.right) - m.x, b.bottom - m.y], map: [m.width, m.height] }; }); })()`);
        assert.deepEqual(inRange.map(b => b.id).filter(id => !words.some(w => w.id === id)), [], `names are missing at ${width}x${height}`);
        words.forEach(w => { assert.deepEqual(w.lines, ALL.find(b => b.id === w.id).onMap.filter(Boolean)); assert(w.under, w.id + ': the faculty is not under the name'); if (inRange.some(b => b.id === w.id)) assert(w.box[0] > -1 && w.box[1] > -4 && w.box[2] < w.map[0] + 1 && w.box[3] < w.map[1] + 4, `${w.id} is cut off at ${width}x${height}`); });
        words.forEach((w, i) => words.slice(i + 1).forEach(o => assert(w.box[2] < o.box[0] + 3 || o.box[2] < w.box[0] + 3 || w.box[3] < o.box[1] + 5 || o.box[3] < w.box[1] + 5, `${w.id} covers ${o.id} at ${width}x${height}`)));
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);

    // Every button above the list shows its own places, on the map and in the list, and a place that is not a building of a course opens too
    for (const kind of ['dorms', 'gardens', 'services', 'transport']) {
        await tap(`document.querySelector('.campus-kind[data-kind=${kind}]')`); const ids = MORE.filter(b => b.kind === kind).map(b => b.id).sort();
        assert.deepEqual(await ev(`[...document.querySelectorAll('.campus-row')].map(r => r.dataset.building).sort()`), ids, kind + ' in the list'); assert.deepEqual(await ev(`[...document.querySelectorAll('.campus-labels [data-name]')].map(g => g.dataset.name).sort()`), ids, kind + ' on the map');
    }
    await tap(`document.querySelector('.campus-sign.is-gate[data-building=gate-west] circle')`); assert.equal(await title(), 'שער וילסטין (מערב)'); await ev(`handleMobileBackAction()`);
    assert.equal(await ev(`document.querySelector('.campus-kind[aria-pressed=true]').dataset.kind + document.querySelectorAll('.campus-row').length`), 'transport' + MORE.filter(b => b.kind === 'transport').length, 'the chosen button was lost');
    await tap(`document.querySelector('.campus-kind[data-kind=dorms]')`); await tap(row('ריפקין')); assert(await ev(`document.querySelector('.campus-area.is-chosen').dataset.building === 'dorm-rifkin'`), 'the grounds of the dormitories'); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500); assert.equal(await ev(`document.querySelectorAll('.campus-row').length`), ALL.length);

    // A finger moves the map and does not open a building. A tap on a building opens it
    const viewOf = () => ev(`document.querySelector('.campus-map-svg').getAttribute('viewBox').split(' ').map(Number)`), before = await viewOf(), [x, y] = await ev(`(() => { const r = document.querySelector('[data-building=ullmann]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const touch = (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await touch('touchStart', [x - 40, y], [x + 40, y]); for (const d of [60, 80, 100, 120]) await touch('touchMove', [x - d, y], [x + d, y]); await touch('touchEnd'); const near = await viewOf(); assert(near[2] < before[2] * .6, 'two fingers did not zoom');
    await touch('touchStart', [x, y]); for (const d of [20, 40, 60]) await touch('touchMove', [x + d, y]); await touch('touchEnd'); await wait(300); const moved = await viewOf(); assert(moved[0] < near[0] - 20 && Math.abs(moved[2] - near[2]) < 1, 'one finger did not move the map'); assert.equal(await title(), 'מפת הקמפוס', 'moving opened a building');
    await ev(`CampusMap.close(); CampusMap.open()`); await until(`!!document.querySelector('[data-building=cooper]')`, 'map'); await until(`(() => { const m = document.querySelector('.campus-map-svg'), r = JSON.stringify(document.querySelector('path[data-building=cooper]').getBoundingClientRect()), still = m.hasAttribute('viewBox') && r === window.cooperWas; window.cooperWas = r; return still; })()`, 'the map standing still'); await tap(`document.querySelector('path[data-building=cooper]')`); await until(`document.getElementById('campus-map-title').textContent === 'בניין קופר'`, 'the building that was tapped'); assert.equal(await title(), 'בניין קופר');
    console.log('Campus map: names, shapes, place on a class, list, search, back button and touch passed'); stop(0);
})().catch(e => { console.error(e); stop(1); });

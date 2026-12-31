// The campus map: every building name in the course list is either known or left out on purpose, and a tap on the place of a class opens
// the right building without opening the course. Search, the back button, moving the map and a failed load work too.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
global.window = {}; global.document = { addEventListener() {} }; require('../campus_map.js'); require('../campus_map_data.js');
const { find, BUILDINGS, MORE } = window.CampusMap, shapes = window.CAMPUS_MAP_SHAPES, idOf = place => { const f = find(place); return f ? f.building.id + (f.room ? ':' + f.room : '') : null; };

// 1. Names. The three that could not be confirmed must stay plain text
const UNCONFIRMED = ['ביולוגיה אגף חדש', "מרכז להנ' חקלאית", 'סמינר ב 60'];
const names = new Set([...fs.readFileSync(path.join(ROOT, 'cheesefork_database.js'), 'utf8').matchAll(/"building":("(?:[^"\\]|\\.)+")/g)].map(m => JSON.parse(m[1])));
assert(names.size > 25, 'the building names were not found');
const unknown = [...names].filter(name => !find(name + ' 101') || !find(name));
assert.deepEqual(unknown.filter(name => !UNCONFIRMED.includes(name)), [], 'New building names: check them and add them to campus_map.js, or to the list here');
UNCONFIRMED.forEach(name => assert.equal(idOf(name + ' 7'), null, name));
assert.equal(idOf('אולמן 506'), 'ullmann:506'); assert.equal(idOf('בניין אולמן, חדר 506'), 'ullmann:506'); assert.equal(idOf('טאוב- מדמ"ח 2'), 'taub-cs:2'); assert.equal(idOf('טאוב-הומניסטים 11'), 'taub-humanities:11');
assert.equal(idOf('הנדסה כימית 1'), 'chemical:1'); assert.equal(idOf('כימיה 3'), 'chemistry:3'); assert.equal(idOf("בית צ׳רצ׳יל"), 'churchill');
['טאוב', 'טאוב 11', 'טאוב 100', 'אודיטוריום קנדה', 'קנדה 1', 'אצטדיון הטכניון', 'מגרשי טניס עליונים', 'אולם טניס שולחן', 'סטודיו 2', 'הנדסת מכונות 220', 'הנדסת חשמל 2', 'הנדסה אזרחית 2', 'ביולוגיה 101', 'הנדסה חקלאית 7', 'חוות מחשבים', 'אולם 1', 'כיתת טכניון', 'טכניון', 'כימיה פיזיקלית', 'זום', '', null, '<b>'].forEach(place => assert.equal(idOf(place), null, String(place)));
// The same place written in other ways, as it can stand in a timetable that was filled in by hand
[['חדר 506 אולמן', 'ullmann:506'], ['506 באולמן', 'ullmann:506'], ['📍 אולמן 506', 'ullmann:506'], ['אולמן 506, קומה 5', 'ullmann:506 קומה 5'], ['פיזיקה מעבדה 12', 'physics:מעבדה 12'], ['צ׳רצ׳יל אודיטוריום', 'churchill'], ['בניין טאוב למדעי המחשב 3', 'taub-cs:3'], ['טאוב 2', 'taub-cs:2'],
    ['מרכז הספורט', 'sports-center'], ['מרכז הספורט - חדר מכשירים', 'sports-center'], ['בריכת הטכניון', 'pool'], ['אולם קנדה', 'canada-center'], ['אולם סטודיו קנדה', 'canada-center'], ['מגרשי טניס', 'tennis'], ['הנדסת מכונות', 'kahn'], ['הנדסת מכונות 6', 'kahn:6'], ['ארכיטקטורה 2', 'segoe:2'], ['מתמטיקה 232', 'amado:232'], ['מרכז קרסו לחדשנות בטכנולוגיות מזון 201', 'carasso:201'], ['הספרייה המרכזית ע״ש אלישר', 'library'], ['בורוביץ הנדסה אזרחית 220', 'borowitz:220'], ['הנ׳ כימית 4', 'chemical:4']].forEach(([place, id]) => assert.equal(idOf(place), id, place));
BUILDINGS.forEach(b => [b.name, b.short, ...b.places].forEach(place => ['', ' 101', ' - 101א', ', חדר 7'].forEach(room => assert.equal((find(place + room) || { building: {} }).building.id, b.id, place + room))));
const ALL = [...BUILDINGS, ...MORE]; assert.equal(new Set(ALL.map(b => b.id)).size, ALL.length, 'the same id twice');
assert.deepEqual(Object.keys(shapes.buildings).sort(), ALL.filter(b => b.osm && !b.area).map(b => b.id).sort(), 'shapes and list differ'); assert.deepEqual(Object.keys(shapes.areas).sort(), MORE.filter(b => b.area).map(b => b.id).sort(), 'grounds and list differ');
MORE.forEach(b => assert(b.name && b.short && b.faculty && b.onMap[0] && (b.onMap[1] || b.kind === 'gardens') && b.at.length === 2 && (b.osm || b.sign) && ['study', 'dorms', 'services', 'transport', 'gardens'].includes(b.kind), 'something is missing for ' + b.id));
// Confirmed on none of the Technion's pages, or not known where: these stay out until they are checked
assert.deepEqual(ALL.filter(b => /קסל|הגומי/.test(b.name)), []); assert(shapes.parking.length > 5, 'parking');
// The marked spot is inside the building's own shape
ALL.filter(b => b.osm).forEach(b => {
    const X = (b.at[1] - 35.0243) * 2 * 111320 * Math.cos(32.7768 * Math.PI / 180), Y = (32.7768 - b.at[0]) * 2 * 110900; let inside = false;
    (shapes.buildings[b.id] || shapes.areas[b.id]).split('z').filter(Boolean).forEach(ring => {
        const n = ring.match(/-?\d+/g).map(Number), points = [[n[0], n[1]]]; for (let i = 2; i < n.length; i += 2) points.push([points.at(-1)[0] + n[i], points.at(-1)[1] + n[i + 1]]);
        points.forEach(([x, y], i) => { const [p, q] = points[(i || points.length) - 1]; if ((y > Y) !== (q > Y) && X < (p - x) * (Y - y) / (q - y) + x) inside = !inside; });
    });
    assert(inside, b.id + ' is marked outside its shape');
});

// 1b. Non-faculty kind colors never collide with faculty colors, and shaped neighbors within 25m never share color and shade
const studyColors = new Set(ALL.filter(b => b.kind === 'study').map(b => b.color));
const chemColor = ALL.find(b => b.id === 'chemistry').color;
for (const kind of ['services', 'dorms', 'gardens', 'transport']) {
    const colors = new Set(ALL.filter(b => b.kind === kind).map(b => b.color));
    assert.equal(colors.size, 1, `${kind} should use a single color`);
    const [c] = colors;
    assert(!studyColors.has(c), `${kind} color "${c}" must not be used by any faculty`);
    assert.notEqual(c, chemColor, `${kind} must not share chemistry color`);
}
ALL.forEach(b => assert([1, 2, 3].includes(b.shade), `${b.id} must have shade 1, 2, or 3`));

function parseRings(d) {
    return d.split('z').filter(Boolean).map(ring => {
        const n = ring.match(/-?\d+/g).map(Number), pts = [[n[0], n[1]]];
        for (let i = 2; i < n.length; i += 2) pts.push([pts.at(-1)[0] + n[i], pts.at(-1)[1] + n[i + 1]]);
        return pts;
    });
}
function segDistSq(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    if (!l2) return (px - x1) ** 2 + (py - y1) ** 2;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return (px - (x1 + t * dx)) ** 2 + (py - (y1 + t * dy)) ** 2;
}
function pointInRing(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
function segsIntersect(a, b, c, d) {
    const ccw = (p1, p2, p3) => (p3[1] - p1[1]) * (p2[0] - p1[0]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);
    const d1 = ccw(a, b, c), d2 = ccw(a, b, d), d3 = ccw(c, d, a), d4 = ccw(c, d, b);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function shapeDistanceMetres(ringsA, ringsB) {
    for (const rA of ringsA) for (const rB of ringsB) {
        for (const p of rA) if (pointInRing(p[0], p[1], rB)) return 0;
        for (const p of rB) if (pointInRing(p[0], p[1], rA)) return 0;
        for (let i = 0; i < rA.length; i++) {
            const a1 = rA[i], a2 = rA[(i + 1) % rA.length];
            for (let j = 0; j < rB.length; j++) {
                if (segsIntersect(a1, a2, rB[j], rB[(j + 1) % rB.length])) return 0;
            }
        }
    }
    let minSq = Infinity;
    for (const rA of ringsA) for (const rB of ringsB) {
        for (const [px, py] of rA) for (let j = 0; j < rB.length; j++) {
            const [x1, y1] = rB[j], [x2, y2] = rB[(j + 1) % rB.length];
            minSq = Math.min(minSq, segDistSq(px, py, x1, y1, x2, y2));
        }
        for (const [px, py] of rB) for (let j = 0; j < rA.length; j++) {
            const [x1, y1] = rA[j], [x2, y2] = rA[(j + 1) % rA.length];
            minSq = Math.min(minSq, segDistSq(px, py, x1, y1, x2, y2));
        }
    }
    return Math.sqrt(minSq) * 0.5;
}
const shapedItems = ALL.filter(b => shapes.buildings[b.id] || shapes.areas[b.id]).map(b => ({ ...b, rings: parseRings(shapes.buildings[b.id] || shapes.areas[b.id]) }));
const sameColorShadeNeighbors = [];
for (let i = 0; i < shapedItems.length; i++) {
    for (let j = i + 1; j < shapedItems.length; j++) {
        const a = shapedItems[i], b = shapedItems[j];
        const dist = shapeDistanceMetres(a.rings, b.rings);
        if (dist <= 25 && a.color === b.color && a.shade === b.shade) {
            sameColorShadeNeighbors.push(`${a.id} <-> ${b.id} (${dist.toFixed(1)}m, ${a.color}/${a.shade})`);
        }
    }
}
assert.deepEqual(sameColorShadeNeighbors, [], 'Neighbors within 25m share color and shade');

// Verify orange and red are clearly distinct, every non-gray shade keeps a clear color, adjacent shades differ, and gardens stay quieter than green buildings
const hexToLab = hex => {
    const n = parseInt(hex.slice(1), 16), rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; });
    const [r, g, b] = rgb;
    const f = v => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;
    const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const hexToHsl = hex => {
    const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    return [d === 0 ? 0 : (d / (1 - Math.abs(2 * l - 1))) * 100, l * 100];
};
const deltaE = (h1, h2) => { const a = hexToLab(h1), b = hexToLab(h2); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
const colorNames = ['gray', 'orange', 'purple', 'sky', 'pink', 'green', 'red', 'yellow', 'teal', 'bronze', 'lime', 'indigo'];
for (const [cssFile, prefix, isLight] of [
    ['styles.css', '', false],
    ['accessibility.css', 'html\\.a11y-light-mode\\s+', true]
]) {
    const css = fs.readFileSync(path.join(ROOT, cssFile), 'utf8');
    const shades = {};
    for (const name of colorNames) {
        const s1 = css.match(new RegExp(`${prefix}\\.campus-color-${name}\\.campus-shade-1\\s*\\{\\s*--campus:\\s*(#[0-9a-fA-F]{6})`));
        const s2 = css.match(new RegExp(`${prefix}\\.campus-color-${name}\\s*\\{\\s*--campus:\\s*(#[0-9a-fA-F]{6})`));
        const s3 = css.match(new RegExp(`${prefix}\\.campus-color-${name}\\.campus-shade-3\\s*\\{\\s*--campus:\\s*(#[0-9a-fA-F]{6})`));
        assert(s1 && s2 && s3, `${cssFile} missing shade(s) for ${name}`);
        shades[name] = [s1[1], s2[1], s3[1]];
        assert(deltaE(s1[1], s2[1]) >= 11, `${cssFile} ${name} shades 1 (${s1[1]}) and 2 (${s2[1]}) are too close`);
        assert(deltaE(s2[1], s3[1]) >= 11, `${cssFile} ${name} shades 2 (${s2[1]}) and 3 (${s3[1]}) are too close`);
        if (name !== 'gray') {
            shades[name].forEach((hex, idx) => {
                const [, a, b] = hexToLab(hex), chroma = Math.hypot(a, b);
                const [sat, light] = hexToHsl(hex);
                assert(chroma >= 24, `${cssFile} ${name} shade ${idx + 1} (${hex}) looks gray (chroma=${chroma.toFixed(1)})`);
                assert(sat >= 28 && light >= 18 && light <= 78, `${cssFile} ${name} shade ${idx + 1} (${hex}) is washed out or too dark (S=${sat.toFixed(0)}%, L=${light.toFixed(0)}%)`);
            });
        }
    }
    assert(deltaE(shades.orange[1], shades.red[1]) >= 25, `${cssFile} orange (${shades.orange[1]}) and red (${shades.red[1]}) are too similar`);
    const limeL = hexToLab(shades.lime[1])[0], greenL = hexToLab(shades.green[1])[0];
    if (isLight) assert(limeL > greenL + 10, `${cssFile} gardens lime (${shades.lime[1]}) should be paler than green buildings (${shades.green[1]})`);
    else assert(limeL < greenL - 10, `${cssFile} gardens lime (${shades.lime[1]}) should be quieter/darker than green buildings (${shades.green[1]})`);
}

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
    assert.deepEqual((await type('חשמל')).sort(), ['fishbach', 'meyer', 'nano', 'zisapel']); assert.deepEqual(await type('קרסו'), ['carasso']); assert.deepEqual((await type('טאוב')).sort(), ['computer-center', 'taub-cs', 'taub-humanities']);
    await tap(row('הומניסטיים')); assert.equal(await title(), 'בניין טאוב ללימודים הומניסטיים'); await ev(`handleMobileBackAction()`); assert.equal(await title(), 'מפת הקמפוס'); assert.equal(await ev(`document.querySelectorAll('.campus-row').length`), 3, 'the search was lost');
    await type('רפואה'); await tap(row('רפפורט')); assert(await ev(`!document.querySelector('.campus-map') && document.querySelector('.campus-away').textContent.includes('רמב״ם') && !document.querySelector('.campus-action.is-main').href.includes('walking')`), 'medicine is on another campus');
    await ev(`handleMobileBackAction()`); await type(''); await until(`document.querySelectorAll('.campus-labels [data-name]').length > 0`, 'no names on the map');

    // Every building on the map has its name and under it its faculty when zoomed in. Zero overlap with other names, visible signs, or the pin.
    const inRange = BUILDINGS.filter(b => !b.away); inRange.forEach(b => assert(b.onMap && b.onMap.length === 2 && b.onMap.every(Boolean), 'two lines for ' + b.id));
    const checkNoOverlaps = async label => {
        const hits = await ev(`(() => {
            const toR = r => [r.left, r.top, r.right, r.bottom];
            const hit = (a, b) => a[2] > b[0] + 0.5 && a[0] + 0.5 < b[2] && a[3] > b[1] + 0.5 && a[1] + 0.5 < b[3];
            const labels = [...document.querySelectorAll('.campus-labels [data-name]')].map(g => {
                const rs = [...g.children].map(t => toR(t.getBoundingClientRect()));
                return { id: g.dataset.name, r: [Math.min(...rs.map(x => x[0])), Math.min(...rs.map(x => x[1])), Math.max(...rs.map(x => x[2])), Math.max(...rs.map(x => x[3]))] };
            });
            const obstacles = [
                ...[...document.querySelectorAll('.campus-sign')].filter(g => g.style.display !== 'none').map(g => ({ id: 'sign:' + (g.dataset.building || g.className.baseVal), r: toR(g.getBoundingClientRect()) })),
                ...[...document.querySelectorAll('.campus-pin')].map(g => ({ id: 'pin', r: toR(g.getBoundingClientRect()) }))
            ];
            const problems = [];
            for (let i = 0; i < labels.length; i++) {
                for (let j = i + 1; j < labels.length; j++) if (hit(labels[i].r, labels[j].r)) problems.push(labels[i].id + ' overlaps ' + labels[j].id);
                for (const o of obstacles) if (hit(labels[i].r, o.r)) problems.push(labels[i].id + ' overlaps ' + o.id);
            }
            return problems;
        })()`);
        assert.deepEqual(hits, [], `${label}: overlaps found`);
    };
    const readWords = () => ev(`(() => { const m = document.querySelector('.campus-map').getBoundingClientRect(); return [...document.querySelectorAll('.campus-labels [data-name]')].filter(g => g.style.display !== 'none').map(g => { const [a, second] = [...g.children].map(t => t.getBoundingClientRect()), b = second || a; return { id: g.dataset.name, lines: [...g.children].map(t => t.textContent), under: !second || b.y > a.y + 4 && Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 2, box: [Math.min(a.x, b.x) - m.x, a.y - m.y, Math.max(a.right, b.right) - m.x, b.bottom - m.y], map: [m.width, m.height] }; }); })()`);
    const viewOf = () => ev(`document.querySelector('.campus-map-svg').getAttribute('viewBox').split(' ').map(Number)`);

    // Title "מפת הקמפוס" vertically centered with the close button (Point 5)
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
    const titleAlign = await ev(`(() => { const h = document.getElementById('campus-map-title').getBoundingClientRect(), x = document.querySelector('.campus-close').getBoundingClientRect(); return Math.abs((h.top + h.bottom) / 2 - (x.top + x.bottom) / 2); })()`);
    assert(titleAlign <= 2, `title not vertically centered with close button (diff=${titleAlign.toFixed(1)}px)`);

    // List subtitle deduplication (Point 4)
    for (const noSub of ['library', 'dorm-rifkin', 'chemistry', 'cable-car', 'sports-hall', 'chemical', 'biology', 'taub-cs']) {
        assert.equal(await ev(`!!document.querySelector('.campus-row[data-building="${noSub}"] small')`), false, `${noSub} should omit repeating second line`);
    }
    for (const withSub of ['ullmann', 'rabin', 'dorm-hasmacha', 'stop-sport', 'synagogue']) {
        assert.equal(await ev(`!!document.querySelector('.campus-row[data-building="${withSub}"] small')`), true, `${withSub} should keep informative second line`);
    }

    // Zoomed-out phone (360x640 and 390x844): only main buildings, single line, zero overlaps (Point 1)
    for (const [width, height] of [[360, 640], [390, 844], [876, 1180], [1440, 820]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
        const words = await readWords();
        assert(words.length > 10, `too few names at ${width}x${height}`);
        words.forEach(w => { const b = ALL.find(x => x.id === w.id); assert.deepEqual(w.lines, b.onMap.slice(0, w.lines.length)); assert(w.under, w.id + ': the faculty is not under the name'); });
        if (width < 600) {
            words.forEach(w => { assert(inRange.some(b => b.id === w.id), `${w.id} should not appear zoomed out on phone ${width}x${height}`); assert.equal(w.lines.length, 1, `${w.id} should not show second line zoomed out on phone ${width}x${height}`); });
        } else if (width >= 1000) {
            assert(words.some(w => w.lines.length === 2), 'PC opening view should show second lines');
        }
        await checkNoOverlaps(`${width}x${height} all`);
    }

    // Every name stands on its own building and stays there at every zoom, zooming in only adds names, and after two steps all main buildings have one
    const spotsNow = () => ev(`(() => { const svg = document.querySelector('.campus-map-svg'), v = svg.viewBox.baseVal, map = document.querySelector('.campus-map'), unit = v.width / map.clientWidth; return { unit, names: [...document.querySelectorAll('.campus-labels [data-name]')].map(g => { const t = g.firstElementChild, size = +t.getAttribute('font-size') / unit; return { id: g.dataset.name, lines: g.children.length, x: +t.getAttribute('x'), y: +t.getAttribute('y') - size * .34 * unit }; }) }; })()`);
    const insideShape = (b, x, y) => parseRings(shapes.buildings[b.id] || shapes.areas[b.id]).reduce((inside, ring) => inside !== pointInRing(x, y, ring), false);
    const checkSpots = (now, label) => now.names.forEach(({ id: name, x, y }) => { const b = ALL.find(q => q.id === name); if (!b.sign) assert(insideShape(b, x, y), `${label}: the name of ${name} is not on its building`); });
    for (const [width, height] of [[360, 640], [390, 844], [876, 1180], [1440, 820]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
        let last = await spotsNow(); checkSpots(last, `${width} opening`); assert.equal(await ev(`document.querySelectorAll('.campus-to-building').length`), 0, 'lines to buildings');
        for (let step = 1; step <= 18; step++) { // three of these are one zoom step, closer by half
            await ev(`(() => { const m = document.querySelector('.campus-map-svg'), r = m.getBoundingClientRect(); m.dispatchEvent(new WheelEvent('wheel', { deltaY: -${Math.log(1.5) / 3 / .004}, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true })); })()`);
            const now = await spotsNow(); checkSpots(now, `${width} step ${step}`); if (step % 3 === 0) await checkNoOverlaps(`${width}x${height} step ${step}`);
            last.names.forEach(was => { const is = now.names.find(n => n.id === was.id); assert(is, `${width}: ${was.id} disappeared on zooming in`); assert(Math.hypot(is.x - was.x, is.y - was.y) <= (ALL.find(b => b.id === was.id).sign ? 80 : .5), `${width}: ${was.id} jumped`); assert(is.lines >= was.lines, `${width}: ${was.id} lost its second line`); });
            if (step === 6) assert.deepEqual(inRange.filter(b => !now.names.some(n => n.id === b.id)).map(b => b.id), [], `${width}: main buildings without a name after two zoom steps`);
            last = now;
        }
        // The ATM is inside the student house, whose own name comes first. The services button shows it
        assert.equal(ALL.filter(b => !b.away && b.id !== 'atm' && !last.names.some(n => n.id === b.id)).map(b => b.id).join(), "", `${width}: places that never show a name`);
    }

    // Progressive zoom on phone: stage 1 reveals more names, stage 2 reveals second lines, zero overlaps at both stages
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
    const zoomedOutCount = (await spotsNow()).names.length;
    const [mx, my] = await ev(`(() => { const r = document.querySelector('.campus-map').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (let i = 0; i < 3; i++) await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mx, y: my, deltaX: 0, deltaY: -45 });
    await wait(350);
    const stage1 = (await spotsNow()).names;
    assert(stage1.length > zoomedOutCount && stage1.some(w => !inRange.some(b => b.id === w.id)), `zoom stage 1 should show more names (${stage1.length} vs ${zoomedOutCount})`);
    await checkNoOverlaps('phone zoom stage 1');
    for (let i = 0; i < 6; i++) await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mx, y: my, deltaX: 0, deltaY: -45 });
    await wait(350);
    const stage2 = await readWords();
    assert(stage2.some(w => w.lines.length === 2), 'zoom stage 2 on phone should show second lines');
    await checkNoOverlaps('phone zoom stage 2');

    // Every filter button zooms and centers on its results, shows its own places, zero overlaps, and "הכול" returns to the full view (Points 1 & 3)
    await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
    const fullView = await viewOf();
    for (const kind of ['study', 'dorms', 'gardens', 'services', 'transport']) {
        await tap(`document.querySelector('.campus-kind[data-kind=${kind}]')`); await wait(250);
        const ids = ALL.filter(b => b.kind === kind && !b.away).map(b => b.id).sort();
        const listIds = await ev(`[...document.querySelectorAll('.campus-row')].map(r => r.dataset.building).sort()`);
        const allKindIds = ALL.filter(b => b.kind === kind).map(b => b.id).sort();
        assert.deepEqual(listIds, allKindIds, kind + ' in the list');
        const mapLabelIds = await ev(`[...document.querySelectorAll('.campus-labels [data-name]')].map(g => g.dataset.name)`);
        assert(mapLabelIds.length > 0 && mapLabelIds.every(id => ids.includes(id)), kind + ' labels must belong to kind');
        await checkNoOverlaps(`phone filter ${kind}`);
        const kv = await viewOf();
        assert(kv.some((v, i) => Math.abs(v - fullView[i]) > 20), `${kind} filter should zoom/center the map`);
    }
    await tap(`document.querySelector('.campus-kind[data-kind=""]')`); await wait(250);
    const resetView = await viewOf();
    resetView.forEach((v, i) => assert(Math.abs(v - fullView[i]) <= 1, `הכול did not restore full viewBox[${i}] (${v} vs ${fullView[i]})`));

    // Verify 3 distinct colors for Fishbach/Meyer/Zisapel and Staff/Canada/Broshim across list dot, map shape, and building window in dark and light modes (Point 6)
    for (const mode of ['dark', 'light']) {
        await ev(`document.documentElement.classList.toggle('a11y-light-mode', ${mode === 'light'}); document.body.classList.toggle('a11y-light-mode', ${mode === 'light'}); CampusMap.close(); CampusMap.open();`);
        await wait(500);
        for (const group of [['meyer', 'fishbach', 'zisapel'], ['dorm-staff', 'dorm-canada', 'dorm-broshim']]) {
            const seen = new Set();
            for (const bid of group) {
                const pair = await ev(`(() => {
                    const dot = getComputedStyle(document.querySelector('.campus-row[data-building="${bid}"] .campus-dot')).backgroundColor;
                    const shape = getComputedStyle(document.querySelector('[data-building="${bid}"]')).stroke;
                    return { dot, shape };
                })()`);
                assert.equal(pair.dot, pair.shape, `${mode} ${bid}: list dot (${pair.dot}) != map shape (${pair.shape})`);
                seen.add(pair.dot);
            }
            assert.equal(seen.size, 3, `${mode} ${group.join('/')}: expected 3 distinct shades, got ${seen.size}`);
        }
        await ev(`document.querySelector('.campus-row[data-building="fishbach"]').click()`);
        await until(`document.getElementById('campus-map-title')?.textContent === 'בניין פישבך' && !!document.querySelector('.campus-building.is-chosen')`, 'fishbach open');
        await wait(300);
        const detailMatch = await ev(`(() => {
            const fac = getComputedStyle(document.querySelector('.campus-faculty')).color;
            const poly = getComputedStyle(document.querySelector('.campus-building.is-chosen')).fill;
            return { fac, poly };
        })()`);
        assert.equal(detailMatch.fac, detailMatch.poly, `${mode} fishbach: window subtitle (${detailMatch.fac}) != chosen building fill (${detailMatch.poly})`);
        await checkNoOverlaps(`${mode} building fishbach`);
    }
    await ev(`document.documentElement.classList.remove('a11y-light-mode'); document.body.classList.remove('a11y-light-mode'); CampusMap.close(); CampusMap.open();`); await wait(500);

    // Open a transport sign and a dorm ground
    await tap(`document.querySelector('.campus-kind[data-kind=transport]')`); await wait(250);
    await tap(`document.querySelector('.campus-sign.is-gate[data-building=gate-west] circle')`); assert.equal(await title(), 'שער וילסטין (מערב)'); await ev(`handleMobileBackAction()`);
    assert.equal(await ev(`document.querySelector('.campus-kind[aria-pressed=true]').dataset.kind + document.querySelectorAll('.campus-row').length`), 'transport' + MORE.filter(b => b.kind === 'transport').length, 'the chosen button was lost');
    await tap(`document.querySelector('.campus-kind[data-kind=dorms]')`); await tap(row('ריפקין')); assert(await ev(`document.querySelector('.campus-area.is-chosen').dataset.building === 'dorm-rifkin'`), 'the grounds of the dormitories'); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500); assert.equal(await ev(`document.querySelectorAll('.campus-row').length`), ALL.length);

    // A finger moves the map and does not open a building. A tap on a building opens it
    const before = await viewOf(), [x, y] = await ev(`(() => { const r = document.querySelector('[data-building=ullmann]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const touch = (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await touch('touchStart', [x - 40, y], [x + 40, y]); for (const d of [60, 80, 100, 120]) await touch('touchMove', [x - d, y], [x + d, y]); await touch('touchEnd'); const near = await viewOf(); assert(near[2] < before[2] * .6, 'two fingers did not zoom');
    await touch('touchStart', [x, y]); for (const d of [20, 40, 60]) await touch('touchMove', [x + d, y]); await touch('touchEnd'); await wait(300); const moved = await viewOf(); assert(moved[0] < near[0] - 20 && Math.abs(moved[2] - near[2]) < 1, 'one finger did not move the map'); assert.equal(await title(), 'מפת הקמפוס', 'moving opened a building');
    await ev(`CampusMap.close(); CampusMap.open()`); await until(`!!document.querySelector('[data-building=cooper]')`, 'map'); await until(`(() => { const m = document.querySelector('.campus-map-svg'), r = JSON.stringify(document.querySelector('path[data-building=cooper]').getBoundingClientRect()), still = m.hasAttribute('viewBox') && r === window.cooperWas; window.cooperWas = r; return still; })()`, 'the map standing still'); await tap(`document.querySelector('path[data-building=cooper]')`); await until(`document.getElementById('campus-map-title').textContent === 'בניין קופר'`, 'the building that was tapped'); assert.equal(await title(), 'בניין קופר');

    // Tapping a building keeps the window's size, and "back to the map" returns to the same place, zoom, search and list. The X closes everything
    const sizeNow = () => ev(`(() => { const w = document.querySelector('.campus-window'); return [w.offsetWidth, w.offsetHeight]; })()`), backs = `document.querySelector('.campus-back')`;
    for (const [width, height] of [[390, 844], [1440, 820]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(300); await ev(`CampusMap.close(); CampusMap.open()`); await wait(500);
        await ev(`(() => { const m = document.querySelector('.campus-map-svg'), r = m.getBoundingClientRect(); for (let i = 0; i < 4; i++) m.dispatchEvent(new WheelEvent('wheel', { deltaY: -45, clientX: r.x + 60, clientY: r.y + 90, bubbles: true, cancelable: true })); document.querySelector('.campus-list').scrollTop = 300; })()`);
        const size = await sizeNow(), at = await viewOf(), scrolled = await ev(`document.querySelector('.campus-list').scrollTop`);
        for (const back of [`${backs}.click()`, `handleMobileBackAction()`]) {
            await ev(`document.querySelector('path[data-building=chemistry]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await wait(400); assert.equal(await title(), 'בניין כימיה ע״ש שוליך');
            assert.deepEqual(await sizeNow(), size, `${width}: the window changed its size`); assert(await ev(`(() => { const b = ${backs}, r = b.getBoundingClientRect(); const x = document.querySelector('.campus-close:not(.campus-back)').getBoundingClientRect(); return !b.textContent.trim() && b.getAttribute('aria-label') === 'חזרה למפה' && r.height >= 44 && r.width >= 44 && Math.abs(r.top - x.top) < 1 && Math.abs(r.left - x.right - 8) < 1 && document.querySelector('.campus-action.is-main').getBoundingClientRect().bottom <= innerHeight; })()`), 'the back button and the directions');
            await checkNoOverlaps(`${width} one building`);
            await ev(back); await wait(300); assert.equal(await title(), 'מפת הקמפוס'); assert.deepEqual(await sizeNow(), size); (await viewOf()).forEach((v, i) => assert(Math.abs(v - at[i]) < 1, `${width}: the map moved while a building was open`)); assert.equal(await ev(`document.querySelector('.campus-list').scrollTop`), scrolled, 'the list moved');
        }
        await ev(`document.querySelector('.campus-row[data-building=chemistry]').click()`); await ev(`document.querySelector('.campus-close:not(.campus-back)').click()`); assert.equal(await title(), '', 'the X did not close everything');
    }
    await ev(`document.querySelector('.opens-map').click()`); assert(await ev(`!${backs} && [...document.querySelectorAll('.campus-action')].some(b => b.textContent === 'כל המקומות בקמפוס')`), 'from a class there is no full map to go back to');
    console.log('Campus map: names, shapes, place on a class, list, search, back button and touch passed'); stop(0);
})().catch(e => { console.error(e); stop(1); });

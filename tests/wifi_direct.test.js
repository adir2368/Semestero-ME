// A phone and a tablet sync directly, and both also with the computer. Three devices that sync in pairs: an older value must never win,
// what was deleted must not come back, and it must become quiet. Real server and encryption, simulated devices and Android network.
const assert = require('assert'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { createCloudDb } = require('./helpers/cloud_db'); const { device } = require('./helpers/device'); const { createWifiServer } = require('../wifi_server');
const source = ['wifi_history', 'wifi_host', 'wifi_sync'].map(f => fs.readFileSync(path.join(__dirname, '../' + f + '.js'), 'utf8')).join('\n');
const copy = v => JSON.parse(JSON.stringify(v)), wait = ms => new Promise(r => setTimeout(r, ms)), course = (more = {}) => ({ status: 'active', tasks: [], ...more });
const start = { credits: 7, gpa: 80, lastModified: 1000, currentActiveSemester: 3, courses: { 104031: course({ tasks: [{ id: 'hw', title: 'hw', completed: false }] }), 104032: course() }, customCalendarEvents: [], userSettings: { theme: 'dark' }, pastExamsBank: {}, miluimDays: {} };
const line = (port, text) => new Promise((done, fail) => {
    const s = net.connect(port, '127.0.0.1'); let got = '', sent = false; s.on('error', fail); s.on('close', () => fail(new Error('closed')));
    s.on('data', d => { got += d; if (!got.endsWith('\n')) return; if (!text || sent) { done(got.trim()); s.destroy(); } else { sent = true; got = ''; s.write(text + '\n'); } });
});

// The rule alone: three devices, random changes and syncs in pairs. The last change must win everywhere
function checkRule() {
    const { note, decide, join } = require('../wifi_history'); let seed = 3; const random = n => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 3000; round++) {
        const devices = [0, 1, 2].map(() => ({ prints: { a: 'x', b: 'y' }, history: note(null, { a: 'x', b: 'y' }, 0) })), last = { a: 'x', b: 'y' }, steps = []; let now = 1;
        const pair = (p, q) => { const { take, newer } = decide(p, q), prints = {}; ['a', 'b'].forEach(k => { prints[k] = (take[k] || newer[k] || 'mine') === 'mine' ? p.prints[k] : q.prints[k]; }); const history = join(p.history, q.history, prints, now); [p, q].forEach(d => { d.prints = { ...prints }; d.history = copy(history); }); };
        for (let i = 0; i < 25; i++) {
            now += 1; const d = random(3);
            if (random(2)) { const k = 'ab'[random(2)], v = 'xyzw'[random(4)]; if (devices[d].prints[k] === v) continue; devices[d].prints[k] = v; devices[d].history = note(devices[d].history, devices[d].prints, now); last[k] = v; steps.push(d + k + v); }
            else { pair(devices[d], devices[(d + 1) % 3]); steps.push(d + '-' + (d + 1) % 3); }
        }
        [[0, 1], [1, 2], [2, 0], [0, 1]].forEach(([p, q]) => pair(devices[p], devices[q]));
        devices.forEach((d, i) => assert.deepEqual(d.prints, last, 'device ' + i + ' after ' + steps.join(' ')));
    }
}

(async () => {
    checkRule(); console.log('ok: the last change wins, whoever syncs with whom');
    const cloud = await createCloudDb({ students: [{ id: 'st_a', name: 'a', email: 'a@x.com', password: 'pass-a', state: copy(start) }] }); await cloud.close();
    const login = async () => { const d = device(cloud); assert.equal(await d.A.loginWithPassword('a@x.com', 'pass-a'), true); d.net.status = 402; return d; };
    const pc = await login(), phone = await login(), tablet = await login(), all = { pc, phone, tablet };
    const load = (d, extra) => { Object.assign(d.win, { TextEncoder, TextDecoder, Uint8Array, DataView, Blob, btoa, atob, CustomEvent: class {}, setInterval: (f, ms) => { (d.repeated = d.repeated || []).push({ f, ms }); return 0; } }, extra); d.win.document.dispatchEvent = () => {}; vm.runInContext(source, d.win); };
    let server = null, oldComputer = false; load(pc, { electronAPI: { wifiStatus: async () => server ? server.status() : { devices: [] }, wifiChanged: async () => server && server.tellDevices() } });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wifi-')), probe = net.createServer(); const port = await new Promise(r => probe.listen(0, () => { const p = probe.address().port; probe.close(() => r(p)); }));
    const computerOn = () => { server = createWifiServer({ file: path.join(folder, 'wifi.dat'), port, account: async () => pc.win.WifiSync.account(), onSync: async q => copy(pc.win.WifiSync.receive(copy(q))) }); server.start(); return wait(60); };
    const computerOff = () => { server.close(); server = null; };

    // The Android app of a phone or a tablet: WifiSync.java asks, WifiListener.java answers
    const network = {}, traffic = [], sizes = () => traffic.filter(t => t.length > 1500).length;
    const app = (d, address, model) => {
        d.win.removeEventListener = () => {}; const results = {}, replies = {}; let count = 0, listening = false; d.win.navigator.userAgent = `Mozilla/5.0 (Linux; Android 16; ${model}) x`;
        network[address] = async text => { // what another device meets at this address
            if (!listening) throw new Error('unreachable'); const id = 'in' + ++count, turn = value => new Promise(r => { replies[id] = r; results[id] = value; d.win.WifiSync.nativeDone(id); });
            const hello = await turn(''); return text ? turn(text) : hello;
        };
        load(d, { SemesteroWidgetBridge: { wifiListen: on => { listening = on; }, wifiReply: (id, value) => replies[id](value), wifiTake: id => { const v = results[id]; delete results[id]; return v; }, wifiAsk: async (id, host, text) => {
            const at = h => h === '192.168.1.5' ? (server ? line(port, text).then(t => oldComputer && !text ? t.replace('"history":true,', '') : t) : Promise.reject(new Error('unreachable'))) : network[h](text);
            try {
                if (!host) { const found = []; for (const h of ['192.168.1.5', ...Object.keys(network)]) { try { found.push({ host: h, hello: JSON.parse(await at(h)) }); } catch (e) {} } results[id] = JSON.stringify(found); }
                else { results[id] = await at(host); if (text) traffic.push(text, results[id]); }
            } catch (e) { results[id] = ''; }
            d.win.WifiSync.nativeDone(id);
        } } });
        // The card in Settings, as a list of its texts and buttons
        const make = tag => { const e = { tag, children: [], textContent: '', dataset: {}, style: '', classList: { toggle() {}, add() {} }, setAttribute() {}, addEventListener() {}, append(...c) { e.children.push(...c); }, appendChild(c) { e.children.push(c); }, remove() { e.gone = true; }, replaceChildren(...c) { e.children = c; } }; return e; };
        const box = make('div'), body = make('body'), before = d.win.document.getElementById; d.win.document.createElement = make; d.win.document.body = body;
        d.win.document.getElementById = id => id === 'settings-card-wifi' ? {} : id === 'wifi-sync-content' ? box : id === 'wifi-request' ? body.children.find(c => c.id === id && !c.gone) || null : before(id);
        const flat = e => typeof e === 'string' ? [e] : [e, ...e.children.flatMap(flat)], text = root => flat(root).map(e => typeof e === 'string' ? e : e.textContent).filter(Boolean).join(' | ');
        const find = (root, name) => flat(root).find(e => e.tag === 'button' && e.textContent === name);
        d.win.WifiSync.render();
        return { text: () => text(box), has: name => Boolean(find(box, name)), press: name => { const b = find(box, name); assert(b, name + ' is missing in: ' + text(box)); return b.onclick(); }, request: () => { const r = body.children.find(c => c.id === 'wifi-request' && !c.gone); return r && { text: text(r), answer: yes => find(r, yes ? 'אשר' : 'דחה').onclick() }; }, isListening: () => listening };
    };
    const onPhone = app(phone, '192.168.1.7', 'Phone'), onTablet = app(tablet, '192.168.1.6', 'Tablet');
    const until = async (check, ms = 9000) => { const from = Date.now(); for (;;) { const v = check(); if (v) return v; assert(Date.now() - from < ms, 'Never happened: ' + check); await wait(40); } };
    const edit = async (d, change) => { await wait(3); const s = copy(d.win.gameState); change(s); s.lastModified = Date.now(); d.win.gameState = s; d.A.saveActiveUserState(s, { skipCloudSync: true }); await wait(3); };
    const prints = d => { const f = d.A.fingerprintsOf(d.A.getSavedCopy().state); delete f.degreePlanUpdatedAt; return Object.entries(f).sort().join(' '); };
    const differences = list => { const states = list.map(d => d.A.getSavedCopy().state), prints = list.map((d, i) => d.A.fingerprintsOf(states[i])); return [...new Set(prints.flatMap(Object.keys))].filter(k => k !== 'degreePlanUpdatedAt' && new Set(prints.map(p => p[k])).size > 1).map(k => '\n' + k + ': ' + states.map(s => JSON.stringify(s[k])).join('\n    ')).join(''); };
    const everywhere = async (check, list = Object.values(all)) => { await until(() => list.every(d => check(d.win.gameState))); await until(() => list.every(d => prints(d) === prints(list[0]))).catch(e => { throw new Error('The devices differ:' + differences(list)); }); };
    const quiet = async () => { await wait(3500); const n = sizes(); await wait(3500); assert.equal(sizes(), n, 'the devices keep syncing although nothing changes'); };
    const awayTurn = d => d.repeated.filter(r => r.ms === 30000).forEach(r => r.f()); // what a device does every 30 seconds

    // Joining directly: the tablet waits, the phone connects, the same number shows on both, and nothing happens without the approval
    await onPhone.press('התחבר למכשיר שמחכה'); assert.match(onPhone.text(), /המכשיר השני לא נמצא/); assert.equal(onTablet.isListening(), false, 'a tablet with no devices must not listen');
    await onTablet.press('חכה למכשיר אחר'); await until(() => onTablet.isListening());
    const hello = JSON.parse(await network['192.168.1.6']('')); assert.equal(hello.pairing || hello.join, false, 'a watch or a device that looks for a computer must pass over it');
    await onPhone.press('חבר למחשב'); assert.match(onPhone.text(), /המחשב לא נמצא/, 'the tablet is not the computer');
    const number = text => (text.match(/\d{3} \d{3}/) || [''])[0], joinTablet = async yes => { const done = onPhone.press('התחבר למכשיר שמחכה'), q = await until(() => onTablet.request()); await until(() => number(onPhone.text())); assert.equal(number(q.text), number(onPhone.text())); assert.match(q.text, /Phone/); q.answer(yes); await done; };
    await joinTablet(false); assert.match(onPhone.text(), /לא אושר במכשיר השני/);
    await edit(tablet, s => { s.pastExamsBank.t = 1; }); await edit(phone, s => { s.miluimDays['2027-01-03'] = true; }); await joinTablet(true);
    await everywhere(s => s.pastExamsBank.t === 1 && s.miluimDays['2027-01-03'], [phone, tablet]); assert.match(onPhone.text(), /Tablet/); assert.match(onTablet.text(), /Phone/);
    console.log('ok: a phone and a tablet join directly');

    // Without the computer: changes in both directions by themselves, then quiet. The button works on both sides
    await edit(phone, s => { s.currentActiveSemester = 5; }); await everywhere(s => s.currentActiveSemester === 5, [phone, tablet]);
    await edit(tablet, s => { s.courses['104032'].tasks.push({ id: 'new', title: 'new', completed: false }); }); await everywhere(s => s.courses['104032'].tasks.some(t => t.id === 'new'), [phone, tablet]);
    assert.match(await tablet.win.WifiSync.syncAll(), /^סונכרנו: Phone$/); assert.match(await phone.win.WifiSync.syncAll(), /Tablet/);
    console.log('ok: changes without the computer');

    // Both also join the computer, which has something of its own
    await edit(pc, s => { s.pastExamsBank.pc = 1; }); await computerOn(); server.startPairing(); await wait(60);
    for (const [card, d] of [[onPhone, phone], [onTablet, tablet]]) { const done = card.press('חבר למחשב'), q = await until(() => server.status().request); server.answerRequest(q.id, true); await done; assert.equal(card.has('חבר למחשב'), false); assert(d.win.gameState.pastExamsBank.pc); }
    await everywhere(s => s.pastExamsBank.pc && s.pastExamsBank.t && s.currentActiveSemester === 5);
    console.log('ok: all three together');

    // The computer is closed and keeps old values. Later it saves something else, so its record is the newest, but its old values must not win
    computerOff(); await edit(phone, s => { s.currentActiveSemester = 6; delete s.miluimDays['2027-01-03']; s.courses['104032'].tasks = []; s.deletedTaskIds = ['new']; s.deletedTaskTimestamps = { new: Date.now() }; });
    await everywhere(s => s.currentActiveSemester === 6 && !s.courses['104032'].tasks.length, [phone, tablet]);
    await edit(tablet, s => { s.currentActiveSemester = 7; s.courses['104031'].tasks[0].completed = true; }); await everywhere(s => s.currentActiveSemester === 7 && s.courses['104031'].tasks[0].completed, [phone, tablet]);
    await edit(pc, s => { s.pastExamsBank.late = 1; }); await computerOn(); awayTurn(tablet); awayTurn(phone);
    await everywhere(s => s.currentActiveSemester === 7 && !s.miluimDays['2027-01-03'] && !s.courses['104032'].tasks.length && s.courses['104031'].tasks[0].completed && s.pastExamsBank.late === 1); await quiet();
    console.log('ok: old values on the computer do not win');

    // Everything changed at once on all three
    await Promise.all([edit(pc, s => { s.courses['104031'].grade = 91; s.userSettings.pc = 1; }), edit(phone, s => { s.courses['104032'].tasks.push({ id: 'p', title: 'p', completed: false }); }), edit(tablet, s => { s.studyTracking = { progress: { 104031: { done: [1], updatedAt: Date.now() } }, notes: {}, bookmarks: [], updatedAt: Date.now() }; })]);
    await everywhere(s => s.courses['104031'].grade === 91 && s.courses['104032'].tasks.some(t => t.id === 'p') && s.studyTracking && s.studyTracking.progress['104031'].done.length === 1); await quiet();
    console.log('ok: changes on all three at once');

    // The AI key: three old keys without a time become one, a new one and a removal reach all three, and it becomes quiet
    const KEY = 'semestero_byok_ai_config', keys = () => Object.values(all).map(d => d.win.SemesteroAI.loadConfig().apiKey), keysAre = key => until(() => keys().every(k => k === key)).catch(() => { throw new Error('The AI keys are ' + JSON.stringify(keys()) + ', not ' + key); });
    Object.entries(all).forEach(([n, d]) => { d.mem.set(KEY, JSON.stringify({ provider: 'gemini', apiKey: 'OLD-' + n })); d.win.document.body = null; vm.runInContext(fs.readFileSync(path.join(__dirname, '../ai_assistant.js'), 'utf8'), d.win); });
    await phone.win.WifiSync.sync(false); await tablet.win.WifiSync.sync(false); await keysAre('OLD-pc');
    tablet.win.SemesteroAI.saveConfig({ provider: 'gemini', apiKey: 'NEW-1', model: '' }); await keysAre('NEW-1'); await quiet();
    computerOff(); phone.win.SemesteroAI.saveConfig({ provider: 'gemini', apiKey: '', model: '' }); await until(() => !tablet.win.SemesteroAI.loadConfig().apiKey); await computerOn(); awayTurn(tablet); awayTurn(phone); await keysAre('');
    assert(!/OLD-|NEW-1/.test(traffic.join('')), 'the AI key is readable on the network'); console.log('ok: one AI key on all three');

    // An older version on the computer can't tell old values from new ones, so it is left out until it is updated
    // A sync that is still running from the steps above has already greeted the computer, and sync() then only waits for that one. So the test asks again
    const syncUntil = async right => { for (let i = 0; i < 5 && !right(); i++) await phone.win.WifiSync.sync(false); }, old = () => /גרסה ישנה/.test(onPhone.text());
    oldComputer = true; await syncUntil(old); assert.match(onPhone.text(), /גרסה ישנה/); oldComputer = false; await syncUntil(() => !old()); assert.doesNotMatch(onPhone.text(), /גרסה ישנה/);

    // Many random changes and syncs in pairs. For each field the last change wins, on every device
    let seed = 7; const random = n => (seed = (seed * 48271) % 2147483647) % n, last = {}, links = JSON.parse(phone.mem.get('semestero_wifi_pair')); assert.equal(links.length, 2);
    const syncOf = async (d, onlyComputer) => { const saved = JSON.parse(d.mem.get('semestero_wifi_pair')); if (d === phone) d.mem.set('semestero_wifi_pair', JSON.stringify(saved.filter(l => l.phone !== onlyComputer))); await d.win.WifiSync.sync(false); if (d === phone) { const now = JSON.parse(d.mem.get('semestero_wifi_pair')); d.mem.set('semestero_wifi_pair', JSON.stringify(saved.map(l => now.find(x => x.pcId === l.pcId) || l))); } };
    for (let i = 0; i < 150; i++) {
        const d = [pc, phone, tablet][random(3)];
        if (random(2)) { const k = 'field' + random(4), v = random(3) ? i : random(3); if (d.win.gameState[k] === v) continue; await edit(d, s => { s[k] = v; }); d.win.WifiSync.noteChanges(); last[k] = v; }
        else await [() => syncOf(phone, true), () => syncOf(phone, false), () => syncOf(tablet)][random(3)]();
    }
    for (let i = 0; i < 2; i++) { await syncOf(phone, true); await syncOf(tablet); await syncOf(phone, false); }
    Object.entries(last).forEach(([k, v]) => Object.entries(all).forEach(([n, d]) => assert.equal(d.win.gameState[k], v, k + ' on the ' + n)));
    console.log('Direct Wi-Fi sync test passed'); server.close(); fs.rmSync(folder, { recursive: true, force: true }); process.exit(0);
})().catch(e => { console.error('✗', e.stack); process.exit(1); });

// The phone and the computer sync over the home Wi-Fi while the cloud is down. Real server, real encryption, two simulated devices.
const assert = require('assert'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), crypto = require('crypto');
const { createCloudDb } = require('./helpers/cloud_db'); const { device } = require('./helpers/device'); const { createWifiServer, isHomeAddress } = require('../wifi_server');
const source = ['wifi_history', 'wifi_host', 'wifi_sync'].map(f => fs.readFileSync(path.join(__dirname, '../' + f + '.js'), 'utf8')).join('\n'), copy = v => JSON.parse(JSON.stringify(v)), wait = ms => new Promise(r => setTimeout(r, ms));
const course = (more = {}) => ({ status: 'active', tasks: [], ...more });
const start = { credits: 7, gpa: 80, lastModified: 1000, currentActiveSemester: 3, courses: { 104031: course({ tasks: [{ id: 'hw', title: 'hw', completed: false }] }), 104032: course() }, customCalendarEvents: [], userSettings: { theme: 'dark', size: 1 }, pastExamsBank: {}, miluimDays: {} };
const line = (port, text) => new Promise((done, fail) => { // what WifiSync.java does
    const s = net.connect(port, '127.0.0.1'); let got = '', sent = false; s.on('error', fail); s.on('close', () => fail(new Error('closed')));
    s.on('data', d => { got += d; if (!got.endsWith('\n')) return; if (!text || sent) { done(got.trim()); s.destroy(); } else { sent = true; got = ''; s.write(text + '\n'); } });
});

(async () => {
    const cloud = await createCloudDb({ students: ['a', 'b'].map(n => ({ id: 'st_' + n, name: n, email: n + '@x.com', password: 'pass-' + n, state: copy(start) })) }); await cloud.close();
    const login = async n => { const d = device(cloud); assert.equal(await d.A.loginWithPassword(n + '@x.com', 'pass-' + n), true); d.net.status = 402; return d; };
    const tablet = await login('a'), pc = await login('a'), phone = await login('a'), stranger = await login('b');
    const load = (d, extra) => { Object.assign(d.win, { TextEncoder, TextDecoder, Uint8Array, DataView, Blob, btoa, atob, CustomEvent: class {}, setInterval: () => 0 }, extra); d.win.document.dispatchEvent = () => {}; d.win.document.addEventListener = (type, f) => { if (type === 'input') d.typed = f; }; vm.runInContext(source, d.win); };
    let server; load(pc, { electronAPI: { wifiStatus: async () => server ? server.status() : { devices: [] }, wifiChanged: async () => server.tellDevices() } });
    pc.win.document.activeElement = { matches: () => pc.win.typing === true }; pc.win.typing = false;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wifi-')), file = path.join(folder, 'wifi.dat');
    const probe = net.createServer(); const port = await new Promise(r => probe.listen(0, () => { const p = probe.address().port; probe.close(() => r(p)); }));
    const make = () => createWifiServer({ file, port, account: async () => pc.win.WifiSync.account(), onSync: async q => copy(pc.win.WifiSync.receive(copy(q))) });
    server = make(); server.start();
    let loseAnswer = false; const traffic = [];
    const connect = d => { // the native bridge of the Android app
        const results = {};
        load(d, { SemesteroWidgetBridge: { wifiTake: id => results[id], wifiAsk: async (id, host, text) => {
            try {
                if (!host) results[id] = JSON.stringify([{ host: '192.168.1.5', hello: JSON.parse(await line(port, '')) }]);
                else { results[id] = await line(port, text); if (text) traffic.push(text, results[id]); if (text && loseAnswer) results[id] = ''; }
            } catch (e) { results[id] = ''; }
            d.win.WifiSync.nativeDone(id);
        } } });
        const input = { value: '' }; let button = null, joinButton = null; const boxes = { 'settings-card-wifi': {}, 'wifi-sync-content': { replaceChildren(...c) { button = c.find(x => ['חבר', 'סנכרן עכשיו'].includes(x.textContent)) || button; joinButton = c.find(x => x.textContent === 'חבר למחשב'); boxes.text = c.map(x => x.textContent).join(' '); } }, 'wifi-code-input': input };
        const before = d.win.document.getElementById; d.win.document.getElementById = id => boxes[id] || before(id);
        d.win.document.createElement = () => ({ append(...c) { button = c.find(x => x && x.textContent === 'חבר') || button; }, setAttribute() {}, classList: { toggle() {} } });
        return { text: () => boxes.text, async join() { await d.win.WifiSync.render(); return joinButton.onclick(); }, async pair(code) { await d.win.WifiSync.render(); input.value = code; await d.win.WifiSync.render(); await button.onclick(); return boxes.text; } };
    };
    const card = connect(phone), other = connect(stranger);
    const sync = async () => { await phone.win.WifiSync.sync(false); assert(!/#|לא /.test(card.text().replace('עוד לא סונכרן', '')), card.text()); };
    const edit = async (d, change) => { await wait(3); const s = copy(d.win.gameState); change(s); s.lastModified = Date.now(); d.win.gameState = s; d.A.saveActiveUserState(s, { skipCloudSync: true }); await wait(3); };
    const prints = d => { const f = d.A.fingerprintsOf(d.A.getSavedCopy().state); delete f.degreePlanUpdatedAt; return Object.entries(f).sort().join(' '); };
    const same = () => assert.equal(prints(pc), prints(phone), 'the two devices differ');
    const both = check => [pc, phone].forEach(d => assert(check(d.win.gameState), check + ' on ' + (d === pc ? 'the computer' : 'the phone')));

    // Pairing
    await assert.rejects(line(port, ''), 'a computer with no phone must not listen');
    let code = server.startPairing().code; await wait(100); assert.match(code, /^[A-Z2-9]{10}$/);
    assert.match(await card.pair('AAAAAAAAAA'), /הקוד לא נכון/); assert.equal(server.status().devices.length, 0);
    assert.match(await other.pair(code), /חשבונות שונים/, 'another account must be refused'); assert.equal(server.status().devices.length, 0);
    await edit(pc, s => { s.courses['104031'].grade = 91; s.courses['104031'].status = 'mastered'; s.studyTracking = { progress: { 104031: { done: [1, 2], updatedAt: Date.now() } }, notes: {}, bookmarks: [], updatedAt: Date.now() }; });
    await edit(phone, s => { s.courses['104032'].tasks.push({ id: 'new', title: 'new', completed: false }); s.userSettings.size = 2; });
    await card.pair(code.slice(0, 5).toLowerCase() + ' ' + code.slice(5)); assert.equal(server.status().devices.length, 1); assert.equal(server.status().code, '');
    both(s => s.courses['104031'].grade === 91); both(s => s.studyTracking.progress['104031'].done.length === 2); both(s => s.courses['104032'].tasks.some(t => t.id === 'new')); both(s => s.userSettings.size === 2); same();
    console.log('ok: pairing joins both devices');

    // Changes on both, and deletions. Where both changed the same setting group, the later change wins
    await edit(phone, s => { s.userSettings.theme = 'light'; s.miluimDays['2027-01-03'] = true; }); await edit(pc, s => { s.userSettings.size = 5; s.pastExamsBank.e = 1; }); await sync();
    both(s => s.userSettings.size === 5 && s.miluimDays['2027-01-03'] && s.pastExamsBank.e === 1); same();
    await edit(pc, s => { delete s.miluimDays['2027-01-03']; }); await edit(phone, s => { s.currentActiveSemester = 4; }); await sync(); both(s => !s.miluimDays['2027-01-03'] && s.currentActiveSemester === 4); same();
    await edit(pc, s => { s.courses['104032'].tasks = []; s.deletedTaskIds = ['new']; s.deletedTaskTimestamps = { new: Date.now() }; }); await sync(); both(s => !s.courses['104032'].tasks.some(t => t.id === 'new')); same();
    // A plan changed on the phone wins over the same old plan that the computer only stamped again later, and the other way round
    const plan = (...codes) => [{ semester: 4, courses: codes.map(code => ({ code })) }], codes = s => s.degreePlan[0].courses.map(c => c.code).join();
    await edit(phone, s => { s.degreePlan = plan('1'); s.degreePlanUpdatedAt = Date.now(); }); await sync(); both(s => codes(s) === '1');
    await edit(phone, s => { s.degreePlan = plan('1', '2'); s.degreePlanUpdatedAt = Date.now(); }); await edit(pc, s => { s.degreePlanUpdatedAt = Date.now() + 5000; }); await sync(); both(s => codes(s) === '1,2');
    await edit(pc, s => { s.degreePlan = plan('2'); s.degreePlanUpdatedAt = Date.now(); }); await edit(phone, s => { s.degreePlanUpdatedAt = Date.now() + 9000; }); await sync(); both(s => codes(s) === '2');
    console.log('ok: changes and deletions on both devices');

    // One tap: the same number on both screens, and nothing happens without the approval
    const tcard = connect(tablet), until = async check => { for (let i = 0; i < 80; i++) { const v = check(); if (v) return v; await wait(50); } assert.fail('Never happened: ' + check); };
    const shown = c => (c.text().match(/\d{3} \d{3}/) || [''])[0].replace(' ', ''), devices = () => server.status().devices.length;
    let done = tcard.join(), request = await until(() => server.status().request); await until(() => shown(tcard)); assert.equal(shown(tcard), request.number, 'the numbers differ'); assert.equal(devices(), 1);
    await wait(1800); assert.equal(devices(), 1, 'joined without approval'); server.answerRequest('another', true); assert(server.status().request, 'an approval for another request counted');
    server.answerRequest(request.id, false); await done; assert.match(tcard.text(), /לא אושר/); assert.equal(devices(), 1); assert.equal(server.status().request, null);
    done = other.join(); request = await until(() => server.status().request); server.answerRequest(request.id, true); await done; assert.match(other.text(), /חשבונות שונים/, 'another account must be refused'); assert.equal(devices(), 1);
    done = tcard.join(); request = await until(() => server.status().request); server.answerRequest(request.id, true); await done; assert.equal(devices(), 2);
    assert(tablet.win.gameState.courses['104031'].grade === 91 && codes(tablet.win.gameState) === '2', 'the tablet did not get the data');
    await edit(tablet, s => { s.pastExamsBank.t = 1; }); await tablet.win.WifiSync.sync(false); await sync(); both(s => s.pastExamsBank.t === 1);
    // Someone in between has a key of their own with each side, so the two numbers differ
    const talk = async v => JSON.parse(await line(port, JSON.stringify({ from: 'join', ...v }))), numbers = new Set();
    const attempt = async () => { // a device written out by hand, up to the number
        const e = crypto.createECDH('prime256v1'), mine = e.generateKeys(), a = await talk({ step: 'start', pub: mine.toString('base64') }); if (a.error) return a;
        const pcKey = Buffer.from(a.pub, 'base64'), key = crypto.createHash('sha256').update('semestero-wifi-1|join|').update(e.computeSecret(pcKey)).update(mine).update(pcKey).digest(), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
        c.setAAD(Buffer.from(['semestero-wifi-1', JSON.parse(await line(port, '')).id, a.join, 'join', 'numberask'].join('|')));
        const data = Buffer.concat([c.update(JSON.stringify({ random: crypto.randomBytes(32).toString('base64'), uid: 'st_a', name: 'x' })), c.final(), c.getAuthTag()]);
        assert.equal((await talk({ step: 'number', join: a.join, iv: iv.toString('base64'), data: data.toString('base64') })).error, undefined); return a;
    };
    for (let i = 0; i < 3; i++) {
        let a = await attempt(); for (let k = 0; k < 60 && a.error === 'waiting'; k++) { await wait(250); a = await attempt(); } assert(!a.error, a.error);
        const q = server.status().request; numbers.add(q.number); assert.equal((await talk({ step: 'number', join: a.join })).error, 'closed', 'the number can be asked for only once'); assert.equal((await talk({ step: 'wait', join: a.join })).wait, true);
        server.answerRequest(q.id, false); assert.equal((await talk({ step: 'wait', join: a.join })).error, 'refused');
    }
    assert.equal(numbers.size, 3, 'the same keys give a new number each time'); assert.equal((await attempt()).error, 'closed', 'after three refusals no more windows open'); assert.equal(devices(), 2);
    server.startPairing(); assert.equal(JSON.parse(await line(port, '')).join, true, 'the button on the computer allows requests again'); server.stopPairing();
    server.forget(server.status().devices[1].id); console.log('ok: joining with one tap');

    // The answer is lost after the computer already saved: its change must not be undone by the phone's older value
    await edit(pc, s => { s.currentActiveSemester = 6; }); loseAnswer = true; await phone.win.WifiSync.sync(false); loseAnswer = false; assert.match(card.text(), /המחשב לא נמצא/);
    await edit(phone, s => { s.pastExamsBank.f = 1; }); await sync(); both(s => s.currentActiveSemester === 6 && s.pastExamsBank.f === 1); same();
    // Nothing changed: nothing is saved again
    const at = pc.win.gameState.lastModified; await sync(); assert.equal(pc.win.gameState.lastModified, at);
    console.log('ok: a lost answer, and a sync with nothing new');

    // The phone lost its list of the last sync, and holds an older value that the computer changed since: the newer one stays, also if the phone saved something else later
    await edit(pc, s => { s.currentActiveSemester = 7; }); await sync(); await edit(pc, s => { s.currentActiveSemester = 8; });
    [...phone.mem.keys()].filter(k => k.startsWith('semestero_wifi_base_')).forEach(k => phone.mem.delete(k));
    await edit(phone, s => { s.pastExamsBank.h = 1; }); await sync(); both(s => s.currentActiveSemester === 8 && s.pastExamsBank.h === 1); same();
    console.log('ok: a lost list of the last sync');

    // Nobody presses anything: a change on either device reaches the other within seconds, and then it is quiet
    const soonOn = async (d, check) => { const from = Date.now(); while (!check(d.win.gameState)) { assert(Date.now() - from < 9000, 'the change did not arrive by itself: ' + check); await wait(50); } };
    await edit(phone, s => { s.pastExamsBank.auto = 1; }); await soonOn(pc, s => s.pastExamsBank.auto === 1);
    await edit(pc, s => { s.pastExamsBank.auto = 2; }); await soonOn(phone, s => s.pastExamsBank.auto === 2);
    await wait(300); const before = traffic.filter(m => m.length > 1500).length; await wait(4000); assert.equal(traffic.filter(m => m.length > 1500).length, before, 'the devices keep syncing although nothing changes');
    // While the person types on the computer, a sync that the phone starts by itself waits
    pc.win.typing = true; pc.typed(); const busy = copy(pc.win.WifiSync.receive({ uid: 'st_a', deviceId: 'x', auto: true, state: copy(phone.win.gameState) })); pc.win.typing = false; assert.equal(busy.error, 'typing');
    // The button on the computer says honestly which device answered
    const closed = server.status().devices.length; assert.equal(closed, 1); let all1 = await server.syncAll(); assert.equal(all1.map(d => d.synced).join(), 'true');
    phone.win.document.hidden = true; server.tellDevices(); await wait(9500); assert.equal(server.status().devices[0].online, false); all1 = await server.syncAll(); assert.equal(all1.map(d => d.synced).join(), 'false'); phone.win.document.hidden = false;
    console.log('ok: syncs by itself, and one button for all devices');

    // After a restart the pairing is still there
    server.close(); server = make(); server.start(); await wait(100); await edit(pc, s => { s.pastExamsBank.g = 1; }); await sync(); both(s => s.pastExamsBank.g === 1);

    // The AI key passes between approved devices, by itself. The last change wins, a removal too. On a tie of two old keys the computer's stays
    const KEY = 'semestero_byok_ai_config', keyOn = d => d.win.SemesteroAI.loadConfig().apiKey, setKey = async (d, apiKey) => { await wait(3); d.win.SemesteroAI.saveConfig({ provider: 'gemini', apiKey, model: 'm' }); };
    phone.mem.set(KEY, JSON.stringify({ provider: 'gemini', apiKey: 'OLD-PHONE-KEY' })); pc.mem.set(KEY, JSON.stringify({ provider: 'openai', apiKey: 'OLD-PC-KEY' }));
    [phone, pc].forEach(d => { d.win.document.body = null; vm.runInContext(fs.readFileSync(path.join(__dirname, '../ai_assistant.js'), 'utf8'), d.win); });
    await sync(); assert.deepEqual([keyOn(pc), keyOn(phone), phone.win.SemesteroAI.loadConfig().provider], ['OLD-PC-KEY', 'OLD-PC-KEY', 'openai']);
    const keysAre = async key => { const from = Date.now(); while (keyOn(pc) !== key || keyOn(phone) !== key) { assert(Date.now() - from < 9000, `the key did not become "${key}": computer "${keyOn(pc)}", phone "${keyOn(phone)}"`); await wait(50); } };
    await setKey(phone, 'SECRET-FROM-PHONE'); await keysAre('SECRET-FROM-PHONE'); await setKey(pc, 'SECRET-FROM-PC'); await keysAre('SECRET-FROM-PC');
    await setKey(phone, 'SECRET-1'); await setKey(pc, 'SECRET-2'); await keysAre('SECRET-2');
    await setKey(phone, ''); await keysAre(''); await sync(); assert.equal(keyOn(pc), '', 'the removed key came back');
    // A device whose clock is a day ahead does not block a later change
    pc.mem.set(KEY, JSON.stringify({ provider: 'gemini', apiKey: 'SECRET-AHEAD', model: '', at: Date.now() + 86400000 })); await sync(); assert.equal(keyOn(phone), 'SECRET-AHEAD'); await setKey(phone, 'SECRET-LAST'); await keysAre('SECRET-LAST');
    [null, 5, { at: 'x' }, { at: Infinity }, { at: 9e14, apiKey: 'x'.repeat(2000) }].forEach(bad => assert.equal(pc.win.SemesteroAI.takeKeyFromDevice(bad), false));
    // Never in the saved record (cloud and backups), never on a watch, never readable on the network
    [pc, phone].forEach(d => { assert(!/SECRET-|OLD-PC/.test(JSON.stringify(d.A.getSavedCopy().state))); [...d.mem].forEach(([k, v]) => assert(k === KEY || !/SECRET-|OLD-PC/.test(v), 'the AI key is also in ' + k)); });
    pc.win.collectWatchData = () => ({ tasks: [] }); assert(!/SECRET-/.test(JSON.stringify(pc.win.WifiSync.forWatch('st_a')))); assert(!/SECRET-|OLD-P/.test(traffic.join('')));
    console.log('ok: the AI key passes between the devices');

    // Someone else on the network
    const all = traffic.join(''); ['mastered', 'pastExamsBank', 'st_a', JSON.parse(phone.mem.get('semestero_wifi_pair'))[0].key].forEach(t => assert(!all.includes(t), t + ' is readable on the network'));
    const recorded = traffic.filter(t => t.includes('"from"')).pop(); assert.equal(JSON.parse(await line(port, recorded)).error, 'expired', 'a recorded message must not work again');
    const nonce = JSON.parse(await line(port, '')).nonce, forged = JSON.parse(recorded); assert.equal(JSON.parse(await line(port, JSON.stringify({ ...forged, nonce }))).error, 'unknown');
    code = server.startPairing().code; const guess = async () => JSON.parse(await line(port, JSON.stringify({ from: 'pair', nonce: JSON.parse(await line(port, '')).nonce, iv: crypto.randomBytes(12).toString('base64'), data: crypto.randomBytes(80).toString('base64') }))).error;
    for (let i = 0; i < 5; i++) assert.equal(await guess(), 'code'); assert.equal(await guess(), 'closed', 'the code must stop working after five wrong tries');
    assert(isHomeAddress('192.168.1.4') && isHomeAddress('::ffff:10.0.0.7') && !isHomeAddress('8.8.8.8') && !isHomeAddress('172.32.0.1'));
    server.forget(server.status().devices[0].id); await wait(50); await assert.rejects(line(port, ''), 'the computer must stop listening once no phone is left');
    console.log('ok: encrypted, no replay, no guessing, disconnecting');

    // The cloud returns: what was synced over Wi-Fi reaches it
    pc.net.status = 0; await pc.A.pullLatestStateFromCloud(false); let row; for (let i = 0; i < 50; i++) { row = (await cloud.db.query("select state_json from public.user_states where user_id='st_a'")).rows[0].state_json; if (row.currentActiveSemester === 8) break; await wait(200); }
    assert.equal(row.currentActiveSemester, 8); assert.equal(row.miluimDays['2027-01-03'], undefined); assert.equal(row.pastExamsBank.f, 1);
    phone.net.status = 0; await phone.A.pullLatestStateFromCloud(false); assert.equal(phone.win.gameState.pastExamsBank.g, 1); assert.equal(phone.win.gameState.currentActiveSemester, 8);
    console.log('Wi-Fi sync test passed'); server.close(); fs.rmSync(folder, { recursive: true, force: true }); process.exit(0);
})().catch(e => { console.error('✗', e.stack); process.exit(1); });

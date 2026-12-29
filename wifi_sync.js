// Sync between the apps on a student's phone, tablet and computer over the home Wi-Fi, without the cloud. One device asks: it sends its copy,
// the other one joins the two (AuthSync.mergeCopyFromDevice) and sends the result back. The computer only answers (wifi_server.js). A phone and
// a tablet ask the computer, and one of the two can also answer the other, so they sync without the computer (host, below).
// Every change starts a sync a few seconds later. The side that answers can't call, so each open device keeps one request waiting there (follow).
// The network part in the Android app is WifiSync.java and WifiListener.java. What passes between the devices is encrypted.
(function () {
    const PAIR_KEY = 'semestero_wifi_pair', BASE_KEY = 'semestero_wifi_base_', HISTORY_KEY = 'semestero_wifi_history_', HOST_KEY = 'semestero_wifi_host';
    const CODE_ROUNDS = 300000, CODE_LENGTH = 10; // also in wifi_host.js
    const AUTO_MS = 2 * 60000, AWAY_MS = 30000, SEARCH_AGAIN_MS = 10 * 60000;
    const SOON_MS = 2500, AT_LATEST_MS = 10000, TYPING_MS = 20000;
    const computer = window.electronAPI && window.electronAPI.wifiStatus ? window.electronAPI : null;
    const bridge = () => window.SemesteroWidgetBridge;
    const phoneReady = () => Boolean(bridge() && typeof bridge().wifiAsk === 'function');
    const text = new TextEncoder(), waiting = {};
    let running = null, note = '', lastSearchAt = 0, searching = null, clock = null;
    let onRequestKey = null;
    let soon = null, soonSince = 0, typedAt = 0, forced = false, busyThere = false; // busyThere: the person is typing on the other device
    const following = new Set(), away = new Set(), owed = new Set(); // links: with a request waiting there, not reachable now, and that need a sync although the record is the same
    let told = ''; // the record as the devices that ask this one last knew it
    let syncingAll = false, results = null; // computer: what the button that syncs every device found
    let joining = null; // this device waits for approval on the other one: { number, direct }. direct: a phone or a tablet, not the computer

    const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } };
    const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
    const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
    const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
    const fromBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
    const account = () => window.AuthSync.getActiveUser().id;

    // The devices that this one asks: [{ pcId, deviceId, key, host, uid, lastAt, name, phone }]. Up to 3.9 it was one computer, not a list
    const links = () => { const saved = read(PAIR_KEY); return Array.isArray(saved) ? saved : saved ? [saved] : []; };
    const saveLinks = list => list.length ? write(PAIR_KEY, list) : localStorage.removeItem(PAIR_KEY);
    const nameOf = link => link.name || (link.phone ? 'מכשיר' : 'המחשב');

    // ---- The side that answers. On the computer it is wifi_server.js; a phone or a tablet runs it here ----
    let answering = null; // { host, sync() }
    function phoneHost() {
        if (answering || computer || !window.WifiHost || !phoneReady() || typeof bridge().wifiListen !== 'function') return answering && answering.host;
        let wanted = false;
        const listen = () => bridge().wifiListen(wanted && !document.hidden); // Android stops an app that isn't on the screen, so it doesn't answer then
        const host = window.WifiHost.createWifiHost({ saved: read(HOST_KEY), store: saved => write(HOST_KEY, saved), listen: value => { wanted = value; listen(); },
            onSync: async request => receive(request), account: async () => account(), onChange: () => render(), name: deviceName, phone: true });
        answering = { host, listen };
        return host;
    }
    // What the page can ask of the side that answers here, on every kind of device
    const ownStatus = () => phoneHost() ? phoneHost().status() : { code: '', request: null, devices: [] };
    const side = computer ? { open: () => computer.wifiPair(), stop: () => computer.wifiPairStop(), answer: (id, yes) => computer.wifiAnswer(id, yes), forget: id => computer.wifiForget(id) }
        : { open: async () => phoneHost().startPairing(), stop: async () => phoneHost().stopPairing(), answer: async (id, yes) => phoneHost().answerRequest(id, yes), forget: async id => phoneHost().forget(id) };
    const askedBy = () => answering ? answering.host.status().devices : []; // phone: the devices that ask this one
    // An older version on the computer can't tell an old value from a new one, which matters once two devices also sync without it
    const triangle = () => askedBy().length > 0 || links().length > 1;

    // ---- What two devices last had in common, one list per other device. The newest two are kept: an answer can get lost on the way ----
    const basesFor = (uid, device) => read(BASE_KEY + uid + '_' + device) || [];
    const saveBases = (uid, device, list) => write(BASE_KEY + uid + '_' + device, list.slice(0, 2));

    // ---- The last values of every field, which every sync passes on (wifi_history.js) ----
    const historyKey = uid => HISTORY_KEY + uid;
    function noteHistory(uid, state) {
        const prints = window.AuthSync.fingerprintsOf(state), history = window.WifiHistory.note(read(historyKey(uid)), prints, Math.min(Date.now(), Number(state.lastModified) || Date.now()));
        write(historyKey(uid), history); return { history, prints };
    }
    function noteChanges() { const { uid, state } = window.AuthSync.getSavedCopy(); if (state) noteHistory(uid, state); }
    // Joins the copy of another device into this one
    function joinCopy(uid, copy, fields, theirHistory) {
        const { state } = window.AuthSync.getSavedCopy(); if (!state) return null;
        const mine = noteHistory(uid, state), theirs = { history: theirHistory, prints: window.AuthSync.fingerprintsOf(copy) };
        const joined = window.AuthSync.mergeCopyFromDevice(copy, fields, theirHistory ? window.WifiHistory.decide(mine, theirs) : null); if (!joined) return null;
        const history = window.WifiHistory.join(mine.history, theirHistory, window.AuthSync.fingerprintsOf(joined), Date.now());
        write(historyKey(uid), history); return { joined, history };
    }

    // ---- A change on this device ----
    // Showing a plan stamps it with the current time, so that stamp is no change
    const printOf = fields => JSON.stringify(Object.keys(fields || {}).filter(k => k !== 'degreePlanUpdatedAt').sort().map(k => [k, fields[k]]));
    const printNow = () => printOf(window.AuthSync.fingerprintsOf(window.AuthSync.getSavedCopy().state));
    // A sync draws the screen again, so one that the app starts by itself waits while the person types
    const typing = () => { const at = document.activeElement; return Date.now() - typedAt < TYPING_MS && Boolean(at && at.matches && at.matches('input, textarea, select, [contenteditable="true"]')); };

    // Called after every save. Several quick changes go as one sync. always: something outside the saved record changed
    function changed(always) {
        if (computer ? !computer.wifiChanged : !(phoneReady() && (links().length || askedBy().length))) return;
        if (always === true) forced = true;
        const now = Date.now(); if (!soon) soonSince = now;
        clearTimeout(soon); soon = setTimeout(send, now - soonSince > AT_LATEST_MS ? 0 : SOON_MS);
    }
    function send() {
        soon = null;
        if (running) { running.finally(changed); return; } // this change may have missed the sync that is on its way
        if (!computer && typing()) { changed(); return; }
        noteChanges();
        const print = printNow();
        if (print !== told || forced) { told = print; if (computer) computer.wifiChanged(); else if (answering) answering.host.tellDevices(); }
        if (forced) links().forEach(link => owed.add(link.pcId));
        forced = false; if (computer) return;
        const late = links().filter(link => { const base = basesFor(account(), link.pcId)[0]; return owed.has(link.pcId) || !(base && printOf(base.fields) === print); });
        if (late.length) sync(true, late).then(done => { if (!done && busyThere) changed(); });
    }

    // A phone can lose the list of the last sync, or part of its newest data, when it is closed right after a save. A field that is still
    // as it was in one of the last two syncs was not changed there, so it must not win over a newer value on the other device.
    function lastInCommon(state, bases, known) {
        if (!bases.length || known === bases[0]) return known ? known.fields : null;
        const fields = Object.assign({}, known && known.fields), now = window.AuthSync.fingerprintsOf(state);
        bases.forEach(b => Object.keys(now).forEach(k => { if (b.fields[k] === now[k]) fields[k] = now[k]; }));
        return fields;
    }

    // ---- The side that answers: join a device's copy and return the result ----
    function receive({ deviceId, uid, state, baseId, history, auto, aiKey }) {
        if (uid !== account()) return { error: 'account' };
        if (auto && typing()) return { error: 'typing' };
        const before = printNow();
        const bases = basesFor(uid, deviceId), known = bases.find(b => b.id === baseId);
        const result = joinCopy(uid, state, lastInCommon(state, bases, known), history);
        if (!result) return { error: 'busy' };
        const base = { id: newId(), fields: window.AuthSync.fingerprintsOf(result.joined) };
        saveBases(uid, deviceId, known ? [base, known] : [base]);
        const print = printOf(base.fields), isNew = print !== before; if (isNew || !told) told = print;
        // The AI key travels next to the record, not in it: the record also goes to the cloud and to backups (ai_assistant.js)
        const ai = window.SemesteroAI, newKey = Boolean(ai && ai.takeKeyFromDevice(aiKey));
        if (!computer && (isNew || newKey)) changed(newKey); // pass it on to the devices that this one asks
        return { state: result.joined, baseId: base.id, history: result.history, changed: isNew || newKey, aiKey: ai ? ai.keyForDevices() : null };
    }

    // ---- Computer: what a watch shows. A watch only reads ----
    function forWatch(uid) {
        if (uid !== account()) return { error: 'account' };
        const data = window.collectWatchData ? window.collectWatchData() : null;
        return data ? { data } : { error: 'busy' };
    }

    // ---- The side that asks: network and encryption ----
    function ask(host, line) {
        return new Promise((done, fail) => {
            const id = newId();
            waiting[id] = () => { delete waiting[id]; clearTimeout(timer); const answer = bridge().wifiTake(id); answer ? done(answer) : fail(new Error('unreachable')); };
            const timer = setTimeout(() => { delete waiting[id]; fail(new Error('unreachable')); }, 60000);
            bridge().wifiAsk(id, host, line);
        });
    }
    // Called by the Android app: an answer to ask(), or another device that connected here (WifiListener.java): first it gets the greeting, then it sends its line
    function nativeDone(id) {
        if (waiting[id]) { waiting[id](); return; }
        if (!/^in/.test(id) || !answering) return;
        const line = bridge().wifiTake(id), reply = value => bridge().wifiReply(id, JSON.stringify(value));
        if (!line) reply(answering.host.greeting()); else answering.host.answer(line).then(reply, () => reply({ error: 'busy' }));
    }

    const importKey = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
    async function keyFromCode(code, pcId) {
        const typed = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, ['deriveBits']);
        return importKey(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(pcId), iterations: CODE_ROUNDS }, typed, 256));
    }

    async function exchange(host, hello, key, from, value) {
        const label = part => text.encode(['semestero-wifi-1', hello.id, hello.nonce, from, part].join('|'));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label('ask') }, key, text.encode(JSON.stringify(value)));
        const answer = JSON.parse(await ask(host, JSON.stringify({ from, nonce: hello.nonce, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) })));
        if (answer.error) throw new Error(answer.error);
        const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(answer.iv), additionalData: label('answer') }, key, fromBase64(answer.data));
        return JSON.parse(new TextDecoder().decode(open));
    }

    // Everything that runs Semestero in this Wi-Fi, without this device itself. Addresses change, so the known ones are kept up to date
    function search() {
        lastSearchAt = Date.now();
        return searching = searching || ask('', '').then(answer => {
            const own = phoneHost() && phoneHost().id(), found = JSON.parse(answer).filter(c => c.hello.id !== own), known = links();
            known.forEach(link => { const now = found.find(c => c.hello.id === link.pcId); if (now) link.host = now.host; });
            if (known.length) saveLinks(known);
            return found;
        }).finally(() => { searching = null; });
    }

    const cleanCode = typed => String(typed || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    const deviceName = () => (navigator.userAgent.match(/Android [^;]*; ([^;)]+?)(?: Build|;|\))/) || [])[1] || 'Android';
    const ownPeer = () => phoneHost() ? { peer: phoneHost().id() } : {};
    function remember(hello, host, answer) {
        const phone = hello.direct !== undefined;
        askedBy().filter(d => d.peer === hello.id).forEach(d => side.forget(d.id)); // one direction is enough
        saveLinks([...links().filter(l => l.pcId !== hello.id && (phone || l.phone)), { pcId: hello.id, deviceId: answer.deviceId, key: answer.key, host, uid: account(), lastAt: 0, name: String(answer.name || ''), phone }]);
    }

    async function pair(typed) {
        const code = cleanCode(typed);
        if (code.length !== CODE_LENGTH) throw new Error('code');
        const open = (await search()).filter(c => c.hello.pairing);
        if (!open.length) throw new Error('unreachable');
        let problem = new Error('code');
        for (const { host, hello } of open) {
            try {
                const answer = await exchange(host, hello, await keyFromCode(code, hello.id), 'pair', { uid: account(), name: deviceName() });
                remember(hello, host, answer);
                return;
            } catch (e) { problem = e; }
        }
        throw problem;
    }

    // Joins without a code: the other device shows the same number as this one, and the person approves there (wifi_host.js explains why)
    async function join(attempt) {
        const found = (await search()).filter(c => (c.hello.direct !== undefined) === attempt.direct), asking = found.filter(c => c.hello.pairing || c.hello.direct === 2), all = asking.length ? asking : found;
        const open = all.filter(c => attempt.direct ? c.hello.direct : c.hello.join);
        if (!open.length) throw new Error(!attempt.direct && all.some(c => c.hello.join === undefined) ? 'old' : 'first');
        if (open.length > 1) throw new Error('several');
        const { host, hello } = open[0];
        const send = async value => { const answer = JSON.parse(await ask(host, JSON.stringify({ from: 'join', ...value }))); if (answer.error) throw new Error(answer.error); return answer; };
        const digest = async (...parts) => new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()));
        const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
        const mine = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)), random = crypto.getRandomValues(new Uint8Array(32));
        const { join: id, pub, commit } = await send({ step: 'start', pub: toBase64(mine) }), theirs = fromBase64(pub);
        const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, pair.privateKey, 256);
        const key = await importKey(await digest('semestero-wifi-1|join|', secret, mine, theirs)), label = text.encode(['semestero-wifi-1', hello.id, id, 'join'].join('|') + '|');
        const labelFor = part => new Uint8Array([...label, ...text.encode(part)]);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: labelFor('numberask') }, key, text.encode(JSON.stringify({ random: toBase64(random), uid: account(), name: deviceName(), ...ownPeer() })));
        const theirRandom = fromBase64((await send({ step: 'number', join: id, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) })).random);
        if (toBase64(await digest(theirs, mine, theirRandom)) !== commit) throw new Error('refused');
        const sum = await digest('number|', mine, theirs, random, theirRandom);
        attempt.number = String(new DataView(sum.buffer).getUint32(0) % 1000000).padStart(6, '0'); render();
        for (let lost = 0; joining === attempt;) {
            await new Promise(r => setTimeout(r, 1500)); if (joining !== attempt) return;
            let answer; try { answer = await send({ step: 'wait', join: id }); lost = 0; } catch (e) { if (e.message !== 'unreachable' || ++lost > 3) throw e; continue; }
            if (answer.wait) continue;
            const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(answer.iv), additionalData: labelFor('waitanswer') }, key, fromBase64(answer.data));
            if (joining === attempt) remember(hello, host, JSON.parse(new TextDecoder().decode(opened)));
            return;
        }
    }

    async function startJoin(direct) {
        if (joining) return;
        const attempt = joining = { number: '', direct }; note = ''; render();
        let problem = '';
        try { await join(attempt); } catch (e) { problem = (direct && DIRECT_PROBLEMS[e.message]) || JOIN_PROBLEMS[e.message] || explain(e); }
        if (joining !== attempt) return; // cancelled
        joining = null; note = problem; render();
        if (!problem) await sync(false);
    }

    // An address can change, so when the device doesn't answer there the whole Wi-Fi is searched
    async function greet(link, quiet) {
        try {
            const hello = JSON.parse(await ask(link.host, ''));
            if (hello.id === link.pcId) return { host: link.host, hello };
        } catch (e) {}
        if (quiet && Date.now() - lastSearchAt < SEARCH_AGAIN_MS) throw new Error('unreachable');
        const found = (await search()).find(c => c.hello.id === link.pcId);
        if (!found) throw new Error('unreachable');
        return found;
    }

    async function syncOnce(link, quiet) {
        if (link.uid !== account()) throw new Error('account');
        const { host, hello } = await greet(link, quiet);
        if (!hello.history && triangle()) throw new Error('oldComputer');
        const { uid, state } = window.AuthSync.getSavedCopy(); if (!state) throw new Error('busy');
        const { history, prints: sent } = noteHistory(uid, state), base = basesFor(uid, link.pcId)[0];
        const answer = await exchange(host, hello, await importKey(fromBase64(link.key)), link.deviceId, { uid, state, baseId: base ? base.id : '', history, auto: quiet, aiKey: window.SemesteroAI ? window.SemesteroAI.keyForDevices() : null });
        if (uid !== account()) throw new Error('account'); // signed out or switched while waiting
        // Something may have changed here in the meantime: only what is still as it was sent takes the answer
        const before = printNow(); if (!joinCopy(uid, answer.state, sent, answer.history)) throw new Error('busy');
        saveBases(uid, link.pcId, [{ id: answer.baseId, fields: window.AuthSync.fingerprintsOf(answer.state) }]);
        const now = links(), mine = now.find(l => l.deviceId === link.deviceId); if (mine) { Object.assign(mine, { host, lastAt: Date.now() }); saveLinks(now); }
        owed.delete(link.pcId);
        // On a tie between two old AI keys, a device that also asks the computer waits for the computer's key
        const newKey = Boolean(window.SemesteroAI && window.SemesteroAI.takeKeyFromDevice(answer.aiKey, !link.phone || links().every(l => l.phone)));
        if (triangle() && (newKey || printNow() !== before)) changed(newKey); // pass it on to the other devices
        if (hello.wait) follow(link.pcId);
    }

    // While the app is open, one request waits at every device that this one asks, which answers it when there is something new
    async function follow(id) {
        if (following.has(id)) return;
        following.add(id);
        try {
            while (!document.hidden && !joining) {
                const link = links().find(l => l.pcId === id); if (!link || link.uid !== account()) return;
                const hello = JSON.parse(await ask(link.host, '')); if (hello.id !== id || !hello.wait) throw new Error('unreachable');
                const news = await exchange(link.host, hello, await importKey(fromBase64(link.key)), link.deviceId, { uid: link.uid, wait: true });
                if (!news.changed) continue;
                while (typing()) await new Promise(r => setTimeout(r, 1000));
                while (running) await running;
                if (!await sync(true, [link])) await new Promise(r => setTimeout(r, 5000)); // the person is typing on the other device
            }
        } catch (e) { away.add(id); // it went away: the regular sync finds it again
        } finally { following.delete(id); showDevices(); }
    }

    const PROBLEMS = {
        unreachable: 'המחשב לא נמצא. ודא ש-Semestero פתוח במחשב, ושהטלפון והמחשב מחוברים לאותו Wi-Fi. אם Windows שואל, אשר ל-Semestero גישה לרשת פרטית.',
        code: 'הקוד לא נכון. בדוק אותו מול המסך של המחשב.', closed: 'הקוד כבר לא בתוקף. צור קוד חדש במחשב.', expired: 'החיבור נקטע. נסה שוב.',
        account: 'הטלפון והמחשב מחוברים לחשבונות שונים. התחבר לאותו חשבון בשניהם.', unknown: 'המחשב כבר לא מכיר את הטלפון הזה. נתק כאן, וחבר מחדש עם קוד.',
        oldComputer: 'ב-Semestero שבמחשב מותקנת גרסה ישנה, והיא לא מסתנכרנת יחד עם חיבור ישיר בין מכשירים. עדכן אותה במחשב.'
    };
    const JOIN_PROBLEMS = {
        first: 'המחשב לא נמצא. ודא ש-Semestero פתוח בו ושני המכשירים באותו Wi-Fi. אם זה המכשיר הראשון שמתחבר, לחץ במחשב על ״חבר מכשיר״, ואז נסה שוב.',
        old: 'ב-Semestero שבמחשב מותקנת גרסה ישנה. עדכן אותה, או התחבר עם קוד.', several: 'נמצאו כמה מחשבים עם Semestero. לחץ על ״חבר מכשיר״ במחשב שלך, ואז נסה שוב.',
        refused: 'החיבור לא אושר במחשב.', waiting: 'מכשיר אחר מחכה עכשיו לאישור במחשב. נסה שוב בעוד רגע.', closed: 'הבקשה כבר לא בתוקף. נסה שוב.'
    };
    const DIRECT_PROBLEMS = {
        first: 'המכשיר השני לא נמצא. ודא ששניהם באותו Wi-Fi, לחץ בו על ״חכה למכשיר אחר״, ואז נסה כאן שוב.', several: 'נמצאו כמה מכשירים. לחץ על ״חכה למכשיר אחר״ רק במכשיר אחד, ואז נסה שוב.',
        refused: 'החיבור לא אושר במכשיר השני.', waiting: 'מכשיר אחר כבר מחכה שם לאישור. נסה שוב בעוד רגע.', unreachable: 'המכשיר השני לא נמצא. ודא ש-Semestero פתוח בשניהם, ושהם באותו Wi-Fi.', account: 'המכשירים מחוברים לחשבונות שונים. התחבר לאותו חשבון בשניהם.'
    };
    const explain = e => PROBLEMS[e.message] || 'הסנכרון לא הצליח. נסה שוב.';

    // One sync at a time, with the given devices or all of them. Quiet: started by the app itself, so a device that is off is not reported.
    function sync(quiet, only) {
        if (running) return running;
        const asked = only || links(), failed = [];
        running = Promise.all(asked.map(link => syncOnce(link, quiet).then(() => { away.delete(link.pcId); }, e => { if (e.message === 'unreachable') away.add(link.pcId); failed.push({ link, e }); }))).then(() => {
            const old = failed.find(f => f.e.message === 'oldComputer');
            busyThere = failed.some(f => f.e.message === 'typing');
            if (!failed.length) { if (!quiet || !only) note = ''; } else if (!quiet) {
                const { link, e } = failed[0];
                note = failed.length < asked.length && e.message === 'unreachable' ? 'לא סונכרן עם ' + failed.map(f => nameOf(f.link)).join(', ') + '. פתח שם את Semestero, באותו Wi-Fi.' : (link.phone && DIRECT_PROBLEMS[e.message]) || explain(e);
            } else if (old) note = explain(old.e);
            return !failed.length;
        }).finally(() => { running = null; render(); });
        if (!quiet) { note = ''; render(); }
        return running;
    }

    // ---- Every device at once, and the list of devices in the sync window at the top ----
    async function syncAll() {
        if (syncingAll) return '';
        syncingAll = true; results = null; render();
        let asked = [];
        try {
            if (computer) results = await computer.wifiSyncAll();
            else {
                asked = links(); if (asked.length) await sync(false);
                results = askedBy().length ? await answering.host.syncAll() : [];
            }
        } finally { syncingAll = false; render(); }
        if (!results.length) return note || 'סונכרן עם ' + asked.map(nameOf).join(', ');
        const names = synced => [...asked.filter(l => !away.has(l.pcId) === synced).map(nameOf), ...results.filter(d => d.kind !== 'watch' && d.synced === synced).map(d => d.name)].join(', ');
        return [names(true) && 'סונכרנו: ' + names(true), names(false) && 'לא מחוברים עכשיו: ' + names(false)].filter(Boolean).join('. ');
    }
    async function devices() {
        if (computer) return (await computer.wifiStatus()).devices;
        return phoneReady() ? linkRows().concat(ownStatus().devices) : [];
    }
    const linkRows = () => links().map(l => ({ id: l.pcId, name: nameOf(l), kind: l.phone ? '' : 'computer', lastAt: l.lastAt, online: following.has(l.pcId), link: true }));
    function showDevices() { document.dispatchEvent(new CustomEvent('semestero-wifi-devices')); }

    // ---- The card in Settings ----
    const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
    const hint = value => el('p', { className: 'setting-hint', textContent: value, style: 'margin: 0 0 10px; display: block; line-height: 1.6;' });
    const button = (label, action, main) => el('button', { type: 'button', className: 'btn btn-sm ' + (main ? 'btn-primary' : 'btn-outline'), textContent: label, onclick: action, style: 'margin-inline-end: 8px;' });
    const when = at => at ? 'סנכרון אחרון: ' + new Date(at).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'עוד לא סונכרן';

    const bigNumber = (id, value) => el('div', { id, dir: 'ltr', textContent: value, style: 'font: 700 1.9rem monospace; letter-spacing: 4px; text-align: center; margin: 6px 0 10px;' });
    const spaced = number => number.slice(0, 3) + ' ' + number.slice(3);

    // A new device asks to join. Not a .modal-overlay, because the page hides those on a click outside. Escape refuses. Enter and a click outside do nothing, and the button waits a moment, so nobody approves by accident while typing
    function showRequest(request) {
        const old = document.getElementById('wifi-request');
        if (old && request && old.dataset.id === request.id) return;
        if (old) { old.remove(); window.removeEventListener('keydown', onRequestKey, true); }
        if (!request) return;
        const answer = yes => { dialog.remove(); window.removeEventListener('keydown', onRequestKey, true); side.answer(request.id, yes).then(render); };
        const yes = el('button', { type: 'button', className: 'btn btn-sm btn-primary', textContent: 'אשר', disabled: true, onclick: () => answer(true) });
        const no = el('button', { type: 'button', className: 'btn btn-sm btn-ghost', textContent: 'דחה', onclick: () => answer(false) });
        const title = el('h3', { className: 'sem-dialog-title', id: 'wifi-request-title', textContent: 'לחבר מכשיר חדש?' });
        const dialog = el('div', { id: 'wifi-request', className: 'wifi-request' },
            el('div', { className: 'modal-content small sem-dialog-card', dir: 'rtl' }, el('div', { className: 'modal-header sem-dialog-header' }, title),
                el('div', { className: 'modal-body sem-dialog-body' }, el('p', { className: 'sem-dialog-msg' }, el('bdi', { textContent: request.name }), request.kind === 'watch' ? ' מבקש לקבל מהמחשב הזה את מערכת השעות והמשימות. אשר רק אם זה השעון שלך, והוא מציג את אותו מספר:' : ' מבקש להסתנכרן עם המכשיר הזה. אשר רק אם זה המכשיר שלך, והוא מציג את אותו מספר:'), bigNumber('wifi-request-number', spaced(request.number))),
                el('div', { className: 'modal-footer sem-dialog-footer' }, no, yes)));
        dialog.dataset.id = request.id; dialog.setAttribute('role', 'alertdialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-labelledby', title.id);
        // Before the page's own Escape, which would only hide the window and leave the device waiting
        onRequestKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); answer(false); } };
        window.addEventListener('keydown', onRequestKey, true);
        document.body.appendChild(dialog); setTimeout(() => { yes.disabled = false; }, 1000);
    }

    async function render() {
        const status = computer ? await computer.wifiStatus() : ownStatus();
        showRequest(status.request);
        showDevices();
        const card = document.getElementById('settings-card-wifi'), box = document.getElementById('wifi-sync-content');
        if (!card || !box) return;
        card.hidden = !computer && !bridge();
        const named = document.getElementById('settings-group-wifi-hint'); if (named) named.hidden = card.hidden; // the closed group mentions Wi-Fi only where it works
        if (card.hidden) return;
        clearTimeout(clock);
        if (computer) return renderComputer(box, status);
        renderPhone(box, status, linkRows().concat(status.devices));
    }

    // Under a device's name: whether it is reachable, and what the button that syncs every device found
    function outcome(d) {
        const line = (value, color) => [el('small', { textContent: value, style: 'display: block; margin-top: 2px; color: ' + color })];
        const found = results && results.find(r => r.id === d.id);
        if (d.kind === 'watch') return line('השעון מתעדכן כשפותחים בו את Semestero', '#94a3b8');
        if (syncingAll) return line(d.online ? 'מסנכרן…' : 'מחפש…', '#94a3b8');
        if (found && found.synced) return line('סונכרן עכשיו', '#10b981');
        if (d.online) return line('מחובר עכשיו', '#10b981');
        return line((found ? 'לא סונכרן: ' : '') + 'לא מחובר עכשיו. הוא יסתנכרן כשתפתח בו את Semestero', found ? '#f59e0b' : '#94a3b8');
    }

    const deviceRow = d => el('div', { style: 'display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px;' },
        el('span', {}, el('bdi', { textContent: d.name }), ' · ' + when(d.lastAt), ...outcome(d)),
        button('נתק', () => { if (!d.link) { side.forget(d.id).then(render); return; } saveLinks(links().filter(l => l.pcId !== d.id)); note = ''; render(); }));

    function renderComputer(box, s) {
        const parts = [];
        if (s.problem) parts.push(hint('אי אפשר לקבל חיבורים כרגע (' + s.problem + '). סגור את Semestero ופתח אותו מחדש.'));
        if (s.code) {
            const left = Math.max(1, Math.ceil((s.until - Date.now()) / 60000));
            parts.push(hint('בטלפון או בטאבלט, פתח הגדרות, לחץ על ״סנכרון וחיבורים״ ואז על ״חבר למחשב״. בשעון, פתח את Semestero, החלק למסך האחרון ולחץ על ״חיבור למחשב״. כאן ייפתח חלון לאישור.'), hint('אם זה לא עובד, בחר שם ״חיבור עם קוד״ והקלד:'),
                bigNumber('wifi-code', s.code.slice(0, 5) + ' ' + s.code.slice(5)),
                hint('אפשר להתחבר עכשיו, למשך ' + (left === 1 ? 'דקה' : left + ' דקות') + '. אם Windows שואל, אשר גישה לרשת פרטית.'), button('ביטול', () => computer.wifiPairStop().then(render)));
            clock = setTimeout(render, 30000);
        } else {
            parts.push(hint(s.devices.length ? 'המכשירים האלה מסתנכרנים עם המחשב כש-Semestero פתוח בשניהם, באותו Wi-Fi. כדי להוסיף מכשיר, לחץ בהגדרות שלו על ״חבר למחשב״, או בשעון על ״חיבור למחשב״, ואשר כאן.' : 'חבר את הטלפון או הטאבלט פעם אחת, והנתונים יעברו ביניהם ישירות ב-Wi-Fi של הבית, מוצפנים ובלי ענן.'));
            parts.push(...s.devices.map(deviceRow));
            if (s.devices.some(d => d.kind !== 'watch')) { const all = button(syncingAll ? 'מסנכרן…' : 'סנכרן את כל המכשירים', syncAll, true); all.id = 'wifi-sync-all'; all.disabled = syncingAll; parts.push(all); }
            parts.push(button(s.devices.length ? 'חבר מכשיר נוסף' : 'חבר מכשיר', () => computer.wifiPair().then(render), !s.devices.length));
        }
        box.replaceChildren(...parts);
    }

    // A square for each character. One real input lies over them, like the code from the email (.auth-code), so pasting works as usual
    function codeField(value, onEnter) {
        const squares = Array.from({ length: CODE_LENGTH }, () => el('span', {}));
        const boxes = el('div', { className: 'auth-code-boxes' }, ...squares); boxes.setAttribute('aria-hidden', 'true');
        const show = () => {
            const code = cleanCode(input.value).slice(0, CODE_LENGTH);
            // Changing the text while a phone keyboard is still working on it can double letters, so small letters stay as typed
            if (input.value.toUpperCase() !== code) input.value = code;
            try { input.setSelectionRange(code.length, code.length); } catch (e) {}
            squares.forEach((square, i) => { square.textContent = code[i] || ''; square.classList.toggle('is-next', i === Math.min(code.length, CODE_LENGTH - 1)); });
        };
        const input = el('input', { id: 'wifi-code-input', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, value, oninput: show, onfocus: show, onclick: show, onkeyup: show, onkeydown: e => { if (e.key === 'Enter') onEnter(); } });
        input.setAttribute('aria-label', 'קוד מהמחשב, ' + CODE_LENGTH + ' תווים');
        show();
        return { input, field: el('div', { className: 'auth-code wifi-code', dir: 'ltr' }, boxes, input) };
    }

    function renderPhone(box, status, all) {
        if (!phoneReady()) { box.replaceChildren(hint('כדי לסנכרן עם המחשב ב-Wi-Fi, צריך להתקין את הגרסה החדשה של האפליקציה.')); return; }
        const parts = [], last = [], cancel = action => button('ביטול', action);
        const withComputer = links().some(l => !l.phone), openNow = id => { const old = document.getElementById(id); return Boolean(old && old.open); }; // a part that is open stays open when the card is drawn again
        const more = (id, title, ...inside) => el('details', { id, open: openNow(id), style: 'margin-top: 14px;' }, el('summary', { textContent: title, style: 'cursor: pointer; padding: 8px 0;' }), ...inside);
        if (joining) {
            const there = joining.direct ? 'במכשיר השני' : 'במחשב';
            if (joining.number) parts.push(hint(there + ' נפתח עכשיו חלון. אם מופיע בו אותו מספר, לחץ שם על ״אשר״:'), bigNumber('wifi-join-number', spaced(joining.number)));
            else parts.push(hint(joining.direct ? 'מחפש את המכשיר השני…' : 'מחפש את המחשב…'));
            parts.push(cancel(() => { joining = null; note = ''; render(); }));
        } else if (status.code) {
            parts.push(hint('מחכה למכשיר השני. פתח בו Semestero באותו Wi-Fi, ובאותו מקום בהגדרות לחץ על ״התחבר למכשיר שמחכה״. כאן ייפתח חלון לאישור.'), cancel(() => side.stop().then(render)));
        } else {
            if (all.length) {
                parts.push(...all.map(deviceRow));
                const busy = Boolean(running || syncingAll), now = button(busy ? 'מסנכרן…' : 'סנכרן עכשיו', syncAll, true); now.disabled = busy;
                parts.push(now);
            }
            if (!withComputer) {
                const old = document.getElementById('wifi-code-input'); // keep what was typed when the card is drawn again
                const { field, input } = codeField(old ? old.value : '', () => go.click());
                const go = button('חבר', async () => {
                    go.disabled = true; go.textContent = 'מחפש את המחשב…'; note = '';
                    try { await pair(input.value); render(); await sync(false); } catch (e) { note = explain(e); render(); }
                }, true);
                if (!all.length) parts.push(hint('פתח את Semestero במחשב, באותו Wi-Fi, ולחץ כאן. במחשב ייפתח חלון, ושם מאשרים.'));
                parts.push(button('חבר למחשב', () => startJoin(false), !all.length));
                last.push(more('wifi-with-code', 'חיבור עם קוד', hint('ב-Semestero במחשב, פתח הגדרות, לחץ על ״סנכרון וחיבורים״ ואז על ״חבר מכשיר״, והקלד כאן את הקוד שמופיע שם.'), field, go));
            }
            last.push(more('wifi-direct', 'חיבור ישיר בין טלפון לטאבלט, בלי מחשב', ...(answering
                ? [hint('שני המכשירים מסתנכרנים כש-Semestero פתוח על המסך בשניהם, באותו Wi-Fi. מחברים פעם אחת: במכשיר אחד לחץ על ״חכה למכשיר אחר״, ואז בשני על ״התחבר למכשיר שמחכה״.'),
                    button('חכה למכשיר אחר', () => { note = ''; side.open().then(render); }), button('התחבר למכשיר שמחכה', () => startJoin(true))]
                : [hint('כדי לחבר טלפון וטאבלט ישירות, צריך להתקין בשניהם את קובץ האפליקציה החדש.')])));
        }
        if (note) parts.push(el('p', { role: 'status', textContent: note, style: 'margin: 10px 0 0; color: #f59e0b; line-height: 1.6;' }));
        box.replaceChildren(...parts, ...last);
    }

    window.WifiSync = { account, receive, forWatch, nativeDone, sync, syncAll, devices, changed, noteChanges, render };

    function start() {
        if (phoneHost()) phoneHost().start();
        render();
        document.addEventListener('input', () => { typedAt = Date.now(); }, true);
        if (computer) { setInterval(() => { if (!document.hidden) render(); }, 30000); return; } // a device that closed is no longer connected
        if (!phoneReady()) return;
        const auto = () => { if (!document.hidden && links().length) sync(true); if (answering) answering.listen(); }; // listen: the Wi-Fi may have changed
        setTimeout(auto, 4000); setInterval(auto, AUTO_MS);
        setInterval(() => { const some = links().filter(l => away.has(l.pcId)); if (!document.hidden && some.length) sync(true, some); }, AWAY_MS); // it may be open again
        document.addEventListener('visibilitychange', () => { if (document.hidden && soon) { clearTimeout(soon); send(); } auto(); }); // leaving the app: send now
        window.addEventListener('online', auto);
    }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();

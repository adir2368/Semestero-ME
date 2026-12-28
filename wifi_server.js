// The computer's side of syncing over the home Wi-Fi (Electron main process). The phone asks, the computer answers.
// Every message is one line of JSON over TCP. Only the greeting and error names are readable on the network: the data is
// encrypted with a key that the two devices agreed on during pairing, and each request must use a fresh number (nonce).
const net = require('net'); const crypto = require('crypto'); const fs = require('fs');

const PORT = 47631; // also in WifiSync.java
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // without characters that look alike
const CODE_LENGTH = 10, CODE_MINUTES = 5, CODE_TRIES = 5, CODE_ROUNDS = 300000; // CODE_ROUNDS is also in wifi_sync.js
const JOIN_MS = 2 * 60000, JOIN_GONE_MS = 10000, JOIN_REFUSALS = 3; // a new device waits for approval; it asks again every 1.5 seconds while it waits
const WAIT_MS = 25000, SEEN_MS = 8000; // a device with Semestero open keeps one request waiting here, so the computer can tell it about news. WifiSync.java gives up after 30 seconds
const NONCE_MS = 60000, MAX_NONCES = 500, MAX_LINE = 12 * 1024 * 1024;

const isHomeAddress = address => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(String(address || ''));
const label = (pcId, nonce, from, part) => Buffer.from(['semestero-wifi-1', pcId, nonce, from, part].join('|'));

function lock(key, value, aad) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(aad);
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]);
    return { iv: iv.toString('base64'), data: data.toString('base64') };
}

function unlock(key, box, aad) {
    const data = Buffer.from(String(box.data), 'base64'); if (data.length < 16) throw new Error('too short');
    const open = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(String(box.iv), 'base64'), { authTagLength: 16 });
    open.setAAD(aad); open.setAuthTag(data.subarray(-16));
    return JSON.parse(Buffer.concat([open.update(data.subarray(0, -16)), open.final()]).toString('utf8'));
}

// file: where the paired phones are kept. seal/unseal: protects that file. onSync(request): merges a phone's copy and returns
// { state, baseId, changed, aiKey } or { error }. changed: the computer's copy is different now. onWatch({ uid }): returns { data } for a watch, or { error }. account(): the signed-in account. onChange(): something shown on the page changed.
// onJoin(): a new device waits for approval.
function createWifiServer({ file, seal = t => Buffer.from(t), unseal = b => b.toString('utf8'), onSync, onWatch = () => ({ error: 'busy' }), account, onChange = () => {}, onJoin = () => {}, port = PORT }) {
    let server = null, pairing = null, joining = null, refusals = 0, problem = '', saved = { pcId: crypto.randomUUID(), devices: {} };
    let newsAt = 0; // when the computer last had something the devices should fetch
    const nonces = new Map(), waiting = new Map(), seen = new Map();
    try { const read = JSON.parse(unseal(fs.readFileSync(file))); if (read && read.pcId && read.devices) saved = read; } catch (_) {}
    const store = () => fs.writeFileSync(file, seal(JSON.stringify(saved)));

    function newNonce() {
        const now = Date.now();
        for (const [n, at] of nonces) if (now - at > NONCE_MS || nonces.size >= MAX_NONCES) nonces.delete(n);
        const nonce = crypto.randomBytes(16).toString('hex'); nonces.set(nonce, now); return nonce;
    }
    function useNonce(nonce) { const at = nonces.get(nonce); nonces.delete(nonce); return Boolean(at) && Date.now() - at <= NONCE_MS; }

    // A watch only reads. It doesn't know the account, so it gets the one that was signed in when it was approved
    function addDevice(name, watchOf) {
        const id = crypto.randomUUID(), key = crypto.randomBytes(32).toString('base64');
        saved.devices[id] = { key, name: String(name || '').slice(0, 40), addedAt: Date.now(), lastAt: 0, ...(watchOf ? { kind: 'watch', uid: watchOf } : {}) };
        store(); return { deviceId: id, key };
    }

    // ---- Joining without a code: both screens show a number, and the person approves on the computer ----
    // The two sides agree on a key (ECDH). The number is made from both public keys and a random part of each side, and the computer
    // commits to its part (commit) before it sees the device's. So someone in between, who would need a key of their own with each
    // side, can't choose keys that give the same number on both screens: every try has a chance of one in a million.
    const canJoin = () => Boolean(pairing) || (refusals < JOIN_REFUSALS && Object.keys(saved.devices).length > 0);
    const hash = (...parts) => { const h = crypto.createHash('sha256'); parts.forEach(p => h.update(p)); return h.digest(); };
    function endJoin() { if (joining) clearInterval(joining.timer); joining = null; onChange(); }

    async function answerJoin(ask) {
        if (ask.step === 'start') {
            if (!canJoin()) return { error: 'closed' };
            if (joining) return { error: 'waiting' };
            const theirs = Buffer.from(String(ask.pub), 'base64'); if (theirs.length !== 65) return { error: 'format' };
            const pair = crypto.createECDH('prime256v1'), pub = pair.generateKeys(); const secret = pair.computeSecret(theirs), random = crypto.randomBytes(32);
            const now = joining = { id: crypto.randomUUID(), key: hash('semestero-wifi-1|join|', secret, theirs, pub), pub, theirs, random, number: '', name: '', state: 'new', startedAt: Date.now(), seenAt: Date.now() };
            now.timer = setInterval(() => {
                if (joining !== now || (Date.now() - now.startedAt < JOIN_MS && Date.now() - now.seenAt < JOIN_GONE_MS)) return;
                if (now.state === 'asked' && Date.now() - now.startedAt >= JOIN_MS) refusals += 1; // nobody answered
                endJoin();
            }, 1000);
            if (now.timer.unref) now.timer.unref();
            return { join: now.id, pub: pub.toString('base64'), commit: hash(pub, theirs, random).toString('base64') };
        }
        const now = joining; if (!now || now.id !== ask.join) return { error: 'closed' };
        const aad = part => label(saved.pcId, now.id, 'join', ask.step + part);
        now.seenAt = Date.now();
        if (ask.step === 'number') {
            if (now.state !== 'new') return { error: 'closed' };
            let request; try { request = unlock(now.key, ask, aad('ask')); } catch (_) { endJoin(); return { error: 'closed' }; }
            const theirRandom = Buffer.from(String(request.random), 'base64'); if (theirRandom.length !== 32) { endJoin(); return { error: 'format' }; }
            now.number = String(hash('number|', now.theirs, now.pub, theirRandom, now.random).readUInt32BE(0) % 1000000).padStart(6, '0');
            now.name = String(request.name || '').slice(0, 40); now.uid = String(request.uid); now.kind = request.kind === 'watch' ? 'watch' : ''; now.state = 'asked';
            onChange(); onJoin();
            return { random: now.random.toString('base64') };
        }
        if (ask.step !== 'wait') return { error: 'format' };
        if (now.state === 'refused') { endJoin(); return { error: 'refused' }; }
        if (now.state !== 'approved') return { wait: true };
        const uid = await account(); if (typeof uid !== 'string') return { wait: true }; // the page is busy
        if (now.kind !== 'watch' && now.uid !== uid) { endJoin(); return { error: 'account' }; }
        if (!now.device) { now.device = addDevice(now.name, now.kind === 'watch' && uid); if (pairing) stopPairing(); else update(); } // asked again after a lost answer: the same device
        return lock(now.key, now.device, aad('answer'));
    }
    function answerRequest(id, yes) {
        if (!joining || joining.id !== id || joining.state !== 'asked') return status();
        joining.state = yes ? 'approved' : 'refused'; refusals = yes ? 0 : refusals + 1;
        onChange(); return status();
    }

    async function answer(line) {
        let ask; try { ask = JSON.parse(line); } catch (_) { return { error: 'format' }; }
        if (ask && ask.from === 'join') return answerJoin(ask);
        if (!ask || typeof ask.from !== 'string' || !useNonce(ask.nonce)) return { error: 'expired' };
        const aad = part => label(saved.pcId, ask.nonce, ask.from, part);
        if (ask.from === 'pair') {
            const now = pairing; if (!now) return { error: 'closed' };
            const key = await now.key; let request;
            if (pairing !== now) return { error: 'closed' };
            try { request = unlock(key, ask, aad('ask')); } catch (_) {
                now.tries += 1; if (now.tries >= CODE_TRIES) stopPairing();
                return { error: 'code' };
            }
            if (String(request.uid) !== String(await account())) return { error: 'account' };
            if (pairing !== now) return { error: 'closed' };
            const device = addDevice(request.name); stopPairing();
            return lock(key, device, aad('answer'));
        }
        const device = Object.prototype.hasOwnProperty.call(saved.devices, ask.from) ? saved.devices[ask.from] : null;
        if (!device) return { error: 'unknown' };
        const key = Buffer.from(device.key, 'base64'); let request;
        try { request = unlock(key, ask, aad('ask')); } catch (_) { return { error: 'unknown' }; }
        if (device.kind === 'watch') {
            const result = await onWatch({ uid: device.uid });
            if (!result || result.error || !result.data) return { error: (result && result.error) || 'busy' };
            if (saved.devices[ask.from]) { device.lastAt = Date.now(); store(); onChange(); }
            return lock(key, result.data, aad('answer'));
        }
        const first = !online(ask.from); seen.set(ask.from, Date.now());
        if (request.wait) { const news = hold(ask.from); if (first) onChange(); return lock(key, await news, aad('answer')); }
        const result = await onSync({ deviceId: ask.from, uid: request.uid, state: request.state, baseId: request.baseId, auto: request.auto === true, aiKey: request.aiKey });
        if (!result || result.error || !result.state) return { error: (result && result.error) || 'busy' };
        if (result.changed) tellDevices(ask.from);
        if (saved.devices[ask.from]) { device.lastAt = Date.now(); store(); onChange(); }
        return lock(key, { state: result.state, baseId: result.baseId, aiKey: result.aiKey }, aad('answer'));
    }

    function onConnection(socket) {
        if (!isHomeAddress(socket.remoteAddress)) { socket.destroy(); return; }
        const parts = []; let size = 0, busy = false;
        socket.setTimeout(30000, () => socket.destroy()); socket.on('error', () => socket.destroy());
        socket.write(JSON.stringify({ semestero: 1, id: saved.pcId, nonce: newNonce(), pairing: Boolean(pairing), join: canJoin(), watch: true, wait: true }) + '\n');
        socket.on('data', async chunk => {
            if (busy) return;
            size += chunk.length; if (size > MAX_LINE) { socket.destroy(); return; }
            const end = chunk.indexOf(10); parts.push(end < 0 ? chunk : chunk.subarray(0, end)); if (end < 0) return;
            busy = true; let reply;
            try { reply = await answer(Buffer.concat(parts).toString('utf8')); } catch (_) { reply = { error: 'busy' }; }
            if (!socket.destroyed) socket.end(JSON.stringify(reply) + '\n');
        });
    }

    // ---- News for the devices. The computer can't call them, so it answers the request that each open one keeps waiting ----
    const online = id => waiting.has(id) || Date.now() - (seen.get(id) || 0) < SEEN_MS;
    function hold(id) {
        const device = saved.devices[id], before = waiting.get(id); if (before) before({});
        if (newsAt > device.lastAt) return { changed: true };
        return new Promise(done => {
            const finish = value => { clearTimeout(timer); if (waiting.get(id) === finish) waiting.delete(id); seen.set(id, Date.now()); done(value); };
            const timer = setTimeout(finish, WAIT_MS, {}); waiting.set(id, finish);
        });
    }
    function tellDevices(except) {
        newsAt = Date.now();
        for (const [id, finish] of [...waiting]) if (id !== except) finish({ changed: true });
    }
    // Asks every open device to sync and says which ones did. A device that is closed or asleep can't be reached
    async function syncAll() {
        const from = Date.now(); tellDevices();
        const left = () => Object.entries(saved.devices).filter(([id, d]) => d.kind !== 'watch' && d.lastAt < from && (online(id) ? Date.now() - from < 20000 : Date.now() - from < 3000));
        while (left().length) await new Promise(r => setTimeout(r, 150));
        return Object.entries(saved.devices).map(([id, d]) => ({ id, name: d.name, kind: d.kind || '', synced: d.lastAt >= from }));
    }

    // Listens only while there is a paired phone or an open code, so other students' computers open no port
    function update() {
        const wanted = Boolean(pairing) || Object.keys(saved.devices).length > 0;
        if (wanted && !server) {
            const s = net.createServer(onConnection); s.maxConnections = 40; server = s; problem = '';
            s.on('error', e => { if (server === s) { server = null; problem = e.code || 'error'; onChange(); } });
            s.listen(port, '0.0.0.0');
        } else if (!wanted && server) { server.close(); server = null; }
        onChange();
    }

    function startPairing() {
        if (pairing) clearTimeout(pairing.timer);
        const code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('');
        const key = new Promise((ok, no) => crypto.pbkdf2(code, saved.pcId, CODE_ROUNDS, 32, 'sha256', (e, k) => e ? no(e) : ok(k)));
        pairing = { code, key, tries: 0, until: Date.now() + CODE_MINUTES * 60000, timer: setTimeout(stopPairing, CODE_MINUTES * 60000) };
        if (pairing.timer.unref) pairing.timer.unref();
        refusals = 0;
        update(); return status();
    }
    function stopPairing() { if (pairing) clearTimeout(pairing.timer); pairing = null; update(); return status(); }
    function forget(id) { delete saved.devices[id]; if (waiting.has(id)) waiting.get(id)({}); store(); update(); return status(); }
    function status() {
        return { problem, code: pairing ? pairing.code : '', until: pairing ? pairing.until : 0,
            request: joining && joining.state === 'asked' ? { id: joining.id, number: joining.number, name: joining.name, kind: joining.kind } : null,
            devices: Object.entries(saved.devices).map(([id, d]) => ({ id, name: d.name, kind: d.kind || '', addedAt: d.addedAt, lastAt: d.lastAt, online: online(id) })) };
    }
    function close() { for (const finish of [...waiting.values()]) finish({}); if (pairing) clearTimeout(pairing.timer); pairing = null; if (joining) clearInterval(joining.timer); joining = null; if (server) server.close(); server = null; }
    return { start: update, startPairing, stopPairing, answerRequest, forget, status, tellDevices: () => tellDevices(), syncAll, close };
}

module.exports = { createWifiServer, isHomeAddress, PORT };

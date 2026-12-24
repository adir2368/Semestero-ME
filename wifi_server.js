// The computer's side of syncing over the home Wi-Fi (Electron main process). The phone asks, the computer answers.
// Every message is one line of JSON over TCP. Only the greeting and error names are readable on the network: the data is
// encrypted with a key that the two devices agreed on during pairing, and each request must use a fresh number (nonce).
const net = require('net'); const crypto = require('crypto'); const fs = require('fs');

const PORT = 47631; // also in WifiSync.java
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // without characters that look alike
const CODE_LENGTH = 10, CODE_MINUTES = 5, CODE_TRIES = 5, CODE_ROUNDS = 300000; // CODE_ROUNDS is also in wifi_sync.js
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
// { state, baseId } or { error }. account(): the signed-in account. onChange(): something shown in Settings changed.
function createWifiServer({ file, seal = t => Buffer.from(t), unseal = b => b.toString('utf8'), onSync, account, onChange = () => {}, port = PORT }) {
    let server = null, pairing = null, problem = '', saved = { pcId: crypto.randomUUID(), devices: {} };
    const nonces = new Map();
    try { const read = JSON.parse(unseal(fs.readFileSync(file))); if (read && read.pcId && read.devices) saved = read; } catch (_) {}
    const store = () => fs.writeFileSync(file, seal(JSON.stringify(saved)));

    function newNonce() {
        const now = Date.now();
        for (const [n, at] of nonces) if (now - at > NONCE_MS || nonces.size >= MAX_NONCES) nonces.delete(n);
        const nonce = crypto.randomBytes(16).toString('hex'); nonces.set(nonce, now); return nonce;
    }
    function useNonce(nonce) { const at = nonces.get(nonce); nonces.delete(nonce); return Boolean(at) && Date.now() - at <= NONCE_MS; }

    async function answer(line) {
        let ask; try { ask = JSON.parse(line); } catch (_) { return { error: 'format' }; }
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
            const id = crypto.randomUUID(), secret = crypto.randomBytes(32).toString('base64');
            saved.devices[id] = { key: secret, name: String(request.name || '').slice(0, 40), addedAt: Date.now(), lastAt: 0 };
            store(); stopPairing();
            return lock(key, { deviceId: id, key: secret }, aad('answer'));
        }
        const device = Object.prototype.hasOwnProperty.call(saved.devices, ask.from) ? saved.devices[ask.from] : null;
        if (!device) return { error: 'unknown' };
        const key = Buffer.from(device.key, 'base64'); let request;
        try { request = unlock(key, ask, aad('ask')); } catch (_) { return { error: 'unknown' }; }
        const result = await onSync({ deviceId: ask.from, uid: request.uid, state: request.state, baseId: request.baseId });
        if (!result || result.error || !result.state) return { error: (result && result.error) || 'busy' };
        if (saved.devices[ask.from]) { device.lastAt = Date.now(); store(); onChange(); }
        return lock(key, { state: result.state, baseId: result.baseId }, aad('answer'));
    }

    function onConnection(socket) {
        if (!isHomeAddress(socket.remoteAddress)) { socket.destroy(); return; }
        const parts = []; let size = 0, busy = false;
        socket.setTimeout(30000, () => socket.destroy()); socket.on('error', () => socket.destroy());
        socket.write(JSON.stringify({ semestero: 1, id: saved.pcId, nonce: newNonce(), pairing: Boolean(pairing) }) + '\n');
        socket.on('data', async chunk => {
            if (busy) return;
            size += chunk.length; if (size > MAX_LINE) { socket.destroy(); return; }
            const end = chunk.indexOf(10); parts.push(end < 0 ? chunk : chunk.subarray(0, end)); if (end < 0) return;
            busy = true; let reply;
            try { reply = await answer(Buffer.concat(parts).toString('utf8')); } catch (_) { reply = { error: 'busy' }; }
            if (!socket.destroyed) socket.end(JSON.stringify(reply) + '\n');
        });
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
        update(); return status();
    }
    function stopPairing() { if (pairing) clearTimeout(pairing.timer); pairing = null; update(); return status(); }
    function forget(id) { delete saved.devices[id]; store(); update(); return status(); }
    function status() {
        return { problem, code: pairing ? pairing.code : '', until: pairing ? pairing.until : 0,
            devices: Object.entries(saved.devices).map(([id, d]) => ({ id, name: d.name, addedAt: d.addedAt, lastAt: d.lastAt })) };
    }
    function close() { if (pairing) clearTimeout(pairing.timer); pairing = null; if (server) server.close(); server = null; }
    return { start: update, startPairing, stopPairing, forget, status, close };
}

module.exports = { createWifiServer, isHomeAddress, PORT };

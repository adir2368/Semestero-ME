// The side of a Wi-Fi sync that answers. The computer runs it in wifi_server.js, and a phone or a tablet runs it in the page (wifi_sync.js),
// so two of them can sync without the computer. Another device asks with one line of JSON, and gets one line back.
// Only the greeting and error names are readable on the network: the data is encrypted with a key that the two devices agreed on
// while joining, and each request must use a fresh number (nonce).
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.WifiHost = make(); })(typeof self === 'undefined' ? this : self, function () {
    const { crypto } = globalThis, { subtle } = crypto;
    const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // without characters that look alike
    const CODE_LENGTH = 10, CODE_MINUTES = 5, CODE_TRIES = 5, CODE_ROUNDS = 300000; // CODE_LENGTH and CODE_ROUNDS are also in wifi_sync.js
    const JOIN_MS = 2 * 60000, JOIN_GONE_MS = 10000, JOIN_REFUSALS = 3; // a new device waits for approval; it asks again every 1.5 seconds while it waits
    const WAIT_MS = 25000, SEEN_MS = 8000; // a device with Semestero open keeps one request waiting here, so it can be told about news. WifiSync.java gives up after 30 seconds
    const NONCE_MS = 60000, MAX_NONCES = 500;

    const text = new TextEncoder(), random = size => crypto.getRandomValues(new Uint8Array(size));
    const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
    const fromBase64 = value => Uint8Array.from(atob(String(value)), c => c.charCodeAt(0));
    const label = (hostId, nonce, from, part) => text.encode(['semestero-wifi-1', hostId, nonce, from, part].join('|'));
    const importKey = bytes => subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
    async function hash(...parts) {
        const all = parts.map(p => typeof p === 'string' ? text.encode(p) : new Uint8Array(p)), joined = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
        let at = 0; all.forEach(p => { joined.set(p, at); at += p.length; });
        return new Uint8Array(await subtle.digest('SHA-256', joined));
    }
    async function lock(key, value, aad) {
        const iv = random(12), data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, text.encode(JSON.stringify(value)));
        return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    }
    async function unlock(key, box, aad) {
        return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(box.iv), additionalData: aad }, key, fromBase64(box.data))));
    }
    const later = (timer) => { if (timer && timer.unref) timer.unref(); return timer; }; // on the computer: a timer must not keep the app running

    // saved: { pcId, devices } from the last time, or null. store(saved): keeps it. listen(wanted): starts or stops accepting connections.
    // onSync(request): merges a device's copy and returns { state, baseId, history, aiKey, changed } or { error }. changed: the copy here is different now.
    // onWatch({ uid }): returns { data } for a watch, or { error }. account(): the signed-in account. onChange(): something shown on the page changed.
    // onJoin(): a new device waits for approval. name(): what the other device calls this one.
    // phone: this is a phone or a tablet. Watches and devices that look for a computer pass over it.
    function createWifiHost({ saved, store, listen, onSync, onWatch = null, account, onChange = () => {}, onJoin = () => {}, name = () => '', phone = false }) {
        if (!saved || !saved.pcId || !saved.devices) saved = { pcId: crypto.randomUUID(), devices: {} };
        let pairing = null, joining = null, refusals = 0;
        let newsAt = 0; // when there was last something here that the devices should fetch
        const nonces = new Map(), waiting = new Map(), seen = new Map();

        function newNonce() {
            const now = Date.now();
            for (const [n, at] of nonces) if (now - at > NONCE_MS || nonces.size >= MAX_NONCES) nonces.delete(n);
            const nonce = [...random(16)].map(b => b.toString(16).padStart(2, '0')).join(''); nonces.set(nonce, now); return nonce;
        }
        function useNonce(nonce) { const at = nonces.get(nonce); nonces.delete(nonce); return Boolean(at) && Date.now() - at <= NONCE_MS; }

        // A watch only reads. It doesn't know the account, so it gets the one that was signed in when it was approved
        function addDevice(deviceName, watchOf, peer) {
            const id = crypto.randomUUID(), key = toBase64(random(32));
            if (peer) Object.keys(saved.devices).forEach(old => { if (saved.devices[old].peer === peer) delete saved.devices[old]; }); // it joined again
            saved.devices[id] = { key, name: String(deviceName || '').slice(0, 40), addedAt: Date.now(), lastAt: 0, ...(peer ? { peer } : {}), ...(watchOf ? { kind: 'watch', uid: watchOf } : {}) };
            store(saved); return { deviceId: id, key, name: name() };
        }

        // ---- Joining without a code: both screens show a number, and the person approves here ----
        // The two sides agree on a key (ECDH). The number is made from both public keys and a random part of each side, and this side
        // commits to its part (commit) before it sees the device's. So someone in between, who would need a key of their own with each
        // side, can't choose keys that give the same number on both screens: every try has a chance of one in a million.
        const canJoin = () => Boolean(pairing) || (refusals < JOIN_REFUSALS && Object.keys(saved.devices).length > 0);
        function endJoin() { if (joining) clearInterval(joining.timer); joining = null; onChange(); }

        async function answerJoin(ask) {
            if (ask.step === 'start') {
                if (!canJoin()) return { error: 'closed' };
                if (joining && joining.device) endJoin(); // that one has joined
                if (joining) return { error: 'waiting' };
                const theirs = fromBase64(ask.pub); if (theirs.length !== 65) return { error: 'format' };
                const now = joining = { id: crypto.randomUUID(), theirs, random: random(32), number: '', name: '', state: 'new', startedAt: Date.now(), seenAt: Date.now() };
                now.timer = later(setInterval(() => {
                    if (joining !== now || (Date.now() - now.startedAt < JOIN_MS && Date.now() - now.seenAt < JOIN_GONE_MS)) return;
                    if (now.state === 'asked' && Date.now() - now.startedAt >= JOIN_MS) refusals += 1; // nobody answered
                    endJoin();
                }, 1000));
                try {
                    const curve = { name: 'ECDH', namedCurve: 'P-256' }, pair = await subtle.generateKey(curve, false, ['deriveBits']);
                    now.pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
                    const secret = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256);
                    now.key = await importKey(await hash('semestero-wifi-1|join|', secret, theirs, now.pub));
                    return { join: now.id, pub: toBase64(now.pub), commit: toBase64(await hash(now.pub, theirs, now.random)) };
                } catch (_) { if (joining === now) endJoin(); return { error: 'format' }; }
            }
            const now = joining; if (!now || now.id !== ask.join) return { error: 'closed' };
            const aad = part => label(saved.pcId, now.id, 'join', ask.step + part);
            now.seenAt = Date.now();
            if (ask.step === 'number') {
                if (now.state !== 'new') return { error: 'closed' };
                now.state = 'number'; // only one try, also when two arrive together
                try {
                    const request = await unlock(now.key, ask, aad('ask')), theirRandom = fromBase64(request.random); if (theirRandom.length !== 32) throw new Error('format');
                    const sum = await hash('number|', now.theirs, now.pub, theirRandom, now.random);
                    if (joining !== now) return { error: 'closed' };
                    now.number = String(new DataView(sum.buffer).getUint32(0) % 1000000).padStart(6, '0');
                    now.name = String(request.name || '').slice(0, 40); now.uid = String(request.uid); now.kind = request.kind === 'watch' ? 'watch' : ''; now.peer = String(request.peer || '').slice(0, 40); now.state = 'asked';
                } catch (_) { if (joining === now) endJoin(); return { error: 'closed' }; }
                if (now.kind === 'watch' && !onWatch) { endJoin(); return { error: 'closed' }; }
                onChange(); onJoin();
                return { random: toBase64(now.random) };
            }
            if (ask.step !== 'wait') return { error: 'format' };
            if (now.state === 'refused') { endJoin(); return { error: 'refused' }; }
            if (now.state !== 'approved') return { wait: true };
            const uid = await account(); if (typeof uid !== 'string') return { wait: true }; // the page is busy
            if (now.kind !== 'watch' && now.uid !== uid) { endJoin(); return { error: 'account' }; }
            if (!now.device) { now.device = addDevice(now.name, now.kind === 'watch' && uid, now.peer); if (pairing) stopPairing(); else update(); } // asked again after a lost answer: the same device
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
                const now = pairing; if (!now || now.tries >= CODE_TRIES) return { error: 'closed' };
                now.tries += 1; // counted before the check, so many guesses at once don't help
                const key = await now.key; let request;
                try { request = await unlock(key, ask, aad('ask')); } catch (_) {
                    if (now.tries >= CODE_TRIES && pairing === now) stopPairing();
                    return { error: 'code' };
                }
                if (String(request.uid) !== String(await account())) return { error: 'account' };
                if (pairing !== now) return { error: 'closed' };
                const device = addDevice(request.name); stopPairing();
                return lock(key, device, aad('answer'));
            }
            const device = Object.prototype.hasOwnProperty.call(saved.devices, ask.from) ? saved.devices[ask.from] : null;
            if (!device) return { error: 'unknown' };
            const key = await importKey(fromBase64(device.key)); let request;
            try { request = await unlock(key, ask, aad('ask')); } catch (_) { return { error: 'unknown' }; }
            if (!saved.devices[ask.from]) return { error: 'unknown' }; // disconnected in the meantime
            if (device.kind === 'watch') {
                const result = onWatch ? await onWatch({ uid: device.uid }) : null;
                if (!result || result.error || !result.data) return { error: (result && result.error) || 'busy' };
                if (saved.devices[ask.from]) { device.lastAt = Date.now(); store(saved); onChange(); }
                return lock(key, result.data, aad('answer'));
            }
            const first = !online(ask.from); seen.set(ask.from, Date.now());
            if (request.wait) { const news = hold(ask.from); if (first) onChange(); return lock(key, await news, aad('answer')); }
            const result = await onSync({ deviceId: ask.from, uid: request.uid, state: request.state, baseId: request.baseId, history: request.history, auto: request.auto === true, aiKey: request.aiKey });
            if (!result || result.error || !result.state) return { error: (result && result.error) || 'busy' };
            if (result.changed) tellDevices(ask.from);
            if (saved.devices[ask.from]) { device.lastAt = Date.now(); store(saved); onChange(); }
            return lock(key, { state: result.state, baseId: result.baseId, history: result.history, aiKey: result.aiKey }, aad('answer'));
        }
        // direct: 2 while this phone or tablet waits for another one, 1 when it already has one, otherwise 0. The watch then says that the computer isn't there
        const greeting = () => ({ semestero: 1, id: saved.pcId, nonce: newNonce(), wait: true, history: true, watch: true,
            ...(phone ? { pairing: false, join: false, direct: pairing ? 2 : canJoin() ? 1 : 0 } : { pairing: Boolean(pairing), join: canJoin() }) });

        // ---- News for the devices. They can't be called, so the request that each open one keeps waiting is answered ----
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

        // Listens only while there is a paired device or an open code, so other students' devices open no port
        function update() { listen(Boolean(pairing) || Object.keys(saved.devices).length > 0); onChange(); }

        function startPairing() {
            if (pairing) clearTimeout(pairing.timer);
            const letters = [...random(64)].filter(b => b < 248); while (letters.length < CODE_LENGTH) letters.push(...[...random(16)].filter(b => b < 248)); // 248 is 8 x 31, so every letter has the same chance
            const code = letters.slice(0, CODE_LENGTH).map(b => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
            const key = subtle.importKey('raw', text.encode(code), 'PBKDF2', false, ['deriveBits'])
                .then(typed => subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(saved.pcId), iterations: CODE_ROUNDS }, typed, 256)).then(importKey);
            pairing = { code, key, tries: 0, until: Date.now() + CODE_MINUTES * 60000, timer: later(setTimeout(stopPairing, CODE_MINUTES * 60000)) };
            refusals = 0;
            update(); return status();
        }
        function stopPairing() { if (pairing) clearTimeout(pairing.timer); pairing = null; update(); return status(); }
        function forget(id) { delete saved.devices[id]; if (waiting.has(id)) waiting.get(id)({}); store(saved); update(); return status(); }
        function status() {
            return { code: pairing ? pairing.code : '', until: pairing ? pairing.until : 0,
                request: joining && joining.state === 'asked' ? { id: joining.id, number: joining.number, name: joining.name, kind: joining.kind } : null,
                devices: Object.entries(saved.devices).map(([id, d]) => ({ id, name: d.name, kind: d.kind || '', addedAt: d.addedAt, lastAt: d.lastAt, online: online(id), peer: d.peer || '' })) };
        }
        function close() { for (const finish of [...waiting.values()]) finish({}); if (pairing) clearTimeout(pairing.timer); pairing = null; if (joining) clearInterval(joining.timer); joining = null; }
        return { id: () => saved.pcId, greeting, answer, start: update, startPairing, stopPairing, answerRequest, forget, status, tellDevices: () => tellDevices(), syncAll, close };
    }
    return { createWifiHost };
});

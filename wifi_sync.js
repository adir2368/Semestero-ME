// Sync between the phone app and the computer app over the home Wi-Fi, without the cloud. The phone starts every sync:
// it sends its copy, the computer joins the two (AuthSync.mergeCopyFromDevice) and sends the result back.
// The network part is wifi_server.js on the computer and WifiSync.java on the phone. What passes between them is encrypted here.
(function () {
    const PAIR_KEY = 'semestero_wifi_pair', BASE_KEY = 'semestero_wifi_base_';
    const CODE_ROUNDS = 300000, CODE_LENGTH = 10; // also in wifi_server.js
    const AUTO_MS = 2 * 60000, SEARCH_AGAIN_MS = 10 * 60000;
    const computer = window.electronAPI && window.electronAPI.wifiStatus ? window.electronAPI : null;
    const bridge = () => window.SemesteroWidgetBridge;
    const phoneReady = () => Boolean(bridge() && typeof bridge().wifiAsk === 'function');
    const text = new TextEncoder(), waiting = {};
    let running = null, note = '', lastSearchAt = 0, clock = null;

    const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } };
    const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
    const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
    const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
    const fromBase64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
    const account = () => window.AuthSync.getActiveUser().id;

    // ---- What two devices last had in common, one list per other device. The newest two are kept: an answer can get lost on the way ----
    const basesFor = (uid, device) => read(BASE_KEY + uid + '_' + device) || [];
    const saveBases = (uid, device, list) => write(BASE_KEY + uid + '_' + device, list.slice(0, 2));

    // ---- Computer: join a phone's copy and return the result ----
    function receive({ deviceId, uid, state, baseId }) {
        if (uid !== account()) return { error: 'account' };
        const bases = basesFor(uid, deviceId), known = bases.find(b => b.id === baseId);
        const joined = window.AuthSync.mergeCopyFromDevice(state, known ? known.fields : null);
        if (!joined) return { error: 'busy' };
        const base = { id: newId(), fields: window.AuthSync.fingerprintsOf(joined) };
        saveBases(uid, deviceId, known ? [base, known] : [base]);
        return { state: joined, baseId: base.id };
    }

    // ---- Phone: network and encryption ----
    function ask(host, line) {
        return new Promise((done, fail) => {
            const id = newId();
            waiting[id] = () => { delete waiting[id]; clearTimeout(timer); const answer = bridge().wifiTake(id); answer ? done(answer) : fail(new Error('unreachable')); };
            const timer = setTimeout(() => { delete waiting[id]; fail(new Error('unreachable')); }, 60000);
            bridge().wifiAsk(id, host, line);
        });
    }
    function nativeDone(id) { if (waiting[id]) waiting[id](); }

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

    const search = async () => { lastSearchAt = Date.now(); return JSON.parse(await ask('', '')); };

    const cleanCode = typed => String(typed || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    async function pair(typed) {
        const code = cleanCode(typed);
        if (code.length !== CODE_LENGTH) throw new Error('code');
        const open = (await search()).filter(c => c.hello.pairing);
        if (!open.length) throw new Error('unreachable');
        const name = (navigator.userAgent.match(/Android [^;]*; ([^;)]+?)(?: Build|;|\))/) || [])[1] || 'Android';
        let problem = new Error('code');
        for (const { host, hello } of open) {
            try {
                const answer = await exchange(host, hello, await keyFromCode(code, hello.id), 'pair', { uid: account(), name });
                write(PAIR_KEY, { pcId: hello.id, deviceId: answer.deviceId, key: answer.key, host, uid: account(), lastAt: 0 });
                return;
            } catch (e) { problem = e; }
        }
        throw problem;
    }

    // The computer's address can change, so when it doesn't answer there the whole Wi-Fi is searched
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

    async function syncOnce(quiet) {
        const link = read(PAIR_KEY); if (!link) return;
        if (link.uid !== account()) throw new Error('account');
        const { host, hello } = await greet(link, quiet);
        const { uid, state } = window.AuthSync.getSavedCopy(); if (!state) throw new Error('busy');
        const sent = window.AuthSync.fingerprintsOf(state), base = basesFor(uid, link.pcId)[0];
        const answer = await exchange(host, hello, await importKey(fromBase64(link.key)), link.deviceId, { uid, state, baseId: base ? base.id : '' });
        if (uid !== account()) throw new Error('account'); // signed out or switched while waiting
        // Something may have changed here in the meantime: only what is still as it was sent takes the answer
        if (!window.AuthSync.mergeCopyFromDevice(answer.state, sent)) throw new Error('busy');
        saveBases(uid, link.pcId, [{ id: answer.baseId, fields: window.AuthSync.fingerprintsOf(answer.state) }]);
        const now = read(PAIR_KEY); if (now && now.deviceId === link.deviceId) write(PAIR_KEY, Object.assign(now, { host, lastAt: Date.now() }));
    }

    const PROBLEMS = {
        unreachable: 'המחשב לא נמצא. ודא ש-Semestero פתוח במחשב, ושהטלפון והמחשב מחוברים לאותו Wi-Fi. אם Windows שואל, אשר ל-Semestero גישה לרשת פרטית.',
        code: 'הקוד לא נכון. בדוק אותו מול המסך של המחשב.', closed: 'הקוד כבר לא בתוקף. צור קוד חדש במחשב.', expired: 'החיבור נקטע. נסה שוב.',
        account: 'הטלפון והמחשב מחוברים לחשבונות שונים. התחבר לאותו חשבון בשניהם.', unknown: 'המחשב כבר לא מכיר את הטלפון הזה. נתק כאן, וחבר מחדש עם קוד.'
    };
    const explain = e => PROBLEMS[e.message] || 'הסנכרון לא הצליח. נסה שוב.';

    // One sync at a time. Quiet: started by the app itself, so a computer that is off is not reported.
    function sync(quiet) {
        if (running) return running;
        running = syncOnce(quiet).then(() => { note = ''; }, e => { if (!quiet) note = explain(e); }).finally(() => { running = null; render(); });
        if (!quiet) { note = ''; render(); }
        return running;
    }

    // ---- The card in Settings ----
    const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
    const hint = value => el('p', { className: 'setting-hint', textContent: value, style: 'margin: 0 0 10px; display: block; line-height: 1.6;' });
    const button = (label, action, main) => el('button', { type: 'button', className: 'btn btn-sm ' + (main ? 'btn-primary' : 'btn-outline'), textContent: label, onclick: action, style: 'margin-inline-end: 8px;' });
    const when = at => at ? 'סנכרון אחרון: ' + new Date(at).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'עוד לא סונכרן';

    async function render() {
        const card = document.getElementById('settings-card-wifi'), box = document.getElementById('wifi-sync-content');
        if (!card || !box) return;
        card.hidden = !computer && !bridge();
        const named = document.getElementById('settings-group-wifi-hint'); if (named) named.hidden = card.hidden; // the closed group mentions Wi-Fi only where it works
        if (card.hidden) return;
        clearTimeout(clock);
        if (computer) return renderComputer(box, await computer.wifiStatus());
        renderPhone(box);
    }

    function renderComputer(box, s) {
        const parts = [];
        if (s.problem) parts.push(hint('אי אפשר לקבל חיבורים כרגע (' + s.problem + '). סגור את Semestero ופתח אותו מחדש.'));
        if (s.code) {
            const left = Math.max(1, Math.ceil((s.until - Date.now()) / 60000));
            parts.push(hint('בטלפון, פתח הגדרות, לחץ על ״סנכרון וחיבורים״ והקלד שם את הקוד הזה:'),
                el('div', { id: 'wifi-code', dir: 'ltr', textContent: s.code.slice(0, 5) + ' ' + s.code.slice(5), style: 'font: 700 1.9rem monospace; letter-spacing: 4px; text-align: center; margin: 6px 0 10px;' }),
                hint('הקוד בתוקף לעוד ' + (left === 1 ? 'דקה' : left + ' דקות') + '. אם Windows שואל, אשר גישה לרשת פרטית.'), button('ביטול', () => computer.wifiPairStop().then(render)));
            clock = setTimeout(render, 30000);
        } else {
            parts.push(hint(s.devices.length ? 'הטלפון מסתנכרן כשהאפליקציה פתוחה בשני המכשירים ושניהם באותו Wi-Fi.' : 'חבר את הטלפון פעם אחת עם קוד, והנתונים יעברו ביניהם ישירות ב-Wi-Fi של הבית, מוצפנים ובלי ענן.'));
            s.devices.forEach(d => parts.push(el('div', { style: 'display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px;' },
                el('span', {}, el('bdi', { textContent: d.name }), ' · ' + when(d.lastAt)), button('נתק', () => computer.wifiForget(d.id).then(render)))));
            parts.push(button(s.devices.length ? 'חבר טלפון נוסף' : 'חבר טלפון', () => computer.wifiPair().then(render), !s.devices.length));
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

    function renderPhone(box) {
        if (!phoneReady()) { box.replaceChildren(hint('כדי לסנכרן עם המחשב ב-Wi-Fi, צריך להתקין את הגרסה החדשה של האפליקציה.')); return; }
        const link = read(PAIR_KEY), parts = [];
        if (link) {
            parts.push(hint(running ? 'מסנכרן עם המחשב…' : when(link.lastAt)));
            const now = button(running ? 'מסנכרן…' : 'סנכרן עכשיו', () => sync(false), true); now.disabled = Boolean(running);
            parts.push(now, button('נתק', () => { localStorage.removeItem(PAIR_KEY); note = ''; render(); }));
        } else {
            const old = document.getElementById('wifi-code-input'); // keep what was typed when the card is drawn again
            const { field, input } = codeField(old ? old.value : '', () => go.click());
            const go = button('חבר', async () => {
                go.disabled = true; go.textContent = 'מחפש את המחשב…'; note = '';
                try { await pair(input.value); render(); await sync(false); } catch (e) { note = explain(e); render(); }
            }, true);
            parts.push(hint('ב-Semestero במחשב, פתח הגדרות, לחץ על ״סנכרון וחיבורים״ ואז על ״חבר טלפון״, והקלד כאן את הקוד. שני המכשירים צריכים להיות באותו Wi-Fi.'), field, go);
        }
        if (note) parts.push(el('p', { role: 'status', textContent: note, style: 'margin: 10px 0 0; color: #f59e0b; line-height: 1.6;' }));
        box.replaceChildren(...parts);
    }

    window.WifiSync = { account, receive, nativeDone, sync, render };

    function start() {
        render();
        if (computer || !phoneReady()) return;
        const auto = () => { if (!document.hidden && read(PAIR_KEY)) sync(true); };
        setTimeout(auto, 4000); setInterval(auto, AUTO_MS);
        document.addEventListener('visibilitychange', auto);
    }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();

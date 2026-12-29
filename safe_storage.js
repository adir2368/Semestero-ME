// Keeps the last changes when the app is swiped away.
// The browser writes localStorage to disk late, sometimes after a minute, and an app that is stopped before that loses the changes.
// So every change also goes to IndexedDB, which can write to disk at once. Each change has a number, and the last number is kept
// in localStorage too: the number found there at the next start tells which changes were lost. They are put back in their order,
// and the page starts over once, because the rest of the app has already begun with the old data.
// This must be the first script of the page. The copy stays on the device, like localStorage itself.
(function () {
    let store; try { store = window.localStorage; } catch (e) { return; }
    if (!store || !window.indexedDB) return;
    const LAST = 'semestero_last_change', RESTARTS = 'semestero_storage_restarts', EVERYTHING = '\u0000everything';
    const own = Storage.prototype, { getItem, setItem, removeItem, clear } = own;
    const read = key => getItem.call(store, key), lastSaved = () => Number(read(LAST)) || 0;
    const atStart = lastSaved(), waiting = new Map(), before = new Map();
    let last = atStart, db = null, checked = false, writing = false, planned = false, off = false, restoring = false;

    // ---- Every change ----
    function changed(key, old, value) {
        if (off) return;
        if (!checked && !before.has(key)) before.set(key, old);
        last = Math.max(Date.now(), last + 1, lastSaved() + 1);
        waiting.delete(key); waiting.set(key, { key, value, number: last });
        try { setItem.call(store, LAST, String(last)); } catch (e) {} // full: the next start compares the values themselves
        if (!planned) { planned = true; queueMicrotask(() => { planned = false; write(); }); }
    }
    own.setItem = function (key, value) {
        if (this !== store) return setItem.call(this, key, value);
        if (restoring) return;
        key = String(key); value = String(value); const old = read(key);
        setItem.call(store, key, value); if (old !== value) changed(key, old, value);
    };
    own.removeItem = function (key) {
        if (this !== store) return removeItem.call(this, key);
        if (restoring) return;
        key = String(key); const old = read(key);
        removeItem.call(store, key); if (old !== null) changed(key, old, null);
    };
    own.clear = function () {
        if (this !== store) return clear.call(this);
        if (restoring) return;
        if (!checked) for (const [key, value] of everything()) if (!before.has(key)) before.set(key, value);
        clear.call(store); waiting.clear(); changed(EVERYTHING, null, null);
    };
    function everything() {
        const all = new Map();
        for (let i = 0; i < store.length; i++) { const key = store.key(i); if (key !== LAST) all.set(key, read(key)); }
        return all;
    }

    function write() {
        if (!db || !checked || writing || off || !waiting.size) return;
        const batch = [...waiting.values()]; waiting.clear(); writing = true;
        const failed = e => {
            writing = false; console.warn('[Storage] The second copy was not written:', e && e.name);
            batch.forEach(change => { if (!waiting.has(change.key) && !waiting.has(EVERYTHING)) waiting.set(change.key, change); }); // goes with the next change
        };
        try {
            const tx = db.transaction('changes', 'readwrite', { durability: 'strict' }), changes = tx.objectStore('changes');
            batch.sort((a, b) => a.number - b.number).forEach(change => { if (change.key === EVERYTHING) changes.clear(); changes.put(change); });
            tx.oncomplete = () => { writing = false; write(); }; tx.onabort = () => failed(tx.error);
            if (tx.commit) tx.commit();
        } catch (e) { failed(e); }
    }

    // ---- The start: what was lost since the last time ----
    function putBack(lost) {
        const now = everything(), right = new Map(now);
        before.forEach((value, key) => { if (key === EVERYTHING) return; if (value === null) right.delete(key); else right.set(key, value); }); // without what this start already wrote
        const found = new Map(right);
        lost.forEach(({ key, value }) => { if (key === EVERYTHING) right.clear(); else if (value === null) right.delete(key); else right.set(key, value); });
        if (right.size === found.size && [...right].every(([key, value]) => found.get(key) === value)) return false;
        let restarts = 0; try { restarts = Number(sessionStorage.getItem(RESTARTS)) || 0; } catch (e) {}
        if (restarts >= 2) return false;
        restoring = true; waiting.clear();
        now.forEach((value, key) => { if (!right.has(key)) removeItem.call(store, key); });
        right.forEach((value, key) => { if (now.get(key) !== value) setItem.call(store, key, value); });
        setItem.call(store, LAST, String(lost[lost.length - 1].number));
        try { setItem.call(sessionStorage, RESTARTS, String(restarts + 1)); } catch (e) {}
        location.reload(); return true;
    }
    // A page that starts over in the middle of a write takes the changes that were still waiting with it, for example that everything was
    // erased. The old data would then come back after the next swipe, so the second copy is made again from what is on the device now.
    function copyAgain() {
        const now = everything(); waiting.clear(); changed(EVERYTHING, null, null);
        now.forEach((value, key) => changed(key, null, value));
    }
    const giveUp = e => { off = true; waiting.clear(); before.clear(); console.warn('[Storage] No second copy on this device:', e && e.name); };
    try {
        const open = indexedDB.open('semestero_storage', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('changes', { keyPath: 'key' }).createIndex('number', 'number');
        open.onerror = () => giveUp(open.error);
        open.onsuccess = () => {
            db = open.result; db.onversionchange = () => db.close();
            const numbers = db.transaction('changes').objectStore('changes').index('number'); let newest = 0;
            numbers.openKeyCursor(null, 'prev').onsuccess = e => { if (e.target.result) newest = e.target.result.key; };
            const newer = numbers.getAll(IDBKeyRange.lowerBound(atStart, true));
            newer.onerror = () => giveUp(newer.error);
            newer.onsuccess = () => {
                try { if (newer.result.length && putBack(newer.result)) return; } catch (e) { restoring = false; console.warn('[Storage] Lost changes were not put back:', e && e.name); }
                checked = true; before.clear(); try { sessionStorage.removeItem(RESTARTS); } catch (e) {}
                if (newest < atStart) copyAgain();
                write();
            };
        };
    } catch (e) { giveUp(e); }
})();

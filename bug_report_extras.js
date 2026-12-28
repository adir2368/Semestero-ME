// Semestero ME - Pictures and the exact place, for the report window (bug_report.js).
// Pictures are made small on the device, which also removes hidden data such as where a photo was taken.
// Until a report is sent, its pictures wait in IndexedDB, because localStorage is too small and holds the student's own record.

(function (window) {
    'use strict';

    const MAX_PICTURES = 3;
    const MAX_SIDE = 1600;
    const MAX_CHARS = 500000; // of one picture as text; the database refuses more
    const DB_NAME = 'semestero_report_pictures';
    const STORE = 'pictures';

    // ---------- pictures ----------
    async function shrink(file) {
        const bitmap = await createImageBitmap(file);
        try {
            const canvas = document.createElement('canvas');
            for (let side = MAX_SIDE; side >= 400; side = Math.round(side * 0.75)) {
                const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#fff'; // behind a transparent picture
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                const data = canvas.toDataURL('image/jpeg', 0.8);
                if (data.length <= MAX_CHARS) return data;
            }
            throw new Error('too large');
        } finally {
            bitmap.close();
        }
    }

    function withStore(mode, run) {
        return new Promise((resolve, reject) => {
            const opening = window.indexedDB.open(DB_NAME, 1);
            opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
            opening.onerror = () => reject(opening.error);
            opening.onsuccess = () => {
                const db = opening.result;
                const tx = db.transaction(STORE, mode);
                const request = run(tx.objectStore(STORE));
                tx.oncomplete = () => { db.close(); resolve(request.result); };
                tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
            };
        });
    }

    const keep = (id, pictures) => withStore('readwrite', store => store.put(pictures, id)).then(() => true, () => false);
    const read = (id) => withStore('readonly', store => store.get(id)).then(found => found || [], () => []);
    const forget = (id) => withStore('readwrite', store => store.delete(id)).catch(() => {});

    // ---------- the exact place ----------
    const words = (node, max) => {
        const text = ((node && (node.getAttribute('aria-label') || node.innerText || node.getAttribute('title'))) || '').replace(/\s+/g, ' ').trim();
        return text.length > max ? `${text.slice(0, max)}…` : text;
    };

    function headingAbove(el) {
        for (let box = el; box && !box.matches('body, main, header, nav'); box = box.parentElement) {
            const heading = box.querySelector('h2, h3, h4');
            if (heading) return heading;
        }
        return null;
    }

    // For example: "משימות › הוספת משימה › «שמור» (button#btn-save-task)"
    function describe(el) {
        const target = el.closest('button, a, input, select, textarea, label, [role="button"], summary') || el;
        const tab = document.getElementById(`tab-${document.body.getAttribute('data-active-tab')}`);
        const box = target.closest('.modal-overlay');
        const parts = [words(tab, 30), box ? words(box.querySelector('h2, h3'), 40) : '', words(headingAbove(target), 40)];
        const own = words(target, 50);
        const named = target.id ? target : target.closest('[id]');
        const code = target.tagName.toLowerCase() + (named ? `${named === target ? '' : ' in '}#${named.id}` : '');
        const path = parts.filter((part, i) => part && parts.indexOf(part) === i);
        if (own && !path.includes(own)) path.push(`«${own}»`);
        return `${path.join(' › ')} (${code.slice(0, 80)})`;
    }

    function make(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) node.textContent = text;
        if (tag === 'button') node.type = 'button';
        return node;
    }

    // First the student goes to the right screen, then taps the place. Resolves to its description, or to null when cancelled.
    function pickPlace() {
        return new Promise(resolve => {
            const bar = make('div', 'report-place-bar');
            const hint = make('span', '', 'עבור למסך הנכון, ואז לחץ על "סמן".');
            hint.setAttribute('role', 'status');
            const start = make('button', 'btn btn-sm btn-primary', '🎯 סמן');
            const cancel = make('button', 'btn btn-sm btn-ghost', 'ביטול');
            const cover = make('div', 'report-place-cover'); // takes the tap, so that nothing in the app is pressed
            const finish = (place) => {
                document.removeEventListener('keydown', onKey, true);
                bar.remove();
                cover.remove();
                resolve(place);
            };
            const onKey = (e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopImmediatePropagation();
                finish(null);
            };
            start.onclick = () => {
                hint.textContent = 'עכשיו הקש על המקום המדויק.';
                start.remove();
                document.body.append(cover);
            };
            cancel.onclick = () => finish(null);
            cover.onclick = (e) => {
                const el = document.elementsFromPoint(e.clientX, e.clientY).find(found => found !== cover && !bar.contains(found));
                finish(el ? describe(el) : null);
            };
            document.addEventListener('keydown', onKey, true);
            bar.append(hint, start, cancel);
            document.body.append(bar);
        });
    }

    window.ReportExtras = { MAX_PICTURES, shrink, keep, read, forget, pickPlace };
})(window);

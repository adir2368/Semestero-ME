/**
 * Semestero ME - handwritten notes on a Pangea page.
 * The pen writes on the page. The notes are kept on this device, each one next to the word or picture where it was written.
 * Erasing: the eraser button, scribbling over the writing, or holding the pen's button. A press of the pen's button in the air
 * and the other movements come from the Android app (PenButton.java).
 */
(function (global) {
    'use strict';

    const DB = 'semestero_pen_notes';
    const HINT_KEY = 'semestero_pen_hint_seen';
    const PREFS_KEY = 'semestero_pen_prefs';
    const RUBBER = 11; // how close the eraser must come to a line; the eraser ring uses RUBBER * 2
    const TAP = 4; // a pen that moved less than this only tapped
    const LONG_PRESS = 400; // ms, a pen that rests this long is selecting text
    const SAME_NOTE = 8000; // ms, lines written close together in time and place move together
    const BAR_SECONDS = 25; // the buttons leave after this long without the pen
    const PEN_WIDTH = 2.4;
    const PEN_DOT_WIDTH = 3.8;
    const HL_WIDTH = 18;
    const HL_DOT_WIDTH = 22;
    const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,figcaption,summary,pre,img,mjx-container[display="true"]';
    const PRESSABLE = 'a[href],button,input,textarea,select,label,summary,[role="button"],[role="link"],[aria-expanded],[contenteditable=""],[contenteditable="true"],.callout-title,.sm-wide-bar';
    const NS = 'http://www.w3.org/2000/svg';

    const COLORS = ['white', 'yellow', 'red', 'green', 'blue'];
    const COLOR_NAMES = { white: 'לבן', yellow: 'צהוב', red: 'אדום', green: 'ירוק', blue: 'כחול' };
    const TOOL_NAMES = { pen: 'עט', highlighter: 'מדגיש' };
    const TOOL_ICONS = {
        pen: () => global.uiIcon('pen-write'),
        highlighter: () => global.uiIcon('pen-highlight')
    };
    const PALETTE = {
        pen: {
            dark: { white: '#fff', yellow: '#facc15', red: '#f87171', green: '#4ade80', blue: '#60a5fa' },
            light: { white: '#181a26', yellow: '#a16207', red: '#dc2626', green: '#15803d', blue: '#2563eb' }
        },
        highlighter: {
            dark: { white: '#b8c4d4', yellow: '#facc15', red: '#f87171', green: '#4ade80', blue: '#60a5fa' },
            light: { white: '#94a3b8', yellow: '#fde047', red: '#f87171', green: '#4ade80', blue: '#60a5fa' }
        }
    };

    const loadPrefs = () => {
        const def = { tool: 'pen', colors: { pen: 'white', highlighter: 'yellow' } };
        try {
            const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
            if (!raw || typeof raw !== 'object') return def;
            const tool = raw.tool === 'highlighter' ? 'highlighter' : 'pen';
            const pen = raw.colors && COLORS.includes(raw.colors.pen) ? raw.colors.pen : def.colors.pen;
            const highlighter = raw.colors && COLORS.includes(raw.colors.highlighter) ? raw.colors.highlighter : def.colors.highlighter;
            return { tool, colors: { pen, highlighter } };
        } catch (_) {
            return def;
        }
    };
    const savePrefs = () => {
        try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
    };

    let prefs = loadPrefs();
    let mode = 'write'; // write, ask or erase; stays when another page opens
    let paletteOpen = false;
    let penSeen = false;
    const activeColor = () => prefs.colors[prefs.tool];
    const isDarkTheme = (v) => (v && typeof v.dark === 'boolean' ? v.dark : (global.document.documentElement.dataset.theme !== 'light' && !(global.document.body && global.document.body.classList.contains('a11y-light-mode'))));
    const shadeOf = (tool, color, dark) => PALETTE[tool][dark ? 'dark' : 'light'][color];

    /** Whether to tell about the pen: on a tablet, or once a pen touched the page. A phone and a computer have none. */
    const hasPen = () => penSeen || (navigator.maxTouchPoints > 0 && !/Windows/.test(navigator.userAgent) && Math.min(screen.width, screen.height) >= 600);
    let view = null; // the open page: { doc, svg, hlSvg, hlGroups, page, bar, line, eraser, ... }
    let options = {};
    const pages = new Map(); // key -> { key, url, title, notes, undo }, so that undo survives drawing the reader again
    const toast = (text, type) => { if (typeof global.showToastNotification === 'function') global.showToastNotification(text, type || 'info'); };
    const native = () => global.SemesteroPenButton;
    const heldNow = (e) => Boolean(e.buttons & (2 | 32)) || e.button === 2 || e.button === 5; // the pen's button or its eraser
    /** Only for a pen on the page: the Android app answers for the last stroke, and keeps that answer until the next one starts. */
    const held = (e) => {
        if (heldNow(e)) return true;
        try { return Boolean(native() && native().held()); } catch (_) { return false; }
    };

    // Stroke format helpers: old notes store flat number arrays and behave as white pen strokes untouched
    const strokePts = (l) => (Array.isArray(l) ? l : l.pts);
    const strokeTool = (l) => (Array.isArray(l) || l.tool !== 'highlighter' ? 'pen' : 'highlighter');
    const strokeColor = (l) => (!Array.isArray(l) && COLORS.includes(l.color) ? l.color : 'white');

    // ---------------- Storage: IndexedDB, because handwriting would soon fill the space that the study data needs ----------------
    let opening = null;
    function database() {
        opening = opening || new Promise((resolve, reject) => {
            const r = global.indexedDB.open(DB, 1);
            r.onupgradeneeded = () => r.result.createObjectStore('pages', { keyPath: 'key' });
            r.onsuccess = () => { r.result.onclose = () => { opening = null; }; resolve(r.result); };
            r.onerror = () => reject(r.error);
        }).catch((e) => { opening = null; throw e; });
        return opening;
    }
    async function store(kind, work) {
        const db = await database();
        return new Promise((resolve, reject) => {
            const t = db.transaction('pages', kind);
            const r = work(t.objectStore('pages'));
            t.oncomplete = () => resolve(r.result);
            t.onerror = t.onabort = () => reject(t.error);
        });
    }
    const keyOf = (url) => `${typeof global.getSemesteroStudyStoreKey === 'function' ? global.getSemesteroStudyStoreKey() : ''}|${url}`;
    async function load(url, title) {
        const key = keyOf(url);
        if (pages.has(key)) return pages.get(key);
        const saved = await store('readonly', (s) => s.get(key));
        if (!pages.has(key)) pages.set(key, { key, url, title, notes: (saved && saved.notes) || [], undo: [] });
        return pages.get(key);
    }
    let warned = false;
    function save(page) {
        const { key, url, title, notes } = page;
        const kept = notes.filter((n) => n.lines.length).map((n) => ({ at: n.at, anchor: n.anchor, lines: n.lines }));
        page.saving = (page.saving || Promise.resolve()).then(() => store('readwrite', (s) => (kept.length ? s.put({ key, url, title, at: Date.now(), notes: kept }) : s.delete(key))))
            .then(() => { warned = false; }, () => {
                if (!warned) toast('ההערות בכתב יד לא נשמרו: אין מקום או גישה לאחסון במכשיר', 'error');
                warned = true;
            });
    }

    // ---------------- Where a note belongs ----------------
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const isPicture = (el) => el.localName === 'img';
    const isWhole = (el) => isPicture(el) || el.localName === 'mjx-container';
    const nameOf = (el) => (isPicture(el) ? el.getAttribute('src') || '' : clean(el.textContent)).slice(0, 80);
    const blocksOf = (doc) => Array.from(doc.querySelectorAll('article')).flatMap((a) => Array.from(a.querySelectorAll(BLOCKS)));
    const rectOf = (el) => ((el.localName === 'mjx-container' && el.querySelector('mjx-math, math')) || el).getBoundingClientRect();
    const distance = (r, x, y) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));

    const { isHidden } = global.SemesteroPen;

    function wordsOf(block) {
        const words = [];
        const walker = block.ownerDocument.createTreeWalker(block, 4);
        let at = 0;
        while (walker.nextNode()) {
            const n = walker.currentNode;
            for (const m of n.nodeValue.matchAll(/\S+/g)) words.push({ node: n, from: m.index, to: m.index + m[0].length, at: at + m.index });
            at += n.nodeValue.length;
        }
        return words;
    }
    function wordRect(w) {
        const r = w.node.ownerDocument.createRange();
        r.setStart(w.node, w.from);
        r.setEnd(w.node, w.to);
        return r.getClientRects()[0] || r.getBoundingClientRect();
    }
    /** The word, formula or picture closest to a point of the window. */
    function anchorAt(doc, x, y) {
        const all = blocksOf(doc);
        let best = null;
        all.forEach((el, i) => {
            const r = rectOf(el);
            if (!r.width || !r.height || isHidden(el)) return;
            const d = distance(r, x, y);
            const size = r.width * r.height;
            if (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && size < best.size)) best = { el, i, d, size };
        });
        if (!best) return null;
        const { el, i } = best;
        const anchor = { tag: el.localName, nth: i, name: nameOf(el) };
        if (isPicture(el)) anchor.width = rectOf(el).width;
        if (isWhole(el)) return anchor;
        let word = null;
        wordsOf(el).forEach((w, n) => {
            const r = wordRect(w);
            const d = r.width ? distance(r, x, y) : Infinity;
            if (!word || d < word.d) word = { n, d };
        });
        if (word) anchor.word = word.n;
        return anchor;
    }
    /** Where that place is now: { x, y, scale } in the window, or null while it is hidden. */
    function placeOf(all, anchor) {
        let el = all[anchor.nth];
        const same = (b) => b.localName === anchor.tag && nameOf(b) === anchor.name;
        // The page was changed since: look for the same paragraph, the closest one if there are several
        if (!el || !same(el)) {
            const found = all.map((b, i) => [b, Math.abs(i - anchor.nth)]).filter(([b]) => same(b)).sort((a, b) => a[1] - b[1])[0];
            el = found ? found[0] : all[Math.min(anchor.nth, all.length - 1)];
        }
        if (!el) return null;
        let r = rectOf(el);
        if ((!r.width && !r.height) || isHidden(el)) return null;
        if (isPicture(el) && anchor.width) return { x: r.left, y: r.top, scale: r.width / anchor.width };
        if (anchor.word !== undefined && !isWhole(el)) {
            const words = wordsOf(el);
            const w = words[Math.min(anchor.word, words.length - 1)];
            if (w) r = wordRect(w);
        }
        return { x: (r.left + r.right) / 2, y: r.top, scale: 1 };
    }

    // ---------------- Drawing ----------------
    const toPath = (l) => {
        if (l.length < 4) return `M${l[0]} ${l[1]}h.01`;
        let d = `M${l[0]} ${l[1]}`;
        for (let i = 2; i < l.length - 2; i += 2) d += `Q${l[i]} ${l[i + 1]} ${((l[i] + l[i + 2]) / 2).toFixed(1)} ${((l[i + 1] + l[i + 3]) / 2).toFixed(1)}`;
        return `${d}L${l[l.length - 2]} ${l[l.length - 1]}`;
    };
    function createPath(v, pts, tool, color, into) {
        const p = v.doc.createElementNS(NS, 'path');
        p.setAttribute('data-tool', tool);
        p.setAttribute('data-color', color);
        const updateDot = (arr) => {
            if (arr.length <= 2) p.setAttribute('data-dot', '1');
            else p.removeAttribute('data-dot');
        };
        updateDot(pts);
        p.setAttribute('d', toPath(pts));
        p.redraw = (nextPts) => {
            const arr = nextPts || strokePts(p.line);
            updateDot(arr);
            p.setAttribute('d', toPath(arr));
        };
        into.appendChild(p);
        return p;
    }
    function drawLine(v, line, into) {
        const p = createPath(v, strokePts(line), strokeTool(line), strokeColor(line), into);
        p.line = line;
        return p;
    }
    function drawLive(v, pts, tool, color, onPicture) {
        const flat = pts.flatMap(([x, y]) => [Number(x.toFixed(1)), Number(y.toFixed(1))]);
        const target = tool === 'highlighter' ? v.hlGroups[color] : v.svg;
        const p = createPath(v, flat, tool, color, target);
        if (onPicture) p.setAttribute('class', 'on-picture');
        return p;
    }
    function hlGroupOf(v, entry, color) {
        let hg = entry.hl.get(color);
        if (!hg) {
            hg = v.doc.createElementNS(NS, 'g');
            entry.hl.set(color, hg);
            v.hlGroups[color].appendChild(hg);
        }
        return hg;
    }
    function layerOf(v, note) {
        let entry = v.layers.get(note);
        if (!entry) {
            const pen = v.doc.createElementNS(NS, 'g');
            v.svg.appendChild(pen);
            entry = { pen, hl: new Map(), place: null };
            v.layers.set(note, entry);
            note.lines.forEach((l) => {
                const tool = strokeTool(l);
                const into = tool === 'highlighter' ? hlGroupOf(v, entry, strokeColor(l)) : entry.pen;
                drawLine(v, l, into);
            });
        }
        return entry;
    }
    // Dark ink on a light page, white on a dark one; exact shade for each color adapts to the page
    function pickInk(v) {
        const win = v.doc.defaultView;
        let dark = global.document.documentElement.dataset.theme !== 'light' && !(global.document.body && global.document.body.classList.contains('a11y-light-mode'));
        for (const el of [v.doc.querySelector('article'), v.doc.body, v.doc.documentElement]) {
            if (!el) continue;
            const c = (win.getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
            if (c.length < 3 || c[3] === 0) continue;
            dark = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 128;
            break;
        }
        v.dark = dark;
        const theme = dark ? 'dark' : 'light';
        v.svg.style.setProperty('--ink', PALETTE.pen[theme].white);
        v.svg.style.setProperty('--edge', dark ? '#161618' : '#fff');
        COLORS.forEach((c) => {
            v.svg.style.setProperty(`--ink-${c}`, PALETTE.pen[theme][c]);
            v.hlSvg.style.setProperty(`--hl-${c}`, PALETTE.highlighter[theme][c]);
        });
        v.hlSvg.setAttribute('data-theme', theme);
        v.hlSvg.style.setProperty('--hl-alpha', dark ? '0.34' : '0.42');
        v.hlSvg.style.setProperty('--hl-white-alpha', '0.34');
        if (view === v) {
            const tools = document.getElementById('sm-pen-tools');
            if (tools) syncToolbar(v, tools);
        }
    }
    /** Puts every note at its place. Runs again whenever the page changes its size. */
    function layout(v = view) {
        if (!v || !v.page) return;
        const zero = v.svg.getBoundingClientRect();
        const all = blocksOf(v.doc);
        const pictures = Array.from(v.doc.querySelectorAll('article img')).map((img) => img.getBoundingClientRect());
        v.page.notes.forEach((note) => {
            const entry = layerOf(v, note);
            const at = placeOf(all, note.anchor);
            const place = at && { x: at.x - zero.left, y: at.y - zero.top, scale: at.scale };
            entry.place = place;
            const tf = at ? `translate(${place.x.toFixed(1)} ${place.y.toFixed(1)}) scale(${at.scale.toFixed(4)})` : '';
            const groups = [entry.pen, ...entry.hl.values()];
            groups.forEach((g) => {
                g.style.display = at ? '' : 'none';
                if (at) g.setAttribute('transform', tf);
            });
            // Ink on a white picture needs an edge: one around the whole note group, so that crossing lines stay one shape
            const onPic = Boolean(at) && groups.some((g) => {
                if (!g.childNodes.length) return false;
                const r = g.getBoundingClientRect();
                return (r.width || r.height) && pictures.some((p) => meets(r, p));
            });
            groups.forEach((g) => g.setAttribute('class', onPic ? 'on-picture' : ''));
        });
    }
    const layoutSoon = (v) => { if (!v.soon) v.soon = v.doc.defaultView.requestAnimationFrame(() => { v.soon = 0; layout(v); }); };

    // ---------------- Eraser cursor ring ----------------
    const RING_REST = 600; // ms without a movement in the air: the pen is gone, and Android does not always say so
    function moveEraser(v, x, y) {
        if (!v || !v.eraser) return;
        const er = v.eraser;
        er.x = x;
        er.y = y;
        er.visible = true;
        const win = v.doc.defaultView;
        win.clearTimeout(er.rest);
        er.rest = win.setTimeout(() => { if (!v.line) hideEraser(v); }, RING_REST);
        if (er.raf) return;
        er.raf = win.requestAnimationFrame(() => {
            er.raf = 0;
            if (!er.visible) return;
            er.el.hidden = false;
            er.el.style.transform = `translate3d(${(er.x - RUBBER).toFixed(1)}px,${(er.y - RUBBER).toFixed(1)}px,0)`;
        });
    }
    function hideEraser(v) {
        if (!v || !v.eraser) return;
        const er = v.eraser;
        er.visible = false;
        if (er.raf) {
            try { v.doc.defaultView.cancelAnimationFrame(er.raf); } catch (_) {}
            er.raf = 0;
        }
        er.el.hidden = true;
    }

    // ---------------- Erasing ----------------
    const pointsOf = (l) => {
        const arr = strokePts(l);
        const out = [];
        for (let i = 0; i < arr.length; i += 2) out.push([arr[i], arr[i + 1]]);
        return out;
    };
    /** Every line that is on the page now: { note, line, el, pts, tool, color } with its points where they are seen. */
    function linesOnPage(v) {
        const out = [];
        v.page.notes.forEach((note) => {
            const entry = v.layers.get(note);
            if (!entry || !entry.place) return;
            const pushEl = (el) => out.push({
                note,
                line: el.line,
                el,
                tool: strokeTool(el.line),
                color: strokeColor(el.line),
                pts: pointsOf(el.line).map(([x, y]) => [entry.place.x + x * entry.place.scale, entry.place.y + y * entry.place.scale])
            });
            entry.pen.childNodes.forEach(pushEl);
            entry.hl.forEach((hg) => hg.childNodes.forEach(pushEl));
        });
        return out;
    }
    function remove(v, items) {
        items.forEach(({ note, line, el }) => {
            const i = note.lines.indexOf(line);
            if (i >= 0) note.lines.splice(i, 1);
            el.remove();
        });
    }
    function near(pts, a, b) {
        // The eraser moved from a to b: check a point at least every few pixels
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
        for (let s = 0; s <= steps; s++) {
            const [x, y] = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
            for (let i = 0; i < pts.length; i++) {
                const p = pts[Math.max(0, i - 1)], dx = pts[i][0] - p[0], dy = pts[i][1] - p[1], l = dx * dx + dy * dy;
                const t = l ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / l)) : 0;
                if (Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy) < RUBBER) return true;
            }
        }
        return false;
    }
    function rub(v, a, b) {
        const gone = v.line.targets.filter((t) => near(t.pts, a, b));
        if (!gone.length) return;
        v.line.targets = v.line.targets.filter((t) => !gone.includes(t));
        remove(v, gone);
        v.line.gone.push(...gone);
    }
    /**
     * What a scribble erases. It goes back and forth at least 5 times, in any direction and any size. It takes the lines that lie
     * mostly under it, and a long line that it crosses again and again. Shading inside a drawing or crossing a word out erases nothing.
     */
    function underScribble(pts, targets) {
        let best = { turns: 0 };
        for (let k = 0; k < 12; k++) {
            const c = Math.cos((k * Math.PI) / 12), d = Math.sin((k * Math.PI) / 12), u = pts.map((p) => p[0] * c + p[1] * d);
            const span = Math.max(...u) - Math.min(...u);
            let turns = 0, dir = 0, far = u[0];
            for (const x of u) {
                if (!dir) { if (Math.abs(x - u[0]) > span * 0.25) { dir = Math.sign(x - u[0]); far = x; } }
                else if ((x - far) * dir > 0) far = x;
                else if (Math.abs(x - far) > span * 0.25) { turns++; dir = -dir; far = x; }
            }
            if (span >= 18 && (turns > best.turns || (turns === best.turns && span > best.span))) best = { turns, span, c, d };
        }
        if (best.turns < 5) return [];
        // The scribbled area, turned to the direction of the scribble
        const turn = (p) => [p[0] * best.c + p[1] * best.d, p[1] * best.c - p[0] * best.d];
        const area = pts.map(turn);
        const low = [0, 1].map((a) => Math.min(...area.map((p) => p[a])) - 4), high = [0, 1].map((a) => Math.max(...area.map((p) => p[a])) + 4);
        const inside = (p) => { const q = turn(p); return q[0] >= low[0] && q[0] <= high[0] && q[1] >= low[1] && q[1] <= high[1]; };
        const side = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        const crossings = (l) => {
            let n = 0;
            for (let a = 1; a < l.length; a++) for (let b = 1; b < pts.length; b++) {
                if (side(l[a - 1], l[a], pts[b - 1]) * side(l[a - 1], l[a], pts[b]) < 0 && side(pts[b - 1], pts[b], l[a - 1]) * side(pts[b - 1], pts[b], l[a]) < 0) n++;
            }
            return n;
        };
        // Measured by length, because a slow pen leaves more points
        const share = (l) => {
            let all = 0, hit = 0;
            for (let a = 1; a < l.length; a++) {
                const n = Math.hypot(l[a][0] - l[a - 1][0], l[a][1] - l[a - 1][1]);
                all += n;
                if (inside([(l[a][0] + l[a - 1][0]) / 2, (l[a][1] + l[a - 1][1]) / 2])) hit += n;
            }
            return all ? hit / all : Number(inside(l[0]));
        };
        return targets.filter(({ pts: l }) => { const s = share(l); return s >= 0.6 || (s >= 0.25 && crossings(l) >= 5); });
    }
    function clearLayers(v) {
        v.layers.forEach((entry) => {
            entry.pen.remove();
            entry.hl.forEach((hg) => hg.remove());
        });
        v.layers.clear();
    }
    function undo() {
        const v = view;
        const last = v && v.page && v.page.undo.pop();
        if (!last) return;
        if (last.added) {
            const i = last.note.lines.indexOf(last.added);
            if (i >= 0) last.note.lines.splice(i, 1);
        } else {
            last.gone.forEach(({ note, line }) => { note.lines.push(line); if (!v.page.notes.includes(note)) v.page.notes.push(note); });
        }
        clearLayers(v);
        layout(v);
        save(v.page);
        showBar(v);
    }
    function did(v, step) {
        v.page.undo.push(step);
        if (v.page.undo.length > 100) v.page.undo.shift();
        save(v.page);
        showBar(v);
        layoutSoon(v);
    }

    // ---------------- The pen ----------------
    const frameAt = (v) => { const r = v.doc.defaultView.frameElement.getBoundingClientRect(); return [r.left, r.top]; };
    // Leaving a text box can move the page in the middle of a line. The line goes on from where it was, as the hand does.
    const pointOf = (v, e) => { const [l, t] = frameAt(v), f = v.line.frame, z = v.line.zero; return [e.clientX + l - f[0] - z[0], e.clientY + t - f[1] - z[1]]; };
    const isPressable = (el) => Boolean(el && el.closest && el.closest(PRESSABLE));
    const isRecent = (v, pt) => Boolean(v.last && Date.now() - v.last.at < 1500 && gap(v.last.box, pt) < 60);
    const clearHold = (line) => {
        if (line && line.holdTimer) {
            clearTimeout(line.holdTimer);
            line.holdTimer = 0;
        }
    };

    function start(v, e, kind) {
        const z = v.svg.getBoundingClientRect();
        const tool = prefs.tool;
        const color = prefs.colors[tool];
        const line = {
            id: e.pointerId,
            kind,
            tool,
            color,
            at: Date.now(),
            frame: frameAt(v),
            zero: [z.left, z.top],
            pts: [],
            moved: false,
            longPress: false,
            pressable: false,
            holdTimer: 0,
            onPicture: Boolean(e.target.closest && e.target.closest('img'))
        };
        v.line = line;
        const p0 = pointOf(v, e);
        line.pts.push(p0);
        if (kind === 'erase') {
            line.targets = linesOnPage(v);
            line.gone = [];
            moveEraser(v, e.clientX, e.clientY);
            return;
        }
        line.pressable = isPressable(e.target) && !isRecent(v, p0);
        if (line.pressable) {
            v.suppressClick = 0;
            v.doc.semesteroPenDrewAt = 0;
            return;
        }
        // Show the dot right away on touch, and remove it if the touch becomes a long press
        line.el = drawLive(v, [p0], tool, color, line.onPicture);
        line.holdTimer = v.doc.defaultView.setTimeout(() => {
            if (v.line === line && !line.moved) {
                line.longPress = true;
                if (line.el) { line.el.remove(); line.el = null; }
            }
        }, LONG_PRESS);
    }
    function follow(v, e) {
        const line = v.line;
        for (const c of (e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e])) {
            const p = pointOf(v, c), last = line.pts[line.pts.length - 1];
            if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.2) continue;
            line.pts.push(p);
            if (line.kind === 'erase') rub(v, last, p);
        }
        if (line.kind === 'erase') {
            moveEraser(v, e.clientX, e.clientY);
            if (!line.moved && Math.hypot(line.pts[line.pts.length - 1][0] - line.pts[0][0], line.pts[line.pts.length - 1][1] - line.pts[0][1]) >= TAP) {
                line.moved = true;
                v.doc.getSelection().removeAllRanges();
            }
            return;
        }
        if (!line.moved) {
            const p = line.pts[line.pts.length - 1];
            if (Math.hypot(p[0] - line.pts[0][0], p[1] - line.pts[0][1]) < TAP) return;
            line.moved = true;
            line.longPress = false;
            clearHold(line);
            v.doc.getSelection().removeAllRanges();
        }
        const flat = line.pts.flatMap(([x, y]) => [Number(x.toFixed(1)), Number(y.toFixed(1))]);
        if (!line.el) line.el = drawLive(v, line.pts, line.tool, line.color, line.onPicture);
        else line.el.redraw(flat);
    }
    function finish(v) {
        const line = v.line;
        v.line = null;
        if (!line) return;
        clearHold(line);
        if (line.kind === 'erase') {
            if (!line.moved) rubOnce(v, line);
            if (line.gone.length) did(v, { gone: line.gone });
            return;
        }
        if (line.el) line.el.remove();
        if (!line.moved) {
            if (line.pressable || line.longPress || Date.now() - line.at >= LONG_PRESS) return;
            v.doc.semesteroPenDrewAt = Date.now();
            v.suppressClick = Date.now();
            add(v, line.pts.slice(0, 1), line.tool, line.color);
            return;
        }
        v.doc.semesteroPenDrewAt = Date.now(); // the page's own script reads it: a line on a link does not open the link
        v.suppressClick = Date.now();
        // Only pen strokes may erase by scribbling; a highlighter stroke never counts as a scribble
        const gone = line.tool === 'pen' ? underScribble(line.pts, linesOnPage(v)) : [];
        if (gone.length) { remove(v, gone); did(v, { gone }); return; }
        add(v, line.pts, line.tool, line.color);
    }
    function rubOnce(v, line) {
        v.line = line;
        rub(v, line.pts[0], line.pts[0]);
        v.line = null;
    }
    const boxOf = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
    const gap = (b, p) => Math.hypot(Math.max(b[0] - p[0], 0, p[0] - b[2]), Math.max(b[1] - p[1], 0, p[1] - b[3]));
    function add(v, pts, tool, color) {
        const box = boxOf(pts);
        // A long level pen line marks the words above it, so it stays with them and not with the handwriting around it
        const underline = tool === 'pen' && box[2] - box[0] > 40 && global.SemesteroPen.shapeOf(pts).kind === 'under';
        let note = tool === 'pen' && !underline && v.last && v.last.note.lines.length && Date.now() - v.last.at < SAME_NOTE && Math.min(...pts.map((p) => gap(v.last.box, p))) < 80 ? v.last.note : null;
        if (!note) {
            const zero = v.svg.getBoundingClientRect();
            const anchor = anchorAt(v.doc, (box[0] + box[2]) / 2 + zero.left, (underline ? box[1] - 8 : (box[1] + box[3]) / 2) + zero.top);
            if (!anchor) return;
            note = { at: Date.now(), anchor, lines: [] };
            v.page.notes.push(note);
            layout(v);
        }
        const entry = layerOf(v, note);
        if (!entry.place) return;
        const rel = pts.flatMap(([x, y]) => [Number(((x - entry.place.x) / entry.place.scale).toFixed(1)), Number(((y - entry.place.y) / entry.place.scale).toFixed(1))]);
        const line = { pts: rel, tool, color };
        note.lines.push(line);
        const into = tool === 'highlighter' ? hlGroupOf(v, entry, color) : entry.pen;
        drawLine(v, line, into);
        if (tool === 'pen') {
            const old = v.last && v.last.note === note ? v.last.box : box;
            v.last = underline ? null : { note, at: Date.now(), box: [Math.min(old[0], box[0]), Math.min(old[1], box[1]), Math.max(old[2], box[2]), Math.max(old[3], box[3])] };
        }
        did(v, { note, added: line });
    }

    // ---------------- Handwriting for the AI ----------------
    const area = (r) => ({ left: r[0], top: r[1], right: r[2], bottom: r[3] });
    const meets = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    /**
     * The handwriting that a shape marks (see pen_circle.js), with what it was written over, as a small picture: dark blue ink and
     * black print on white. Highlighter strokes are ignored so they are never read as handwriting. Null when no pen writing is there.
     * Everything is measured before the first wait, because the page may move after it. loadPicture(img): the picture's data.
     */
    function picture(shape, loadPicture) {
        const v = view;
        if (!v || !v.page || !shape.kind) return null;
        const zero = v.svg.getBoundingClientRect();
        let around = shape.pts;
        if (shape.kind === 'under') { const b = boxOf(around); around = [[b[0], b[1] - 60], [b[2], b[1] - 60], [b[2], b[3] + 4], [b[0], b[3] + 4]]; }
        const ink = linesOnPage(v)
            .filter((l) => l.tool === 'pen')
            .map((l) => l.pts.map(([x, y]) => [x + zero.left, y + zero.top]))
            .filter((pts) => pts.filter((p) => global.SemesteroPen.isInside(p[0], p[1], around)).length >= pts.length / 2);
        if (!ink.length) return null;
        const box = boxOf(around.concat(...ink));
        const part = area([box[0] - 10, box[1] - 10, box[2] + 10, box[3] + 10]);
        const win = v.doc.defaultView;
        const jobs = []; // drawn in this order
        const print = (text, r, style, base) => jobs.push((c) => {
            c.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            c.fillText(text, r.left, base === undefined ? r.top + c.measureText(text).fontBoundingBoxAscent : base);
        });
        for (const img of v.doc.querySelectorAll('article img')) {
            const r = img.getBoundingClientRect();
            if (r.width && meets(r, part) && !isHidden(img)) { const data = loadPicture(img).catch(() => null); jobs.push(async (c) => { const pic = await toImage(await data); if (pic) c.drawImage(pic, r.left, r.top, r.width, r.height); }); }
        }
        const walker = v.doc.createTreeWalker(v.doc.querySelector('article'), 5, (n) => (n.nodeType === 1 && isHidden(n) ? 2 : 1));
        while (walker.nextNode()) {
            const n = walker.currentNode;
            if (n.nodeType === 1) {
                // MathJax writes every sign as the ::before of an element, and fraction lines as borders
                if (n.localName !== 'mjx-c' && n.localName !== 'mjx-line') continue;
                const r = n.getBoundingClientRect();
                if (!meets({ left: r.left, right: r.right + 1, top: r.top - 12, bottom: r.bottom + 12 }, part)) continue;
                if (n.localName === 'mjx-line') { jobs.push((c) => c.fillRect(r.left, r.top, r.width, 1.2)); continue; }
                const style = win.getComputedStyle(n, '::before');
                const sign = style.content.replace(/^"|"$/g, '');
                if (sign && sign !== 'none') print(sign, r, style, r.top + parseFloat(style.paddingTop || 0));
                continue;
            }
            if (!n.nodeValue.trim() || n.parentElement.closest('mjx-container,script,style')) continue;
            for (const m of n.nodeValue.matchAll(/\S+/g)) {
                const r = wordRect({ node: n, from: m.index, to: m.index + m[0].length });
                if (r.width && meets(r, part)) print(m[0], r, win.getComputedStyle(n.parentElement));
            }
        }
        return (async () => {
            const size = [part.right - part.left, part.bottom - part.top];
            const scale = Math.min(2, 1200 / Math.max(...size));
            const canvas = v.doc.createElement('canvas'); // in the page's document, which has its fonts
            canvas.width = Math.ceil(size[0] * scale);
            canvas.height = Math.ceil(size[1] * scale);
            const c = canvas.getContext('2d');
            c.fillStyle = '#fff';
            c.fillRect(0, 0, canvas.width, canvas.height);
            c.setTransform(scale, 0, 0, scale, -part.left * scale, -part.top * scale);
            c.fillStyle = '#222';
            for (const draw of jobs) await draw(c);
            Object.assign(c, { fillStyle: '#0a2a9c', strokeStyle: '#0a2a9c', lineWidth: 2.6, lineCap: 'round', lineJoin: 'round' });
            ink.forEach((pts) => {
                if (pts.length <= 1) {
                    c.beginPath();
                    c.arc(pts[0][0], pts[0][1], PEN_DOT_WIDTH / 2, 0, Math.PI * 2);
                    c.fill();
                } else {
                    c.stroke(new Path2D(toPath(pts.flat())));
                }
            });
            return canvas.toDataURL('image/png');
        })();
    }
    const toImage = (data) => new Promise((resolve) => {
        if (!data) { resolve(null); return; }
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = data;
    });

    // ---------------- The buttons and the hint ----------------
    const BUTTONS = [
        ['ask', 'סימון בעט לשאלת AI', () => global.uiIcon('pen-ask')],
        ['write', 'כתיבה', () => global.uiIcon('pen-write')],
        ['color', 'צבע וכלי כתיבה', () => global.uiIcon('pen-write')],
        ['erase', 'מחק', () => global.uiIcon('pen-erase')],
        ['undo', 'ביטול הפעולה האחרונה', () => global.uiIcon('pen-undo')]
    ]; // from the right
    const CSS = `
        [data-semestero-ui="ink-hl"],[data-semestero-ui="ink"]{position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none}
        [data-semestero-ui="ink-hl"]{z-index:899}
        [data-semestero-ui="ink-hl"][data-theme="light"]{mix-blend-mode:multiply}
        [data-semestero-ui="ink-hl"][data-theme="dark"]{mix-blend-mode:normal}
        [data-semestero-ui="ink-hl"] g[data-hl-color]{opacity:var(--hl-alpha,0.34)}
        [data-semestero-ui="ink-hl"] g[data-hl-color="white"]{opacity:var(--hl-white-alpha,0.34);stroke:var(--hl-white)}
        [data-semestero-ui="ink-hl"] g[data-hl-color="yellow"]{stroke:var(--hl-yellow)}
        [data-semestero-ui="ink-hl"] g[data-hl-color="red"]{stroke:var(--hl-red)}
        [data-semestero-ui="ink-hl"] g[data-hl-color="green"]{stroke:var(--hl-green)}
        [data-semestero-ui="ink-hl"] g[data-hl-color="blue"]{stroke:var(--hl-blue)}
        [data-semestero-ui="ink-hl"][data-theme="dark"] g[data-hl-color="white"] .on-picture{stroke:#94a3b8}
        [data-semestero-ui="ink-hl"] path{fill:none;stroke-width:${HL_WIDTH};stroke-opacity:1;opacity:1;stroke-linecap:round;stroke-linejoin:round}
        [data-semestero-ui="ink-hl"] path[data-dot="1"]{stroke-width:${HL_DOT_WIDTH}}
        [data-semestero-ui="ink"]{z-index:900}
        [data-semestero-ui="ink"] path{fill:none;stroke:var(--ink);stroke-width:${PEN_WIDTH};stroke-linecap:round;stroke-linejoin:round}
        [data-semestero-ui="ink"] path[data-color="white"]{stroke:var(--ink-white,var(--ink))}
        [data-semestero-ui="ink"] path[data-color="yellow"]{stroke:var(--ink-yellow,var(--ink))}
        [data-semestero-ui="ink"] path[data-color="red"]{stroke:var(--ink-red,var(--ink))}
        [data-semestero-ui="ink"] path[data-color="green"]{stroke:var(--ink-green,var(--ink))}
        [data-semestero-ui="ink"] path[data-color="blue"]{stroke:var(--ink-blue,var(--ink))}
        [data-semestero-ui="ink"] path[data-dot="1"]{stroke-width:${PEN_DOT_WIDTH}}
        [data-semestero-ui="ink"] .on-picture{filter:drop-shadow(0 0 1px var(--edge)) drop-shadow(0 0 1px var(--edge))}
        [data-semestero-ui="eraser-ring"]{position:fixed;left:0;top:0;width:${RUBBER * 2}px;height:${RUBBER * 2}px;box-sizing:border-box;border-radius:50%;background:transparent;border:1.5px solid rgba(255,255,255,.92);box-shadow:0 0 0 1px rgba(15,23,42,.72),inset 0 0 0 1px rgba(15,23,42,.55);pointer-events:none;user-select:none;z-index:901;will-change:transform}
        [data-semestero-ui="eraser-ring"][hidden]{display:none}
        [data-semestero-ui="pen-hint"]{position:fixed;z-index:2147482000;bottom:12px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:10px;max-width:calc(100% - 16px);direction:rtl;font:600 14px/1.45 system-ui,sans-serif;transition:opacity .2s}
        [data-semestero-ui="pen-hint"][hidden]{display:none}
        [data-semestero-ui="pen-hint"]>*{background:#141824;color:#eceef6;border:1px solid #3a4058;border-radius:14px;box-shadow:0 8px 26px rgba(0,0,0,.45)}
        [data-semestero-ui="pen-hint"] button{all:unset;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:6px;min-height:44px;padding:0 13px;border-radius:10px;cursor:pointer;white-space:nowrap;-webkit-tap-highlight-color:transparent}
        [data-semestero-ui="pen-hint"] button:focus-visible{outline:2px solid #c4b5fd}
        [data-semestero-ui="pen-hint"] button:active{transform:scale(.96)}
        [data-semestero-ui="pen-hint"] .hint{width:min(440px,100%);box-sizing:border-box;padding:14px 16px;font-weight:400}
        [data-semestero-ui="pen-hint"] .hint p{margin:0 0 8px}
        [data-semestero-ui="pen-hint"] .hint bdi{font-weight:600}
        [data-semestero-ui="pen-hint"] .hint button{background:#a78bfa;color:#12091f;font-weight:600}`;
    const HINT = `<p><strong>כפתור העט</strong></p>
        <p>החזק אותו ועבור על מה שכתבת, וזה יימחק.</p>
        <p>בעט עם Bluetooth, לחיצה באוויר תחליף בין כתיבה לשאלת AI. לחיצה כפולה תפתח את ה-AI. תנועה עם הכפתור לחוץ: שמאלה לפרק הבא, ימינה לקודם, למעלה לסימנייה, למטה לחזרה לרשימת הפרקים, עיגול עם כיוון השעון לסימון כהושלם, ונגד כיוון השעון לבחירה מהעמוד לשאלת AI.</p>
        <p>כדי שזה יעבוד, הפעל את Semestero ME בהגדרות המכשיר:<br><bdi dir="ltr">Advanced features › S Pen › Air actions</bdi></p>
        <button type="button" data-pen="hint">הבנתי</button>`;
    const hintSeen = () => { try { return Boolean(localStorage.getItem(HINT_KEY)); } catch (_) { return true; } };
    const airActions = () => { try { return Boolean(native() && native().airActions()); } catch (_) { return false; } };
    function endHint() {
        try { localStorage.setItem(HINT_KEY, '1'); } catch (_) {}
        const h = view && view.bar && view.bar.querySelector('.hint');
        if (h) h.remove();
    }
    let shownUntil = 0; // the buttons stay when the reader is drawn again
    let leaving = 0;
    let docBound = false;

    function setButtonLabel(btn, label) {
        btn.setAttribute('aria-label', label);
        if (btn.dataset && btn.dataset.v339SavedTitle !== undefined) btn.dataset.v339SavedTitle = label;
        if (btn.hasAttribute('title') || !btn.dataset || btn.dataset.v339SavedTitle === undefined) btn.setAttribute('title', label);
    }
    function paletteMarkup() {
        const toolBtns = ['pen', 'highlighter'].map((t) => `<button type="button" class="sm-pen-pal-btn sm-pen-tool-btn v339-icon-btn" data-pen-tool="${t}" aria-label="${TOOL_NAMES[t]}" title="${TOOL_NAMES[t]}" aria-pressed="false">${TOOL_ICONS[t]()}</button>`).join('');
        const colorBtns = COLORS.map((c) => `<button type="button" class="sm-pen-pal-btn sm-pen-swatch-btn v339-icon-btn" data-pen-color="${c}" aria-label="${COLOR_NAMES[c]}" title="${COLOR_NAMES[c]}" aria-pressed="false"><span class="sm-pen-dot" aria-hidden="true"></span></button>`).join('');
        return `<div id="sm-pen-palette" role="group" aria-label="כלי וצבע כתיבה" dir="rtl" hidden><div class="sm-pen-pal-group" role="group" aria-label="סוג כלי">${toolBtns}</div><span class="sm-pen-pal-sep" aria-hidden="true"></span><div class="sm-pen-pal-group" role="group" aria-label="צבע כתיבה">${colorBtns}</div></div>`;
    }
    function positionPalette(tools) {
        const pal = tools && tools.querySelector('#sm-pen-palette');
        if (!pal || pal.hidden) return;
        pal.style.setProperty('--pal-shift', '0px');
        const r = pal.getBoundingClientRect();
        const pad = 8;
        let shift = 0;
        if (r.left < pad) shift = pad - r.left;
        else if (r.right > global.innerWidth - pad) shift = (global.innerWidth - pad) - r.right;
        if (shift) pal.style.setProperty('--pal-shift', `${Math.round(shift)}px`);
    }
    function scheduleHide() {
        clearTimeout(leaving);
        if (paletteOpen) return;
        shownUntil = Date.now() + BAR_SECONDS * 1000;
        leaving = setTimeout(hideTools, BAR_SECONDS * 1000);
    }
    function closePalette() {
        if (!paletteOpen) return;
        paletteOpen = false;
        const tools = document.getElementById('sm-pen-tools');
        if (tools && view) syncToolbar(view, tools);
        scheduleHide();
    }
    function syncToolbar(v, tools) {
        const dark = isDarkTheme(v);
        const curColor = activeColor();
        const curTool = prefs.tool;
        tools.querySelectorAll(':scope > [data-pen]').forEach((b) => {
            const id = b.dataset.pen;
            if (id === 'undo') b.disabled = !(v && v.page && v.page.undo.length);
            else if (id === 'color') {
                const label = `צבע וכלי כתיבה: ${TOOL_NAMES[curTool]}, ${COLOR_NAMES[curColor]}`;
                if (b.dataset.penActiveTool !== curTool) {
                    b.innerHTML = `${TOOL_ICONS[curTool]()}<span class="sm-pen-swatch" aria-hidden="true"></span>`;
                    b.dataset.penActiveTool = curTool;
                }
                b.style.setProperty('--pen-swatch', shadeOf(curTool, curColor, dark));
                b.setAttribute('aria-expanded', String(paletteOpen));
                setButtonLabel(b, label);
            } else {
                b.setAttribute('aria-pressed', String(id === mode));
            }
        });
        const pal = tools.querySelector('#sm-pen-palette');
        if (!pal) return;
        pal.hidden = !paletteOpen;
        pal.querySelectorAll('[data-pen-tool]').forEach((b) => {
            b.setAttribute('aria-pressed', String(b.dataset.penTool === curTool));
        });
        pal.querySelectorAll('[data-pen-color]').forEach((b) => {
            const c = b.dataset.penColor;
            b.style.setProperty('--swatch', shadeOf(curTool, c, dark));
            b.setAttribute('aria-pressed', String(c === curColor));
        });
        if (paletteOpen) positionPalette(tools);
    }
    function bindGlobalPaletteEvents() {
        if (docBound) return;
        docBound = true;
        document.addEventListener('pointerdown', (e) => {
            if (!paletteOpen) return;
            const tools = document.getElementById('sm-pen-tools');
            if (tools && !tools.contains(e.target)) closePalette();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && paletteOpen) {
                e.stopPropagation();
                closePalette();
                const btn = document.querySelector('#sm-pen-tools [data-pen="color"]');
                if (btn) btn.focus();
            }
        });
    }
    /** The buttons, in the middle of the reader's bar. They hang below it when it has no room, so that the page does not move under the pen. */
    function placeTools(tools) {
        const [names, , actions] = tools.parentNode.children;
        const room = names.querySelectorAll('button').length * 38 + 48 + tools.offsetWidth + actions.scrollWidth + 24;
        tools.parentNode.classList.toggle('pen-tools-below', tools.parentNode.clientWidth < room);
        positionPalette(tools);
    }
    function showTools(v) {
        const bar = document.querySelector('.v331-study-reader-bar');
        if (!bar) return;
        bindGlobalPaletteEvents();
        let tools = document.getElementById('sm-pen-tools');
        if (!tools) {
            tools = document.createElement('div');
            tools.id = 'sm-pen-tools';
            tools.setAttribute('role', 'toolbar');
            tools.setAttribute('aria-label', 'כתיבה בעט');
            const btns = BUTTONS.map(([id, name, icon]) => {
                if (id === 'color') {
                    return `<button type="button" class="btn btn-sm btn-outline v339-icon-btn sm-pen-color-btn" data-pen="color" aria-haspopup="true" aria-expanded="false" aria-controls="sm-pen-palette" title="${name}" aria-label="${name}">${icon()}<span class="sm-pen-swatch" aria-hidden="true"></span></button>`;
                }
                return `<button type="button" class="btn btn-sm btn-outline v339-icon-btn" data-pen="${id}" title="${name}" aria-label="${name}">${icon()}</button>`;
            }).join('');
            tools.innerHTML = btns + paletteMarkup();
            tools.addEventListener('click', (e) => {
                const toolBtn = e.target.closest('[data-pen-tool]');
                if (toolBtn) {
                    const nextTool = toolBtn.dataset.penTool === 'highlighter' ? 'highlighter' : 'pen';
                    prefs.tool = nextTool;
                    savePrefs();
                    mode = 'write';
                    if (view) hideEraser(view);
                    syncToolbar(view, tools);
                    scheduleHide();
                    return;
                }
                const colorBtn = e.target.closest('[data-pen-color]');
                if (colorBtn) {
                    const nextColor = colorBtn.dataset.penColor;
                    if (COLORS.includes(nextColor)) {
                        prefs.colors[prefs.tool] = nextColor;
                        savePrefs();
                    }
                    mode = 'write';
                    paletteOpen = false;
                    if (view) hideEraser(view);
                    syncToolbar(view, tools);
                    scheduleHide();
                    return;
                }
                const b = e.target.closest('[data-pen]');
                if (!b) return;
                const action = b.dataset.pen;
                if (action === 'color') {
                    paletteOpen = !paletteOpen;
                    syncToolbar(view, tools);
                    scheduleHide();
                    return;
                }
                paletteOpen = false;
                if (action === 'undo') undo();
                else pick(action === 'erase' && mode === 'erase' ? 'write' : action);
            });
            bar.insertBefore(tools, bar.children[1]);
            bar.classList.add('has-pen-tools');
            placeTools(tools);
        }
        syncToolbar(v, tools);
    }
    function hideTools() {
        paletteOpen = false;
        const tools = document.getElementById('sm-pen-tools');
        if (!tools) return;
        tools.parentNode.classList.remove('has-pen-tools', 'pen-tools-below');
        tools.remove();
    }
    // Also when the reader comes back from behind another screen, because it has no size while it is hidden
    for (const type of ['resize', 'semestero-reader-rendered']) global.addEventListener(type, () => { const tools = document.getElementById('sm-pen-tools'); if (tools && tools.getClientRects().length) placeTools(tools); });
    function showHint(v) {
        if (v.bar || hintSeen() || !airActions()) return;
        v.bar = v.doc.createElement('div');
        v.bar.setAttribute('data-semestero-ui', 'pen-hint');
        v.bar.innerHTML = `<div class="hint">${HINT}</div>`;
        v.bar.addEventListener('click', (e) => { if (e.target.closest('[data-pen]')) endHint(); });
        v.doc.body.appendChild(v.bar);
    }
    function showBar(v) {
        showTools(v);
        showHint(v);
        scheduleHide();
    }
    function pick(next) {
        if (next === 'ask' && options.canAsk && !options.canAsk()) {
            toast('כדי לשאול על מה שמסמנים, חבר קודם AI', 'info');
            global.SemesteroStudyPanel.open();
            return;
        }
        mode = next;
        if (mode !== 'erase' && view) hideEraser(view);
        if (view) showBar(view);
    }

    // ---------------- Movements of the pen in the air, sent by the Android app ----------------
    function openChapter(step) {
        const rows = Array.from(document.querySelectorAll('#v340-reader-side-checklist .v331-lec-row'));
        const i = rows.findIndex((r) => r.classList.contains('is-active-reading'));
        const next = (i < 0 ? [] : step > 0 ? rows.slice(i + 1) : rows.slice(0, i).reverse()).map((r) => r.querySelector('[data-v331-open-url]')).find(Boolean);
        if (next) next.click();
        else toast(i < 0 ? 'העמוד הזה לא נמצא ברשימת הפרקים' : step > 0 ? 'זה הפרק האחרון' : 'זה הפרק הראשון', 'info');
    }
    /** From a page to the list of its course, and from there to the list of courses. */
    function goBack() {
        const button = ['v3310-fs-chapters', 'v333-study-back-to-courses'].map((id) => document.getElementById(id)).find((b) => b && b.getClientRects().length);
        if (button) button.click();
    }
    function movement(name) {
        closePalette();
        // The lists have no page to look at
        if (name === 'down' && !document.getElementById('v331-study-iframe')) { if (!document.querySelector('.modal.active, .modal-overlay.active')) goBack(); return; }
        const f = document.getElementById('v331-study-iframe');
        const r = f && f.getBoundingClientRect();
        if (!r || !r.width || (view && view.line)) return;
        // Nothing happens while a window covers the page
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!top || !top.closest('.v3313-reader-body')) return;
        endHint();
        // The same movement again takes it back, like a second tap on the button
        const press = (id, missing) => { const b = document.getElementById(id); if (b && b.style.display !== 'none') b.click(); else toast(missing, 'info'); };
        if (name === 'single') { pick(mode === 'ask' ? 'write' : 'ask'); if (view) toast(mode === 'ask' ? 'העט שואל את ה-AI' : 'העט כותב', 'info'); }
        else if (name === 'double') global.SemesteroStudyPanel.toggle();
        else if (name === 'left') openChapter(1);
        else if (name === 'right') openChapter(-1);
        else if (name === 'up') press('v335-study-bookmark-btn', 'אין כאן סימנייה');
        else if (name === 'down') goBack();
        else if (name === 'circle') press('v338-study-mark-done-btn', 'העמוד הזה לא ברשימת הפרקים');
        else if (name === 'pick') global.SemesteroStudyPanel.pick();
    }

    /** Lets the pen write on an open page. canAsk(): whether an AI is connected. busy(): whether the pen is needed for something else. */
    function attach(doc, { url, title, canAsk, busy }) {
        if (view) hideEraser(view);
        closePalette();
        options = { canAsk };
        const v = { doc, url, page: null, layers: new Map(), hlGroups: {}, line: null, last: null, bar: null, eraser: null, dark: true, suppressClick: 0 };
        view = v;
        const style = doc.createElement('style');
        style.textContent = CSS;
        doc.head.appendChild(style);
        v.hlSvg = doc.createElementNS(NS, 'svg');
        v.hlSvg.setAttribute('data-semestero-ui', 'ink-hl');
        v.hlSvg.setAttribute('aria-hidden', 'true');
        COLORS.forEach((c) => {
            const g = doc.createElementNS(NS, 'g');
            g.setAttribute('data-hl-color', c);
            v.hlSvg.appendChild(g);
            v.hlGroups[c] = g;
        });
        doc.body.appendChild(v.hlSvg);
        v.svg = doc.createElementNS(NS, 'svg');
        v.svg.setAttribute('data-semestero-ui', 'ink');
        v.svg.setAttribute('aria-hidden', 'true');
        doc.body.appendChild(v.svg);
        const ring = doc.createElement('div');
        ring.setAttribute('data-semestero-ui', 'eraser-ring');
        ring.setAttribute('aria-hidden', 'true');
        ring.hidden = true;
        doc.documentElement.appendChild(ring);
        v.eraser = { el: ring, raf: 0, rest: 0, visible: false, x: 0, y: 0 };
        pickInk(v);
        const win = doc.defaultView;
        if (win.MutationObserver) {
            const themeObs = new win.MutationObserver(() => pickInk(v));
            themeObs.observe(doc.documentElement, { attributes: true, attributeFilter: ['saved-theme', 'class', 'style'] });
            themeObs.observe(doc.body, { attributes: true, attributeFilter: ['class', 'style'] });
        }
        if (Date.now() < shownUntil) showTools(v);
        load(url, title).then((page) => {
            v.page = page;
            if (Date.now() < shownUntil) showTools(v);
            layout(v);
            new win.ResizeObserver(() => layoutSoon(v)).observe(doc.querySelector('article'));
            for (const type of ['load', 'toggle']) doc.addEventListener(type, () => layoutSoon(v), true); // a picture that loaded, a part that opened
            doc.addEventListener('scroll', (e) => { if (e.target !== doc) layoutSoon(v); }, true); // a wide formula that was moved sideways takes its notes along
            if (doc.fonts) doc.fonts.ready.then(() => layoutSoon(v));
        }).catch(() => { v.failed = true; });

        const isPen = (e) => e.pointerType === 'pen' && e.isPrimary && !(busy && busy());
        const writes = (e) => isPen(e) && Boolean(e.target.closest && e.target.closest('article'));
        doc.addEventListener('pointerdown', (e) => {
            closePalette();
            if (!writes(e)) {
                v.suppressClick = 0;
                return;
            }
            penSeen = true;
            finish(v);
            showBar(v);
            if (!v.page) { if (v.failed) toast('אי אפשר לכתוב כאן: אין גישה לאחסון במכשיר', 'error'); return; }
            const rubber = held(e) || mode === 'erase';
            if (rubber || mode === 'write') start(v, e, rubber ? 'erase' : 'write');
        });
        doc.addEventListener('pointerenter', (e) => {
            if (!isPen(e)) return;
            if (mode === 'erase' || heldNow(e)) moveEraser(v, e.clientX, e.clientY);
        });
        doc.addEventListener('pointermove', (e) => {
            if (v.line && e.pointerId === v.line.id) {
                if (v.line.kind === 'write' && held(e)) { finish(v); start(v, e, 'erase'); } // the button was pressed while writing
                if (v.line.kind === 'erase' || mode === 'erase' || held(e)) moveEraser(v, e.clientX, e.clientY);
                follow(v, e);
                return;
            }
            if (!isPen(e)) return;
            if (mode === 'erase' || heldNow(e)) moveEraser(v, e.clientX, e.clientY);
            else hideEraser(v);
        });
        doc.addEventListener('pointerup', (e) => {
            if (v.line && e.pointerId === v.line.id) finish(v);
            if (!v.line) hideEraser(v);
        });
        doc.addEventListener('pointercancel', (e) => {
            hideEraser(v);
            if (!v.line || e.pointerId !== v.line.id) return;
            const { kind, gone, el } = v.line;
            clearHold(v.line);
            v.line = null;
            if (el) el.remove();
            if (kind === 'erase' && gone.length) did(v, { gone });
        });
        doc.addEventListener('pointerleave', () => hideEraser(v));
        doc.documentElement.addEventListener('pointerleave', () => hideEraser(v));
        doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) hideEraser(v); });
        win.addEventListener('blur', () => hideEraser(v));
        win.addEventListener('pagehide', () => hideEraser(v));
        // A short pen touch that made a dot must not also activate links or controls underneath
        doc.addEventListener('click', (e) => {
            if (v.suppressClick && Date.now() - v.suppressClick < 400 && e.target && e.target.closest && e.target.closest('article')) {
                v.suppressClick = 0;
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);
        // The page must not scroll or select text under a moving pen. A long press still selects.
        doc.addEventListener('touchmove', (e) => { if (v.line && e.cancelable) e.preventDefault(); }, { passive: false });
        doc.addEventListener('selectstart', (e) => {
            if (!v.line) return;
            if (v.line.moved || Date.now() - v.line.at < LONG_PRESS) e.preventDefault();
            else {
                clearHold(v.line);
                if (v.line.el) v.line.el.remove();
                v.line = null;
            }
        });
        doc.addEventListener('dragstart', (e) => { if (v.line) e.preventDefault(); });
    }

    global.SemesteroPenNotes = {
        attach,
        hasPen,
        movement,
        pick,
        picture,
        mode: () => mode,
        tool: () => prefs.tool,
        color: () => prefs.colors[prefs.tool],
        rubber: RUBBER,
        held,
        saved: () => (view && view.page && view.page.saving) || Promise.resolve()
    };
})(window);

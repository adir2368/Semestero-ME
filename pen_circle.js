/**
 * Semestero ME - marking with a pen: around something, a diagonal that becomes a rectangle, or a line under words.
 * Draws the pen's line over a page and reports what is inside it.
 * Taps, long presses and the finger keep working as before.
 */
(function (global) {
    'use strict';

    const MIN_MOVE = 12; // below this it is a tap
    const MIN_SIZE = 18;
    const LONG_PRESS = 400; // ms, a pen that rests this long is selecting text
    const MAX_POINTS = 600;
    const FILL = 'rgba(167,139,250,.14)';

    const boundsOf = (pts) => {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
        return { left, right, top, bottom, width: right - left, height: bottom - top };
    };
    // A circle that was left open is closed with a straight line from its end to its start, the area shown while drawing
    function isClosed(pts) {
        const b = boundsOf(pts);
        if (b.width < MIN_SIZE || b.height < MIN_SIZE) return false;
        const size = Math.hypot(b.width, b.height);
        // A line, a tick or going back along the line is not a circle: it must go around something
        const area = Math.abs(pts.reduce((sum, p, i) => { const q = pts[(i + 1) % pts.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
        return lengthOf(pts) > size * 1.35 && area > b.width * b.height * 0.35;
    }
    const lengthOf = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
    // A hand-drawn straight line bends a little. The start of a circle bends more than this well before it goes around anything.
    function isStraight(pts) {
        const [x, y] = pts[0];
        const [dx, dy] = [pts[pts.length - 1][0] - x, pts[pts.length - 1][1] - y];
        const size = Math.hypot(dx, dy);
        return size > MIN_SIZE && lengthOf(pts) < size * 1.25 && pts.every((p) => Math.abs(dx * (p[1] - y) - dy * (p[0] - x)) / size < size * 0.16);
    }
    /** What a stroke marks: { kind: 'area' | 'box' | 'under' | '', pts }. A box has the stroke as its diagonal. */
    function shapeOf(pts) {
        if (isStraight(pts)) {
            const b = boundsOf(pts);
            // Nearly level is a line under words, or through them. Nearly upright marks nothing.
            if (b.height < Math.max(MIN_SIZE, b.width * 0.06)) return { kind: b.width < MIN_SIZE ? '' : 'under', pts };
            if (b.width < Math.max(MIN_SIZE, b.height * 0.06)) return { kind: '', pts };
            return { kind: 'box', pts: [[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]] };
        }
        return { kind: isClosed(pts) ? 'area' : '', pts };
    }
    function isInside(x, y, pts) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i];
            const [xj, yj] = pts[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    // Inside a closed part of the page. Browsers still report a size for it.
    const isHidden = (el) => {
        const closed = el.closest('details:not([open]), .callout.is-collapsed');
        return Boolean(closed) && el !== closed && !el.closest('summary, .callout-title');
    };

    /** The part of `root` that the shape marks as one Range, or null. Formulas and pictures are taken whole. */
    function rangeInside(root, { kind, pts }) {
        const doc = root.ownerDocument;
        const box = boundsOf(pts);
        const under = kind === 'under';
        if (under) box.top -= 20; // the words are above the line
        const midX = (box.left + box.right) / 2;
        const midY = (box.top + box.bottom) / 2;
        const touches = (r) => r.right >= box.left && r.left <= box.right && r.bottom >= box.top && r.top <= box.bottom;
        const [from, to] = [pts[0], pts[pts.length - 1]];
        const centered = (r) => {
            if (!(r.width > 0 && r.height > 0)) return false;
            const x = (r.left + r.right) / 2;
            if (!under) return isInside(x, (r.top + r.bottom) / 2, pts);
            const y = from[1] + ((to[1] - from[1]) * (x - from[0])) / (to[0] - from[0]);
            return x >= box.left && x <= box.right && y >= r.top && y <= r.bottom + Math.min(r.height, 40) * 0.35;
        };
        const around = (r) => !under && midX >= r.left && midX <= r.right && midY >= r.top && midY <= r.bottom;
        const hits = []; // [node, start, end], in page order; start is null for a whole element
        const walker = doc.createTreeWalker(root, 5 /* elements and text */, {
            acceptNode(n) {
                if (n.nodeType === 3) return n.nodeValue.trim() ? 1 : 3;
                if (/^(script|style|noscript|button|template)$/i.test(n.tagName) || n.hasAttribute('data-semestero-ui') || isHidden(n)) return 2;
                if (n.parentElement && n.parentElement.closest('mjx-container')) return 2;
                return 1;
            }
        });
        while (walker.nextNode()) {
            const n = walker.currentNode;
            if (n.nodeType === 1) {
                const formula = n.matches('mjx-container');
                if (!formula && !n.matches('img')) continue;
                // A formula on its own line is as wide as the page: measure the formula itself
                const r = ((formula && n.querySelector('mjx-math, math')) || n).getBoundingClientRect();
                // A circle inside a large formula or diagram means that formula or diagram
                if (touches(r) && (centered(r) || around(r))) hits.push([n, null]);
                continue;
            }
            if (n.parentElement.closest('mjx-container')) continue;
            const r = doc.createRange();
            r.selectNodeContents(n);
            if (!touches(r.getBoundingClientRect())) continue;
            const word = /\S+/g;
            let m;
            while ((m = word.exec(n.nodeValue))) {
                r.setStart(n, m.index);
                r.setEnd(n, m.index + m[0].length);
                if (centered(r.getBoundingClientRect())) hits.push([n, m.index, m.index + m[0].length]);
            }
        }
        if (!hits.length) return null;
        const range = doc.createRange();
        const first = hits[0];
        const last = hits[hits.length - 1];
        if (first[1] === null) range.setStartBefore(first[0]); else range.setStart(first[0], first[1]);
        if (last[1] === null) range.setEndAfter(last[0]); else range.setEnd(last[0], last[2]);
        return range;
    }

    /**
     * Follow the pen in a document.
     * enabled(event): whether the pen may draw now. onStroke(shape): the pen was lifted, see shapeOf. onLost(): the device took the pen away.
     */
    function watch(doc, { enabled = () => true, onStroke, onLost = () => {} }) {
        let line = null; // { id, pts, svg, path, at, frame }

        const drawn = (pts) => `M${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}`;
        const show = () => {
            doc.getSelection().removeAllRanges();
            const NS = 'http://www.w3.org/2000/svg';
            const svg = doc.createElementNS(NS, 'svg');
            svg.setAttribute('data-semestero-ui', 'pen');
            svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:2147482990;transition:opacity .5s';
            const path = doc.createElementNS(NS, 'path');
            for (const [k, v] of [['fill', FILL], ['stroke', '#a78bfa'], ['stroke-width', '4'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) path.setAttribute(k, v);
            const box = path.cloneNode();
            box.setAttribute('stroke-width', '2');
            box.setAttribute('stroke-dasharray', '7 6');
            svg.append(box, path);
            doc.body.appendChild(svg);
            line.svg = svg;
            line.path = path;
            line.box = box;
        };
        const fade = (svg, wait) => {
            if (!svg) return;
            setTimeout(() => { svg.style.opacity = '0'; }, wait);
            setTimeout(() => svg.remove(), wait + 500);
        };
        // Leaving a text box brings the app's top bar back and pushes the page down in the middle of a circle.
        // The line goes on from where it was, as the hand does.
        const frameAt = () => {
            const frame = doc.defaultView.frameElement;
            const r = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };
            return [r.left, r.top];
        };
        const add = (e) => {
            const [left, top] = frameAt();
            const x = e.clientX + left - line.frame[0];
            const y = e.clientY + top - line.frame[1];
            const last = line.pts[line.pts.length - 1];
            if (Math.hypot(x - last[0], y - last[1]) >= 2 && line.pts.length < MAX_POINTS) line.pts.push([x, y]);
        };

        doc.addEventListener('pointerdown', (e) => {
            if (line) { if (line.svg) line.svg.remove(); line = null; }
            // The pen's own side button and its eraser belong to the tablet
            if (e.pointerType !== 'pen' || !e.isPrimary || e.button !== 0 || !enabled(e)) return;
            line = { id: e.pointerId, pts: [[e.clientX, e.clientY]], svg: null, at: Date.now(), frame: frameAt() };
        });
        doc.addEventListener('pointermove', (e) => {
            if (!line || e.pointerId !== line.id) return;
            add(e);
            if (!line.svg) {
                const now = line.pts[line.pts.length - 1];
                if (Math.hypot(now[0] - line.pts[0][0], now[1] - line.pts[0][1]) < MIN_MOVE) return;
                show();
            }
            line.path.setAttribute('d', drawn(line.pts));
            // The rectangle shows once it is large enough to be meant, so it does not flicker at the start of a circle
            const shape = shapeOf(line.pts);
            const b = boundsOf(line.pts);
            line.box.setAttribute('d', shape.kind === 'box' && Math.min(b.width, b.height) >= 40 ? `${drawn(shape.pts)}Z` : '');
            line.path.setAttribute('fill', isStraight(line.pts) ? 'none' : FILL);
        });
        // On some devices a moving pen also selects text. Only a long press may do that.
        doc.addEventListener('selectstart', (e) => {
            if (!line) return;
            if (line.svg || Date.now() - line.at < LONG_PRESS) e.preventDefault();
            else line = null;
        });
        // Without this the page scrolls under the pen and the line is lost. Only a moving pen is stopped, so taps still work.
        doc.addEventListener('touchmove', (e) => { if (line && e.cancelable) e.preventDefault(); }, { passive: false });
        doc.addEventListener('pointerup', (e) => {
            if (!line || e.pointerId !== line.id) return;
            const done = line;
            line = null;
            if (!done.svg) return;
            doc.semesteroPenDrewAt = Date.now(); // the page's own script reads it: a line on a link does not open the link
            const shape = shapeOf(done.pts);
            done.box.remove();
            if (shape.kind === 'area' || shape.kind === 'box') {
                done.path.setAttribute('d', `${drawn(shape.pts)}Z`);
                done.path.setAttribute('fill', FILL);
            }
            fade(done.svg, shape.kind ? 300 : 0);
            onStroke(shape);
        });
        doc.addEventListener('pointercancel', (e) => {
            if (!line || e.pointerId !== line.id) return;
            const lost = line;
            line = null;
            fade(lost.svg, 0);
            onLost();
        });
    }

    global.SemesteroPen = { watch, rangeInside, shapeOf, isInside, isHidden };
})(window);

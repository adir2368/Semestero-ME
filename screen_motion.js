// The movements the owner chose (2026-12-28 and 29): a screen glides in from the side you go to and its cards arrive one by
// one, a course or task window grows out of the card that was tapped and returns to it, task rows glide to their new places
// and a finished task gets a check mark first, the days of the timetable slide, a settings group unfolds, and a passed
// course lights up the map.
// Nothing here delays a tap: the app changes first and the movement only plays on top. Every new tap ends the running one.
(function () {
    const EASE = 'cubic-bezier(.22, 1, .36, 1)', ID = 'screen-motion';
    const calm = () => !document.body || !document.body.animate || document.hidden || document.body.classList.contains('a11y-stop-animations') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const play = (el, frames, duration, easing = EASE, delay = 0) => { const a = el.animate(frames, { duration, easing, delay, fill: 'backwards' }); a.id = ID; return a; };
    const tappedNow = () => !navigator.userActivation || navigator.userActivation.isActive; // the student did it, not the sync
    const stop = el => el.getAnimations().forEach(a => { if (a.id === ID) a.cancel(); });

    // 1. Screens. In the order of the bar, which runs from right to left
    const SCREENS = [['curriculum', 'curriculum-tree-workspace'], ['planner', 'planner-workspace'], ['tasks', 'notion-tasks-workspace'], ['calendar', 'notion-tasks-workspace'], ['timetable', 'timetable-workspace'], ['study', 'study-workspace'], ['settings', 'settings-workspace']];
    const place = tab => SCREENS.findIndex(s => s[0] === tab);
    function screen(from, to) {
        if (from === to || place(from) < 0 || place(to) < 0 || calm()) return;
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return; // the app is only opening
        if (window.InteractiveTour && window.InteractiveTour.isActive && window.InteractiveTour.isActive()) return; // the tour measures where things are
        SCREENS.forEach(s => { const el = document.getElementById(s[1]); if (el) stop(el); });
        const el = document.getElementById(SCREENS[place(to)][1]);
        if (!el || el.querySelector('.v3312-true-fullscreen')) return; // a moving parent would squeeze the full-screen reader
        glide(el, place(to) - place(from));
        const cards = [...el.querySelectorAll(PARTS)].filter(card => { const r = card.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; });
        cards.slice(0, 12).forEach((card, i) => play(card, [{ opacity: 0, transform: 'translateY(34px) scale(.96)' }, { opacity: 1, transform: 'none' }], 340, 'cubic-bezier(.2, 1.1, .4, 1)', 40 + i * 45));
    }
    // What comes next enters from the left, what came before from the right. Also used by the calendar for its months, weeks and days
    function glide(el, step) {
        if (calm()) return;
        stop(el); play(el, [{ opacity: 0.25, transform: `translateX(${step > 0 ? -36 : 36}px)` }, { opacity: 1, transform: 'none' }], 240);
    }
    const PARTS = '.planner-course-card, #notion-tasks-table-body tr, #timetable-grid-container, #finals-calendar-grid, .v333-study-course-card, .settings-group';

    const still = () => document.getAnimations().forEach(a => { if (a.id === ID) a.finish(); });

    // 2. Windows
    const CARDS = '.fc-node-group, .course-node, .planner-course-card, .course-card, .timetable-card, .notion-task-row, .kanban-card, .cal-event-pill, #notion-tasks-table-body tr[data-task-id]';
    let tapped = null;
    const remember = e => { const card = e.target.closest && e.target.closest(CARDS); tapped = card && { card, at: Date.now() }; };
    const findAgain = card => { // the app may have drawn the card anew meanwhile
        if (card.isConnected) return card;
        const name = ['data-task-id', 'data-code', 'data-course-code'].find(n => card.getAttribute(n)); if (!name) return null;
        const kind = card.tagName === 'TR' ? 'tr' : '.' + card.classList[0];
        return document.querySelector(`${kind}[${name}="${CSS.escape(card.getAttribute(name))}"]`);
    };
    // The window moved and cut so that only the place of the card is left of it
    function overCard(card, box) {
        const c = card.getBoundingClientRect(), b = box.getBoundingClientRect();
        if (!c.width || !c.height || !b.width || c.bottom < 0 || c.top > innerHeight || c.right < 0 || c.left > innerWidth) return null;
        const x = c.left < b.left ? c.left - b.left : Math.max(0, Math.min(c.right - b.right, c.left - b.left)), y = c.top - b.top;
        const cut = [0, b.right + x - c.right, b.height - c.height, c.left - b.left - x].map(v => Math.max(0, v) + 'px').join(' ');
        return { transform: `translate(${x}px, ${y}px)`, clipPath: `inset(${cut} round 14px)` };
    }
    const OPEN = { transform: 'none', clipPath: 'inset(-40px -40px -40px -40px round 14px)' }; // wider than the window, for its shadow
    function follow(win, box, shade) {
        let shown = win.classList.contains('active'), card = null;
        const end = () => {
            stop(box); stop(shade);
            if (win.classList.contains('is-returning')) { win.classList.remove('is-returning'); void win.offsetWidth; } // hidden first, or the usual exit would play as well
            win.classList.remove('from-card');
        };
        function opened() {
            const from = tapped && Date.now() - tapped.at < 1500 ? tapped.card : null; tapped = null;
            end(); card = null; if (!from || calm()) return;
            win.classList.add('from-card'); // without the usual entrance
            const start = findAgain(from) && overCard(findAgain(from), box); if (!start) return win.classList.remove('from-card');
            card = from; play(box, [start, OPEN], 320); play(shade, [{ opacity: 0 }, { opacity: 1 }], 120, 'linear');
        }
        function closed() {
            if (!card) return;
            // closed because another window or screen took its place: nothing to return to
            if (calm() || document.querySelector('.modal-overlay.active')) return end();
            win.classList.add('is-returning'); // still drawn, but every tap already goes to the screen below
            const back = findAgain(card); card = null; const target = back && overCard(back, box);
            if (target) play(box, [OPEN, target], 240);
            const fade = play(shade, [{ opacity: 1 }, { opacity: target ? 1 : 0, offset: 0.4 }, { opacity: 0 }], 240, 'linear'); fade.onfinish = end;
        }
        new MutationObserver(() => { const now = win.classList.contains('active'); if (now !== shown) { shown = now; if (now) opened(); else closed(); } }).observe(win, { attributes: true, attributeFilter: ['class'] });
    }

    // 3. Task rows. Called before the list is drawn again; the movement starts once it is drawn, whatever order was chosen
    // A task the student has just finished stays for a moment: its circle fills, the check mark appears, and then all rows go
    const HOLD = 330;
    let waiting = false, finished = null;
    function celebrate(row, since) {
        const pill = row.querySelector('.notion-task-status-td .notion-status-pill') || row.querySelector('.notion-status-pill'); if (!pill) return;
        const r = pill.getBoundingClientRect(); if (!r.width || r.top < 0 || r.bottom > innerHeight) return;
        play(pill, [{ transform: 'scale(.3)' }, { transform: 'scale(1.18)', offset: 0.6 }, { transform: 'scale(1)' }], 280).currentTime = since;
        const check = pill.animate([{ scale: '0' }, { scale: '1' }], { duration: 200, delay: 110, easing: EASE, fill: 'backwards', pseudoElement: '::after' }); check.id = ID; check.currentTime = since;
        if (since) return;
        for (let i = 0; i < 10; i++) {
            const spark = document.createElement('i'), turn = i * Math.PI / 5, far = r.height / 2 + (i % 2 ? 18 : 10); spark.className = 'motion-spark';
            spark.style.cssText = `left:${r.left + r.width / 2 - 3}px;top:${r.top + r.height / 2 - 3}px;background:${['#38bdf8', '#34d399', '#fbbf24', '#a78bfa'][i % 4]}`;
            document.body.append(spark);
            play(spark, [{ opacity: 0, transform: 'none' }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.6 }, { opacity: 0, transform: `translate(${Math.cos(turn) * far}px, ${Math.sin(turn) * far}px) scale(.3)` }], 460, EASE, 100).onfinish = () => spark.remove();
        }
    }
    const nameOf = row => row.dataset.taskId ? (row.dataset.courseCode || row.dataset.course || '') + '|' + row.dataset.taskId : row.className;
    function rows(list) {
        if (waiting || calm() || !list.getClientRects().length) return;
        const before = new Map([...list.children].map(row => [nameOf(row), { top: row.getBoundingClientRect().top, done: row.classList.contains('is-task-done') }])); if (!before.size) return;
        waiting = true;
        queueMicrotask(() => {
            waiting = false; if (!list.getClientRects().length) return;
            const height = innerHeight, seen = top => top > -80 && top < height;
            let ground = list; // rows are see-through on a computer: while they pass over each other they carry the colour behind them
            const colour = () => getComputedStyle(ground).backgroundColor; while (ground.parentElement && !/^rgb\(/.test(colour())) ground = ground.parentElement;
            const behind = colour(), clear = list.lastElementChild && !/^rgb\(/.test(getComputedStyle(list.lastElementChild).backgroundColor);
            const moves = [...list.children].map(row => { const old = before.get(nameOf(row)); return [row, old && old.top, row.getBoundingClientRect().top]; });
            const justDone = moves.filter(([row]) => { const old = before.get(nameOf(row)); return old && !old.done && row.classList.contains('is-task-done'); });
            if (justDone.length && justDone.length < 4 && tappedNow()) finished = { names: justDone.map(([row]) => nameOf(row)), at: performance.now() };
            const since = finished ? performance.now() - finished.at : HOLD, hold = Math.max(0, HOLD - since); // the list can be drawn again meanwhile
            for (const [row, was, now] of moves) {
                if (was === undefined) { if (seen(now)) play(row, [{ opacity: 0 }, { opacity: 1 }], 200, 'linear', hold); }
                else if (Math.abs(was - now) >= 1 && (seen(was) || seen(now))) play(row, [{ transform: `translateY(${Math.max(-height, Math.min(height, was - now))}px)` }, { transform: 'none' }].map(f => clear ? { ...f, backgroundColor: behind } : f), 360, 'cubic-bezier(.3, 1, .4, 1)', hold);
            }
            if (hold) moves.forEach(([row]) => { if (finished.names.includes(nameOf(row)) && row.classList.contains('is-task-done')) celebrate(row, since < 20 ? 0 : since); });
        });
    }

    // 4. The day in the timetable. Called before the other day is drawn; the returned function starts the movement.
    // The old day leaves on one side, the new one comes from the other, both cut at the edge, so the hours stay in place
    function day(grid) {
        const cells = () => ['.cal-timegrid-day-head', '.cal-timegrid-allday-cell', '.cal-timegrid-col'].map(c => grid.querySelector(`.is-single-day-grid ${c}:not(.is-hidden-day-col):not(.is-leaving)`));
        const from = grid.getAttribute('data-mobile-filter'), old = cells();
        return () => {
            const to = grid.getAttribute('data-mobile-filter'), now = cells(); if (from === to || !old[2] || !now[2] || calm() || !grid.getClientRects().length) return;
            const side = (Number(to) > Number(from)) !== document.body.classList.contains('calendar-ltr') ? -1 : 1, cut = part => side * part < 0 ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)', whole = { transform: 'none', clipPath: 'inset(0 0 0 0)' };
            const places = now.map(cell => cell && { left: cell.offsetLeft, top: cell.offsetTop, width: cell.offsetWidth });
            now.forEach((cell, i) => {
                if (!cell) return;
                const line = cell.parentElement; line.classList.add('slides-day');
                play(cell, [{ transform: `translateX(${side * 100}%)`, clipPath: cut(1) }, whole], 320).onfinish = () => line.classList.remove('slides-day');
                const gone = old[i]; if (!gone) return;
                gone.classList.add('is-leaving'); gone.removeAttribute('data-day-col'); gone.setAttribute('aria-hidden', 'true');
                Object.assign(gone.style, { position: 'absolute', left: places[i].left + 'px', top: places[i].top + 'px', width: places[i].width + 'px' });
                line.append(gone); play(gone, [whole, { transform: `translateX(${-side * 100}%)`, clipPath: cut(-1) }], 320).onfinish = () => gone.remove();
            });
        };
    }

    // 5. A settings group that is tapped unfolds and pushes the others down (styles.css); one that the app opens is open at once
    function unfold(e) {
        const summary = e.target.closest && e.target.closest('.settings-group > summary'); if (!summary || calm()) return;
        const group = summary.parentElement; group.classList.add('unfolds'); clearTimeout(group.unfolding); group.unfolding = setTimeout(() => group.classList.remove('unfolds'), 450);
    }

    // 6. A course that was passed lights up on the map, a light runs to the courses that follow it and the credits count
    // up. It waits until the map can be seen, because courses are usually marked in a window above it
    const passed = new Set(); let states = null, share = null, watching = 0, until = 0;
    function map(svg) {
        const now = new Map([...svg.querySelectorAll('.fc-node-group')].map(n => [n.dataset.code, n.classList.contains('mastered')]));
        const fresh = states ? [...now].filter(([code, done]) => done && states.get(code) === false).map(([code]) => code) : [];
        now.forEach((done, code) => { if (!done) passed.delete(code); }); states = now;
        if (!fresh.length || fresh.length > 3 || calm() || !tappedNow()) return;
        fresh.forEach(code => passed.add(code)); until = Date.now() + 120000; clearTimeout(watching); watching = setTimeout(lightUp, 80);
    }
    function credits(el, value) { if (!share || share.now !== value) share = { el, was: share ? share.now : value, now: value }; }
    function lightUp() {
        if (!passed.size) return;
        if (Date.now() > until || calm()) return passed.clear();
        const svg = document.getElementById('flowchart-svg');
        if (window.currentActiveTab !== 'curriculum' || !svg || document.querySelector('.modal-overlay.active, .modal-overlay.is-returning, .task-side-peek.active')) { watching = setTimeout(lightUp, 200); return; }
        const node = code => svg.querySelector(`.fc-node-group[data-code="${CSS.escape(code)}"]`), top = document.getElementById('flowchart-nodes');
        const light = (shape, frames, ms, delay, easing) => { const copy = shape.cloneNode(false); ['class', 'style', 'data-from', 'data-to', 'fill', 'stroke', 'stroke-dasharray'].forEach(a => copy.removeAttribute(a)); copy.setAttribute('class', 'fc-light'); top.append(copy); play(copy, frames, ms, easing, delay).onfinish = () => copy.remove(); return copy; };
        for (const code of passed) {
            const card = node(code); if (!card) continue;
            light(card.querySelector('.fc-node-rect'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.16, 1.34)' }], 620, 0);
            light(card.querySelector('.fc-node-rect'), [{ opacity: 1 }, { opacity: 0 }], 900, 0, 'ease-out');
            const next = new Set();
            svg.querySelectorAll(`.fc-beam[data-from="${CSS.escape(code)}"]`).forEach(line => {
                const length = line.getTotalLength(), part = Math.min(70, length / 2); next.add(line.dataset.to);
                light(line, [{ strokeDashoffset: part }, { strokeDashoffset: -length }], 620, 180, 'ease-in-out').style.strokeDasharray = `${part} ${length + part}`;
            });
            next.forEach(to => { const card = node(to); if (card) light(card.querySelector('.fc-node-rect'), [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], 900, 600, 'ease-out'); });
        }
        passed.clear(); countUp();
    }
    function countUp() {
        if (!share || share.was >= share.now) return;
        const { el, was, now } = share, begun = performance.now(), words = el.textContent, shown = String(now); share.was = now;
        play(el, [{ transform: 'none' }, { transform: 'scale(1.14)', offset: 0.4 }, { transform: 'none' }], 700);
        const step = () => {
            const p = Math.min(1, (performance.now() - begun) / 700); if (share.now !== now) return; // it changed again and shows the new number already
            el.textContent = p < 1 ? words.replace(shown, (was + (now - was) * (1 - (1 - p) ** 3)).toFixed(1)) : words; if (p < 1) requestAnimationFrame(step);
        };
        step();
    }

    function start() {
        document.addEventListener('pointerdown', remember, { capture: true, passive: true });
        document.addEventListener('click', remember, { capture: true, passive: true });
        document.addEventListener('click', unfold, { capture: true, passive: true });
        const course = document.getElementById('course-modal'), task = document.getElementById('task-side-peek');
        if (course && course.querySelector('.modal-content')) follow(course, course.querySelector('.modal-content'), course);
        if (task) follow(task, task, task);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    window.ScreenMotion = { screen, glide, still, rows, day, map, credits };
})();

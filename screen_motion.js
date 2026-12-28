// The three movements the owner chose (2026-12-28): a screen glides in from the side you go to, a course or task window
// grows out of the card that was tapped and returns to it, and task rows glide to their new places.
// Nothing here delays a tap: the app changes first and the movement only plays on top. Every new tap ends the running one.
(function () {
    const EASE = 'cubic-bezier(.22, 1, .36, 1)', ID = 'screen-motion';
    const calm = () => !document.body || !document.body.animate || document.hidden || document.body.classList.contains('a11y-stop-animations') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const play = (el, frames, duration, easing = EASE) => { const a = el.animate(frames, { duration, easing }); a.id = ID; return a; };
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
        if (el) glide(el, place(to) - place(from));
    }
    // What comes next enters from the left, what came before from the right. Also used by the calendar for its months, weeks and days
    function glide(el, step) {
        if (calm()) return;
        stop(el); play(el, [{ opacity: 0.25, transform: `translateX(${step > 0 ? -36 : 36}px)` }, { opacity: 1, transform: 'none' }], 240);
    }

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
    let waiting = false;
    const nameOf = row => row.dataset.taskId ? (row.dataset.courseCode || row.dataset.course || '') + '|' + row.dataset.taskId : row.className;
    function rows(list) {
        if (waiting || calm() || !list.getClientRects().length) return;
        const before = new Map([...list.children].map(row => [nameOf(row), row.getBoundingClientRect().top])); if (!before.size) return;
        waiting = true;
        queueMicrotask(() => {
            waiting = false; if (!list.getClientRects().length) return;
            const height = innerHeight, seen = top => top > -80 && top < height;
            let ground = list; // rows are see-through on a computer: while they pass over each other they carry the colour behind them
            const colour = () => getComputedStyle(ground).backgroundColor; while (ground.parentElement && !/^rgb\(/.test(colour())) ground = ground.parentElement;
            const behind = colour(), clear = list.lastElementChild && !/^rgb\(/.test(getComputedStyle(list.lastElementChild).backgroundColor);
            const moves = [...list.children].map(row => [row, before.get(nameOf(row)), row.getBoundingClientRect().top]);
            for (const [row, was, now] of moves) {
                if (was === undefined) { if (seen(now)) play(row, [{ opacity: 0 }, { opacity: 1 }], 200, 'linear'); }
                else if (Math.abs(was - now) >= 1 && (seen(was) || seen(now))) play(row, [{ transform: `translateY(${Math.max(-height, Math.min(height, was - now))}px)` }, { transform: 'none' }].map(f => clear ? { ...f, backgroundColor: behind } : f), 360, 'cubic-bezier(.3, 1, .4, 1)');
            }
        });
    }

    function start() {
        document.addEventListener('pointerdown', remember, { capture: true, passive: true });
        document.addEventListener('click', remember, { capture: true, passive: true });
        const course = document.getElementById('course-modal'), task = document.getElementById('task-side-peek');
        if (course && course.querySelector('.modal-content')) follow(course, course.querySelector('.modal-content'), course);
        if (task) follow(task, task, task);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    window.ScreenMotion = { screen, glide, rows };
})();

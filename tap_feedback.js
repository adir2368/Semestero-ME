// Shows that a tap was noticed: every button presses in a little, and a short check mark appears when the tap saved something.
// It works for any button without extra code. window.TapFeedback also tells the saving code whether a save came from a tap,
// so that a change that could not be saved can go back (goBackAfterFailedTap in auth_sync.js).
(function() {
    const BUTTONS = 'button, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], a.btn, summary, input[type="checkbox"], input[type="radio"]';
    const SHRINK_PX = 6, SMALLEST = 0.9; // the same few pixels for a small and a wide button
    const PRESS_MS = 70, RELEASE_MS = 170, SHORTEST_PRESS_MS = 90, MOVED_PX = 10, FINGER_MOVES_PX = 3;
    const SAVE_WINDOW_MS = 1200; // the degree planner saves a moment after the tap
    const CHECK_MS = 850;

    let press = null, tap = null, typedIn = null, check = null;

    const calm = () => document.documentElement.classList.contains('a11y-stop-animations') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isOff = el => el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-busy') === 'true' || el.classList.contains('is-loading');

    // The button under the finger, or else the row or card that reacts to a tap (it shows a hand cursor)
    function findPressable(target) {
        if (!target || !target.closest) return null;
        const button = target.closest(BUTTONS);
        if (button) return isOff(button) ? null : { el: button, isButton: true };
        if (target.closest('input, textarea, select, a[href]') || getComputedStyle(target).cursor !== 'pointer') return null;
        let el = target;
        while (el.parentElement && el.parentElement !== document.body && getComputedStyle(el.parentElement).cursor === 'pointer') el = el.parentElement;
        const box = el.getBoundingClientRect();
        return box.height > window.innerHeight / 3 ? null : { el, isButton: false };
    }

    // Animations of the browser itself: they add nothing to the page, and keep running while the app is busy with the tap
    function pressedLook(el, finger) {
        const box = el.getBoundingClientRect(), look = { filter: 'brightness(0.85)' };
        const scale = Math.max(SMALLEST, 1 - SHRINK_PX / (box.width || 1));
        if (!calm() && !(finger && slipsAway(el, box, scale, finger))) look.scale = String(scale);
        return look;
    }
    // The area that reacts to a finger shrinks with the button. At its edge the button would slip away from under the finger, and the tap would be lost.
    function slipsAway(el, box, scale, finger) {
        const from = (middle, at) => middle + (at - middle) / scale + Math.sign(at - middle) * FINGER_MOVES_PX;
        return !el.contains(document.elementFromPoint(from(box.left + box.width / 2, finger.clientX), from(box.top + box.height / 2, finger.clientY)));
    }
    function pressIn(el, finger) {
        press = { el, look: pressedLook(el, finger), at: performance.now() };
        press.animation = el.animate([{}, press.look], { duration: PRESS_MS, easing: 'ease-out', fill: 'forwards' });
    }
    function letGo() {
        if (!press) return;
        const { el, look, at, animation } = press;
        press = null;
        setTimeout(() => {
            el.animate([look, {}], { duration: RELEASE_MS, easing: 'ease-out' });
            animation.cancel();
        }, Math.max(0, SHORTEST_PRESS_MS - (performance.now() - at)));
    }

    function showCheck(box) {
        if (check) check.remove();
        const mark = check = document.createElement('div');
        mark.className = 'tap-saved-check';
        mark.setAttribute('aria-hidden', 'true'); // the message or the button's new state already says it
        mark.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg>';
        const half = 11, inside = (v, max) => Math.min(Math.max(v, half + 2), max - half - 2);
        mark.style.left = inside(box.left - 4, window.innerWidth) - half + 'px';
        mark.style.top = inside(box.top - 2, window.innerHeight) - half + 'px';
        document.body.appendChild(mark);
        const shown = { opacity: 1, scale: '1' }, small = { opacity: 0, scale: calm() ? '1' : '0.4' };
        mark.animate([{ ...small, offset: 0 }, { ...shown, offset: 0.18 }, { ...shown, offset: 0.75 }, { opacity: 0, scale: '1', offset: 1 }], { duration: CHECK_MS, easing: 'ease-out', fill: 'forwards' });
        setTimeout(() => { mark.remove(); if (check === mark) check = null; }, CHECK_MS);
    }

    // The whole window or panel around a button. Its header and footer also carry such class names, so the outermost one counts.
    function windowOf(el) {
        let found = null;
        for (let n = el; n && n !== document.body; n = n.parentElement) if (n.matches('form, [role="dialog"], [class*="modal"], [class*="peek"], [class*="popover"]')) found = n;
        return found;
    }

    const currentTap = () => tap && performance.now() - tap.at < SAVE_WINDOW_MS ? tap : null;
    // Save times change on every save, so they don't count as a change
    const withoutTimes = json => String(json).replace(/"(?:lastModified|\w*[uU]pdatedAt|\w*Timestamp|timestamp)":(?:\d+|"[^"]*"),?/g, '');

    // Parts of the record that the app writes by itself: which filters are open, and defaults it fills in the first time
    const NOT_A_CHANGE = ['whatsNewSeen', 'taskFilterPreferences'], DEFAULTS = ['userProfile', 'notificationPreferences', 'studyTracking'];
    function isChange(before, after) {
        if (withoutTimes(before) === withoutTimes(after)) return false;
        let was, now;
        try { was = JSON.parse(before); now = JSON.parse(after); } catch (e) { return true; }
        if (!was || !now || typeof was !== 'object') return true;
        const text = v => withoutTimes(JSON.stringify(v === undefined ? null : v));
        return [...new Set([...Object.keys(was), ...Object.keys(now)])].some(key =>
            key !== 'lastModified' && !NOT_A_CHANGE.includes(key) && !(DEFAULTS.includes(key) && was[key] === undefined) && text(was[key]) !== text(now[key]));
    }

    window.TapFeedback = {
        isWaiting: () => !!currentTap() && !tap.answered,
        // Called with the stored text before and after a save
        saved(before, after) {
            if (!this.isWaiting() || !isChange(before, after)) return;
            tap.answered = true;
            showCheck(tap.box);
        },
        // The tap that a failed save belongs to. A tap that handed in typed text doesn't count, because going back would lose the text.
        tapToUndo() {
            const from = currentTap();
            return from && !from.typed ? from : null;
        }
    };

    document.addEventListener('pointerdown', e => {
        letGo();
        if (e.button !== 0) return;
        const found = findPressable(e.target);
        if (!found || !found.isButton) return; // rows and cards wait for the click, or they would twitch at every scroll
        pressIn(found.el, e);
        press.x = e.clientX; press.y = e.clientY;
    }, { capture: true, passive: true });
    document.addEventListener('pointermove', e => {
        if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVED_PX) letGo();
    }, { capture: true, passive: true });
    ['pointerup', 'pointercancel'].forEach(type => document.addEventListener(type, letGo, { capture: true, passive: true }));
    window.addEventListener('blur', letGo);

    document.addEventListener('input', e => {
        if (e.isTrusted && e.target.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="range"])')) typedIn = e.target;
    }, true);

    document.addEventListener('click', e => {
        if (!e.isTrusted) return; // clicks made by the app itself
        const found = findPressable(e.target);
        if (!found) return;
        const { el } = found, from = windowOf(el);
        tap = {
            at: performance.now(), box: el.getBoundingClientRect(),
            typed: !!(typedIn && typedIn.isConnected && typedIn.value && from && from.contains(typedIn)),
            messages: new Set(document.querySelectorAll('.ast-toast'))
        };
        typedIn = null;
        if (!found.isButton || e.detail === 0) { pressIn(el); letGo(); } // rows, cards and the keyboard
    }, true);
})();

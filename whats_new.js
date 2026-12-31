// The "new update" window. It opens by itself once per student, and only for a version that is announced here.
// To announce a version: replace ANNOUNCEMENT with a summary of everything since the last one. To release without announcing, leave it as it is.
// The card in the notifications panel shows the same announcement. The full list of versions stays in Settings.
(function() {
    const ANNOUNCEMENT = {
        version: '4.0.0',
        picture: { src: 'whats_new_picture.webp', width: 706, height: 234, alt: 'מפת הקמפוס, ובה סימון על הבניין של השיעור' },
        // The picture is shown under the first item. The card shows only the titles.
        items: [
            { title: 'מפת קמפוס', text: 'לחיצה על המיקום של שיעור מראה את הבניין, הפקולטה ודרך הגעה.' },
            { title: 'משימות לפי צבע וסדר', text: 'לכל קורס יש צבע משלו, ואפשר לסדר לפי תאריך, קורס או שינוי אחרון.' },
            { title: 'תזכורות שאפשר לענות להן', text: 'באפליקציית האנדרואיד מסמנים ״בוצע״ ישר מההתראה. צריך להתקין את הגרסה החדשה.' },
            { title: 'עט בפנגיה', text: 'כותבים הערות ישר על העמוד. אחרי בחירה ב״שאלת AI״ מסמנים משפט או תרשים ומקבלים הסבר. צריך לחבר מפתח AI בהגדרות.' },
            { title: 'סנכרון ב-Wi-Fi הביתי', text: 'הטלפון, הטאבלט והמחשב מתעדכנים זה מזה תוך כמה שניות, גם בלי הענן.' }
        ]
    };
    const SEEN_KEY = 'ast_whats_new_seen', FIRST_TRY_MS = 2500, RETRY_MS = 1000, GIVE_UP_MS = 60000;
    const el = id => document.getElementById(id);
    const newer = (a, b) => {
        const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
        for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
        return false;
    };
    const state = () => (typeof window.getGlobalGameState === 'function' && window.getGlobalGameState()) || null;

    const readSeen = () => { try { return localStorage.getItem(SEEN_KEY) || ''; } catch (e) { return ''; } };
    const writeSeen = () => { try { localStorage.setItem(SEEN_KEY, ANNOUNCEMENT.version); } catch (e) {} };
    // The student's record carries it to their other devices. It goes along with the next ordinary save, so closing the window never causes one.
    const noteInRecord = () => { const s = state(); if (s && newer(ANNOUNCEMENT.version, s.whatsNewSeen)) s.whatsNewSeen = ANNOUNCEMENT.version; };
    const wasSeen = () => !newer(ANNOUNCEMENT.version, readSeen()) || !newer(ANNOUNCEMENT.version, (state() || {}).whatsNewSeen);

    function isNewDevice() {
        try {
            return !Object.keys(localStorage).some(k => k.startsWith('ast_user_state_') || k === 'academic_skill_tree_save');
        } catch (e) { return false; }
    }

    function fill() {
        const list = el('whats-new-items');
        if (list) {
            list.textContent = '';
            ANNOUNCEMENT.items.forEach((item, i) => {
                const li = document.createElement('li'), title = document.createElement('strong'), text = document.createElement('span');
                title.textContent = item.title; text.textContent = item.text; li.append(title, text);
                if (i === 0 && ANNOUNCEMENT.picture) {
                    const img = document.createElement('img');
                    Object.assign(img, ANNOUNCEMENT.picture); img.onerror = () => img.remove(); li.append(img);
                }
                list.append(li);
            });
        }
        if (el('notif-system-update-badge')) el('notif-system-update-badge').textContent = 'v' + ANNOUNCEMENT.version;
        if (el('notif-system-update-desc')) el('notif-system-update-desc').textContent = ANNOUNCEMENT.items.map(i => i.title).join(' • ');
    }

    let focusBefore = null;
    function open() {
        const modal = el('whats-new-modal');
        if (!modal || modal.classList.contains('active')) return;
        focusBefore = document.activeElement;
        modal.style.display = 'flex'; modal.classList.add('active');
        el('whats-new-title').focus({ preventScroll: true });
    }

    function close() {
        const modal = el('whats-new-modal');
        if (!modal || !modal.classList.contains('active')) return;
        modal.style.display = 'none'; modal.classList.remove('active');
        writeSeen(); noteInRecord();
        if (focusBefore && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
    }

    // Never on top of another window, the tour, the login prompt that is about to open, or something the student is typing
    function isBusy() {
        if (document.hidden) return true;
        if (window.RequiredInstall && typeof window.RequiredInstall.isOpen === 'function' && window.RequiredInstall.isOpen()) return true;
        const auth = window.AuthSync;
        if (auth && !auth.isLoggedIn() && sessionStorage.getItem('ast_auth_prompt_dismissed') !== 'true') return true;
        if (window.InteractiveTour && typeof window.InteractiveTour.isActive === 'function' && window.InteractiveTour.isActive()) return true;
        if (el('tour-welcome-prompt') || document.querySelector('.modal-overlay.active, .modal-backdrop.active, .a11y-modal-overlay.active, #task-side-peek.active')) return true;
        if (window.HorizontalTabSwipeManager && window.HorizontalTabSwipeManager.hasBlockingOverlay()) return true;
        const a = document.activeElement;
        return Boolean(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
    }

    function start(newDevice) {
        fill();
        const modal = el('whats-new-modal');
        if (!modal) return;
        modal.querySelectorAll('[data-whats-new-close]').forEach(b => b.addEventListener('click', close));
        modal.addEventListener('click', e => { if (e.target === modal) close(); });
        if (window.location.search.includes('qa_health_test')) return;
        if (newDevice) { writeSeen(); return; } // to a new student everything is new
        const started = Date.now();
        const attempt = () => {
            if (wasSeen()) { writeSeen(); noteInRecord(); return; }
            if (!isBusy()) { open(); return; }
            if (Date.now() - started < GIVE_UP_MS) setTimeout(attempt, RETRY_MS); // otherwise it waits for the next visit
        };
        setTimeout(attempt, FIRST_TRY_MS);
    }

    window.WhatsNew = { open, close, announcement: ANNOUNCEMENT };
    const newDevice = isNewDevice(); // asked before the app saves anything for the first time
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => start(newDevice));
    else start(newDevice);
})();

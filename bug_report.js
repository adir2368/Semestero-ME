// Semestero ME - Bug reports and improvement requests sent from inside the app.
// A student writes what went wrong or what is missing, and the report goes to a private table. If it can't be sent, it waits on the device and is sent later.
// The student sees the status of their reports here, and the owner handles all reports in the same window.

(function (window) {
    'use strict';

    const SUPABASE_URL = 'https://asxpbepuvhbafsjlogag.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_BdrsUJFsNOGssCY7Gv7eNQ_UXkm2zFy';
    const STORE_KEY = 'semestero_bug_reports'; // [{ id, uid, kind, area, place, pictures, text, details, withName, createdAt, status, fixedIn }]
    const MAX_KEPT = 20;
    const MIN_TEXT = 5;
    const DAY_MS = 24 * 60 * 60 * 1000;

    const AREAS = {
        curriculum: 'מפת קורסים וציונים', planner: 'תכנון תואר', tasks: 'משימות והגשות', calendar: 'מערכת שעות ולוח שנה',
        study: 'מעקב למידה (פנגייה)', moodle: 'סנכרון מודל / CheeseFork', account: 'התחברות וסנכרון בין מכשירים', other: 'משהו אחר'
    };
    const TAB_TO_AREA = {
        curriculum: 'curriculum', planner: 'planner', tasks: 'tasks', notion: 'tasks', calendar: 'calendar', timetable: 'calendar',
        exams: 'calendar', events: 'calendar', study: 'study', pangea: 'study', attendance: 'study'
    };
    const STATUS = { waiting: '⏳ ממתין לשליחה', refused: '⚠️ לא התקבל', new: '📤 נשלח', working: '🔧 בטיפול', fixed: '✅ תוקן', closed: '📁 נסגר' };

    // Reports kept from before there was a choice have no kind, and are bugs.
    const KINDS = {
        bug: {
            label: '🐛 תקלה', areaLabel: 'איפה זה קרה?', textLabel: 'מה ניסית לעשות, ומה קרה במקום?',
            example: 'לדוגמה: סימנתי קורס כהושלם ולחצתי על שמור, אבל החלון לא נסגר והקורס נשאר בתהליך.',
            noArea: 'בחר איפה זה קרה.', noText: 'כתוב בכמה מילים מה קרה.', done: '✅ תוקן',
            notice: (inVersion) => `✅ תקלה שדיווחת עליה תוקנה${inVersion}. תודה!`
        },
        idea: {
            label: '💡 שיפור חסר', areaLabel: 'לאיזה חלק באפליקציה זה שייך?', textLabel: 'מה חסר לך, ואיך זה יעזור?',
            example: 'לדוגמה: חסר לי סינון של משימות לפי קורס, כדי לראות רק את מה שקשור לבחינה הקרובה.',
            noArea: 'בחר לאיזה חלק זה שייך.', noText: 'כתוב בכמה מילים מה חסר.', done: '✅ נוסף',
            notice: (inVersion) => `✅ שיפור שביקשת נוסף${inVersion}. תודה!`
        }
    };
    const kindOf = (report) => KINDS[report.kind] || KINDS.bug;
    const statusOf = (report) => (report.status === 'fixed' ? kindOf(report).done : STATUS[report.status] || '');

    const extras = window.ReportExtras;
    let draft = { uid: '', place: '', pictures: [] }; // what is added to the report being written
    let lastWorkTab = '';
    let flushing = null;
    let inbox = null; // null until loaded
    let showHandled = false;

    const $ = (id) => document.getElementById(id);
    const toast = (msg, type, options) => { if (typeof showToastNotification === 'function') showToastNotification(msg, type, options); };
    const isOwner = () => !!(window.AuthSync && window.AuthSync.isAdirActive && window.AuthSync.isAdirActive());
    const activeUid = () => (window.AuthSync && window.AuthSync.isLoggedIn && window.AuthSync.isLoggedIn() ? window.AuthSync.getActiveUser().id : 'guest');
    const token = () => (window.AuthSync && window.AuthSync.getCloudToken && window.AuthSync.getCloudToken()) || null;
    const appVersion = () => (typeof APP_CURRENT_REVISION !== 'undefined' ? APP_CURRENT_REVISION.version : '');

    async function callCloud(fn, args) {
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
                method: 'POST',
                headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify(args)
            });
            return (res.ok && await res.json()) || { error: 'network' };
        } catch (e) {
            return { error: 'network' };
        }
    }

    function readStore() {
        try {
            const list = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function writeStore(list) {
        // Reports that were not sent yet are never dropped to make room.
        const sent = list.filter(r => r.status !== 'waiting').slice(-MAX_KEPT);
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(list.filter(r => r.status === 'waiting' || sent.includes(r))));
            return true;
        } catch (e) {
            return false;
        }
    }

    function updateStored(id, change) {
        writeStore(readStore().map(r => (r.id === id ? { ...r, ...change } : r)));
    }

    function newId() {
        if (window.crypto.randomUUID) return window.crypto.randomUUID();
        const b = window.crypto.getRandomValues(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        const hex = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
        return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    }

    // Error messages can contain private calendar links, addresses and keys.
    function scrub(value) {
        return String(value || '')
            .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, '[link]')
            .replace(/[^\s@"'<>]+@[^\s@"'<>]+/g, '[email]')
            .replace(/[A-Za-z0-9_-]{24,}/g, '[hidden]')
            .slice(0, 200);
    }

    function recentErrors() {
        const all = (window.SemesteroSentry && window.SemesteroSentry.getCrashReports()) || [];
        const now = Date.now();
        return all.filter(e => e && now - Date.parse(e.timestamp) < DAY_MS).slice(-3).map(e => ({
            minutesAgo: Math.round((now - Date.parse(e.timestamp)) / 60000),
            message: scrub(e.message),
            where: e.filename ? `${scrub(String(e.filename).split(/[?#]/)[0].split(/[\\/]/).pop())}:${Number(e.lineno) || 0}` : ''
        }));
    }

    function collectDetails() {
        const isApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        const isDesktop = /Electron/i.test(navigator.userAgent);
        const sync = window.AuthSync && window.AuthSync.getSyncStatus ? window.AuthSync.getSyncStatus().state : 'unknown';
        return {
            version: appVersion(),
            platform: isApp ? 'Android app' : isDesktop ? 'Desktop app' : 'Browser',
            browser: navigator.userAgent.slice(0, 250),
            screen: `${window.innerWidth}x${window.innerHeight}`,
            tab: lastWorkTab || 'unknown',
            account: activeUid() === 'guest' ? 'guest' : 'signed in',
            sync,
            online: navigator.onLine,
            errors: recentErrors()
        };
    }

    // ---------- sending ----------
    async function sendOne(report, given) {
        const pictures = given || (report.pictures ? await extras.read(report.id) : []);
        const mayName = report.withName && report.uid === activeUid();
        const res = await callCloud('sem_report_bug', {
            p_token: mayName ? token() : null, p_id: report.id, p_area: report.area, p_text: report.text, p_details: report.details,
            p_kind: report.kind || 'bug', p_place: report.place || '', p_pictures: pictures
        });
        if (res.ok) updateStored(report.id, { status: 'new', details: null });
        else if (res.error === 'invalid') updateStored(report.id, { status: 'refused' });
        if (report.pictures && (res.ok || res.error === 'invalid')) extras.forget(report.id);
        return res;
    }

    function flushWaiting() {
        if (!flushing) {
            flushing = (async () => {
                for (const report of readStore().filter(r => r.status === 'waiting')) await sendOne(report);
            })().finally(() => { flushing = null; });
        }
        return flushing;
    }

    // Tells the student when a bug they reported was fixed, or an improvement they asked for was added.
    async function refreshStatuses() {
        // Only the active user's reports, so that on a shared device nobody else uses up the notice.
        const uid = activeUid();
        const open = readStore().filter(r => r.uid === uid && (r.status === 'new' || r.status === 'working'));
        if (!open.length) return;
        const res = await callCloud('sem_report_status', { p_ids: open.map(r => r.id) });
        if (!Array.isArray(res.reports) || activeUid() !== uid) return;
        res.reports.forEach(now => {
            const before = readStore().find(r => r.id === now.id);
            if (!before || !STATUS[now.status] || before.status === now.status) return;
            updateStored(now.id, { status: now.status, fixedIn: now.fixed_in || '' });
            if (now.status === 'fixed') {
                toast(kindOf(before).notice(now.fixed_in ? ` בגרסה ${now.fixed_in}` : ''), 'success');
            }
        });
    }

    // ---------- the student's form ----------
    function setMessage(text, isProblem) {
        $('bug-report-message').textContent = text;
        $('bug-report-message').classList.toggle('is-problem', !!isProblem);
        $('bug-report-fallback').hidden = !isProblem;
        if (text) $('bug-report-message').scrollIntoView({ block: 'center' }); // on a phone it can be below the visible part
    }

    const chosenKind = () => ($('bug-report-kind-idea').checked ? 'idea' : 'bug');

    // An improvement request has no error to look into, so nothing technical is attached to it.
    function renderKind() {
        const kind = KINDS[chosenKind()];
        $('bug-report-area-label').textContent = kind.areaLabel;
        $('bug-report-text-label').textContent = kind.textLabel;
        $('bug-report-text').placeholder = kind.example;
        $('bug-report-technical').hidden = chosenKind() === 'idea';
        setMessage('');
    }

    function renderDetails() {
        const attach = $('bug-report-attach').checked;
        $('diagnostics-preview-box').textContent = attach ? JSON.stringify(collectDetails(), null, 2) : 'לא יצורף מידע טכני.';
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // icons.js leaves a student's own words alone.
    function asWritten(tag, className, text) {
        const node = el(tag, className, text);
        node.dataset.keepEmoji = '';
        return node;
    }

    function renderMine() {
        const mine = readStore().filter(r => r.uid === activeUid()).reverse();
        $('bug-report-mine').hidden = !mine.length;
        $('bug-report-mine-list').replaceChildren(...mine.map(r => {
            const row = el('li', 'bug-report-row');
            const fixed = r.status === 'fixed' && r.fixedIn ? ` (גרסה ${r.fixedIn})` : '';
            row.append(
                el('span', 'bug-report-row-kind', kindOf(r).label), asWritten('span', 'bug-report-row-text', r.text),
                el('span', 'bug-report-row-status', statusOf(r) + fixed)
            );
            return row;
        }));
    }

    function renderExtras() {
        $('bug-report-place').hidden = !draft.place;
        $('bug-report-place-text').textContent = draft.place;
        $('btn-bug-report-place').textContent = draft.place ? '🎯 סמן מקום אחר' : '🎯 סמן את המקום באפליקציה';
        $('btn-bug-report-pictures').disabled = draft.pictures.length >= extras.MAX_PICTURES;
        $('bug-report-pictures-note').hidden = !draft.pictures.length;
        $('bug-report-pictures').replaceChildren(...draft.pictures.map((data, i) => {
            const item = el('li', 'bug-report-picture');
            const picture = el('img');
            picture.src = data;
            picture.alt = `תמונה ${i + 1}`;
            const remove = el('button', '', '✕');
            remove.type = 'button';
            remove.title = `הסר תמונה ${i + 1}`;
            remove.setAttribute('aria-label', remove.title);
            remove.onclick = () => { draft.pictures = draft.pictures.filter(p => p !== data); renderExtras(); };
            item.append(picture, remove);
            return item;
        }));
    }

    async function addPictures(files) {
        const pictures = [...files].filter(f => /^image\//.test(f.type) || !f.type);
        if (!pictures.length) return;
        const target = draft;
        const button = $('btn-send-bug-report');
        button.disabled = true; // a report must not leave without a picture that is still being prepared
        let problem = '';
        for (const file of pictures) {
            if (target.pictures.length >= extras.MAX_PICTURES) {
                problem = `אפשר לצרף עד ${extras.MAX_PICTURES} תמונות.`;
                break;
            }
            try {
                const data = await extras.shrink(file);
                if (!target.pictures.includes(data)) target.pictures = [...target.pictures, data];
            } catch (e) {
                problem = 'לא הצלחתי לפתוח את אחת התמונות. נסה צילום מסך או תמונת JPG.';
            }
        }
        button.disabled = false;
        renderExtras();
        setMessage(problem, !!problem);
        $('bug-report-fallback').hidden = true;
    }

    async function markPlace() {
        const modal = $('bug-report-modal');
        window.closeBugReportModal();
        const place = await extras.pickPlace();
        if (draft.uid !== activeUid()) return; // signed in or out meanwhile
        if (place) {
            draft.place = place;
            if (TAB_TO_AREA[lastWorkTab]) $('bug-report-area').value = TAB_TO_AREA[lastWorkTab];
        }
        renderExtras();
        renderDetails();
        modal.style.display = 'flex';
        modal.classList.add('active');
    }

    async function submitReport() {
        const text = $('bug-report-text').value.trim();
        const area = $('bug-report-area').value;
        const kind = chosenKind();
        if (text.length < MIN_TEXT || !area) {
            setMessage(area ? KINDS[kind].noText : KINDS[kind].noArea, true);
            $('bug-report-fallback').hidden = true;
            $(area ? 'bug-report-text' : 'bug-report-area').focus();
            return;
        }
        const report = {
            id: newId(), uid: activeUid(), kind, area, text, place: draft.place, pictures: draft.pictures.length, withName: $('bug-report-with-name').checked,
            details: kind === 'bug' && $('bug-report-attach').checked ? collectDetails() : {},
            createdAt: new Date().toISOString(), status: 'waiting', fixedIn: ''
        };
        const button = $('btn-send-bug-report');
        button.disabled = true;
        const pictures = draft.pictures;
        const picturesKept = !pictures.length || await extras.keep(report.id, pictures);
        const saved = writeStore([...readStore(), report]);
        const res = await sendOne(report, pictures);
        const sent = !!res.ok;
        button.disabled = false;
        if (sent || saved) {
            $('bug-report-text').value = '';
            draft = { uid: activeUid(), place: '', pictures: sent || picturesKept ? [] : pictures };
            renderExtras();
        }
        if (sent) {
            const lost = pictures.length && !res.pictures ? ' התמונות לא נשמרו, כי אין כרגע מקום.' : '';
            setMessage(`✓ הדיווח נשלח. תודה! הסטטוס שלו מופיע כאן למטה.${lost}`);
        } else if (saved && !picturesKept) setMessage('הדיווח לא נשלח עדיין. הטקסט שמור במכשיר ויישלח לבד, אבל בלי התמונות.', true);
        else if (saved) setMessage('הדיווח לא נשלח עדיין. הוא שמור במכשיר הזה ויישלח לבד בפעם הבאה שהאפליקציה תיפתח עם חיבור.', true);
        else setMessage('הדיווח לא נשלח ולא נשמר. הטקסט נשאר כאן, ואפשר לשלוח אותו במייל.', true);
        renderMine();
    }

    // ---------- the owner's inbox ----------
    async function loadInbox() {
        const res = await callCloud('sem_admin_reports', { p_token: token() });
        inbox = Array.isArray(res.reports) ? res.reports : null;
        const count = (inbox || []).filter(r => r.status === 'new').length;
        const badge = $('bug-report-new-count');
        badge.hidden = !count;
        badge.textContent = `${count} חדשים`;
        return count;
    }

    // Leaves out who sent it, so the text can be pasted into the public GitHub repository.
    function reportAsText(r) {
        return `${r.kind === 'idea' ? 'Improvement request' : 'Bug report'} (${AREAS[r.area] || r.area}), ${r.created_at.slice(0, 10)}\n${r.place ? `Place: ${r.place}\n` : ''}\n${r.body}${r.kind === 'idea' ? '' : `\n\n${JSON.stringify(r.details, null, 2)}`}`;
    }

    async function setStatus(report, status) {
        const isIdea = report.kind === 'idea';
        let fixedIn = '';
        if (status === 'fixed') {
            const answer = await window.SemesteroDialog.prompt({
                title: isIdea ? 'סימון כנוסף' : 'סימון כתוקן',
                message: `באיזו גרסה זה ${isIdea ? 'נוסף' : 'תוקן'}? הסטודנט יקבל הודעה באפליקציה.`,
                fields: [{ key: 'version', label: 'גרסה', defaultValue: appVersion() }], confirmText: isIdea ? 'סמן כנוסף' : 'סמן כתוקן'
            });
            if (!answer) return;
            fixedIn = String(answer.version || '').trim().replace(/^v/i, '');
        }
        if (status === 'deleted' && !await window.SemesteroDialog.confirm({ title: 'מחיקת דיווח', message: 'הדיווח יימחק לצמיתות.', confirmText: 'מחק', danger: true })) return;
        const res = await callCloud('sem_admin_update_report', { p_token: token(), p_id: report.id, p_status: status, p_fixed_in: fixedIn });
        if (res.error) toast(res.error === 'invalid' ? 'מספר הגרסה לא תקין. לא בוצע שינוי.' : 'השינוי לא נשמר. נסה שוב.', 'error');
        await loadInbox();
        renderInbox();
    }

    function picturesOf(r) {
        const box = el('div', 'bug-report-pictures');
        const show = el('button', 'btn btn-xs btn-outline', `📷 הצג תמונות (${r.pictures})`);
        show.type = 'button';
        show.onclick = async () => {
            show.disabled = true;
            const res = await callCloud('sem_admin_report_pictures', { p_token: token(), p_id: r.id });
            show.disabled = false;
            if (!Array.isArray(res.pictures)) return toast('התמונות לא נטענו. נסה שוב.', 'error');
            box.replaceChildren(...res.pictures.map((data, i) => {
                const picture = el('img', 'bug-report-picture-full');
                picture.src = data;
                picture.alt = `תמונה ${i + 1} מהדיווח`;
                return picture;
            }));
        };
        box.append(show);
        return box;
    }

    function inboxCard(r) {
        const card = el('li', 'bug-report-card');
        const who = r.user_name ? `${r.user_name}${r.user_email ? ` (${r.user_email})` : ''}` : 'ללא שם';
        const details = document.createElement('details');
        details.append(el('summary', '', 'מידע טכני'), el('pre', 'diagnostics-code-box', JSON.stringify(r.details, null, 2)));
        const actions = el('div', 'bug-report-actions');
        const action = (label, run) => {
            const button = el('button', 'btn btn-xs btn-outline', label);
            button.type = 'button';
            button.onclick = run;
            actions.append(button);
        };
        if (r.status === 'new') action('🔧 בטיפול', () => setStatus(r, 'working'));
        if (r.status === 'new' || r.status === 'working') {
            action(kindOf(r).done, () => setStatus(r, 'fixed'));
            action('📁 סגור', () => setStatus(r, 'closed'));
        } else {
            action('↩️ פתח מחדש', () => setStatus(r, 'new'));
        }
        action('📋 העתק בלי שם', async () => {
            try {
                await navigator.clipboard.writeText(reportAsText(r));
                toast('הועתק, בלי פרטי השולח', 'success');
            } catch (e) {
                toast('ההעתקה נכשלה', 'error');
            }
        });
        action('🗑️ מחק', () => setStatus(r, 'deleted'));
        const when = new Date(r.created_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
        card.append(
            el('div', 'bug-report-card-head', `${kindOf(r).label} · ${AREAS[r.area] || r.area}`),
            el('div', 'bug-report-card-meta', `${statusOf(r).replace('נשלח', 'חדש')} · ${who} · ${when}`), asWritten('p', 'bug-report-card-body', r.body)
        );
        if (r.place) card.append(asWritten('p', 'bug-report-place-text', `🎯 ${r.place}`));
        if (r.pictures) card.append(picturesOf(r));
        if (r.kind !== 'idea') card.append(details);
        card.append(actions);
        return card;
    }

    function renderInbox() {
        const list = $('bug-report-inbox-list');
        if (!inbox) {
            list.replaceChildren(el('li', '', 'הדיווחים לא נטענו. ודא שאתה מחובר לענן ופתח שוב את החלון.'));
            return;
        }
        const open = inbox.filter(r => r.status === 'new' || r.status === 'working');
        const shown = showHandled ? inbox : open;
        list.replaceChildren(...(shown.length ? shown.map(inboxCard) : [el('li', '', 'אין דיווחים פתוחים.')]));
        $('btn-bug-report-handled').textContent = showHandled ? 'הצג רק פתוחים' : `הצג גם דיווחים שטופלו (${inbox.length - open.length})`;
    }

    // ---------- phone notifications, and the key that lets GitHub fetch reports ----------
    let settings = null; // null until loaded

    async function changeSettings(action) {
        const res = await callCloud('sem_admin_report_settings', { p_token: token(), p_action: action });
        if (res.error) {
            if (action !== 'read') toast(res.error === 'unavailable' ? 'שליחת התראות לא זמינה במסד הנתונים.' : 'השינוי לא נשמר. נסה שוב.', 'error');
        } else settings = res;
        renderSettings();
    }

    function renderSettings() {
        const box = $('bug-report-settings');
        box.hidden = !settings;
        if (!settings) return;
        const row = (text, ...buttons) => {
            const item = el('div', 'bug-report-setting');
            const actions = el('div', 'bug-report-actions');
            actions.append(...buttons);
            item.append(el('p', '', text), actions);
            return item;
        };
        const button = (label, run) => {
            const b = el('button', 'btn btn-xs btn-outline', label);
            b.type = 'button';
            b.onclick = async () => { b.disabled = true; await run(); b.disabled = false; };
            return b;
        };
        const link = (label, href) => {
            const a = el('a', 'btn btn-xs btn-primary', label);
            a.href = href;
            return a;
        };
        const copy = async (text) => {
            try {
                await navigator.clipboard.writeText(text);
                toast('הועתק', 'success');
            } catch (e) {
                toast('ההעתקה נכשלה', 'error');
            }
        };
        const rows = [];
        if (settings.topic) {
            rows.push(row('התראה לטלפון על כל דיווח חדש: פעילה. כדי לקבל אותה, הירשם לערוץ ב-ntfy פעם אחת.',
                link('🔔 פתח באפליקציית ntfy', `ntfy://ntfy.sh/${settings.topic}?display=Semestero`), button('📋 העתק שם ערוץ', () => copy(settings.topic)), button('כבה', () => changeSettings('notify_off'))));
        } else rows.push(row('התראה לטלפון על כל דיווח חדש: כבויה.', button('🔔 הפעל', () => changeSettings('notify_on'))));
        if (settings.key) {
            const githubLink = () => {
                const a = link('פתח ב-GitHub', 'https://github.com/adir2368/semestero-reports/settings/secrets/actions/new');
                a.target = '_blank';
                a.rel = 'noopener';
                return a;
            };
            rows.push(row('המפתח מוצג רק עכשיו. שמור אותו ב-GitHub בשם REPORTS_KEY, ולא בצ׳אט.',
                button('📋 העתק מפתח', () => copy(settings.key)), githubLink(), button('סיימתי', () => changeSettings('read'))));
        } else if (settings.has_key) {
            rows.push(row('GitHub: כל דיווח נפתח במאגר הפרטי, בלי שם ואימייל. סגירה שם מעדכנת את הסטודנט.', button('בטל חיבור', () => changeSettings('key_off'))));
        } else rows.push(row('GitHub לא מחובר. עם מפתח, כל דיווח נפתח במאגר הפרטי, בלי שם ואימייל.', button('🔑 צור מפתח', () => changeSettings('key_new'))));
        $('bug-report-settings-rows').replaceChildren(...rows);
    }

    // ---------- the window ----------
    window.openBugReportModal = async function () {
        const modal = $('bug-report-modal');
        if (!modal) return;
        if (draft.uid !== activeUid()) draft = { uid: activeUid(), place: '', pictures: [] }; // on a shared device
        renderExtras();
        renderKind();
        $('bug-report-area').value = TAB_TO_AREA[lastWorkTab] || '';
        $('bug-report-name-row').hidden = activeUid() === 'guest';
        renderDetails();
        renderMine();
        const owner = isOwner();
        $('bug-report-inbox').hidden = !owner;
        modal.style.display = 'flex';
        modal.classList.add('active');
        modal.querySelector('.modal-body').scrollTop = 0;
        if (owner) {
            $('bug-report-inbox-list').replaceChildren(el('li', '', 'טוען דיווחים...'));
            await loadInbox();
            renderInbox();
            await changeSettings('read');
        }
        await flushWaiting();
        await refreshStatuses();
        renderMine();
    };

    window.closeBugReportModal = function () {
        const modal = $('bug-report-modal');
        if (!modal) return;
        modal.style.display = 'none';
        modal.classList.remove('active');
    };

    function rememberTab() {
        const tab = document.body.getAttribute('data-active-tab');
        if (tab && tab !== 'settings') lastWorkTab = tab;
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!$('bug-report-modal')) return;
        const area = $('bug-report-area');
        area.append(new Option('בחר...', ''), ...Object.entries(AREAS).map(([key, label]) => new Option(label, key)));
        $('btn-send-bug-report').onclick = submitReport;
        $('bug-report-attach').onchange = renderDetails;
        $('btn-bug-report-place').onclick = markPlace;
        $('btn-bug-report-place-remove').onclick = () => { draft.place = ''; renderExtras(); };
        const input = $('bug-report-picture-input');
        $('btn-bug-report-pictures').onclick = () => input.click();
        input.onchange = async () => { await addPictures(input.files); input.value = ''; };
        $('bug-report-modal').addEventListener('paste', e => { if (e.clipboardData) addPictures(e.clipboardData.files); });
        $('bug-report-kind-bug').onchange = renderKind;
        $('bug-report-kind-idea').onchange = renderKind;
        $('btn-bug-report-handled').onclick = () => { showHandled = !showHandled; renderInbox(); };
        rememberTab();
        new MutationObserver(rememberTab).observe(document.body, { attributes: true, attributeFilter: ['data-active-tab'] });
        window.addEventListener('online', flushWaiting);
        // After the start, so that opening the app stays fast.
        setTimeout(async () => {
            await flushWaiting();
            await refreshStatuses();
            if (!isOwner() || !token()) return;
            const count = await loadInbox();
            if (count) toast(`📥 דיווחים חדשים מסטודנטים: ${count}`, 'info', { action: { text: 'פתח', run: () => window.openBugReportModal() } });
        }, 8000);
    });
})(window);

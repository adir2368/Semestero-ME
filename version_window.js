// The green "new version" banner, and the window that says what changed.
// The window opens only on a tap: on the banner's words, or on the version number. The banner also has its own update button.
// The texts come from the changelog in index.html (.whats-new-list), so a release writes them once. For a newer version they are read
// from the site, because the page that is open only knows its own changes. One sentence is one line in the window: a sentence that
// starts with "תוקן" goes under "תוקן", and a short start that ends with a colon is shown in bold.
(function() {
    const SITE = 'https://semestero.me/Semestero-ME/';
    const WINDOWS_DOWNLOAD = 'https://github.com/adir2368/Semestero-ME/releases/latest/download/Semestero-ME-Windows-x64.zip';
    const NEWEST_RELEASE = 'https://api.github.com/repos/adir2368/Semestero-ME/releases/latest';
    const LOAD_LIMIT_MS = 8000, LONGEST_TITLE = 40, FILES_CHECK_MS = 90000;
    const el = id => document.getElementById(id);
    const isDesktopApp = () => Boolean(window.electronAPI || /Electron/.test(navigator.userAgent));
    const isPartOfTheApp = () => isDesktopApp() || Boolean(window.Capacitor) || !/^https?:$/.test(location.protocol);

    const newer = (a, b) => {
        const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
        for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
        return false;
    };

    // ---- What changed ----
    // Every version in the changelog of a page, as { version, text }
    function readChangelog(page) {
        return [...page.querySelectorAll('.whats-new-list > li, #older-versions-list li')].map(li => {
            const start = li.querySelector('strong'), version = start && /^\s*v?(\d+\.\d+\.\d+)/.exec(start.textContent);
            return version && { version: version[1], text: li.textContent.replace(start.textContent, '').replace(/\s+/g, ' ').trim() };
        }).filter(Boolean);
    }

    function sortChanges(entries) {
        const added = [], fixed = [];
        entries.forEach(e => (e.text.match(/.+?[.!?](?=\s|$)|.+$/g) || []).map(s => s.trim()).filter(Boolean).forEach(sentence => {
            if (/^תוק(ן|נה|נו)[:\s]/.test(sentence)) fixed.push(sentence.replace(/^תוק(ן|נה|נו):\s*/, ''));
            else added.push(sentence);
        }));
        return { added, fixed };
    }

    async function readFromSite() {
        const stop = new AbortController(), timer = setTimeout(() => stop.abort(), LOAD_LIMIT_MS);
        try {
            // sw.js leaves addresses with version_notes alone, so this page never replaces the saved one
            const answer = await fetch(`${isPartOfTheApp() ? SITE : './'}index.html?version_notes=${Date.now()}`, { cache: 'no-store', signal: stop.signal });
            if (!answer.ok) throw new Error('HTTP ' + answer.status);
            return readChangelog(new DOMParser().parseFromString(await answer.text(), 'text/html'));
        } finally { clearTimeout(timer); }
    }

    function changeLine(sentence) {
        const li = document.createElement('li'), colon = sentence.indexOf(': ');
        if (colon > 0 && colon <= LONGEST_TITLE) {
            const title = document.createElement('strong');
            title.textContent = sentence.slice(0, colon); li.append(title, sentence.slice(colon));
        } else li.textContent = sentence;
        return li;
    }

    function showMessage(text) {
        const p = document.createElement('p');
        p.className = 'version-notes-message'; p.textContent = text; el('update-modal-notes').replaceChildren(p);
    }

    function showChanges(entries) {
        const { added, fixed } = sortChanges(entries), parts = [];
        [['חדש', added], ['תוקן', fixed]].forEach(([name, sentences]) => {
            if (!sentences.length) return;
            const h = document.createElement('h3'), ul = document.createElement('ul');
            h.textContent = name; ul.append(...sentences.map(changeLine)); parts.push(h, ul);
        });
        el('update-modal-notes').replaceChildren(...parts); el('update-modal-notes').scrollTop = 0;
    }

    // ---- "The files are still being made" ----
    // The site goes live some minutes before the files of the same version. A release appears only when all its files are in it, so
    // the newest release says which version can be downloaded. The note is a line inside a window that offers a file. It never opens
    // anything, it checks only while that window is open, and it disappears by itself. When GitHub doesn't answer, there is no note.
    let readyVersion = null;
    async function filesAreReady(version) {
        if (readyVersion && !newer(version, readyVersion)) return true;
        const stop = new AbortController(), timer = setTimeout(() => stop.abort(), LOAD_LIMIT_MS);
        try {
            const answer = await fetch(NEWEST_RELEASE, { cache: 'no-store', signal: stop.signal });
            const tag = answer.ok && /\d+\.\d+\.\d+/.exec((await answer.json()).tag_name);
            if (!tag) return true;
            readyVersion = tag[0];
            return !newer(version, readyVersion);
        } catch (e) { return true; } finally { clearTimeout(timer); }
    }

    // onChange(ready) is called after every check
    async function noteFiles(noteId, version, isStillOpen, onChange = () => {}) {
        const note = el(noteId), check = note.filesCheck = {}; // a later call for the same note replaces this one
        note.hidden = true;
        while (isStillOpen() && note.filesCheck === check) {
            const ready = await filesAreReady(version);
            if (!isStillOpen() || note.filesCheck !== check) return;
            if (!ready) note.textContent = `הקבצים של גרסה ${version} עדיין בהכנה, בדרך כלל עד רבע שעה. בינתיים האפליקציה עובדת כרגיל.`;
            note.hidden = ready; onChange(ready);
            if (ready) return;
            await new Promise(done => setTimeout(done, FILES_CHECK_MS));
        }
    }

    // ---- The window ----
    let focusBefore = null, opening = 0, offered = null;
    const isOpen = () => Boolean(el('version-update-modal') && el('version-update-modal').classList.contains('active'));

    function open(title, underTitle) {
        el('update-modal-title').textContent = title; el('update-modal-current-text').textContent = underTitle;
        el('btn-force-refresh-app').hidden = !offered;
        el('btn-force-refresh-app').textContent = isDesktopApp() ? 'הורדת הגרסה החדשה' : 'עדכון עכשיו';
        el('btn-force-refresh-app').disabled = false;
        el('btn-later-update').textContent = offered ? 'לא עכשיו' : 'סגירה';
        if (!isOpen()) focusBefore = document.activeElement;
        const modal = el('version-update-modal');
        modal.style.display = 'flex'; modal.classList.add('active');
        el('update-modal-title').focus({ preventScroll: true });
        // Only the computer app gets a new version from a file. Before the file is ready, its button would download the old version again.
        el('update-files-note').hidden = true;
        if (offered && isDesktopApp()) noteFiles('update-files-note', offered, isOpen, ready => { el('btn-force-refresh-app').disabled = !ready; });
    }

    function close() {
        if (!isOpen()) return;
        opening++; const modal = el('version-update-modal');
        modal.style.display = 'none'; modal.classList.remove('active');
        if (focusBefore && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
    }

    async function showNew(version, current) {
        const mine = ++opening; offered = version;
        open(`גרסה ${version} זמינה`, `אצלך מותקנת ${current}`);
        showMessage('טוען את רשימת השינויים…');
        let entries = [];
        try { entries = (await readFromSite()).filter(e => newer(e.version, current) && !newer(e.version, version)); }
        catch (e) { console.warn('[VersionWindow] The list of changes did not load:', e); }
        if (mine !== opening) return; // closed, or opened again, in the meantime
        if (entries.length) showChanges(entries);
        else showMessage('רשימת השינויים לא נטענה. אפשר לעדכן גם בלעדיה.');
    }

    function showInstalled(current) {
        opening++; offered = null;
        // In the Android app, also the version of the installed file: it changes only when a new file is installed
        const file = window.SemesteroWidgetBridge ? ` · קובץ ההתקנה: ${window.getInstalledApkVersion() || 'ישן, לא מדווח גרסה'}` : '';
        open('הגרסה שלך מעודכנת', `מותקנת ${current}${file}`);
        const entry = readChangelog(document).find(e => e.version === current);
        if (entry) showChanges([entry]); else showMessage('אין פירוט לגרסה הזאת.');
    }

    function update() {
        if (isDesktopApp()) window.openExternalUrlOrBrowser(WINDOWS_DOWNLOAD);
        else window.forceAppUpdate();
    }

    // ---- The banner ----
    const bannerKey = version => `dismissed_apk_banner_${version}`;
    const wasDismissed = version => { try { return Boolean(sessionStorage.getItem(bannerKey(version))); } catch (e) { return false; } };
    function dismissBanner(version) {
        try { sessionStorage.setItem(bannerKey(version), 'true'); } catch (e) {}
        hideBanner();
    }
    const pageMoved = () => window.dispatchEvent(new Event('resize')); // the large reader measures where it starts
    function hideBanner() { const b = el('mobile-apk-update-pill'); if (b) { b.remove(); pageMoved(); } }

    // text: the first line. onDetails: adds "מה השתנה?". button: { id, label, onTap }
    function showBanner({ version, text, onDetails, button }) {
        if (window.RequiredInstall && typeof window.RequiredInstall.isOpen === 'function' && window.RequiredInstall.isOpen()) return;
        const shown = el('mobile-apk-update-pill');
        if (wasDismissed(version) || (shown && shown.dataset.version === version)) return;
        hideBanner();
        const make = (tag, props, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
        const title = make('span', { className: 'update-banner-title', textContent: text });
        const words = onDetails
            ? make('button', { type: 'button', id: 'mobile-update-details', className: 'update-banner-words', onclick: onDetails }, title, make('span', { className: 'update-banner-more', textContent: 'מה השתנה?' }))
            : make('div', { className: 'update-banner-words' }, title);
        const banner = make('div', { id: 'mobile-apk-update-pill' }, words,
            make('button', { type: 'button', id: button.id, className: 'update-banner-go', textContent: button.label, onclick: button.onTap }),
            make('button', { type: 'button', className: 'update-banner-close', textContent: '✕', onclick: () => dismissBanner(version) }));
        banner.dataset.version = version; banner.lastChild.setAttribute('aria-label', 'סגירת ההודעה');
        banner.setAttribute('role', 'region'); banner.setAttribute('aria-label', 'עדכון גרסה');
        document.querySelector('.hud-container').prepend(banner); // part of the page, so it pushes the page down and covers nothing
        pageMoved();
    }

    function offerNew(version, current) {
        showBanner({ version, text: `גרסה ${version} זמינה`, onDetails: () => showNew(version, current), button: { id: 'mobile-update-now', label: 'עדכון עכשיו', onTap: () => window.forceAppUpdate() } });
    }

    function start() {
        const modal = el('version-update-modal');
        if (!modal) return;
        el('btn-close-version-update-modal').addEventListener('click', close);
        el('btn-later-update').addEventListener('click', () => { if (offered) dismissBanner(offered); close(); });
        el('btn-force-refresh-app').addEventListener('click', update);
        modal.addEventListener('click', e => { if (e.target === modal) close(); });
    }

    window.VersionWindow = { showNew, showInstalled, close, offerNew, showBanner, hideBanner, noteFiles, readChangelog, sortChanges };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

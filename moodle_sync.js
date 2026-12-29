/**
 * Atlas ME - Moodle Live Calendar & Tasks Dynamic Synchronization Engine
 * Replicates the robust calendar export & parsing mechanism of Technion++
 * 
 * Supports:
 * - Live dynamic Technion Moodle iCal URL feeds (export_execute.php)
 * - Automatic URL Sanitization (strips accidental double-pastes and webcal:// prefixes)
 * - Zero-CORS Native Electron IPC Bridge (direct connection from desktop app)
 * - Transparent browser fallback with 1-click download & instant drop-import
 * - Automatic deadline extension & postponement updates
 * - Task preservation (never un-completes user-finished tasks)
 * - Offline / Manual .ics calendar file drop
 * - Background auto-sync on app boot
 */

(function (global) {
    'use strict';

    const MoodleSync = {
        config: {
            url: '',
            autoSync: true,
            lastSyncTimestamp: null,
            lastSyncCount: 0
        },

        init() {
            this.loadConfig();
            this.bindUI();
            this.syncCompletedTasksFromState();
            this.setupAutoSyncListeners();
            
            // Background auto-sync on app launch if URL is configured
            if (this.config.url && this.config.autoSync !== false) {
                const startupTimer = setTimeout(() => {
                    this.triggerThrottledAutoSync('startup');
                }, 2500);
                if (startupTimer && typeof startupTimer.unref === 'function') startupTimer.unref();
            }
        },

        escapeHtml(str) {
            return String(str == null ? '' : str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        },

        setupAutoSyncListeners() {
            if (this._listenersAttached) return;
            this._listenersAttached = true;

            // Visibility change (when switching back to Semestero tab)
            if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        this.triggerThrottledAutoSync('visibility');
                    }
                });
            }

            // Window focus
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('focus', () => {
                    this.triggerThrottledAutoSync('focus');
                });
            }

            // 15-minute background interval
            if (typeof setInterval === 'function') {
                const autoSyncTimer = setInterval(() => {
                    this.triggerThrottledAutoSync('interval');
                }, 15 * 60 * 1000);
                if (autoSyncTimer && typeof autoSyncTimer.unref === 'function') {
                    autoSyncTimer.unref();
                }
            }
        },

        _recordAttempt(rawUrl) {
            const cleanUrl = this.sanitizeUrl(rawUrl);
            if (!cleanUrl) return;
            if (!this._lastAttemptByUrl) this._lastAttemptByUrl = Object.create(null);
            if (this._lastAttemptedUrl && this._lastAttemptedUrl !== cleanUrl) {
                delete this._lastAttemptByUrl[this._lastAttemptedUrl];
            }
            this._lastAttemptedUrl = cleanUrl;
            this._lastAttemptByUrl[cleanUrl] = Date.now();
        },

        triggerThrottledAutoSync(reason = 'auto', force = false) {
            if (!this.config.url) this.loadConfig();
            const cleanUrl = this.sanitizeUrl(this.config.url);
            if (!cleanUrl || this.config.autoSync === false) return Promise.resolve(null);
            if (this._activeSyncPromise && this._activeSyncUrl === cleanUrl) {
                return this._activeSyncPromise;
            }
            if (!this._lastAttemptByUrl) this._lastAttemptByUrl = Object.create(null);
            const isOpeningReason = (
                reason === 'startup' ||
                reason === 'auth_ready' ||
                reason === 'app_init'
            );
            const now = Date.now();
            const last = this._lastAttemptByUrl[cleanUrl] || 0;
            // One automatic sync per app opening per calendar link:
            // 'app_init', 'startup' and 'auth_ready' must not each download.
            if (isOpeningReason && last > 0) return Promise.resolve(null);
            const bypassThrottle = Boolean(force && !isOpeningReason);
            // Throttle passive background triggers to once every 2 minutes per link, also when the last attempt failed.
            if (!bypassThrottle && last > 0 && now - last < 2 * 60 * 1000) return Promise.resolve(null);

            console.log(`[MoodleSync] Triggering background auto-sync (reason: ${reason}, bypass: ${bypassThrottle})...`);
            this._recordAttempt(cleanUrl);
            this._activeSyncUrl = cleanUrl;
            const p = Promise.resolve(this.sync({ isSilent: true })).catch(err => {
                console.log(`[MoodleSync] Background auto-sync quiet catch (${reason}):`, err.message);
                return null;
            }).finally(() => {
                this._recordAttempt(cleanUrl);
                if (this._activeSyncPromise === p) {
                    this._activeSyncPromise = null;
                }
            });
            this._activeSyncPromise = p;
            return p;
        },

        getStorageKey() {
            let activeUserId = 'guest';
            if (window.AuthSync && typeof window.AuthSync.getActiveUser === 'function') {
                const user = window.AuthSync.getActiveUser();
                if (user && user.id) activeUserId = user.id;
            }
            return `atlas_me_moodle_sync_${activeUserId}`;
        },

        /**
         * Sanitizes Moodle export URLs, handling accidental double-pastes,
         * webcal:// schemes, and trailing parameters.
         */
        sanitizeUrl(url) {
            if (!url || typeof url !== 'string') return '';
            // Some apps copy the link with every & written as &amp;, and Moodle then rejects it
            let cleaned = url.trim().replace(/&amp;/gi, '&');
            if (cleaned.startsWith('webcal://')) {
                cleaned = 'https://' + cleaned.substring(9);
            }
            // Cut off accidental double paste (e.g. ...customhttps://moodle25...)
            const secondHttp = cleaned.indexOf('http', 8);
            if (secondHttp !== -1) {
                cleaned = cleaned.substring(0, secondHttp);
            }
            // Extract the first valid URL
            const match = cleaned.match(/https?:\/\/[^\s"'<>]+/i);
            if (match) {
                cleaned = match[0];
            }
            return cleaned.replace(/[&?]+$/, '');
        },

        // Says what is wrong with a pasted calendar link. It only advises: the sync button still works.
        checkCalendarUrl(raw) {
            const text = String(raw || '').trim();
            if (!text) return { state: 'empty', message: '' };
            const bad = message => ({ state: 'bad', message });
            let url;
            try { url = new URL(this.sanitizeUrl(text)); } catch (e) { url = null; }
            if (!url || !/^https?:$/.test(url.protocol)) return bad('זה לא נראה כמו קישור. הקישור מתחיל ב-https://moodle');
            if (!/^moodle\d*\.technion\.ac\.il$/i.test(url.hostname)) return bad('הקישור הזה לא מהמודל של הטכניון.');
            if (!/\/calendar\/export_execute\.php$/i.test(url.pathname)) {
                return bad('זה קישור לדף במודל, לא ליומן עצמו. בדף הייצוא לחץ על "השג את כתובת ה-URL של לוח השנה" והעתק את הקישור שמופיע.');
            }
            if (!url.searchParams.get('userid') || !url.searchParams.get('authtoken')) return bad('חסר חלק מהקישור. העתק אותו שוב מהמודל, עד הסוף.');
            return { state: 'good', message: '✓ הקישור נראה תקין' };
        },

        showUrlCheck(input) {
            const result = this.checkCalendarUrl(input.value), id = input.id + '-check';
            let hint = document.getElementById(id);
            if (!hint) {
                if (result.state === 'empty') return;
                hint = document.createElement('div');
                hint.id = id;
                hint.className = 'moodle-url-check';
                hint.setAttribute('role', 'status');
                const row = input.parentElement;
                (getComputedStyle(row).display === 'flex' && getComputedStyle(row).flexDirection === 'row' ? row : input).after(hint);
                input.setAttribute('aria-describedby', id);
            }
            hint.dataset.state = result.state;
            hint.textContent = result.message;
            if (result.state === 'bad') input.setAttribute('aria-invalid', 'true');
            else input.removeAttribute('aria-invalid');
        },

        // The account window builds its field each time it opens, so the listener sits on the page
        bindUrlCheck() {
            const fields = ['modal-moodle-calendar-url', 'integrations-moodle-url', 'setting-moodle-calendar-url'];
            let timer = null;
            document.addEventListener('input', (e) => {
                const input = e.target;
                if (!input || !fields.includes(input.id)) return;
                clearTimeout(timer);
                // Good news shows at once. A fault waits for a pause, so it doesn't flash while someone types.
                if (this.checkCalendarUrl(input.value).state !== 'bad') this.showUrlCheck(input);
                else timer = setTimeout(() => this.showUrlCheck(input), 500);
            });
        },

        loadConfig() {
            try {
                const storageKey = this.getStorageKey();
                const isGuest = storageKey.endsWith('_guest');
                const activeUserId = storageKey.replace(/^atlas_me_moodle_sync_/, '');
                const raw = localStorage.getItem(storageKey);
                let parsedUrlMissing = false;
                if (raw) {
                    const parsed = JSON.parse(raw);
                    this.config = Object.assign(this.config, parsed);
                    parsedUrlMissing = !(parsed && typeof parsed.url === 'string' && parsed.url.trim().length > 0);
                } else {
                    this.config.url = '';
                }

                // Recover URL when config was saved empty before AuthSync/gameState initialized
                if (!this.config.url) {
                    const isAdirUser = !isGuest && (
                        (typeof window.AuthSync !== 'undefined' && typeof window.AuthSync.isAdirActive === 'function' && window.AuthSync.isAdirActive()) ||
                        (typeof window.PRELOADED_USER_STATE !== 'undefined' && window.PRELOADED_USER_STATE &&
                            window.gameState && window.gameState.ownerEmail &&
                            window.gameState.ownerEmail === window.PRELOADED_USER_STATE.ownerEmail)
                    );
                    const candidates = [
                        window.gameState && window.gameState.moodleCalendarUrl,
                        localStorage.getItem(`ast_moodle_calendar_url_${activeUserId}`),
                        (!isGuest ? localStorage.getItem('ast_moodle_calendar_url') : ''),
                        (isAdirUser && typeof window.PRELOADED_USER_STATE !== 'undefined' && window.PRELOADED_USER_STATE)
                            ? window.PRELOADED_USER_STATE.moodleCalendarUrl
                            : ''
                    ];
                    const recoveredUrl = candidates.find(u => typeof u === 'string' && u.trim().length > 0);
                    if (recoveredUrl) {
                        this.config.url = recoveredUrl;
                    }
                }

                // Sanitize URL if present; never fall back to any hardcoded personal feed for guests/other users
                if (this.config.url) {
                    this.config.url = this.sanitizeUrl(this.config.url);
                    if (this.config.url && (!raw || parsedUrlMissing)) {
                        this.saveConfig();
                    }
                } else {
                    this.config.url = '';
                }
                this._lastSavedCleanUrl = this.sanitizeUrl(this.config.url);
            } catch (e) {
                console.warn('[MoodleSync] Error loading config:', e);
            }
        },

        saveConfig() {
            try {
                const cleanSaved = this.sanitizeUrl(this.config.url);
                if (cleanSaved && this._lastSavedCleanUrl && cleanSaved !== this._lastSavedCleanUrl && this._lastAttemptByUrl) {
                    delete this._lastAttemptByUrl[this._lastSavedCleanUrl];
                    delete this._lastAttemptByUrl[cleanSaved];
                }
                if (cleanSaved) this._lastSavedCleanUrl = cleanSaved;
                localStorage.setItem(this.getStorageKey(), JSON.stringify(this.config));
                if (window.gameState) {
                    window.gameState.moodleCalendarUrl = this.config.url;
                }
            } catch (e) {
                console.warn('[MoodleSync] Error saving config:', e);
            }
        },

        bindUI() {
            this.bindUrlCheck();
            // Modal elements
            const modalUrlInput = document.getElementById('modal-moodle-calendar-url');
            const modalAutoSyncCheck = document.getElementById('modal-moodle-auto-sync-toggle');
            const modalSyncBtn = document.getElementById('modal-btn-moodle-sync');
            const modalMockBtn = document.getElementById('modal-btn-moodle-mock');
            const modalFileInput = document.getElementById('modal-moodle-ics-file-input');
            const modalOverlay = document.getElementById('moodle-sync-modal');

            const syncAllInputs = (val) => {
                if (modalUrlInput) modalUrlInput.value = val;
                const settingInput = document.getElementById('setting-moodle-calendar-url');
                if (settingInput) settingInput.value = val;
            };

            const handleUrlInput = (inputEl) => {
                if (!inputEl) return;
                const rawVal = inputEl.value;
                const cleaned = this.sanitizeUrl(rawVal);
                if (cleaned !== rawVal && rawVal.includes('http') && rawVal.length > cleaned.length) {
                    inputEl.value = cleaned;
                }
                this.config.url = cleaned || rawVal.trim();
                syncAllInputs(this.config.url);
                this.saveConfig();
            };

            if (modalUrlInput) {
                modalUrlInput.value = this.config.url || '';
                modalUrlInput.addEventListener('input', () => handleUrlInput(modalUrlInput));
            }

            if (modalAutoSyncCheck) {
                modalAutoSyncCheck.checked = this.config.autoSync !== false;
                modalAutoSyncCheck.addEventListener('change', () => {
                    this.config.autoSync = modalAutoSyncCheck.checked;
                    this.saveConfig();
                });
            }

            const handleFile = (e) => {
                const file = e.target.files && e.target.files[0];
                if (file) {
                    this.importFromFile(file);
                    e.target.value = '';
                }
            };

            if (modalFileInput) modalFileInput.addEventListener('change', handleFile);

            const triggerSyncAction = () => {
                const inputVal = (modalUrlInput && modalUrlInput.value.trim()) || this.config.url;
                const cleaned = this.sanitizeUrl(inputVal);
                if (cleaned) {
                    this.config.url = cleaned;
                    syncAllInputs(cleaned);
                    this.saveConfig();
                    this.sync({ isSilent: false });
                } else {
                    const modal = document.getElementById('moodle-sync-modal');
                    const isModalOpen = modal && (modal.style.display === 'flex' || modal.classList.contains('active'));
                    if (!isModalOpen) {
                        this.openModal();
                    }
                    this.setStatus('⚠️ אינך מחובר למודל הטכניון! נא להזין קישור לוח שנה כדי לסנכרן.', 'error');
                    if (typeof showHudToast === 'function') {
                        showHudToast('⚠️ אינך מחובר למודל הטכניון! נא להזין קישור לוח שנה תחילה.', 'warning');
                    } else if (typeof showToastNotification === 'function') {
                        showToastNotification('⚠️ אינך מחובר למודל הטכניון! נא להזין קישור לוח שנה תחילה.', 'warning');
                    }
                    if (modalUrlInput) modalUrlInput.focus();
                }
            };

            if (modalSyncBtn) modalSyncBtn.addEventListener('click', triggerSyncAction);
            if (modalMockBtn) modalMockBtn.addEventListener('click', () => this.runMockSync());

            // Initialize status display based on actual connection state
            if (this.config.url) {
                this.setStatus('🟢 מחובר למודל הטכניון (קישור מוגדר)', 'success');
            } else {
                this.setStatus('⚪ מודל אינו מחובר — הדבק קישור יומן כדי לסנכרן', 'info');
            }

            if (modalOverlay) {
                modalOverlay.addEventListener('click', (e) => {
                    if (e.target === modalOverlay) this.closeModal();
                });
            }

            // Global Drag & Drop for .ics calendar files onto modal or window
            window.addEventListener('dragover', (e) => {
                e.preventDefault();
            });

            window.addEventListener('drop', (e) => {
                e.preventDefault();
                if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    const file = e.dataTransfer.files[0];
                    if (file.name.toLowerCase().endsWith('.ics') || (file.type && file.type.includes('calendar'))) {
                        console.log('[MoodleSync] .ics file dropped:', file.name);
                        this.importFromFile(file);
                    }
                }
            });
        },

        openModal() {
            const modal = document.getElementById('moodle-sync-modal');
            if (modal) {
                modal.classList.add('active');
                modal.style.display = 'flex';
                const modalUrlInput = document.getElementById('modal-moodle-calendar-url');
                if (modalUrlInput) {
                    modalUrlInput.value = this.config.url || '';
                    this.showUrlCheck(modalUrlInput);
                    setTimeout(() => modalUrlInput.focus(), 150);
                }
                if (this.config.url) {
                    this.setStatus('🟢 מחובר למודל הטכניון (קישור מוגדר)', 'success');
                } else {
                    this.setStatus('⚪ מודל אינו מחובר — הדבק קישור יומן מודל כדי לסנכרן', 'info');
                }
            }
        },

        closeModal() {
            const modal = document.getElementById('moodle-sync-modal');
            if (modal) {
                modal.classList.remove('active');
                modal.style.display = 'none';
            }
        },

        setStatus(message, type = 'info') {
            const modalStatusDiv = document.getElementById('modal-moodle-sync-status');

            let color = 'var(--text-muted)';
            if (type === 'success') color = 'var(--color-mastered, #10b981)';
            if (type === 'error') color = '#ef4444';
            if (type === 'working') color = 'var(--accent-blue, #38bdf8)';

            if (modalStatusDiv) {
                modalStatusDiv.style.color = color;
                modalStatusDiv.innerHTML = message;
            }
        },

        /**
         * Fetches iCal feed:
         * 1. Native Electron IPC bridge (zero CORS restrictions, direct HTTPS to Technion)
         * 2. Direct web fetch
         * 3. Handles browser CORS restriction with informative guidance
         */
        async fetchIcsFeed(targetUrl) {
            const cleanUrl = this.sanitizeUrl(targetUrl);
            if (!cleanUrl) {
                throw new Error('כתובת ה-URL של המודל אינה תקינה.');
            }

            // Method 1: Native Electron Bridge (100% reliable on Desktop, zero CORS restrictions)
            if (window.electronAPI && typeof window.electronAPI.fetchMoodleFeed === 'function') {
                console.log('[MoodleSync] Fetching via Electron native IPC bridge:', cleanUrl);
                const res = await window.electronAPI.fetchMoodleFeed(cleanUrl);
                if (res && res.success && res.data && res.data.includes('BEGIN:VCALENDAR')) {
                    return res.data;
                }
                if (res && !res.success) {
                    console.warn('[MoodleSync] Electron native fetch error:', res.error);
                    throw new Error(res.error || 'שגיאת התחברות ב-Electron');
                }
            }

            const EXPIRED_LINK_MSG = 'אימות שגוי מול מודל (טוקן פג תוקף). הפק קישור חדש במודל.';

            // Method 1b: Capacitor Native HTTP Plugin (non-blocking background download on Android/iOS)
            const cap = window.Capacitor;
            const httpPlugin = cap && (
                (typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) ||
                (cap.Plugins && cap.Plugins.CapacitorHttp) ||
                (cap.CapacitorHttp) ||
                (typeof cap.getPlatform === 'function' && (cap.getPlatform() === 'android' || cap.getPlatform() === 'ios'))
            ) ? ((cap.Plugins && cap.Plugins.CapacitorHttp) || cap.CapacitorHttp) : null;

            if (httpPlugin && typeof httpPlugin.get === 'function') {
                console.log('[MoodleSync] Fetching via Capacitor native HTTP plugin (zero CORS)...');
                let response;
                try {
                    response = await httpPlugin.get({
                        url: cleanUrl,
                        headers: {
                            'Accept': 'text/calendar, text/plain, */*'
                        },
                        connectTimeout: 15000,
                        readTimeout: 20000
                    });
                } catch (capErr) {
                    const msg = String((capErr && capErr.message) || capErr || '');
                    if (/\b(401|403)\b|Invalid authentication/i.test(msg)) {
                        throw new Error(EXPIRED_LINK_MSG);
                    }
                    throw (capErr instanceof Error) ? capErr : new Error(msg || 'שגיאת התחברות למודל');
                }
                const status = response && Number(response.status);
                const data = response && response.data;
                if (status === 401 || status === 403 || (typeof data === 'string' && data.includes('Invalid authentication'))) {
                    throw new Error(EXPIRED_LINK_MSG);
                }
                if (typeof data === 'string' && data.includes('BEGIN:VCALENDAR') && (!status || (status >= 200 && status < 300))) {
                    console.log('[MoodleSync] CapacitorHttp fetch succeeded! Length:', data.length);
                    return data;
                }
                throw new Error(status ? `HTTP ${status}` : 'תגובת מודל לא תקינה');
            }

            // Method 1c: Legacy Android Native Phone App Bridge (used only when CapacitorHttp plugin does not exist)
            if (window.SemesteroWidgetBridge && typeof window.SemesteroWidgetBridge.fetchMoodleIcs === 'function') {
                console.log('[MoodleSync] Fetching via Android native SemesteroWidgetBridge on phone:', cleanUrl);
                const icsData = window.SemesteroWidgetBridge.fetchMoodleIcs(cleanUrl);
                if (icsData && icsData.includes('BEGIN:VCALENDAR')) {
                    console.log('[MoodleSync] Android native bridge fetch succeeded! Length:', icsData.length);
                    return icsData;
                }
                if (icsData && (icsData.includes('Invalid authentication') || (icsData.startsWith('ERROR:') && (icsData.includes('401') || icsData.includes('403'))))) {
                    throw new Error(EXPIRED_LINK_MSG);
                }
                if (icsData && icsData.startsWith('ERROR:')) {
                    console.warn('[MoodleSync] Android bridge returned error:', icsData);
                    throw new Error(icsData);
                }
                throw new Error('תגובת מודל לא תקינה');
            }

            // Method 1.5: Same-origin local dev server proxy (/api/moodle-ics)
            if (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol)) {
                const host = window.location.hostname || '';
                const isLocalServer = host === 'localhost' || host === '127.0.0.1' || host === '::1' || /^(10\.|192\.168\.|100\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
                if (isLocalServer) {
                    try {
                        const localProxyUrl = `/api/moodle-ics?url=${encodeURIComponent(cleanUrl)}`;
                        console.log('[MoodleSync] Attempting local dev server proxy:', localProxyUrl);
                        const fetchFn = (typeof window.fetchWithTimeoutAndDedup === 'function') ? window.fetchWithTimeoutAndDedup : fetch;
                        const resp = await fetchFn(localProxyUrl, {
                            headers: { 'Accept': 'text/calendar, text/plain, */*' }
                        }, 10000);
                        if (resp && resp.ok) {
                            const text = await resp.text();
                            if (text && text.includes('BEGIN:VCALENDAR')) {
                                console.log('[MoodleSync] Local dev server proxy fetch successful.');
                                return text;
                            }
                        }
                    } catch (e) {
                        console.warn('[MoodleSync] Local dev server proxy failed:', e.message);
                    }
                }
            }

            // Method 2: Direct Fetch (works in Electron without bridge if webSecurity is false, or in browser if allowed)
            try {
                console.log('[MoodleSync] Attempting direct fetch with timeout & dedup:', cleanUrl);
                const fetchFn = (typeof window !== 'undefined' && window.fetchWithTimeoutAndDedup) ? window.fetchWithTimeoutAndDedup : fetch;
                const resp = await fetchFn(cleanUrl, {
                    headers: { 'Accept': 'text/calendar, text/plain, */*' }
                }, 8000);
                if (resp.ok) {
                    const text = await resp.text();
                    if (text && text.includes('BEGIN:VCALENDAR')) {
                        return text;
                    }
                    if (text && text.includes('Invalid authentication')) {
                        throw new Error('אימות שגוי מול מודל (טוקן פג תוקף). הפק קישור חדש במודל.');
                    }
                }
            } catch (err) {
                console.warn('[MoodleSync] Direct fetch failed (likely browser CORS):', err);
            }

            // If we reached here, browser CORS blocked direct access
            const corsError = new Error('CORS_RESTRICTION');
            corsError.cleanUrl = cleanUrl;
            throw corsError;
        },

        /**
         * Cleans Moodle assignment summary text
         * e.g. "יש להגיש את 'ערעורים - מועד ב''" -> "ערעורים - מועד ב'"
         */
        cleanTaskSummary(rawSummary) {
            let clean = (rawSummary || '').trim()
                .replace(/\\,/g, ',')
                .replace(/\\;/g, ';')
                .replace(/\\n/gi, ' ')
                .replace(/\\\\/g, '\\')
                .replace(/&amp;/g, '&')
                .replace(/&quot;/g, '"')
                .replace(/&#0*39;|&apos;/g, "'")
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/\s+/g, ' ')
                .trim();
            const prefixMatch = clean.match(/^יש להגיש את\s+['"״](.+?)['"״]$/);
            if (prefixMatch) {
                return prefixMatch[1].trim();
            }
            clean = clean.replace(/^(יש להגיש את|תאריך הגשה:?|מועד הגשה:?|תאריך סגירה:?)\s*/i, '').trim();
            return clean;
        },

        /**
         * Normalizes task title for robust duplicate detection and matching across edits.
         * Preserves explicit user clones "(העתק)".
         */
        normalizeTaskTitle(title, courseName) {
            if (!title) return '';
            let t = String(title).trim().toLowerCase();
            if (courseName) {
                const cClean = String(courseName).trim().toLowerCase().replace(/[\s\-_:.,()״'"׳]+/g, ' ');
                t = t.replace(cClean, ' ');
            }
            // Remove Moodle boilerplate
            t = t.replace(/^יש להגיש את\s*['"״׳]?/i, '');
            t = t.replace(/['"״׳]$/, '');
            // Remove generic prefixes
            t = t.replace(/^(מטלת בית|תרגיל בית|תרגיל|מטלה|שיעורי בית|hw|assignment|task|דו"ח|דוח מעבדה|דוח|מבחן|בחינה)\s*[:#-]?\s*/i, '');
            // Remove update/extension notes that professors append
            t = t.replace(/\(בונוס.*?\)/g, '');
            t = t.replace(/\(הארכה.*?\)/g, '');
            t = t.replace(/\(מתוקן.*?\)/g, '');
            t = t.replace(/\(הגשה.*?\)/g, '');
            // Strip punctuation and extra spaces
            t = t.replace(/[\s\-_:.,()״'"׳]+/g, ' ').trim();
            return t;
        },

        /**
         * Computes canonical category + sequence token (e.g. 'hw_1', 'lab_2', 'quiz_1', 'exam_a')
         * for high-accuracy deduplication between manual and Moodle tasks.
         */
        getCanonicalTaskToken(title, courseName) {
            if (!title) return '';
            let t = String(title).trim().toLowerCase();

            // 1. Remove course name / code if present in title
            if (courseName) {
                const cClean = String(courseName).trim().toLowerCase().replace(/[\s\-_:.,()״'"׳]+/g, ' ');
                t = t.replace(cClean, ' ');
            }

            // 2. Remove Moodle wrapping boilerplate
            t = t.replace(/^יש להגיש את\s*['"״׳]?/i, '');
            t = t.replace(/['"״׳]$/, '');
            t = t.replace(/^(תאריך הגשה|מועד הגשה)\s*[:#-]?\s*/i, '');

            // 3. Remove update/extension/bonus/status parentheticals and brackets
            t = t.replace(/\((בונוס|הארכה|מתוקן|הגשה|סופי|חובה|רשות|עדכון).*?\)/gi, '');
            t = t.replace(/\[(בונוס|הארכה|מתוקן|הגשה|סופי|חובה|רשות|עדכון).*?\]/gi, '');

            // 4. Remove common trailing suffixes like "- הגשה", "הגשה סופית", etc.
            t = t.replace(/[-–—]?\s*(הגשה סופית|הגשה|הגשת מטלה|הגשת תרגיל|submission|final submission)\s*$/i, '');

            // 5. Remove "הגשת" at start
            t = t.replace(/^הגשת\s+/i, '');

            // 6. Detect exam moed tokens
            const exam = window.isMidtermTask({ title: t }) ? 'midterm' : 'exam'; // "בוחן מועד א" is not the final
            if (/מועד\s*[אa]|moed\s*a/i.test(t)) return exam + '_a';
            if (/מועד\s*[בb]|moed\s*b/i.test(t)) return exam + '_b';
            if (/מועד\s*[גc]|moed\s*c|מועד מיוחד/i.test(t)) return exam + '_c';

            // 7. Extract task category
            let category = 'hw';
            if (/דוח|דו"ח|מעבדה|lab/i.test(t)) {
                category = 'lab';
            } else if (/פרויקט|פרוייקט|project|milestone/i.test(t)) {
                category = 'project';
            } else if (/בוחן|קוויז|quiz/i.test(t)) {
                category = 'quiz';
            } else if (/(אלקטרוני|שאלון|דיגיטלי|מקוון|לומדה|scorm|webwork|lon-capa|מבדק)/i.test(title || '') || /(אלקטרוני|שאלון|דיגיטלי|מקוון|לומדה|scorm|webwork|lon-capa|מבדק)/i.test(t)) {
                category = 'hw_digital';
            } else if (/(הגשת\s*פתרון|פתרון\s*בכתב|סריקה|סריקת\s*פתרון|פתרון\s*תרגיל|פתרון\s*גיליון)/i.test(title || '')) {
                category = 'hw_written';
            }

            // 8. Look for numbers: digits or Hebrew letters (א-ט)
            t = t.replace(/(מס['׳]|מספר|no\.?|#)\s*/gi, '');

            const numMatch = t.match(/\b0*(\d+)\b/);
            if (numMatch) {
                return `${category}_${parseInt(numMatch[1], 10)}`;
            }

            const hebMap = { "א": 1, "ב": 2, "ג": 3, "ד": 4, "ה": 5, "ו": 6, "ז": 7, "ח": 8, "ט": 9, "י": 10 };
            const hebMatch = t.match(/\b([א-י])['׳]?\b/);
            if (hebMatch && hebMap[hebMatch[1]]) {
                return `${category}_${hebMap[hebMatch[1]]}`;
            }

            // Fallback: stripped string
            t = t.replace(/^(מטלת בית|תרגיל בית|תרגיל|מטלה|שיעורי בית|hw|assignment|task|דו"ח|דוח מעבדה|דוח|מעבדה|בוחן|קוויז)\s*[:#-]?\s*/i, '');
            t = t.replace(/[\s\-_:.,()״'"׳]+/g, ' ').trim();
            return t;
        },

        isUnifiedSolidsCourse(courseName, courseCode) {
            const normCode = String(courseCode || '').replace(/^0+/, '');
            if (normCode === '34053' || normCode === '340053') return true;
            return /(מוצקים\s*2|solid\s*mechanics\s*2|034053)/i.test(String(courseName || ''));
        },

        isMiluimTask(task) {
            if (!task) return false;
            if (task.isMiluim === true || task.miluim === true) return true;
            const title = String(task.title || '').trim();
            return /מילואי|3010|צווים|צו\s*8|שירות\s*מילואי/i.test(title);
        },

        getTaskCompletionKeys(courseCode, task) {
            const keys = [];
            if (!task) return keys;
            const mId = this.extractMoodleId(task);
            if (mId) keys.push(`moodle_event:${mId}`);
            if (Array.isArray(task.mergedMoodleEventIds)) {
                task.mergedMoodleEventIds.forEach(evId => {
                    if (evId) keys.push(`moodle_event:${evId}`);
                });
            }
            if (task.moodleUid) keys.push(`moodle_uid:${task.moodleUid}`);
            if (Array.isArray(task.mergedMoodleUids)) {
                task.mergedMoodleUids.forEach(uid => {
                    if (uid) keys.push(`moodle_uid:${uid}`);
                });
            }
            if (task.moodleUrl) keys.push(`moodle_url:${task.moodleUrl.trim().toLowerCase()}`);
            if (task.id) keys.push(`task_id:${task.id}`);
            
            const title = task.title || '';
            if (title) {
                const rawCode = String(courseCode || '').trim();
                const strippedCode = rawCode.replace(/^0+/, '');
                const cToken = this.getCanonicalTaskToken(title, rawCode);
                if (cToken && rawCode) {
                    keys.push(`canonical:${rawCode}:${cToken}`);
                    if (strippedCode && strippedCode !== rawCode) {
                        keys.push(`canonical:${strippedCode}:${cToken}`);
                    }
                    if (this.isUnifiedSolidsCourse('', rawCode)) {
                        const m = cToken.match(/^(hw|hw_digital|hw_written)_(\d+)$/);
                        if (m) {
                            keys.push(`canonical:034053:hw_${m[2]}`);
                            keys.push(`canonical:34053:hw_${m[2]}`);
                        }
                    }
                }
                const norm = this.normalizeTaskTitle(title, rawCode);
                if (norm && rawCode) {
                    keys.push(`norm:${rawCode}:${norm}`);
                    if (strippedCode && strippedCode !== rawCode) {
                        keys.push(`norm:${strippedCode}:${norm}`);
                    }
                }
                if (norm && this.isMiluimTask(task)) {
                    keys.push(`miluim_norm:${norm}`);
                }
            }
            return [...new Set(keys)];
        },

        markTaskCompletedInRegistry(courseCode, task) {
            if (!window.gameState) return;
            if (!window.gameState.completedTaskRegistry) window.gameState.completedTaskRegistry = {};
            const keys = this.getTaskCompletionKeys(courseCode, task);
            const now = Date.now();
            keys.forEach(k => {
                window.gameState.completedTaskRegistry[k] = {
                    completedAt: now,
                    title: task.title,
                    courseCode: courseCode || ''
                };
            });
        },

        unmarkTaskCompletedInRegistry(courseCode, task) {
            if (!window.gameState || !window.gameState.completedTaskRegistry) return;
            const keys = this.getTaskCompletionKeys(courseCode, task);
            keys.forEach(k => {
                delete window.gameState.completedTaskRegistry[k];
            });
        },

        // Older versions gave a midterm and the final exam the same mark, so a mark that was made for the other one does not count
        isMarkOfOtherExam(entry, task) {
            if (!entry || !entry.title || !/מועד\s*[אבג]/.test(entry.title)) return false;
            return window.isMidtermTask({ title: entry.title }) !== window.isMidtermTask(task);
        },

        isTaskCompletedInRegistry(courseCode, task) {
            if (!task) return false;
            if (task.completed === true || task.status === 'done' || task.status === 'submitted') {
                return true;
            }
            if (!window.gameState || !window.gameState.completedTaskRegistry) return false;
            const keys = this.getTaskCompletionKeys(courseCode, task);
            for (let i = 0; i < keys.length; i++) {
                const entry = window.gameState.completedTaskRegistry[keys[i]];
                if (entry && !this.isMarkOfOtherExam(entry, task)) {
                    return true;
                }
            }
            return false;
        },

        markTaskDismissedInRegistry(courseCode, task) {
            if (!window.gameState) return;
            if (!window.gameState.dismissedTaskRegistry) window.gameState.dismissedTaskRegistry = {};
            const keys = this.getTaskCompletionKeys(courseCode, task);
            const now = Date.now();
            keys.forEach(k => {
                window.gameState.dismissedTaskRegistry[k] = {
                    dismissedAt: now,
                    title: task.title,
                    courseCode: courseCode || ''
                };
            });
        },

        unmarkTaskDismissedInRegistry(courseCode, task) {
            if (!task || !window.gameState) return;
            if (window.gameState.dismissedTaskRegistry) {
                const keys = this.getTaskCompletionKeys(courseCode, task);
                keys.forEach(k => {
                    delete window.gameState.dismissedTaskRegistry[k];
                });
                if (task.id) delete window.gameState.dismissedTaskRegistry['task_id:' + String(task.id)];
                if (task.moodleUid) delete window.gameState.dismissedTaskRegistry['moodle_uid:' + String(task.moodleUid)];
                if (task.moodleEventId) delete window.gameState.dismissedTaskRegistry['moodle_event:' + String(task.moodleEventId)];
            }
            if (Array.isArray(window.gameState.deletedTaskIds)) {
                const dropSet = new Set([task.id, task.moodleUid, task.moodleEventId].filter(Boolean).map(String));
                if (dropSet.size > 0) {
                    window.gameState.deletedTaskIds = window.gameState.deletedTaskIds.filter(id => !dropSet.has(String(id)));
                }
            }
        },

        isTaskDismissedInRegistry(courseCode, task) {
            if (!task || !window.gameState) return false;

            const revivedTs = Number(
                (window.gameState.revivedTaskTimestamps && task.id && window.gameState.revivedTaskTimestamps[String(task.id)]) ||
                (task.source === 'manual' ? (task.statusUpdatedAt || 0) : 0)
            ) || 0;
            const deletedTsMap = window.gameState.deletedTaskTimestamps || {};

            // 1. Direct check against persistent deletedTaskIds (respecting newer manual revivals)
            if (Array.isArray(window.gameState.deletedTaskIds)) {
                const checkId = (val) => {
                    if (!val) return false;
                    const s = String(val);
                    if (!window.gameState.deletedTaskIds.includes(s)) return false;
                    if (revivedTs > Number(deletedTsMap[s] || 0)) return false;
                    return true;
                };
                if (checkId(task.id)) return true;
                const mId = this.extractMoodleId(task);
                if (checkId(mId)) return true;
                if (checkId(task.moodleUid)) return true;
            }

            // 2. Check dismissed registry keys (respecting newer manual statusUpdatedAt / revival)
            if (window.gameState.dismissedTaskRegistry) {
                const keys = this.getTaskCompletionKeys(courseCode, task);
                for (let i = 0; i < keys.length; i++) {
                    const entry = window.gameState.dismissedTaskRegistry[keys[i]];
                    if (entry && !this.isMarkOfOtherExam(entry, task)) {
                        const disTs = Number(entry.dismissedAt || 0);
                        if (revivedTs > disTs) continue;
                        return true;
                    }
                }
            }
            return false;
        },

        syncCompletedTasksFromState() {
            if (!window.gameState || !window.gameState.courses) return;
            const courses = Object.values(window.gameState.courses);
            courses.forEach(course => {
                if (Array.isArray(course.tasks)) {
                    course.tasks.forEach(task => {
                        if (task && (task.completed === true || task.status === 'done' || task.status === 'submitted')) {
                            this.markTaskCompletedInRegistry(course.code, task);
                        }
                    });
                }
            });
        },

        /**
         * Reconciles a newly added manual task with any existing unlinked Moodle task in the same course.
         * If a matching Moodle task already exists, merges the details without creating a duplicate.
         */
        reconcileManualTaskWithCourse(course, manualTask) {
            if (!course || !Array.isArray(course.tasks) || !manualTask) return false;
            for (let i = 0; i < course.tasks.length; i++) {
                const existing = course.tasks[i];
                if (!existing || existing.id === manualTask.id) continue;
                if (this.areTasksDuplicates(existing, manualTask, course.name, course.code)) {
                    course.tasks[i] = this.mergeTaskPair(existing, manualTask, course.name, course.code);
                    course.tasks[i].source = 'manual';
                    if (manualTask.title) course.tasks[i].title = manualTask.title;
                    if (manualTask.dueDate) {
                        course.tasks[i].dueDate = manualTask.dueDate;
                        course.tasks[i].dueTimestamp = manualTask.dueTimestamp || (Date.parse(manualTask.dueDate) || 0);
                    }
                    if (manualTask.completed || manualTask.status === 'done' || manualTask.status === 'submitted') {
                        course.tasks[i].completed = true;
                        course.tasks[i].status = 'done';
                        this.markTaskCompletedInRegistry(course.code, course.tasks[i]);
                    }
                    return true;
                }
            }
            return false;
        },

        extractMoodleId(task) {
            if (!task) return null;
            if (task.moodleEventId && /^\d+$/.test(String(task.moodleEventId).trim())) {
                return String(task.moodleEventId).trim();
            }
            if (task.moodleUid) {
                const uidStr = String(task.moodleUid).trim();
                // Live Moodle ICS UIDs look like "26381@moodle26.technion.ac.il"; ignore synthetic seed UIDs like "00340053_hw3"
                if (uidStr.includes('@')) {
                    const m = uidStr.match(/^(\d+)/);
                    if (m) return m[1];
                }
            }
            if (task.moodleUrl) {
                const urlStr = String(task.moodleUrl).trim();
                // Never treat a generic course page URL (/course/view.php?id=116) as an assignment ID!
                if (!/\/course\/view\.php/i.test(urlStr)) {
                    const m = urlStr.match(/[?&]id=(\d+)/);
                    if (m) return m[1];
                }
            }
            return null;
        },

        isLiveMoodleTask(task) {
            if (!task) return false;
            if (task.moodleEventId && /^\d+$/.test(String(task.moodleEventId).trim())) return true;
            if (task.moodleUid && /@moodle/i.test(String(task.moodleUid))) return true;
            if (task.id && /^task_moodle_\d+/i.test(String(task.id))) return true;
            return false;
        },

        isPreloadedSeedTask(task) {
            if (!task) return false;
            if (this.isLiveMoodleTask(task)) return false;
            if (task.source === 'manual' || (task.id && String(task.id).startsWith('task-'))) return false;
            return !!(task.id && /^\d{6,8}_(hw|h|ex|lab|quiz)/i.test(String(task.id)));
        },

        detectTaskType(title) {
            const t = (title || '').toLowerCase();
            if (/midterm|(?:מבחן|בחינת)\s+ה?אמצע|בוחן\s+מועד/i.test(t)) return 'midterm';
            if (/מועד\s*[אב]|מבחן|בחינה|exam/i.test(t)) return 'exam';
            if (/פרויקט|דוח מעבדה|מעבדה|lab|project/i.test(t)) return 'project';
            if (/בוחן|quiz/i.test(t)) return 'quiz';
            return 'hw';
        },

        areTasksDuplicates(t1, t2, courseName, courseCode) {
            if (!t1 || !t2) return false;
            if (t1.id && t2.id && t1.id === t2.id) return true;

            // Never deduplicate explicit user copies
            const title1 = t1.title || '';
            const title2 = t2.title || '';
            if (title1.includes('(העתק)') || title2.includes('(העתק)')) {
                return title1 === title2 && t1.id === t2.id;
            }

            const id1 = String(t1.id || '');
            const id2 = String(t2.id || '');
            const ev1 = t1.moodleEventId ? String(t1.moodleEventId).trim() : ((t1.moodleUid && /^(\d+)@/.test(String(t1.moodleUid))) ? String(t1.moodleUid).match(/^(\d+)@/)[1] : null);
            const ev2 = t2.moodleEventId ? String(t2.moodleEventId).trim() : ((t2.moodleUid && /^(\d+)@/.test(String(t2.moodleUid))) ? String(t2.moodleUid).match(/^(\d+)@/)[1] : null);

            if ((t1.moodleUid && Array.isArray(t2.mergedMoodleUids) && t2.mergedMoodleUids.includes(t1.moodleUid)) ||
                (t2.moodleUid && Array.isArray(t1.mergedMoodleUids) && t1.mergedMoodleUids.includes(t2.moodleUid))) {
                return true;
            }
            if ((ev1 && Array.isArray(t2.mergedMoodleEventIds) && t2.mergedMoodleEventIds.includes(ev1)) ||
                (ev2 && Array.isArray(t1.mergedMoodleEventIds) && t1.mergedMoodleEventIds.includes(ev2))) {
                return true;
            }

            const isSolids2 = this.isUnifiedSolidsCourse(courseName, courseCode) || /034053|34053/.test(id1) || /034053|34053/.test(id2);
            const cToken1 = this.getCanonicalTaskToken(title1, courseName);
            const cToken2 = this.getCanonicalTaskToken(title2, courseName);

            // Solids 2 (034053): unify electronic quiz & written solution upload for the same sheet into ONE task
            if (isSolids2 && cToken1 && cToken2) {
                const s1 = cToken1.match(/^(hw|hw_digital|hw_written)_(\d+)$/);
                const s2 = cToken2.match(/^(hw|hw_digital|hw_written)_(\d+)$/);
                if (s1 && s2 && s1[2] === s2[2]) {
                    return true;
                }
            }

            // Never merge explicit dual-component digital quiz (_dig) with written solution (_written / הגשת פתרון) for other courses
            const isDig1 = /_dig$/i.test(id1) || /(שאלון|דיגיטלי|מקוון)/i.test(title1);
            const isDig2 = /_dig$/i.test(id2) || /(שאלון|דיגיטלי|מקוון)/i.test(title2);
            const isWrit1 = /_written$/i.test(id1) || /(הגשת\s*פתרון|פתרון\s*בכתב|סריקה)/i.test(title1);
            const isWrit2 = /_written$/i.test(id2) || /(הגשת\s*פתרון|פתרון\s*בכתב|סריקה)/i.test(title2);
            if (!isSolids2 && ((isDig1 && !isWrit1 && isWrit2 && !isDig2) || (isDig2 && !isWrit2 && isWrit1 && !isDig1))) {
                return false;
            }

            // If both tasks carry distinct explicit Moodle calendar event IDs, keep them separate unless unified above
            if (ev1 && ev2 && ev1 !== ev2) return false;

            // Check Moodle IDs (numeric event ID or assignment ID)
            const mId1 = this.extractMoodleId(t1);
            const mId2 = this.extractMoodleId(t2);
            if (mId1 && mId2 && mId1 === mId2) return true;

            // Check exact Moodle activity URLs (never match generic course homepages /course/view.php)
            if (t1.moodleUrl && t2.moodleUrl) {
                const u1 = t1.moodleUrl.trim().toLowerCase();
                const u2 = t2.moodleUrl.trim().toLowerCase();
                if (u1 === u2 && !/\/course\/view\.php/i.test(u1)) {
                    return true;
                }
            }

            // A midterm and a final exam are never the same task, although both can be called "מועד א"
            const isExamLike = (t, title) => t.type === 'exam' || t.type === 'midterm' || /מועד\s*[אבג]/.test(title);
            if (isExamLike(t1, title1) && isExamLike(t2, title2) && window.isMidtermTask(t1) !== window.isMidtermTask(t2)) return false;

            // Check Exam Moed match within same course
            const isExam1 = t1.type === 'exam' || /מועד\s*[אב]/i.test(title1);
            const isExam2 = t2.type === 'exam' || /מועד\s*[אב]/i.test(title2);
            if (isExam1 && isExam2) {
                const isMoedA1 = /מועד\s*א/i.test(title1) || (t1.id && t1.id.endsWith('_ex'));
                const isMoedA2 = /מועד\s*א/i.test(title2) || (t2.id && t2.id.endsWith('_ex'));
                if (isMoedA1 && isMoedA2) return true;

                const isMoedB1 = /מועד\s*ב/i.test(title1) || (t1.id && t1.id.endsWith('_ex_b'));
                const isMoedB2 = /מועד\s*ב/i.test(title2) || (t2.id && t2.id.endsWith('_ex_b'));
                if (isMoedB1 && isMoedB2) return true;
            }

            // Tier-1 SAP Midterm Moed A dedup against Moodle midterm/quiz on same course & date
            const isMidtermLike1 = t1.type === 'midterm' || /בוחן\s*(אמצע|מועד\s*א)|midterm/i.test(title1);
            const isMidtermLike2 = t2.type === 'midterm' || /בוחן\s*(אמצע|מועד\s*א)|midterm/i.test(title2);
            if (isMidtermLike1 && isMidtermLike2) {
                const d1 = String(t1.dueDate || '').trim().slice(0, 10);
                const d2 = String(t2.dueDate || '').trim().slice(0, 10);
                if (/^\d{4}-\d{2}-\d{2}$/.test(d1) && d1 === d2) {
                    const isSapMid1 = t1.sourceTier === 1 || (t1.id && /-midterm-a$/i.test(t1.id));
                    const isSapMid2 = t2.sourceTier === 1 || (t2.id && /-midterm-a$/i.test(t2.id));
                    if (isSapMid1 || isSapMid2) return true;
                }
            }

            // Check Canonical Sequence / Category Token (e.g. hw_1, lab_2, quiz_1, exam_a)
            if (cToken1 && cToken2) {
                if (cToken1 === cToken2) return true;
                // Merge generic hw_N with hw_written_N (e.g. "HW 3 - Rotation Transformation" vs "HW 3 - Rotation Transformation (הגשת פתרון תרגיל בית 3)"),
                // while strictly preserving dual-component hw_digital_N vs hw_N / hw_written_N separation for non-unified courses!
                const m1 = cToken1.match(/^(hw|hw_written)_(\d+)$/);
                const m2 = cToken2.match(/^(hw|hw_written)_(\d+)$/);
                if (m1 && m2 && m1[2] === m2[2]) {
                    return true;
                }
            }

            // Check Normalized Titles & stripped-parenthetical base titles
            const norm1 = this.normalizeTaskTitle(title1, courseName);
            const norm2 = this.normalizeTaskTitle(title2, courseName);
            if (norm1 && norm2 && norm1 === norm2) {
                return true;
            }
            const base1 = title1.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
            const base2 = title2.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (base1.length >= 6 && base1 === base2) {
                const d1 = /(אלקטרוני|שאלון|דיגיטלי|מקוון|לומדה|scorm|webwork)/i.test(title1);
                const d2 = /(אלקטרוני|שאלון|דיגיטלי|מקוון|לומדה|scorm|webwork)/i.test(title2);
                if (d1 === d2) return true;
            }

            return false;
        },

        mergeTaskPair(primary, secondary, courseName, courseCode) {
            // Keep most detailed/up-to-date title, strictly prioritizing explicit manual task titles
            const t1 = primary.title || '';
            const t2 = secondary.title || '';
            const isSolids2 = this.isUnifiedSolidsCourse(courseName, courseCode) ||
                              /034053|34053/.test(String(primary.id || '')) ||
                              /034053|34053/.test(String(secondary.id || ''));
            let chosenTitle = t1;
            // The official midterm row is made by the app, so it does not take the place of a name such as "בוחן אמצע מגן (20%)"
            const isOwnRow = (t, other) => t.source === 'manual' || (String(t.id || '').startsWith('task-') && (this.isLiveMoodleTask(other) || !/-midterm-a$/.test(t.id)));
            const isManual1 = isOwnRow(primary, secondary);
            const isManual2 = isOwnRow(secondary, primary);
            const isGenericSub1 = /^(שאלון\s*hw|הגשת\s*פתרון|פתרון\s*בכתב)/i.test(t1.trim());
            const isGenericSub2 = /^(שאלון\s*hw|הגשת\s*פתרון|פתרון\s*בכתב)/i.test(t2.trim());
            if (isManual2 && !isManual1) {
                chosenTitle = t2;
            } else if (isManual1 && !isManual2) {
                chosenTitle = t1;
            } else if (isSolids2 && !isGenericSub2 && isGenericSub1) {
                chosenTitle = t2;
            } else if (isSolids2 && !isGenericSub1 && isGenericSub2) {
                chosenTitle = t1;
            } else if (t2.length > t1.length && !t1.includes('בונוס') && !t1.includes('(העתק)')) {
                chosenTitle = t2;
            } else if (t2.includes('בונוס') && !t1.includes('בונוס')) {
                chosenTitle = t2;
            }

            // Date resolution:
            // 0. Tier-2 manual date lock or Tier-1 SAP official exam/midterm NEVER overwritten by Moodle (Tier 3)
            // 1. Explicit manual date wins over seed/Moodle
            // 2. Live Moodle ICS date ALWAYS wins over stale preloaded seed dates (e.g. 034053_hw3)
            // 3. For unified Solids 2 (034053) deliverables, prefer the EARLIER valid live deadline so neither part is missed
            // 4. Otherwise prefer non-empty date or later extension date
            const isSapExamTask = (t) => !!(t && (t.sourceTier === 1 || /^task-.*-(exam-[ab]|midterm-a)$/i.test(String(t.id || ''))));
            const sap1 = isSapExamTask(primary);
            const sap2 = isSapExamTask(secondary);
            const lock1 = !!primary.manualDateLocked;
            const lock2 = !!secondary.manualDateLocked;

            let chosenDate = primary.dueDate || secondary.dueDate || '';
            let chosenTimestamp = primary.dueTimestamp || secondary.dueTimestamp || 0;
            if (primary.dueDate && secondary.dueDate && primary.dueDate !== secondary.dueDate) {
                const live1 = this.isLiveMoodleTask(primary);
                const live2 = this.isLiveMoodleTask(secondary);
                const seed1 = this.isPreloadedSeedTask(primary);
                const seed2 = this.isPreloadedSeedTask(secondary);

                if (lock1 && !lock2) {
                    chosenDate = primary.dueDate;
                    chosenTimestamp = primary.dueTimestamp || Date.parse(primary.dueDate) || 0;
                } else if (lock2 && !lock1) {
                    chosenDate = secondary.dueDate;
                    chosenTimestamp = secondary.dueTimestamp || Date.parse(secondary.dueDate) || 0;
                } else if (sap1 && !sap2 && !isManual2) {
                    chosenDate = primary.dueDate;
                    chosenTimestamp = primary.dueTimestamp || Date.parse(primary.dueDate) || 0;
                } else if (sap2 && !sap1 && !isManual1) {
                    chosenDate = secondary.dueDate;
                    chosenTimestamp = secondary.dueTimestamp || Date.parse(secondary.dueDate) || 0;
                } else if (isManual1 && !isManual2) {
                    chosenDate = primary.dueDate;
                    chosenTimestamp = primary.dueTimestamp || Date.parse(primary.dueDate) || 0;
                } else if (isManual2 && !isManual1) {
                    chosenDate = secondary.dueDate;
                    chosenTimestamp = secondary.dueTimestamp || Date.parse(secondary.dueDate) || 0;
                } else if (live1 && seed2) {
                    chosenDate = primary.dueDate;
                    chosenTimestamp = primary.dueTimestamp || Date.parse(primary.dueDate) || 0;
                } else if (live2 && seed1) {
                    chosenDate = secondary.dueDate;
                    chosenTimestamp = secondary.dueTimestamp || Date.parse(secondary.dueDate) || 0;
                } else {
                    const d1 = Date.parse(primary.dueDate) || 0;
                    const d2 = Date.parse(secondary.dueDate) || 0;
                    if (isSolids2 && d1 > 0 && d2 > 0) {
                        if (d1 <= d2) {
                            chosenDate = primary.dueDate;
                            chosenTimestamp = primary.dueTimestamp || d1;
                        } else {
                            chosenDate = secondary.dueDate;
                            chosenTimestamp = secondary.dueTimestamp || d2;
                        }
                    } else if (d2 > d1) {
                        chosenDate = secondary.dueDate;
                        chosenTimestamp = secondary.dueTimestamp || d2;
                    } else {
                        chosenDate = primary.dueDate;
                        chosenTimestamp = primary.dueTimestamp || d1;
                    }
                }
            }

            // Status resolution: respect explicit statusUpdatedAt when newer; otherwise preserve completed progress
            const t1Updated = Number(primary.statusUpdatedAt || 0);
            const t2Updated = Number(secondary.statusUpdatedAt || 0);
            const newestStatusTs = Math.max(t1Updated, t2Updated);
            let isDone = false;
            let resolvedStatus = 'not_started';
            let resolvedCompletedAt = primary.completedAt || secondary.completedAt || undefined;

            if (newestStatusTs > 0) {
                const winner = (t1Updated >= t2Updated) ? primary : secondary;
                const winnerDone = winner.completed === true || winner.status === 'done' || winner.status === 'submitted';
                isDone = winnerDone;
                resolvedStatus = winnerDone ? (winner.status === 'submitted' ? 'submitted' : 'done') : (winner.status || 'not_started');
                if (!isDone) {
                    resolvedCompletedAt = undefined;
                }
            } else {
                isDone = primary.completed === true || primary.status === 'done' || primary.status === 'submitted' ||
                         secondary.completed === true || secondary.status === 'done' || secondary.status === 'submitted' ||
                         this.isTaskCompletedInRegistry(null, primary) || this.isTaskCompletedInRegistry(null, secondary);
                resolvedStatus = isDone ? ((primary.status === 'submitted' || secondary.status === 'submitted') ? 'submitted' : 'done') : (primary.status !== 'not_started' ? primary.status : (secondary.status || 'not_started'));
            }

            const pPinTime = Number(primary.pinnedUpdatedAt || 0);
            const sPinTime = Number(secondary.pinnedUpdatedAt || 0);
            const resolvedPinned = (pPinTime > 0 || sPinTime > 0)
                ? (pPinTime >= sPinTime ? !!primary.pinned : !!secondary.pinned)
                : !!(primary.pinned || secondary.pinned);
            const maxPinTime = Math.max(pPinTime, sPinTime);

            const pColorTime = Number(primary.colorUpdatedAt || 0);
            const sColorTime = Number(secondary.colorUpdatedAt || 0);
            const resolvedColor = (pColorTime > 0 || sColorTime > 0)
                ? (pColorTime >= sColorTime ? (primary.color || null) : (secondary.color || null))
                : (primary.color || secondary.color || null);
            const maxColorTime = Math.max(pColorTime, sColorTime);

            const maxGradeTime = Math.max(Number(primary.gradeUpdatedAt || 0), Number(secondary.gradeUpdatedAt || 0));

            let dedupComments;
            if (Array.isArray(primary.comments) || Array.isArray(secondary.comments)) {
                const seenComments = new Set();
                dedupComments = [...(primary.comments || []), ...(secondary.comments || [])].filter(c => {
                    if (!c) return false;
                    const key = (typeof c === 'object') ? `${c.date || ''}|${c.text || ''}` : String(c);
                    if (seenComments.has(key)) return false;
                    seenComments.add(key);
                    return true;
                });
            }

            const mergedUids = [...new Set([
                ...(Array.isArray(primary.mergedMoodleUids) ? primary.mergedMoodleUids : []),
                ...(Array.isArray(secondary.mergedMoodleUids) ? secondary.mergedMoodleUids : []),
                primary.moodleUid,
                secondary.moodleUid
            ].filter(Boolean))];
            const mergedEventIds = [...new Set([
                ...(Array.isArray(primary.mergedMoodleEventIds) ? primary.mergedMoodleEventIds : []),
                ...(Array.isArray(secondary.mergedMoodleEventIds) ? secondary.mergedMoodleEventIds : []),
                primary.moodleEventId,
                secondary.moodleEventId,
                this.extractMoodleId(primary),
                this.extractMoodleId(secondary)
            ].filter(Boolean).map(String))];

            const sapWinner = sap1 ? primary : (sap2 ? secondary : null);
            const resolvedType = (primary.typeUserOverridden ? primary.type : (secondary.typeUserOverridden ? secondary.type : (sapWinner ? sapWinner.type : (primary.type || secondary.type || 'hw'))));
            const maxTypeUpdatedAt = Math.max(Number(primary.typeUpdatedAt || 0), Number(secondary.typeUpdatedAt || 0));
            const maxDueDateUpdatedAt = Math.max(Number(primary.dueDateUpdatedAt || 0), Number(secondary.dueDateUpdatedAt || 0));
            const maxTitleUpdatedAt = Math.max(Number(primary.titleUpdatedAt || 0), Number(secondary.titleUpdatedAt || 0));

            const merged = {
                id: (sap1 && !sap2) ? primary.id : ((sap2 && !sap1) ? secondary.id : (primary.id || secondary.id)),
                title: chosenTitle,
                type: resolvedType,
                ...(primary.typeUserOverridden || secondary.typeUserOverridden ? { typeUserOverridden: true } : {}),
                ...(maxTypeUpdatedAt > 0 ? { typeUpdatedAt: maxTypeUpdatedAt } : {}),
                ...(maxDueDateUpdatedAt > 0 ? { dueDateUpdatedAt: maxDueDateUpdatedAt } : {}),
                ...(maxTitleUpdatedAt > 0 ? { titleUpdatedAt: maxTitleUpdatedAt } : {}),
                dueDate: chosenDate,
                dueTimestamp: chosenTimestamp,
                ...((sapWinner && sapWinner.dueTime) || primary.dueTime || secondary.dueTime ? { dueTime: (sapWinner && sapWinner.dueTime) || primary.dueTime || secondary.dueTime } : {}),
                ...((sapWinner && sapWinner.examEndTime) || primary.examEndTime || secondary.examEndTime ? { examEndTime: (sapWinner && sapWinner.examEndTime) || primary.examEndTime || secondary.examEndTime } : {}),
                ...((sapWinner && sapWinner.sapNotes) || primary.sapNotes || secondary.sapNotes ? { sapNotes: (sapWinner && sapWinner.sapNotes) || primary.sapNotes || secondary.sapNotes } : {}),
                ...(sapWinner ? { sourceTier: 1 } : (primary.sourceTier || secondary.sourceTier ? { sourceTier: primary.sourceTier || secondary.sourceTier } : {})),
                ...((sapWinner && sapWinner.sapOfficialDueDate) || primary.sapOfficialDueDate || secondary.sapOfficialDueDate ? { sapOfficialDueDate: (sapWinner && sapWinner.sapOfficialDueDate) || primary.sapOfficialDueDate || secondary.sapOfficialDueDate } : {}),
                ...((sapWinner && sapWinner.sapOfficialTime) || primary.sapOfficialTime || secondary.sapOfficialTime ? { sapOfficialTime: (sapWinner && sapWinner.sapOfficialTime) || primary.sapOfficialTime || secondary.sapOfficialTime } : {}),
                ...(lock1 || lock2 ? { manualDateLocked: true } : {}),
                ...(primary.sapDateDrifted || secondary.sapDateDrifted ? { sapDateDrifted: true } : {}),
                xp: Math.max(primary.xp || 50, secondary.xp || 50),
                completed: isDone,
                status: resolvedStatus,
                ...(newestStatusTs > 0 ? { statusUpdatedAt: newestStatusTs } : {}),
                ...(resolvedCompletedAt ? { completedAt: resolvedCompletedAt } : {}),
                grade: (primary.grade !== undefined && primary.grade !== null) ? primary.grade : secondary.grade,
                ...(maxGradeTime > 0 ? { gradeUpdatedAt: maxGradeTime } : {}),
                moodleEventId: primary.moodleEventId || secondary.moodleEventId || this.extractMoodleId(secondary) || this.extractMoodleId(primary),
                moodleUid: primary.moodleUid || secondary.moodleUid,
                ...(mergedUids.length > 1 ? { mergedMoodleUids: mergedUids } : {}),
                ...(mergedEventIds.length > 1 ? { mergedMoodleEventIds: mergedEventIds } : {}),
                moodleUrl: primary.moodleUrl || secondary.moodleUrl,
                source: (primary.source === 'manual' || secondary.source === 'manual') ? 'manual' : (primary.source || secondary.source || (this.extractMoodleId(primary) ? 'moodle' : undefined)),
                isMiluim: !!(primary.isMiluim || primary.miluim || secondary.isMiluim || secondary.miluim || this.isMiluimTask(primary) || this.isMiluimTask(secondary)),
                pinned: resolvedPinned,
                ...(maxPinTime > 0 ? { pinnedUpdatedAt: maxPinTime } : {}),
                ...(resolvedColor ? { color: resolvedColor } : {}),
                ...(maxColorTime > 0 ? { colorUpdatedAt: maxColorTime } : {}),
                notes: primary.notes || secondary.notes || undefined,
                comments: dedupComments
            };

            if (isDone) {
                this.markTaskCompletedInRegistry(null, merged);
            }

            return merged;
        },

        isOptionalPdeWrittenSheet(courseCode, title) {
            const normCode = String(courseCode || '').replace(/^0+/, '');
            if (normCode !== '104228' && normCode !== '1040228') return false;
            const t = String(title || '').trim();
            if (!t) return false;
            if (/(אלקטרוני|מועד|מבחן|בחינה|exam|מילואי|בוחן)/i.test(t)) return false;
            return /(גיליון\s*בית|גיליון\s*שיעורי\s*בית|הגשת\s*גיליון)/i.test(t);
        },

        isPlaceholderSeedTask(task) {
            if (!task || typeof task !== 'object') return false;
            if (task.completed === true || task.status === 'done' || task.status === 'completed' || task.status === 'submitted') return false;
            if (task.statusUpdatedAt) return false;
            if (task.moodleUid || task.moodleUrl) return false;
            if (task.source === 'manual') return false;
            if (task.dueDate && String(task.dueDate).trim()) return false;
            if (task.notes && String(task.notes).trim()) return false;
            if (task.grade !== undefined && task.grade !== null && task.grade !== '') return false;
            return /^[0-9a-zA-Z]+_(h\d+|p\d+|ex)$/.test(String(task.id || ''));
        },

        // ---- Polls and office hours ----
        // Polls are never tasks: they live in gameState.moodlePolls, and each student decides whether to keep or ignore them.
        isPollItem(title, url = '', rawBlock = '') {
            const t = String(title || '').trim();
            if (/מילואי|3010|צו\s*8/i.test(t)) return false;
            if (/^(?:יש\s+להגיש|הגשת|תרגיל|גי?ליון|מטל[הת]|עבודת|מעבד|פרויקט|שאלון\s*hw|hw|homework|webwork|assignment|lab|project)/i.test(t)) return false;
            if (/הרשמ|רישום|שיבוץ|קבוצ|sign[\s-]?up|registration/i.test(t)) return false; // choosing a group has a real deadline
            if (/(?:^|[^א-ת])ה?(?:הצבעה|הצבעות|הצביעו|משאל)(?![א-ת])/.test(t) || /\b(?:poll|vote|voting|doodle)\b/i.test(t)) return true;
            if (/(?:^|[^א-ת])ה?סקר(?![א-ת])/.test(t)) return !/סקר\s+(?:סדנאות|הוראה|ספרות|שוק)|שאלונים\s+מותנים|הגש|מטל|תרגיל|גי?ליון|דו["״]?ח|פרויקט|מעבד/.test(t);
            const isChoice = /\/mod\/choice\//i.test(String(url || '') + String(rawBlock || ''));
            return isChoice && !/תרגיל|מטל|הגש|בוחן|מבחן|בחינ|גי?ליון|פרויקט|מעבד|homework|assignment|quiz|exam|lab|project/i.test(t);
        },

        isOfficeHoursItem(title) {
            const t = String(title || '');
            return /שע(?:ות|ת)\s+ה?קבלה|office\s+hours?/i.test(t) && !/תרגיל|גי?ליון|הגש|בוחן|מבחן|בחינ|homework|\bhw/i.test(t);
        },

        // Moodle lists a poll twice, when it opens and when it closes. Only the closing date matters.
        isOpeningNotice(title) {
            return /(?:נפתח[הת]?|נפתחו|opens?)\)?$|^נפתח|^פתיחת|תאריך תחילת|מועד פתיחת/i.test(String(title || '').trim());
        },

        // Keeps an earlier choice. Returns true if something changed.
        rememberPoll(state, courseCode, poll) {
            if (!state || this.isOpeningNotice(poll.title)) return false;
            const due = Number(poll.dueTimestamp) || Date.parse(String(poll.dueDate || '').replace(' ', 'T')) || 0;
            if (!due || due < Date.now()) return false;
            const title = this.cleanTaskSummary(poll.title).replace(/\s*[-–]?\s*\(?(?:נסגר[הת]?|נסגרו|closes?)\)?$/i, '').trim() || poll.title;
            const id = poll.moodleEventId ? `event_${poll.moodleEventId}` : `${courseCode}_${title}`;
            if (!state.moodlePolls || typeof state.moodlePolls !== 'object') state.moodlePolls = {};
            const known = state.moodlePolls[id];
            if (known && known.title === title && known.dueTimestamp === due) return false;
            state.moodlePolls[id] = Object.assign({}, known, { id, courseCode, title, dueTimestamp: due, url: poll.moodleUrl || (known && known.url) || '' });
            if (!known && (poll.completed || poll.status === 'done' || poll.status === 'submitted')) state.moodlePolls[id].choice = 'ignore';
            return true;
        },

        // Polls that an older version saved as tasks. The caller removes them from the task list.
        rememberPollTasks(state, course) {
            (course && Array.isArray(course.tasks) ? course.tasks : []).forEach(t => {
                if (t && t.source !== 'manual' && this.isPollItem(t.title, t.moodleUrl || t.url || '')) this.rememberPoll(state, course.code, t);
            });
        },

        isNonActionableTaskItem(title, url = '', rawBlock = '') {
            if (this.isPollItem(title, url, rawBlock) || this.isOfficeHoursItem(title)) return true;
            const t = String(title || '').trim();
            const u = String(url || '').trim();
            const b = String(rawBlock || '');

            // 1. Zoom, video meetings, live streams, Panopto & recordings (never tasks!)
            if (
                /(זום|zoom|פנופטו|panopto|webex|bigbluebutton|teams\.microsoft\.com|meet\.google\.com)/i.test(t) ||
                /(zoom\.us|technion\.zoom|panopto\.eu|panopto\.com|teams\.microsoft\.com|meet\.google\.com|\/mod\/zoom\/|\/mod\/bigbluebuttonbn\/)/i.test(u) ||
                /(zoom\.us|technion\.zoom|panopto\.eu|panopto\.com|teams\.microsoft\.com|meet\.google\.com|\/mod\/zoom\/|\/mod\/bigbluebuttonbn\/)/i.test(b)
            ) {
                return true;
            }

            // 2. Explicit lecture/recitation links & recording links (never tasks!)
            const hasSubmissionKeyword = /(תרגיל\s*בית|מטל|הגש|בוחן|מבחן|בחינ|מועד|גיליון|פרויקט|מעבד|שאלון|homework|assignment|quiz|exam|lab|project|webwork|submission|due)/i.test(t);
            if (
                /(קישור\s+ל?(הרצא|זום|תרגול|שידור|מפגש|הקלט)|לינק\s+ל?(הרצא|זום|תרגול|שידור|מפגש|הקלט)|חדר\s+זום|מפגש\s+(זום|מקוון)|שידור\s+חי|הרצא(ה|ות)\s+מוקלט|תרגול(ים)?\s+מוקלט|הקלט(ה|ות)\s+(הרצא|תרגול|שיעור)|הקלטות\s+הקורס|lecture\s+link|zoom\s+link|meeting\s+link|recorded\s+lecture|lecture\s+recording|live\s+stream)/i.test(t)
            ) {
                return true;
            }

            // 3. Moodle URL resource modules (/mod/url/) or pure lecture/recitation schedule entries without submission keywords
            if (!hasSubmissionKeyword) {
                if (/\/mod\/url\//i.test(u) || /\/mod\/url\//i.test(b)) {
                    return true;
                }
                if (/^(קישור|לינק|הרצאה|הרצאות|תרגול|הקלטה|הקלטות|lecture|recording)\b/i.test(t) && !/\b(hw|ex)\b/i.test(t)) {
                    return true;
                }
            }

            // 4. Attendance notices & Moodle opening date announcements
            if (/(נוכחות|attendance)/i.test(t)) {
                return true;
            }
            if (
                t.endsWith('opens') ||
                t.endsWith('opens)') ||
                t.startsWith('נפתח ב') ||
                t.startsWith('נפתח:') ||
                t.startsWith('פתיחת') ||
                t.includes('תאריך תחילת') ||
                t.includes('מועד פתיחת') ||
                t.includes('תחילת שאלון')
            ) {
                return true;
            }

            // 5. Course surveys & closed/opened survey/questionnaire notices (preserve Miluim questionnaires & HW quizzes)
            if (!/מילואי|3010|צו\s*8/i.test(t) && !/שאלון\s*hw/i.test(t)) {
                if (
                    /שאלת[\s\-־]*סקר/i.test(t) ||
                    /שאלונים\s+מותנים/i.test(t) ||
                    /סקר\s+(סדנאות|הוראה|מיקום|בנוגע)/i.test(t) ||
                    (/(שאלון|שאלונים|סקר)/i.test(t) && /(?:^|\s)(נסגר|נסגרה|נסגרת|נסגרו|נפתח|נפתחה|נפתחת|נפתחו)\s*$/i.test(t))
                ) {
                    return true;
                }
            }

            return false;
        },

        // Up to 4.2.0 "בוחן מועד א" was taken for the final's "מועד א": the two became one row, or the midterm got the final's date.
        // The row keeps its name and everything the student entered, as the midterm. The final gets a row of its own again, not completed.
        separateMidtermFromFinal(course, state) {
            if (course.status !== 'active') return;
            const day = value => String(value || '').trim().slice(0, 10);
            const finalDay = window.isMidtermTask && /^\d{4}-\d{2}-\d{2}$/.test(day(course.moedA)) ? day(course.moedA) : '';
            if (!finalDay) return;
            const at = course.tasks.findIndex(t => t && /^(?:task-.+-exam-a|\d+_ex)$/.test(String(t.id || '')) && /בוחן/.test(t.title || '') && !/מבחן|בחינה/.test(t.title));
            if (at >= 0) {
                const mixed = course.tasks[at], finalId = mixed.id, midtermId = `task-${course.code}-midterm-a`;
                // One step newer than the mixed row, so that its copy in the cloud does not win, and any later change by the student does
                const after = field => Number(mixed[field] || 0) + 1;
                const final = { id: finalId, title: 'מועד א', type: 'exam', xp: 500, completed: false, status: 'not_started', dueDate: finalDay,
                    ...(course.moedAStartTime ? { dueTime: course.moedAStartTime } : {}), ...(course.moedAEndTime ? { examEndTime: course.moedAEndTime } : {}),
                    sourceTier: 1, sapOfficialDueDate: finalDay, statusUpdatedAt: Math.max(after('statusUpdatedAt'), after('completedAt')),
                    titleUpdatedAt: after('titleUpdatedAt'), typeUpdatedAt: after('typeUpdatedAt'), dueDateUpdatedAt: after('dueDateUpdatedAt'),
                    grade: null, gradeUpdatedAt: after('gradeUpdatedAt') };
                const midterm = { ...mixed, id: midtermId, type: mixed.typeUserOverridden ? mixed.type : 'midterm' };
                if (day(midterm.dueDate) === finalDay && !midterm.manualDateLocked) ['dueDate', 'dueTimestamp', 'dueTime', 'examEndTime', 'sapOfficialDueDate', 'sapOfficialTime', 'sapNotes'].forEach(k => delete midterm[k]); // the official date comes with the next check
                const twin = course.tasks.findIndex(t => t && t.id === midtermId);
                course.tasks[at] = final;
                if (twin >= 0) course.tasks[twin] = this.mergeTaskPair(course.tasks[twin], midterm, course.name, course.code);
                else course.tasks.splice(at + 1, 0, midterm);
                const overrides = state && state.userTaskOverrides, own = overrides && overrides[finalId];
                if (own) {
                    overrides[midtermId] = { ...own, ...(overrides[midtermId] || {}) };
                    const next = field => Number(own[field] || own.updatedAt || 0) + 1;
                    overrides[finalId] = { title: 'מועד א', titleUpdatedAt: next('titleUpdatedAt'), type: 'exam', typeUpdatedAt: next('typeUpdatedAt'),
                        dueDateLocked: false, dueDateUpdatedAt: next('dueDateUpdatedAt'), updatedAt: next('updatedAt') };
                }
            }
            // A midterm on the day of the final has the wrong date. The official row knows the right one, and the two then become one task.
            const official = course.tasks.find(t => t && /-midterm-a$/.test(String(t.id || '')) && day(t.dueDate) && day(t.dueDate) !== finalDay);
            if (official) course.tasks.forEach(t => {
                if (t && t !== official && /^(exam|midterm)$/.test(t.type) && window.isMidtermTask(t) && day(t.dueDate) === finalDay && !t.manualDateLocked && !this.isLiveMoodleTask(t)) {
                    t.dueDate = official.dueDate; delete t.dueTimestamp; delete t.dueTime; delete t.examEndTime;
                }
            });
        },

        deduplicateCourseTasks(course, state = window.gameState) {
            if (!course || !Array.isArray(course.tasks) || course.tasks.length === 0) {
                return { tasks: course ? (course.tasks || []) : [], removedCount: 0 };
            }

            this.separateMidtermFromFinal(course, state);
            this.rememberPollTasks(state, course); // while the app starts, window.gameState is still the empty state
            const deduped = [];
            let removedCount = 0;

            for (let i = 0; i < course.tasks.length; i++) {
                const candidate = course.tasks[i];
                if (!candidate) continue;

                // Purge uncompleted untouched placeholder seed tasks
                if (this.isPlaceholderSeedTask(candidate)) {
                    removedCount++;
                    continue;
                }

                // Purge non-task items (Zoom links, lecture/recording links, virtual sessions, opening notices, and optional 104228 written sheets)
                const isExplicitManual = candidate.source === 'manual';
                const isNonTask = (
                    this.isNonActionableTaskItem(candidate.title, candidate.moodleUrl || candidate.url || '') ||
                    (!isExplicitManual && this.isOptionalPdeWrittenSheet(course.code, candidate.title))
                );
                if (isNonTask && (!isExplicitManual || /(קישור\s+ל?(הרצא|זום)|זום|zoom|panopto|פנופטו)/i.test(candidate.title || ''))) {
                    removedCount++;
                    continue;
                }

                let mergedIndex = -1;
                for (let j = 0; j < deduped.length; j++) {
                    if (this.areTasksDuplicates(deduped[j], candidate, course.name, course.code)) {
                        mergedIndex = j;
                        break;
                    }
                }

                if (mergedIndex >= 0) {
                    deduped[mergedIndex] = this.mergeTaskPair(deduped[mergedIndex], candidate, course.name, course.code);
                    removedCount++;
                } else {
                    deduped.push(candidate);
                }
            }

            course.tasks = deduped;
            return { tasks: deduped, removedCount };
        },

        deduplicateAllTasks() {
            if (!window.gameState || !window.gameState.courses) {
                return { totalCourses: 0, removedCount: 0 };
            }

            let totalRemoved = 0;
            let affectedCourses = 0;

            Object.values(window.gameState.courses).forEach(course => {
                if (course && Array.isArray(course.tasks) && course.tasks.length > 0) {
                    const res = this.deduplicateCourseTasks(course);
                    if (res.removedCount > 0) {
                        totalRemoved += res.removedCount;
                        affectedCourses++;
                    }
                }
            });

            if (totalRemoved > 0) {
                console.log(`[MoodleSync] Deduplicated ${totalRemoved} tasks across ${affectedCourses} courses.`);
            }

            return { totalCourses: affectedCourses, removedCount: totalRemoved };
        },

        /**
         * Main Sync execution
         */
        async sync(options = {}) {
            const isSilent = options.isSilent === true;
            const url = this.sanitizeUrl(this.config.url);

            if (!url) {
                if (!isSilent) {
                    this.setStatus('נא להזין קישור יומן ממודל או להעלות קובץ ICS', 'error');
                }
                return;
            }
            this._recordAttempt(url);

            const modalSyncBtn = document.getElementById('modal-btn-moodle-sync');
            if (modalSyncBtn) {
                modalSyncBtn.disabled = true;
                modalSyncBtn.innerText = '🔄 מסנכרן...';
            }
            const showStep = async (number, text) => {
                this.setStatus(`שלב ${number} מתוך 2: ${text}`, 'working');
                if (typeof options.onStep === 'function') options.onStep(number, text);
                // Let the screen show the step first: checking the events runs on the main thread (the phone app's CapacitorHttp download runs in the background without blocking it)
                await new Promise(done => setTimeout(done, 50));
            };

            try {
                await showStep(1, 'מוריד את היומן מהמודל...');
                const icsContent = await this.fetchIcsFeed(url);
                const eventCount = icsContent.split('BEGIN:VEVENT').length - 1;
                await showStep(2, eventCount === 1 ? 'בודק אירוע אחד...' : `בודק ${eventCount} אירועים...`);
                const result = this.parseAndApplyIcs(icsContent);

                this.config.lastSyncTimestamp = Date.now();
                this.config.lastSyncCount = result.syncedTotal;
                this.saveConfig();

                const successMsg = result.removedDuplicatesCount > 0
                    ? `⚡ סונכרן בהצלחה! ${result.newCount} חדשות, ${result.updatedCount} עודכנו, ${result.removedDuplicatesCount} כפילויות נוקו (${result.syncedTotal} סה״כ ביומן).`
                    : `⚡ סונכרן בהצלחה! ${result.newCount} חדשות, ${result.updatedCount} עודכנו (${result.syncedTotal} סה״כ ביומן).`;
                this.setStatus(successMsg, 'success');

                if (!isSilent && typeof showHudToast === 'function') {
                    const toastMsg = result.removedDuplicatesCount > 0
                        ? `מודל סונכרן: ${result.newCount} חדשות, ${result.updatedCount} עודכנו, ${result.removedDuplicatesCount} כפילויות נוקו 🎓`
                        : `מודל סונכרן: ${result.newCount} חדשות, ${result.updatedCount} עודכנו 🎓`;
                    showHudToast(toastMsg, 'success');
                }

                // If new tasks were found, trigger an NTFY notification
                if (result.newCount > 0 && typeof sendNotification === 'function') {
                    sendNotification(`Semestero ME: נוספו ${result.newCount} מטלות חדשות מהמודל!`, {
                        tag: 'moodle-sync',
                        body: `המטלות עודכנו בעץ הקורסים ומוכנות לביצוע.`
                    });
                }
            } catch (err) {
                if (isSilent) {
                    console.info('[MoodleSync] Background sync skipped:', err && err.message);
                } else {
                    console.error('[MoodleSync] Sync error:', err);
                }
                const cleanUrl = this.sanitizeUrl(this.config.url);

                if (err.message === 'CORS_RESTRICTION' || (err.name === 'TypeError' && err.message.includes('fetch'))) {
                    const downloadHtml = `
                        <div style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:8px;padding:12px;margin-top:8px;font-size:0.85rem;line-height:1.5;text-align:right;">
                            <div style="font-weight:700;color:#f87171;margin-bottom:6px;">⚠️ מגבלת דפדפן (CORS) לשליפה ישירה</div>
                            <div>דפדפן רגיל חוסם שליפה ישירה משרתי הטכניון (באפליקציית ה-Desktop באלקטרון זה פועל ישירות לחלוטין).</div>
                            <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                                <a href="${cleanUrl}" target="_blank" download="icalexport.ics" style="background:#0369a1;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:700;display:inline-flex;align-items:center;gap:6px;box-shadow: none;">
                                    📥 1. לחץ להורדת קובץ היומן מהמודל
                                </a>
                                <label style="background:#047857;color:#fff;padding:8px 14px;border-radius:6px;cursor:pointer;font-weight:700;display:inline-flex;align-items:center;gap:6px;box-shadow: none;">
                                    📂 2. גרור או בחר את הקובץ לכאן
                                    <input type="file" accept=".ics,text/calendar" style="display:none;" onchange="window.MoodleSync && window.MoodleSync.importFromFile(this.files[0])">
                                </label>
                            </div>
                        </div>
                    `;
                    this.setStatus(downloadHtml, 'error');
                } else {
                    const errMsg = this.escapeHtml(err.message || 'שגיאת התחברות');
                    this.setStatus(`שגיאה בסנכרון: ${errMsg}. <span style="cursor:pointer;text-decoration:underline;" id="btn-moodle-retry-mock">לחץ להדמיה (Mock)</span>`, 'error');
                    
                    setTimeout(() => {
                        const mockBtn = document.getElementById('btn-moodle-retry-mock');
                        if (mockBtn) {
                            mockBtn.onclick = () => this.runMockSync();
                        }
                    }, 100);
                }
            } finally {
                this._recordAttempt(url);
                if (modalSyncBtn) {
                    modalSyncBtn.disabled = false;
                    modalSyncBtn.innerText = '🔄 סנכרן מטלות ממודל עכשיו';
                }
            }
        },

        /**
         * Imports from a local .ics file
         */
        importFromFile(file) {
            if (!file) return;
            this.setStatus(`טוען קובץ ${this.escapeHtml(file.name)}...`, 'working');
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const content = e.target.result;
                    const result = this.parseAndApplyIcs(content);
                    const fileStatus = result.removedDuplicatesCount > 0
                        ? `⚡ נטען מקובץ! ${result.newCount} חדשות, ${result.updatedCount} עודכנו, ${result.removedDuplicatesCount} כפילויות נוקו (${result.syncedTotal} סה״כ).`
                        : `⚡ נטען מקובץ! ${result.newCount} חדשות, ${result.updatedCount} עודכנו (${result.syncedTotal} סה״כ).`;
                    this.setStatus(fileStatus, 'success');
                    if (typeof showHudToast === 'function') {
                        showHudToast(`יומן מודל יובא מקובץ בהצלחה (${result.syncedTotal} אירועים) 🎓`, 'success');
                    }
                } catch (err) {
                    console.error('[MoodleSync] File parse error:', err);
                    this.setStatus('שגיאה בפענוח קובץ ה-ICS: ' + err.message, 'error');
                }
            };
            reader.onerror = () => {
                this.setStatus('שגיאה בקריאת הקובץ', 'error');
            };
            reader.readAsText(file);
        },

        /**
         * Core iCalendar VEVENT parser & task distributor
         */
        parseAndApplyIcs(icsText) {
            if (!icsText || !icsText.includes('BEGIN:VCALENDAR')) {
                throw new Error('תוכן היומן אינו בפורמט iCalendar תקין.');
            }

            // Unfold lines that were split across multiple lines with leading whitespace
            const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
            const rawEvents = unfolded.split('BEGIN:VEVENT');

            if (rawEvents.length <= 1) {
                return { newCount: 0, updatedCount: 0, syncedTotal: 0 };
            }

            const now = Date.now();
            // Allow events up to 180 days in the past (previous semester) and unlimited future across the whole year
            const PAST_LOOKBACK_MS = 180 * 24 * 60 * 60 * 1000;
            let newCount = 0;
            let updatedCount = 0;
            let removedDuplicatesCount = 0;
            let syncedTotal = 0;
            let pollsChanged = false;

            if (!window.gameState || !window.gameState.courses) {
                throw new Error('נתוני הקורסים של האפליקציה טרם נטענו.');
            }

            for (let i = 1; i < rawEvents.length; i++) {
                const block = rawEvents[i];

                // Extract UID
                const uidMatch = block.match(/UID:([^\r\n]+)/);
                const uid = uidMatch ? uidMatch[1].trim() : `moodle_evt_${i}`;
                const eventIdMatch = uid.match(/^(\d+)/);
                const eventId = eventIdMatch ? eventIdMatch[1] : uid;

                // Extract Summary
                const summaryMatch = block.match(/SUMMARY:([^\r\n]+)/);
                let summary = summaryMatch ? summaryMatch[1].trim() : '';

                // Filtering non-actionable events (Zoom, lecture/recording links, Panopto, Meet/Teams, attendance, opening notices)
                if (!summary) continue;
                const isPoll = this.isPollItem(summary, '', block);
                if (!isPoll && this.isNonActionableTaskItem(summary, '', block)) {
                    continue;
                }

                // Extract Categories / Course Code
                const catMatch = block.match(/CATEGORIES:([^\r\n]+)/);
                const categoryStr = catMatch ? catMatch[1].trim() : '';
                
                // Match course number: Technion uses 6 or 8 digits (e.g. 034061, 00340061, 01040043, 00340053, 01040228)
                let courseCode = '';
                let rawExtractedCode = '';
                const codeMatch = categoryStr.match(/\b\d{6,8}\b/) || summary.match(/\b\d{6,8}\b/);
                if (codeMatch) {
                    const rawCode = codeMatch[0];
                    rawExtractedCode = rawCode;
                    if (rawCode.length === 8) {
                        const pp = rawCode.substring(0, 2);
                        const ff = rawCode.substring(2, 4);
                        const nnnn = rawCode.substring(4, 8);
                        if (nnnn.startsWith('0')) {
                            if (pp === '00') {
                                courseCode = '0' + ff + nnnn.substring(1);
                            } else if (pp === '01') {
                                courseCode = '1' + ff + nnnn.substring(1);
                            } else {
                                courseCode = rawCode.substring(1, 4) + nnnn.substring(1);
                            }
                        } else {
                            // 4-digit course suffix (e.g. 03940805 or 03501460) - preserve all significant digits
                            courseCode = rawCode.startsWith('0') ? rawCode.substring(1) : rawCode;
                        }
                    } else {
                        courseCode = rawCode;
                    }
                }

                // Extract Dates
                const dtEndMatch = block.match(/DTEND(?:;VALUE=DATE)?:([^\r\n]+)/) || block.match(/DTSTART(?:;VALUE=DATE)?:([^\r\n]+)/);
                if (!dtEndMatch) continue;

                const rawDate = dtEndMatch[1].trim();
                const dueDateObj = this.parseIcsDate(rawDate);
                if (!dueDateObj || isNaN(dueDateObj.getTime())) continue;

                // Keep all upcoming events across the year, plus recent past events within 180 days
                if (dueDateObj.getTime() < now - PAST_LOOKBACK_MS) {
                    continue;
                }

                if (!isPoll) syncedTotal++;

                // Format display date in local Israel timezone (prevents UTC midnight -1 day shift)
                const pad2 = (n) => String(n).padStart(2, '0');
                const formattedDate = `${dueDateObj.getFullYear()}-${pad2(dueDateObj.getMonth() + 1)}-${pad2(dueDateObj.getDate())} ${pad2(dueDateObj.getHours())}:${pad2(dueDateObj.getMinutes())}`;
                const cleanTitle = this.cleanTaskSummary(summary);

                // Target course resolution (check both 6-digit converted and raw 8-digit code)
                let targetCourse = window.gameState.courses[courseCode] || (rawExtractedCode ? window.gameState.courses[rawExtractedCode] : null);
                if (targetCourse && !window.gameState.courses[courseCode] && rawExtractedCode && window.gameState.courses[rawExtractedCode]) {
                    courseCode = rawExtractedCode;
                }
                
                // If course not found directly, check by loose matching or fallback to active courses
                if (!targetCourse && courseCode) {
                    const foundKey = Object.keys(window.gameState.courses).find(k => k.includes(courseCode) || courseCode.includes(k));
                    if (foundKey) {
                        targetCourse = window.gameState.courses[foundKey];
                        courseCode = foundKey;
                    }
                }

                // If still not found, try to locate active course by title in summary
                if (!targetCourse) {
                    const activeCourses = Object.values(window.gameState.courses).filter(c => c.status === 'active');
                    targetCourse = activeCourses.find(c => summary.includes(c.name) || (c.code && summary.includes(c.code)));
                }

                // Fallback: if course is not active yet, or if it belongs to curriculum, activate or match
                if (!targetCourse) {
                    continue;
                }

                if (!Array.isArray(targetCourse.tasks)) {
                    targetCourse.tasks = [];
                }

                // Skip optional written homework sheets for PDE (104228) — only electronic exercises are mandatory
                if (this.isOptionalPdeWrittenSheet(targetCourse.code, cleanTitle)) {
                    continue;
                }

                // Extract URL if available (prioritize direct activity links over calendar redirects)
                let moodleUrl = '';
                const directModMatch = block.match(/https?:\/\/[^\s"<>\'\\]*moodle\d*\.technion\.ac\.il\/mod\/[a-z]+\/view\.php\?id=\d+/i);
                if (directModMatch) {
                    moodleUrl = directModMatch[0];
                } else {
                    const urlMatch = block.match(/URL(?:;[^:]+)?:([^\r\n]+)/i);
                    if (urlMatch && urlMatch[1].trim().startsWith('http') && !urlMatch[1].includes('/calendar/')) {
                        moodleUrl = urlMatch[1].trim();
                    } else {
                        const descMatch = block.match(/DESCRIPTION:([^\r\n]+)/i);
                        const descUrlMatch = (descMatch ? descMatch[1] : block).match(/https?:\/\/[^\s"<>]+/i);
                        if (descUrlMatch && !descUrlMatch[0].includes('/calendar/')) {
                            moodleUrl = descUrlMatch[0];
                        }
                    }
                }

                const incomingMock = {
                    title: cleanTitle,
                    moodleUid: uid,
                    moodleEventId: eventId,
                    moodleUrl: moodleUrl,
                    dueDate: formattedDate,
                    dueTimestamp: dueDateObj.getTime()
                };

                // Skip events that the user explicitly deleted / dismissed from this course
                if (this.isTaskDismissedInRegistry(targetCourse.code, incomingMock)) {
                    continue;
                }

                if (isPoll) {
                    if (this.rememberPoll(window.gameState, targetCourse.code, incomingMock)) pollsChanged = true;
                    continue;
                }

                // Find ALL existing tasks matching this incoming Moodle event (handling duplicates & title edits)
                const matchingIndices = [];
                for (let j = 0; j < targetCourse.tasks.length; j++) {
                    if (this.areTasksDuplicates(targetCourse.tasks[j], incomingMock, targetCourse.name, targetCourse.code)) {
                        matchingIndices.push(j);
                    }
                }

                if (matchingIndices.length > 0) {
                    const primary = targetCourse.tasks[matchingIndices[0]];
                    const isUnifiedSolids = this.isUnifiedSolidsCourse(targetCourse.name, targetCourse.code);
                    let modified = false;

                    // Preserve completion across Moodle/manual sources UNLESS user explicitly reset status after last completion
                    const hasExplicitNonDoneStatus = !!(primary.statusUpdatedAt && primary.completed === false && (primary.status === 'in_progress' || primary.status === 'not_started'));
                    const isAlreadyDone = !hasExplicitNonDoneStatus && (
                                         primary.completed === true || primary.status === 'done' || primary.status === 'submitted' ||
                                         this.isTaskCompletedInRegistry(targetCourse.code, primary) ||
                                         this.isTaskCompletedInRegistry(targetCourse.code, incomingMock));
                    if (isAlreadyDone) {
                        primary.completed = true;
                        primary.status = primary.status === 'submitted' ? 'submitted' : 'done';
                        this.markTaskCompletedInRegistry(targetCourse.code, primary);
                    }

                    // Link both Moodle deliverables into mergedMoodleUids / mergedMoodleEventIds when unified (e.g. 034053)
                    if (isUnifiedSolids && ((primary.moodleUid && primary.moodleUid !== uid) || (primary.moodleEventId && String(primary.moodleEventId) !== String(eventId)))) {
                        primary.mergedMoodleUids = [...new Set([...(primary.mergedMoodleUids || []), primary.moodleUid, uid].filter(Boolean))];
                        primary.mergedMoodleEventIds = [...new Set([...(primary.mergedMoodleEventIds || []), primary.moodleEventId, eventId].filter(Boolean).map(String))];
                        const incomingTs = dueDateObj.getTime();
                        const primaryTs = primary.dueTimestamp || (primary.dueDate ? Date.parse(primary.dueDate) : 0) || 0;
                        if (!primary.dueDate || (incomingTs > 0 && (primaryTs === 0 || incomingTs < primaryTs))) {
                            primary.dueDate = formattedDate;
                            primary.dueTimestamp = incomingTs;
                            modified = true;
                        }
                        if (cleanTitle && /^(שאלון\s*hw|הגשת\s*פתרון|פתרון\s*בכתב)/i.test(String(primary.title || '').trim()) && !/^(שאלון\s*hw|הגשת\s*פתרון|פתרון\s*בכתב)/i.test(cleanTitle)) {
                            primary.title = cleanTitle;
                            modified = true;
                        }
                    } else {
                        // Update due date if changed or postponed by lecturer
                        if (primary.dueDate !== formattedDate || primary.dueTimestamp !== dueDateObj.getTime()) {
                            primary.dueDate = formattedDate;
                            primary.dueTimestamp = dueDateObj.getTime();
                            modified = true;
                        }

                        // Update title if changed or clarified by lecturer
                        if (primary.title !== cleanTitle && cleanTitle) {
                            primary.title = cleanTitle;
                            modified = true;
                        }
                    }

                    if (moodleUrl && primary.moodleUrl !== moodleUrl) {
                        primary.moodleUrl = moodleUrl;
                        modified = true;
                    }

                    if (!primary.moodleUid) primary.moodleUid = uid;
                    if (!primary.moodleEventId) primary.moodleEventId = eventId;
                    primary.source = 'moodle';
                    if (this.isMiluimTask(primary) || this.isMiluimTask(incomingMock)) {
                        primary.isMiluim = true;
                    }

                    if (modified) {
                        updatedCount++;
                    }

                    // If multiple duplicate tasks matched this event, merge & purge redundant copies!
                    if (matchingIndices.length > 1) {
                        for (let k = 1; k < matchingIndices.length; k++) {
                            const duplicate = targetCourse.tasks[matchingIndices[k]];
                            if (duplicate.completed || duplicate.status === 'done') {
                                primary.completed = true;
                                primary.status = 'done';
                                this.markTaskCompletedInRegistry(targetCourse.code, primary);
                            }
                            if (duplicate.pinned) primary.pinned = true;
                            if (duplicate.notes && !primary.notes) primary.notes = duplicate.notes;
                            removedDuplicatesCount++;
                        }
                        const removeSet = new Set(matchingIndices.slice(1));
                        targetCourse.tasks = targetCourse.tasks.filter((_, idx) => !removeSet.has(idx));
                    }
                } else {
                    // Check if this task was previously marked as completed in the registry
                    const wasCompletedBefore = this.isTaskCompletedInRegistry(targetCourse.code, incomingMock);
                    const newTask = {
                        id: `task_moodle_${eventId}_${Date.now()}`,
                        title: cleanTitle,
                        type: this.detectTaskType(cleanTitle),
                        isMiluim: this.isMiluimTask({ title: cleanTitle }),
                        dueDate: formattedDate,
                        dueTimestamp: dueDateObj.getTime(),
                        xp: 50,
                        completed: wasCompletedBefore,
                        status: wasCompletedBefore ? 'done' : 'not_started',
                        moodleUid: uid,
                        moodleEventId: eventId,
                        moodleUrl: moodleUrl,
                        source: 'moodle'
                    };
                    targetCourse.tasks.push(newTask);
                    newCount++;
                }
            }

            // Global course-wide deduplication pass across all courses in gameState
            const dedupReport = this.deduplicateAllTasks();
            removedDuplicatesCount += dedupReport.removedCount;

            // If changes were made, re-evaluate app state and render UI
            if (newCount > 0 || updatedCount > 0 || removedDuplicatesCount > 0 || pollsChanged) {
                if (typeof window.recalculateCourseStates === 'function') {
                    window.recalculateCourseStates();
                }
                if (typeof window.saveState === 'function') {
                    window.saveState();
                }
                if (typeof window.renderUI === 'function') {
                    window.renderUI();
                }
            }

            return { newCount, updatedCount, removedDuplicatesCount, syncedTotal };
        },

        /**
         * Helper: Parse ICS date format e.g. 20261105T215500Z or 20261105
         */
        parseIcsDate(dateStr) {
            const cleaned = dateStr.replace(/[^0-9TZ]/g, '');
            if (cleaned.length === 8) {
                // YYYYMMDD
                const y = parseInt(cleaned.substring(0, 4), 10);
                const m = parseInt(cleaned.substring(4, 6), 10) - 1;
                const d = parseInt(cleaned.substring(6, 8), 10);
                return new Date(y, m, d, 23, 59, 0);
            }
            if (cleaned.includes('T')) {
                const parts = cleaned.split('T');
                const dPart = parts[0];
                const tPart = parts[1];
                const y = parseInt(dPart.substring(0, 4), 10);
                const m = parseInt(dPart.substring(4, 6), 10) - 1;
                const d = parseInt(dPart.substring(6, 8), 10);

                const hh = parseInt(tPart.substring(0, 2), 10) || 0;
                const mm = parseInt(tPart.substring(2, 4), 10) || 0;
                const ss = parseInt(tPart.substring(4, 6), 10) || 0;

                if (cleaned.endsWith('Z')) {
                    return new Date(Date.UTC(y, m, d, hh, mm, ss));
                }
                return new Date(y, m, d, hh, mm, ss);
            }
            return new Date(dateStr);
        },

        /**
         * Realistic Mock Simulation for demonstration
         */
        runMockSync() {
            this.setStatus('מריץ סימולציית סנכרון ממודל הטכניון...', 'working');
            
            setTimeout(() => {
                const toIcsDate = (daysAhead) => {
                    const d = new Date(Date.now() + daysAhead * 86400000);
                    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}T215900Z`;
                };
                const d1 = toIcsDate(3);
                const d2 = toIcsDate(6);
                const d3 = toIcsDate(9);
                const sampleIcs = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Moodle Technion//NONSGML//HE
BEGIN:VEVENT
UID:987101@moodle26.technion.ac.il
SUMMARY:תרגיל בית 4 - מאמצים משולבים וקריטריוני כשל
CATEGORIES:00340053.201
DTSTART:${d1}
DTEND:${d1}
DESCRIPTION:הגשה במודל עד שעה 23:59
END:VEVENT
BEGIN:VEVENT
UID:987102@moodle26.technion.ac.il
SUMMARY:תרגיל בית 2 - פוטנציאל חשמלי וקיבול
CATEGORIES:01140052.201
DTSTART:${d2}
DTEND:${d2}
DESCRIPTION:תרגיל שבועי בפיסיקה 2
END:VEVENT
BEGIN:VEVENT
UID:987103@moodle26.technion.ac.il
SUMMARY:תרגיל בית 2 - החוק הראשון של התרמודינמיקה
CATEGORIES:00340035.201
DTSTART:${d3}
DTEND:${d3}
DESCRIPTION:הגשת תרגיל בית בתרמודינמיקה 1
END:VEVENT
END:VCALENDAR`;

                const result = this.parseAndApplyIcs(sampleIcs);
                if (typeof global.renderNotionTasksTable === 'function') global.renderNotionTasksTable();
                if (typeof global.renderNotionHomeworkPolicyStrip === 'function') global.renderNotionHomeworkPolicyStrip();
                if (typeof global.renderTasksReminderBanner === 'function') global.renderTasksReminderBanner();
                this.setStatus(`⚡ סימולציה הושלמה! נוצרו ${result.newCount} מטלות מודל אותנטיות.`, 'success');
                if (typeof showHudToast === 'function') {
                    showHudToast(`סימולציית מודל: נוספו ${result.newCount} מטלות בסמסטר הפעיל 🎯`, 'success');
                }
            }, 800);
        }
    };

    global.MoodleSync = MoodleSync;

    // Auto-init on DOMContentLoaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => MoodleSync.init());
    } else {
        MoodleSync.init();
    }

})(typeof window !== 'undefined' ? window : this);

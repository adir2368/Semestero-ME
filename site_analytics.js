// Semestero ME - Site Telemetry & Developer Product Analytics Engine (v3.4.2)
// Tracks total users, offline launches (PWA cached/no network), guest visits,
// active foreground duration, per-tab usage, and developer-only cohort/user charts.

(function(window) {
    'use strict';

    const SUPABASE_URL = 'https://asxpbepuvhbafsjlogag.supabase.co';
    const SUPABASE_KEY = 'sb_publishable_BdrsUJFsNOGssCY7Gv7eNQ_UXkm2zFy';

    const LOCAL_TOTAL_KEY = 'ast_telemetry_local_total';
    const LOCAL_OFFLINE_KEY = 'ast_telemetry_local_offline';
    const LOCAL_GUEST_KEY = 'ast_telemetry_local_guest';
    const PENDING_OFFLINE_KEY = 'ast_telemetry_pending_offline';
    const PENDING_GUEST_KEY = 'ast_telemetry_pending_guest';
    const SESSION_TRACKED_KEY = 'ast_telemetry_session_recorded';
    const USER_TELEMETRY_PREFIX = 'ast_usage_telemetry_v1_';
    const MAX_DAILY_KEYS = 45;

    const MODULE_KEYS = ['curriculum', 'planner', 'tasks', 'calendar', 'study', 'today', 'settings'];
    const MODULE_META = {
        curriculum: { label: 'מפת קורסים', icon: '🗺️', color: '#38bdf8' },
        planner: { label: 'תכנון תואר', icon: '📐', color: '#818cf8' },
        tasks: { label: 'משימות והגשות', icon: '✅', color: '#34d399' },
        calendar: { label: 'מערכת ולוח שנה', icon: '🗓️', color: '#fbbf24' },
        study: { label: 'מעקב למידה (פנגייה)', icon: '📖', color: '#c084fc' },
        today: { label: 'היום / דשבורד', icon: '📅', color: '#22d3ee' },
        settings: { label: 'הגדרות וחיבורים', icon: '⚙️', color: '#94a3b8' }
    };

    const PLATFORM_LABELS = {
        'electron': 'Desktop (Electron)',
        'android-apk': 'Android APK',
        'pwa-standalone': 'PWA מותקן',
        'mobile-web': 'דפדפן מובייל',
        'desktop-web': 'דפדפן מחשב'
    };

    function escapeAnalyticsHtml(str) {
        if (typeof window !== 'undefined' && window.__semesteroUtils && typeof window.__semesteroUtils.escapeHtml === 'function') {
            return window.__semesteroUtils.escapeHtml(str);
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // The database only answers through functions; the owner's session token unlocks the statistics.
    async function callCloud(fn, args) {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
            method: 'POST',
            headers: { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify(args)
        });
        const data = res && res.ok ? await res.json() : null;
        return data || { error: 'network' };
    }

    function getSessionToken() {
        try {
            return (window.AuthSync && typeof window.AuthSync.getCloudToken === 'function' && window.AuthSync.getCloudToken()) || null;
        } catch (e) {
            return null;
        }
    }

    function isAutomatedTestBrowser() {
        try {
            if (typeof navigator !== 'undefined' && navigator.webdriver === true) return true;
            if (typeof navigator !== 'undefined' && /HeadlessChrome/i.test(navigator.userAgent || '')) return true;
            const search = (typeof window !== 'undefined' && window.location && window.location.search) ? window.location.search : '';
            if (/[?&]qa(_|=)/i.test(search)) return true;
        } catch (e) {}
        return false;
    }

    function getTodayKey(dateObj) {
        const d = dateObj instanceof Date ? dateObj : new Date();
        if (Number.isNaN(d.getTime())) return '';
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function getDayKeyFromIso(isoStr) {
        if (!isoStr) return '';
        const d = new Date(isoStr);
        return Number.isNaN(d.getTime()) ? '' : getTodayKey(d);
    }

    function buildDateRangeKeys(rangeDays) {
        const n = Math.max(7, Math.min(30, Number(rangeDays) || 14));
        const keys = [];
        const base = new Date();
        base.setHours(12, 0, 0, 0);
        for (let i = n - 1; i >= 0; i--) {
            const d = new Date(base.getTime() - i * 86400000);
            keys.push(getTodayKey(d));
        }
        return keys;
    }

    function pruneDayMap(mapObj, maxKeys = MAX_DAILY_KEYS) {
        if (!mapObj || typeof mapObj !== 'object') return {};
        const keys = Object.keys(mapObj).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
        if (keys.length <= maxKeys) {
            const out = {};
            keys.forEach(k => { out[k] = mapObj[k]; });
            return out;
        }
        const out = {};
        keys.slice(keys.length - maxKeys).forEach(k => { out[k] = mapObj[k]; });
        return out;
    }

    function createEmptyTabMap() {
        const out = {};
        MODULE_KEYS.forEach(k => { out[k] = 0; });
        return out;
    }

    function normalizeTabKey(rawTab) {
        const t = String(rawTab || '').toLowerCase().trim();
        if (!t) return 'curriculum';
        if (t === 'timetable' || t === 'schedule' || t === 'calendar' || t === 'events') return 'calendar';
        if (t === 'study' || t === 'pangea' || t === 'learning' || t === 'attendance') return 'study';
        if (t === 'planner' || t === 'degree') return 'planner';
        if (t === 'tasks' || t === 'notion' || t === 'homework') return 'tasks';
        if (t === 'today' || t === 'dashboard' || t === 'home') return 'today';
        if (t === 'settings' || t === 'prefs' || t === 'profile') return 'settings';
        return 'curriculum';
    }

    function getActiveTabKey() {
        try {
            if (typeof document !== 'undefined' && document.body && typeof document.body.getAttribute === 'function') {
                const attr = document.body.getAttribute('data-active-tab');
                if (attr) return normalizeTabKey(attr);
            }
            if (typeof window !== 'undefined' && window.currentActiveTab) {
                return normalizeTabKey(window.currentActiveTab);
            }
        } catch (e) {}
        return 'curriculum';
    }

    function detectPlatformTag() {
        try {
            const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            if (typeof window !== 'undefined' && (window.electronAPI || /Electron\//i.test(ua))) {
                return 'electron';
            }
            if (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
                return 'android-apk';
            }
            if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) {
                return 'pwa-standalone';
            }
            if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
                return 'mobile-web';
            }
        } catch (e) {}
        return 'desktop-web';
    }

    function getActiveUidSafe() {
        try {
            if (window.AuthSync && typeof window.AuthSync.isLoggedIn === 'function' && window.AuthSync.isLoggedIn()) {
                const u = typeof window.AuthSync.getActiveUser === 'function' ? window.AuthSync.getActiveUser() : null;
                if (u && u.id && u.id !== 'guest') return String(u.id);
            }
        } catch (e) {}
        return 'guest';
    }

    function isDeveloperActive() {
        try {
            return !!(window.AuthSync && typeof window.AuthSync.isAdirActive === 'function' && window.AuthSync.isAdirActive());
        } catch (e) {
            return false;
        }
    }

    function createEmptyUserTelemetry() {
        return {
            totalVisits: 0,
            totalActiveMinutes: 0,
            firstSeenIso: null,
            lastSeenIso: null,
            platform: detectPlatformTag(),
            dailyVisits: {},
            dailyMinutes: {},
            tabMinutes: createEmptyTabMap(),
            tabVisits: createEmptyTabMap()
        };
    }

    function normalizeUserTelemetry(raw) {
        const base = createEmptyUserTelemetry();
        if (!raw || typeof raw !== 'object') return base;
        base.totalVisits = Math.max(0, Number(raw.totalVisits ?? raw.visits) || 0);
        base.totalActiveMinutes = Math.max(0, Math.round((Number(raw.totalActiveMinutes ?? raw.active_minutes) || 0) * 100) / 100);
        base.firstSeenIso = raw.firstSeenIso || null;
        base.lastSeenIso = raw.lastSeenIso || raw.last_seen || null;
        base.platform = PLATFORM_LABELS[raw.platform] ? raw.platform : detectPlatformTag();

        const rawDV = raw.dailyVisits || raw.daily_visits;
        if (rawDV && typeof rawDV === 'object') {
            Object.keys(rawDV).forEach(k => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
                    base.dailyVisits[k] = Math.max(0, Number(rawDV[k]) || 0);
                }
            });
            base.dailyVisits = pruneDayMap(base.dailyVisits);
        }

        const rawDM = raw.dailyMinutes || raw.daily_minutes;
        if (rawDM && typeof rawDM === 'object') {
            Object.keys(rawDM).forEach(k => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
                    base.dailyMinutes[k] = Math.max(0, Math.round((Number(rawDM[k]) || 0) * 100) / 100);
                }
            });
            base.dailyMinutes = pruneDayMap(base.dailyMinutes);
        }

        const rawTM = raw.tabMinutes || raw.tab_minutes;
        if (rawTM && typeof rawTM === 'object') {
            MODULE_KEYS.forEach(k => {
                base.tabMinutes[k] = Math.max(0, Math.round((Number(rawTM[k]) || 0) * 100) / 100);
            });
        }

        const rawTV = raw.tabVisits || raw.tab_visits;
        if (rawTV && typeof rawTV === 'object') {
            MODULE_KEYS.forEach(k => {
                base.tabVisits[k] = Math.max(0, Number(rawTV[k]) || 0);
            });
        }

        return base;
    }

    function mergeDayNumberMaps(a, b) {
        const out = {};
        if (a && typeof a === 'object') {
            Object.keys(a).forEach(k => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(k)) out[k] = Math.max(0, Number(a[k]) || 0);
            });
        }
        if (b && typeof b === 'object') {
            Object.keys(b).forEach(k => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(k)) {
                    out[k] = Math.max(out[k] || 0, Math.max(0, Number(b[k]) || 0));
                }
            });
        }
        return pruneDayMap(out);
    }

    function mergeTabMaps(a, b) {
        const out = createEmptyTabMap();
        MODULE_KEYS.forEach(k => {
            const va = (a && typeof a === 'object') ? Math.max(0, Number(a[k]) || 0) : 0;
            const vb = (b && typeof b === 'object') ? Math.max(0, Number(b[k]) || 0) : 0;
            out[k] = Math.round(Math.max(va, vb) * 100) / 100;
        });
        return out;
    }

    function formatDurationMinutes(minutes) {
        const m = Math.max(0, Number(minutes) || 0);
        if (m < 1) {
            const sec = Math.round(m * 60);
            return sec > 0 ? `${sec} שנ׳` : '0 דק׳';
        }
        if (m < 60) {
            return `${Math.round(m * 10) / 10} דק׳`;
        }
        const hours = Math.floor(m / 60);
        const rem = Math.round(m % 60);
        return rem > 0 ? `${hours} שע׳ ${rem} דק׳` : `${hours} שע׳`;
    }

    function formatRelativeDays(isoStr) {
        if (!isoStr) return 'לא ידוע';
        const ts = new Date(isoStr).getTime();
        if (Number.isNaN(ts)) return 'לא ידוע';
        const diffMs = Math.max(0, Date.now() - ts);
        const mins = Math.floor(diffMs / 60000);
        if (mins < 2) return 'עכשיו';
        if (mins < 60) return `לפני ${mins} דק׳`;
        const hours = Math.floor(mins / 60);
        if (hours < 24) return `לפני ${hours} שע׳`;
        const days = Math.floor(hours / 24);
        if (days === 1) return 'אתמול';
        return `לפני ${days} ימים`;
    }

    function safeClamp(val, min, max, fallback) {
        const num = Number(val);
        if (!Number.isFinite(num)) return fallback;
        return Math.max(min, Math.min(max, num));
    }

    function renderDualSeriesSvg(points, opts) {
        const options = opts || {};
        const width = 620;
        const height = 212;
        const padLeft = 36;
        const padRight = 38;
        const padTop = 28;
        const padBottom = 38;
        const plotW = width - padLeft - padRight;
        const plotH = height - padTop - padBottom;

        if (!Array.isArray(points) || points.length === 0) {
            return `<div class="v342-sa-empty-chart">אין עדיין נתוני היסטוריה יומית בטווח הנבחר.</div>`;
        }

        const maxVisits = Math.max(1, ...points.map(p => Number(p.visits) || 0));
        const maxMinutes = Math.max(1, ...points.map(p => Number(p.minutes) || 0));
        const hasAnyData = points.some(p => (Number(p.visits) || 0) > 0 || (Number(p.minutes) || 0) > 0);

        const stepX = plotW / points.length;
        const barW = Math.max(5, Math.min(26, stepX * 0.56));
        const labelStride = points.length <= 10 ? 1 : (points.length <= 16 ? 2 : 4);

        let gridLines = '';
        for (let i = 0; i <= 3; i++) {
            const frac = i / 3;
            const y = padTop + plotH - frac * plotH;
            const tickLeft = Math.round(maxVisits * frac * 10) / 10;
            const tickRight = Math.round(maxMinutes * frac * 10) / 10;
            gridLines += `
                <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${(width - padRight).toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.16)" stroke-width="1" />
                <text x="${padLeft - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#7dd3fc" font-size="9" font-family="monospace">${tickLeft % 1 === 0 ? tickLeft : tickLeft.toFixed(1)}</text>
                <text x="${width - padRight + 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="start" fill="#6ee7b7" font-size="9" font-family="monospace">${tickRight % 1 === 0 ? tickRight : tickRight.toFixed(1)}</text>
            `;
        }

        let barsHtml = '';
        let lineCoords = [];
        let dotsHtml = '';
        let labelsHtml = '';

        points.forEach((p, idx) => {
            const visits = Math.max(0, Number(p.visits) || 0);
            const mins = Math.max(0, Number(p.minutes) || 0);
            const cx = padLeft + idx * stepX + stepX / 2;
            const barH = visits > 0 ? Math.max(4, (visits / maxVisits) * plotH) : 0;
            const barY = padTop + plotH - barH;
            const parts = String(p.dateKey || '').split('-');
            const shortLbl = parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(p.dateKey || '');
            const tipText = escapeAnalyticsHtml(`${shortLbl}: ${visits} ${options.barUnitLabel || 'כניסות/פעילות'} | ${mins} דק׳ שימוש`);

            if (barH > 0) {
                barsHtml += `
                    <rect x="${(cx - barW / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="rgba(56, 189, 248, 0.78)" stroke="rgba(125, 211, 252, 0.9)" stroke-width="0.6">
                        <title>${tipText}</title>
                    </rect>
                `;
                if (points.length <= 16 || visits >= maxVisits * 0.45) {
                    barsHtml += `<text x="${cx.toFixed(1)}" y="${Math.max(12, barY - 4).toFixed(1)}" text-anchor="middle" fill="#e0f2fe" font-size="9" font-weight="700" font-family="monospace">${visits}</text>`;
                }
            }

            const ly = padTop + plotH - (mins / maxMinutes) * plotH;
            lineCoords.push(`${cx.toFixed(1)},${ly.toFixed(1)}`);
            if (mins > 0) {
                dotsHtml += `
                    <circle cx="${cx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3.6" fill="#10b981" stroke="#0b1120" stroke-width="1.2">
                        <title>${tipText}</title>
                    </circle>
                `;
            }

            if (idx % labelStride === 0 || idx === points.length - 1) {
                labelsHtml += `<text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle" fill="#94a3b8" font-size="9" font-family="monospace">${escapeAnalyticsHtml(shortLbl)}</text>`;
            }
        });

        const polylineHtml = lineCoords.length > 1
            ? `<polyline points="${lineCoords.join(' ')}" fill="none" stroke="#34d399" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" opacity="${hasAnyData ? '0.92' : '0.3'}" />`
            : '';

        const axisTitleBar = escapeAnalyticsHtml(options.barLegend || 'כניסות / סשנים פעילים');
        const axisTitleLine = escapeAnalyticsHtml(options.lineLegend || 'דקות שימוש פעיל');

        return `
            <div class="v342-sa-svg-wrap" dir="ltr">
                <svg viewBox="0 0 ${width} ${height}" class="v342-sa-svg" role="img" aria-label="${escapeAnalyticsHtml(options.ariaLabel || 'תרשים כניסות וזמן שימוש')}">
                    ${gridLines}
                    ${barsHtml}
                    ${polylineHtml}
                    ${dotsHtml}
                    ${labelsHtml}
                </svg>
                <div class="v342-sa-legend" dir="rtl">
                    <span class="v342-sa-legend-item"><span class="v342-sa-swatch" style="background:#38bdf8;"></span>${axisTitleBar}</span>
                    <span class="v342-sa-legend-item"><span class="v342-sa-swatch-line" style="background:#34d399;"></span>${axisTitleLine}</span>
                    ${!hasAnyData ? '<span class="v342-sa-legend-note">אין פעילות מתועדת בטווח זה עדיין — מדידת הזמן הפעיל תצטבר אוטומטית מהיום.</span>' : ''}
                </div>
            </div>
        `;
    }

    function renderModuleBreakdownHtml(tabMinutesMap, tabVisitsMap) {
        const rows = MODULE_KEYS.map(key => {
            const meta = MODULE_META[key];
            const mins = Math.max(0, Number((tabMinutesMap && tabMinutesMap[key]) || 0));
            const visits = Math.max(0, Number((tabVisitsMap && tabVisitsMap[key]) || 0));
            return { key, meta, mins, visits };
        });
        const totalMins = rows.reduce((acc, r) => acc + r.mins, 0);
        const totalVisits = rows.reduce((acc, r) => acc + r.visits, 0);
        const sorted = rows.slice().sort((a, b) => (b.mins - a.mins) || (b.visits - a.visits));

        if (totalMins <= 0 && totalVisits <= 0) {
            return `<div class="v342-sa-empty-chart">מדידת זמן לפי חלונית הופעלה ב-v3.4.2 ותתחיל להציג חלוקה אמיתית עם השימוש הבא.</div>`;
        }

        const baseMax = totalMins > 0
            ? Math.max(0.1, ...sorted.map(r => r.mins))
            : Math.max(1, ...sorted.map(r => r.visits));

        return `
            <div class="v342-sa-bars-list">
                ${sorted.map(r => {
                    const metric = totalMins > 0 ? r.mins : r.visits;
                    const pctWidth = metric > 0 ? Math.max(4, Math.round((metric / baseMax) * 100)) : 0;
                    const sharePct = totalMins > 0
                        ? Math.round((r.mins / totalMins) * 100)
                        : (totalVisits > 0 ? Math.round((r.visits / totalVisits) * 100) : 0);
                    return `
                        <div class="v342-sa-bar-row">
                            <div class="v342-sa-bar-head">
                                <span class="v342-sa-bar-label">${r.meta.icon} ${escapeAnalyticsHtml(r.meta.label)}</span>
                                <span class="v342-sa-bar-val">${totalMins > 0 ? escapeAnalyticsHtml(formatDurationMinutes(r.mins)) : `${r.visits} כניסות`} <small>(${sharePct}%)</small></span>
                            </div>
                            <div class="v342-sa-bar-track">
                                <div class="v342-sa-bar-fill" style="width:${pctWidth}%; background:${r.meta.color};"></div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        `;
    }

    const SiteAnalytics = {
        stats: {
            registeredUsersCount: 0,
            registeredUsers: [],
            cloudOfflineVisits: 0,
            cloudGuestVisits: 0,
            cloudTotalVisits: 0,
            dailySeries: {},
            moduleMinutes: createEmptyTabMap(),
            userRollups: {},
            localOfflineVisits: 0,
            localGuestVisits: 0,
            localTotalVisits: 0,
            lastUpdated: null,
            isLoading: false
        },
        uiState: {
            activeTab: 'overview',
            rangeDays: 14,
            selectedUserId: null,
            userSearch: '',
            userSort: 'recent'
        },
        _lastInteractionTs: Date.now(),
        _pendingCloudSeconds: 0,
        _pendingTabSeconds: createEmptyTabMap(),
        _engagementInitialized: false,
        _delegatedBound: false,
        _engagementInterval: null,

        init() {
            this.initWebVitalsMonitor();
            this.loadLocalCounts();
            this.initEngagementTracker();

            // Defer non-critical analytics recording to browser idle time to optimize TBT and FCP
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(() => this.recordSession(), { timeout: 3500 });
            } else {
                setTimeout(() => this.recordSession(), 2500);
            }

            if (typeof window.addEventListener === 'function') {
                window.addEventListener('online', () => {
                    console.log('[SiteAnalytics] Network reconnected - syncing pending offline telemetry...');
                    this.syncPendingOfflineVisits();
                });
            }

            // Update stats badge in Settings once idle and fetch stats if Adir is active
            const refreshPills = () => {
                this.updateSettingsPills();
                if (isDeveloperActive()) {
                    this.fetchStats();
                }
            };
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(refreshPills, { timeout: 2000 });
            } else {
                setTimeout(refreshPills, 1200);
            }
        },

        // ==========================================================================
        // App-Performance Toolkit (30/31): Core Web Vitals Real-User Monitoring (RUM)
        // ==========================================================================
        initWebVitalsMonitor() {
            window.__semestero_vitals = window.__semestero_vitals || {
                lcp: null,
                cls: 0,
                fid: null,
                inp: null,
                longTasksCount: 0,
                maxLongTaskMs: 0
            };

            if (typeof PerformanceObserver === 'undefined') return;

            // 1. Largest Contentful Paint (LCP) - Target: < 2500ms
            try {
                const lcpObserver = new PerformanceObserver((entryList) => {
                    const entries = entryList.getEntries();
                    const lastEntry = entries[entries.length - 1];
                    if (lastEntry) {
                        window.__semestero_vitals.lcp = Math.round(lastEntry.startTime);
                    }
                });
                lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
            } catch (e) {}

            // 2. Cumulative Layout Shift (CLS) - Target: < 0.1
            try {
                let clsValue = 0;
                const clsObserver = new PerformanceObserver((entryList) => {
                    for (const entry of entryList.getEntries()) {
                        if (!entry.hadRecentInput) {
                            clsValue += entry.value;
                            window.__semestero_vitals.cls = Number(clsValue.toFixed(4));
                        }
                    }
                });
                clsObserver.observe({ type: 'layout-shift', buffered: true });
            } catch (e) {}

            // 3. First Input Delay (FID) / Interaction to Next Paint (INP) - Target: < 200ms
            try {
                const fidObserver = new PerformanceObserver((entryList) => {
                    const firstInput = entryList.getEntries()[0];
                    if (firstInput) {
                        window.__semestero_vitals.fid = Math.round(firstInput.processingStart - firstInput.startTime);
                    }
                });
                fidObserver.observe({ type: 'first-input', buffered: true });
            } catch (e) {}

            // 4. Long Tasks Monitor (> 50ms blocking main thread)
            try {
                const longTaskObserver = new PerformanceObserver((entryList) => {
                    for (const entry of entryList.getEntries()) {
                        window.__semestero_vitals.longTasksCount++;
                        if (entry.duration > window.__semestero_vitals.maxLongTaskMs) {
                            window.__semestero_vitals.maxLongTaskMs = Math.round(entry.duration);
                        }
                    }
                });
                longTaskObserver.observe({ type: 'longtask', buffered: true });
            } catch (e) {}
        },

        // App-Performance Toolkit (18/31): User Timing Marks & Measures Trace
        startTrace(name) {
            if (typeof performance !== 'undefined' && performance.mark) {
                performance.mark(name + '_start');
            }
        },
        endTrace(name) {
            if (typeof performance !== 'undefined' && performance.mark && performance.measure) {
                try {
                    performance.mark(name + '_end');
                    performance.measure('[SemesteroTrace] ' + name, name + '_start', name + '_end');
                } catch (e) {}
            }
        },

        // ==========================================================================
        // v3.4.2 Passive Foreground Engagement & Per-Tab Duration Tracker
        // ==========================================================================
        getLocalUserTelemetry(uid) {
            const safeUid = uid ? String(uid) : getActiveUidSafe();
            try {
                const raw = localStorage.getItem(USER_TELEMETRY_PREFIX + safeUid);
                if (raw) return normalizeUserTelemetry(JSON.parse(raw));
            } catch (e) {}
            return createEmptyUserTelemetry();
        },

        saveLocalUserTelemetry(uid, data) {
            const safeUid = uid ? String(uid) : getActiveUidSafe();
            const normalized = normalizeUserTelemetry(data);
            try {
                localStorage.setItem(USER_TELEMETRY_PREFIX + safeUid, JSON.stringify(normalized));
            } catch (e) {}
            // Mirror additively into authenticated user's gameState.usageTelemetry for cloud sync
            try {
                if (safeUid !== 'guest' && window.gameState && typeof window.gameState === 'object') {
                    window.gameState.usageTelemetry = normalized;
                }
            } catch (e) {}
            return normalized;
        },

        recordEngagementTick(seconds = 30, explicitTab = null) {
            const sec = Math.max(0, Number(seconds) || 0);
            if (sec <= 0) return;
            const uid = getActiveUidSafe();
            const tel = this.getLocalUserTelemetry(uid);
            const todayKey = getTodayKey();
            const nowIso = new Date().toISOString();
            const tabKey = explicitTab ? normalizeTabKey(explicitTab) : getActiveTabKey();
            const minutesDelta = Math.round((sec / 60) * 100) / 100;

            tel.totalActiveMinutes = Math.round((tel.totalActiveMinutes + minutesDelta) * 100) / 100;
            if (!tel.firstSeenIso) tel.firstSeenIso = nowIso;
            tel.lastSeenIso = nowIso;
            tel.platform = detectPlatformTag();
            tel.dailyMinutes[todayKey] = Math.round(((Number(tel.dailyMinutes[todayKey]) || 0) + minutesDelta) * 100) / 100;
            tel.tabMinutes[tabKey] = Math.round(((Number(tel.tabMinutes[tabKey]) || 0) + minutesDelta) * 100) / 100;

            this.saveLocalUserTelemetry(uid, tel);

            this._pendingCloudSeconds += sec;
            this._pendingTabSeconds[tabKey] = (Number(this._pendingTabSeconds[tabKey]) || 0) + sec;
        },

        recordTabVisit(rawTab) {
            const tabKey = normalizeTabKey(rawTab);
            const uid = getActiveUidSafe();
            const tel = this.getLocalUserTelemetry(uid);
            tel.tabVisits[tabKey] = (Number(tel.tabVisits[tabKey]) || 0) + 1;
            tel.lastSeenIso = new Date().toISOString();
            this.saveLocalUserTelemetry(uid, tel);
        },

        initEngagementTracker() {
            if (this._engagementInitialized) return;
            if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
            this._engagementInitialized = true;
            this._lastInteractionTs = Date.now();

            const markActive = () => {
                this._lastInteractionTs = Date.now();
            };

            ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click'].forEach(evtName => {
                try {
                    document.addEventListener(evtName, markActive, { passive: true, capture: true });
                } catch (e) {}
            });

            try {
                document.addEventListener('click', (evt) => {
                    const target = evt && evt.target;
                    if (!target || typeof target.closest !== 'function') return;
                    const tabBtn = target.closest('[data-workspace-tab], .hud-tab-btn, .v331-subtab-btn');
                    if (!tabBtn) return;
                    const rawTab = tabBtn.getAttribute('data-workspace-tab') || tabBtn.getAttribute('data-tab') || '';
                    if (rawTab) {
                        this.recordTabVisit(rawTab);
                    } else {
                        setTimeout(() => this.recordTabVisit(getActiveTabKey()), 50);
                    }
                }, { passive: true });
            } catch (e) {}

            try {
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'hidden' && this._pendingCloudSeconds >= 15 && navigator.onLine !== false && !isAutomatedTestBrowser()) {
                        this.flushEngagementToCloud();
                    }
                });
            } catch (e) {}

            if (typeof setInterval === 'function' && !this._engagementInterval) {
                const timer = setInterval(() => {
                    const isVisible = !document.visibilityState || document.visibilityState === 'visible';
                    const isRecentlyActive = (Date.now() - this._lastInteractionTs) <= 180000;
                    if (!isVisible || !isRecentlyActive) return;
                    this.recordEngagementTick(30);
                    if (this._pendingCloudSeconds >= 180 && navigator.onLine !== false && !isAutomatedTestBrowser()) {
                        this.flushEngagementToCloud();
                    }
                }, 30000);
                if (timer && typeof timer.unref === 'function') timer.unref();
                this._engagementInterval = timer;
            }
        },

        // This user's own usage summary, added to the statistics only while signed in
        buildUserRollup() {
            const uid = getActiveUidSafe();
            if (uid === 'guest') return null;
            const uTel = this.getLocalUserTelemetry(uid);
            return {
                visits: uTel.totalVisits,
                active_minutes: uTel.totalActiveMinutes,
                last_seen: uTel.lastSeenIso || new Date().toISOString(),
                platform: uTel.platform,
                daily_visits: pruneDayMap(uTel.dailyVisits, 35),
                daily_minutes: pruneDayMap(uTel.dailyMinutes, 35),
                tab_minutes: uTel.tabMinutes
            };
        },

        async flushEngagementToCloud() {
            const pendingSec = this._pendingCloudSeconds;
            if (pendingSec <= 0) return;
            if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
            if (isAutomatedTestBrowser()) return;

            const pendingTabs = this._pendingTabSeconds;
            this._pendingCloudSeconds = 0;
            this._pendingTabSeconds = createEmptyTabMap();
            const tabs = {};
            MODULE_KEYS.forEach(k => {
                const minutes = Math.round(((Number(pendingTabs[k]) || 0) / 60) * 100) / 100;
                if (minutes > 0) tabs[k] = minutes;
            });
            try {
                await callCloud('sem_track', {
                    p_token: getSessionToken(),
                    p_delta: { minutes: Math.round((pendingSec / 60) * 100) / 100, tabs, rollup: this.buildUserRollup() }
                });
            } catch (err) {
                console.warn('[SiteAnalytics] Engagement flush skipped:', err);
            }
        },

        loadLocalCounts() {
            this.stats.localTotalVisits = parseInt(localStorage.getItem(LOCAL_TOTAL_KEY) || '0', 10);
            this.stats.localOfflineVisits = parseInt(localStorage.getItem(LOCAL_OFFLINE_KEY) || '0', 10);
            this.stats.localGuestVisits = parseInt(localStorage.getItem(LOCAL_GUEST_KEY) || '0', 10);
        },

        recordSession() {
            const isOnline = navigator.onLine !== false;
            const alreadyTrackedThisTabSession = sessionStorage.getItem(SESSION_TRACKED_KEY);
            if (alreadyTrackedThisTabSession) return;

            sessionStorage.setItem(SESSION_TRACKED_KEY, Date.now().toString());

            const isGuest = !(window.AuthSync && typeof window.AuthSync.isLoggedIn === 'function' && window.AuthSync.isLoggedIn());
            const uid = isGuest ? 'guest' : getActiveUidSafe();
            const todayKey = getTodayKey();
            const nowIso = new Date().toISOString();
            const activeTab = getActiveTabKey();

            this.stats.localTotalVisits++;
            localStorage.setItem(LOCAL_TOTAL_KEY, this.stats.localTotalVisits.toString());

            // Update per-user engagement store locally
            const uTel = this.getLocalUserTelemetry(uid);
            uTel.totalVisits++;
            uTel.dailyVisits[todayKey] = (Number(uTel.dailyVisits[todayKey]) || 0) + 1;
            uTel.tabVisits[activeTab] = (Number(uTel.tabVisits[activeTab]) || 0) + 1;
            if (!uTel.firstSeenIso) uTel.firstSeenIso = nowIso;
            uTel.lastSeenIso = nowIso;
            uTel.platform = detectPlatformTag();
            this.saveLocalUserTelemetry(uid, uTel);

            if (isGuest) {
                this.stats.localGuestVisits++;
                localStorage.setItem(LOCAL_GUEST_KEY, this.stats.localGuestVisits.toString());
            }

            if (!isOnline) {
                this.stats.localOfflineVisits++;
                localStorage.setItem(LOCAL_OFFLINE_KEY, this.stats.localOfflineVisits.toString());

                const pendingOffline = (parseInt(localStorage.getItem(PENDING_OFFLINE_KEY) || '0', 10) || 0) + 1;
                localStorage.setItem(PENDING_OFFLINE_KEY, pendingOffline.toString());

                if (isGuest) {
                    const pendingGuest = (parseInt(localStorage.getItem(PENDING_GUEST_KEY) || '0', 10) || 0) + 1;
                    localStorage.setItem(PENDING_GUEST_KEY, pendingGuest.toString());
                }

                console.log('[SiteAnalytics] App opened OFFLINE. Pending offline count:', pendingOffline);
                return;
            }

            if (!isAutomatedTestBrowser()) {
                this.pingCloudTelemetry(isGuest, false);
            }
        },

        async pingCloudTelemetry(isGuest, offlineOnly = false) {
            try {
                const pendingOffline = Math.max(0, parseInt(localStorage.getItem(PENDING_OFFLINE_KEY) || '0', 10) || 0);
                const pendingGuest = Math.max(0, parseInt(localStorage.getItem(PENDING_GUEST_KEY) || '0', 10) || 0);

                const deltaTotal = (offlineOnly ? 0 : 1) + pendingOffline;
                const deltaGuest = (offlineOnly ? 0 : (isGuest ? 1 : 0)) + pendingGuest;
                const deltaOffline = pendingOffline;
                if (deltaTotal <= 0 && deltaGuest <= 0 && deltaOffline <= 0) return;

                const res = await callCloud('sem_track', {
                    p_token: getSessionToken(),
                    p_delta: {
                        visits: Math.min(deltaTotal, 50),
                        guest: Math.min(deltaGuest, 50),
                        offline: Math.min(deltaOffline, 50),
                        rollup: isGuest ? null : this.buildUserRollup()
                    }
                });
                if (res.error) return;

                if (pendingOffline > 0) {
                    localStorage.setItem(PENDING_OFFLINE_KEY, '0');
                }
                if (pendingGuest > 0) {
                    localStorage.setItem(PENDING_GUEST_KEY, '0');
                }
                this.updateSettingsPills();
            } catch (err) {
                console.warn('[SiteAnalytics] Cloud telemetry ping skipped:', err);
            }
        },

        async syncPendingOfflineVisits() {
            const pendingOffline = parseInt(localStorage.getItem(PENDING_OFFLINE_KEY) || '0', 10) || 0;
            const pendingGuest = parseInt(localStorage.getItem(PENDING_GUEST_KEY) || '0', 10) || 0;
            if (pendingOffline > 0 || pendingGuest > 0) {
                await this.pingCloudTelemetry(false, true);
            }
        },

        async fetchStats() {
            const isAdir = isDeveloperActive();
            if (!isAdir) {
                this.stats.isLoading = false;
                return this.stats;
            }
            this.stats.isLoading = true;
            try {
                const token = getSessionToken();
                const res = token ? await callCloud('sem_admin_stats', { p_token: token }) : { error: 'session' };
                if (res.error) {
                    console.warn('[SiteAnalytics] Statistics unavailable:', res.error);
                    return this.stats;
                }

                let telDailySeries = {};
                let telModuleMinutes = createEmptyTabMap();
                let telUserRollups = {};

                {
                    const telRow = { state_json: res.telemetry };
                    if (telRow && telRow.state_json) {
                        this.stats.cloudTotalVisits = Number(telRow.state_json.total_visits) || 0;
                        this.stats.cloudOfflineVisits = Number(telRow.state_json.offline_visits) || 0;
                        this.stats.cloudGuestVisits = Number(telRow.state_json.guest_visits) || 0;
                        this.stats.lastUpdated = telRow.state_json.last_updated || null;
                        if (telRow.state_json.daily_series && typeof telRow.state_json.daily_series === 'object') {
                            telDailySeries = pruneDayMap(telRow.state_json.daily_series);
                        }
                        if (telRow.state_json.module_minutes && typeof telRow.state_json.module_minutes === 'object') {
                            telModuleMinutes = mergeTabMaps(telModuleMinutes, telRow.state_json.module_minutes);
                        }
                        if (telRow.state_json.user_rollups && typeof telRow.state_json.user_rollups === 'object') {
                            telUserRollups = telRow.state_json.user_rollups;
                        }
                    }
                }

                this.stats.dailySeries = telDailySeries;
                this.stats.moduleMinutes = telModuleMinutes;
                this.stats.userRollups = telUserRollups;

                {
                    const rawRows = res.students;
                    const studentRows = Array.isArray(rawRows)
                        ? rawRows.filter(r => r && r.user_id && !String(r.user_id).startsWith('__'))
                        : [];

                    const adirLocalTel = this.getLocalUserTelemetry('adir_moshe');
                    const nowMs = Date.now();

                    this.stats.registeredUsersCount = studentRows.length;
                    this.stats.registeredUsers = studentRows.map(r => {
                        const stateTel = normalizeUserTelemetry(r.usage_tel);
                        const rollupTel = normalizeUserTelemetry(telUserRollups[r.user_id]);
                        const isAdirRow = r.user_id === 'adir_moshe';

                        const mergedDailyVisits = mergeDayNumberMaps(
                            mergeDayNumberMaps(stateTel.dailyVisits, rollupTel.dailyVisits),
                            isAdirRow ? adirLocalTel.dailyVisits : null
                        );
                        const mergedDailyMinutes = mergeDayNumberMaps(
                            mergeDayNumberMaps(stateTel.dailyMinutes, rollupTel.dailyMinutes),
                            isAdirRow ? adirLocalTel.dailyMinutes : null
                        );
                        const mergedTabMinutes = mergeTabMaps(
                            mergeTabMaps(stateTel.tabMinutes, rollupTel.tabMinutes),
                            isAdirRow ? adirLocalTel.tabMinutes : null
                        );
                        const mergedTabVisits = mergeTabMaps(
                            mergeTabMaps(stateTel.tabVisits, rollupTel.tabVisits),
                            isAdirRow ? adirLocalTel.tabVisits : null
                        );

                        const sumDailyVisits = Object.values(mergedDailyVisits).reduce((acc, v) => acc + (Number(v) || 0), 0);
                        const trackedVisits = Math.max(
                            stateTel.totalVisits,
                            rollupTel.totalVisits,
                            sumDailyVisits,
                            isAdirRow ? Math.max(adirLocalTel.totalVisits, this.stats.localTotalVisits) : 0
                        );

                        const sumDailyMinutes = Object.values(mergedDailyMinutes).reduce((acc, v) => acc + (Number(v) || 0), 0);
                        const trackedMinutes = Math.max(
                            stateTel.totalActiveMinutes,
                            rollupTel.totalActiveMinutes,
                            sumDailyMinutes,
                            isAdirRow ? adirLocalTel.totalActiveMinutes : 0
                        );

                        const lastCandidates = [r.updated_at, stateTel.lastSeenIso, rollupTel.lastSeenIso, isAdirRow ? adirLocalTel.lastSeenIso : null]
                            .filter(Boolean)
                            .sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
                        const latestIso = lastCandidates[0] || '';
                        const daysSinceActive = latestIso && !Number.isNaN(new Date(latestIso).getTime())
                            ? Math.max(0, Math.floor((nowMs - new Date(latestIso).getTime()) / 86400000))
                            : null;

                        // Convert URLs immediately to booleans; never retain raw integration URLs
                        const hasMoodleBool = Boolean(r.has_moodle && String(r.has_moodle).trim().length > 8);
                        const hasCfBool = Boolean(r.has_cf && String(r.has_cf).trim().length > 8);
                        const hasTimetableBool = Boolean(r.timetable_data && typeof r.timetable_data === 'object' && Object.keys(r.timetable_data).length > 0);
                        const hasDegreePlan = Boolean(
                            (Array.isArray(r.degree_plan) && r.degree_plan.some(s => Array.isArray(s && s.courses) && s.courses.length > 0)) ||
                            (Number(r.completed_cnt) > 0)
                        );
                        const completedMap = (r.study_trk && typeof r.study_trk === 'object' && r.study_trk.completed && typeof r.study_trk.completed === 'object')
                            ? r.study_trk.completed
                            : null;
                        const pangeaChaptersDone = completedMap
                            ? Object.values(completedMap).filter(Boolean).length
                            : 0;
                        const hasAttendance = Boolean(r.att_data && typeof r.att_data === 'object' && Object.keys(r.att_data).length > 0);

                        const platformKey = (isAdirRow && adirLocalTel.platform)
                            ? adirLocalTel.platform
                            : (rollupTel.platform || stateTel.platform || 'desktop-web');

                        return {
                            id: String(r.user_id),
                            name: r.user_name || (isAdirRow ? 'אדיר משה' : 'סטודנט'),
                            email: r.user_email || '',
                            updatedAt: latestIso,
                            daysSinceActive,
                            visits: Math.max(trackedVisits, latestIso ? 1 : 0),
                            activeMinutes: Math.round(trackedMinutes * 10) / 10,
                            hasDetailedTelemetry: trackedVisits > 0 || trackedMinutes > 0,
                            dailyVisits: mergedDailyVisits,
                            dailyMinutes: mergedDailyMinutes,
                            tabMinutes: mergedTabMinutes,
                            tabVisits: mergedTabVisits,
                            platform: platformKey,
                            activeSemester: safeClamp(r.active_sem, 1, 12, 1),
                            completedCourses: Math.max(0, Number(r.completed_cnt) || 0),
                            credits: Math.max(0, Math.round((Number(r.credits_val) || 0) * 10) / 10),
                            hasDegreePlan,
                            hasMoodle: Boolean(hasMoodleBool || r.moodle_sync_ts),
                            hasCheeseFork: Boolean(hasCfBool || hasTimetableBool),
                            pangeaChaptersDone,
                            hasAttendance
                        };
                    });

                    // Sort: most recently active first
                    this.stats.registeredUsers.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
                    if (!this.uiState.selectedUserId && this.stats.registeredUsers.length > 0) {
                        this.uiState.selectedUserId = this.stats.registeredUsers[0].id;
                    }
                }
            } catch (err) {
                console.error('[SiteAnalytics] Error fetching live stats:', err);
            } finally {
                this.stats.isLoading = false;
                this.updateSettingsPills();
            }
            return this.stats;
        },

        updateSettingsPills() {
            const usersEl = document.getElementById('stat-pill-users-count');
            const offlineEl = document.getElementById('stat-pill-offline-count');
            const guestEl = document.getElementById('stat-pill-guest-count');
            const totalEl = document.getElementById('stat-pill-total-count');

            const usersCount = Number(this.stats.registeredUsersCount ?? 0);
            const offlineCount = Number(this.stats.cloudOfflineVisits ?? 0);
            const guestCount = Number(this.stats.cloudGuestVisits ?? 0);
            const totalCount = Number(this.stats.cloudTotalVisits ?? 0);

            if (usersEl) usersEl.innerText = usersCount;
            if (offlineEl) offlineEl.innerText = offlineCount;
            if (guestEl) guestEl.innerText = guestCount;
            if (totalEl) totalEl.innerText = totalCount;

            // Only display the telemetry card in Settings for developer Adir
            const cardEl = document.getElementById('card-btn-site-analytics');
            if (cardEl) {
                cardEl.style.display = isDeveloperActive() ? 'block' : 'none';
            }
        },

        buildCohortSummary(users, rangeDays) {
            const list = Array.isArray(users) ? users : [];
            const usersCount = list.length;
            const dateKeys = buildDateRangeKeys(rangeDays);
            const dateSet = new Set(dateKeys);

            const wauCount = list.filter(u => u.daysSinceActive !== null && u.daysSinceActive <= 7).length;
            const active14Count = list.filter(u => u.daysSinceActive !== null && u.daysSinceActive <= 14).length;
            const dormantCount = list.filter(u => u.daysSinceActive !== null && u.daysSinceActive > 14).length;
            const degreePlanCount = list.filter(u => u.hasDegreePlan).length;
            const moodleCount = list.filter(u => u.hasMoodle).length;
            const cfCount = list.filter(u => u.hasCheeseFork).length;
            const studyOrAttCount = list.filter(u => (u.pangeaChaptersDone || 0) > 0 || u.hasAttendance).length;

            const trackedUsers = list.filter(u => (Number(u.activeMinutes) || 0) > 0);
            const totalUserMinutes = list.reduce((acc, u) => acc + (Number(u.activeMinutes) || 0), 0);
            const avgMinutesTracked = trackedUsers.length > 0 ? totalUserMinutes / trackedUsers.length : 0;

            // Aggregate daily timeline (combining daily_series, per-user daily maps, and real updatedAt dates)
            const cloudDailySeries = this.stats.dailySeries || {};
            const timeline = dateKeys.map(dayKey => {
                const bucket = cloudDailySeries[dayKey] || {};
                const bucketVisits = Math.max(0, Number(bucket.visits) || 0);
                const bucketMins = Math.max(0, Number(bucket.active_minutes) || 0);
                const usersDailyVisitsSum = list.reduce((acc, u) => acc + (Number(u.dailyVisits && u.dailyVisits[dayKey]) || 0), 0);
                const usersDailyMinsSum = list.reduce((acc, u) => acc + (Number(u.dailyMinutes && u.dailyMinutes[dayKey]) || 0), 0);
                const usersUpdatedThatDay = list.filter(u => getDayKeyFromIso(u.updatedAt) === dayKey).length;

                return {
                    dateKey: dayKey,
                    visits: Math.max(bucketVisits, usersDailyVisitsSum, usersUpdatedThatDay),
                    minutes: Math.round(Math.max(bucketMins, usersDailyMinsSum) * 10) / 10
                };
            });

            // Aggregate module minutes & visits
            const aggTabMinutes = createEmptyTabMap();
            const aggTabVisits = createEmptyTabMap();
            MODULE_KEYS.forEach(k => {
                const fromCloud = Number((this.stats.moduleMinutes && this.stats.moduleMinutes[k]) || 0);
                const fromUsers = list.reduce((acc, u) => acc + (Number(u.tabMinutes && u.tabMinutes[k]) || 0), 0);
                aggTabMinutes[k] = Math.round(Math.max(fromCloud, fromUsers) * 10) / 10;
                aggTabVisits[k] = list.reduce((acc, u) => acc + (Number(u.tabVisits && u.tabVisits[k]) || 0), 0);
            });

            // Total minutes includes cloud daily_series if higher
            const rangeSeriesMins = timeline.reduce((acc, p) => acc + (Number(p.minutes) || 0), 0);
            const totalActiveMinutes = Math.round(Math.max(totalUserMinutes, rangeSeriesMins) * 10) / 10;

            const pct = (part) => usersCount > 0 ? Math.round((part / usersCount) * 100) : 0;

            // Dynamic Strengths ("איפה אנחנו בטוב") & Improvements ("איפה צריך להשתפר")
            const strengths = [];
            const improvements = [];

            if (usersCount > 0) {
                if (pct(degreePlanCount) >= 50) {
                    strengths.push({
                        title: `אימוץ חזק של תכנון תואר ומפת קורסים (${pct(degreePlanCount)}%)`,
                        detail: `${degreePlanCount} מתוך ${usersCount} סטודנטים רשומים כבר בנו תוכנית סמסטרים או סימנו קורסים שהושלמו.`
                    });
                } else {
                    improvements.push({
                        title: `הגדלת התחלה מהירה בתכנון התואר (${pct(degreePlanCount)}% בלבד)`,
                        detail: `רק ${degreePlanCount} מתוך ${usersCount} סטודנטים התחילו לתכנן תואר. מומלץ להוסיף כפתור ״אשף סמסטר ראשון״ מיידי בהתחברות.`
                    });
                }

                if (pct(wauCount) >= 25) {
                    strengths.push({
                        title: `שימור שבועי בריא (${wauCount} פעילים ב-7 ימים, ${pct(wauCount)}%)`,
                        detail: `נתח משמעותי מהסטודנטים חזר לאפליקציה בשבוע האחרון.`
                    });
                } else {
                    improvements.push({
                        title: `שימור שבועי (WAU) נמוך יחסית (${wauCount}/${usersCount}, ${pct(wauCount)}%)`,
                        detail: `כדאי לחזק תזכורות דחיפה ממוקדות לפני הגשות ובוחנים כדי להחזיר סטודנטים באופן קבוע.`
                    });
                }

                const missingMoodle = usersCount - moodleCount;
                if (pct(moodleCount) >= 50) {
                    strengths.push({
                        title: `חיבור Moodle 26 עובד מצוין (${pct(moodleCount)}%)`,
                        detail: `${moodleCount} סטודנטים מקבלים סנכרון מטלות אוטומטי מהמודל.`
                    });
                } else if (missingMoodle > 0) {
                    improvements.push({
                        title: `פער בחיבור Moodle 26 (${missingMoodle} סטודנטים ללא סנכרון)`,
                        detail: `רק ${pct(moodleCount)}% (${moodleCount}/${usersCount}) חיברו כתובת ICS מהמודל. הדרכה של שלב אחד אחרי ההרשמה תוריד חיכוך.`
                    });
                }

                const missingCf = usersCount - cfCount;
                if (pct(cfCount) >= 50) {
                    strengths.push({
                        title: `אימוץ גבוה של מערכת שעות CheeseFork (${pct(cfCount)}%)`,
                        detail: `${cfCount} סטודנטים כבר ייבאו מערכת שעות פעילה.`
                    });
                } else if (missingCf > 0) {
                    improvements.push({
                        title: `חציון נמוך בייבוא מערכת CheeseFork (${pct(cfCount)}% בלבד)`,
                        detail: `${missingCf} משתמשים עדיין לא חיברו CheeseFork. כדאי להבליט את קישור הייבוא בכרטיס ״היום״.`
                    });
                }

                if (dormantCount > 0) {
                    improvements.push({
                        title: `משתמשים לא פעילים מעל 14 ימים (${dormantCount}, ${pct(dormantCount)}%)`,
                        detail: `כדאי לבדוק בניתוח הפרטני אילו סטודנטים נעצרו לפני שחיברו Moodle או מערכת שעות.`
                    });
                }

                if (pct(studyOrAttCount) < 35) {
                    improvements.push({
                        title: `חשיפה נמוכה למעקב למידה (פנגייה) ונוכחות (${pct(studyOrAttCount)}%)`,
                        detail: `רק ${studyOrAttCount} משתמשים סימנו פרקי פנגייה או נוכחות — מומלץ להוסיף כרטיס קישור קצר מדשבורד ״היום״.`
                    });
                } else {
                    strengths.push({
                        title: `מעורבות פעילה בלמידה ונוכחות (${pct(studyOrAttCount)}%)`,
                        detail: `${studyOrAttCount} סטודנטים משתמשים במעקב פנגייה או נוכחות בתוך האפליקציה.`
                    });
                }
            }

            const totalCloudVisits = Number(this.stats.cloudTotalVisits ?? 0);
            const guestCloudVisits = Number(this.stats.cloudGuestVisits ?? 0);
            const offlineCloudVisits = Number(this.stats.cloudOfflineVisits ?? 0);

            if (totalCloudVisits > 0 && guestCloudVisits > 0) {
                const guestShare = Math.round((guestCloudVisits / totalCloudVisits) * 100);
                if (guestShare >= 30) {
                    improvements.push({
                        title: `יחס כניסות אורחים גבוה (${guestShare}% מהכניסות)`,
                        detail: `${guestCloudVisits} מתוך ${totalCloudVisits} כניסות היו ללא התחברות. חיזוק קריאה להרשמה מהירה ישמור מידע בין מכשירים.`
                    });
                } else {
                    strengths.push({
                        title: `המרה טובה מאורחים לחשבונות רשומים (${100 - guestShare}% מחוברים)`,
                        detail: `רוב הסשנים מגיעים מסטודנטים מחוברים עם גיבוי ענן.`
                    });
                }
            }

            if (offlineCloudVisits > 0) {
                strengths.push({
                    title: `תמיכת אופליין (PWA) מוכחת בשטח`,
                    detail: `תועדו ${offlineCloudVisits} הפעלות ללא חיבור אינטרנט שסונכרנו חזרה לענן.`
                });
            }

            // Live performance diagnostics (Core Web Vitals + Sentry crashes)
            const vitals = (typeof window !== 'undefined' && window.__semestero_vitals) ? window.__semestero_vitals : null;
            const crashCount = (typeof window !== 'undefined' && window.SemesteroSentry && typeof window.SemesteroSentry.getCrashReports === 'function')
                ? window.SemesteroSentry.getCrashReports().length
                : 0;
            if (crashCount === 0) {
                strengths.push({
                    title: 'יציבות גבוהה — 0 קריסות שמורות מקומית',
                    detail: 'מנוע Sentry המקומי לא זיהה קריסות פתוחות במכשיר זה.'
                });
            } else {
                improvements.push({
                    title: `זוהו ${crashCount} דוחות קריסה פתוחים`,
                    detail: 'מומלץ לפתוח את לוח Sentry בפרופיל המפתח כדי לבדוק ולתקן את השגיאות.'
                });
            }
            if (vitals && typeof vitals.lcp === 'number') {
                if (vitals.lcp <= 2500) {
                    strengths.push({
                        title: `מהירות טעינה מצוינת (LCP: ${vitals.lcp}ms)`,
                        detail: 'האפליקציה עומדת ביעד Google Core Web Vitals (< 2500ms).'
                    });
                } else {
                    improvements.push({
                        title: `זמן טעינה ראשוני לשיפור (LCP: ${vitals.lcp}ms)`,
                        detail: 'מומלץ לצמצם חישובי אתחול כבדים ב-app.js כדי לרדת מתחת ל-2500ms.'
                    });
                }
            }

            // Pick a single most active date inside range for visibility
            const activeDaysInRange = timeline.filter(p => p.visits > 0 || p.minutes > 0).length;
            if (dateSet.size > 0 && activeDaysInRange > 0) {
                strengths.push({
                    title: `פעילות מתועדת ב-${activeDaysInRange} ימים מתוך ${rangeDays}`,
                    detail: 'הנתונים משלבים סשנים אמיתיים מהענן ותאריכי פעילות אחרונה של הסטודנטים.'
                });
            }

            return {
                usersCount,
                wauCount,
                active14Count,
                dormantCount,
                degreePlanCount,
                moodleCount,
                cfCount,
                studyOrAttCount,
                totalActiveMinutes,
                avgMinutesTracked,
                trackedUsersCount: trackedUsers.length,
                timeline,
                aggTabMinutes,
                aggTabVisits,
                strengths,
                improvements,
                pct
            };
        },

        getFilteredUsers() {
            const q = String(this.uiState.userSearch || '').trim().toLowerCase();
            const sortKey = this.uiState.userSort || 'recent';
            let users = Array.isArray(this.stats.registeredUsers) ? this.stats.registeredUsers.slice() : [];
            if (q) {
                users = users.filter(u =>
                    String(u.name || '').toLowerCase().includes(q) ||
                    String(u.id || '').toLowerCase().includes(q) ||
                    String(u.email || '').toLowerCase().includes(q)
                );
            }
            if (sortKey === 'visits') {
                users.sort((a, b) => (Number(b.visits) || 0) - (Number(a.visits) || 0));
            } else if (sortKey === 'minutes') {
                users.sort((a, b) => (Number(b.activeMinutes) || 0) - (Number(a.activeMinutes) || 0));
            } else if (sortKey === 'name') {
                users.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
            } else {
                users.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
            }
            return users;
        },

        renderUsersListHtml(users) {
            if (!users || users.length === 0) {
                return this.stats.isLoading
                    ? '<div class="v342-sa-empty-chart">טוען רשימת משתמשים...</div>'
                    : '<div class="v342-sa-empty-chart">לא נמצאו משתמשים תואמים לחיפוש.</div>';
            }

            return users.map(u => {
                const dateFormatted = u.updatedAt
                    ? new Date(u.updatedAt).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                    : 'לא ידוע';
                const isAdir = u.id === 'adir_moshe';
                const badge = isAdir
                    ? '<span class="v342-sa-role-badge dev">מפתח</span>'
                    : '<span class="v342-sa-role-badge student">סטודנט</span>';
                const safeIdAttr = escapeAnalyticsHtml(u.id);
                const chipMoodle = u.hasMoodle ? '<span class="v342-sa-mini-chip on">Moodle</span>' : '';
                const chipCf = u.hasCheeseFork ? '<span class="v342-sa-mini-chip on">CF</span>' : '';
                const chipPlan = u.hasDegreePlan ? '<span class="v342-sa-mini-chip on">תכנון</span>' : '';
                const visitsNum = Math.max(0, Number(u.visits) || 0);
                const minsNum = Math.max(0, Number(u.activeMinutes) || 0);

                return `
                    <div class="v342-sa-user-row" data-sa-select-user="${safeIdAttr}" role="button" tabindex="0" title="לחץ לפתיחת גרפים פרטניים עבור ${escapeAnalyticsHtml(u.name)}">
                        <div class="v342-sa-user-main">
                            <div class="v342-sa-user-name">
                                ${badge} <span>${escapeAnalyticsHtml(u.name)}</span>
                                <span class="v342-sa-user-chips">${chipPlan}${chipCf}${chipMoodle}</span>
                            </div>
                            <div class="v342-sa-user-meta">
                                ID: ${safeIdAttr} ${u.email ? '• ' + escapeAnalyticsHtml(u.email) : ''}
                            </div>
                        </div>
                        <div class="v342-sa-user-metrics">
                            <span class="v342-sa-user-stat"><strong>${visitsNum}</strong> כניסות</span>
                            <span class="v342-sa-user-stat"><strong>${escapeAnalyticsHtml(formatDurationMinutes(minsNum))}</strong></span>
                        </div>
                        <div class="v342-sa-user-right">
                            <div class="v342-sa-user-date-lbl">${escapeAnalyticsHtml(formatRelativeDays(u.updatedAt))}</div>
                            <div class="v342-sa-user-date">${escapeAnalyticsHtml(dateFormatted)}</div>
                            <button type="button" class="v342-sa-drill-btn" data-sa-select-user="${safeIdAttr}">📈 גרפים למשתמש זה</button>
                        </div>
                    </div>
                `;
            }).join('');
        },

        renderOverviewTabHtml(summary, filteredUsers, rangeDays) {
            const usersCount = Number(this.stats.registeredUsersCount ?? 0);
            const offlineCount = Number(this.stats.cloudOfflineVisits ?? 0);
            const guestCount = Number(this.stats.cloudGuestVisits ?? 0);
            const totalCount = Number(this.stats.cloudTotalVisits ?? 0);
            const registeredSessionsEst = Math.max(0, totalCount - guestCount);

            const funnelSteps = [
                { label: 'נרשמו לענן', count: usersCount, color: '#38bdf8' },
                { label: 'בנו תכנון תואר / סימנו קורסים', count: summary.degreePlanCount, color: '#60a5fa' },
                { label: 'פעילים ב-14 הימים האחרונים', count: summary.active14Count, color: '#818cf8' },
                { label: 'חיברו מערכת שעות (CheeseFork)', count: summary.cfCount, color: '#fbbf24' },
                { label: 'חיברו סנכרון מטלות (Moodle 26)', count: summary.moodleCount, color: '#34d399' },
                { label: 'השתמשו בנוכחות / פנגייה', count: summary.studyOrAttCount, color: '#c084fc' }
            ];

            const topStrengths = summary.strengths.slice(0, 2);
            const topImprovements = summary.improvements.slice(0, 2);

            return `
                <!-- 6 KPI Cards -->
                <div class="v342-sa-kpi-grid">
                    <div class="v342-sa-kpi-card sky">
                        <div class="v342-sa-kpi-icon">👥</div>
                        <div class="v342-sa-kpi-val">${usersCount}</div>
                        <div class="v342-sa-kpi-title">משתמשים רשומים</div>
                        <div class="v342-sa-kpi-sub">${summary.wauCount} פעילים ב-7 ימים</div>
                    </div>
                    <div class="v342-sa-kpi-card emerald">
                        <div class="v342-sa-kpi-icon">🌐</div>
                        <div class="v342-sa-kpi-val">${totalCount}</div>
                        <div class="v342-sa-kpi-title">סה״כ כניסות לאתר</div>
                        <div class="v342-sa-kpi-sub">${registeredSessionsEst} מחוברים • ${guestCount} אורחים</div>
                    </div>
                    <div class="v342-sa-kpi-card indigo">
                        <div class="v342-sa-kpi-icon">⏱️</div>
                        <div class="v342-sa-kpi-val">${escapeAnalyticsHtml(formatDurationMinutes(summary.totalActiveMinutes))}</div>
                        <div class="v342-sa-kpi-title">זמן שימוש פעיל</div>
                        <div class="v342-sa-kpi-sub">${summary.trackedUsersCount > 0 ? `ממוצע ${escapeAnalyticsHtml(formatDurationMinutes(summary.avgMinutesTracked))} למשתמש מדוד` : 'נצבר אוטומטית מהיום'}</div>
                    </div>
                    <div class="v342-sa-kpi-card cyan">
                        <div class="v342-sa-kpi-icon">🔥</div>
                        <div class="v342-sa-kpi-val">${summary.wauCount} <small>(${summary.pct(summary.wauCount)}%)</small></div>
                        <div class="v342-sa-kpi-title">פעילים השבוע (WAU)</div>
                        <div class="v342-sa-kpi-sub">${summary.dormantCount} לא פעילים &gt;14 יום</div>
                    </div>
                    <div class="v342-sa-kpi-card purple">
                        <div class="v342-sa-kpi-icon">👤</div>
                        <div class="v342-sa-kpi-val">${guestCount}</div>
                        <div class="v342-sa-kpi-title">כניסות ללא התחברות</div>
                        <div class="v342-sa-kpi-sub">סשנים במצב אורח</div>
                    </div>
                    <div class="v342-sa-kpi-card amber">
                        <div class="v342-sa-kpi-icon">📴</div>
                        <div class="v342-sa-kpi-val">${offlineCount}</div>
                        <div class="v342-sa-kpi-title">כניסות בלי חיבור</div>
                        <div class="v342-sa-kpi-sub">הפעלות אופליין ב-PWA</div>
                    </div>
                </div>

                <!-- Aggregate Chart 1: Daily Visits & Active Minutes -->
                <div class="v342-sa-card">
                    <div class="v342-sa-card-head">
                        <h4>📈 מגמת כניסות, פעילות משתמשים וזמן שימוש (${rangeDays} ימים אחרונים)</h4>
                        <span class="v342-sa-card-sub">ציר שמאל: כניסות/פעילים • ציר ימין: דקות שימוש</span>
                    </div>
                    ${renderDualSeriesSvg(summary.timeline, {
                        ariaLabel: 'מגמת כניסות וזמן שימוש כללית',
                        barLegend: 'כניסות / סשנים פעילים',
                        lineLegend: 'דקות שימוש פעיל',
                        barUnitLabel: 'כניסות/פעילים'
                    })}
                </div>

                <!-- 2-Column Charts: Module Breakdown + Feature Adoption Funnel -->
                <div class="v342-sa-grid-2">
                    <div class="v342-sa-card">
                        <div class="v342-sa-card-head">
                            <h4>🧩 זמן שימוש ומוקדי פעילות לפי חלונית</h4>
                            <span class="v342-sa-card-sub">כלל המשתמשים</span>
                        </div>
                        ${renderModuleBreakdownHtml(summary.aggTabMinutes, summary.aggTabVisits)}
                    </div>

                    <div class="v342-sa-card">
                        <div class="v342-sa-card-head">
                            <h4>🎯 משפך אימוץ פיצ׳רים (${usersCount} סטודנטים)</h4>
                            <span class="v342-sa-card-sub">אחוזים מתוך רשומים</span>
                        </div>
                        <div class="v342-sa-bars-list">
                            ${funnelSteps.map(step => {
                                const p = summary.pct(step.count);
                                return `
                                    <div class="v342-sa-bar-row">
                                        <div class="v342-sa-bar-head">
                                            <span class="v342-sa-bar-label">${escapeAnalyticsHtml(step.label)}</span>
                                            <span class="v342-sa-bar-val">${step.count}/${usersCount} <small>(${p}%)</small></span>
                                        </div>
                                        <div class="v342-sa-bar-track">
                                            <div class="v342-sa-bar-fill" style="width:${Math.max(step.count > 0 ? 4 : 0, p)}%; background:${step.color};"></div>
                                        </div>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                </div>

                <!-- Executive Diagnosis Preview Strip -->
                <div class="v342-sa-grid-2">
                    <div class="v342-sa-insight-box good">
                        <div class="v342-sa-insight-head">🟢 איפה אנחנו בטוב</div>
                        ${topStrengths.length > 0
                            ? topStrengths.map(s => `<div class="v342-sa-insight-item"><strong>${escapeAnalyticsHtml(s.title)}</strong><span>${escapeAnalyticsHtml(s.detail)}</span></div>`).join('')
                            : '<div class="v342-sa-insight-item"><span>טוען נתונים לאבחון חוזקות...</span></div>'}
                    </div>
                    <div class="v342-sa-insight-box warn">
                        <div class="v342-sa-insight-head">
                            <span>🟠 איפה צריך להשתפר</span>
                            <button type="button" class="v342-sa-inline-link" data-sa-tab="insights">לניתוח המלא ←</button>
                        </div>
                        ${topImprovements.length > 0
                            ? topImprovements.map(i => `<div class="v342-sa-insight-item"><strong>${escapeAnalyticsHtml(i.title)}</strong><span>${escapeAnalyticsHtml(i.detail)}</span></div>`).join('')
                            : '<div class="v342-sa-insight-item"><span>אין צווארי בקבוק דחופים כרגע.</span></div>'}
                    </div>
                </div>

                <!-- Device Local Stats Info Box -->
                <div class="v342-sa-local-box">
                    <div>
                        📱 <strong>סטטיסטיקה מקומית במכשיר זה:</strong>
                        כניסות במכשיר: <span style="color:#38bdf8;font-weight:700;">${this.stats.localTotalVisits}</span> •
                        הפעלות אופליין במכשיר: <span style="color:#fbbf24;font-weight:700;">${this.stats.localOfflineVisits}</span>
                    </div>
                    <div class="v342-sa-local-meta">Local-First Architecture • נתונים מדודים בלבד ללא ניחושים</div>
                </div>

                <!-- Registered Students Section (Always in Overview DOM) -->
                <div class="v342-sa-card">
                    <div class="v342-sa-users-toolbar">
                        <h4 style="margin:0; font-size:0.96rem; font-weight:800;">
                            🎓 פירוט משתמשי ענן רשומים (${usersCount})
                        </h4>
                        <div class="v342-sa-users-controls">
                            <input type="search" id="sa-user-search-input" class="v342-sa-input" placeholder="חיפוש לפי שם / אימייל / ID..." value="${escapeAnalyticsHtml(this.uiState.userSearch || '')}">
                            <select id="sa-user-sort-select" class="v342-sa-select" aria-label="מיון משתמשים">
                                <option value="recent" ${this.uiState.userSort === 'recent' ? 'selected' : ''}>פעילות אחרונה</option>
                                <option value="visits" ${this.uiState.userSort === 'visits' ? 'selected' : ''}>כמות כניסות</option>
                                <option value="minutes" ${this.uiState.userSort === 'minutes' ? 'selected' : ''}>זמן שימוש</option>
                                <option value="name" ${this.uiState.userSort === 'name' ? 'selected' : ''}>שם (א-ת)</option>
                            </select>
                        </div>
                    </div>
                    <div class="v342-sa-users-list">
                        ${this.renderUsersListHtml(filteredUsers)}
                    </div>
                </div>
            `;
        },

        renderUserDrilldownTabHtml(allUsers, rangeDays) {
            if (!allUsers || allUsers.length === 0) {
                return `<div class="v342-sa-empty-chart">לא נמצאו משתמשים רשומים להצגת גרפים פרטניים.</div>`;
            }

            let idx = allUsers.findIndex(u => u.id === this.uiState.selectedUserId);
            if (idx === -1) {
                idx = 0;
                this.uiState.selectedUserId = allUsers[0].id;
            }
            const u = allUsers[idx];
            const dateKeys = buildDateRangeKeys(rangeDays);
            const userUpdatedDay = getDayKeyFromIso(u.updatedAt);

            const userTimeline = dateKeys.map(dayKey => {
                const dv = Number((u.dailyVisits && u.dailyVisits[dayKey]) || 0);
                const dm = Number((u.dailyMinutes && u.dailyMinutes[dayKey]) || 0);
                const activeOnUpdatedDay = (dayKey === userUpdatedDay && dv === 0) ? 1 : 0;
                return {
                    dateKey: dayKey,
                    visits: Math.max(dv, activeOnUpdatedDay),
                    minutes: Math.round(dm * 10) / 10
                };
            });

            const uStrengths = [];
            const uFrictions = [];
            if (u.hasDegreePlan) uStrengths.push('בנה תכנון תואר / השלים קורסים במערכת.');
            if (u.hasMoodle) uStrengths.push('חיבר סנכרון Moodle 26 אוטומטי למטלות.');
            if (u.hasCheeseFork) uStrengths.push('ייבא מערכת שעות פעילה מ-CheeseFork.');
            if ((u.pangeaChaptersDone || 0) > 0) uStrengths.push(`קרא/סימן ${u.pangeaChaptersDone} פרקים בפנגייה.`);
            if (u.daysSinceActive !== null && u.daysSinceActive <= 3) uStrengths.push('חוזר בתדירות גבוהה (פעיל ב-3 הימים האחרונים).');

            if (!u.hasMoodle) uFrictions.push('מחובר ללא Moodle 26 — עלול לפספס סנכרון אוטומטי של הגשות.');
            if (!u.hasCheeseFork) uFrictions.push('לא חיבר מערכת שעות CheeseFork.');
            if (!u.hasDegreePlan) uFrictions.push('עדיין לא התחיל תכנון תואר או סימון קורסים.');
            if (u.daysSinceActive !== null && u.daysSinceActive > 14) uFrictions.push(`לא חזר למערכת כבר ${u.daysSinceActive} ימים.`);
            if (!u.hasAttendance && (u.pangeaChaptersDone || 0) === 0) uFrictions.push('טרם התנסה במעקב למידה (פנגייה) או נוכחות.');

            const dateFormatted = u.updatedAt
                ? new Date(u.updatedAt).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                : 'לא ידוע';

            const statusChip = (isOn, label) =>
                `<span class="v342-sa-feat-chip ${isOn ? 'on' : 'off'}">${isOn ? '🟢' : '⚪'} ${escapeAnalyticsHtml(label)}</span>`;

            return `
                <div class="v342-sa-user-picker-bar">
                    <button type="button" class="v342-sa-nav-btn" data-sa-tab="overview">→ חזרה למבט כללי</button>
                    <select id="sa-user-select" class="v342-sa-select v342-sa-select-wide" aria-label="בחר משתמש">
                        ${allUsers.map(item => `
                            <option value="${escapeAnalyticsHtml(item.id)}" ${item.id === u.id ? 'selected' : ''}>
                                ${escapeAnalyticsHtml(item.name)} (${escapeAnalyticsHtml(item.id)}) — ${item.visits} כניסות
                            </option>
                        `).join('')}
                    </select>
                    <div class="v342-sa-pager">
                        <button type="button" class="v342-sa-nav-btn" id="sa-prev-user" ${idx <= 0 ? 'disabled' : ''}>◀ קודם</button>
                        <span class="v342-sa-pager-lbl">${idx + 1} / ${allUsers.length}</span>
                        <button type="button" class="v342-sa-nav-btn" id="sa-next-user" ${idx >= allUsers.length - 1 ? 'disabled' : ''}>הבא ▶</button>
                    </div>
                </div>

                <!-- Selected User Banner -->
                <div class="v342-sa-user-hero">
                    <div>
                        <div class="v342-sa-user-hero-title">
                            <span class="v342-sa-role-badge ${u.id === 'adir_moshe' ? 'dev' : 'student'}">${u.id === 'adir_moshe' ? 'מפתח' : 'סטודנט'}</span>
                            <span>${escapeAnalyticsHtml(u.name)}</span>
                        </div>
                        <div class="v342-sa-user-meta">
                            ID: ${escapeAnalyticsHtml(u.id)} ${u.email ? '• ' + escapeAnalyticsHtml(u.email) : ''} • סמסטר ${u.activeSemester} • ${escapeAnalyticsHtml(PLATFORM_LABELS[u.platform] || PLATFORM_LABELS['desktop-web'])}
                        </div>
                    </div>
                    <div class="v342-sa-feat-strip">
                        ${statusChip(u.hasDegreePlan, 'תכנון תואר')}
                        ${statusChip(u.hasCheeseFork, 'CheeseFork')}
                        ${statusChip(u.hasMoodle, 'Moodle 26')}
                        ${statusChip(u.hasAttendance, 'נוכחות')}
                        ${statusChip((u.pangeaChaptersDone || 0) > 0, `פנגייה (${u.pangeaChaptersDone || 0})`)}
                        ${u.id === 'adir_moshe' ? '' : `<button type="button" class="v342-sa-nav-btn" data-sa-set-password="${escapeAnalyticsHtml(u.id)}">🔑 סיסמה זמנית</button>`}
                    </div>
                </div>

                <!-- 4 User KPI Cards -->
                <div class="v342-sa-kpi-grid user-4">
                    <div class="v342-sa-kpi-card sky">
                        <div class="v342-sa-kpi-icon">🚪</div>
                        <div class="v342-sa-kpi-val">${u.visits}</div>
                        <div class="v342-sa-kpi-title">כניסות משתמש</div>
                        <div class="v342-sa-kpi-sub">${u.hasDetailedTelemetry ? 'מונה סשנים מדויק' : 'מבוסס פעילות ענן קיימת'}</div>
                    </div>
                    <div class="v342-sa-kpi-card emerald">
                        <div class="v342-sa-kpi-icon">⏱️</div>
                        <div class="v342-sa-kpi-val">${escapeAnalyticsHtml(formatDurationMinutes(u.activeMinutes))}</div>
                        <div class="v342-sa-kpi-title">זמן שימוש פעיל</div>
                        <div class="v342-sa-kpi-sub">${u.activeMinutes > 0 ? 'זמן פוקוס מתועד' : 'יצטבר מהכניסה הבאה'}</div>
                    </div>
                    <div class="v342-sa-kpi-card purple">
                        <div class="v342-sa-kpi-icon">🕒</div>
                        <div class="v342-sa-kpi-val v342-sa-kpi-sm">${escapeAnalyticsHtml(formatRelativeDays(u.updatedAt))}</div>
                        <div class="v342-sa-kpi-title">פעילות אחרונה</div>
                        <div class="v342-sa-kpi-sub">${escapeAnalyticsHtml(dateFormatted)}</div>
                    </div>
                    <div class="v342-sa-kpi-card amber">
                        <div class="v342-sa-kpi-icon">🎓</div>
                        <div class="v342-sa-kpi-val">${u.completedCourses} <small>קורסים</small></div>
                        <div class="v342-sa-kpi-title">התקדמות אקדמית</div>
                        <div class="v342-sa-kpi-sub">${u.credits} נק״ז • סמסטר ${u.activeSemester}</div>
                    </div>
                </div>

                <!-- Per-User Charts -->
                <div class="v342-sa-card">
                    <div class="v342-sa-card-head">
                        <h4>📈 כניסות וזמן שימוש יומי של ${escapeAnalyticsHtml(u.name)} (${rangeDays} ימים אחרונים)</h4>
                        <span class="v342-sa-card-sub">${u.hasDetailedTelemetry ? 'מדידה פרטנית' : 'פעילות אחרונה מהענן'}</span>
                    </div>
                    ${renderDualSeriesSvg(userTimeline, {
                        ariaLabel: `תרשים שימוש עבור ${u.name}`,
                        barLegend: 'כניסות ביום',
                        lineLegend: 'דקות שימוש פעיל',
                        barUnitLabel: 'כניסות'
                    })}
                </div>

                <div class="v342-sa-grid-2">
                    <div class="v342-sa-card">
                        <div class="v342-sa-card-head">
                            <h4>🧩 חלוקת זמן שימוש לפי חלונית</h4>
                            <span class="v342-sa-card-sub">${escapeAnalyticsHtml(u.name)}</span>
                        </div>
                        ${renderModuleBreakdownHtml(u.tabMinutes, u.tabVisits)}
                    </div>

                    <div class="v342-sa-card">
                        <div class="v342-sa-card-head">
                            <h4>🧭 אבחון פרטני לסטודנט</h4>
                            <span class="v342-sa-card-sub">אימוץ וחיכוך</span>
                        </div>
                        <div class="v342-sa-insight-box good" style="margin-bottom:10px;">
                            <div class="v342-sa-insight-head">🟢 נקודות חוזק</div>
                            ${uStrengths.length > 0
                                ? uStrengths.map(t => `<div class="v342-sa-insight-bullet">• ${escapeAnalyticsHtml(t)}</div>`).join('')
                                : '<div class="v342-sa-insight-bullet">טרם נצברו מספיק פעולות לזיהוי חוזקות.</div>'}
                        </div>
                        <div class="v342-sa-insight-box warn">
                            <div class="v342-sa-insight-head">🟠 הזדמנויות שיפור / חיכוך</div>
                            ${uFrictions.length > 0
                                ? uFrictions.map(t => `<div class="v342-sa-insight-bullet">• ${escapeAnalyticsHtml(t)}</div>`).join('')
                                : '<div class="v342-sa-insight-bullet">מעולה — הסטודנט משתמש בכל הכלים המרכזיים!</div>'}
                        </div>
                    </div>
                </div>
            `;
        },

        renderInsightsTabHtml(summary) {
            return `
                <div class="v342-sa-grid-2">
                    <div class="v342-sa-insight-box good full">
                        <div class="v342-sa-insight-head">🟢 איפה אנחנו בטוב (${summary.strengths.length})</div>
                        <p class="v342-sa-insight-lead">חוזקות שמבוססות ישירות על נתוני הענן, אימוץ הפיצ׳רים והביצועים החיים:</p>
                        ${summary.strengths.length > 0
                            ? summary.strengths.map(s => `
                                <div class="v342-sa-insight-item">
                                    <strong>${escapeAnalyticsHtml(s.title)}</strong>
                                    <span>${escapeAnalyticsHtml(s.detail)}</span>
                                </div>
                            `).join('')
                            : '<div class="v342-sa-insight-item"><span>אין מספיק נתונים עדיין.</span></div>'}
                    </div>
                    <div class="v342-sa-insight-box warn full">
                        <div class="v342-sa-insight-head">🟠 איפה צריך להשתפר (${summary.improvements.length})</div>
                        <p class="v342-sa-insight-lead">צווארי בקבוק ופערי אימוץ שכדאי לשפר בגרסאות הבאות:</p>
                        ${summary.improvements.length > 0
                            ? summary.improvements.map(i => `
                                <div class="v342-sa-insight-item">
                                    <strong>${escapeAnalyticsHtml(i.title)}</strong>
                                    <span>${escapeAnalyticsHtml(i.detail)}</span>
                                </div>
                            `).join('')
                            : '<div class="v342-sa-insight-item"><span>מצוין — לא זוהו פערי שימוש קריטיים.</span></div>'}
                    </div>
                </div>
            `;
        },

        // Students who forgot their password ask the owner, who sets a temporary one here
        async setStudentPassword(userId) {
            const user = (this.stats.registeredUsers || []).find(u => u.id === userId);
            if (!user || !window.SemesteroDialog || typeof window.SemesteroDialog.prompt !== 'function') return;
            const answer = await window.SemesteroDialog.prompt({
                title: 'סיסמה זמנית',
                message: `סיסמה זמנית ל-${user.name} (${user.email || 'ללא אימייל'}), לפחות 8 תווים. ודא קודם שהפונה הוא באמת בעל החשבון. כל המכשירים שלו ינותקו.`,
                fields: [{ key: 'password', label: 'סיסמה זמנית' }],
                confirmText: 'שמור סיסמה'
            });
            const password = answer && String(answer.password || '').trim();
            if (!password) return;
            let res;
            try {
                res = await callCloud('sem_admin_set_password', { p_token: getSessionToken(), p_user_id: userId, p_password: password });
            } catch (e) {
                res = { error: 'network' };
            }
            const failed = { weak_password: 'הסיסמה קצרה מ-8 תווים. לא בוצע שינוי.', forbidden: 'התחבר מחדש כדי לשנות סיסמאות.' };
            if (typeof showToastNotification === 'function') {
                showToastNotification(res.error ? (failed[res.error] || 'השינוי נכשל. נסה שוב.') : `✓ נשמרה סיסמה זמנית ל-${user.name}`, res.error ? 'error' : 'success');
            }
        },

        bindDelegatedHandlers(container) {
            if (!container || this._delegatedBound || typeof container.addEventListener !== 'function') return;
            this._delegatedBound = true;

            container.addEventListener('click', async (evt) => {
                const target = evt && evt.target;
                if (!target || typeof target.closest !== 'function') return;

                const refreshBtn = target.closest('#btn-refresh-site-analytics');
                if (refreshBtn) {
                    refreshBtn.disabled = true;
                    refreshBtn.innerHTML = '⌛ טוען נתונים...';
                    await this.fetchStats();
                    this.renderModal();
                    if (typeof showToastNotification === 'function') {
                        showToastNotification('✓ נתוני משתמשים וכניסות רועננו בהצלחה', 'info');
                    }
                    return;
                }

                const tabBtn = target.closest('[data-sa-tab]');
                if (tabBtn) {
                    const nextTab = tabBtn.getAttribute('data-sa-tab');
                    if (nextTab === 'overview' || nextTab === 'user' || nextTab === 'insights') {
                        this.uiState.activeTab = nextTab;
                        this.renderModal();
                    }
                    return;
                }

                const rangeBtn = target.closest('[data-sa-range]');
                if (rangeBtn) {
                    const nextRange = Number(rangeBtn.getAttribute('data-sa-range'));
                    if (nextRange === 7 || nextRange === 14 || nextRange === 30) {
                        this.uiState.rangeDays = nextRange;
                        this.renderModal();
                    }
                    return;
                }

                const pwBtn = target.closest('[data-sa-set-password]');
                if (pwBtn) {
                    await this.setStudentPassword(pwBtn.getAttribute('data-sa-set-password'));
                    return;
                }

                const userPick = target.closest('[data-sa-select-user]');
                if (userPick) {
                    const uid = userPick.getAttribute('data-sa-select-user');
                    if (uid) {
                        this.uiState.selectedUserId = uid;
                        this.uiState.activeTab = 'user';
                        this.renderModal();
                    }
                    return;
                }

                if (target.closest('#sa-prev-user') || target.closest('#sa-next-user')) {
                    const isPrev = !!target.closest('#sa-prev-user');
                    const users = this.stats.registeredUsers || [];
                    const curIdx = users.findIndex(u => u.id === this.uiState.selectedUserId);
                    const nextIdx = isPrev ? curIdx - 1 : curIdx + 1;
                    if (nextIdx >= 0 && nextIdx < users.length) {
                        this.uiState.selectedUserId = users[nextIdx].id;
                        this.renderModal();
                    }
                }
            });

            container.addEventListener('change', (evt) => {
                const target = evt && evt.target;
                if (!target) return;
                if (target.id === 'sa-user-select') {
                    this.uiState.selectedUserId = target.value;
                    this.renderModal();
                } else if (target.id === 'sa-user-sort-select') {
                    this.uiState.userSort = target.value;
                    this.renderModal();
                }
            });

            container.addEventListener('input', (evt) => {
                const target = evt && evt.target;
                if (!target || target.id !== 'sa-user-search-input') return;
                this.uiState.userSearch = target.value;
                const listEl = container.querySelector ? container.querySelector('.v342-sa-users-list') : null;
                if (listEl) {
                    listEl.innerHTML = this.renderUsersListHtml(this.getFilteredUsers());
                }
            });
        },

        renderModal() {
            const container = document.getElementById('site-analytics-content');
            if (!container) return;

            const isAdir = isDeveloperActive();
            const hasInjectedRows = Array.isArray(this.stats.registeredUsers) && this.stats.registeredUsers.length > 0;
            if (!isAdir && !hasInjectedRows) {
                container.innerHTML = `
                    <div class="v342-sa-denied">
                        <div style="font-size:2rem;margin-bottom:8px;">⛔</div>
                        <strong>גישה חסומה למפתחים בלבד</strong>
                        <p>לוח הסטטיסטיקה, הגרפים ונתוני המשתמשים זמינים אך ורק לחשבון המפתח (אדיר משה).</p>
                    </div>
                `;
                return;
            }

            const isOnline = navigator.onLine;
            const connBadge = isOnline
                ? '<span class="v342-sa-conn-badge online">🟢 מחובר לענן בזמן אמת</span>'
                : '<span class="v342-sa-conn-badge offline">🔴 מצב אופליין</span>';

            const usersCount = Number(this.stats.registeredUsersCount ?? 0);
            const rangeDays = Number(this.uiState.rangeDays) || 14;
            const activeTab = this.uiState.activeTab || 'overview';
            const summary = this.buildCohortSummary(this.stats.registeredUsers, rangeDays);
            const filteredUsers = this.getFilteredUsers();

            let bodyHtml = '';
            if (activeTab === 'user') {
                bodyHtml = this.renderUserDrilldownTabHtml(this.stats.registeredUsers, rangeDays);
            } else if (activeTab === 'insights') {
                bodyHtml = this.renderInsightsTabHtml(summary);
            } else {
                bodyHtml = this.renderOverviewTabHtml(summary, filteredUsers, rangeDays);
            }

            container.innerHTML = `
                <div class="v342-sa-top-bar">
                    <div>
                        <h3 class="v342-sa-title">📊 מרכז אנליטיקה וביצועי מוצר</h3>
                        <p class="v342-sa-subtitle">גרפים כלליים ופרטניים של כניסות, זמן שימוש פעיל ואימוץ פיצ׳רים (מנהל בלבד).</p>
                    </div>
                    <div class="v342-sa-top-actions">
                        ${connBadge}
                        <button type="button" class="btn btn-xs btn-primary v342-sa-refresh-btn" id="btn-refresh-site-analytics">🔄 רענן נתונים</button>
                    </div>
                </div>

                <div class="v342-sa-controls-row">
                    <div class="v342-sa-tabs" role="tablist">
                        <button type="button" class="v342-sa-tab-btn ${activeTab === 'overview' ? 'active' : ''}" data-sa-tab="overview">📊 מבט כללי וגרפים</button>
                        <button type="button" class="v342-sa-tab-btn ${activeTab === 'user' ? 'active' : ''}" data-sa-tab="user">👤 ניתוח פרטני למשתמש (${usersCount})</button>
                        <button type="button" class="v342-sa-tab-btn ${activeTab === 'insights' ? 'active' : ''}" data-sa-tab="insights">🧭 איפה אנחנו בטוב ואיפה להשתפר</button>
                    </div>
                    <div class="v342-sa-ranges" role="group" aria-label="טווח זמנים">
                        ${[7, 14, 30].map(d => `<button type="button" class="v342-sa-range-btn ${rangeDays === d ? 'active' : ''}" data-sa-range="${d}">${d} ימים</button>`).join('')}
                    </div>
                </div>

                ${bodyHtml}
            `;

            this.bindDelegatedHandlers(container);
        },

        async openModal() {
            // Restrict access: Strictly Developer Adir Moshe account only
            if (!isDeveloperActive()) {
                if (typeof showToastNotification === 'function') {
                    showToastNotification('⛔ גישה חסומה - נתוני משתמשים וכניסות מוגבלים לחשבון מנהל המערכת (אדיר משה) בלבד', 'error');
                } else {
                    console.warn('⛔ גישה חסומה - נתוני משתמשים וכניסות מוגבלים לחשבון מנהל המערכת (אדיר משה) בלבד');
                }
                return;
            }

            const modal = document.getElementById('site-analytics-modal');
            if (!modal) return;

            modal.style.display = 'flex';
            modal.classList.add('active');

            this.renderModal();
            await this.fetchStats();
            this.renderModal();
        },

        closeModal() {
            const modal = document.getElementById('site-analytics-modal');
            if (modal) {
                modal.style.display = 'none';
                modal.classList.remove('active');
            }
        }
    };

    window.SiteAnalytics = SiteAnalytics;

    document.addEventListener('DOMContentLoaded', () => {
        SiteAnalytics.init();
    });

})(window);

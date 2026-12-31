// ==============================================================================
// Semestero Shared Utilities (loaded early via <script src="utils.js">)
// Provides canonical HTML escaping and Technion course-code normalization across
// modules while remaining safe when required in isolated Node.js test runners.
// ==============================================================================
(function (root) {
    'use strict';

    function escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /**
     * Normalize an 8-digit SAP/Cheesefork Technion course code.
     * - preserve03SevenDigit: true  -> matches Cheesefork 7-digit '03xxxxx' -> '3xxxxxx', others -> 6-digit root
     * - preserve03SevenDigit: false -> matches flowchart 6-digit normalization (preserving '0394xxxx')
     */
    function normalizeTechnionCourseCode(raw, options) {
        if (!raw) return '';
        const str = String(raw).trim();
        const opts = options || {};
        if (opts.preserve03SevenDigit) {
            if (str.length === 8) {
                if (str.startsWith('03')) return str.substring(1);
                return str.substring(1, 4) + str.substring(5);
            }
            return str;
        }
        if (/^\d{8}$/.test(str) && str.startsWith('0') && !str.startsWith('0394')) {
            return str.slice(1, 4) + str.slice(5);
        }
        return str;
    }

    /**
     * Expand any 5/6/7/8-digit Technion course code into all equivalent length representations.
     * Supports 5-digit ('34053'), 6-digit ('034053', '104041'), 7-digit ('0940202', '1040041'),
     * stripped-8 ('340053'), and standard 8-digit ('00340053', '01040041') forms.
     */
    const codeVariantsCache = new Map();
    function getTechnionCourseCodeVariants(code, altCode) {
        // The answer depends only on the two codes, and the planner asks thousands of times per draw.
        const cacheKey = (code ? String(code) : '') + '\n' + (altCode ? String(altCode) : '');
        const known = codeVariantsCache.get(cacheKey);
        if (known) return known.slice();
        const codes = [];
        const add = (v) => {
            if (v) codes.push(v);
        };
        const process = (val) => {
            if (!val) return;
            const str = String(val).trim();
            if (!str) return;
            add(str);
            const clean = str.replace(/[-\s]/g, '');
            add(clean);
            add(clean.replace(/^0+/, ''));

            if (/^\d{5,8}$/.test(clean)) {
                if (clean.length === 8 && clean.startsWith('0')) {
                    add(clean.slice(1));
                    if (clean[4] === '0') {
                        const c6 = clean.slice(1, 4) + clean.slice(5);
                        add(c6);
                        add(c6.replace(/^0+/, ''));
                    }
                } else if (clean.length === 7) {
                    const c8 = '0' + clean;
                    add(c8);
                    if (c8[4] === '0') {
                        const c6 = c8.slice(1, 4) + c8.slice(5);
                        add(c6);
                        add(c6.replace(/^0+/, ''));
                    }
                } else if (clean.length === 6) {
                    const c8 = '0' + clean.slice(0, 3) + '0' + clean.slice(3);
                    add(c8);
                    add(c8.slice(1));
                    add(c8.replace(/^0+/, ''));
                    if (!clean.startsWith('0') && clean[2] === '0') {
                        add('00' + clean);
                        add('0' + clean);
                        add('0' + clean.slice(0, 2) + clean.slice(3));
                        add(clean.slice(0, 2) + clean.slice(3));
                    }
                } else if (clean.length === 5) {
                    const c6 = '0' + clean;
                    add(c6);
                    const c8 = '0' + c6.slice(0, 3) + '0' + c6.slice(3);
                    add(c8);
                    add(c8.slice(1));
                    add(c8.replace(/^0+/, ''));
                }
            }
        };
        process(code);
        process(altCode);
        const variants = Array.from(new Set(codes)).filter(Boolean);
        if (codeVariantsCache.size > 20000) codeVariantsCache.clear();
        codeVariantsCache.set(cacheKey, variants);
        return variants.slice();
    }

    function setButtonLoading(target, isLoading, loadingText) {
        if (typeof document === 'undefined' || !target) return;
        const btn = typeof target === 'string' ? document.getElementById(target) : target;
        if (!btn) return;
        if (isLoading) {
            if (btn.dataset && btn.dataset.origHtml === undefined) {
                btn.dataset.origHtml = btn.innerHTML;
            }
            btn.classList.add('is-loading');
            btn.setAttribute('aria-busy', 'true');
            btn.disabled = true;
            if (loadingText) {
                btn.textContent = loadingText;
            }
        } else {
            btn.classList.remove('is-loading');
            btn.removeAttribute('aria-busy');
            btn.disabled = false;
            if (btn.dataset && btn.dataset.origHtml !== undefined) {
                btn.innerHTML = btn.dataset.origHtml;
                delete btn.dataset.origHtml;
            }
        }
    }

    // Technion Panopto moved to the cloud tenant; the old panopto.technion.ac.il host is retired.
    const PANOPTO_LIST_URL = 'https://panoptotech.cloud.panopto.eu/Panopto/Pages/Sessions/List.aspx';
    const PANOPTO_COURSE_FOLDERS = {
        '114052': '02dfe45a-0c07-4045-8651-b4f100856a40'
    };

    function getPanoptoCourseUrl(courseCode) {
        const code = String(courseCode || '').trim();
        const digits = code.replace(/\D/g, '').replace(/^0+/, '');
        const variants = getTechnionCourseCodeVariants(code, null).map((v) => String(v).replace(/^0+/, ''));
        const folderKey = [digits, ...variants].find((v) => PANOPTO_COURSE_FOLDERS[v]);
        if (folderKey) return `${PANOPTO_LIST_URL}#folderID=%22${PANOPTO_COURSE_FOLDERS[folderKey]}%22`;
        const query = digits ? digits.padStart(6, '0') : code; // course codes are written with their leading zero
        return query ? `${PANOPTO_LIST_URL}#query=${encodeURIComponent(query)}` : PANOPTO_LIST_URL;
    }

    // A midterm's official name is "בוחן מועד א", so "מועד א" in a title does not yet mean the final exam. Every search for a final exam asks this first.
    function isMidtermTask(task) {
        if (!task) return false;
        const title = String(task.title || '');
        if (task.type === 'midterm' || /אמצע|midterm/i.test(title)) return true;
        return /בוחן|quiz/i.test(title) && !/מבחן|בחינה/.test(title);
    }

    // Old saves stored the first summer semester as 9. Regular semester 9 now exists, so migrate
    // legacy summer-9 entries and their matching courses together to 2.5 without touching regular
    // semester 9 or mutating any sync timestamps. Idempotent.
    function normalizeLegacySummerNine(state) {
        if (!state || typeof state !== 'object') return false;
        let changed = false;
        const isSummerEntry = (s) => Boolean(s && (s.isSummer === true || s.type === 'summer'));
        const keysOf = (code, altCode, extraId) => {
            const set = new Set(getTechnionCourseCodeVariants(code, altCode));
            if (extraId !== undefined && extraId !== null && extraId !== '') set.add(String(extraId).trim());
            return Array.from(set).filter(Boolean);
        };

        const regularNineCourseKeys = new Set();
        const legacySummerCourseKeys = new Set();

        if (Array.isArray(state.degreePlan)) {
            let summerChanged = false;
            const legacyEntries = [];
            let target25 = null;

            state.degreePlan.forEach(s => {
                if (!s || typeof s !== 'object') return;
                const semNum = Number(s.semester);
                if (semNum === 9) {
                    if (isSummerEntry(s)) {
                        (s.courses || []).forEach(c => {
                            if (!c) return;
                            keysOf(c.code, c.altCode, c.id).forEach(k => legacySummerCourseKeys.add(k));
                        });
                        legacyEntries.push(s);
                    } else {
                        (s.courses || []).forEach(c => {
                            if (!c) return;
                            keysOf(c.code, c.altCode, c.id).forEach(k => regularNineCourseKeys.add(k));
                        });
                    }
                } else if (semNum === 2.5 && isSummerEntry(s) && !target25) {
                    target25 = s;
                }
            });

            if (legacyEntries.length > 0) {
                summerChanged = true;
                changed = true;
                const kept = [];
                state.degreePlan.forEach(s => {
                    if (!s || typeof s !== 'object') return;
                    if (legacyEntries.includes(s)) {
                        if (target25) {
                            target25.courses = Array.isArray(target25.courses) ? target25.courses : [];
                            const existingKeys = new Set();
                            target25.courses.forEach(ec => {
                                if (!ec) return;
                                keysOf(ec.code, ec.altCode, ec.id).forEach(k => existingKeys.add(k));
                            });
                            (s.courses || []).forEach(c => {
                                if (!c) return;
                                const ck = keysOf(c.code, c.altCode, c.id);
                                if (!ck.some(k => existingKeys.has(k))) {
                                    target25.courses.push(c);
                                    ck.forEach(k => existingKeys.add(k));
                                }
                            });
                            return; // drop duplicate legacy summer-9 entry
                        }
                        s.semester = 2.5;
                        s.isSummer = true;
                        s.yearLabel = 'א׳';
                        if (!s.title || s.title === 'סמסטר 9' || s.title === 'סמסטר קיץ ב׳') {
                            s.title = 'סמסטר קיץ א׳';
                        }
                        target25 = s;
                    }
                    kept.push(s);
                });
                state.degreePlan = kept;
            }

            if (target25 && isSummerEntry(target25)) {
                if (target25.yearLabel === 'ב׳' || !target25.yearLabel) {
                    if (target25.yearLabel !== 'א׳') {
                        target25.yearLabel = 'א׳';
                        changed = true;
                    }
                }
                if (!target25.title || target25.title === 'סמסטר 9' || target25.title === 'סמסטר קיץ ב׳') {
                    target25.title = 'סמסטר קיץ א׳';
                    changed = true;
                }
            }

            if (summerChanged) {
                state.degreePlan.sort((a, b) => (Number(a && a.semester) || 1) - (Number(b && b.semester) || 1));
            }
        }

        if (state.courses && typeof state.courses === 'object' && !Array.isArray(state.courses)) {
            Object.entries(state.courses).forEach(([key, course]) => {
                if (!course || typeof course !== 'object') return;
                const cKeys = keysOf(course.code || key, course.altCode, key);
                if (course.id) keysOf(course.id).forEach(k => cKeys.push(k));
                const inRegularNine = cKeys.some(k => regularNineCourseKeys.has(k));
                const inLegacySummerNine = cKeys.some(k => legacySummerCourseKeys.has(k));
                if ((inLegacySummerNine && !inRegularNine && Number(course.semester) !== 2.5) ||
                    (Number(course.semester) === 9 && !inRegularNine)) {
                    course.semester = 2.5;
                    changed = true;
                }
            });
        }

        return changed;
    }

    // How a semester is called on the screen. Its number in the saved data never changes; "started in the spring" only turns the seasons around.
    function semesterTerm(sem) {
        const n = Number(sem);
        if (n % 1 !== 0) return 'summer';
        const startedInSpring = Boolean(root && root.gameState && root.gameState.startedInSpring);
        return (n % 2 === 1) !== startedInSpring ? 'winter' : 'spring';
    }

    const SEASON_NAMES = { winter: 'חורף', spring: 'אביב', summer: 'קיץ' };
    const semesterSeason = sem => SEASON_NAMES[semesterTerm(sem)];

    // "סמסטר 9 · חורף" for titles and lists. Sentences and small places write only "סמסטר 9".
    function semesterName(sem) {
        const n = Number(sem);
        if (!Number.isFinite(n) || n < 1) return `סמסטר ${sem}`;
        if (n % 1 !== 0) {
            const year = Math.ceil(Math.floor(n) / 2);
            return `סמסטר קיץ ${['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳'][year - 1] || year}`;
        }
        return `סמסטר ${n} · ${semesterSeason(n)}`;
    }

    if (root) {
        root.semesterTerm = semesterTerm;
        root.semesterSeason = semesterSeason;
        root.semesterName = semesterName;
        root.isMidtermTask = isMidtermTask;
        root.normalizeLegacySummerNine = normalizeLegacySummerNine;
        root.__semesteroUtils = { escapeHtml, normalizeTechnionCourseCode, getTechnionCourseCodeVariants, setButtonLoading, getPanoptoCourseUrl, normalizeLegacySummerNine };
        if (typeof root.getPanoptoCourseUrl !== 'function') root.getPanoptoCourseUrl = getPanoptoCourseUrl;
        if (typeof root.escapeHtml !== 'function') root.escapeHtml = escapeHtml;
        if (typeof root.normalizeTechnionCourseCode !== 'function') {
            root.normalizeTechnionCourseCode = normalizeTechnionCourseCode;
        }
        if (typeof root.getTechnionCourseCodeVariants !== 'function') {
            root.getTechnionCourseCodeVariants = getTechnionCourseCodeVariants;
        }
        if (typeof root.setButtonLoading !== 'function') {
            root.setButtonLoading = setButtonLoading;
        }
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { semesterTerm, semesterSeason, semesterName, isMidtermTask, escapeHtml, normalizeTechnionCourseCode, getTechnionCourseCodeVariants, setButtonLoading, getPanoptoCourseUrl, normalizeLegacySummerNine };
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));

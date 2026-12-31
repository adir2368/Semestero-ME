/**
 * Semestero ME — Technion SAP Tier-1 Live Sync & Data Hierarchy Engine (Option A)
 * Module: sap_sync_engine.js
 *
 * Strictly zero browser requests to portalex.technion.ac.il.
 * Consumes daily-refreshed CORS JSON endpoints (sap.cheesefork.cf -> github.io failover,
 * ug.cheesefork.cf for legacy < 202401, and technion-calendar-events/latest.json).
 *
 * 6-Tier Authority Hierarchy:
 *   1: Technion SAP (catalog, credits, prereqs, exams FI/FB, midterm MI, rooms, holidays)
 *   2: Explicit Student Manual Overrides (manual date locks, custom task edits, grades, degree plan)
 *   3: Moodle 26 Live iCal (ongoing HW/labs/projects/extensions)
 *   4: CheeseFork User Link (active courses & chosen group numbers)
 *   5: Personal Overlays (Google Calendar, ICS, Pangea study progress)
 *   6: Bundled Offline Fallback (cheesefork_database.js & planner_catalog.js)
 */
(function (global) {
    'use strict';

    const TIERS = Object.freeze({
        SAP: 1,
        USER_MANUAL: 2,
        MOODLE: 3,
        CHEESEFORK: 4,
        PERSONAL_OVERLAY: 5,
        OFFLINE_BUNDLE: 6
    });

    const ENDPOINTS = Object.freeze({
        LAST_SEMESTERS_URL: 'https://sap.cheesefork.cf/last_semesters.json',
        PRIMARY_COURSES_CDN: 'https://sap.cheesefork.cf/courses_{year}_{sapSemester}.json',
        FALLBACK_COURSES_GH: 'https://michael-maltsev.github.io/technion-sap-info-fetcher/courses_{year}_{sapSemester}.json',
        LEGACY_UG_URL: 'https://ug.cheesefork.cf/courses_{cfSemester}.min.js',
        CALENDAR_LATEST_URL: 'https://michael-maltsev.github.io/technion-calendar-events/latest.json'
    });

    const META_STORAGE_KEY = 'semestero_sap_meta_v1';
    const EXAM_CHANGES_STORAGE_KEY = 'ast_sap_exam_changes_v1';
    const IDB_NAME = 'semestero_sap_idb_v1';
    const IDB_STORE = 'catalogs';
    const FRESH_TTL_MS = 10 * 60 * 1000; // Matches Cache-Control: max-age=600
    const EXCLUDED_GROUPS = new Set([77, 69, 86]);
    const DUMMY_TIME_RX = /^0(\d):0\d\s*-\s*0\1:0\d$|^00:0[1-9]\s*-\s*01:00$/;
    const HEBREW_SEASON_MAP = { 200: 'חורף', 201: 'אביב', 202: 'קיץ' };

    const memoryCatalogMaps = new Map();
    const memoryCatalogRaw = new Map();
    let activeMetaCache = null;
    let activeSyncPromise = null;

    function nextSyncTs() {
        if (typeof global !== 'undefined' && typeof global.nextSemesteroSyncTs === 'function') {
            return global.nextSemesteroSyncTs();
        }
        return Date.now();
    }

    function readMeta() {
        if (activeMetaCache) return activeMetaCache;
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem(META_STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        activeMetaCache = parsed;
                        return activeMetaCache;
                    }
                }
            }
        } catch (_) {}
        activeMetaCache = {
            lastSemesters: [],
            calendarLatest: null,
            lastCheckedAt: 0,
            lastSuccessAt: 0,
            activeTermKey: '',
            scheduledCounts: {},
            status: 'idle'
        };
        return activeMetaCache;
    }

    function writeMeta(meta) {
        activeMetaCache = meta;
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
            }
        } catch (_) {}
    }

    // -------------------------------------------------------------------------
    // Section 4: Canonical Semester & Course Number Converters
    // -------------------------------------------------------------------------
    function sapToCfSemester(year, sapSemester) {
        const y = Number(year);
        const s = Number(sapSemester);
        if (!Number.isFinite(y) || !Number.isFinite(s) || s < 200 || s > 202) return '';
        return String(y) + String(s - 200 + 1).padStart(2, '0');
    }

    function cfToSapSemester(input) {
        if (input && typeof input === 'object') {
            const y = Number(input.year);
            const s = Number(input.semester || input.sapSemester);
            if (Number.isFinite(y) && Number.isFinite(s) && s >= 200 && s <= 202) {
                return { year: y, sapSemester: s, cfSemester: sapToCfSemester(y, s) };
            }
        }
        const raw = String(input || '').trim().replace(/_+$/, '');
        const sapMatch = raw.match(/^(\d{4})_(20[012])$/);
        if (sapMatch) {
            const y = Number(sapMatch[1]);
            const s = Number(sapMatch[2]);
            return { year: y, sapSemester: s, cfSemester: sapToCfSemester(y, s) };
        }
        const cfMatch = raw.match(/^(\d{4})(0[123])$/);
        if (cfMatch) {
            const y = Number(cfMatch[1]);
            const cfNum = parseInt(cfMatch[2], 10);
            const sapSem = cfNum - 1 + 200;
            return { year: y, sapSemester: sapSem, cfSemester: raw };
        }
        return null;
    }

    function toCode8(code) {
        const s = String(code || '').trim();
        if (!s) return '';
        if (/^\d{8}$/.test(s)) return s;
        const m97 = s.match(/^9730(\d{2})$/);
        if (m97) return '970300' + m97[1];
        const m6 = s.match(/^(\d{3})(\d{3})$/);
        if (m6) return '0' + m6[1] + '0' + m6[2];
        const digits = s.replace(/\D/g, '');
        if (/^\d{6}$/.test(digits)) {
            const d97 = digits.match(/^9730(\d{2})$/);
            if (d97) return '970300' + d97[1];
            const d6 = digits.match(/^(\d{3})(\d{3})$/);
            if (d6) return '0' + d6[1] + '0' + d6[2];
        }
        if (/^\d{5}$/.test(digits)) {
            const padded6 = '0' + digits;
            return '0' + padded6.slice(0, 3) + '0' + padded6.slice(3);
        }
        if (/^\d{7}$/.test(digits)) return '0' + digits;
        return s;
    }

    function toCode6(code) {
        const s = String(code || '').trim();
        if (!s) return '';
        if (/^\d{6}$/.test(s)) return s;
        const m97 = s.match(/^970300(\d{2})$/);
        if (m97) return '9730' + m97[1];
        const m8 = s.match(/^0(\d{3})0(\d{3})$/);
        if (m8) return m8[1] + m8[2];
        const digits = s.replace(/\D/g, '');
        const d97 = digits.match(/^970300(\d{2})$/);
        if (d97) return '9730' + d97[1];
        const d8 = digits.match(/^0(\d{3})0(\d{3})$/);
        if (d8) return d8[1] + d8[2];
        return s;
    }

    function getCodeVariants(code) {
        const raw = String(code || '').trim();
        if (!raw) return [];
        const c8 = toCode8(raw);
        const c6 = toCode6(raw);
        const stripped = raw.replace(/^0+/, '');
        const c8Stripped = c8.replace(/^0+/, '');
        return Array.from(new Set([raw, c8, c6, stripped, c8Stripped].filter(Boolean)));
    }

    function getSemesterKey(year, sapSemester) {
        return `${year}_${sapSemester}`;
    }

    function getHebrewTermLabel(year, sapSemester) {
        const y = Number(year);
        const s = Number(sapSemester);
        const season = HEBREW_SEASON_MAP[s] || '';
        if (!Number.isFinite(y) || !season) return `${year}_${sapSemester}`;
        return `${season} • ${y}_${s}`;
    }

    // -------------------------------------------------------------------------
    // Section 5 & 6: Parsers, Sanitizers & Anti-Regression Validators
    // -------------------------------------------------------------------------
    function normalizeBuildingName(str) {
        const s = String(str || '').trim().replace(/\s+/g, ' ');
        if (!s) return '';
        return s
            .replace(/^בניי?ן\s+(?:ע['"״׳]?ש\s+|עש\s+)?/i, '')
            .replace(/^ע['"״׳]?ש\s+/i, '')
            .trim();
    }

    function parseSapExamString(raw) {
        const s = String(raw || '').trim();
        if (!s) return null;

        let isoDate = '';
        let rest = s;
        const dmy = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})\s*(.*)$/);
        const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s*(.*)$/);
        if (dmy) {
            const dd = dmy[1].padStart(2, '0');
            const mm = dmy[2].padStart(2, '0');
            isoDate = `${dmy[3]}-${mm}-${dd}`;
            rest = dmy[4] || '';
        } else if (ymd) {
            const mm = ymd[2].padStart(2, '0');
            const dd = ymd[3].padStart(2, '0');
            isoDate = `${ymd[1]}-${mm}-${dd}`;
            rest = ymd[4] || '';
        } else {
            return null;
        }

        let startTime = '';
        let endTime = '';
        let notes = '';

        const timeMatch = rest.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
        if (timeMatch) {
            const st = timeMatch[1].padStart(5, '0');
            const et = timeMatch[2].padStart(5, '0');
            if (!(st === '00:00' && et === '00:00')) {
                startTime = st;
                endTime = et;
            }
            rest = rest.replace(timeMatch[0], ' ').trim();
        } else {
            const singleTime = rest.match(/(\d{1,2}:\d{2})/);
            if (singleTime) {
                const st = singleTime[1].padStart(5, '0');
                if (st !== '00:00') startTime = st;
                rest = rest.replace(singleTime[0], ' ').trim();
            }
        }

        const noteMatch = rest.match(/\(([^)]+)\)/);
        if (noteMatch) {
            notes = noteMatch[1].trim();
        } else {
            const cleaned = rest.replace(/^[-–—•,:\s]+|[-–—•,:\s]+$/g, '').trim();
            if (cleaned) notes = cleaned;
        }

        return { isoDate, startTime, endTime, notes, raw: s };
    }

    function sanitizeCourseSchedule(scheduleArr) {
        if (!Array.isArray(scheduleArr) || scheduleArr.length === 0) return [];
        const baseClean = [];
        for (let i = 0; i < scheduleArr.length; i++) {
            const slot = scheduleArr[i];
            if (!slot || typeof slot !== 'object') continue;
            const day = String(slot['יום'] ?? slot.day ?? '').trim();
            if (day === 'שבת' || Number(slot.weekday) === 6 || Number(slot.dayIndex) === 6) continue;
            const timeStr = String(slot['שעה'] ?? slot.hours ?? slot.time ?? '').trim().replace(/\s*-\s*/, ' - ');
            if (timeStr && DUMMY_TIME_RX.test(timeStr)) continue;

            const normalizedSlot = Object.assign({}, slot);
            if (normalizedSlot['בניין'] !== undefined) {
                normalizedSlot['בניין'] = normalizeBuildingName(normalizedSlot['בניין']);
            }
            if (normalizedSlot.building !== undefined) {
                normalizedSlot.building = normalizeBuildingName(normalizedSlot.building);
            }
            if (timeStr && normalizedSlot['שעה'] !== undefined) {
                normalizedSlot['שעה'] = timeStr;
            }
            baseClean.push(normalizedSlot);
        }

        if (baseClean.length === 0) return [];

        // Section 6.1: Drop groups 77 (China), 69 (external), 86 unless doing so leaves schedule empty
        const groupFiltered = baseClean.filter(slot => {
            const gRaw = slot['קבוצה'] ?? slot.group;
            if (gRaw === undefined || gRaw === null || gRaw === '') return true;
            const gNum = Number(String(gRaw).trim());
            return !EXCLUDED_GROUPS.has(gNum);
        });
        return groupFiltered.length > 0 ? groupFiltered : baseClean;
    }

    function semesterOrderKey(item) {
        if (!item) return 0;
        return Number(item.year || 0) * 1000 + Number(item.semester || item.sapSemester || 0);
    }

    function validateLastSemesters(nextList, prevList) {
        if (!Array.isArray(nextList) || nextList.length < 3) {
            return { ok: false, reason: 'last_semesters has fewer than 3 entries' };
        }
        const valid = nextList.every(s => s && Number(s.year) >= 2020 && [200, 201, 202].includes(Number(s.semester)));
        if (!valid) {
            return { ok: false, reason: 'last_semesters contains invalid year/semester entry' };
        }
        const nextNewest = Math.max(...nextList.map(semesterOrderKey));
        if (Array.isArray(prevList) && prevList.length > 0) {
            const prevNewest = Math.max(...prevList.map(semesterOrderKey));
            if (nextNewest < prevNewest) {
                return { ok: false, reason: `last_semesters regressed (${nextNewest} < ${prevNewest})` };
            }
        }
        return { ok: true, newestKey: nextNewest };
    }

    // Spring is published while the winter exams are still ahead, so the newest semester is not always the one a course belongs to.
    // running: the semester of this date. timetable: the one the student's timetable was imported from, when it is not an older one.
    // previous: the semester that just ended, because some of its last exams are a few days after its official end.
    const LATE_EXAM_DAYS = 21;
    function pickSemesters(lastSemesters, timetableSemester, date = new Date()) {
        const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const sorted = (Array.isArray(lastSemesters) ? [...lastSemesters] : []).sort((a, b) => semesterOrderKey(a) - semesterOrderKey(b));
        const started = sorted.filter(s => String(s.start || '') <= today); // without a start date a semester counts as started
        const running = started[started.length - 1] || sorted[0] || { year: 2026, semester: 200 };
        const before = started[started.length - 2];
        const daysOver = before && before.end ? (Date.parse(today) - Date.parse(before.end)) / 86400000 : NaN;
        const own = cfToSapSemester(timetableSemester);
        const timetable = own && sorted.find(s => semesterOrderKey(s) === semesterOrderKey(own) && semesterOrderKey(s) >= semesterOrderKey(running));
        const keyOf = s => s ? getSemesterKey(s.year, s.semester) : '';
        return { today, running: keyOf(running), timetable: keyOf(timetable), previous: daysOver <= LATE_EXAM_DAYS ? keyOf(before) : '' };
    }

    function countScheduledCourses(coursesArr) {
        if (!Array.isArray(coursesArr)) return 0;
        let count = 0;
        for (let i = 0; i < coursesArr.length; i++) {
            const c = coursesArr[i];
            if (c && Array.isArray(c.schedule) && c.schedule.length > 0) count++;
        }
        return count;
    }

    function validateCatalogSnapshot(coursesArr, prevScheduledCount = 0) {
        if (!Array.isArray(coursesArr) || coursesArr.length === 0) {
            return { ok: false, reason: 'catalog is empty', scheduledCount: 0 };
        }
        const scheduledCount = countScheduledCourses(coursesArr);
        if (scheduledCount === 0) {
            return { ok: false, reason: 'all courses have empty schedules', scheduledCount: 0 };
        }
        const prev = Number(prevScheduledCount) || 0;
        if (prev > 0) {
            const maxAllowedDrop = Math.max(5, Math.floor(prev * 0.02));
            const drop = prev - scheduledCount;
            if (drop > maxAllowedDrop) {
                return {
                    ok: false,
                    reason: `scheduled courses dropped by ${drop} (prev=${prev}, next=${scheduledCount}, maxDrop=${maxAllowedDrop})`,
                    scheduledCount
                };
            }
        }
        return { ok: true, scheduledCount };
    }

    function normalizeSapCourseEntry(rawItem) {
        if (!rawItem || !rawItem.general) return null;
        const g = rawItem.general;
        const rawCode = String(g['מספר מקצוע'] || '').trim();
        if (!rawCode) return null;
        const code8 = toCode8(rawCode);
        const code6 = toCode6(rawCode);
        const creditsVal = parseFloat(String(g['נקודות'] || '').replace(',', '.'));
        const schedule = sanitizeCourseSchedule(rawItem.schedule || []);
        return {
            code8,
            code6,
            name: String(g['שם מקצוע'] || '').trim(),
            credits: (!isNaN(creditsVal) && creditsVal > 0) ? creditsVal : 0,
            faculty: String(g['פקולטה'] || '').trim(),
            frame: String(g['מסגרת לימודים'] || '').trim(),
            syllabus: String(g['סילבוס'] || '').trim(),
            staff: String(g['אחראים'] || '').trim(),
            notes: String(g['הערות'] || '').trim(),
            prereqsRaw: String(g['מקצועות קדם'] || '').trim(),
            coreqsRaw: String(g['מקצועות צמודים'] || '').trim(),
            antiReqs: {
                equal: String(g['מקצועות ללא זיכוי נוסף'] || '').trim(),
                contains: String(g['מקצועות ללא זיכוי נוסף (מכילים)'] || '').trim(),
                contained: String(g['מקצועות ללא זיכוי נוסף (מוכלים)'] || '').trim()
            },
            exams: {
                moedA: parseSapExamString(g['מועד א']),
                moedB: parseSapExamString(g['מועד ב']),
                midtermA: parseSapExamString(g['בוחן מועד א']),
                midtermB: parseSapExamString(g['בוחן מועד ב']),
                midtermC: parseSapExamString(g['בוחן מועד ג'])
            },
            schedule
        };
    }

    function buildCatalogMapFromArray(coursesArr) {
        const byCode = new Map();
        if (!Array.isArray(coursesArr)) return byCode;
        for (let i = 0; i < coursesArr.length; i++) {
            const item = coursesArr[i];
            if (!item || !item.general) continue;
            const cleanSchedule = sanitizeCourseSchedule(item.schedule || []);
            const normalized = normalizeSapCourseEntry({ general: item.general, schedule: cleanSchedule });
            if (!normalized) continue;
            const entry = {
                general: item.general,
                schedule: cleanSchedule,
                _normalized: normalized
            };
            getCodeVariants(normalized.code8).forEach(k => byCode.set(k, entry));
        }
        return byCode;
    }

    // -------------------------------------------------------------------------
    // IndexedDB Persistence (avoids localStorage 5MB quota exhaustion)
    // -------------------------------------------------------------------------
    function openIdb() {
        return new Promise((resolve) => {
            if (typeof indexedDB === 'undefined') return resolve(null);
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(IDB_STORE)) {
                        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
    }

    async function idbGetCatalog(key) {
        const db = await openIdb();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).get(key);
                req.onsuccess = () => resolve(req.result || null);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
    }

    async function idbSetCatalog(key, coursesArr, fetchedAt, scheduledCount) {
        const db = await openIdb();
        if (!db) return false;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put({ key, courses: coursesArr, fetchedAt, scheduledCount });
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch (_) {
                resolve(false);
            }
        });
    }

    // -------------------------------------------------------------------------
    // Network Fetching (Strictly Option A Static Endpoints — Zero Portalex Hits)
    // -------------------------------------------------------------------------
    async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        try {
            const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
            if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
            return await resp.json();
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function fetchLegacyUgCatalog(cfSemester) {
        const url = ENDPOINTS.LEGACY_UG_URL.replace('{cfSemester}', cfSemester);
        const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
        try {
            const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
            if (!resp.ok) return null;
            const rawJs = await resp.text();
            const body = rawJs.replace(/^\s*var\s+courses_from_rishum\s*=\s*/, '').replace(/;\s*$/, '').trim();
            const arr = JSON.parse(body);
            return Array.isArray(arr) ? arr : null;
        } catch (_) {
            return null;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function getSemesterCatalogMap(semInput, opts = {}) {
        const parsed = cfToSapSemester(semInput);
        if (!parsed) return null;
        const { year, sapSemester, cfSemester } = parsed;
        const semKey = getSemesterKey(year, sapSemester);
        const forceRefresh = !!opts.forceRefresh;

        const meta = readMeta();
        if (!forceRefresh && memoryCatalogMaps.has(semKey)) {
            const rawEntry = memoryCatalogRaw.get(semKey);
            if (rawEntry && (Date.now() - rawEntry.fetchedAt) < FRESH_TTL_MS) {
                return memoryCatalogMaps.get(semKey);
            }
        }

        const cached = await idbGetCatalog(semKey);
        if (!forceRefresh && cached && Array.isArray(cached.courses) && (Date.now() - (cached.fetchedAt || 0)) < FRESH_TTL_MS) {
            const map = buildCatalogMapFromArray(cached.courses);
            memoryCatalogMaps.set(semKey, map);
            memoryCatalogRaw.set(semKey, { courses: cached.courses, fetchedAt: cached.fetchedAt });
            return map;
        }

        let fetchedArr = null;
        if (cfSemester < '202401') {
            fetchedArr = await fetchLegacyUgCatalog(cfSemester);
        } else {
            const primaryUrl = ENDPOINTS.PRIMARY_COURSES_CDN
                .replace('{year}', year)
                .replace('{sapSemester}', sapSemester);
            const fallbackUrl = ENDPOINTS.FALLBACK_COURSES_GH
                .replace('{year}', year)
                .replace('{sapSemester}', sapSemester);
            try {
                fetchedArr = await fetchJsonWithTimeout(primaryUrl, 10000);
            } catch (_) {
                try {
                    fetchedArr = await fetchJsonWithTimeout(fallbackUrl, 12000);
                } catch (_2) {
                    fetchedArr = null;
                }
            }
        }

        if (fetchedArr) {
            const prevCount = Number((meta.scheduledCounts && meta.scheduledCounts[semKey]) || (cached && cached.scheduledCount) || 0);
            const guard = validateCatalogSnapshot(fetchedArr, prevCount);
            if (guard.ok) {
                const now = Date.now();
                const map = buildCatalogMapFromArray(fetchedArr);
                memoryCatalogMaps.set(semKey, map);
                memoryCatalogRaw.set(semKey, { courses: fetchedArr, fetchedAt: now });
                meta.scheduledCounts = meta.scheduledCounts || {};
                meta.scheduledCounts[semKey] = guard.scheduledCount;
                meta.lastCheckedAt = now;
                meta.lastSuccessAt = now;
                meta.status = 'ok';
                writeMeta(meta);
                await idbSetCatalog(semKey, fetchedArr, now, guard.scheduledCount);
                return map;
            }
            console.warn('[SapSyncEngine] Snapshot rejected by anti-regression guard:', semKey, guard.reason);
        }

        // Offline / validation fallback to IndexedDB cache or memory
        if (cached && Array.isArray(cached.courses)) {
            const map = buildCatalogMapFromArray(cached.courses);
            memoryCatalogMaps.set(semKey, map);
            memoryCatalogRaw.set(semKey, { courses: cached.courses, fetchedAt: cached.fetchedAt || 0 });
            return map;
        }
        return memoryCatalogMaps.get(semKey) || null;
    }

    function lookupCourse(code) {
        const variants = getCodeVariants(code);
        if (!variants.length) return null;
        const meta = readMeta();
        const searchKeys = [];
        if (meta.activeTermKey) searchKeys.push(meta.activeTermKey);
        memoryCatalogMaps.forEach((_, k) => {
            if (!searchKeys.includes(k)) searchKeys.push(k);
        });
        for (let i = 0; i < searchKeys.length; i++) {
            const m = memoryCatalogMaps.get(searchKeys[i]);
            if (!m) continue;
            for (let j = 0; j < variants.length; j++) {
                const hit = m.get(variants[j]);
                if (hit && hit._normalized) return hit._normalized;
            }
        }
        return null;
    }

    function getPendingExamDateChanges() {
        try {
            if (typeof localStorage === 'undefined') return [];
            const raw = localStorage.getItem(EXAM_CHANGES_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function refreshNotificationUi() {
        if (typeof global === 'undefined') return;
        if (typeof global.renderInAppNotificationHub === 'function') global.renderInAppNotificationHub();
        else if (typeof global.updateNotificationBadge === 'function') global.updateNotificationBadge();
    }

    function recordExamDateChanges(changes) {
        if (!Array.isArray(changes) || !changes.length) return;
        const existing = getPendingExamDateChanges();
        const keyOf = c => `${c.courseCode}|${c.title}|${c.newDate}|${c.drifted ? '1' : '0'}`;
        const seen = new Set(existing.map(keyOf));
        const merged = [...existing];
        changes.forEach(c => {
            if (!c || !c.newDate) return;
            const k = keyOf(c);
            if (seen.has(k)) return;
            seen.add(k);
            merged.push(c);
        });
        const capped = merged.slice(-20);
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(EXAM_CHANGES_STORAGE_KEY, JSON.stringify(capped));
            }
        } catch (_) {}
        refreshNotificationUi();
    }

    function dismissExamDateChanges() {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem(EXAM_CHANGES_STORAGE_KEY);
            }
        } catch (_) {}
        refreshNotificationUi();
    }

    // -------------------------------------------------------------------------
    // 5-Tier Reconciliation Engine (Policy A1 + Policy A2)
    // -------------------------------------------------------------------------
    function ensureExamTask(course, state, spec) {
        // spec: { key, defaultId, title, type, examObj, matcher, onDateChange, onMetaChange }
        if (!course || !spec || !spec.examObj || !spec.examObj.isoDate) return false;
        course.tasks = Array.isArray(course.tasks) ? course.tasks : [];
        let task = course.tasks.find(spec.matcher);
        const exam = spec.examObj;
        const formattedTimeRange = exam.startTime
            ? (exam.endTime ? `${exam.startTime} - ${exam.endTime}` : exam.startTime)
            : '';

        if (!task) {
            task = {
                id: spec.defaultId,
                title: spec.title,
                type: spec.type,
                completed: false,
                status: 'not_started',
                xp: spec.type === 'midterm' ? 200 : 500,
                dueDate: exam.isoDate,
                ...(exam.startTime ? { dueTime: exam.startTime } : {}),
                ...(exam.endTime ? { examEndTime: exam.endTime } : {}),
                ...(exam.notes ? { sapNotes: exam.notes } : {}),
                sourceTier: TIERS.SAP,
                sapOfficialDueDate: exam.isoDate,
                sapOfficialTime: formattedTimeRange,
                sapDateDrifted: false
            };
            course.tasks.push(task);
            return true;
        }

        const ov = (state && state.userTaskOverrides && task.id) ? state.userTaskOverrides[task.id] : null;
        const isManualLocked = !!(task.manualDateLocked || (ov && ov.dueDateLocked));
        const prevDate = String(task.dueDate || '').trim().slice(0, 10);
        const prevOfficialDate = String(task.sapOfficialDueDate || '').trim().slice(0, 10);
        const prevOfficialTime = String(task.sapOfficialTime || '');
        const prevDrifted = !!task.sapDateDrifted;
        const prevLocked = !!task.manualDateLocked;
        let changed = false;

        if (task.sapOfficialDueDate !== exam.isoDate) {
            task.sapOfficialDueDate = exam.isoDate;
        }
        if (task.sapOfficialTime !== formattedTimeRange) {
            task.sapOfficialTime = formattedTimeRange;
        }

        if (isManualLocked) {
            // Policy A1: Keep Tier-2 student override, flag drift if official SAP date changed underneath
            const currentDatePart = prevDate;
            const drifted = !!(currentDatePart && currentDatePart !== exam.isoDate);
            if (task.sapDateDrifted !== drifted) {
                task.sapDateDrifted = drifted;
            }
            task.manualDateLocked = true;
            const officialMetaChanged = (prevOfficialDate !== exam.isoDate) ||
                (prevOfficialTime !== formattedTimeRange) ||
                (prevDrifted !== drifted) ||
                !prevLocked;
            const shouldAnnounce = drifted && (prevOfficialDate ? prevOfficialDate !== exam.isoDate : !prevDrifted);
            if (shouldAnnounce && typeof spec.onDateChange === 'function') {
                spec.onDateChange({
                    courseCode: String(course.code || ''),
                    courseName: course.name || String(course.code || ''),
                    title: task.title || spec.title,
                    oldDate: prevDate,
                    newDate: exam.isoDate,
                    drifted: true,
                    detectedAt: Date.now()
                });
            }
            if (officialMetaChanged && typeof spec.onMetaChange === 'function') {
                spec.onMetaChange();
            }
            return false;
        }

        // Unlocked -> Tier 1 SAP auto-updates date, hours, and notes
        if (prevDate !== exam.isoDate) {
            task.dueDate = exam.isoDate;
            changed = true;
            if (prevDate && typeof spec.onDateChange === 'function') {
                spec.onDateChange({
                    courseCode: String(course.code || ''),
                    courseName: course.name || String(course.code || ''),
                    title: task.title || spec.title,
                    oldDate: prevDate,
                    newDate: exam.isoDate,
                    drifted: false,
                    detectedAt: Date.now()
                });
            }
        }
        if (exam.startTime && task.dueTime !== exam.startTime) {
            task.dueTime = exam.startTime;
            changed = true;
        }
        if (exam.endTime && task.examEndTime !== exam.endTime) {
            task.examEndTime = exam.endTime;
        }
        if (exam.notes && task.sapNotes !== exam.notes) {
            task.sapNotes = exam.notes;
        }
        task.sourceTier = TIERS.SAP;
        task.sapDateDrifted = false;
        return changed;
    }

    function extractGroupNumber(typeLabel) {
        const m = String(typeLabel || '').match(/(\d+)/);
        return m ? m[1].replace(/^0+/, '') || '0' : '';
    }

    function reconcileStateWithSap(state, catalogMap, opts = {}) {
        const diff = {
            coursesChecked: 0,
            catalogUpdated: 0,
            examsUpdated: 0,
            roomsUpdated: 0,
            driftedLockedCount: 0,
            metaUpdated: 0,
            examDateChanges: []
        };
        const onDateChange = (change) => diff.examDateChanges.push(change);
        const onMetaChange = () => { diff.metaUpdated++; };
        if (!state || !state.courses || !catalogMap || typeof catalogMap.get !== 'function') return diff;

        const nowTs = nextSyncTs();
        const runningTerm = String(opts.termKey || readMeta().activeTermKey || '');
        const findIn = (map, variants) => {
            const code = map && variants.find(v => map.get(v) && map.get(v)._normalized);
            return code ? map.get(code) : null;
        };
        // The catalog of the semester each course belongs to (see pickSemesters). Without `opts.timetable` and `opts.previous` it is always catalogMap.
        const ownTimetable = opts.timetable || null, previous = opts.previous || null;
        const inTimetable = new Set();
        if (ownTimetable && state.timetable && Array.isArray(state.timetable.days)) {
            state.timetable.days.forEach(d => ((d && d.classes) || []).forEach(slot => {
                if (slot && slot.courseId) getCodeVariants(slot.courseId).forEach(v => inTimetable.add(v));
            }));
        }
        const entryOf = (variants) => {
            if (variants.some(v => inTimetable.has(v))) return { entry: findIn(ownTimetable.map, variants), term: ownTimetable.termKey };
            if (previous && !previous.map) return { entry: null, term: '' }; // offline: an exam still ahead might be overwritten
            const late = previous && findIn(previous.map, variants);
            if (late && [late._normalized.exams.moedA, late._normalized.exams.moedB].some(x => x && x.isoDate >= opts.today)) return { entry: late, term: previous.termKey };
            return { entry: findIn(catalogMap, variants), term: runningTerm };
        };

        Object.keys(state.courses).forEach(codeKey => {
            const course = state.courses[codeKey];
            if (!course || typeof course !== 'object') return;
            const variants = getCodeVariants(course.code || codeKey);
            const { entry, term: termLabel } = entryOf(variants);
            if (!entry) return;

            diff.coursesChecked++;
            const norm = entry._normalized;

            // 1. Authoritative Tier-1 Catalog Metadata (safe even for mastered courses; never touches grades/status)
            if (norm.credits > 0 && course.credits !== norm.credits) {
                course.credits = norm.credits;
                diff.catalogUpdated++;
            }
            if (norm.name && /^קורס\s+\d+$/.test(String(course.name || '').trim())) {
                course.name = norm.name;
                diff.catalogUpdated++;
            }
            course._sapMeta = {
                code8: norm.code8,
                code6: norm.code6,
                prereqsRaw: norm.prereqsRaw,
                coreqsRaw: norm.coreqsRaw,
                antiReqs: norm.antiReqs,
                staff: norm.staff,
                faculty: norm.faculty,
                term: termLabel,
                updatedAt: nowTs,
                sourceTier: TIERS.SAP
            };

            // Policy A2: Store M2/M3 midterms strictly as optional metadata (never auto-injected into main tasks table)
            course._sapMidtermsOptional = {
                M2: norm.exams.midtermB || null,
                M3: norm.exams.midtermC || null
            };

            // Mastered courses are immutable against active exam/schedule syncs
            if (course.status === 'mastered') return;
            if (course.status !== 'active') return;

            const safeCode = String(course.code || codeKey).trim();
            const exA = norm.exams.moedA;
            const exB = norm.exams.moedB;
            const midA = norm.exams.midtermA;

            if (exA && exA.isoDate) {
                const updated = ensureExamTask(course, state, {
                    key: 'FI',
                    defaultId: `task-${safeCode}-exam-a`,
                    title: 'מועד א',
                    type: 'exam',
                    examObj: exA,
                    onDateChange,
                    onMetaChange,
                    matcher: t => t && (
                        t.id === `task-${safeCode}-exam-a` ||
                        t.id === `${safeCode}_ex` ||
                        ((t.type === 'exam' || /מועד\s*א/i.test(t.title || '')) && !/מועד\s*[בג]/i.test(t.title || '') && !global.isMidtermTask(t))
                    )
                });
                if (updated) diff.examsUpdated++;
                const ovA = state.userTaskOverrides && state.userTaskOverrides[`task-${safeCode}-exam-a`];
                if (!(ovA && ovA.dueDateLocked)) {
                    course.moedA = exA.isoDate;
                    if (exA.startTime) course.moedAStartTime = exA.startTime;
                    if (exA.endTime) course.moedAEndTime = exA.endTime;
                    if (exA.notes) course.moedANotes = exA.notes;
                }
            }

            if (exB && exB.isoDate) {
                const updated = ensureExamTask(course, state, {
                    key: 'FB',
                    defaultId: `task-${safeCode}-exam-b`,
                    title: "מועד ב'",
                    type: 'exam',
                    examObj: exB,
                    onDateChange,
                    onMetaChange,
                    matcher: t => t && (
                        t.id === `task-${safeCode}-exam-b` ||
                        t.id === `${safeCode}_ex_b` ||
                        ((t.type === 'exam' || /מועד\s*ב/i.test(t.title || '')) && /מועד\s*ב/i.test(t.title || '') && !global.isMidtermTask(t))
                    )
                });
                if (updated) diff.examsUpdated++;
                const ovB = state.userTaskOverrides && state.userTaskOverrides[`task-${safeCode}-exam-b`];
                if (!(ovB && ovB.dueDateLocked)) {
                    course.moedB = exB.isoDate;
                    if (exB.startTime) course.moedBStartTime = exB.startTime;
                    if (exB.endTime) course.moedBEndTime = exB.endTime;
                    if (exB.notes) course.moedBNotes = exB.notes;
                }
            }

            // Policy A2: Auto-create/update ONLY Midterm Moed A (MI) in the main tasks table
            if (midA && midA.isoDate) {
                const updated = ensureExamTask(course, state, {
                    key: 'MI',
                    defaultId: `task-${safeCode}-midterm-a`,
                    title: 'בוחן מועד א',
                    type: 'midterm',
                    examObj: midA,
                    onDateChange,
                    onMetaChange,
                    matcher: t => t && (
                        t.id === `task-${safeCode}-midterm-a` ||
                        ((t.type === 'midterm' || /בוחן\s*(אמצע|מועד\s*א)|midterm/i.test(t.title || '')) &&
                            !/מועד\s*[בג]/i.test(t.title || '') &&
                            (String(t.dueDate || '').slice(0, 10) === midA.isoDate || /בוחן\s*מועד\s*א/i.test(t.title || '') ||
                                (exA && String(t.dueDate || '').slice(0, 10) === exA.isoDate))) // an older version wrote the final's date on the midterm
                    )
                });
                if (updated) diff.examsUpdated++;
            }

            if (Array.isArray(course.tasks)) {
                course.tasks.forEach(t => {
                    if (t && t.manualDateLocked && t.sapDateDrifted) diff.driftedLockedCount++;
                });
            }
        });

        // Reconcile Tier-1 rooms & lecturers onto active timetable slots (keeping student's chosen groups)
        if (state.timetable && Array.isArray(state.timetable.days)) {
            const dayIndexToHebrew = { 0: 'ראשון', 1: 'שני', 2: 'שלישי', 3: 'רביעי', 4: 'חמישי', 5: 'שישי' };
            state.timetable.days.forEach(dayObj => {
                if (!dayObj || !Array.isArray(dayObj.classes)) return;
                const hebDay = dayObj.name || dayIndexToHebrew[dayObj.dayIndex] || '';
                dayObj.classes.forEach(slot => {
                    if (!slot || slot.manualLocked || !slot.courseId) return;
                    const variants = getCodeVariants(slot.courseId);
                    const entry = findIn(ownTimetable ? ownTimetable.map : catalogMap, variants);
                    if (!entry || !entry._normalized.schedule.length) return;
                    const grpNum = extractGroupNumber(slot.type);
                    const slotStart = String(slot.startTime || '').trim();
                    const match = entry._normalized.schedule.find(s => {
                        const sDay = String(s['יום'] || '').trim();
                        const sNum = String(s['מס.'] ?? s['קבוצה'] ?? '').trim().replace(/^0+/, '') || '0';
                        const sGrp = String(s['קבוצה'] ?? '').trim().replace(/^0+/, '') || '0';
                        const sTime = String(s['שעה'] || '');
                        const dayOk = !hebDay || sDay === hebDay;
                        const grpOk = grpNum && (sNum === grpNum || sGrp === grpNum);
                        const timeOk = !slotStart || sTime.startsWith(slotStart);
                        return dayOk && (grpOk || timeOk);
                    });
                    if (!match) return;
                    const bld = normalizeBuildingName(match['בניין'] || '');
                    const rm = (match['חדר'] === 0 || match['חדר'] === '0' || match['חדר'] === 'None') ? '' : String(match['חדר'] || '').trim();
                    const newRoom = [bld, rm].filter(Boolean).join(' ').trim();
                    const newLecturer = String(match['מרצה/מתרגל'] || '').trim();
                    let slotChanged = false;
                    if (newRoom && slot.room !== newRoom) {
                        slot.room = newRoom;
                        slotChanged = true;
                    }
                    if (newLecturer && slot.lecturer !== newLecturer) {
                        slot.lecturer = newLecturer;
                        slotChanged = true;
                    }
                    if (slotChanged) {
                        slot.sourceTier = TIERS.SAP;
                        diff.roomsUpdated++;
                    }
                });
            });
        }

        if (diff.examDateChanges.length > 0) {
            recordExamDateChanges(diff.examDateChanges);
        }

        const totalApplied = diff.examsUpdated + diff.roomsUpdated;
        if (totalApplied > 0 && opts.showToastOnDiff !== false && typeof global !== 'undefined' && typeof global.showToastNotification === 'function') {
            global.showToastNotification(`🏛️ עודכנו ${totalApplied} מועדי בחינה/חדרים מ-SAP`, 'info');
        }
        return diff;
    }

    function resetTaskToSapOfficial(courseCode, taskId) {
        const gs = (typeof global !== 'undefined' && global.gameState) ? global.gameState : null;
        if (!gs || !gs.courses) return false;
        const c = gs.courses[courseCode] || Object.values(gs.courses).find(x => x && getCodeVariants(x.code).includes(String(courseCode)));
        if (!c || !Array.isArray(c.tasks)) return false;
        const task = c.tasks.find(t => t && t.id === taskId);
        if (!task || !task.sapOfficialDueDate) return false;

        const ts = nextSyncTs();
        task.dueDate = task.sapOfficialDueDate;
        if (task.sapOfficialTime) {
            const parts = String(task.sapOfficialTime).split('-').map(p => p.trim());
            if (parts[0]) task.dueTime = parts[0];
            if (parts[1]) task.examEndTime = parts[1];
        }
        task.manualDateLocked = false;
        task.sapDateDrifted = false;
        task.sourceTier = TIERS.SAP;
        task.dueDateUpdatedAt = ts;

        if (gs.userTaskOverrides && gs.userTaskOverrides[taskId]) {
            delete gs.userTaskOverrides[taskId].dueDateLocked;
            delete gs.userTaskOverrides[taskId].dueDate;
            gs.userTaskOverrides[taskId].dueDateUpdatedAt = ts;
            gs.userTaskOverrides[taskId].updatedAt = ts;
        }
        if (taskId === `task-${c.code}-exam-a`) c.moedA = task.sapOfficialDueDate;
        if (taskId === `task-${c.code}-exam-b`) c.moedB = task.sapOfficialDueDate;

        if (typeof global.saveState === 'function') global.saveState();
        if (typeof global.renderNotionTasksTable === 'function') global.renderNotionTasksTable();
        if (typeof global.renderUI === 'function') global.renderUI();
        if (typeof global.showToastNotification === 'function') {
            global.showToastNotification('↺ המועד שוחזר לנתוני SAP הרשמיים', 'success');
        }
        return true;
    }

    function addOptionalSapMidtermTask(courseCode, slotKey) {
        const key = String(slotKey || '').toUpperCase();
        if (key !== 'M2' && key !== 'M3') return false;
        const gs = (typeof global !== 'undefined' && global.gameState) ? global.gameState : null;
        if (!gs || !gs.courses) return false;
        const c = gs.courses[courseCode] || Object.values(gs.courses).find(x => x && getCodeVariants(x.code).includes(String(courseCode)));
        if (!c || !c._sapMidtermsOptional || !c._sapMidtermsOptional[key] || !c._sapMidtermsOptional[key].isoDate) return false;

        const meta = c._sapMidtermsOptional[key];
        const taskId = `task-${c.code}-midterm-${key.toLowerCase()}`;
        c.tasks = Array.isArray(c.tasks) ? c.tasks : [];
        if (c.tasks.some(t => t && t.id === taskId)) return true;

        c.tasks.push({
            id: taskId,
            title: key === 'M2' ? 'בוחן מועד ב' : 'בוחן מועד ג',
            type: 'midterm',
            completed: false,
            status: 'not_started',
            xp: 200,
            dueDate: meta.isoDate,
            ...(meta.startTime ? { dueTime: meta.startTime } : {}),
            ...(meta.endTime ? { examEndTime: meta.endTime } : {}),
            ...(meta.notes ? { sapNotes: meta.notes } : {}),
            sourceTier: TIERS.SAP,
            sapOfficialDueDate: meta.isoDate,
            sapDateDrifted: false,
            dueDateUpdatedAt: nextSyncTs()
        });

        if (typeof global.saveState === 'function') global.saveState();
        if (typeof global.renderNotionTasksTable === 'function') global.renderNotionTasksTable();
        if (typeof global.renderUI === 'function') global.renderUI();
        if (typeof global.showToastNotification === 'function') {
            global.showToastNotification(`⏱️ נוסף ${key === 'M2' ? 'בוחן מועד ב' : 'בוחן מועד ג'} מ-SAP`, 'success');
        }
        return true;
    }

    async function syncAll(opts = {}) {
        if (activeSyncPromise) return activeSyncPromise;
        const silent = !!opts.silent;
        const showToastOnDiff = opts.showToastOnDiff !== undefined ? !!opts.showToastOnDiff : true;
        const forceRefresh = !!opts.forceRefresh;

        activeSyncPromise = (async () => {
            const meta = readMeta();
            const now = Date.now();
            if (!forceRefresh && meta.lastSuccessAt && (now - meta.lastSuccessAt) < FRESH_TTL_MS && memoryCatalogMaps.has(meta.activeTermKey)) {
                return { skippedFresh: true, meta };
            }

            try {
                // 1. Fetch last_semesters.json + academic calendar latest.json in parallel
                const [semRes, calRes] = await Promise.allSettled([
                    fetchJsonWithTimeout(ENDPOINTS.LAST_SEMESTERS_URL, 10000),
                    fetchJsonWithTimeout(ENDPOINTS.CALENDAR_LATEST_URL, 10000)
                ]);

                if (semRes.status === 'fulfilled') {
                    const check = validateLastSemesters(semRes.value, meta.lastSemesters);
                    if (check.ok) {
                        meta.lastSemesters = semRes.value;
                    } else {
                        console.warn('[SapSyncEngine] last_semesters rejected:', check.reason);
                    }
                }
                if (calRes.status === 'fulfilled' && calRes.value && typeof calRes.value === 'object') {
                    meta.calendarLatest = calRes.value;
                }

                // 2. Apply academic calendar immediately (Tier 1 holidays & term bounds)
                if (typeof global !== 'undefined' && global.TechnionAcademicCalendar && typeof global.TechnionAcademicCalendar.applyLiveSapCalendar === 'function') {
                    if (meta.calendarLatest || (meta.lastSemesters && meta.lastSemesters.length)) {
                        global.TechnionAcademicCalendar.applyLiveSapCalendar(meta.calendarLatest, meta.lastSemesters);
                    }
                }

                // 3. Pick the semester that is running now & fetch its catalog JSON
                const savedTimetable = global.gameState && global.gameState.timetable;
                const picked = pickSemesters(meta.lastSemesters, savedTimetable && savedTimetable.semester);
                const activeKey = picked.running;
                meta.activeTermKey = activeKey;
                meta.lastCheckedAt = Date.now();
                writeMeta(meta);

                const catalogMap = await getSemesterCatalogMap(activeKey, { forceRefresh });
                let diff = { coursesChecked: 0, catalogUpdated: 0, examsUpdated: 0, roomsUpdated: 0, driftedLockedCount: 0, metaUpdated: 0 };

                // Usually empty: a second catalog is needed only around the change of semesters
                const others = {};
                for (const role of ['timetable', 'previous']) {
                    const termKey = picked[role];
                    if (catalogMap && termKey && termKey !== activeKey) others[role] = { termKey, map: await getSemesterCatalogMap(termKey) };
                    else if (role === 'timetable' && termKey) others[role] = { termKey, map: catalogMap };
                }

                if (catalogMap && typeof global !== 'undefined' && global.gameState) {
                    diff = reconcileStateWithSap(global.gameState, catalogMap, {
                        ...others,
                        today: picked.today,
                        termKey: activeKey,
                        showToastOnDiff
                    });
                    if ((diff.examsUpdated + diff.roomsUpdated + diff.catalogUpdated + (diff.metaUpdated || 0)) > 0) {
                        if (typeof global.saveState === 'function') global.saveState(true);
                        if (typeof global.renderNotionTasksTable === 'function') global.renderNotionTasksTable();
                        if (typeof global.renderUI === 'function') global.renderUI();
                    }
                    meta.lastSuccessAt = Date.now();
                    meta.status = 'ok';
                } else {
                    meta.status = catalogMap ? 'ok' : 'offline';
                }
                writeMeta(meta);

                if (!silent && typeof global !== 'undefined' && typeof global.showToastNotification === 'function') {
                    const label = getHebrewTermLabel(...activeKey.split('_'));
                    if (catalogMap) {
                        global.showToastNotification(`🏛️ סנכרון SAP הושלם (${label}) • ${diff.coursesChecked} קורסים נבדקו`, 'success');
                    } else {
                        global.showToastNotification('⚠️ לא ניתן להגיע ל-SAP כרגע — ממשיך עם מטמון אופליין', 'warning');
                    }
                }
                return { ok: !!catalogMap, termKey: activeKey, diff, meta };
            } catch (err) {
                meta.status = 'error';
                meta.lastCheckedAt = Date.now();
                writeMeta(meta);
                if (!silent && typeof global !== 'undefined' && typeof global.showToastNotification === 'function') {
                    global.showToastNotification('⚠️ שגיאה בסנכרון SAP — ממשיך עם מטמון אופליין', 'warning');
                }
                return { ok: false, error: err && err.message ? err.message : String(err), meta };
            } finally {
                activeSyncPromise = null;
            }
        })();

        return activeSyncPromise;
    }

    function getStatusSnapshot() {
        const meta = readMeta();
        const parsed = cfToSapSemester(meta.activeTermKey || '2026_200') || { year: 2026, sapSemester: 200 };
        return {
            status: meta.status || 'idle',
            activeTermKey: meta.activeTermKey || getSemesterKey(parsed.year, parsed.sapSemester),
            termLabel: getHebrewTermLabel(parsed.year, parsed.sapSemester),
            lastCheckedAt: Number(meta.lastCheckedAt || 0),
            lastSuccessAt: Number(meta.lastSuccessAt || 0),
            hasLiveData: memoryCatalogMaps.size > 0 || Number(meta.lastSuccessAt || 0) > 0
        };
    }

    const SapSyncEngine = {
        TIERS,
        ENDPOINTS,
        sapToCfSemester,
        cfToSapSemester,
        toCode8,
        toCode6,
        getCodeVariants,
        getHebrewTermLabel,
        normalizeBuildingName,
        parseSapExamString,
        sanitizeCourseSchedule,
        validateLastSemesters,
        pickSemesters,
        validateCatalogSnapshot,
        normalizeSapCourseEntry,
        buildCatalogMapFromArray,
        getSemesterCatalogMap,
        lookupCourse,
        hasCatalog: () => memoryCatalogMaps.size > 0,
        reconcileStateWithSap,
        getPendingExamDateChanges,
        dismissExamDateChanges,
        resetTaskToSapOfficial,
        addOptionalSapMidtermTask,
        syncAll,
        getStatusSnapshot
    };

    if (typeof global !== 'undefined') {
        global.SapSyncEngine = SapSyncEngine;
        global.resetTaskToSapOfficial = resetTaskToSapOfficial;
        global.addOptionalSapMidtermTask = addOptionalSapMidtermTask;
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = SapSyncEngine;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

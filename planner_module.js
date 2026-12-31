// ==========================================================================
// Degree Planner Module (תכנון תואר אקדמי - גרור ושחרר קורסים וחוקי בחירה)
// Atlas ME - Technion Faculty of Mechanical Engineering
// Multi-Pass Audited & Refactored Engine (v1.8.14)
// ==========================================================================

(function(global) {
    'use strict';

    // --------------------------------------------------------------------------
    // Module State & Configuration
    // --------------------------------------------------------------------------
    let currentMode = 'custom'; // 'custom' | 'suggested'
    let selectedTrack = 'year_2026'; // 'year_2026' | 'year_2027' | 'year_2025' | 'year_2024' | 'barak'
    let isReservistDeduction = false;
    let isAtudaTironut = false;
    const PLANNER_ATUDA_KEY = 'ast_planner_atuda_tironut';
    let isEnglishExemption = false;
    let englishLevel = 'none'; // 'exempt_all' | 'exempt_a' | 'none'
    let selectedCategory = 'ALL'; // 'ALL' | 'MANDATORY' | 'A' | 'B' | 'C' | 'D' | 'E' | 'SPORTS' | 'MALAG'
    let filterSummerOnly = false;
    let filterUnassignedOnly = false;
    let filterEnglishOnly = false;
    let searchQuery = '';
    const CATALOG_WINDOW_PAGE_SIZE = 24;
    let catalogVisibleCount = CATALOG_WINDOW_PAGE_SIZE;
    // The degree plan is stored once, in gameState.degreePlan and gameState.degreePlanUnassigned. Read and change it only with these four functions.
    const planWithoutState = {}; // used when the planner runs without the app, as in some tests
    const planOwner = () => global.gameState || planWithoutState;
    const getPlan = () => (Array.isArray(planOwner().degreePlan) && planOwner().degreePlan.length > 0) ? planOwner().degreePlan : null;
    const getUnassigned = () => Array.isArray(planOwner().degreePlanUnassigned) ? planOwner().degreePlanUnassigned : [];
    const setPlan = plan => { planOwner().degreePlan = plan; };
    const setUnassigned = courses => { planOwner().degreePlanUnassigned = courses; };
    let preparedOwner = null; // the state whose plan was already cleaned by initPlannerState
    let planUnderCheck = null; // a possible plan, set only while checkCourseMove asks about it
    let isWhatIfMode = false;
    let whatIfGrades = {};
    let defaultWhatIfGrade = 85;

    // Local Storage Keys & Dynamic User-Scoped Helper
    // Up to v3.5.12 the planner kept its own copies of the plan under these keys
    const OLD_PLAN_KEYS = ['atlas_me_custom_degree_plan_v2', 'atlas_me_custom_degree_plan_v1'];
    const PLANNER_RESERVIST_KEY = 'semestero_reservist_deduction_active';
    const PLANNER_ENGLISH_LEVEL_KEY = 'semestero_english_level';
    const PLANNER_ENGLISH_EXEMPTION_KEY = 'semestero_english_exemption_active';
    const PLANNER_TRACK_KEY = 'semestero_planner_selected_track';

    function getActiveUserId() {
        if (global.AuthSync && typeof global.AuthSync.getActiveUser === 'function') {
            const u = global.AuthSync.getActiveUser();
            return (u && u.id) ? u.id : 'guest';
        }
        return 'guest';
    }

    function isAdirAuthenticated() {
        if (global.AuthSync && typeof global.AuthSync.isAdirActive === 'function') {
            return !!global.AuthSync.isAdirActive();
        }
        return false;
    }

    function getScopedPlannerKey(baseKey) {
        return `${baseKey}_${getActiveUserId()}`;
    }

    function getScopedTimetableAnchorsKey() {
        return `ast_timetable_user_anchors_${getActiveUserId()}`;
    }

    // Helper to check if a degree plan contains Adir Moshe's specific personal schedule modifications:
    // 1. Physics 1 moved forward from Semester 2 to Semester 1
    // 2. Chemistry Lab moved forward from Semester 4 to Semester 2
    // 3. Yoga added voluntarily to Semester 3
    function getOldPlanKeys() {
        const uid = getActiveUserId();
        return OLD_PLAN_KEYS.map(key => `${key}_${uid === 'adir_moshe' ? 'adir' : uid}`);
    }

    // The plan from an old copy, for a student whose record has none
    function readOldPlanCopy() {
        for (const key of getOldPlanKeys()) {
            try {
                const saved = JSON.parse(localStorage.getItem(key) || 'null');
                const semesters = Array.isArray(saved) ? saved : (saved && saved.semesters);
                if (Array.isArray(semesters) && semesters.length > 0) return { semesters, unassigned: Array.isArray(saved.unassigned) ? saved.unassigned : [] };
            } catch (e) {
                console.error('[Planner] Error reading the old plan copy:', e);
            }
        }
        return null;
    }

    function removeOldPlanCopies() {
        try { getOldPlanKeys().forEach(key => localStorage.removeItem(key)); } catch (e) {}
    }

    // Purged Courses List (Removed/Exempt for user: Creative Intro)
    const PURGED_CODES = new Set([
        '00350026', '035026', '35026',
        '035044'
    ]);

    // Test Infiltrator Courses (Accidental QA additions / invalid sports / malag in semester 4)
    const QA_INFILTRATOR_CODES = new Set([
        '03240269', '3240269',
        '03940800', '3940800', '0394800', '394800',
        '03940808', '3940808', '0394808', '394808'
    ]);

    // Active drag tracking object
    let activeDragPayload = null;

    // Debounce timer for saving state
    let saveDebounceTimer = null;

    // Search input debounce timer
    let searchDebounceTimer = null;

    // --------------------------------------------------------------------------
    // Helper: Code Normalization
    // --------------------------------------------------------------------------
    // Equivalent codes depend only on the codes and on the fixed catalogue tables, so each answer is
    // kept until one of those tables is replaced. Callers always get their own copy of the list.
    const normalizedCodesCache = new Map();
    const prereqCodesCache = new Map();
    let codeCacheSources = [];
    function rememberCodes(cache, code, altCode, compute) {
        const catalog = global.PLANNER_CATALOG;
        const sources = [global.getTechnionCourseCodeVariants, catalog && catalog.SEASONAL_COURSE_MAPPINGS, catalog && catalog.PREREQ_EQUIVALENT_FAMILIES];
        if (sources.some((s, i) => s !== codeCacheSources[i])) {
            normalizedCodesCache.clear();
            prereqCodesCache.clear();
            codeCacheSources = sources;
        }
        const key = (code ? String(code) : '') + '\n' + (altCode ? String(altCode) : '');
        let codes = cache.get(key);
        if (!codes) {
            codes = compute(code, altCode);
            if (cache.size > 20000) cache.clear();
            cache.set(key, codes);
        }
        return codes.slice();
    }

    function getNormalizedCodes(code, altCode) {
        return rememberCodes(normalizedCodesCache, code, altCode, computeNormalizedCodes);
    }

    function computeNormalizedCodes(code, altCode) {
        const codes = (typeof global !== 'undefined' && typeof global.getTechnionCourseCodeVariants === 'function')
            ? global.getTechnionCourseCodeVariants(code, altCode)
            : [];
        const add = (val) => {
            if (!val) return;
            const list = (typeof global !== 'undefined' && typeof global.getTechnionCourseCodeVariants === 'function')
                ? global.getTechnionCourseCodeVariants(val, null)
                : [String(val).trim()];
            list.forEach(v => { if (v) codes.push(v); });
        };

        if (codes.length === 0) {
            const fallbackProcess = (val) => {
                if (!val) return;
                const str = String(val).trim();
                codes.push(str);
                const clean = str.replace(/[-\s]/g, '');
                if (clean && clean !== str) codes.push(clean);
                const stripped = clean.replace(/^0+/, '');
                if (stripped && stripped !== clean) codes.push(stripped);
                if (/^\d{8}$/.test(clean) && clean.startsWith('0')) {
                    codes.push(clean.slice(1));
                    if (clean[4] === '0') {
                        const c6 = clean.slice(1, 4) + clean.slice(5);
                        codes.push(c6);
                        codes.push(c6.replace(/^0+/, ''));
                    }
                } else if (/^\d{7}$/.test(clean)) {
                    const c8 = '0' + clean;
                    codes.push(c8);
                    if (c8[4] === '0') codes.push(c8.slice(1, 4) + c8.slice(5));
                } else if (/^\d{6}$/.test(clean)) {
                    const c8 = '0' + clean.slice(0, 3) + '0' + clean.slice(3);
                    codes.push(c8);
                    codes.push(c8.slice(1));
                    if (!clean.startsWith('0') && clean[2] === '0') {
                        codes.push('00' + clean);
                        codes.push('0' + clean);
                        codes.push('0' + clean.slice(0, 2) + clean.slice(3));
                        codes.push(clean.slice(0, 2) + clean.slice(3));
                    }
                } else if (/^\d{5}$/.test(clean)) {
                    const c6 = '0' + clean;
                    codes.push(c6);
                    codes.push('0' + c6.slice(0, 3) + '0' + c6.slice(3));
                }
            };
            fallbackProcess(code);
            fallbackProcess(altCode);
        }

        const baseSnapshot = Array.from(new Set(codes));

        // Include seasonal twin equivalents (חורף / אביב) across ALL length variants
        if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.SEASONAL_COURSE_MAPPINGS) {
            const sm = global.PLANNER_CATALOG.SEASONAL_COURSE_MAPPINGS;
            baseSnapshot.forEach(c => {
                if (c && sm[c]) {
                    if (sm[c].winter) add(sm[c].winter);
                    if (sm[c].spring) add(sm[c].spring);
                    if (sm[c].altWinter) add(sm[c].altWinter);
                    if (sm[c].altSpring) add(sm[c].altSpring);
                }
            });
        }

        // Include Physics variants family equivalents (פיזיקה 1, 1מ', 1פ', 1ת' / פיזיקה 2, 2מ', 2פ', 2ת')
        const phys1Codes = ['01140051', '114051', '01140071', '114071', '01140077', '114077', '01140055', '114055'];
        const phys2Codes = ['01140052', '114052', '01140075', '114075', '01140078', '114078', '01140076', '114076'];
        if (baseSnapshot.some(v => phys1Codes.includes(v))) {
            phys1Codes.forEach(add);
        }
        if (baseSnapshot.some(v => phys2Codes.includes(v))) {
            phys2Codes.forEach(add);
        }

        return Array.from(new Set(codes)).filter(Boolean);
    }

    // Prerequisite-only equivalence expansion (Physics variants, seasonal twins, old/new ME & Math course numbers)
    function getPrereqMatchCodes(code, altCode) {
        return rememberCodes(prereqCodesCache, code, altCode, computePrereqMatchCodes);
    }

    function computePrereqMatchCodes(code, altCode) {
        const base = getNormalizedCodes(code, altCode);
        const set = new Set(base);
        const families = (global.PLANNER_CATALOG && Array.isArray(global.PLANNER_CATALOG.PREREQ_EQUIVALENT_FAMILIES))
            ? global.PLANNER_CATALOG.PREREQ_EQUIVALENT_FAMILIES
            : [];
        families.forEach(family => {
            if (!Array.isArray(family)) return;
            const expanded = [];
            let matchesFamily = false;
            family.forEach(fCode => {
                const vars = getNormalizedCodes(fCode, null);
                vars.forEach(v => {
                    expanded.push(v);
                    if (set.has(v)) matchesFamily = true;
                });
            });
            if (matchesFamily) {
                expanded.forEach(v => set.add(v));
            }
        });
        return Array.from(set);
    }

    // Course details can change when the Technion catalogue syncs, so they are remembered only while
    // one drawing of the plan is running (see renderSemesterColumns).
    let drawLookups = null;
    function lookupCatalogOrCheeseForkCourse(code, altCode) {
        if (!drawLookups) return findCatalogOrCheeseForkCourse(code, altCode);
        const key = (code ? String(code) : '') + '\n' + (altCode ? String(altCode) : '');
        if (!drawLookups.has(key)) drawLookups.set(key, findCatalogOrCheeseForkCourse(code, altCode));
        return drawLookups.get(key);
    }

    function findCatalogOrCheeseForkCourse(code, altCode) {
        const variants = getNormalizedCodes(code, altCode);
        // Tier 1: Live Technion SAP catalog when available
        if (global.SapSyncEngine && typeof global.SapSyncEngine.lookupCourse === 'function') {
            for (let i = 0; i < variants.length; i++) {
                const sapHit = global.SapSyncEngine.lookupCourse(variants[i]);
                if (sapHit) {
                    return {
                        code: sapHit.code6 || sapHit.code8,
                        altCode: sapHit.code8 || sapHit.code6,
                        name: sapHit.name,
                        credits: sapHit.credits > 0 ? sapHit.credits : 3.0,
                        prereqsRaw: sapHit.prereqsRaw || '',
                        coreqsRaw: sapHit.coreqsRaw || '',
                        antiReqs: sapHit.antiReqs || null,
                        prereqs: [],
                        sourceTier: 1
                    };
                }
            }
        }
        if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP) {
            for (let i = 0; i < variants.length; i++) {
                const hit = global.PLANNER_CATALOG.ALL_COURSES_MAP[variants[i]];
                if (hit) return hit;
            }
        }
        if (typeof window !== 'undefined' && typeof window.findCheeseForkCourse === 'function') {
            for (let i = 0; i < variants.length; i++) {
                const cf = window.findCheeseForkCourse(variants[i]);
                if (cf) {
                    return {
                        code: cf.code6 || cf.rawNum,
                        altCode: cf.rawNum || cf.code6,
                        name: cf.name,
                        credits: typeof cf.credits === 'number' ? cf.credits : (parseFloat(cf.credits) || 3.0),
                        prereqsRaw: cf.prereqsRaw || (typeof cf.prereqs === 'string' ? cf.prereqs : ''),
                        prereqs: cf.parsedPrereqs || []
                    };
                }
            }
        }
        return null;
    }

    function getExactCourseCodes(code, altCode) {
        const codes = [];
        const process = (c) => {
            if (!c) return;
            const str = String(c).trim();
            if (!str) return;
            codes.push(str);
            const digits = str.replace(/\D/g, '');
            if (digits) {
                codes.push(digits);
                codes.push(digits.replace(/^0+/, ''));
                if (digits.length === 6) {
                    codes.push('0' + digits);
                    codes.push('00' + digits);
                }
                if (digits.length === 8 && digits.startsWith('0')) {
                    codes.push(digits.slice(1, 4) + digits.slice(5));
                }
            }
        };
        process(code);
        process(altCode);
        return Array.from(new Set(codes));
    }

    function unremoveCourseFromGameState(code, altCode) {
        if (!global.gameState) return;
        if (!Array.isArray(global.gameState.removedCourses)) {
            global.gameState.removedCourses = [];
            return;
        }
        const codesToUnremove = new Set(getExactCourseCodes(code, altCode));
        const phys1Codes = ['01140051', '114051', '01140071', '114071', '01140077', '114077', '01140055', '114055'];
        const phys2Codes = ['01140052', '114052', '01140075', '114075', '01140078', '114078', '01140076', '114076'];
        if (phys1Codes.some(c => codesToUnremove.has(c))) {
            phys1Codes.forEach(c => codesToUnremove.add(c));
        }
        if (phys2Codes.some(c => codesToUnremove.has(c))) {
            phys2Codes.forEach(c => codesToUnremove.add(c));
        }

        const originalLen = global.gameState.removedCourses.length;
        global.gameState.removedCourses = global.gameState.removedCourses.filter(c => !codesToUnremove.has(c));
        if (global.gameState.removedCourses.length !== originalLen) {
            global.gameState.lastModified = Date.now();
            if (typeof global.saveState === 'function') global.saveState(true);
        }
    }

    function isPurgedCourse(code, altCode) {
        if (!code && !altCode) return false;
        const codes = getExactCourseCodes(code, altCode);

        // Explicit user-removed courses always take precedence
        if (global.gameState && Array.isArray(global.gameState.removedCourses)) {
            for (let i = 0; i < codes.length; i++) {
                if (global.gameState.removedCourses.includes(codes[i])) return true;
            }
        }

        // For Adir specifically, PURGED_CODES (English B & Creative Intro) are exempt from his degree
        // But for year_2024 catalog or other students, these courses exist as valid curriculum courses!
        if (isAdirAuthenticated()) {
            for (let i = 0; i < codes.length; i++) {
                if (PURGED_CODES.has(codes[i])) return true;
            }
        }

        return false;
    }

    // --------------------------------------------------------------------------
    // Helpers: Course Completion & Grade Lookup
    // --------------------------------------------------------------------------
    function isCourseCompleted(code, altCode) {
        if (!global.gameState || !global.gameState.courses) return false;
        const candidateCodes = getNormalizedCodes(code, altCode);

        for (let i = 0; i < candidateCodes.length; i++) {
            const cCode = candidateCodes[i];
            // Check global exemptions table first
            if (global.gameState.exemptions && global.gameState.exemptions[cCode]) {
                return true;
            }

            const c = global.gameState.courses[cCode];
            if (c) {
                // Check course-level exemption flag
                if (c.isExempt === true) return true;

                // Priority 1: Numeric passing grade
                if (c.grade !== undefined && c.grade !== null && c.grade !== '') {
                    const num = Number(c.grade);
                    if (!isNaN(num) && num >= 55) return true;
                }
                // Priority 2: Mastered status
                if (c.status === 'mastered') return true;
                // Priority 3: Explicit binary pass only if not locked or available
                if (c.status !== 'locked' && c.status !== 'available' && (c.isBinaryPass === true || c.grade === 'עובר' || c.grade === 'PASS')) {
                    return true;
                }
            }
        }
        return false;
    }

    function isCourseExempt(code, altCode) {
        if (!global.gameState) return false;
        const candidateCodes = getNormalizedCodes(code, altCode);
        for (let i = 0; i < candidateCodes.length; i++) {
            const cCode = candidateCodes[i];
            if (global.gameState.exemptions && global.gameState.exemptions[cCode]) {
                return true;
            }
            const c = global.gameState.courses && global.gameState.courses[cCode];
            if (c && c.isExempt === true) {
                return true;
            }
        }
        return false;
    }

    function applyEnglishLevelState(level) {
        if (level !== 'exempt_all' && level !== 'exempt_a' && level !== 'none') {
            level = 'none';
        }
        englishLevel = level;
        isEnglishExemption = (level === 'exempt_all');
        try {
            localStorage.setItem(getScopedPlannerKey(PLANNER_ENGLISH_LEVEL_KEY), level);
            localStorage.setItem(getScopedPlannerKey(PLANNER_ENGLISH_EXEMPTION_KEY), isEnglishExemption ? 'true' : 'false');
        } catch (e) {}

        if (global.gameState) {
            if (!global.gameState.exemptions) global.gameState.exemptions = {};

            if (level === 'exempt_all') {
                // Full Exemption (134+): Both Mitkadmim A (324032) and Mitkadmim B (324033) are exempt
                ['03240032', '324032', '03240033', '324033'].forEach(k => {
                    global.gameState.exemptions[k] = true;
                    if (global.gameState.courses && global.gameState.courses[k]) {
                        global.gameState.courses[k].isExempt = true;
                    }
                });
            } else if (level === 'exempt_a') {
                // Partial Exemption (120-133): Mitkadmim A (324032) is exempt; Mitkadmim B (324033) is NOT exempt (mandatory!)
                ['03240032', '324032'].forEach(k => {
                    global.gameState.exemptions[k] = true;
                    if (global.gameState.courses && global.gameState.courses[k]) {
                        global.gameState.courses[k].isExempt = true;
                    }
                });
                ['03240033', '324033'].forEach(k => {
                    delete global.gameState.exemptions[k];
                    if (global.gameState.courses && global.gameState.courses[k]) {
                        global.gameState.courses[k].isExempt = false;
                    }
                });
            } else { // 'none'
                // No Exemption (104-119): Neither is exempt, both must be taken
                ['03240032', '324032', '03240033', '324033'].forEach(k => {
                    delete global.gameState.exemptions[k];
                    if (global.gameState.courses && global.gameState.courses[k]) {
                        global.gameState.courses[k].isExempt = false;
                    }
                });
            }

            // Remove from removedCourses if student is taking them
            if (Array.isArray(global.gameState.removedCourses)) {
                if (level === 'exempt_a' || level === 'none') {
                    global.gameState.removedCourses = global.gameState.removedCourses.filter(c => c !== '324033' && c !== '03240033');
                }
                if (level === 'none') {
                    global.gameState.removedCourses = global.gameState.removedCourses.filter(c => c !== '324032' && c !== '03240032');
                }
            }
        }
    }

    function getCourseGrade(code, altCode) {
        if (!global.gameState || !global.gameState.courses) return null;
        const candidateCodes = getNormalizedCodes(code, altCode);

        for (let i = 0; i < candidateCodes.length; i++) {
            const c = global.gameState.courses[candidateCodes[i]];
            if (c) {
                // Numeric grade always takes precedence!
                if (c.grade !== undefined && c.grade !== null && c.grade !== '' && !isNaN(Number(c.grade))) {
                    return String(c.grade);
                }
                if (c.status === 'mastered' && (c.isBinaryPass === true || c.grade === 'עובר' || c.grade === 'PASS')) {
                    return 'עובר';
                }
            }
        }
        return null;
    }

    // --------------------------------------------------------------------------
    // Workload Calculation Engine (CheeseFork Baseline + User Overrides)
    // --------------------------------------------------------------------------
    const WORKLOAD_OVERRIDE_PREFIX = 'ast_course_workload_';

    // Course workload scale: 1.0 to 5.0 (matching CheeseFork 1-5 weights ratio)
    // Labs have low credits (0.5 - 1.5) but high workload (pre/post lab reports)
    const SPECIAL_COURSE_WORKLOAD_BASELINE = {
        // Chemistry & Labs
        '01250001': 3.0, '125001': 3.0, '0124012': 3.0, '124012': 3.0, // כימיה כללית
        '01250013': 3.5, '125013': 3.5, // מעבדה בכימיה
        
        // Physics & Labs
        '01140051': 4.0, '114051': 4.0, '0114005': 4.0, '114005': 4.0, // פיזיקה 1
        '01140071': 4.0, '114071': 4.0, // פיזיקה 1מ'
        '01140052': 4.5, '114052': 4.5, '01140075': 4.5, '114075': 4.5, // פיזיקה 2 / 2מ'
        '01140039': 3.5, '114039': 3.5, // מעבדה לפיזיקה 1מח
        '01140032': 3.5, '114032': 3.5, // מעב' לפיזיקה 1 ח
        
        // Computer Science & Programming
        '02340128': 3.5, '234128': 3.5, '0234012': 3.5, '234012': 3.5, // שפת פייתון / מבוא למחשב
        '02340114': 4.0, '234114': 4.0, // מבוא למדעי המחשב C
        
        // Mathematics
        '01040041': 5.0, '104041': 5.0, // חדו"א 1מ' 1
        '01040013': 5.0, '104013': 5.0, '0104195': 5.0, '104195': 5.0, // חדו"א 1 / 1ת'
        '01040065': 4.5, '104065': 4.5, '01040019': 4.5, '104019': 4.5, // אלגברה 1מ'
        '01040043': 5.0, '104043': 5.0, // חדו"א 2מ' 1
        '01040022': 5.0, '104022': 5.0, // חדו"א 2
        '01040131': 3.5, '104131': 3.5, // מד"ר
        
        // Mechanical Engineering Core
        '00340028': 4.5, '034028': 4.5, // מכניקת מוצקים 1
        '00340053': 5.0, '034053': 5.0, // מכניקת מוצקים 2 מורחב
        '00340010': 5.0, '034010': 5.0, // דינמיקה
        '00340035': 4.5, '034035': 4.5, // תרמודינמיקה 1
        '00340055': 5.0, '034055': 5.0, // מכניקת זורמים 1 מורחב
        '00340061': 3.5, '034061': 3.5, // מבוא לגרפיקה ותכנון הנדסי
        '03140533': 3.5, '314533': 3.5, // מבוא לחומרים מ'
        '00340056': 4.0, '034056': 4.0, // תכנות הנדסי ואנליזה נומרית
        '00340057': 5.0, '034057': 5.0  // מעבדה מתקדמת מכונות
    };

    function getCourseUserWorkload(code, altCode) {
        if (!code && !altCode) return null;
        const candidateCodes = getNormalizedCodes(code, altCode);
        for (let i = 0; i < candidateCodes.length; i++) {
            const val = localStorage.getItem(WORKLOAD_OVERRIDE_PREFIX + candidateCodes[i]);
            if (val !== null && val !== undefined && val !== '') {
                const num = parseFloat(val);
                if (!isNaN(num) && num > 0) {
                    // Clamp between 1.0 and 5.0
                    return Math.max(1.0, Math.min(5.0, parseFloat(num.toFixed(1))));
                }
            }
        }
        return null;
    }

    function setCourseUserWorkload(code, altCode, value) {
        if (!code && !altCode) return;
        const mainCode = code || altCode;
        const normCode = String(mainCode).trim();
        const before = String(getCourseUserWorkload(code, altCode));
        try {
            if (value === null || value === undefined || value === '' || isNaN(Number(value))) {
                const candidateCodes = getNormalizedCodes(code, altCode);
                candidateCodes.forEach(c => localStorage.removeItem(WORKLOAD_OVERRIDE_PREFIX + c));
            } else {
                const clampedVal = Math.max(1.0, Math.min(5.0, parseFloat(Number(value).toFixed(1))));
                localStorage.setItem(WORKLOAD_OVERRIDE_PREFIX + normCode, String(clampedVal));
                const stripped = normCode.replace(/^0+/, '');
                if (stripped && stripped !== normCode) {
                    localStorage.setItem(WORKLOAD_OVERRIDE_PREFIX + stripped, String(clampedVal));
                }
            }
        } catch (e) { // storage is full or blocked: the window stays open, so the tap doesn't look like it worked
            if (global.AuthSync && typeof global.AuthSync.warnSaveFailed === 'function') global.AuthSync.warnSaveFailed();
            return false;
        }
        if (global.TapFeedback) global.TapFeedback.saved(before, String(getCourseUserWorkload(code, altCode)));
        return true;
    }

    function calculateCourseWorkload(course) {
        if (!course) return { score: 0, isOverride: false };
        const userOverride = getCourseUserWorkload(course.code, course.altCode);
        if (userOverride !== null) {
            return { score: userOverride, isOverride: true };
        }

        // Check special baseline
        const candidateCodes = getNormalizedCodes(course.code, course.altCode);
        for (let i = 0; i < candidateCodes.length; i++) {
            const k = candidateCodes[i];
            if (SPECIAL_COURSE_WORKLOAD_BASELINE[k] !== undefined) {
                return { score: SPECIAL_COURSE_WORKLOAD_BASELINE[k], isOverride: false };
            }
        }

        // Standard baseline: credits weight, normalized to 1.0 - 5.0 scale
        const creds = Number(course.credits) || 3.0;
        const clampedScore = Math.max(1.0, Math.min(5.0, parseFloat(creds.toFixed(1))));
        return { score: clampedScore, isOverride: false };
    }

    // SVG Icons matching CheeseFork exactly: Feather, Kettlebell, Dumbbell
    const CHEESEFORK_ICONS = {
        feather: `<svg class="cf-wl-icon cf-feather" viewBox="0 0 24 24" width="16" height="16"><use href="#i-feather"/></svg>`,
        kettlebellEmpty: `<svg class="cf-wl-icon cf-weight empty" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10h10l2 11H5L7 10z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/></svg>`,
        kettlebellFilled: `<svg class="cf-wl-icon cf-weight filled" viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10h10l2 11H5L7 10z"/><path d="M9 10V6a3 3 0 0 1 6 0v4" fill="none"/></svg>`,
        kettlebellHalf: `<svg class="cf-wl-icon cf-weight half" viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="1.5"><defs><linearGradient id="cfHalfGrad" x1="0" y1="0" x2="100%" y2="0"><stop offset="50%" stop-color="currentColor"/><stop offset="50%" stop-color="transparent"/></linearGradient></defs><path d="M7 10h10l2 11H5L7 10z" fill="url(#cfHalfGrad)"/><path d="M9 10V6a3 3 0 0 1 6 0v4" fill="none"/></svg>`,
        scale: `<svg class="cf-wl-icon cf-scale" viewBox="0 0 24 24" width="16" height="16"><use href="#i-rights"/></svg>`,
        scaleBadge: `<svg class="cf-badge-icon" viewBox="0 0 24 24" width="13" height="13" style="vertical-align: -1px;"><use href="#i-rights"/></svg>`,
        kettlebellBadge: `<svg class="cf-badge-icon" viewBox="0 0 24 24" width="13" height="13" style="vertical-align: -1px;"><use href="#i-rights"/></svg>`,
        dumbbell: `<svg class="cf-wl-icon cf-dumbbell" viewBox="0 0 24 24" width="18" height="18"><use href="#i-weights"/></svg>`
    };

    function getWorkloadNormalizedWeights(totalScore) {
        if (!totalScore || totalScore <= 0) return 0;
        if (totalScore <= 6) return 1.0;
        if (totalScore <= 10) return 1.0 + ((totalScore - 6) / 4.0) * 1.0; // 6..10 -> 1.0..2.0
        if (totalScore <= 15) return 2.0 + ((totalScore - 10) / 5.0) * 1.0; // 10..15 -> 2.0..3.0 (at 15 => exactly 3.0 weights!)
        if (totalScore <= 21.5) return 3.0 + ((totalScore - 15) / 6.5) * 1.0; // 15..21.5 -> 3.0..4.0 (at 21.5 => exactly 4.0 weights!)
        if (totalScore <= 26) return 4.0 + ((totalScore - 21.5) / 4.5) * 1.0; // 21.5..26 -> 4.0..5.0
        return 5.0;
    }

    function renderCheeseForkWorkloadMeter(totalScore) {
        // Calibrated scale matching Technion student expectations:
        // ~15 pts (Sem 1) = exactly 3 kettlebells
        // ~21.5 pts (Sem 2) = exactly 4 kettlebells
        // >= 25 pts = full heavy dumbbell
        const norm = Math.max(0, Math.min(5, getWorkloadNormalizedWeights(totalScore)));
        
        let weightsHtml = '';
        for (let i = 1; i <= 5; i++) {
            if (norm >= i) {
                weightsHtml += CHEESEFORK_ICONS.kettlebellFilled;
            } else if (norm >= i - 0.5) {
                weightsHtml += CHEESEFORK_ICONS.kettlebellHalf;
            } else {
                weightsHtml += CHEESEFORK_ICONS.kettlebellEmpty;
            }
        }

        return `
            <div class="cheesefork-workload-widget" title="עומס סמסטריאלי: ${totalScore} (דירוג משוקלל: ${norm.toFixed(1)} מתוך 5)">
                <div class="cf-wl-header">
                    <span class="cf-wl-title">עומס</span>
                    <span class="cf-wl-score">${totalScore}</span>
                </div>
                <div class="cf-wl-gauge">
                    <span class="cf-wl-end scale" title="עומס מאוזן">${CHEESEFORK_ICONS.scale}</span>
                    <span class="cf-wl-weights">${weightsHtml}</span>
                    <span class="cf-wl-end dumbbell" title="עומס כבד">${CHEESEFORK_ICONS.dumbbell}</span>
                </div>
            </div>
        `;
    }

    function calculateSemesterWorkload(courses) {
        let totalScore = 0;
        let overrideCount = 0;
        (courses || []).forEach(c => {
            const wl = calculateCourseWorkload(c);
            totalScore += wl.score;
            if (wl.isOverride) overrideCount++;
        });

        // Thresholds calibrated to engineering workloads:
        // <= 13.5 Light, 14.0 - 19.5 Balanced, 20.0 - 23.5 Intense, > 23.5 Heavy
        let level = 'מאוזן';
        let levelKey = 'moderate';
        let color = '#10b981'; // Green

        if (totalScore > 23.5) {
            level = 'כבד';
            levelKey = 'heavy';
            color = '#ef4444'; // Red
        } else if (totalScore >= 20.0) {
            level = 'אינטנסיבי';
            levelKey = 'intense';
            color = '#f59e0b'; // Amber
        } else if (totalScore < 14.0) {
            level = 'קל';
            levelKey = 'light';
            color = '#38bdf8'; // Blue
        }

        const scoreRounded = parseFloat(totalScore.toFixed(1));

        return {
            totalScore: scoreRounded,
            level: level,
            levelKey: levelKey,
            color: color,
            overrideCount: overrideCount,
            meterHtml: renderCheeseForkWorkloadMeter(scoreRounded)
        };
    }

    // --------------------------------------------------------------------------
    // State Initialization & Persistence
    // --------------------------------------------------------------------------
    
    // Helper: Ensure essential foundational courses (Physics 1 & Physics 2) exist in degree plan
    function ensureEssentialCoursesInPlan(plan) {
        if (!plan || !Array.isArray(plan)) return;
        const allCodes = new Set();
        plan.forEach(s => (s.courses || []).forEach(c => {
            getNormalizedCodes(c.code, c.altCode).forEach(k => allCodes.add(k));
        }));

        const hasPhys1 = ['01140051', '114051', '01140071', '114071', '01140077', '114077', '01140055', '114055'].some(k => allCodes.has(k));
        if (!hasPhys1) {
            let p1Pref = (global.gameState && global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics1) ||
                           (typeof localStorage !== 'undefined' ? localStorage.getItem('semestero_physics_variant_physics1') : null);
            if (global.gameState && global.gameState.courses && (global.gameState.courses['114051'] || global.gameState.courses['01140051'])) {
                p1Pref = '01140051';
            }
            const p1Obj = (p1Pref && p1Pref.includes('114071')) ? { code: "01140071", altCode: "114071", name: "פיזיקה 1מ'", credits: 3.5 } :
                          (p1Pref && p1Pref.includes('114077')) ? { code: "01140077", altCode: "114077", name: "פיזיקה 1פ'", credits: 4.0 } :
                          (p1Pref && p1Pref.includes('114055')) ? { code: "01140055", altCode: "114055", name: "פיזיקה 1ת'", credits: 3.5 } :
                          { code: "01140051", altCode: "114051", name: "פיזיקה 1", credits: 2.5 };
            const sem1 = plan.find(s => s.semester === 1) || plan[0];
            if (sem1) {
                sem1.courses = sem1.courses || [];
                sem1.courses.push({
                    code: p1Obj.code,
                    altCode: p1Obj.altCode,
                    name: p1Obj.name,
                    credits: p1Obj.credits,
                    type: "mandatory",
                    variantGroupId: "physics_1",
                    prereqs: []
                });
                console.log(`[Planner] Restored ${p1Obj.name} to Semester 1`);
            }
        }

        const hasPhys2 = ['01140052', '114052', '01140075', '114075', '01140078', '114078', '01140076', '114076'].some(k => allCodes.has(k));
        if (!hasPhys2) {
            let p2Pref = (global.gameState && global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics2) ||
                           (typeof localStorage !== 'undefined' ? localStorage.getItem('semestero_physics_variant_physics2') : null);
            if (global.gameState && global.gameState.courses && (global.gameState.courses['114052'] || global.gameState.courses['01140052'])) {
                p2Pref = '01140052';
            }
            const p2Obj = (p2Pref && p2Pref.includes('114075')) ? { code: "01140075", altCode: "114075", name: "פיזיקה 2ממ", credits: 5.0 } :
                          (p2Pref && p2Pref.includes('114078')) ? { code: "01140078", altCode: "114078", name: "פיזיקה 2פ'", credits: 5.0 } :
                          (p2Pref && p2Pref.includes('114076')) ? { code: "01140076", altCode: "114076", name: "פיזיקה 2ת'", credits: 5.0 } :
                          { code: "01140052", altCode: "114052", name: "פיזיקה 2", credits: 3.5 };
            const sem3 = plan.find(s => s.semester === 3) || plan[2] || plan[plan.length - 1];
            if (sem3) {
                sem3.courses = sem3.courses || [];
                sem3.courses.push({
                    code: p2Obj.code,
                    altCode: p2Obj.altCode,
                    name: p2Obj.name,
                    credits: p2Obj.credits,
                    type: "mandatory",
                    variantGroupId: "physics_2",
                    prereqs: ["01140051", "01040041"]
                });
                console.log(`[Planner] Restored ${p2Obj.name} to Semester 3`);
            }
        }
    }

    function initPlannerState(force = false) {
        if (!force && getPlan() && preparedOwner === planOwner()) {
            return;
        }

        if (!global.PLANNER_CATALOG) {
            console.warn('[Planner] PLANNER_CATALOG not loaded yet');
            return;
        }

        try {
            isReservistDeduction = localStorage.getItem(getScopedPlannerKey(PLANNER_RESERVIST_KEY)) === 'true';
            isAtudaTironut = localStorage.getItem(getScopedPlannerKey(PLANNER_ATUDA_KEY)) === 'true';
            const savedLevel = localStorage.getItem(getScopedPlannerKey(PLANNER_ENGLISH_LEVEL_KEY));
            if (savedLevel === 'exempt_all' || savedLevel === 'exempt_a' || savedLevel === 'none') {
                englishLevel = savedLevel;
            } else {
                const oldExemption = localStorage.getItem(getScopedPlannerKey(PLANNER_ENGLISH_EXEMPTION_KEY));
                englishLevel = (oldExemption === 'true') ? 'exempt_all' : 'none';
            }
            applyEnglishLevelState(englishLevel);
            const savedTrack = localStorage.getItem(getScopedPlannerKey(PLANNER_TRACK_KEY));
            if (savedTrack) {
                if (savedTrack === 'year_2025' || savedTrack === 'year_2024' || savedTrack === 'year_2027' || savedTrack === 'year_2026' || savedTrack === 'barak') {
                    selectedTrack = savedTrack;
                } else if (savedTrack === 'regular_2026') {
                    selectedTrack = 'year_2027';
                }
            } else {
                selectedTrack = 'year_2026';
            }
        } catch (e) {
            console.warn('[Planner] Could not read preferences from localStorage:', e);
        }

        const isAdir = isAdirAuthenticated();
        const planWasMissing = !getPlan();
        if (planWasMissing) {
            const preloaded = isAdir ? global.PRELOADED_USER_STATE : null;
            const old = readOldPlanCopy();
            if (preloaded && Array.isArray(preloaded.degreePlan) && preloaded.degreePlan.length > 0) {
                setPlan(JSON.parse(JSON.stringify(preloaded.degreePlan)));
                setUnassigned(JSON.parse(JSON.stringify(preloaded.degreePlanUnassigned || [])));
            } else if (old) {
                setPlan(old.semesters);
                setUnassigned(old.unassigned);
            } else {
                setPlan(JSON.parse(JSON.stringify(getSuggestedCatalogForTrack(selectedTrack))));
                setUnassigned([]);
            }
        }
        preparedOwner = planOwner();

        // Cleanse legacy physics variant codes from removedCourses - keep user exclusions intact
        if (global.gameState && Array.isArray(global.gameState.removedCourses)) {
            // Keep user exclusions intact
        }

        // 1. Normalize legacy summer semester === 9 -> 2.5 across BOTH plan & courses (never touch regular semester 9)
        if (typeof global.normalizeLegacySummerNine === 'function') {
            global.normalizeLegacySummerNine(global.gameState);
        }
        if (getPlan()) {
            getPlan().forEach(sem => {
                sem.courses = (sem.courses || []).filter(c => !isPurgedCourse(c.code, c.altCode));
            });
        }
        setUnassigned(getUnassigned().filter(c => !isPurgedCourse(c.code, c.altCode)));

        // Ensure Chemistry Lab (125013) belongs strictly to Semester 2 for Adir
        if (isAdir && getPlan()) {
            const isChemLab = c => c && (c.code === '01250013' || c.altCode === '125013' || c.code === '125013');
            const sem4 = getPlan().find(s => s.semester === 4);
            const sem2 = getPlan().find(s => s.semester === 2);
            if (sem4 && Array.isArray(sem4.courses)) {
                const labIdx = sem4.courses.findIndex(isChemLab);
                if (labIdx !== -1) {
                    const labItem = sem4.courses.splice(labIdx, 1)[0];
                    if (sem2 && Array.isArray(sem2.courses) && !sem2.courses.some(isChemLab)) {
                        sem2.courses.push(labItem);
                    }
                }
            }
            if (global.gameState && global.gameState.courses && global.gameState.courses['125013']) {
                global.gameState.courses['125013'].semester = 2;
            }
            if (global.gameState && global.gameState.courses && global.gameState.courses['01250013']) {
                global.gameState.courses['01250013'].semester = 2;
            }
        }

        // Ensure Physics Lab (114032) belongs strictly to Semester 5 (not Semester 4) for Adir
        if (isAdir && getPlan()) {
            const isLab = c => c && (c.code === '01140032' || c.altCode === '114032' || c.code === '114032');
            const sem4 = getPlan().find(s => s.semester === 4);
            const sem5 = getPlan().find(s => s.semester === 5);
            if (sem4 && Array.isArray(sem4.courses)) {
                const labIdx = sem4.courses.findIndex(isLab);
                if (labIdx !== -1) {
                    const labItem = sem4.courses.splice(labIdx, 1)[0];
                    if (sem5 && Array.isArray(sem5.courses) && !sem5.courses.some(isLab)) {
                        sem5.courses.push(labItem);
                    }
                }
            }
            if (global.gameState && global.gameState.courses && global.gameState.courses['114032']) {
                global.gameState.courses['114032'].semester = 5;
            }
        }

        // 1b. Purge of accidental test infiltrator courses & Adir-specific Semester 4 sports/MALAG
        if (isAdir && getPlan()) {
            getPlan().forEach(sem => {
                if (sem.semester === 4) {
                    sem.courses = (sem.courses || []).filter(c => {
                        if (!c) return false;
                        const keys = getNormalizedCodes(c.code, c.altCode);
                        if (keys.some(k => QA_INFILTRATOR_CODES.has(k))) return false;
                        if (c.type === 'sports' || c.list === 'SPORTS') return false;
                        const codeStr = String(c.code || '');
                        if (codeStr.startsWith('0394') || codeStr.startsWith('394')) return false;
                        if (codeStr.startsWith('0324') || codeStr.startsWith('324')) return false;
                        return true;
                    });
                }
            });
            if (global.gameState && global.gameState.courses) {
                QA_INFILTRATOR_CODES.forEach(code => {
                    const c = global.gameState.courses[code];
                    if (c && !c.grade && (c.semester === 4 || !c.semester)) {
                        delete global.gameState.courses[code];
                    }
                });
            }
        }

        // 2. Ensure unassigned courses do not appear inside semesters
        if (getUnassigned().length > 0) {
            const unassignedCodes = new Set();
            getUnassigned().forEach(c => {
                getNormalizedCodes(c.code, c.altCode).forEach(k => unassignedCodes.add(k));
            });
            getPlan().forEach(sem => {
                sem.courses = (sem.courses || []).filter(c => {
                    const cKeys = getNormalizedCodes(c.code, c.altCode);
                    return !cKeys.some(k => unassignedCodes.has(k));
                });
            });
        }

        // 3. Enforce faculty curriculum elective lists & synchronize courses from gameState into their exact semester
        reconcileFacultyCourseLists(getPlan(), getUnassigned());
        if (force) syncCompletedCoursesFromGameState();
        ensureEssentialCoursesInPlan(getPlan());

        // 4. Persist clean state. Opening the app is not a change to the plan, so it must not count as the newest version when devices sync.
        if (force) saveCustomPlan(true);
        else if (!planWasMissing || (typeof global.saveState === 'function' && global.saveState(true) !== false)) removeOldPlanCopies();

        // 5. Initialize Planner Header Collapse & Mobile Segmented View Preferences
        initPlannerLayoutPreferences();
    }

    function initPlannerLayoutPreferences() {
        try {
            const isBannerCollapsed = localStorage.getItem('semestero_planner_banner_collapsed') === 'true';
            const banner = document.getElementById('planner-header-banner');
            if (banner) {
                banner.classList.toggle('collapsed', isBannerCollapsed);
                const mainBtn = document.getElementById('btn-toggle-planner-collapse-main');
                if (mainBtn) {
                    const icon = mainBtn.querySelector('.collapse-icon');
                    const text = mainBtn.querySelector('.collapse-text');
                    if (icon) icon.innerText = isBannerCollapsed ? '▼' : '▲';
                    if (text) text.innerText = isBannerCollapsed ? 'הרחב' : 'מזער';
                }
            }

            let savedMobileView = localStorage.getItem('semestero_planner_mobile_view');
            // Auto-heal: ensure semesters board is never hidden by default on mobile
            if (!savedMobileView || savedMobileView === 'catalog') {
                savedMobileView = 'both';
                try {
                    localStorage.setItem('semestero_planner_mobile_view', 'both');
                } catch (e) {}
            }
            setPlannerMobileView(savedMobileView, false);
        } catch (e) {
            console.error('[Planner] Error initializing layout preferences:', e);
        }
    }

    // Upright phone: the action buttons and the program choice are behind the ⋯ button. Other screens always show them.
    function setPlannerPhoneMenu(open) {
        const banner = document.getElementById('planner-header-banner'), more = document.getElementById('btn-planner-more');
        if (!banner || !more) return;
        more.setAttribute('aria-expanded', String(banner.classList.toggle('phone-menu-open', open)));
    }

    function togglePlannerHeaderCollapse() {
        const banner = document.getElementById('planner-header-banner');
        if (!banner) return;
        const isCollapsed = banner.classList.toggle('collapsed');
        try {
            localStorage.setItem('semestero_planner_banner_collapsed', isCollapsed ? 'true' : 'false');
            if (global.gameState) global.gameState.plannerBannerCollapsed = isCollapsed;
        } catch (e) {}

        const mainBtn = document.getElementById('btn-toggle-planner-collapse-main');
        if (mainBtn) {
            const icon = mainBtn.querySelector('.collapse-icon');
            const text = mainBtn.querySelector('.collapse-text');
            if (icon) icon.innerText = isCollapsed ? '▼' : '▲';
            if (text) text.innerText = isCollapsed ? 'הרחב' : 'מזער';
        }

        updatePlannerCollapsedPills();
    }

    function updatePlannerCollapsedPills(rulesEval) {
        const modePill = document.getElementById('planner-collapsed-mode-pill');
        if (modePill) {
            modePill.innerText = currentMode === 'custom' ? '📋 התוכנית שלי' : '🏛️ שיבוץ מומלץ';
        }

        const creditsPill = document.getElementById('planner-collapsed-credits-pill');
        if (creditsPill) {
            if (rulesEval && typeof rulesEval.totalDegreeCredits === 'number') {
                const reqDegree = rulesEval.requiredDegreeCredits || 157.5;
                creditsPill.innerHTML = `<bdi dir="ltr">${rulesEval.totalDegreeCredits.toFixed(1)} / ${reqDegree.toFixed(1)}</bdi> נק״ז`;
            } else {
                const totalEl = document.getElementById('planner-total-credits-val');
                if (totalEl && totalEl.innerText) {
                    creditsPill.innerHTML = `<bdi dir="ltr">${escapeHtml(totalEl.innerText)}</bdi> נק״ז`;
                }
            }
        }
    }

    function setPlannerMobileView(view, save = true) {
        const validViews = ['board', 'catalog', 'both'];
        const targetView = validViews.includes(view) ? view : 'both';

        const wrapper = document.querySelector('.planner-wrapper');
        if (wrapper) {
            wrapper.setAttribute('data-mobile-view', targetView);
        }

        // Update active tab buttons
        ['board', 'catalog', 'both'].forEach(v => {
            const btn = document.getElementById(`btn-planner-view-${v}`);
            if (btn) btn.classList.toggle('active', v === targetView);
        });

        if (save) {
            try {
                localStorage.setItem('semestero_planner_mobile_view', targetView);
                if (global.gameState) global.gameState.plannerMobileView = targetView;
            } catch (e) {}
        }
    }

    function syncCourseToGameState(courseObj, targetSemester) {
        if (!global.gameState) return;
        if (!global.gameState.courses) global.gameState.courses = {};
        if (!courseObj || !courseObj.code) return;

        const keys = getNormalizedCodes(courseObj.code, courseObj.altCode);
        let foundKey = null;
        for (let i = 0; i < keys.length; i++) {
            if (global.gameState.courses[keys[i]]) {
                foundKey = keys[i];
                break;
            }
        }

        const stampTs = (typeof global.nextSemesteroSyncTs === 'function') ? global.nextSemesteroSyncTs() : Date.now();
        if (foundKey) {
            global.gameState.courses[foundKey].semester = targetSemester;
            global.gameState.courses[foundKey].courseUpdatedAt = stampTs;
        } else if (targetSemester > 0) {
            const code = courseObj.code;
            global.gameState.courses[code] = {
                id: code,
                code: code,
                altCode: courseObj.altCode || '',
                name: courseObj.name || courseObj.title || code,
                credits: Number(courseObj.credits) || 3.0,
                semester: targetSemester,
                courseUpdatedAt: stampTs,
                prerequisites: courseObj.prereqs || [],
                status: isCourseCompleted(code, courseObj.altCode) ? 'mastered' : 'available',
                tasks: [
                    { id: `${code}_ex`, title: "מועד א", type: "exam", xp: 500, completed: false, status: 'not_started' }
                ],
                type: courseObj.type || 'elective'
            };
        }

        global.gameState.lastModified = stampTs;
        if (typeof global.saveState === 'function') global.saveState(true);
        if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
        if (typeof global.updateHud === 'function') global.updateHud();
    }

    let isSyncingPlannerToTree = false;
    function syncPlannerToTree(skipRerender) {
        if (isSyncingPlannerToTree) return;
        // CRITICAL: Only synchronize "התוכנית שלי" (customPlan), NEVER "שיבוץ מומלץ" (suggested catalog)
        if (currentMode !== 'custom') return;
        if (!global.gameState || !getPlan()) return;
        if (!global.gameState.courses) global.gameState.courses = {};

        // Safety: If customPlan is pointing to suggested syllabus template, do not overwrite tree courses
        if (getPlan() === global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS) return;

        isSyncingPlannerToTree = true;
        try {
            let changed = false;

            // 1. Purge accidental duplicate courses and purged courses from gameState.courses
            const PURGED_TREE_CODES = new Set(isAdirAuthenticated() ? ['035044', '035026', '35026', ...QA_INFILTRATOR_CODES] : []); // owner only
            Object.keys(global.gameState.courses).forEach(key => {
                if (PURGED_TREE_CODES.has(key)) {
                    delete global.gameState.courses[key];
                    changed = true;
                    return;
                }
                if (/^\d{8}$/.test(key) && !key.startsWith('0394')) {
                    const norm = (key.slice(1, 4) + key.slice(5)).replace(/^0+/, '');
                    const stripped = key.replace(/^0+/, '');
                    const targetKey = global.gameState.courses[norm] ? norm : (global.gameState.courses['0' + norm] ? ('0' + norm) : (global.gameState.courses[stripped] ? stripped : null));
                    if (targetKey && targetKey !== key) {
                        const targetObj = global.gameState.courses[targetKey];
                        const dupObj = global.gameState.courses[key];
                        if (targetObj && dupObj && Array.isArray(dupObj.tasks) && dupObj.tasks.length > 0) {
                            if (!Array.isArray(targetObj.tasks)) targetObj.tasks = [];
                            dupObj.tasks.forEach(t => {
                                if (!targetObj.tasks.some(existing => existing.id === t.id || existing.title === t.title)) {
                                    targetObj.tasks.push(t);
                                }
                            });
                        }
                        if (targetObj && (!targetObj.code || targetObj.code === key)) {
                            targetObj.code = targetKey;
                        }
                        delete global.gameState.courses[key];
                        changed = true;
                    }
                }
            });

            const isAdirSync = isAdirAuthenticated();
            // Strict mutual exclusivity: Purge alternative physics variants when standard physics exists (unless user selected alternative)
            const chosenP1 = global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics1;
            const chosenP2 = global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics2;
            if ((global.gameState.courses['114051'] || global.gameState.courses['01140051']) && chosenP1 !== '01140071' && chosenP1 !== '114071') {
                ['114071', '01140071', '114077', '01140077', '114055', '01140055'].forEach(code => {
                    if (global.gameState.courses[code]) {
                        delete global.gameState.courses[code];
                        changed = true;
                    }
                });
            }
            if ((global.gameState.courses['114052'] || global.gameState.courses['01140052']) && chosenP2 !== '01140075' && chosenP2 !== '114075') {
                ['114075', '01140075', '114078', '01140078', '114076', '01140076'].forEach(code => {
                    if (global.gameState.courses[code]) {
                        delete global.gameState.courses[code];
                        changed = true;
                    }
                });
            }

            // Lock Chemistry Lab (125013) to Semester 2 for Adir
            if (isAdirSync) {
                if (global.gameState.courses['125013'] && (global.gameState.courses['125013'].status === 'mastered' || global.gameState.courses['125013'].grade)) {
                    if (global.gameState.courses['125013'].semester !== 2) {
                        global.gameState.courses['125013'].semester = 2;
                        changed = true;
                    }
                }
                if (global.gameState.courses['01250013'] && (global.gameState.courses['01250013'].status === 'mastered' || global.gameState.courses['01250013'].grade)) {
                    if (global.gameState.courses['01250013'].semester !== 2) {
                        global.gameState.courses['01250013'].semester = 2;
                        changed = true;
                    }
                }
            }

            // 2. Sync courses from customPlan
            getPlan().forEach(sem => {
                let semNum = sem.semester;
                (sem.courses || []).forEach(c => {
                    if (!c || !c.code) return;
                    if (isPurgedCourse(c.code, c.altCode)) return;
                    if (isAdirSync && semNum === 4) {
                        const cKeys = getNormalizedCodes(c.code, c.altCode);
                        if (cKeys.some(k => QA_INFILTRATOR_CODES.has(k))) return;
                        if (c.type === 'sports' || c.list === 'SPORTS') return;
                        const codeStr = String(c.code || '');
                        if (codeStr.startsWith('0394') || codeStr.startsWith('394')) return;
                        if (codeStr.startsWith('0324') || codeStr.startsWith('324')) return;
                    }

                    const keys = getNormalizedCodes(c.code, c.altCode);
                    let foundKey = null;
                    for (let i = 0; i < keys.length; i++) {
                        if (global.gameState.courses[keys[i]]) {
                            foundKey = keys[i];
                            break;
                        }
                    }

                    if (foundKey) {
                        const targetCourse = global.gameState.courses[foundKey];
                        // Lock Chemistry Lab (125013) to Semester 2 for Adir
                        if (isAdirSync && (foundKey === '125013' || foundKey === '01250013' || (targetCourse && (targetCourse.code === '125013' || targetCourse.altCode === '125013')))) {
                            if (targetCourse.status === 'mastered' || targetCourse.grade) {
                                targetCourse.semester = 2;
                                return;
                            }
                        }
                        if (targetCourse.status === 'mastered') {
                            // Lock mastered courses to their completed semester
                        } else if (targetCourse.semester !== semNum) {
                            targetCourse.semester = semNum;
                            changed = true;
                        }
                        if (targetCourse.prerequisites && targetCourse.prerequisites.length > 0) {
                            const cleaned = targetCourse.prerequisites.map(p => {
                                let np = String(p);
                                if (/^\d{8}$/.test(np) && np.startsWith('0') && !np.startsWith('0394')) {
                                    np = np.slice(1, 4) + np.slice(5);
                                }
                                return np;
                            });
                            if (JSON.stringify(cleaned) !== JSON.stringify(targetCourse.prerequisites)) {
                                targetCourse.prerequisites = cleaned;
                                changed = true;
                            }
                        }
                    } else {
                        if (isAdirSync && (c.code === '00350026' || c.code === '035026' || c.code === '35026')) return; // the owner is exempt

                        // Normalize key to 6-digit course code
                        let normCode = c.altCode || c.code;
                        if (/^\d{8}$/.test(normCode) && normCode.startsWith('0') && !normCode.startsWith('0394')) {
                            normCode = normCode.slice(1, 4) + normCode.slice(5);
                        }
                        const strippedCode = normCode.replace(/^0+/, '');

                        // Chemistry Lab lock to semester 2 for Adir
                        if (isAdirSync && (normCode === '125013' || normCode === '01250013' || strippedCode === '125013')) {
                            semNum = 2;
                        }

                        // Do not inject alternative physics variants if standard physics exists
                        if ((normCode === '114071' || normCode === '01140071' || normCode === '114077' || normCode === '114055') &&
                            (global.gameState.courses['114051'] || global.gameState.courses['01140051']) &&
                            chosenP1 !== '01140071' && chosenP1 !== '114071') {
                            return;
                        }
                        if ((normCode === '114075' || normCode === '01140075' || normCode === '114078' || normCode === '114076') &&
                            (global.gameState.courses['114052'] || global.gameState.courses['01140052']) &&
                            chosenP2 !== '01140075' && chosenP2 !== '114075') {
                            return;
                        }

                        if (global.gameState.courses[normCode] || global.gameState.courses[strippedCode]) {
                            const k = global.gameState.courses[normCode] ? normCode : strippedCode;
                            if (isAdirSync && (k === '125013' || k === '01250013')) {
                                global.gameState.courses[k].semester = 2;
                            } else if (global.gameState.courses[k].status === 'mastered') {
                                // Keep mastered course semester intact
                            } else if (global.gameState.courses[k].semester !== semNum) {
                                global.gameState.courses[k].semester = semNum;
                                changed = true;
                            }
                            return;
                        }

                                                // Truly new elective/custom course added in "התוכנית שלי"
                        const normPrereqs = (c.prereqs || c.prerequisites || []).map(p => {
                            let np = String(p);
                            if (/^\d{8}$/.test(np) && np.startsWith('0') && !np.startsWith('0394')) {
                                np = np.slice(1, 4) + np.slice(5);
                            }
                            return np;
                        });

                        global.gameState.courses[normCode] = {
                            id: normCode,
                            code: normCode,
                            altCode: c.altCode || c.code,
                            name: c.name || c.title || normCode,
                            credits: Number(c.credits) || 3.0,
                            semester: semNum,
                            prerequisites: normPrereqs,
                            status: isCourseCompleted(c.code, c.altCode) ? 'mastered' : 'available',
                            grade: c.grade || null,
                            type: c.type || (c.list ? 'elective' : (normCode.startsWith('0394') ? 'sports' : 'mandatory')),
                            tasks: [
                                { id: `${normCode}_ex`, title: "מועד א", type: "exam", xp: 500, completed: false, status: 'not_started' }
                            ]
                        };
                        changed = true;
                    }
                });
            });

            // 3. Courses placed in unassignedCourses should not occupy an active semester on the flowchart tree
            if (getUnassigned().length > 0) {
                getUnassigned().forEach(u => {
                    if (!u || !u.code) return;
                    const uKeys = getNormalizedCodes(u.code, u.altCode);
                    for (let i = 0; i < uKeys.length; i++) {
                        const k = uKeys[i];
                        if (global.gameState.courses[k]) {
                            if (global.gameState.courses[k].semester !== 0) {
                                global.gameState.courses[k].semester = 0;
                                changed = true;
                            }
                            break;
                        }
                    }
                });
            }

            if (changed) {
                global.gameState.lastModified = Date.now();
                if (typeof global.saveState === 'function') global.saveState(true);
                if (!skipRerender && typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
                if (typeof global.updateHud === 'function') global.updateHud();
            }
        } finally {
            isSyncingPlannerToTree = false;
        }
    }

    function syncAllCoursesFromGameState() {
        if (!global.gameState || !global.gameState.courses || !getPlan()) return;

        Object.values(global.gameState.courses).forEach(c => {
            if (!c || !c.code) return;
            if (isPurgedCourse(c.code, c.altCode)) return;

            const actualSem = Number(c.semester);
            const cKeys = new Set(getNormalizedCodes(c.code, c.altCode));

            const hasNumeric = (c.grade !== undefined && c.grade !== null && c.grade !== '' && !isNaN(Number(c.grade)) && Number(c.grade) >= 55);
            const isBinary = (c.status === 'mastered') && (c.isBinaryPass === true || c.grade === 'עובר' || c.grade === 'PASS');
            const isDone = (c.status === 'mastered') || hasNumeric || isBinary;

            if (actualSem >= 1 && Number.isFinite(actualSem)) {
                // Remove from unassigned if assigned to a semester
                setUnassigned(getUnassigned().filter(u => {
                    const uKeys = getNormalizedCodes(u.code, u.altCode);
                    return !uKeys.some(k => cKeys.has(k));
                }));

                const ensureTargetSemObj = (semNumber) => {
                    let targetSemObj = getPlan().find(s => Number(s.semester) === Number(semNumber));
                    if (!targetSemObj) {
                        const isSummer = semNumber % 1 !== 0;
                        const yearNum = Math.ceil(Math.floor(semNumber) / 2);
                        const hebrewYears = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳'];
                        const yearLabel = hebrewYears[yearNum - 1] || `${yearNum}`;
                        targetSemObj = {
                            semester: semNumber,
                            isSummer: isSummer,
                            ...(isSummer ? { yearLabel } : {}),
                            title: isSummer ? `סמסטר קיץ ${yearLabel}` : `סמסטר ${semNumber}`,
                            targetCredits: isSummer ? 10.0 : 20.0,
                            courses: []
                        };
                        getPlan().push(targetSemObj);
                        getPlan().sort((a, b) => (Number(a.semester) || 1) - (Number(b.semester) || 1));
                    }
                    return targetSemObj;
                };

                // Find if already in customPlan
                let foundCourse = null;
                let foundInSemester = -1;
                getPlan().forEach(sem => {
                    const idx = (sem.courses || []).findIndex(x => {
                        const xKeys = getNormalizedCodes(x.code, x.altCode);
                        return xKeys.some(k => cKeys.has(k));
                    });
                    if (idx !== -1) {
                        foundCourse = sem.courses[idx];
                        foundInSemester = sem.semester;
                    }
                });

                // If the course is in customPlan and its semester in gameState changed, update customPlan!
                if (foundCourse && foundInSemester !== actualSem) {
                    getPlan().forEach(sem => {
                        sem.courses = (sem.courses || []).filter(x => {
                            const xKeys = getNormalizedCodes(x.code, x.altCode);
                            return !xKeys.some(k => cKeys.has(k));
                        });
                    });
                    const targetSemObj = ensureTargetSemObj(actualSem);
                    targetSemObj.courses = targetSemObj.courses || [];
                    targetSemObj.courses.push(foundCourse);
                }

                // If not in customPlan, add if completed, active/in_progress, or assigned to current semester (or semester 9+)
                if (!foundCourse && (isDone || c.status === 'in_progress' || c.status === 'active' || actualSem === 3 || actualSem > 8)) {
                    const catCourse = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP) ? 
                        (global.PLANNER_CATALOG.ALL_COURSES_MAP[c.code] || (c.altCode && global.PLANNER_CATALOG.ALL_COURSES_MAP[c.altCode])) : null;
                    if (catCourse) {
                        foundCourse = { ...catCourse };
                    } else {
                        foundCourse = {
                            code: c.code,
                            altCode: c.altCode || '',
                            name: c.name || c.title || c.code,
                            credits: Number(c.credits) || 3.0,
                            type: c.type || (c.code.startsWith('0394') ? 'sports' : 'elective'),
                            prereqs: c.prerequisites || []
                        };
                    }

                    const targetSemObj = ensureTargetSemObj(actualSem);
                    targetSemObj.courses = targetSemObj.courses || [];
                    targetSemObj.courses.push(foundCourse);
                }
            } else if (actualSem === 0) {
                // If course was unassigned in tree, remove from customPlan
                getPlan().forEach(sem => {
                    sem.courses = (sem.courses || []).filter(x => {
                        const xKeys = getNormalizedCodes(x.code, x.altCode);
                        return !xKeys.some(k => cKeys.has(k));
                    });
                });
            }
        });
    }

    // Alias for backwards compatibility
    const syncCompletedCoursesFromGameState = syncAllCoursesFromGameState;

    function restoreGameStateSemestersForSyllabus(targetSyllabus) {
        if (!global.gameState || !global.gameState.courses || !Array.isArray(targetSyllabus)) return;
        const syllabusKeyToSem = new Map();
        targetSyllabus.forEach(sem => {
            if (!sem || !Array.isArray(sem.courses)) return;
            sem.courses.forEach(sc => {
                if (!sc) return;
                unremoveCourseFromGameState(sc.code, sc.altCode);
                getNormalizedCodes(sc.code, sc.altCode).forEach(k => syllabusKeyToSem.set(k, sem.semester));
                if (Array.isArray(sc.variants)) {
                    sc.variants.forEach(v => {
                        unremoveCourseFromGameState(v.code, v.altCode);
                        getNormalizedCodes(v.code, v.altCode).forEach(k => syllabusKeyToSem.set(k, sem.semester));
                    });
                }
            });
        });

        Object.values(global.gameState.courses).forEach(entry => {
            if (!entry || !entry.code) return;
            const hasNumeric = (entry.grade !== undefined && entry.grade !== null && entry.grade !== '' && !isNaN(Number(entry.grade)) && Number(entry.grade) >= 55);
            const isBinary = (entry.status === 'mastered') && (entry.isBinaryPass === true || entry.grade === 'עובר' || entry.grade === 'PASS');
            const isDone = (entry.status === 'mastered') || hasNumeric || isBinary;
            if (isDone) return;

            const eKeys = getNormalizedCodes(entry.code, entry.altCode);
            let targetSem = null;
            for (let i = 0; i < eKeys.length; i++) {
                if (syllabusKeyToSem.has(eKeys[i])) {
                    targetSem = syllabusKeyToSem.get(eKeys[i]);
                    break;
                }
            }
            if (targetSem !== null) {
                entry.semester = targetSem;
            } else {
                entry.semester = 0;
            }
        });
    }

    function resetPlanToSuggested() {
        if (!global.PLANNER_CATALOG) return;
        const targetSyllabus = getSuggestedCatalogForTrack(selectedTrack);
        setPlan(JSON.parse(JSON.stringify(targetSyllabus)));
        setUnassigned([]);
        restoreGameStateSemestersForSyllabus(targetSyllabus);
        syncAllCoursesFromGameState();
        saveCustomPlan(true);
    }

    function saveCustomPlan(immediate = false, options = {}) {
        if (!getPlan()) {
            const fallback = getActivePlan();
            if (Array.isArray(fallback) && fallback.length > 0) {
                setPlan(JSON.parse(JSON.stringify(fallback)));
            } else {
                return false;
            }
        }

        const performSave = () => {
            try {
                const isAdirSave = isAdirAuthenticated();
                if (isAdirSave && getPlan()) {
                    getPlan().forEach(sem => {
                        if (sem && sem.semester === 4 && Array.isArray(sem.courses)) {
                            sem.courses = sem.courses.filter(c => {
                                if (!c || !c.code) return false;
                                const codeStr = String(c.code);
                                if (QA_INFILTRATOR_CODES.has(codeStr) || (c.altCode && QA_INFILTRATOR_CODES.has(c.altCode))) return false;
                                if (c.type === 'sports' || c.list === 'SPORTS') return false;
                                if (codeStr.startsWith('0394') || codeStr.startsWith('394')) return false;
                                return true;
                            });
                        }
                    });
                }
                if (global.gameState) {
                    const planTs = (typeof global.nextSemesteroSyncTs === 'function') ? global.nextSemesteroSyncTs() : Date.now();
                    global.gameState.degreePlanUpdatedAt = planTs;
                    global.gameState.lastModified = planTs;
                    if (typeof global.saveState === 'function') {
                        if (global.saveState(true) === false) return false; // saveState has already told the student
                        removeOldPlanCopies();
                    }
                }

                // Synchronize all planned courses & semesters directly to the Skill Tree
                syncPlannerToTree();

                // Force immediate cloud upload on explicit manual Save button click
                if (options && options.syncCloudNow && global.AuthSync && typeof global.AuthSync.isLoggedIn === 'function' && global.AuthSync.isLoggedIn() && typeof global.AuthSync.syncToCloud === 'function') {
                    Promise.resolve(global.AuthSync.syncToCloud(global.gameState)).catch((err) => {
                        console.warn('[Planner] Cloud sync after manual save notice:', err);
                    });
                }

                // Notify other components (HUD, Timetable, Flowchart) of state change
                if (typeof global.notifyStateChanged === 'function') {
                    global.notifyStateChanged({ source: 'planner' });
                }
                return true;
            } catch (e) {
                console.error('[Planner] Failed to save plan:', e);
                if (global.AuthSync && typeof global.AuthSync.warnSaveFailed === 'function') global.AuthSync.warnSaveFailed();
                return false;
            }
        };

        if (immediate) {
            if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
            return performSave();
        } else {
            if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
            saveDebounceTimer = setTimeout(performSave, 200);
            return true;
        }
    }

    function handleManualPlannerSave(triggerBtn) {
        const savedOk = saveCustomPlan(true, { syncCloudNow: true });
        const buttons = [
            document.getElementById('btn-planner-save'),
            document.getElementById('btn-planner-save-collapsed') || document.querySelector('.btn-collapsed-save')
        ].filter(Boolean);
        if (triggerBtn && !buttons.includes(triggerBtn)) buttons.push(triggerBtn);

        buttons.forEach(btn => {
            if (!btn.dataset.origSaveHtml) {
                btn.dataset.origSaveHtml = btn.innerHTML;
            }
            if (btn._plannerSaveResetTimer) clearTimeout(btn._plannerSaveResetTimer);
            if (savedOk) {
                btn.innerHTML = '<span>✅ נשמר!</span>';
                btn.style.background = '#059669';
                btn.style.borderColor = '#10b981';
                if (global.UiMotionPromptsSuite && typeof global.UiMotionPromptsSuite.triggerConfirmPulse === 'function') {
                    global.UiMotionPromptsSuite.triggerConfirmPulse(btn);
                }
            } else {
                btn.innerHTML = '<span>⚠️ שגיאת שמירה</span>';
                btn.style.background = '#dc2626';
            }
            btn._plannerSaveResetTimer = setTimeout(() => {
                btn.innerHTML = btn.dataset.origSaveHtml || '<span>שמור שינויים</span>';
                btn.style.background = '';
                btn.style.borderColor = '';
                btn._plannerSaveResetTimer = null;
            }, 1800);
        });

        const isCloudUser = !!(global.AuthSync && typeof global.AuthSync.isLoggedIn === 'function' && global.AuthSync.isLoggedIn());
        const toastMsg = savedOk
            ? (isCloudUser ? '✅ תוכנית התואר נשמרה במכשיר, ותעלה לענן כשיש חיבור.' : '✅ תוכנית התואר נשמרה במכשיר בהצלחה!')
            : '⚠️ לא ניתן היה לשמור את תוכנית התואר. נסה שוב.';
        if (typeof global.showToastNotification === 'function') {
            global.showToastNotification(toastMsg, savedOk ? 'success' : 'error');
        } else if (typeof global.showHudToast === 'function') {
            global.showHudToast(toastMsg, savedOk ? 'success' : 'error');
        }
        return savedOk;
    }

    function getSuggestedCatalogForTrack(track) {
        if (!global.PLANNER_CATALOG) return [];
        if (track === 'barak' && global.PLANNER_CATALOG.SUGGESTED_BARAK_SYLLABUS) {
            return global.PLANNER_CATALOG.SUGGESTED_BARAK_SYLLABUS;
        }
        if (track === 'year_2027' && global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2027) {
            return global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2027;
        }
        if (track === 'year_2026' && global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2026) {
            return global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2026;
        }
        if ((track === 'year_2025' || track === 'year_2024') && global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2024) {
            return global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS_2024;
        }
        return global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS || [];
    }

    function getActivePlan() {
        if (currentMode === 'suggested') {
            return getSuggestedCatalogForTrack(selectedTrack);
        }
        return planUnderCheck || getPlan() || getSuggestedCatalogForTrack(selectedTrack);
    }

    function buildCourseSemesterMap(plan) {
        const map = {};
        plan.forEach(sem => {
            (sem.courses || []).forEach(c => {
                const keys = getNormalizedCodes(c.code, c.altCode);
                keys.forEach(k => { map[k] = sem.semester; });
            });
        });
        return map;
    }

    // --------------------------------------------------------------------------
    // Prerequisite, Corequisite, OR-Group & Credit-Threshold Engine
    // --------------------------------------------------------------------------
    // Parse Technion / CheeseFork boolean prerequisite expression supporting 'או' (OR), 'ו-' (AND), and nested parentheses
    function parseTechnionPrereqExpression(expr) {
        if (!expr || typeof expr !== 'string') return null;
        const tokens = expr.match(/\(|\)|\d{5,8}|או|ו-?/g);
        if (!tokens || tokens.length === 0) return null;

        let pos = 0;
        const peek = () => tokens[pos];
        const next = () => tokens[pos++];

        const parseOr = () => {
            const first = parseAnd();
            if (!first) return null;
            const children = [first];
            while (peek() === 'או') {
                next();
                const rhs = parseAnd();
                if (!rhs) return null;
                children.push(rhs);
            }
            return children.length === 1 ? children[0] : { type: 'or', children };
        };

        const parseAnd = () => {
            const first = parseAtom();
            if (!first) return null;
            const children = [first];
            while (pos < tokens.length) {
                const tok = peek();
                if (tok === 'או' || tok === ')') break;
                if (tok === 'ו-' || tok === 'ו') {
                    next();
                    const rhs = parseAtom();
                    if (!rhs) return null;
                    children.push(rhs);
                } else if (tok === '(' || /^\d{5,8}$/.test(tok)) {
                    const rhs = parseAtom();
                    if (!rhs) return null;
                    children.push(rhs);
                } else {
                    return null;
                }
            }
            return children.length === 1 ? children[0] : { type: 'and', children };
        };

        const parseAtom = () => {
            const tok = peek();
            if (!tok) return null;
            if (tok === '(') {
                next();
                const inner = parseOr();
                if (!inner) return null;
                if (peek() === ')') next();
                return inner;
            }
            if (/^\d{5,8}$/.test(tok)) {
                next();
                return { type: 'course', code: tok };
            }
            return null;
        };

        const ast = parseOr();
        if (!ast || pos < tokens.length) return null;
        return ast;
    }

    function findOwnCatalogCourse(code, altCode) {
        const map = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP) || {};
        const key = getNormalizedCodes(code, altCode).find(k => map[k]);
        return key ? map[key] : null;
    }

    // The prerequisite codes of a course. An empty list means "not known" (CheeseFork sync saves courses that way), so the catalogue
    // decides. The app's own catalogue comes first: it leaves out pre-courses on purpose, for example before Physics 1.
    function getPrereqList(course, catMeta = lookupCatalogOrCheeseForkCourse(course.code, course.altCode)) {
        const own = [course.prereqs, course.prerequisites].find(list => Array.isArray(list) && list.length > 0);
        if (own) return own;
        const ownRules = findOwnCatalogCourse(course.code, course.altCode);
        if (ownRules) return ownRules.prereqs || [];
        const text = String(course.prereqsRaw || (catMeta && catMeta.prereqsRaw) || '');
        if (text.includes('או')) return []; // alternatives: checkPrerequisites reads the text itself
        if (catMeta && Array.isArray(catMeta.prereqs) && catMeta.prereqs.length > 0) return catMeta.prereqs;
        return text.match(/\d{5,8}/g) || [];
    }

    function checkPrerequisites(course, semesterNum, courseSemMap) {
        if (!course) {
            return { valid: true, missing: [], missingCodes: [], missingDetails: [], hasCreditsGateViolation: false };
        }

        // The app's own rules come first, as in getPrereqList. The Technion text for the same course also asks for pre-courses that
        // are not in the catalogue (01130014 before Physics 2), so with it a course could be refused in every semester.
        const ownRules = findOwnCatalogCourse(course.code, course.altCode);
        const catMeta = ownRules || lookupCatalogOrCheeseForkCourse(course.code, course.altCode);

        const rawCoreqs = Array.isArray(course.coreqs)
            ? course.coreqs
            : (catMeta && Array.isArray(catMeta.coreqs) ? catMeta.coreqs : []);
        const coreqNormSet = new Set();
        rawCoreqs.forEach(cCode => {
            getPrereqMatchCodes(cCode, cCode).forEach(k => coreqNormSet.add(k));
        });

        const selfMatchSet = new Set(getPrereqMatchCodes(course.code, course.altCode));
        const rawPrereqs = getPrereqList(course, catMeta);
        const rawPrereqGroups = Array.isArray(course.prereqGroups)
            ? course.prereqGroups
            : (catMeta && Array.isArray(catMeta.prereqGroups) ? catMeta.prereqGroups : []);
        const rawExpr = ownRules ? '' : (course.prereqsRaw || (catMeta && catMeta.prereqsRaw) || '');

        const cNormCodes = getNormalizedCodes(course.code, course.altCode);
        const isCapstone1 = cNormCodes.some(k => k === '00340379' || k === '034379' || k === '34379' || k === '00340384' || k === '034384' || k === '34384');
        const minCreditsReq = course.minCreditsRequired !== undefined
            ? Number(course.minCreditsRequired)
            : (catMeta && catMeta.minCreditsRequired !== undefined ? Number(catMeta.minCreditsRequired) : (isCapstone1 ? 110.0 : 0));

        const missing = [];
        const missingCodes = [];
        const missingDetails = [];
        const missingDetailKeySet = new Set();
        let hasCreditsGateViolation = false;

        const addMissingDetail = (detail) => {
            if (!detail || !detail.code) return;
            const norm = getNormalizedCodes(detail.code, detail.altCode)[0] || String(detail.code);
            if (!missingDetailKeySet.has(norm)) {
                missingDetailKeySet.add(norm);
                missingDetails.push(detail);
            }
        };

        const resolveSemInMap = (codeKey, altKey) => {
            const matchKeys = getPrereqMatchCodes(codeKey, altKey);
            let earliest;
            for (let i = 0; i < matchKeys.length; i++) {
                const s = courseSemMap[matchKeys[i]];
                if (s !== undefined && (earliest === undefined || s < earliest)) {
                    earliest = s;
                }
            }
            return earliest;
        };

        const isPrereqCompletedAny = (codeKey, altKey) => {
            const matchKeys = getPrereqMatchCodes(codeKey, altKey);
            return matchKeys.some(k => isCourseCompleted(k, k));
        };

        const isSelfOrInSet = (codeKey, altKey, targetSet) => {
            return getPrereqMatchCodes(codeKey, altKey).some(k => targetSet.has(k));
        };

        const parsedAst = (rawExpr && rawExpr.indexOf('או') !== -1 && rawPrereqGroups.length === 0)
            ? parseTechnionPrereqExpression(rawExpr)
            : null;

        if (parsedAst) {
            const evalAstNode = (node) => {
                if (!node) return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                if (node.type === 'course') {
                    const pCode = node.code;
                    if (isSelfOrInSet(pCode, null, selfMatchSet)) {
                        return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                    }
                    const pCourse = lookupCatalogOrCheeseForkCourse(pCode, null);
                    const alt = pCourse ? pCourse.altCode : null;
                    const isCoreq = isSelfOrInSet(pCode, alt, coreqNormSet);
                    if (isPrereqCompletedAny(pCode, alt)) {
                        return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                    }
                    const pSem = resolveSemInMap(pCode, alt);
                    const ok = isCoreq ? (pSem !== undefined && pSem <= semesterNum) : (pSem !== undefined && pSem < semesterNum);
                    if (ok) {
                        return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                    }
                    const pName = pCourse ? pCourse.name : pCode;
                    const label = isCoreq
                        ? (pSem === undefined ? `צמוד: ${pName} (${pCode})` : `צמוד: ${pName} (בסמסטר ${pSem})`)
                        : (pSem === undefined ? `${pName} (${pCode})` : `${pName} (בסמסטר ${pSem})`);
                    const mCodes = [pCode];
                    if (alt) mCodes.push(alt);
                    return {
                        satisfied: false,
                        missing: [label],
                        missingCodes: mCodes,
                        missingDetails: [{
                            code: pCode,
                            altCode: alt || '',
                            name: pName,
                            relation: isCoreq ? 'coreq' : 'prereq',
                            currentSemester: pSem !== undefined ? pSem : null
                        }]
                    };
                }
                if (node.type === 'and') {
                    const resList = node.children.map(evalAstNode);
                    if (resList.every(r => r.satisfied)) {
                        return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                    }
                    const out = { satisfied: false, missing: [], missingCodes: [], missingDetails: [] };
                    const seenD = new Set();
                    resList.filter(r => !r.satisfied).forEach(r => {
                        r.missing.forEach(m => { if (!out.missing.includes(m)) out.missing.push(m); });
                        r.missingCodes.forEach(c => out.missingCodes.push(c));
                        r.missingDetails.forEach(d => {
                            const k = getNormalizedCodes(d.code, d.altCode)[0] || d.code;
                            if (!seenD.has(k)) { seenD.add(k); out.missingDetails.push(d); }
                        });
                    });
                    return out;
                }
                if (node.type === 'or') {
                    const resList = node.children.map(evalAstNode);
                    if (resList.some(r => r.satisfied)) {
                        return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
                    }
                    const scoreBranch = (r) => {
                        let knownInCatalog = 0;
                        let alreadyPlacedLate = 0;
                        let resolvableCount = 0;
                        r.missingDetails.forEach(d => {
                            if (d.currentSemester !== null && d.currentSemester !== undefined) alreadyPlacedLate++;
                            const vars = getNormalizedCodes(d.code, d.altCode);
                            if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP && vars.some(v => global.PLANNER_CATALOG.ALL_COURSES_MAP[v])) {
                                knownInCatalog++;
                            }
                            if (lookupCatalogOrCheeseForkCourse(d.code, d.altCode)) resolvableCount++;
                        });
                        return (r.missingDetails.length * 100) - (knownInCatalog * 20) - (alreadyPlacedLate * 10) - (resolvableCount * 5);
                    };
                    const best = [...resList].sort((a, b) => scoreBranch(a) - scoreBranch(b))[0];
                    return best || resList[0];
                }
                return { satisfied: true, missing: [], missingCodes: [], missingDetails: [] };
            };

            const astResult = evalAstNode(parsedAst);
            if (!astResult.satisfied) {
                astResult.missing.forEach(m => missing.push(m));
                astResult.missingCodes.forEach(c => missingCodes.push(c));
                astResult.missingDetails.forEach(addMissingDetail);
            }
        } else {
            // 1. Strict Prerequisites (must be in a semester strictly < semesterNum, unless promoted to coreq in catalog)
            rawPrereqs.forEach(prereqCode => {
                if (isSelfOrInSet(prereqCode, null, selfMatchSet)) {
                    return;
                }
                if (isSelfOrInSet(prereqCode, null, coreqNormSet)) {
                    return; // Handled by corequisite check below
                }
                const prereqCourse = lookupCatalogOrCheeseForkCourse(prereqCode, null);
                const alt = prereqCourse ? prereqCourse.altCode : null;

                if (isPrereqCompletedAny(prereqCode, alt)) {
                    return;
                }

                const pSem = resolveSemInMap(prereqCode, alt);
                const name = prereqCourse ? prereqCourse.name : prereqCode;
                if (pSem === undefined) {
                    missing.push(`${name} (${prereqCode})`);
                    missingCodes.push(prereqCode);
                    if (alt) missingCodes.push(alt);
                    addMissingDetail({ code: prereqCode, altCode: alt || '', name, relation: 'prereq', currentSemester: null });
                } else if (pSem >= semesterNum) {
                    missing.push(`${name} (בסמסטר ${pSem})`);
                    missingCodes.push(prereqCode);
                    if (alt) missingCodes.push(alt);
                    addMissingDetail({ code: prereqCode, altCode: alt || '', name, relation: 'prereq', currentSemester: pSem });
                }
            });
        }

        // 2. Corequisites (קורסים צמודים - valid if completed OR scheduled in semester <= semesterNum)
        rawCoreqs.forEach(coreqCode => {
            if (isSelfOrInSet(coreqCode, null, selfMatchSet)) {
                return;
            }
            const coreqCourse = lookupCatalogOrCheeseForkCourse(coreqCode, null);
            const alt = coreqCourse ? coreqCourse.altCode : null;

            if (isPrereqCompletedAny(coreqCode, alt)) {
                return;
            }

            const cSem = resolveSemInMap(coreqCode, alt);
            const name = coreqCourse ? coreqCourse.name : coreqCode;
            if (cSem === undefined) {
                missing.push(`צמוד: ${name} (${coreqCode})`);
                missingCodes.push(coreqCode);
                if (alt) missingCodes.push(alt);
                addMissingDetail({ code: coreqCode, altCode: alt || '', name, relation: 'coreq', currentSemester: null });
            } else if (cSem > semesterNum) {
                missing.push(`צמוד: ${name} (בסמסטר ${cSem})`);
                missingCodes.push(coreqCode);
                if (alt) missingCodes.push(alt);
                addMissingDetail({ code: coreqCode, altCode: alt || '', name, relation: 'coreq', currentSemester: cSem });
            }
        });

        // 3. Disjunctive OR-Prerequisite Groups (at least one option in each group must be satisfied)
        rawPrereqGroups.forEach(group => {
            if (!Array.isArray(group) || group.length === 0) return;
            const groupSatisfied = group.some(optCode => {
                const optCourse = lookupCatalogOrCheeseForkCourse(optCode, null);
                const alt = optCourse ? optCourse.altCode : null;
                if (isPrereqCompletedAny(optCode, alt)) return true;
                const pSem = resolveSemInMap(optCode, alt);
                return pSem !== undefined && pSem < semesterNum;
            });
            if (!groupSatisfied) {
                let bestOptDetail = null;
                let bestOptScore = 999;
                const groupLabels = group.map(optCode => {
                    const optCourse = lookupCatalogOrCheeseForkCourse(optCode, null);
                    const alt = optCourse ? optCourse.altCode : null;
                    const pSem = resolveSemInMap(optCode, alt);
                    const vars = getNormalizedCodes(optCode, alt);
                    const inCat = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP && vars.some(v => global.PLANNER_CATALOG.ALL_COURSES_MAP[v])) ? 1 : 0;
                    const score = (pSem !== undefined ? 0 : 10) - (inCat * 5) - (optCourse ? 2 : 0);
                    if (score < bestOptScore) {
                        bestOptScore = score;
                        bestOptDetail = {
                            code: optCode,
                            altCode: alt || '',
                            name: optCourse ? optCourse.name : optCode,
                            relation: 'prereq',
                            currentSemester: pSem !== undefined ? pSem : null
                        };
                    }
                    return optCourse ? `${optCourse.name} (${optCode})` : optCode;
                });
                missing.push(`אחד מבין: ${groupLabels.join(' או ')}`);
                group.forEach(optCode => missingCodes.push(optCode));
                if (bestOptDetail) addMissingDetail(bestOptDetail);
            }
        });

        // 4. Cumulative Credit Threshold Gate (e.g., 110.0 credits required for Capstone Project 1)
        if (minCreditsReq > 0) {
            const activePlan = getActivePlan();
            let totalPlannedCredits = 0;
            let priorAccumulatedCredits = 0;
            const countedRoots = new Set();

            (activePlan || []).forEach(sem => {
                const sNum = Number(sem.semester) || 0;
                (sem.courses || []).forEach(c => {
                    if (!c) return;
                    const cr = Number(c.credits) || 0;
                    const rootKey = String(c.altCode || c.code || '').replace(/^0+/, '');
                    if (rootKey) countedRoots.add(rootKey);
                    totalPlannedCredits += cr;
                    if (sNum < semesterNum || isCourseCompleted(c.code, c.altCode)) {
                        priorAccumulatedCredits += cr;
                    }
                });
            });

            if (global.gameState && global.gameState.courses) {
                Object.values(global.gameState.courses).forEach(sc => {
                    if (!sc || !isCourseCompleted(sc.code, sc.altCode)) return;
                    const rootKey = String(sc.altCode || sc.code || '').replace(/^0+/, '');
                    if (rootKey && !countedRoots.has(rootKey)) {
                        countedRoots.add(rootKey);
                        const cr = Number(sc.credits) || 0;
                        totalPlannedCredits += cr;
                        priorAccumulatedCredits += cr;
                    }
                });
            }

            // Enforce the 110.0-credit gate whenever the plan includes elective fill (>= minCreditsReq total)
            // or when Capstone is dragged to an early semester (semesterNum < 7)
            if ((totalPlannedCredits >= minCreditsReq || semesterNum < 7) && priorAccumulatedCredits < minCreditsReq) {
                hasCreditsGateViolation = true;
                missing.push(`צבירת ${minCreditsReq.toFixed(1)} נק״ז קודמות (נצבר: ${priorAccumulatedCredits.toFixed(1)} נק״ז)`);
            }
        }

        return {
            valid: missing.length === 0,
            missing: missing,
            missingCodes: missingCodes,
            missingDetails: missingDetails,
            hasCreditsGateViolation: hasCreditsGateViolation,
            // Nothing is known about this course, and the live catalogue that might know it is not here
            unchecked: missing.length === 0 && !catMeta && !rawExpr && rawPrereqs.length === 0 && rawCoreqs.length === 0 && rawPrereqGroups.length === 0
                && !(global.SapSyncEngine && typeof global.SapSyncEngine.hasCatalog === 'function' && global.SapSyncEngine.hasCatalog())
        };
    }

    function tellUnchecked(course) {
        showPlannerToast(`הקורס "${course.name || course.code}" שובץ, אבל בלי חיבור לקטלוג הטכניון לא ניתן היה לבדוק את דרישות הקדם שלו.`, false);
    }

    // Compute an interactive topological auto-placement plan for missing/late prerequisites in earlier semesters
    function computePrerequisiteAutoPlacementPlan(courseObj, targetSemester, plan, skipHint = false) {
        if (!courseObj || !Array.isArray(plan) || plan.length === 0) {
            return { feasible: false, items: [], unresolvableReason: 'תוכנית לימודים לא זמינה', earliestFeasibleTargetSemester: null };
        }

        const isIntl = !!(global.gameState && global.gameState.isInternationalStudent);
        const sortedSems = [...plan].sort((a, b) => Number(a.semester) - Number(b.semester));
        const incompleteRegular = sortedSems.find(s => !s.isSummer && s.type !== 'summer' && (s.courses || []).some(c => !isCourseCompleted(c.code, c.altCode)));
        const earliestRegularIncompleteSem = incompleteRegular ? Number(incompleteRegular.semester) : 1;

        const isSemesterEligibleForCourse = (cObj, semObj) => {
            if (!cObj || !semObj) return false;
            const sNum = Number(semObj.semester);
            const isSummer = semObj.isSummer === true || semObj.type === 'summer';
            if (isSummer && global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSummer) {
                const summerCheck = global.PLANNER_CATALOG.isCourseOfferedInSummer(cObj.code, cObj);
                if (!summerCheck.offered) return false;
            }
            if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSemester) {
                const termCheck = global.PLANNER_CATALOG.isCourseOfferedInSemester(cObj.code, cObj, sNum, isIntl);
                if (!termCheck.offered) return false;
            }
            return true;
        };

        const orderCandidateSemesters = (validSemObjs) => {
            const incompleteRegularSems = [];
            const earlierRegularSems = [];
            const summerSems = [];
            validSemObjs.forEach(sObj => {
                const sNum = Number(sObj.semester);
                const isSummer = sObj.isSummer === true || sObj.type === 'summer';
                if (isSummer) summerSems.push(sNum);
                else if (sNum >= earliestRegularIncompleteSem) incompleteRegularSems.push(sNum);
                else earlierRegularSems.push(sNum);
            });
            // Latest feasible semester first so multi-level prerequisite chains have maximum headroom below
            return [
                ...incompleteRegularSems.sort((a, b) => b - a),
                ...earlierRegularSems.sort((a, b) => b - a),
                ...summerSems.sort((a, b) => b - a)
            ];
        };

        const computeEarliestHint = () => {
            if (skipHint) return null;
            for (let i = 0; i < sortedSems.length; i++) {
                const sObj = sortedSems[i];
                const sNum = Number(sObj.semester);
                if (sNum <= Number(targetSemester)) continue;
                if (!isSemesterEligibleForCourse(courseObj, sObj)) continue;
                if (getDownstreamDependentViolations(courseObj, sNum, plan).length > 0) continue;
                const probe = computePrerequisiteAutoPlacementPlan(courseObj, sNum, plan, true);
                if (probe.feasible) return sNum;
            }
            return null;
        };

        const simMap = buildCourseSemesterMap(plan);
        const plannedByKey = new Map();
        const visiting = new Set();

        const recordPlanned = (pCourse, pSem, action, fromSem, validSems, relation) => {
            const matchKeys = getPrereqMatchCodes(pCourse.code, pCourse.altCode);
            const canonicalKey = getNormalizedCodes(pCourse.code, pCourse.altCode)[0] || String(pCourse.code);
            let existingEntry = null;
            matchKeys.forEach(k => {
                if (!existingEntry && plannedByKey.has(k)) existingEntry = plannedByKey.get(k);
            });
            const effectiveSem = existingEntry ? Math.min(existingEntry.suggestedSemester, pSem) : pSem;
            const entry = {
                courseObj: existingEntry ? existingEntry.courseObj : { ...pCourse },
                code: (existingEntry ? existingEntry.code : (pCourse.code || '')),
                altCode: (existingEntry ? existingEntry.altCode : (pCourse.altCode || '')),
                name: (existingEntry ? existingEntry.name : (pCourse.name || pCourse.code)),
                credits: Number((existingEntry ? existingEntry.credits : pCourse.credits)) || 3.0,
                relation: (existingEntry && existingEntry.relation === 'prereq') ? 'prereq' : relation,
                action: existingEntry ? existingEntry.action : action,
                fromSemester: existingEntry ? existingEntry.fromSemester : fromSem,
                suggestedSemester: effectiveSem,
                validSemesters: validSems
            };
            matchKeys.forEach(k => {
                plannedByKey.set(k, entry);
                const prev = simMap[k];
                if (prev === undefined || effectiveSem < prev) simMap[k] = effectiveSem;
            });
            // Normalize unique marker on canonicalKey for ordered dedupe
            entry._canonicalKey = canonicalKey;
            return entry;
        };

        const resolveNodePrereqs = (nodeCourse, nodeSem) => {
            if (plannedByKey.size > 24) {
                return { ok: false, reason: 'שרשרת הקדמים מורכבת מדי לשיבוץ אוטומטי' };
            }
            const status = checkPrerequisites(nodeCourse, nodeSem, simMap);
            if (status.valid) return { ok: true };
            if (status.hasCreditsGateViolation) {
                return { ok: false, reason: 'דרישת צבירת נק״ז (לא ניתנת לפתרון ע״י שיבוץ קדמים)' };
            }

            const details = status.missingDetails || [];
            if (details.length === 0) {
                return { ok: false, reason: status.missing.join(', ') || 'לא ניתן לפתור קדמים אלו אוטומטית' };
            }

            for (let i = 0; i < details.length; i++) {
                const detail = details[i];
                const dMatchKeys = getPrereqMatchCodes(detail.code, detail.altCode);
                if (dMatchKeys.some(k => visiting.has(k))) {
                    return { ok: false, reason: `זוהתה תלות מעגלית בדרישות הקדם (${detail.name})` };
                }

                const resolved = resolveCourseObject(detail.code) || (detail.altCode ? resolveCourseObject(detail.altCode) : null);
                if (!resolved) {
                    return { ok: false, reason: `הקורס "${detail.name}" (${detail.code}) לא נמצא בקטלוג לשיבוץ אוטומטי` };
                }
                if (isCourseCompleted(resolved.code, resolved.altCode)) continue;

                const validSemObjs = sortedSems.filter(sObj => {
                    const sNum = Number(sObj.semester);
                    const semOk = detail.relation === 'coreq' ? (sNum <= nodeSem) : (sNum < nodeSem);
                    return semOk && isSemesterEligibleForCourse(resolved, sObj);
                });

                if (validSemObjs.length === 0) {
                    return { ok: false, reason: `אין סמסטר קודם תקף עבור "${resolved.name}" לפני סמסטר ${nodeSem}` };
                }

                const candidateSems = orderCandidateSemesters(validSemObjs);
                const validSemNumbers = [...validSemObjs].map(s => Number(s.semester)).sort((a, b) => a - b);

                // If already scheduled in plannedByKey at an earlier/equal valid semester, ensure its constraints stay valid
                let placed = false;
                let lastFailReason = '';
                const snapshotEntries = Array.from(new Set(plannedByKey.values())).map(e => ({ ...e }));
                const snapshotSimMap = { ...simMap };

                dMatchKeys.forEach(k => visiting.add(k));
                for (let cIdx = 0; cIdx < candidateSems.length; cIdx++) {
                    const candSem = candidateSems[cIdx];
                    // Reset snapshot on retry
                    if (cIdx > 0) {
                        plannedByKey.clear();
                        snapshotEntries.forEach(e => {
                            const restored = { ...e };
                            getPrereqMatchCodes(e.code, e.altCode).forEach(mk => plannedByKey.set(mk, restored));
                        });
                        Object.keys(simMap).forEach(k => delete simMap[k]);
                        Object.assign(simMap, snapshotSimMap);
                    }

                    const subRes = resolveNodePrereqs(resolved, candSem);
                    if (subRes.ok) {
                        const action = (detail.currentSemester !== null && detail.currentSemester !== undefined) ? 'move' : 'add';
                        recordPlanned(resolved, candSem, action, detail.currentSemester, validSemNumbers, detail.relation);
                        placed = true;
                        break;
                    } else {
                        lastFailReason = subRes.reason || lastFailReason;
                    }
                }
                dMatchKeys.forEach(k => visiting.delete(k));

                if (!placed) {
                    return { ok: false, reason: lastFailReason || `לא נמצא סמסטר קודם עבור "${resolved.name}"` };
                }
            }
            return { ok: true };
        };

        const rootKeys = getPrereqMatchCodes(courseObj.code, courseObj.altCode);
        rootKeys.forEach(k => visiting.add(k));
        const rootOutcome = resolveNodePrereqs(courseObj, Number(targetSemester));
        rootKeys.forEach(k => visiting.delete(k));

        if (!rootOutcome.ok) {
            return {
                feasible: false,
                items: [],
                unresolvableReason: rootOutcome.reason || 'לא ניתן לשבץ את הקדמים בסמסטרים קודמים',
                earliestFeasibleTargetSemester: computeEarliestHint()
            };
        }

        const uniqueItems = Array.from(new Set(plannedByKey.values()))
            .sort((a, b) => a.suggestedSemester - b.suggestedSemester);

        return {
            feasible: true,
            items: uniqueItems,
            unresolvableReason: null,
            earliestFeasibleTargetSemester: Number(targetSemester)
        };
    }

    function getDownstreamDependentViolations(courseObj, targetSemester, plan) {
        if (!courseObj || !plan || !Array.isArray(plan)) return [];
        const courseCodes = new Set(getNormalizedCodes(courseObj.code, courseObj.altCode));
        const violations = [];
        plan.forEach(semObj => {
            const sNum = semObj.semester;
            if (sNum <= targetSemester) {
                (semObj.courses || []).forEach(c => {
                    const cKeys = getNormalizedCodes(c.code, c.altCode);
                    if (cKeys.some(k => courseCodes.has(k))) return; // Ignore self
                    if (isCourseCompleted(c.code, c.altCode)) return;

                    const prereqs = getPrereqList(c);
                    const dependsOnThis = prereqs.some(p => {
                        const normP = getNormalizedCodes(p, p);
                        return normP.some(k => courseCodes.has(k));
                    });
                    if (dependsOnThis) {
                        violations.push({
                            dependentCourse: c,
                            dependentSemester: sNum
                        });
                    }
                });
            }
        });
        return violations;
    }

    function highlightMissingPrerequisites(missingCodes, reasonMsg, targetSemester, suppressToast = false) {
        if (!suppressToast && reasonMsg) {
            showPlannerToast(reasonMsg, true);
        }

        // Shake the target semester column to provide immediate visceral feedback
        if (targetSemester) {
            const semCol = document.querySelector(`.planner-semester-col[data-semester="${targetSemester}"]`);
            if (semCol) {
                semCol.classList.remove('semester-col-shake');
                void semCol.offsetWidth; // Force CSS reflow
                semCol.classList.add('semester-col-shake');
                setTimeout(() => {
                    if (semCol) semCol.classList.remove('semester-col-shake');
                }, 1200);
            }
        }

        // Pulse prerequisite beacon cards
        const highlightedEls = [];
        (missingCodes || []).forEach(code => {
            const selector = `[data-code="${code}"], [data-alt-code="${code}"]`;
            const els = document.querySelectorAll(selector);
            els.forEach(el => {
                el.classList.add('prereq-pulse-beacon');
                highlightedEls.push(el);
            });
        });

        if (highlightedEls.length > 0) {
            highlightedEls[0].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        setTimeout(() => {
            highlightedEls.forEach(el => el.classList.remove('prereq-pulse-beacon'));
        }, 4000);
    }

    function showPlannerToast(message, isError = true) {
        let toast = document.getElementById('planner-active-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'planner-active-toast';
            toast.className = 'planner-toast-alert';
            document.body.appendChild(toast);
        }

        if (navigator.vibrate) {
            try { navigator.vibrate([80, 50, 80]); } catch (e) {}
        }

        toast.innerHTML = `
            <span style="font-size: 1.35rem; line-height: 1;">${isError ? '⛔' : 'ℹ️'}</span>
            <div style="display: flex; flex-direction: column; gap: 2px;">
                <strong style="font-size: 0.90rem; color: ${isError ? '#f87171' : '#38bdf8'};">${isError ? 'התראת שיבוץ בתכנון' : 'הודעת מערכת'}</strong>
                <span style="font-size: 0.80rem; color: #f1f5f9; line-height: 1.35;">${escapeHtml(message)}</span>
            </div>
        `;
        toast.style.display = 'flex';
        toast.classList.remove('toast-active');
        void toast.offsetWidth;
        toast.classList.add('toast-active');

        if (toast._timer) clearTimeout(toast._timer);
        toast._timer = setTimeout(() => {
            if (toast) {
                toast.classList.remove('toast-active');
                setTimeout(() => {
                    if (toast && !toast.classList.contains('toast-active')) {
                        toast.style.display = 'none';
                    }
                }, 300);
            }
        }, 5000);
    }

    function escapeHtml(str) {
        if (typeof window !== 'undefined' && window.__semesteroUtils && window.__semesteroUtils.escapeHtml) {
            return window.__semesteroUtils.escapeHtml(str);
        }
        if (typeof global !== 'undefined') global.escapeHtml = escapeHtml;
        if (typeof window !== 'undefined') window.escapeHtml = escapeHtml;
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Enforce official Technion ME faculty curriculum elective lists (A/B/C/D/E/SPORTS/MALAG/mandatory)
    function reconcileFacultyCourseLists(plan, unassigned = null) {
        if (!global.PLANNER_CATALOG || !global.PLANNER_CATALOG.ALL_COURSES_MAP) return;
        const catalogMap = global.PLANNER_CATALOG.ALL_COURSES_MAP;
        const resolveCatMeta = (c) => {
            if (!c || !c.code) return null;
            const keys = getNormalizedCodes(c.code, c.altCode);
            for (let i = 0; i < keys.length; i++) {
                if (catalogMap[keys[i]]) return catalogMap[keys[i]];
            }
            return null;
        };
        const fixList = (c) => {
            if (!c || !c.code) return;
            const keys = getNormalizedCodes(c.code, c.altCode);
            const catMeta = resolveCatMeta(c);
            const isCreativeIntro = keys.includes('00350026') || keys.includes('035026') || keys.includes('35026');
            if (catMeta && !c.isTechnionWide) {
                if (isCreativeIntro) {
                    c.list = (c.name && c.name.includes('רשות')) ? 'E' : 'C';
                } else if (catMeta.list) {
                    c.list = catMeta.list;
                    if (catMeta.type) c.type = catMeta.type;
                } else if (catMeta.type === 'mandatory' || catMeta.type === 'final_project') {
                    delete c.list;
                    c.type = catMeta.type;
                }
            } else if (c.isTechnionWide) {
                const codeStr = String(c.code || '').replace(/^0+/, '');
                if (c.type === 'sports' || codeStr.startsWith('394')) c.list = 'SPORTS';
                else if (c.type === 'humanities' || codeStr.startsWith('324')) c.list = 'MALAG';
                else c.list = 'E';
            }
        };
        if (Array.isArray(plan)) {
            plan.forEach(sem => (sem && Array.isArray(sem.courses)) && sem.courses.forEach(fixList));
        }
        if (Array.isArray(unassigned)) {
            unassigned.forEach(fixList);
        }
    }

    // --------------------------------------------------------------------------
    // Degree Rules Engine
    // --------------------------------------------------------------------------
    function evaluateDegreeRules(plan) {
        let countA = 0;
        let countB = 0;
        let countC = 0;
        let countD = 0;
        let creditsBCD = 0;
        let totalElectiveCredits = 0;
        let totalDegreeCredits = 0;

        let countEnglishContent = 0;
        const countedEnglishCodes = new Set();
        const checkEnglishContent = (c) => {
            if (!c || !c.code) return;
            const normCodes = getNormalizedCodes(c.code, c.altCode);
            if (countedEnglishCodes.has(c.code)) return;

            let isEng = c.taughtInEnglish === true || c.isEnglish === true;
            // Language training courses (Mitkadmim A 324032 and Mitkadmim B 324033) officially count towards the 2 English courses requirement in Technion,
            // BUT ONLY IF the student actually studies/takes them (i.e. is NOT exempt from them)!
            // In Technion: an exemption (פטור) from language courses does NOT count as a studied English course.
            const isLanguageTraining = normCodes.some(code => code === '324033' || code === '03240033' || code === '324032' || code === '03240032');
            if (isLanguageTraining) {
                const exempt = isCourseExempt(c.code, c.altCode);
                if (!exempt) {
                    isEng = true;
                }
            }
            if (!isEng && global.gameState && global.gameState.englishContentCourses) {
                if (normCodes.some(code => global.gameState.englishContentCourses[code])) {
                    isEng = true;
                }
            }
            if (!isEng && global.gameState && global.gameState.courses) {
                normCodes.forEach(code => {
                    const st = global.gameState.courses[code];
                    if (st && (st.taughtInEnglish === true || st.isEnglish === true)) {
                        isEng = true;
                    }
                });
            }

            if (isEng) {
                countedEnglishCodes.add(c.code);
                countEnglishContent++;
            }
        };

        let countMalag = 0;
        let creditsMalag = 0;
        let countSport = 0;
        let hasScienceElective = false;
        let hasCapstone = false;
        const seenSpecialRoots = new Set();
        const clusterCounts = {};

        const isEnglishLangCourseCode = (codeVal) => {
            const clean = String(codeVal || '').replace(/^0+/, '');
            return clean === '324032' || clean === '324033';
        };

        const isMalagCourseObj = (c) => {
            if (!c) return false;
            const codeStr = String(c.code || '').replace(/^0+/, '');
            const nameStr = String(c.name || '');
            if (isEnglishLangCourseCode(codeStr) || isEnglishLangCourseCode(c.altCode)) return false;
            if (c.type === 'final_project') return false;
            return (c.list === 'MALAG' && c.type !== 'free') ||
                   c.type === 'malag' ||
                   c.type === 'humanities' ||
                   codeStr.startsWith('324') ||
                   nameStr.includes('מל"ג') ||
                   nameStr.includes('מלג');
        };

        const checkSpecialRequirements = (c) => {
            if (!c) return;
            const codeStr = String(c.code || '').replace(/^0+/, '');
            const altStr = String(c.altCode || '').replace(/^0+/, '');
            const canonicalRoot = altStr || (codeStr.length === 7 && codeStr.slice(2, 3) === '0' ? codeStr.slice(0, 2) + codeStr.slice(3) : codeStr);
            if (canonicalRoot) {
                if (seenSpecialRoots.has(canonicalRoot)) return;
                seenSpecialRoots.add(canonicalRoot);
            }

            const nameStr = String(c.name || '');
            const creds = Number(c.credits) || 0;

            // Malag / Humanities (dept 324 excluding English 324032/324033, list MALAG, type humanities, or name contains מל"ג)
            if (isMalagCourseObj(c)) {
                countMalag++;
                creditsMalag += creds;
            }

            // Sport / Physical Education (dept 394 or 0394, list SPORTS, type sports)
            if (c.list === 'SPORTS' || c.type === 'sports' || codeStr.startsWith('394') || nameStr.includes('ספורט') || nameStr.includes('חינוך גופני')) {
                countSport++;
            }

            // Science elective (125001 general chemistry, 114073 physics 3, 134058 biology, 124120, 124503)
            const scienceCodes = ['125001', '114073', '134058', '124120', '124503'];
            if (scienceCodes.includes(codeStr) || (altStr && scienceCodes.includes(altStr))) {
                hasScienceElective = true;
            }

            // Capstone / Final Project (034045, 035045, 00340379/034379, Formula Capstone 00340384/00340385, or title contains פרויקט גמר)
            if (codeStr === '34045' || codeStr === '35045' || codeStr === '34379' || codeStr === '340379' || codeStr === '34384' || codeStr === '340384' || codeStr === '34385' || codeStr === '340385' || nameStr.includes('פרויקט גמר') || nameStr.includes('פורמולה - פרויקט') || c.hasCapstone === true || c.type === 'final_project') {
                hasCapstone = true;
            }
        };

        plan.forEach(sem => {
            (sem.courses || []).forEach(c => {
                checkEnglishContent(c);
                checkSpecialRequirements(c);
                const creds = Number(c.credits) || 0;
                totalDegreeCredits += creds;

                const catItem = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP)
                    ? (global.PLANNER_CATALOG.ALL_COURSES_MAP[c.code] || (c.altCode && global.PLANNER_CATALOG.ALL_COURSES_MAP[c.altCode]))
                    : null;
                const clusterName = c.cluster || (catItem && catItem.cluster);
                if (clusterName && (c.list === 'A' || c.list === 'B')) {
                    clusterCounts[clusterName] = (clusterCounts[clusterName] || 0) + 1;
                }

                if (c.list === 'A') {
                    countA++;
                    totalElectiveCredits += creds;
                } else if (c.list === 'B') {
                    countB++;
                    creditsBCD += creds;
                    totalElectiveCredits += creds;
                } else if (c.list === 'C') {
                    countC++;
                    creditsBCD += creds;
                    totalElectiveCredits += creds;
                } else if (c.list === 'D') {
                    countD++;
                    creditsBCD += creds;
                    totalElectiveCredits += creds;
                } else if (c.list === 'E') {
                    if (!isMalagCourseObj(c) && !isEnglishLangCourseCode(c.code) && !isEnglishLangCourseCode(c.altCode)) {
                        totalElectiveCredits += creds;
                    }
                }
            });
        });

        getUnassigned().forEach(c => {
            checkEnglishContent(c);
            checkSpecialRequirements(c);
        });
        if (global.gameState && global.gameState.courses) {
            Object.values(global.gameState.courses).forEach(c => {
                if (isCourseCompleted(c.code, c.altCode)) {
                    checkEnglishContent(c);
                    checkSpecialRequirements(c);
                }
            });
        }

        // Atuda Tironut: gives 2.0 binary credits towards degree total and free electives
        const allPlanCourses = [];
        plan.forEach(sem => (sem.courses || []).forEach(c => allPlanCourses.push(c)));
        getUnassigned().forEach(c => allPlanCourses.push(c));
        if (global.gameState && global.gameState.courses) {
            Object.values(global.gameState.courses).forEach(c => {
                if (isCourseCompleted(c.code, c.altCode)) {
                    allPlanCourses.push(c);
                }
            });
        }
        const hasAtudaCardInPlan = allPlanCourses.some(c => {
            const name = (c.name || '').toLowerCase();
            return c.code === '00920001' || c.code === '920001' || name.includes('טירונות');
        });
        const atudaBonus = (isAtudaTironut && !hasAtudaCardInPlan) ? 2.0 : 0.0;
        totalDegreeCredits += atudaBonus;
        creditsMalag += atudaBonus;

        const requiredDegreeCredits = isReservistDeduction ? 155.5 : 157.5;
        const requiredElectiveCredits = 32.5;

        const ruleDegreeTotal_met = totalDegreeCredits >= requiredDegreeCredits;
        const ruleTotalElectives_met = totalElectiveCredits >= requiredElectiveCredits;
        const ruleBCD_met = creditsBCD >= 14.0;
        const ruleA_met = countA >= 1;
        const ruleB_met = countB >= 2;
        const ruleC_met = countC >= 2;
        const ruleD_met = countD >= 1;
        const ruleFacultyLists_met = ruleA_met && ruleB_met && ruleC_met && ruleD_met;
        const ruleEnglishContent_met = countEnglishContent >= 2;
        const ruleMalag_met = (creditsMalag + (isReservistDeduction ? 2.0 : 0)) >= 6.0;
        const ruleSport_met = countSport >= 2;
        const ruleScience_met = hasScienceElective === true;
        const ruleCapstone_met = hasCapstone === true;

        const clearanceRules = [
            { id: 'degreeTotal', name: 'סה״כ נק״ז לתואר', score: `<bdi dir="ltr">${totalDegreeCredits.toFixed(1)} / ${requiredDegreeCredits.toFixed(1)}</bdi> נק״ז`, isMet: ruleDegreeTotal_met, hint: `מינימום 157.5 נק״ז (${isReservistDeduction ? '155.5 למשרתי מילואים' : '155.5 למילואים'}${isAtudaTironut ? ' • כולל 2 נק״ז טירונות עתודאים' : ''})` },
            { id: 'totalElectives', name: 'נקודות בחירה פקולטיות', score: `<bdi dir="ltr">${totalElectiveCredits.toFixed(1)} / ${requiredElectiveCredits.toFixed(1)}</bdi> נק״ז`, isMet: ruleTotalElectives_met, hint: 'לפחות 32.5 נק״ז מרשימות הבחירה' },
            { id: 'creditsBCD', name: 'סל רשימות ב׳+ג׳+ד׳', score: `<bdi dir="ltr">${creditsBCD.toFixed(1)} / 14.0</bdi> נק״ז`, isMet: ruleBCD_met, hint: 'חובת עומק והתמחות הנדסית' },
            { id: 'facultyLists', name: 'חלוקת רשימות (א׳, ב׳, ג׳, ד׳)', score: `א׳: <bdi dir="ltr">${countA}/1</bdi> • ב׳: <bdi dir="ltr">${countB}/2</bdi> • ג׳: <bdi dir="ltr">${countC}/2</bdi> • ד׳: <bdi dir="ltr">${countD}/1</bdi>`, isMet: ruleFacultyLists_met, hint: '1 חישובי (א׳), 2 ליבה (ב׳), 2 יישומי (ג׳), 1 מדעיים כלליים/סמינר (ד׳)' },
            { id: 'englishContent', name: 'קורסים באנגלית (תוכן/מל״ג)', score: `<bdi dir="ltr">${countEnglishContent} / 2</bdi>`, isMet: ruleEnglishContent_met, hint: 'חובת הטכניון: 2 קורסים הנלמדים באנגלית' },
            { id: 'malag', name: 'קורסי מל״ג / מדעי הרוח', score: `<bdi dir="ltr">${creditsMalag.toFixed(1)} / 6.0</bdi> נק״ז`, isMet: ruleMalag_met, hint: 'בין 6.0 ל-10.0 נק״ז מל״ג (מילואים מקנה 2 נק״ז)' },
            { id: 'sport', name: 'חינוך גופני (ספורט)', score: `<bdi dir="ltr">${countSport} / 2</bdi> קורסים`, isMet: ruleSport_met, hint: '2 קורסי ספורט בינאריים ללא ציון מספרי' },
            { id: 'scienceCapstone', name: 'בחירה מדעית ופרויקט גמר', score: `מדעי: ${hasScienceElective ? '✅' : '⏳'} • פרויקט: ${hasCapstone ? '✅' : '⏳'}`, isMet: hasScienceElective && hasCapstone, hint: 'כימיה/ביולוגיה/פיזיקה 3 + פרויקט גמר' }
        ];

        const clearanceMetCount = clearanceRules.filter(r => r.isMet).length;
        const clearancePct = Math.round((clearanceMetCount / clearanceRules.length) * 100);
        const isClearanceReady = clearanceMetCount === clearanceRules.length;

        return {
            countA,
            countB,
            countC,
            countD,
            creditsBCD,
            totalElectiveCredits,
            totalDegreeCredits,
            requiredDegreeCredits,
            isReservistDeduction,
            countEnglishContent,
            countMalag,
            creditsMalag,
            countSport,
            hasScienceElective,
            hasCapstone,
            ruleEnglishContent_met,
            ruleA_met,
            ruleB_met,
            ruleC_met,
            ruleD_met,
            ruleBCD_met,
            ruleFacultyLists_met,
            ruleTotalElectives_met,
            ruleDegreeTotal_met,
            ruleMalag_met,
            ruleSport_met,
            ruleScience_met,
            ruleCapstone_met,
            clusterCounts,
            clearanceRules,
            clearanceMetCount,
            clearancePct,
            isClearanceReady
        };
    }

    // --------------------------------------------------------------------------
    // Technion Degree Audit & Graduation Clearance Modal
    // --------------------------------------------------------------------------
    function openGraduationClearanceModal() {
        const plan = getActivePlan();
        const rulesEval = evaluateDegreeRules(plan);

        let modal = document.getElementById('planner-graduation-clearance-modal');
        if (modal) modal.remove();

        modal = document.createElement('div');
        modal.id = 'planner-graduation-clearance-modal';
        modal.className = 'modal-backdrop active';
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(10, 15, 29, 0.88); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; z-index: 100050; padding: 16px;';

        const statusColor = rulesEval.isClearanceReady ? '#10b981' : '#38bdf8';
        const statusTitle = rulesEval.isClearanceReady 
            ? '🎓 זכאי לתואר בהנדסת מכונות B.Sc.!' 
            : `⏳ בתהליך השלמת התואר (${rulesEval.clearanceMetCount} מתוך 8 חובות)`;

        modal.innerHTML = `
            <div class="modal-card" style="background: #0f172a; border: 1px solid ${statusColor}; border-radius: 16px; padding: 24px; width: 100%; max-width: 620px; max-height: 90vh; overflow-y: auto; direction: rtl; box-shadow: 0 15px 40px rgba(0,0,0,0.8);">
                <div class="planner-modal-header" style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 12px; gap: 10px;">
                    <div>
                        <h2 style="margin: 0; font-size: 1.25rem; font-weight: 800; color: #f8fafc; display: flex; align-items: center; gap: 8px;">
                            <span>🎓</span>
                            <span>בדיקת זכאות לתואר וחובות סיום</span>
                        </h2>
                        <span style="font-size: 0.76rem; color: #94a3b8;">הפקולטה להנדסת מכונות • הטכניון מכון טכנולוגי לישראל</span>
                    </div>
                    <div class="planner-modal-header-actions" style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                        <button type="button" class="btn-close-clearance-modal" aria-label="סגור חלון" style="background: transparent; border: none; font-size: 1.4rem; color: #94a3b8; cursor: pointer; padding: 4px;">✕</button>
                    </div>
                </div>

                <!-- Clearance Gauge Card -->
                <div style="background: rgba(255,255,255,0.03); border: 1px solid ${rulesEval.isClearanceReady ? 'rgba(16, 185, 129, 0.4)' : 'rgba(56, 189, 248, 0.3)'}; border-radius: 12px; padding: 14px 18px; margin-bottom: 18px; display: flex; align-items: center; justify-content: space-between; gap: 14px;">
                    <div>
                        <div style="font-size: 1.05rem; font-weight: 800; color: ${statusColor}; margin-bottom: 4px;">${statusTitle}</div>
                        <div style="font-size: 0.8rem; color: #cbd5e1; line-height: 1.4;">
                            ${rulesEval.isClearanceReady 
                                ? 'כל דרישות הסף לתואר הושלמו כולל נק״ז, רשימות בחירה, אנגלית, מל״ג, ספורט ופרויקט גמר.' 
                                : `הושלמו ${rulesEval.clearanceMetCount} מתוך 8 חובות (${rulesEval.clearancePct}%). נותרו ${8 - rulesEval.clearanceMetCount} חובות לסיום התואר.`}
                        </div>
                    </div>
                    <div style="font-size: 1.6rem; font-weight: 900; color: ${statusColor}; background: rgba(0,0,0,0.3); border: 1px solid ${statusColor}; border-radius: 50%; width: 56px; height: 56px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
                        ${rulesEval.clearanceMetCount}/8
                    </div>
                </div>

                <!-- 8-Point Clearance Checklist -->
                <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 18px;">
                    ${rulesEval.clearanceRules.map(r => `
                        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 10px 14px; border-radius: 8px; background: ${r.isMet ? 'rgba(16, 185, 129, 0.08)' : 'rgba(255,255,255,0.02)'}; border: 1px solid ${r.isMet ? 'rgba(16, 185, 129, 0.3)' : 'rgba(255,255,255,0.06)'};">
                            <div style="flex: 1 1 180px; min-width: 0;">
                                <div style="display: flex; align-items: center; gap: 8px;">
                                    <span style="font-size: 0.95rem;">${r.isMet ? '✅' : '⏳'}</span>
                                    <strong style="font-size: 0.88rem; color: ${r.isMet ? '#f8fafc' : '#cbd5e1'};">${r.name}</strong>
                                </div>
                                <div style="font-size: 0.72rem; color: #94a3b8; margin-top: 2px; padding-right: 22px; line-height: 1.35;">${r.hint}</div>
                            </div>
                            <div style="font-size: 0.82rem; font-weight: 700; color: ${r.isMet ? '#34d399' : '#38bdf8'}; direction: rtl; text-align: left; ${r.id === 'facultyLists' ? 'white-space: normal; line-height: 1.35;' : 'white-space: nowrap; flex-shrink: 0;'}">
                                ${r.score}
                            </div>
                        </div>
                    `).join('')}
                </div>

                <!-- Specialization Track Breakdown (U-02) -->
                ${(() => {
                    const allClusters = [
                        'רובוטיקה ובקרה',
                        'אנרגיה וזורמים',
                        'תכן, חומרים וייצור',
                        'חישוב ואנליזה (FEM/CFD)',
                        'מכטרוניקה ואופטיקה'
                    ];
                    const counts = rulesEval.clusterCounts || {};
                    let topCluster = null;
                    let topCount = 0;
                    Object.entries(counts).forEach(([k, v]) => {
                        if (v > topCount) {
                            topCount = v;
                            topCluster = k;
                        }
                    });
                    const hasPrimaryConcentration = topCount >= 3;
                    return `
                        <div style="background: rgba(168, 85, 247, 0.06); border: 1px solid rgba(168, 85, 247, 0.28); border-radius: 12px; padding: 12px 14px; margin-bottom: 18px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
                                <strong style="font-size: 0.86rem; color: #e9d5ff;">🔬 התפלגות אשכולות התמחות (רשימות א׳ + ב׳)</strong>
                                <span style="font-size: 0.72rem; padding: 2px 8px; border-radius: 999px; background: ${hasPrimaryConcentration ? 'rgba(16,185,129,0.2)' : 'rgba(168,85,247,0.2)'}; color: ${hasPrimaryConcentration ? '#34d399' : '#d8b4fe'}; font-weight: 700;">
                                    ${hasPrimaryConcentration ? `✅ התמחות עומק: ${topCluster} (${topCount} קורסים)` : 'מומלץ: ≥3 קורסים באשכול התמחות מוביל'}
                                </span>
                            </div>
                            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px;">
                                ${allClusters.map(cl => {
                                    const cnt = counts[cl] || 0;
                                    const isPrimary = cnt >= 3;
                                    return `
                                        <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border-radius: 6px; background: ${cnt > 0 ? 'rgba(168,85,247,0.12)' : 'rgba(255,255,255,0.02)'}; border: 1px solid ${isPrimary ? '#34d399' : (cnt > 0 ? 'rgba(168,85,247,0.35)' : 'rgba(255,255,255,0.06)')}; font-size: 0.75rem;">
                                            <span style="color: ${cnt > 0 ? '#f8fafc' : '#94a3b8'}; font-weight: ${cnt > 0 ? '700' : '400'};">${cl}</span>
                                            <span style="font-weight: 800; color: ${isPrimary ? '#34d399' : (cnt > 0 ? '#d8b4fe' : '#64748b')};">${cnt} קורסים</span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    `;
                })()}

                <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
                    <button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('planner-graduation-clearance-modal')?.remove(); window.DegreePlanner.openExamDensityModal();" style="border-color: rgba(245, 158, 11, 0.45); color: #fbbf24; font-weight: 700; padding: 7px 14px; border-radius: 8px; background: rgba(245, 158, 11, 0.1); cursor: pointer;">
                        📅 פתח מנתח צפיפות מבחנים ופיצול מועד ב׳
                    </button>
                    <button type="button" class="btn btn-sm btn-primary btn-close-clearance-modal" style="background: #38bdf8; color: #082f49; font-weight: 800; padding: 8px 18px; border-radius: 8px; border: none; cursor: pointer;">
                        הבנתי, תודה
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        if (global.ModalHelp && typeof global.ModalHelp.setupTriggerForModal === 'function') {
            global.ModalHelp.setupTriggerForModal('planner-graduation-clearance-modal');
        }
        const closeModal = () => modal.remove();
        modal.querySelectorAll('.btn-close-clearance-modal').forEach(b => b.addEventListener('click', closeModal));
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });
    }

    // --------------------------------------------------------------------------
    // Exam Period Density & Strategic "Moed B Split" Analyzer (N-01)
    // --------------------------------------------------------------------------
    const DEFAULT_TECH_EXAM_DATES = {
        // Semester 3 (Winter 2026/2027)
        '01140052': { moedA: '2027-02-01', moedB: '2027-03-02' }, '114052': { moedA: '2027-02-01', moedB: '2027-03-02' },
        '01140075': { moedA: '2027-02-01', moedB: '2027-03-02' }, '114075': { moedA: '2027-02-01', moedB: '2027-03-02' },
        '00340035': { moedA: '2027-02-07', moedB: '2027-03-05' }, '034035': { moedA: '2027-02-07', moedB: '2027-03-05' },
        '00340056': { moedA: '2027-02-11', moedB: '2027-03-10' }, '034056': { moedA: '2027-02-11', moedB: '2027-03-10' },
        '00340053': { moedA: '2027-02-18', moedB: '2027-03-18' }, '034053': { moedA: '2027-02-18', moedB: '2027-03-18' },
        '01040228': { moedA: '2027-02-24', moedB: '2027-03-26' }, '104228': { moedA: '2027-02-24', moedB: '2027-03-26' },
        '00340043': { moedA: '2027-02-26', moedB: '2027-03-30' }, '034043': { moedA: '2027-02-26', moedB: '2027-03-30' },
        // Semester 4 (Spring 2027)
        '00340010': { moedA: '2027-07-04', moedB: '2027-08-05' }, '034010': { moedA: '2027-07-04', moedB: '2027-08-05' },
        '00340055': { moedA: '2027-07-06', moedB: '2027-08-10' }, '034055': { moedA: '2027-07-06', moedB: '2027-08-10' },
        '00340032': { moedA: '2027-07-11', moedB: '2027-08-15' }, '034032': { moedA: '2027-07-11', moedB: '2027-08-15' },
        '00340030': { moedA: '2027-07-15', moedB: '2027-08-19' }, '034030': { moedA: '2027-07-15', moedB: '2027-08-19' },
        '00340058': { moedA: '2027-07-18', moedB: '2027-08-22' }, '034058': { moedA: '2027-07-18', moedB: '2027-08-22' },
        // Semester 5
        '00340041': { moedA: '2028-02-06', moedB: '2028-03-08' }, '034041': { moedA: '2028-02-06', moedB: '2028-03-08' },
        '00340040': { moedA: '2028-02-08', moedB: '2028-03-12' }, '034040': { moedA: '2028-02-08', moedB: '2028-03-12' },
        '00340051': { moedA: '2028-02-13', moedB: '2028-03-16' }, '034051': { moedA: '2028-02-13', moedB: '2028-03-16' },
        '00340054': { moedA: '2028-02-18', moedB: '2028-03-21' }, '034054': { moedA: '2028-02-18', moedB: '2028-03-21' }
    };

    function parseExamDateObj(dateStr) {
        if (!dateStr) return null;
        const s = String(dateStr).trim();
        // Match YYYY-MM-DD (or YYYY/MM/DD)
        const isoMatch = s.match(/^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/);
        if (isoMatch) {
            return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 9, 0, 0);
        }
        // Match DD/MM/YYYY, DD.MM.YYYY, or DD-MM-YYYY (Technion SAP / CheeseFork format)
        const ilMatch = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
        if (ilMatch) {
            let yr = Number(ilMatch[3]);
            if (yr < 100) yr += 2000;
            return new Date(yr, Number(ilMatch[2]) - 1, Number(ilMatch[1]), 9, 0, 0);
        }
        const parsed = new Date(s);
        return isNaN(parsed.getTime()) ? null : parsed;
    }

    function formatHebrewDateShort(dateObj) {
        if (!dateObj || isNaN(dateObj.getTime())) return 'טרם פורסם';
        const days = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
        const d = String(dateObj.getDate()).padStart(2, '0');
        const m = String(dateObj.getMonth() + 1).padStart(2, '0');
        const y = dateObj.getFullYear();
        return `יום ${days[dateObj.getDay()]} ${d}/${m}/${y}`;
    }

    function getPlannedMoedBSplits() {
        if (global.gameState && Array.isArray(global.gameState.plannedMoedBSplits)) {
            return global.gameState.plannedMoedBSplits;
        }
        try {
            const raw = localStorage.getItem('ast_planned_moed_b_splits');
            return raw ? JSON.parse(raw) : [];
        } catch (_) {
            return [];
        }
    }

    function togglePlannedMoedBSplit(courseCode) {
        const norm = String(courseCode || '').trim();
        if (!norm) return;
        const current = getPlannedMoedBSplits();
        const idx = current.indexOf(norm);
        if (idx >= 0) {
            current.splice(idx, 1);
        } else {
            current.push(norm);
        }
        if (global.gameState) {
            global.gameState.plannedMoedBSplits = current;
            if (typeof global.saveState === 'function') global.saveState();
        }
        try {
            localStorage.setItem('ast_planned_moed_b_splits', JSON.stringify(current));
        } catch (_) {}
    }

    function analyzeSemesterExamDensity(semNum) {
        const plan = getActivePlan();
        const activeSemNum = Number(semNum) || (global.gameState && Number(global.gameState.currentActiveSemester)) || 3;
        const semObj = plan.find(s => Number(s.semester) === activeSemNum) || plan[2] || plan[0];
        if (!semObj) return null;

        const splits = getPlannedMoedBSplits();
        const examCourses = [];
        const seenExamCourseRoots = new Set();

        (semObj.courses || []).forEach((c, idx) => {
            if (c.type === 'sports' || c.list === 'SPORTS' || Number(c.credits) === 0) return;
            const cKeys = getNormalizedCodes(c.code, c.altCode);
            const canonicalRoot = (cKeys[0] || String(c.code || '')).replace(/^0+/, '');
            if (canonicalRoot && seenExamCourseRoots.has(canonicalRoot)) return;
            if (canonicalRoot) seenExamCourseRoots.add(canonicalRoot);
            let moedAStr = c.moedA || c.examDateA || '';
            let moedBStr = c.moedB || c.examDateB || '';

            if (global.gameState && global.gameState.courses) {
                for (const k of cKeys) {
                    const gc = global.gameState.courses[k];
                    if (gc) {
                        if (!moedAStr && (gc.moedA || gc.examDateA || gc.examDate)) moedAStr = gc.moedA || gc.examDateA || gc.examDate;
                        if (!moedBStr && (gc.moedB || gc.examDateB)) moedBStr = gc.moedB || gc.examDateB;
                    }
                }
            }
            if ((!moedAStr || !moedBStr) && global.CHEESEFORK_DB && Array.isArray(global.CHEESEFORK_DB)) {
                const cf = global.CHEESEFORK_DB.find(x => cKeys.includes(String(x.rawNum || x.code6 || x.code)));
                if (cf) {
                    if (!moedAStr && cf.moedA) moedAStr = cf.moedA;
                    if (!moedBStr && cf.moedB) moedBStr = cf.moedB;
                }
            }
            for (const k of cKeys) {
                if (DEFAULT_TECH_EXAM_DATES[k]) {
                    if (!moedAStr) moedAStr = DEFAULT_TECH_EXAM_DATES[k].moedA;
                    if (!moedBStr) moedBStr = DEFAULT_TECH_EXAM_DATES[k].moedB;
                }
            }

            // Synthesize deterministic dates for future semesters if still empty so the student can always simulate gaps
            let moedADate = parseExamDateObj(moedAStr);
            let moedBDate = parseExamDateObj(moedBStr);
            if (!moedADate) {
                const baseYear = 2026 + Math.floor(activeSemNum / 2);
                const baseMonth = global.semesterTerm(activeSemNum) === 'winter' ? 1 : 6; // Feb or July
                moedADate = new Date(baseYear, baseMonth, 4 + idx * 4, 9, 0, 0);
            }
            if (!moedBDate) {
                moedBDate = new Date(moedADate.getTime() + 28 * 24 * 60 * 60 * 1000);
            }

            const isSplitToB = splits.includes(c.code) || (c.altCode && splits.includes(c.altCode));
            const wl = calculateCourseWorkload(c);
            const bInfo = (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getBottleneckInfo === 'function')
                ? global.PLANNER_CATALOG.getBottleneckInfo(c.code)
                : null;

            examCourses.push({
                code: c.code,
                altCode: c.altCode || c.code,
                name: c.name,
                credits: Number(c.credits) || 3.0,
                workload: wl.score,
                bottleneckCount: bInfo ? bInfo.transitiveUnlockCount : 0,
                moedADate,
                moedBDate,
                activeDate: isSplitToB ? moedBDate : moedADate,
                isSplitToB
            });
        });

        // Sort active timeline (Moed A for non-split, Moed B for split)
        const moedAList = examCourses.filter(e => !e.isSplitToB).sort((a, b) => a.moedADate - b.moedADate);
        const moedBList = examCourses.filter(e => e.isSplitToB).sort((a, b) => a.moedBDate - b.moedBDate);

        const computeGaps = (list, dateField) => {
            return list.map((item, i) => {
                if (i === 0) return { ...item, netStudyDays: null, gapStatus: 'first' };
                const prevDate = list[i - 1][dateField];
                const currDate = item[dateField];
                const diffDays = Math.max(0, Math.round((currDate - prevDate) / (1000 * 60 * 60 * 24)) - 1);
                let gapStatus = 'safe';
                if (diffDays < 3) gapStatus = 'danger';
                else if (diffDays <= 4) gapStatus = 'warning';
                return { ...item, netStudyDays: diffDays, gapStatus, prevCourseName: list[i - 1].name };
            });
        };

        const analyzedMoedA = computeGaps(moedAList, 'moedADate');
        const analyzedMoedB = computeGaps(moedBList, 'moedBDate');
        const collisions = analyzedMoedA.filter(x => x.gapStatus === 'danger');

        // Strategic Moed B Split Recommendation: find which course in a tight cluster gives the highest relief when deferred to Moed B
        let recommendedSplit = null;
        if (collisions.length > 0) {
            const firstCollisionIdx = analyzedMoedA.findIndex(x => x.gapStatus === 'danger');
            const pair = [analyzedMoedA[firstCollisionIdx - 1], analyzedMoedA[firstCollisionIdx]].filter(Boolean);
            // Prefer splitting the course with fewer downstream bottlenecks (so we don't risk delaying critical prerequisites), or lower credits
            pair.sort((a, b) => (a.bottleneckCount - b.bottleneckCount) || (a.credits - b.credits));
            const bestCandidate = pair[0];
            if (bestCandidate) {
                recommendedSplit = {
                    course: bestCandidate,
                    reason: `דחיית "${bestCandidate.name}" למועד ב׳ (${formatHebrewDateShort(bestCandidate.moedBDate)}) פותרת את הצפיפות הקריטית (${analyzedMoedA[firstCollisionIdx].netStudyDays} ימי למידה נטו) ומגדילה את מרווח הלמידה במועד א׳, תוך שמירה על קורסי החסימה הקריטיים במועד א׳.`
                };
            }
        }

        return {
            semester: activeSemNum,
            semesterTitle: semesterTitle(semObj),
            allExams: examCourses,
            moedA: analyzedMoedA,
            moedB: analyzedMoedB,
            collisionsCount: collisions.length,
            recommendedSplit
        };
    }

    // Titles saved in a plan (and in the catalogs) still say "סמסטר ג׳", so only a summer keeps its saved title.
    function semesterTitle(sem) {
        const isSummer = sem.isSummer === true || sem.type === 'summer';
        return isSummer ? (sem.title || `סמסטר קיץ ${sem.yearLabel || ''}`.trim()) : global.semesterName(sem.semester);
    }

    function openExamDensityModal(defaultSemNum) {
        const plan = getActivePlan();
        const activeSem = Number(defaultSemNum) || (global.gameState && Number(global.gameState.currentActiveSemester)) || 3;
        const analysis = analyzeSemesterExamDensity(activeSem);
        if (!analysis) return;

        let modal = document.getElementById('planner-exam-density-modal');
        if (modal) modal.remove();

        modal = document.createElement('div');
        modal.id = 'planner-exam-density-modal';
        modal.className = 'modal-backdrop active';
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(10, 15, 29, 0.9); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; z-index: 100060; padding: 16px;';

        const semOptionsHtml = plan.map(s => `<option value="${s.semester}" ${Number(s.semester) === analysis.semester ? 'selected' : ''}>${escapeHtml(semesterTitle(s))} (${(s.courses || []).length} קורסים)</option>`).join('');

        const renderExamRow = (item, isMoedBView) => {
            const dateStr = formatHebrewDateShort(isMoedBView ? item.moedBDate : item.moedADate);
            let gapBadge = '<span style="font-size:0.74rem; background:rgba(56,189,248,0.15); color:#38bdf8; padding:2px 8px; border-radius:6px; font-weight:700;">🏁 מבחן ראשון בסבב</span>';
            if (item.netStudyDays !== null) {
                const bg = item.gapStatus === 'danger' ? 'rgba(239,68,68,0.2)' : (item.gapStatus === 'warning' ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)');
                const col = item.gapStatus === 'danger' ? '#f87171' : (item.gapStatus === 'warning' ? '#fbbf24' : '#34d399');
                const icon = item.gapStatus === 'danger' ? '🔴 צפיפות חריגה:' : (item.gapStatus === 'warning' ? '🟡 מרווח בינוני:' : '🟢 מרווח נוח:');
                gapBadge = `<span style="font-size:0.74rem; background:${bg}; color:${col}; border:1px solid ${col}55; padding:2px 8px; border-radius:6px; font-weight:700;">${icon} ${item.netStudyDays} ימי למידה נטו</span>`;
            }

            return `
                <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; padding:10px 14px; border-radius:10px; background:rgba(255,255,255,0.03); border:1px solid ${item.gapStatus === 'danger' ? 'rgba(239,68,68,0.45)' : 'rgba(255,255,255,0.08)'};">
                    <div>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                            <strong style="color:#f8fafc; font-size:0.9rem;">${escapeHtml(item.name)}</strong>
                            <span style="font-size:0.72rem; color:#94a3b8; font-family:monospace;">(${escapeHtml(item.altCode)}) • ${item.credits} נק״ז</span>
                            ${item.bottleneckCount >= 3 ? `<span style="font-size:0.68rem; background:rgba(245,158,11,0.18); color:#fcd34d; padding:1px 6px; border-radius:4px; font-weight:700;">🔥 חוסם ${item.bottleneckCount} קורסים</span>` : ''}
                        </div>
                        <div style="font-size:0.76rem; color:#cbd5e1; margin-top:4px; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                            <span>📅 ${isMoedBView ? 'מועד ב׳' : 'מועד א׳'}: <strong>${dateStr}</strong></span>
                            <span style="color:#94a3b8;">(${isMoedBView ? `מועד א׳ המקורי: ${formatHebrewDateShort(item.moedADate)}` : `מועד ב׳: ${formatHebrewDateShort(item.moedBDate)}`})</span>
                        </div>
                    </div>
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        ${gapBadge}
                        <button type="button" class="btn-toggle-moedb-split" data-code="${escapeHtml(item.code)}" style="font-size:0.74rem; font-weight:700; padding:5px 10px; border-radius:6px; cursor:pointer; border:1px solid ${item.isSplitToB ? '#38bdf8' : 'rgba(245,158,11,0.5)'}; background:${item.isSplitToB ? 'rgba(56,189,248,0.18)' : 'rgba(245,158,11,0.14)'}; color:${item.isSplitToB ? '#38bdf8' : '#fbbf24'};">
                            ${item.isSplitToB ? '↩️ החזר למועד א׳' : '✂️ פצל למועד ב׳'}
                        </button>
                    </div>
                </div>
            `;
        };

        modal.innerHTML = `
            <div class="modal-card" style="background:#0f172a; border:1px solid #f59e0b; border-radius:16px; padding:24px; width:100%; max-width:720px; max-height:90vh; overflow-y:auto; direction:rtl; box-shadow:0 15px 40px rgba(0,0,0,0.85);">
                <div class="planner-modal-header" style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px; border-bottom:1px solid rgba(255,255,255,0.08); padding-bottom:12px; gap:10px; flex-wrap:wrap;">
                    <div>
                        <h2 style="margin:0; font-size:1.22rem; font-weight:800; color:#f8fafc; display:flex; align-items:center; gap:8px;">
                            <span>📅</span>
                            <span>מנתח צפיפות תקופת מבחנים ואסטרטגיית פיצול מועדי ב׳</span>
                        </h2>
                        <span style="font-size:0.76rem; color:#94a3b8;">חישוב ימי למידה נטו בין בחינות עוקבות, איתור התנגשויות (&lt;3 ימים), וסימולציית פיצול יזום למועד ב׳</span>
                    </div>
                    <div class="planner-modal-header-actions" style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
                        <select id="exam-density-sem-select" aria-label="בחר סמסטר לניתוח מבחנים" style="background:#1e293b; color:#f8fafc; border:1px solid rgba(255,255,255,0.15); border-radius:8px; padding:5px 10px; font-size:0.8rem; font-weight:700;">
                            ${semOptionsHtml}
                        </select>
                        <button type="button" class="btn-close-exam-density" aria-label="סגור חלון" style="background:transparent; border:none; font-size:1.4rem; color:#94a3b8; cursor:pointer; padding:4px;">✕</button>
                    </div>
                </div>

                <!-- Summary & Strategic Recommendation Banner -->
                <div style="background:${analysis.collisionsCount > 0 ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)'}; border:1px solid ${analysis.collisionsCount > 0 ? 'rgba(239,68,68,0.4)' : 'rgba(16,185,129,0.4)'}; border-radius:12px; padding:14px; margin-bottom:16px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
                        <strong style="font-size:0.95rem; color:${analysis.collisionsCount > 0 ? '#fca5a5' : '#34d399'};">
                            ${analysis.collisionsCount > 0 ? `⚠️ זוהו ${analysis.collisionsCount} צפיפויות קריטיות (פחות מ-3 ימי למידה נטו) במועד א׳!` : '✅ לוח מבחני מועד א׳ מאוזן — לכל המבחנים לפחות 3 ימי למידה נטו!'}
                        </strong>
                        <span style="font-size:0.75rem; color:#cbd5e1;">מועד א׳: ${analysis.moedA.length} בחינות • פוצלו למועד ב׳: ${analysis.moedB.length} בחינות</span>
                    </div>
                    ${analysis.recommendedSplit ? `
                        <div style="font-size:0.8rem; color:#fde68a; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.3); border-radius:8px; padding:8px 12px; margin-top:8px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                            <div style="flex:1;">💡 <strong>המלצת אלגוריתם:</strong> ${analysis.recommendedSplit.reason}</div>
                            <button type="button" class="btn-toggle-moedb-split" data-code="${escapeHtml(analysis.recommendedSplit.course.code)}" style="background:#f59e0b; color:#0f172a; border:none; border-radius:6px; padding:5px 12px; font-size:0.76rem; font-weight:800; cursor:pointer; white-space:nowrap;">
                                ⚡ החל פיצול מומלץ
                            </button>
                        </div>
                    ` : ''}
                </div>

                <!-- Moed A Timeline -->
                <div style="margin-bottom:16px;">
                    <h3 style="font-size:0.88rem; color:#38bdf8; margin:0 0 8px 0;">📌 ציר זמן מועדי א׳ (${analysis.moedA.length} מבחנים פעילים):</h3>
                    <div style="display:flex; flex-direction:column; gap:8px;">
                        ${analysis.moedA.length > 0 ? analysis.moedA.map(item => renderExamRow(item, false)).join('') : '<div style="color:#94a3b8; font-size:0.8rem; padding:10px;">כל המבחנים בסמסטר זה פוצלו למועד ב׳.</div>'}
                    </div>
                </div>

                <!-- Split to Moed B Timeline -->
                ${analysis.moedB.length > 0 ? `
                    <div style="margin-bottom:16px;">
                        <h3 style="font-size:0.88rem; color:#fbbf24; margin:0 0 8px 0;">✂️ מבחנים שפוצלו יזום למועד ב׳ (${analysis.moedB.length}):</h3>
                        <div style="display:flex; flex-direction:column; gap:8px;">
                            ${analysis.moedB.map(item => renderExamRow(item, true)).join('')}
                        </div>
                    </div>
                ` : ''}

                <!-- Reserve Duty Moed C Rights Note -->
                <div style="font-size:0.75rem; color:#94a3b8; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.07); border-radius:8px; padding:10px 12px; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
                    <span>🎖️ <strong>זכויות משרתי מילואים (מתווה הטכניון):</strong> זכאות למועד מיוחד (מועד ג׳) לכל קורס שבו בוצעו מילואים סמוך לבחינה או שנמנע מרווח של 4 ימי למידה.</span>
                    <button type="button" class="btn-close-exam-density" style="background:#38bdf8; color:#082f49; font-weight:800; padding:6px 16px; border-radius:8px; border:none; cursor:pointer;">סגור</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        if (global.ModalHelp && typeof global.ModalHelp.setupTriggerForModal === 'function') {
            global.ModalHelp.setupTriggerForModal('planner-exam-density-modal');
        }
        const closeModal = () => modal.remove();
        modal.querySelectorAll('.btn-close-exam-density').forEach(b => b.addEventListener('click', closeModal));
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });

        const semSel = modal.querySelector('#exam-density-sem-select');
        if (semSel) {
            semSel.addEventListener('change', () => {
                openExamDensityModal(Number(semSel.value));
            });
        }

        modal.querySelectorAll('.btn-toggle-moedb-split').forEach(btn => {
            btn.addEventListener('click', () => {
                const cCode = btn.getAttribute('data-code');
                togglePlannedMoedBSplit(cCode);
                openExamDensityModal(analysis.semester);
            });
        });
    }

    global.DegreePlanner = global.DegreePlanner || {};
    global.DegreePlanner.openGraduationClearanceModal = openGraduationClearanceModal;
    global.DegreePlanner.openGraduationAuditModal = openGraduationClearanceModal;
    global.DegreePlanner.openExamDensityModal = openExamDensityModal;
    global.DegreePlanner.analyzeSemesterExamDensity = analyzeSemesterExamDensity;
    global.openExamDensityModal = openExamDensityModal;

    // --------------------------------------------------------------------------
    // Rendering Sub-systems
    // --------------------------------------------------------------------------
    // --------------------------------------------------------------------------
    // Technion Sports Club & Schedule Conflict Selector Modal
    // --------------------------------------------------------------------------
    function openSportClubSelectorModal(courseCode, semNum) {
        const plan = getActivePlan();
        const sem = plan.find(s => s.semester === semNum);
        if (!sem) return;
        const courseInSem = sem.courses.find(c => c.code === courseCode || c.altCode === courseCode);
        if (!courseInSem) return;

        const sportsList = (window.PLANNER_CATALOG && window.PLANNER_CATALOG.ELECTIVE_CATALOG && window.PLANNER_CATALOG.ELECTIVE_CATALOG.SPORTS) || [];
        const catCourse = sportsList.find(c => c.code === courseCode || c.altCode === courseCode)
            || (window.PLANNER_CATALOG && window.PLANNER_CATALOG.ALL_COURSES_MAP && (window.PLANNER_CATALOG.ALL_COURSES_MAP[courseCode] || window.PLANNER_CATALOG.ALL_COURSES_MAP[String(courseCode).replace(/^0+/, '')]))
            || courseInSem;

        const clubs = (catCourse && catCourse.clubs) || [];

        let modal = document.getElementById('planner-sport-club-modal');
        if (modal) modal.remove();

        modal = document.createElement('div');
        modal.id = 'planner-sport-club-modal';
        modal.className = 'modal-backdrop active';
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(10, 15, 29, 0.88); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; z-index: 100050; padding: 16px;';

        const clubsWithStatus = clubs.map(club => {
            const conflict = (window.PLANNER_CATALOG && typeof window.PLANNER_CATALOG.checkMeetingConflict === 'function')
                ? window.PLANNER_CATALOG.checkMeetingConflict({ ...club, courseCode: courseCode }, sem.courses)
                : { hasConflict: false };
            const isSelected = (courseInSem.selectedClubId && courseInSem.selectedClubId === club.id)
                || (courseInSem.selectedClub && (courseInSem.selectedClub === club.name || courseInSem.name.includes(club.name)));
            return { club, conflict, isSelected };
        });

        const renderedClubsHtml = clubsWithStatus.length === 0 
            ? `<div style="text-align: center; color: #94a3b8; padding: 20px;">אין חוגים ספציפיים מוגדרים לקורס זה. הרישום מתבצע ישירות בפורטל הטכניון.</div>`
            : clubsWithStatus.map(({ club, conflict, isSelected }) => {
                let conflictBadgeHtml = '';
                if (conflict.hasConflict && conflict.isDefinite) {
                    conflictBadgeHtml = `<div class="club-conflict-badge conflict-busy">⚠️ התנגשות ודאית: חופף ל-${escapeHtml(conflict.conflictingCourse)} ${escapeHtml(conflict.conflictingSlot || '')} (${escapeHtml(conflict.conflictingTime)})</div>`;
                } else if (conflict.hasConflict && !conflict.isDefinite) {
                    conflictBadgeHtml = `<div class="club-conflict-badge conflict-warning">🟡 חפיפה אפשרית: ${escapeHtml(conflict.conflictingCourse)} ${escapeHtml(conflict.conflictingSlot || '')} (${escapeHtml(conflict.note || 'קיימת קבוצה חלופית')})</div>`;
                } else {
                    conflictBadgeHtml = `<div class="club-conflict-badge conflict-free">🟢 פנוי במערכת השעות (ללא התנגשויות)</div>`;
                }

                return `
                    <div class="sport-club-card ${isSelected ? 'is-selected-card' : ''}" data-club-id="${escapeHtml(club.id)}">
                        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                            <div style="font-size: 0.95rem; font-weight: 700; color: #f8fafc;">
                                🏃 ${escapeHtml(club.name)}
                            </div>
                            ${isSelected ? '<span style="font-size: 0.72rem; color: #34d399; font-weight: 700; background: rgba(52, 211, 153, 0.15); border: 1px solid #34d399; padding: 2px 8px; border-radius: 10px;">משובץ כעת ✓</span>' : ''}
                        </div>
                        <div style="margin-top: 6px; font-size: 0.82rem; color: #cbd5e1; display: flex; flex-direction: column; gap: 3px;">
                            <div>📅 <strong>מועד:</strong> יום ${escapeHtml(club.day)} • 🕒 ${escapeHtml(club.time)}</div>
                            <div>📍 <strong>מיקום:</strong> ${escapeHtml(club.room || 'מרכז הספורט הטכניוני')}</div>
                            ${club.note ? `<div style="font-size: 0.75rem; color: #94a3b8;">ℹ️ ${escapeHtml(club.note)}</div>` : ''}
                        </div>
                        <div style="margin-top: 8px;">
                            ${conflictBadgeHtml}
                        </div>
                        <div style="margin-top: 10px; display: flex; gap: 8px; justify-content: flex-end;">
                            <button type="button" class="btn-choose-club ${isSelected ? 'btn-selected' : ''}" 
                                    data-club-id="${escapeHtml(club.id)}"
                                    data-code="${escapeHtml(courseCode)}" 
                                    data-sem="${semNum}">
                                ${isSelected ? '✓ חוג זה משובץ' : 'בחר חוג וסנכרן לתכנון'}
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

        modal.innerHTML = `
            <div class="modal-card" style="background: #0f172a; border: 1px solid #22c55e; border-radius: 16px; padding: 24px; width: 100%; max-width: 620px; max-height: 90vh; overflow-y: auto; direction: rtl; box-shadow: 0 15px 40px rgba(0,0,0,0.8);">
                <div class="planner-modal-header" style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 12px; margin-bottom: 16px;">
                    <div>
                        <div style="font-size: 1.15rem; font-weight: 800; color: #4ade80; display: flex; align-items: center; gap: 8px;">
                            🏃 בחירת חוג ומועד - ${escapeHtml(catCourse.name || courseInSem.name)}
                        </div>
                        <div style="font-size: 0.78rem; color: #94a3b8; margin-top: 4px;">
                            קוד קורס: ${escapeHtml(courseCode)} • סמסטר מתוכנן: ${semNum}
                        </div>
                    </div>
                    <div class="planner-modal-header-actions" style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                        <button type="button" id="btn-close-sport-modal" style="background: none; border: none; font-size: 1.4rem; color: #94a3b8; cursor: pointer; padding: 4px 8px;">✕</button>
                    </div>
                </div>

                <div style="background: rgba(34, 197, 94, 0.08); border: 1px solid rgba(34, 197, 94, 0.25); border-radius: 8px; padding: 10px 12px; margin-bottom: 16px; font-size: 0.8rem; color: #bbf7d0; line-height: 1.4;">
                    ⚠️ <strong>חובת נוכחות במועד קבוע:</strong><br>
                    בניגוד לקורסים עיוניים (בהם ניתן להגיע להרצאות או תרגולים מקבילים), רישום לקורס חינוך גופני או מל״ג מחייב הגעה לקבוצה ולשעות שבחרתם. המערכת בודקת באופן אוטומטי חפיפות עם יתר הקורסים המשובצים בסמסטר ${semNum}.
                </div>

                <div style="display: flex; flex-direction: column; gap: 12px; margin-bottom: 20px;">
                    ${renderedClubsHtml}
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 14px; flex-wrap: wrap;">
                    <button type="button" id="btn-open-timetable-from-sport" class="btn-club-timetable-link" title="פתח את מערכת השעות המלאה לבדיקת שיבוץ">
                        🕒 פתח במערכת השעות (Timetable Studio)
                    </button>
                    <button type="button" id="btn-close-sport-modal-footer" style="background: #334155; color: #f8fafc; border: none; padding: 8px 16px; border-radius: 8px; cursor: pointer; font-size: 0.85rem; font-weight: 600;">
                        סגור
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        if (global.ModalHelp && typeof global.ModalHelp.setupTriggerForModal === 'function') {
            global.ModalHelp.setupTriggerForModal('planner-sport-club-modal');
        }
        const closeModal = () => modal.remove();
        const closeBtn1 = modal.querySelector('#btn-close-sport-modal');
        if (closeBtn1) closeBtn1.onclick = closeModal;
        const closeBtn2 = modal.querySelector('#btn-close-sport-modal-footer');
        if (closeBtn2) closeBtn2.onclick = closeModal;
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });

        const ttBtn = modal.querySelector('#btn-open-timetable-from-sport');
        if (ttBtn) {
            ttBtn.onclick = () => {
                closeModal();
                if (window.TimetableGenerator && typeof window.TimetableGenerator.open === 'function') {
                    window.TimetableGenerator.open();
                } else if (window.TimetableStudio && typeof window.TimetableStudio.open === 'function') {
                    window.TimetableStudio.open();
                }
            };
        }

        modal.querySelectorAll('.btn-choose-club').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                const clubId = btn.getAttribute('data-club-id');
                const chosenClub = clubs.find(c => c.id === clubId);
                if (!chosenClub) return;

                courseInSem.selectedClub = chosenClub.name;
                courseInSem.selectedClubId = chosenClub.id;
                courseInSem.scheduleSlot = {
                    day: chosenClub.day,
                    time: chosenClub.time,
                    dayIndex: chosenClub.dayIndex,
                    startTime: chosenClub.startTime,
                    endTime: chosenClub.endTime,
                    room: chosenClub.room
                };
                courseInSem.name = `חינוך גופני - ${chosenClub.name}`;

                saveCustomPlan();

                try {
                    const anchorsKey = getScopedTimetableAnchorsKey();
                    const stored = localStorage.getItem(anchorsKey);
                    const anchors = stored ? JSON.parse(stored) : {};
                    const cleanCode = String(courseCode).replace(/^0+/, '');
                    const slotKey = `${courseCode}_sport`;
                    anchors[slotKey] = {
                        slotKey: slotKey,
                        courseCode: courseCode,
                        courseName: courseInSem.name,
                        slotType: 'sport',
                        groupId: chosenClub.groupId || '11',
                        sportName: chosenClub.name,
                        dayIndex: chosenClub.dayIndex,
                        startTime: chosenClub.startTime,
                        endTime: chosenClub.endTime,
                        room: chosenClub.room,
                        isFixed: true
                    };
                    anchors[`${cleanCode}_sport`] = anchors[slotKey];
                    localStorage.setItem(anchorsKey, JSON.stringify(anchors));
                } catch (err) {
                    console.warn('[Planner] Failed to save sport anchor:', err);
                }

                saveCustomPlan();
                renderDegreePlanner();
                if (typeof global.saveState === 'function') global.saveState();
                if (typeof global.renderUI === 'function') global.renderUI();

                closeModal();

                if (typeof window.showToast === 'function') {
                    window.showToast(`חוג "${chosenClub.name}" (${chosenClub.day} ${chosenClub.time}) שובץ בהצלחה לסמסטר ${semNum}!`);
                }
            };
        });
    }

    function renderDegreePlanner() {
        initPlannerState();
        if (!global.PLANNER_CATALOG) return;

        requestAnimationFrame(() => {
            const plan = getActivePlan();
            const courseSemMap = buildCourseSemesterMap(plan);
            const rulesEval = evaluateDegreeRules(plan);

            renderHeaderStats(rulesEval);
            renderWhatIfBanner();
            renderSemesterColumns(plan, courseSemMap);
            renderRulesCard(rulesEval);
            renderAddElectivesSection(plan, courseSemMap);
            bindDelegatedPlannerEvents();
        });
    }

    
    // --------------------------------------------------------------------------
    // What-If Degree GPA Simulator Engine
    // --------------------------------------------------------------------------
    function calculateWhatIfGPA() {
        let realWeightedSum = 0;
        let realGradedCredits = 0;

        if (global.gameState && global.gameState.courses) {
            Object.values(global.gameState.courses).forEach(c => {
                if (!c) return;
                const cr = Number(c.credits) || 0;
                const hasNumeric = (c.grade !== undefined && c.grade !== null && c.grade !== '' && !isNaN(Number(c.grade)) && Number(c.grade) >= 55);
                const isBinary = !hasNumeric && (c.isBinaryPass === true || c.grade === 'עובר' || c.grade === 'PASS');
                if (c.status === 'mastered' && hasNumeric && !isBinary) {
                    realWeightedSum += Number(c.grade) * cr;
                    realGradedCredits += cr;
                }
            });
        }

        const realGpa = realGradedCredits > 0 ? (realWeightedSum / realGradedCredits) : 0;

        let whatIfWeightedSum = 0;
        let whatIfCredits = 0;

        const plan = getActivePlan();
        plan.forEach(sem => {
            (sem.courses || []).forEach(c => {
                if (isCourseCompleted(c.code, c.altCode)) return;
                if (c.type === 'sports' || (c.name && c.name.includes('חינוך גופני')) || c.isBinaryPass) return;

                const cr = Number(c.credits) || 0;
                const grade = (whatIfGrades[c.code] !== undefined) ? Number(whatIfGrades[c.code]) : defaultWhatIfGrade;
                whatIfWeightedSum += grade * cr;
                whatIfCredits += cr;
            });
        });

        const totalGraded = realGradedCredits + whatIfCredits;
        const projectedGpa = totalGraded > 0 ? ((realWeightedSum + whatIfWeightedSum) / totalGraded) : realGpa;

        return {
            realGpa,
            realGradedCredits,
            whatIfCredits,
            projectedGpa
        };
    }

    function renderWhatIfBanner() {
        const bannerEl = document.getElementById('planner-whatif-container');
        if (!bannerEl) return;
        if (!isWhatIfMode) {
            bannerEl.style.display = 'none';
            bannerEl.innerHTML = '';
            return;
        }

        const stats = calculateWhatIfGPA();
        bannerEl.style.display = 'flex';
        bannerEl.className = 'planner-whatif-banner';
        bannerEl.innerHTML = `
            <div class="whatif-stats-cluster">
                <div class="whatif-stat-box">
                    <span class="whatif-stat-label">ממוצע קיים (הושלם)</span>
                    <span class="whatif-stat-val">${stats.realGpa.toFixed(2)}</span>
                </div>
                <div class="whatif-stat-box">
                    <span class="whatif-stat-label">נק״ז מדורג קיים</span>
                    <span class="whatif-stat-val">${stats.realGradedCredits.toFixed(1)}</span>
                </div>
                <div class="whatif-stat-box">
                    <span class="whatif-stat-label">נק״ז מתוכנן בסימולציה</span>
                    <span class="whatif-stat-val">${stats.whatIfCredits.toFixed(1)}</span>
                </div>
                <div class="whatif-stat-box" style="border-right: 2px solid rgba(234, 179, 8, 0.4); padding-right: 14px;">
                    <span class="whatif-stat-label" style="color: #fde047;">🎯 ממוצע סיום תואר צפוי</span>
                    <span class="whatif-stat-val highlight">${stats.projectedGpa.toFixed(2)}</span>
                </div>
            </div>
            <div class="whatif-controls">
                <span style="font-size: 0.72rem; color: #94a3b8;">הגדרה גורפת:</span>
                <button type="button" class="btn-whatif-preset" data-preset="80">80</button>
                <button type="button" class="btn-whatif-preset" data-preset="85">85</button>
                <button type="button" class="btn-whatif-preset" data-preset="90">90</button>
                <button type="button" class="btn-whatif-preset" data-preset="95">95</button>
                <button type="button" class="btn-whatif-preset" data-preset="reset" style="background: rgba(239, 68, 68, 0.15); border-color: rgba(239, 68, 68, 0.4); color: #f87171;">איפוס</button>
            </div>
        `;
    }

    function renderHeaderStats(rulesEval) {
        const totalCredsEl = document.getElementById('planner-total-credits-val');
        const electivesCredsEl = document.getElementById('planner-electives-credits-val');
        const reqDegree = rulesEval.requiredDegreeCredits || 157.5;

        if (totalCredsEl) {
            totalCredsEl.innerHTML = `<bdi dir="ltr">${rulesEval.totalDegreeCredits.toFixed(1)} / ${reqDegree.toFixed(1)}</bdi>`;
            totalCredsEl.style.color = rulesEval.ruleDegreeTotal_met ? '#10b981' : '#38bdf8';
        }
        if (electivesCredsEl) {
            electivesCredsEl.innerHTML = `<bdi dir="ltr">${rulesEval.totalElectiveCredits.toFixed(1)} / 32.5</bdi>`;
            electivesCredsEl.style.color = rulesEval.ruleTotalElectives_met ? '#10b981' : '#38bdf8';
        }

        updatePlannerCollapsedPills(rulesEval);

        const btnCustom = document.getElementById('btn-planner-mode-custom');
        const btnSuggested = document.getElementById('btn-planner-mode-suggested');
        if (btnCustom) btnCustom.classList.toggle('active', currentMode === 'custom');
        if (btnSuggested) btnSuggested.classList.toggle('active', currentMode === 'suggested');

        // Track selector state
        const trackSelect = document.getElementById('planner-track-select');
        if (trackSelect) trackSelect.value = selectedTrack;

        // English level selector & badge state
        const englishSelect = document.getElementById('select-planner-english-level');
        const englishBadge = document.getElementById('planner-english-badge');
        const englishHint = document.getElementById('planner-english-hint');
        const legacyToggle = document.getElementById('toggle-planner-english-exemption');
        if (englishSelect) englishSelect.value = englishLevel;
        if (legacyToggle) legacyToggle.checked = (englishLevel === 'exempt_all');
        if (englishBadge) {
            if (englishLevel === 'exempt_all') {
                englishBadge.style.display = 'inline-block';
                englishBadge.innerText = 'פטור מלא (134+)';
                englishBadge.style.background = '#38bdf8';
                englishBadge.style.color = '#082f49';
            } else if (englishLevel === 'exempt_a') {
                englishBadge.style.display = 'inline-block';
                englishBadge.innerText = 'פטור מ-א׳ (לומד ב׳)';
                englishBadge.style.background = '#f59e0b';
                englishBadge.style.color = '#451a03';
            } else {
                englishBadge.style.display = 'inline-block';
                englishBadge.innerText = 'סיווג א׳ (ללא פטור)';
                englishBadge.style.background = '#64748b';
                englishBadge.style.color = '#f8fafc';
            }
        }
        if (englishHint) {
            if (englishLevel === 'exempt_all') {
                englishHint.innerText = '💡 פטור משני קורסי השפה. עליך להשלים 2 קורסי תוכן/מל״ג הנלמדים באנגלית.';
            } else if (englishLevel === 'exempt_a') {
                englishHint.innerText = '💡 פטור ממתקדמים א׳. חובה ללמוד מתקדמים ב׳ (324033, 3 נק״ז) אשר מכסה 1 מתוך 2 קורסי האנגלית הנדרשים! נדרש בנוסף רק קורס תוכן/מל״ג אחד באנגלית.';
            } else {
                englishHint.innerText = '💡 סיווג למתקדמים א׳. יש לקחת מתקדמים א׳ (324032) ומתקדמים ב׳ (324033) המכסים יחד את חובת 2 הקורסים באנגלית לתואר.';
            }
        }

        // Reservist toggle state
        const reservistToggle = document.getElementById('toggle-planner-reservist');
        const reservistBadge = document.getElementById('planner-reservist-badge');
        if (reservistToggle) reservistToggle.checked = isReservistDeduction;
        if (reservistBadge) reservistBadge.style.display = isReservistDeduction ? 'inline-block' : 'none';

        // Atuda Tironut toggle state
        const atudaToggle = document.getElementById('toggle-planner-atuda');
        const atudaBadge = document.getElementById('planner-atuda-badge');
        if (atudaToggle) atudaToggle.checked = isAtudaTironut;

        // Technion Classification Exams State
        if (typeof updateClassificationExamsUI === 'function') {
            updateClassificationExamsUI();
        }
        if (atudaBadge) atudaBadge.style.display = isAtudaTironut ? 'inline-block' : 'none';
    }

    function renderSemesterColumns(plan, courseSemMap) {
        drawLookups = new Map();
        try {
            drawSemesterColumns(plan, courseSemMap);
        } finally {
            drawLookups = null;
        }
    }

    function drawSemesterColumns(plan, courseSemMap) {
        const container = document.getElementById('planner-semesters-container');
        if (!container) return;

        const activeSemNum = (global.gameState && Number(global.gameState.currentActiveSemester)) || 3;
        const chunks = [];
        plan.forEach((sem, idx) => {
            const semNum = sem.semester || (idx + 1);
            let semCredits = 0;
            (sem.courses || []).forEach(c => { semCredits += Number(c.credits) || 0; });

            const semWorkload = calculateSemesterWorkload(sem.courses || []);
            const isSummer = sem.isSummer === true || sem.type === 'summer';
            const isActiveSem = !isSummer && Number(semNum) === activeSemNum;
            const semTitle = semesterTitle(sem);
            const activeBadgeHtml = isActiveSem ? `<span class="planner-active-sem-badge" role="img" aria-label="הסמסטר הפעיל הנוכחי" title="הסמסטר הפעיל הנוכחי"></span>` : '';

            chunks.push(`
                <div class="planner-semester-col ${isSummer ? 'planner-summer-col' : ''}${isActiveSem ? ' planner-active-sem-col' : ''}" data-semester="${semNum}"${isActiveSem ? ' data-active-semester="1"' : ''}>
                    <div class="semester-col-header ${isSummer ? 'summer-header' : ''}">
                        <div style="display: flex; align-items: center; gap: 6px; min-width: 0;">
                            ${isSummer ? '<span style="font-size: 1rem;">☀️</span>' : ''}
                            <span class="semester-col-title">${escapeHtml(semTitle)}</span>
                            ${activeBadgeHtml}
                        </div>
                        <div style="display: flex; align-items: center; gap: 6px;">
                            <button type="button" onclick="window.DegreePlanner.openExamDensityModal(${semNum})" title="נתח צפיפות מבחנים וימי למידה נטו בסמסטר ${semNum}" style="background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.4); color: #fbbf24; font-size: 0.68rem; font-weight: 700; padding: 2px 6px; border-radius: 5px; cursor: pointer; white-space: nowrap;">מבחנים</button>
                            <span class="semester-col-credits" style="white-space: nowrap;"><bdi dir="ltr">${semCredits.toFixed(1)}</bdi> נק״ז</span>
                        </div>
                    </div>
                    ${semWorkload.meterHtml}
                    <div class="planner-course-list" data-semester="${semNum}">
            `);

            (sem.courses || []).forEach(course => {
                const isSuggestedMode = currentMode === 'suggested';
                const completed = !isSuggestedMode && isCourseCompleted(course.code, course.altCode);
                const grade = !isSuggestedMode ? getCourseGrade(course.code, course.altCode) : null;
                const prereqStatus = checkPrerequisites(course, semNum, courseSemMap);
                const courseWl = calculateCourseWorkload(course);

                const isSportCourse = course.list === 'SPORTS' || course.type === 'sports';
                const isMalagCourse = course.list === 'MALAG' || course.type === 'humanities';
                const isTechnionWideCourse = course.isTechnionWide;
                const tagClass = completed ? 'tag-completed' : (isSportCourse ? 'tag-sports' : (isMalagCourse ? 'tag-malag' : (isTechnionWideCourse ? 'tag-technion-wide' : (course.list ? `tag-list-${course.list}` : (course.type ? `tag-${course.type}` : 'tag-mandatory')))));
                const tagLabel = completed ? (grade ? `✓ הושלם [${grade}]` : '✓ הושלם') : (isSportCourse ? '🏃 ספורט' : (isMalagCourse ? '🎭 מל״ג' : (isTechnionWideCourse ? '🌐 בחירה חופשית' : (course.list ? `בחירה ${course.list}׳` : (course.type === 'final_project' ? 'פרויקט גמר' : 'חובה')))));

                const canDrag = currentMode === 'custom' && !completed;
                const canRemove = currentMode === 'custom' && !completed;

                // Origin Badges (Moved / Retake)
                const movedBadge = (course.movedFromSemester !== undefined && course.movedFromSemester !== null)
                    ? `<span class="badge-course-origin moved" title="קורס זה הועבר מסמסטר ${course.movedFromSemester}">הועבר מסמ' ${course.movedFromSemester}</span>`
                    : '';
                const retakeBadge = (course.retakeFromSemester !== undefined && course.retakeFromSemester !== null)
                    ? `<span class="badge-course-origin retake" title="שיפור ציון / נלקח מחדש">נלקח מחדש (סמ' ${course.retakeFromSemester})</span>`
                    : '';

                // Annual Term Offering Tag - suppressed from card face per user request
                // (validation and blocking are enforced upon placement/move)
                const termBadge = '';

                let summerWarningBadge = '';
                if (isSummer) {
                    const summerCheck = global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSummer
                        ? global.PLANNER_CATALOG.isCourseOfferedInSummer(course.code, course)
                        : { offered: true, note: '' };
                    if (!summerCheck.offered) {
                        summerWarningBadge = `<span class="badge-term-offering" style="background: rgba(239, 68, 68, 0.2); border: 1px solid rgba(239, 68, 68, 0.5); color: #f87171;" title="שים לב: ${escapeHtml(summerCheck.note)}">⚠️ לא מוצע בקיץ</span>`;
                    }
                }

                const catLookup = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP)
                    ? (global.PLANNER_CATALOG.ALL_COURSES_MAP[course.code] || (course.altCode && global.PLANNER_CATALOG.ALL_COURSES_MAP[course.altCode]))
                    : null;
                const clusterLabel = course.cluster || (catLookup && catLookup.cluster) || '';
                const clusterBadgeHtml = clusterLabel
                    ? `<span class="badge-course-cluster" style="font-size: 0.65rem; background: rgba(168, 85, 247, 0.16); color: #d8b4fe; border: 1px solid rgba(168, 85, 247, 0.35); padding: 1px 6px; border-radius: 4px; font-weight: 700;" title="אשכול התמחות: ${escapeHtml(clusterLabel)}">${escapeHtml(clusterLabel)}</span>`
                    : '';

                const bInfo = (!completed && global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getBottleneckInfo === 'function')
                    ? global.PLANNER_CATALOG.getBottleneckInfo(course.code)
                    : null;
                const bottleneckBadgeHtml = (bInfo && bInfo.isCriticalBottleneck)
                    ? `<span class="badge-bottleneck-radar" style="font-size: 0.65rem; background: ${bInfo.severity === 'critical' ? 'rgba(239, 68, 68, 0.18)' : 'rgba(245, 158, 11, 0.18)'}; color: ${bInfo.severity === 'critical' ? '#fca5a5' : '#fcd34d'}; border: 1px solid ${bInfo.severity === 'critical' ? 'rgba(239, 68, 68, 0.4)' : 'rgba(245, 158, 11, 0.4)'}; padding: 1px 6px; border-radius: 4px; font-weight: 700;" title="צוואר בקבוק בנתיב הקריטי: פותח ${bInfo.transitiveUnlockCount} קורסי המשך בתואר (${bInfo.mandatoryUnlockCount} קורסי חובה)">פותח ${bInfo.transitiveUnlockCount}</span>`
                    : '';

                chunks.push(`
                    <div class="planner-course-card ${completed ? 'course-card-completed' : ''}" 
                         draggable="${canDrag ? 'true' : 'false'}" 
                         data-code="${escapeHtml(course.code)}" 
                         data-alt-code="${escapeHtml(course.altCode || '')}" 
                         data-semester="${semNum}"
                         title="לחץ לצפייה בסילבוס, מערכת שעות, היסטוגרמות וביקורות ב-CheeseFork 🧀">
                        <div class="course-card-top">
                            <span class="course-card-code">${escapeHtml(course.code)}</span>
                            <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
                                ${movedBadge}
                                ${retakeBadge}
                                ${summerWarningBadge}
                                ${bottleneckBadgeHtml}
                                ${clusterBadgeHtml}
                                <span class="course-card-tag ${tagClass}">
                                    ${tagLabel}
                                </span>
                            </div>
                        </div>
                        <div class="course-card-title">${escapeHtml(course.name)}</div>
                        ${(() => {
                            const isSport = course.type === 'sports' || course.list === 'SPORTS';
                            const isMalag = course.type === 'humanities' || course.list === 'MALAG';
                            if (isSport && !completed) {
                                const hasClub = !!course.selectedClub;
                                const btnLabel = hasClub 
                                    ? `🏃 ${escapeHtml(course.selectedClub)}${course.scheduleSlot && course.scheduleSlot.time ? ` (${escapeHtml(course.scheduleSlot.day || '')} ${escapeHtml(course.scheduleSlot.time)})` : ''} ▾`
                                    : '🏃 בחר חוג ולו״ז במערכת... ▾';
                                const btnCls = hasClub ? 'btn-select-sport-club has-club' : 'btn-select-sport-club need-club';
                                return `
                                    <div style="margin-top: 4px;">
                                        <button type="button" class="${btnCls}" data-code="${escapeHtml(course.code)}" data-semester="${semNum}" title="בחר חוג ספורט וודא תאימות למערכת השעות">
                                            ${btnLabel}
                                        </button>
                                    </div>
                                `;
                            } else if (isMalag && !completed && course.scheduleSlot) {
                                return `
                                    <div style="margin-top: 4px;">
                                        <span class="badge-malag-schedule" title="חובת נוכחות בשעה קבועה בטכניון">
                                            🕒 יום ${escapeHtml(course.scheduleSlot.day)} ${escapeHtml(course.scheduleSlot.time)}
                                        </span>
                                    </div>
                                `;
                            }
                            return '';
                        })()}
                        <div class="course-card-bottom">
                            <div style="display: flex; align-items: center; gap: 5px;">
                                <span class="course-card-credits">${course.credits} נק״ז</span>
                                <button type="button" class="btn-course-workload ${courseWl.isOverride ? 'has-override' : ''}" 
                                        data-code="${escapeHtml(course.code)}" 
                                        data-alt-code="${escapeHtml(course.altCode || '')}"
                                        data-name="${escapeHtml(course.name)}"
                                        data-workload="${courseWl.score}"
                                        title="${courseWl.isOverride ? `דירוג עומס אישי: ${courseWl.score} מתוך 5 (לחץ לעריכה)` : `דירוג עומס: ${courseWl.score} מתוך 5 (לחץ להזנת דירוג אישי)`}">
                                    <span>עומס ${courseWl.score}</span>
                                </button>
                            </div>
                            ${isWhatIfMode && !completed ? `
                                <div class="course-card-whatif-wrap" title="ציון משוער בסימולטור">
                                    <span style="font-size: 0.68rem; color: #fde047;">ציון:</span>
                                    <input type="number" min="0" max="100" class="course-card-whatif-input" 
                                           id="whatif-input-${escapeHtml(course.code)}"
                                           name="whatif-input-${escapeHtml(course.code)}"
                                           aria-label="ציון משוער בסימולציה לקורס ${escapeHtml(course.name || course.code)}"
                                           data-code="${escapeHtml(course.code)}" 
                                           value="${whatIfGrades[course.code] !== undefined ? whatIfGrades[course.code] : defaultWhatIfGrade}">
                                </div>
                            ` : ''}
                            <div class="course-card-actions">
                                ${!completed && !prereqStatus.valid ? `
                                    <span class="prereq-warning-pill" title="דרישות קדם חסרות: ${escapeHtml(prereqStatus.missing.join(', '))}">
                                        ⚠️ קדם
                                    </span>
                                ` : ''}
                                ${canRemove ? `
                                    <button type="button" class="btn-card-move" data-code="${escapeHtml(course.code)}" data-semester="${semNum}" title="העבר קורס לסמסטר אחר או הסר">
                                        ⇄
                                    </button>
                                    <button type="button" class="btn-card-remove" data-code="${escapeHtml(course.code)}" data-semester="${semNum}" title="הסר קורס זה מהתכנון והעבר לרשימת הקורסים שלא שובצו">
                                        ✕
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                    </div>
                `);
            });

            chunks.push(`
                    </div>
                </div>
            `);

            // After each spring semester, render "+ הוסף סמסטר קיץ" if none exists
            if (currentMode === 'custom' && !isSummer && global.semesterTerm(semNum) === 'spring') {
                const nextSem = plan[idx + 1];
                const hasSummerNext = nextSem && (nextSem.isSummer === true || nextSem.type === 'summer');
                if (!hasSummerNext) {
                    chunks.push(`
                        <div class="planner-add-summer-col-wrap">
                            <button type="button" class="btn-add-summer-col" onclick="window.addSummerSemesterAfter(${semNum})" title="הוסף סמסטר קיץ לאחר סמסטר ${semNum}">
                                + הוסף סמסטר קיץ ☀️
                            </button>
                        </div>
                    `);
                }
            }
        });

        if (currentMode === 'custom') {
            chunks.push(`
                <div class="planner-add-summer-col-wrap planner-add-regular-col-wrap">
                    <button type="button" class="btn-add-regular-sem-col" onclick="window.addNewSemester()" title="הוסף סמסטר רגיל נוסף לתואר">
                        <span style="font-size:1.25rem; line-height:1;">📅</span>
                        <span>+ הוסף סמסטר</span>
                    </button>
                </div>
            `);
        }

        container.innerHTML = chunks.join('');
    }

    function renderRulesCard(rulesEval) {
        const updateRuleRow = (idPrefix, valHtml, isMet) => {
            const valEl = document.getElementById(`rule-val-${idPrefix}`);
            const statusEl = document.getElementById(`rule-status-${idPrefix}`);
            const rowEl = document.getElementById(`rule-row-${idPrefix}`);
            if (valEl) valEl.innerHTML = valHtml;
            if (statusEl) statusEl.innerText = isMet ? '✅' : '⏳';
            if (rowEl) rowEl.classList.toggle('rule-completed', isMet);
        };

        updateRuleRow('A', `<bdi dir="ltr">${rulesEval.countA} / 1</bdi>`, rulesEval.ruleA_met);
        updateRuleRow('B', `<bdi dir="ltr">${rulesEval.countB} / 2</bdi>`, rulesEval.ruleB_met);
        updateRuleRow('D', `<bdi dir="ltr">${rulesEval.countD} / 1</bdi>`, rulesEval.ruleD_met);
        updateRuleRow('C', `<bdi dir="ltr">${rulesEval.countC} / 2</bdi>`, rulesEval.ruleC_met);
        updateRuleRow('BCD', `<bdi dir="ltr">${rulesEval.creditsBCD.toFixed(1)} / 14.0</bdi> נק״ז`, rulesEval.ruleBCD_met);
        updateRuleRow('total', `<bdi dir="ltr">${rulesEval.totalElectiveCredits.toFixed(1)} / 32.5</bdi> נק״ז`, rulesEval.ruleTotalElectives_met);
        updateRuleRow('english-content', `<bdi dir="ltr">${rulesEval.countEnglishContent} / 2</bdi>`, rulesEval.ruleEnglishContent_met);

        const summaryBadge = document.getElementById('planner-rules-summary-badge');
        if (summaryBadge) {
            summaryBadge.innerHTML = `<bdi dir="ltr">${rulesEval.totalElectiveCredits.toFixed(1)} / 32.5</bdi> נק״ז ${rulesEval.ruleTotalElectives_met ? '✅' : '⏳'}`;
            summaryBadge.style.color = rulesEval.ruleTotalElectives_met ? '#10b981' : '#38bdf8';
        }
    }

    // App-Performance Toolkit (01/31): Shimmer Skeleton Placeholder for Catalog Loading
    function renderCatalogSkeletons(container) {
        if (!container) return;
        container.innerHTML = `
            <div class="skeleton-pool-item">
                <div class="skeleton-pool-info">
                    <span class="skeleton-box skeleton-pool-title"></span>
                    <div class="skeleton-pool-meta">
                        <span class="skeleton-box skeleton-pool-tag"></span>
                        <span class="skeleton-box skeleton-pool-code"></span>
                    </div>
                </div>
                <span class="skeleton-box skeleton-pool-btn"></span>
            </div>
            <div class="skeleton-pool-item">
                <div class="skeleton-pool-info">
                    <span class="skeleton-box skeleton-pool-title" style="width: 50%;"></span>
                    <div class="skeleton-pool-meta">
                        <span class="skeleton-box skeleton-pool-tag"></span>
                        <span class="skeleton-box skeleton-pool-code" style="width: 60px;"></span>
                    </div>
                </div>
                <span class="skeleton-box skeleton-pool-btn"></span>
            </div>
            <div class="skeleton-pool-item">
                <div class="skeleton-pool-info">
                    <span class="skeleton-box skeleton-pool-title" style="width: 75%;"></span>
                    <div class="skeleton-pool-meta">
                        <span class="skeleton-box skeleton-pool-tag"></span>
                        <span class="skeleton-box skeleton-pool-code"></span>
                    </div>
                </div>
                <span class="skeleton-box skeleton-pool-btn"></span>
            </div>
        `;
    }
    global.renderCatalogSkeletons = renderCatalogSkeletons;

    function renderAddElectivesSection(plan, courseSemMap) {
        // 1. Gather all course codes currently placed in plan
        const placedCodes = new Set();
        plan.forEach(sem => {
            (sem.courses || []).forEach(c => {
                getNormalizedCodes(c.code, c.altCode).forEach(k => placedCodes.add(k));
            });
        });

        // 1b. Gather all official mandatory courses for the active track
        const suggestedCatalog = getSuggestedCatalogForTrack(selectedTrack) || global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS || [];
        const allMandatoryCourses = [];
        const seenMandatoryCodes = new Set();

        const p1Pref = (global.gameState && global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics1) ||
                       (typeof localStorage !== 'undefined' ? localStorage.getItem('semestero_physics_variant_physics1') : null);
        const p2Pref = (global.gameState && global.gameState.userSettings && global.gameState.userSettings.physicsVariants && global.gameState.userSettings.physicsVariants.physics2) ||
                       (typeof localStorage !== 'undefined' ? localStorage.getItem('semestero_physics_variant_physics2') : null);

        const p1FamilyCodes = new Set(['01140051', '114051', '01140071', '114071', '01140077', '114077', '01140055', '114055']);
        const p2FamilyCodes = new Set(['01140052', '114052', '01140075', '114075', '01140078', '114078', '01140076', '114076']);

        suggestedCatalog.forEach(sem => {
            (sem.courses || []).forEach(c => {
                let courseToAdd = { ...c };
                if (p1FamilyCodes.has(c.code) || p1FamilyCodes.has(c.altCode)) {
                    if (p1Pref && p1Pref.includes('114071')) {
                        courseToAdd = { code: "01140071", altCode: "114071", name: "פיזיקה 1מ'", credits: 3.5 };
                    } else if (p1Pref && p1Pref.includes('114077')) {
                        courseToAdd = { code: "01140077", altCode: "114077", name: "פיזיקה 1פ'", credits: 4.0 };
                    } else if (p1Pref && p1Pref.includes('114055')) {
                        courseToAdd = { code: "01140055", altCode: "114055", name: "פיזיקה 1ת'", credits: 3.5 };
                    } else {
                        courseToAdd = { code: "01140051", altCode: "114051", name: "פיזיקה 1", credits: 2.5 };
                    }
                } else if (p2FamilyCodes.has(c.code) || p2FamilyCodes.has(c.altCode)) {
                    if (p2Pref && p2Pref.includes('114075')) {
                        courseToAdd = { code: "01140075", altCode: "114075", name: "פיזיקה 2ממ", credits: 5.0 };
                    } else if (p2Pref && p2Pref.includes('114078')) {
                        courseToAdd = { code: "01140078", altCode: "114078", name: "פיזיקה 2פ'", credits: 5.0 };
                    } else if (p2Pref && p2Pref.includes('114076')) {
                        courseToAdd = { code: "01140076", altCode: "114076", name: "פיזיקה 2ת'", credits: 5.0 };
                    } else {
                        courseToAdd = { code: "01140052", altCode: "114052", name: "פיזיקה 2", credits: 3.5 };
                    }
                }

                const primaryCode = courseToAdd.altCode || courseToAdd.code;
                if (!seenMandatoryCodes.has(primaryCode)) {
                    seenMandatoryCodes.add(primaryCode);
                    allMandatoryCourses.push({
                        ...courseToAdd,
                        suggestedSemester: sem.semester,
                        suggestedSemesterTitle: sem.title,
                        type: 'mandatory'
                    });
                }
            });
        });

        // 1c. Identify missing mandatory courses (not placed and not completed)
        const missingMandatoryCourses = allMandatoryCourses.filter(c => {
            const rawKeys = [...getNormalizedCodes(c.code, c.altCode)];
            if (Array.isArray(c.variants)) {
                c.variants.forEach(v => rawKeys.push(...getNormalizedCodes(v.code, v.altCode)));
            }
            const mKeys = Array.from(new Set(rawKeys));
            const isPlaced = mKeys.some(k => placedCodes.has(k));
            const isCompleted = isCourseCompleted(c.code, c.altCode) ||
                (Array.isArray(c.variants) && c.variants.some(v => isCourseCompleted(v.code, v.altCode)));
            return !isPlaced && !isCompleted;
        });

        const missingContainer = document.getElementById('planner-missing-mandatory-section');
        if (missingContainer) {
            if (missingMandatoryCourses.length === 0) {
                missingContainer.style.display = 'none';
                missingContainer.innerHTML = '';
            } else {
                missingContainer.style.display = 'flex';
                missingContainer.innerHTML = `
                    <div class="missing-mandatory-header">
                        <span class="missing-mandatory-title">⚠️ חסרים ${missingMandatoryCourses.length} קורסי חובה בתכנון</span>
                        <button type="button" class="btn-restore-all-mandatory" id="btn-restore-all-mandatory" title="החזר את כל קורסי החובה החסרים לסמסטרים המומלצים">🔄 שחזר הכל</button>
                    </div>
                    <div class="planner-missing-mandatory-list">
                        ${missingMandatoryCourses.map(course => `
                            <div class="planner-pool-item" draggable="true" data-code="${escapeHtml(course.code)}" data-alt-code="${escapeHtml(course.altCode || '')}">
                                <div class="pool-item-info">
                                    <span class="pool-item-title">${escapeHtml(course.name)}</span>
                                    <div class="pool-item-meta">
                                        <span class="course-card-tag tag-missing-mandatory">חובה (סמ׳ ${course.suggestedSemester})</span>
                                        <span>${escapeHtml(course.code)}</span>
                                        <span>• ${course.credits} נק״ז</span>
                                    </div>
                                </div>
                                <button type="button" class="btn-restore-mandatory" data-code="${escapeHtml(course.code)}" data-sem="${course.suggestedSemester}" title="הוסף קורס זה לסמסטר בתכנון">➕ הוסף</button>
                            </div>
                        `).join('')}
                    </div>
                `;
            }
        }

        // 2. Compute "Ready For You" electives
        const readyContainer = document.getElementById('planner-ready-electives-list');
        const readyCourses = [];

        ['A', 'B', 'C', 'D', 'E', 'SPORTS', 'MALAG'].forEach(cat => {
            (global.PLANNER_CATALOG.ELECTIVE_CATALOG[cat] || []).forEach(course => {
                const keys = getNormalizedCodes(course.code, course.altCode);
                if (keys.some(k => placedCodes.has(k))) return;
                if (isCourseCompleted(course.code, course.altCode)) return;

                const reqs = course.prereqs || [];
                const satisfied = reqs.every(req => {
                    const prereqCourse = global.PLANNER_CATALOG.ALL_COURSES_MAP[req];
                    const alt = prereqCourse ? prereqCourse.altCode : null;
                    const rKeys = getNormalizedCodes(req, alt);
                    return isCourseCompleted(req, alt) || rKeys.some(k => courseSemMap[k] !== undefined);
                });

                if (satisfied && reqs.length > 0) {
                    readyCourses.push(course);
                }
            });
        });

        if (readyContainer) {
            if (readyCourses.length === 0) {
                readyContainer.innerHTML = '<div style="font-size: 0.72rem; color: #94a3b8; padding: 4px;">קורסי החובה המשובצים עדיין אינם פותחים קורסי בחירה מתקדמים.</div>';
            } else {
                readyContainer.innerHTML = readyCourses.slice(0, 6).map(course => `
                    <div class="planner-pool-item" draggable="true" data-code="${escapeHtml(course.code)}" data-alt-code="${escapeHtml(course.altCode || '')}">
                        <div class="pool-item-info">
                            <span class="pool-item-title">${escapeHtml(course.name)}</span>
                            <div class="pool-item-meta">
                                ${
                                    course.list === "SPORTS" || course.type === "sports"
                                        ? '<span class="course-card-tag tag-sports">🏃 ספורט</span>'
                                        : (course.list === "MALAG" || course.type === "humanities"
                                            ? '<span class="course-card-tag tag-malag">🎭 מל״ג</span>'
                                            : `<span class="course-card-tag tag-list-${course.list}">רשימה ${course.list}׳</span>`)
                                }
                                <span>${course.credits} נק״ז</span>
                            </div>
                            ${
                                (course.list === "SPORTS" || course.type === "sports") && course.clubs && course.clubs.length > 0
                                    ? `<div class="pool-clubs-preview">🏃 ${escapeHtml(course.clubs.map(c => c.name.replace('חינוך גופני - ', '')).slice(0, 2).join(' • '))}${course.clubs.length > 2 ? '...' : ''}</div>`
                                    : ((course.list === "MALAG" || course.type === "humanities") && course.scheduleSlot
                                        ? `<div class="pool-schedule-preview">🕒 יום ${escapeHtml(course.scheduleSlot.day)} ${escapeHtml(course.scheduleSlot.time)}</div>`
                                        : '')
                            }
                        </div>
                        <button type="button" class="btn-add-to-plan" data-code="${escapeHtml(course.code)}" title="הוסף קורס זה לסמסטר">+</button>
                    </div>
                `).join('');
            }
        }

        // 3. Render Filtered Pool
        const poolContainer = document.getElementById('planner-available-electives-list');
        if (!poolContainer) return;

        const coursesToShow = [];
        const q = searchQuery.toLowerCase();

        const normQ = q.replace(/["'״׳`]/g, '').trim();
        const cleanDigitsQ = q.replace(/\D/g, '');

        const matchesSearch = (course) => {
            if (!q) return true;
            const normName = (course.name || '').replace(/["'״׳`]/g, '').toLowerCase();
            const matchName = normName.includes(normQ) || (course.name || '').toLowerCase().includes(q);
            
            let matchCode = (course.code || '').includes(q) || (course.altCode && course.altCode.includes(q));
            if (!matchCode && cleanDigitsQ && cleanDigitsQ.length >= 2) {
                const cDigits = (course.code || '').replace(/\D/g, '');
                const aDigits = (course.altCode || '').replace(/\D/g, '');
                matchCode = cDigits.includes(cleanDigitsQ) || aDigits.includes(cleanDigitsQ) ||
                            cDigits.replace(/^0+/, '').includes(cleanDigitsQ.replace(/^0+/, '')) ||
                            aDigits.replace(/^0+/, '').includes(cleanDigitsQ.replace(/^0+/, ''));
            }
            return matchName || matchCode;
        };

        // Sync filter pill UI state cleanly (base category + combinable modifiers)
        const filterContainer = document.getElementById('planner-elective-filters');
        if (filterContainer) {
            filterContainer.querySelectorAll('.filter-pill').forEach(p => {
                const mod = p.getAttribute('data-filter-modifier');
                const cat = p.getAttribute('data-category');
                const isActive = mod === 'SUMMER'
                    ? filterSummerOnly
                    : (mod === 'UNASSIGNED'
                        ? filterUnassignedOnly
                        : (mod === 'ENGLISH' ? filterEnglishOnly : cat === selectedCategory));
                p.classList.toggle('active', isActive);
                p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });
        }

        const mandatoryCodeSet = new Set();
        allMandatoryCourses.forEach(mc => {
            getNormalizedCodes(mc.code, mc.altCode).forEach(k => mandatoryCodeSet.add(k));
        });

        const doesCourseMatchCategory = (course, cat) => {
            if (!course || !cat || cat === 'ALL') return true;
            const keys = getNormalizedCodes(course.code, course.altCode);
            const allMap = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP) || {};
            const catLookup = keys.map(k => allMap[k]).find(Boolean) || null;
            const effList = course.list || (catLookup && catLookup.list) || '';
            const effType = course.type || (catLookup && catLookup.type) || '';
            const codeStr = String(course.code || '').replace(/^0+/, '');
            const nameStr = String(course.name || '');

            if (cat === 'MANDATORY') {
                return effType === 'mandatory' || keys.some(k => mandatoryCodeSet.has(k));
            }
            if (cat === 'SPORTS') {
                return effList === 'SPORTS' || effType === 'sports' || codeStr.startsWith('394') || nameStr.includes('ספורט') || nameStr.includes('חינוך גופני');
            }
            if (cat === 'MALAG') {
                return (effList === 'MALAG' && effType !== 'free') || effType === 'malag' || effType === 'humanities' || codeStr.startsWith('324') || nameStr.includes('מל"ג') || nameStr.includes('מלג');
            }
            if (cat === 'E') {
                return effList === 'E' || effType === 'free' || course.isTechnionWide;
            }
            return effList === cat;
        };

        if (filterUnassignedOnly) {
            getUnassigned().forEach(course => {
                const keys = getNormalizedCodes(course.code, course.altCode);
                if (keys.some(k => placedCodes.has(k))) return;
                if (isCourseCompleted(course.code, course.altCode)) return;
                if (!matchesSearch(course)) return;
                if (!doesCourseMatchCategory(course, selectedCategory)) return;
                coursesToShow.push({ ...course, isUnassignedItem: true });
            });

            if (selectedCategory === 'MANDATORY') {
                missingMandatoryCourses.forEach(course => {
                    if (!matchesSearch(course)) return;
                    const keys = getNormalizedCodes(course.code, course.altCode);
                    if (coursesToShow.some(item => getNormalizedCodes(item.code, item.altCode).some(k => keys.includes(k)))) return;
                    coursesToShow.push({
                        ...course,
                        isMandatoryCatalogItem: true,
                        isPlaced: false,
                        placedSem: null
                    });
                });
            }
        } else if (selectedCategory === 'MANDATORY') {
            allMandatoryCourses.forEach(course => {
                const keys = getNormalizedCodes(course.code, course.altCode);
                const isCompleted = isCourseCompleted(course.code, course.altCode);
                if (isCompleted) return;
                if (!matchesSearch(course)) return;

                const isPlaced = keys.some(k => placedCodes.has(k));
                const placedSem = isPlaced ? keys.map(k => courseSemMap[k]).find(s => s !== undefined) : null;

                coursesToShow.push({
                    ...course,
                    isMandatoryCatalogItem: true,
                    isPlaced: isPlaced,
                    placedSem: placedSem
                });
            });
        } else {
            if (selectedCategory === 'ALL') {
                getUnassigned().forEach(course => {
                    const keys = getNormalizedCodes(course.code, course.altCode);
                    if (keys.some(k => placedCodes.has(k))) return;
                    if (isCourseCompleted(course.code, course.altCode)) return;
                    if (!matchesSearch(course)) return;
                    coursesToShow.push({ ...course, isUnassignedItem: true });
                });

                // Include missing mandatory courses in ALL view
                missingMandatoryCourses.forEach(course => {
                    if (!matchesSearch(course)) return;
                    if (!coursesToShow.some(c => c.code === course.code)) {
                        coursesToShow.push({
                            ...course,
                            isMandatoryCatalogItem: true,
                            isPlaced: false
                        });
                    }
                });
            }

            const cats = selectedCategory === 'ALL' ? ['A', 'B', 'C', 'D', 'E', 'SPORTS', 'MALAG'] : [selectedCategory];
            cats.forEach(cat => {
                (global.PLANNER_CATALOG.ELECTIVE_CATALOG[cat] || []).forEach(course => {
                    const keys = getNormalizedCodes(course.code, course.altCode);
                    if (keys.some(k => placedCodes.has(k))) return;
                    if (isCourseCompleted(course.code, course.altCode)) return;
                    if (!matchesSearch(course)) return;
                    coursesToShow.push(course);
                });
            });

            // 3b. Search Technion-wide course catalog (CHEESEFORK_DB - 2,784 Technion courses) when searching OR when English modifier is active
            const hasSearchQuery = (normQ.length >= 2 || cleanDigitsQ.length >= 2);
            if ((hasSearchQuery || filterEnglishOnly) && (selectedCategory === 'ALL' || selectedCategory === 'E' || selectedCategory === 'MALAG' || (hasSearchQuery && selectedCategory === 'SPORTS'))) {
                const technionDb = (typeof window !== 'undefined' && Array.isArray(window.CHEESEFORK_DB))
                    ? window.CHEESEFORK_DB
                    : ((typeof cheeseForkList !== 'undefined' && Array.isArray(cheeseForkList)) ? cheeseForkList : []);

                if (technionDb.length > 0) {
                    technionDb.forEach(c => {
                        const cCode = c.code6 || c.rawNum;
                        const cAlt = c.rawNum || c.code6;
                        const keys = getNormalizedCodes(cCode, cAlt);

                        // Skip if already placed in plan
                        if (keys.some(k => placedCodes.has(k))) return;

                        // Skip if already completed
                        if (isCourseCompleted(cCode, cAlt)) return;

                        // Skip if already in coursesToShow
                        if (coursesToShow.some(item => {
                            const itemKeys = getNormalizedCodes(item.code, item.altCode);
                            return itemKeys.some(k => keys.includes(k));
                        })) return;

                        const detectedType = c.detectedType || (c.faculty && (c.faculty.includes('ספורט') || c.faculty.includes('גופני')) ? 'sports' : (c.faculty && (c.faculty.includes('הומניסטיים') || c.faculty.includes('אמנות')) ? 'humanities' : 'elective'));

                        // Honor category filter if user selected specific filter
                        if (selectedCategory === 'SPORTS' && detectedType !== 'sports') return;
                        if (selectedCategory === 'MALAG' && detectedType !== 'humanities') return;
                        if (selectedCategory === 'E' && detectedType !== 'elective') return;

                        // Check English eligibility early when browsing by English modifier without search text
                        const engInfo = (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getCourseEnglishInfo === 'function')
                            ? global.PLANNER_CATALOG.getCourseEnglishInfo(cCode, c)
                            : { eligible: false };
                        if (filterEnglishOnly && !engInfo.eligible) return;

                        let matches = false;
                        if (hasSearchQuery) {
                            const normName = (c.name || '').replace(/["'״׳`]/g, '').toLowerCase();
                            const matchName = normName.includes(normQ) || (c.name || '').toLowerCase().includes(q);

                            let matchCode = (cCode || '').includes(q) || (cAlt && cAlt.includes(q));
                            if (!matchCode && cleanDigitsQ && cleanDigitsQ.length >= 2) {
                                const cDigits = (cCode || '').replace(/\D/g, '');
                                const aDigits = (cAlt || '').replace(/\D/g, '');
                                matchCode = cDigits.includes(cleanDigitsQ) || aDigits.includes(cleanDigitsQ) ||
                                            cDigits.replace(/^0+/, '').includes(cleanDigitsQ.replace(/^0+/, '')) ||
                                            aDigits.replace(/^0+/, '').includes(cleanDigitsQ.replace(/^0+/, ''));
                            }
                            matches = matchName || matchCode;
                        } else if (filterEnglishOnly) {
                            matches = engInfo.eligible;
                        }

                        if (matches) {
                            const creds = typeof c.credits === 'number' ? c.credits : (parseFloat(c.credits) || 3.0);
                            const assignedList = detectedType === 'sports' ? 'SPORTS' : (detectedType === 'humanities' ? 'MALAG' : 'E');
                            coursesToShow.push({
                                code: cCode,
                                altCode: cAlt,
                                name: c.name,
                                credits: creds,
                                faculty: c.faculty || '',
                                syllabus: c.syllabus || '',
                                schedule: c.schedule,
                                framework: c.framework || '',
                                prereqs: c.parsedPrereqs || (typeof c.prereqs === 'string' ? (c.prereqs.match(/\d{6,8}/g) || []) : (c.prerequisites || [])),
                                type: detectedType,
                                list: assignedList,
                                isTechnionWide: true,
                                _engBadgeLabel: engInfo.eligible ? engInfo.badgeLabel : ''
                            });
                        }
                    });
                }
            }
        }

        // Specialization Cluster Filter (U-02)
        const activeClusterFilter = global._plannerClusterFilter || 'ALL';
        const showClusterBar = (selectedCategory === 'ALL' || selectedCategory === 'A' || selectedCategory === 'B');
        const clusterOptions = [
            { id: 'ALL', label: 'כל האשכולות' },
            { id: 'רובוטיקה ובקרה', label: '🤖 רובוטיקה ובקרה' },
            { id: 'אנרגיה וזורמים', label: '🔥 אנרגיה וזורמים' },
            { id: 'תכן, חומרים וייצור', label: '📐 תכן וייצור' },
            { id: 'חישוב ואנליזה (FEM/CFD)', label: '🧮 FEM/CFD' },
            { id: 'מכטרוניקה ואופטיקה', label: '📟 מכטרוניקה ואופטיקה' }
        ];
        const clusterFilterBarHtml = showClusterBar ? `
            <div class="planner-cluster-filter-bar" role="group" aria-label="סינון לפי אשכול התמחות">
                ${clusterOptions.map(cl => {
                    const isActive = activeClusterFilter === cl.id;
                    return `
                    <button type="button" class="planner-cluster-pill${isActive ? ' active' : ''}" data-cluster="${escapeHtml(cl.id)}" aria-pressed="${isActive ? 'true' : 'false'}">
                        ${cl.label}
                    </button>`;
                }).join('')}
            </div>
        ` : '';

        // Optional Summer Modifier Filter (combinable with any base category / Unassigned / English toggle)
        const filteredBySummer = filterSummerOnly
            ? coursesToShow.filter(c => (
                global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.isCourseOfferedInSummer === 'function'
                    ? global.PLANNER_CATALOG.isCourseOfferedInSummer(c.code, c).offered
                    : false
            ))
            : coursesToShow;

        // Optional English-Instruction / English-Group Modifier Filter
        const filteredByEnglish = filterEnglishOnly
            ? filteredBySummer.filter(c => {
                if (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getCourseEnglishInfo === 'function') {
                    return global.PLANNER_CATALOG.getCourseEnglishInfo(c.code, c).eligible;
                }
                return !!(c.taughtInEnglish || c.isEnglish);
            })
            : filteredBySummer;

        const filteredByCluster = (showClusterBar && activeClusterFilter !== 'ALL')
            ? filteredByEnglish.filter(c => {
                const catLookup = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP)
                    ? (global.PLANNER_CATALOG.ALL_COURSES_MAP[c.code] || (c.altCode && global.PLANNER_CATALOG.ALL_COURSES_MAP[c.altCode]))
                    : null;
                const cl = c.cluster || (catLookup && catLookup.cluster) || '';
                return cl === activeClusterFilter;
            })
            : filteredByEnglish;

        if (filteredByCluster.length === 0) {
            let emptyMsg = 'לא נמצאו קורסי בחירה מתאימים לסינון.';
            if (filterEnglishOnly && filterUnassignedOnly) {
                emptyMsg = 'לא נמצאו קורסים בקטגוריה זו המלומדים באנגלית ושלא שובצו.';
            } else if (filterEnglishOnly && filterSummerOnly) {
                emptyMsg = 'לא נמצאו קורסים בקטגוריה זו המלומדים באנגלית ומוצעים בסמסטר קיץ.';
            } else if (filterEnglishOnly) {
                emptyMsg = 'לא נמצאו קורסים המלומדים באנגלית או בעלי קבוצת לימוד באנגלית בקטגוריה זו.';
            } else if (filterUnassignedOnly && filterSummerOnly) {
                emptyMsg = 'לא נמצאו קורסים בקטגוריה זו שלא שובצו ומוצעים בסמסטר קיץ.';
            } else if (filterUnassignedOnly && selectedCategory === 'MANDATORY') {
                emptyMsg = 'כל קורסי החובה של המסלול כבר שובצו או הושלמו (או אינם תואמים לחיפוש).';
            } else if (filterUnassignedOnly) {
                emptyMsg = selectedCategory === 'ALL'
                    ? 'אין כרגע קורסים שלא שובצו. גרור קורסים מכל סמסטר לכאן כדי להסיר אותם מהתכנון.'
                    : 'אין כרגע קורסים בקטגוריה זו ברשימת הקורסים שלא שובצו. גרור קורסים מכל סמסטר לכאן כדי להסיר אותם מהתכנון.';
            } else if (filterSummerOnly) {
                emptyMsg = selectedCategory === 'MANDATORY'
                    ? 'לא נמצאו קורסי חובה המוצעים בסמסטר קיץ התואמים לחיפוש.'
                    : 'לא נמצאו קורסים המוצעים בסמסטר קיץ התואמים לסינון.';
            } else if (selectedCategory === 'MANDATORY') {
                emptyMsg = 'לא נמצאו קורסי חובה מתאימים לחיפוש.';
            }
            poolContainer.innerHTML = clusterFilterBarHtml + `<div style="font-size: 0.76rem; color: #94a3b8; text-align: center; padding: 16px;">${emptyMsg}</div>`;
        } else {
            const totalCount = filteredByCluster.length;
            const visibleCourses = filteredByCluster.slice(0, catalogVisibleCount);
            const hasMore = totalCount > catalogVisibleCount;

            const cardsHtml = visibleCourses.map(course => {
                const isSportItem = course.list === 'SPORTS' || course.type === 'sports';
                const isMalagItem = course.list === 'MALAG' || course.type === 'humanities';
                const isMandatoryItem = course.isMandatoryCatalogItem;
                const isTechnionWide = course.isTechnionWide;

                const tagClass = course.isUnassignedItem 
                    ? 'tag-mandatory' 
                    : (isMandatoryItem
                        ? (course.isPlaced ? 'tag-placed-mandatory' : 'tag-missing-mandatory')
                        : (isSportItem ? 'tag-sports' : (isMalagItem ? 'tag-malag' : (isTechnionWide ? 'tag-technion-wide' : (course.list ? `tag-list-${course.list}` : 'tag-mandatory')))));
                
                const tagLabel = course.isUnassignedItem 
                    ? 'שלא שובץ' 
                    : (isMandatoryItem
                        ? (course.isPlaced ? `✓ משובץ בסמ' ${course.placedSem}` : '⚠️ חסר בתכנון')
                        : (isSportItem ? '🏃 ספורט' : (isMalagItem ? '🎭 מל״ג' : (isTechnionWide ? '🌐 בחירה חופשית' : (course.list ? `רשימה ${course.list}׳` : 'חובה')))));

                const catLookup = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP)
                    ? (global.PLANNER_CATALOG.ALL_COURSES_MAP[course.code] || (course.altCode && global.PLANNER_CATALOG.ALL_COURSES_MAP[course.altCode]))
                    : null;
                const clusterLabel = course.cluster || (catLookup && catLookup.cluster) || '';
                const clusterPillHtml = clusterLabel
                    ? `<span style="font-size: 0.65rem; background: rgba(168, 85, 247, 0.16); color: #d8b4fe; border: 1px solid rgba(168, 85, 247, 0.35); padding: 1px 6px; border-radius: 4px; font-weight: 700;">${escapeHtml(clusterLabel)}</span>`
                    : '';

                const bInfo = (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getBottleneckInfo === 'function')
                    ? global.PLANNER_CATALOG.getBottleneckInfo(course.code)
                    : null;
                const bottleneckPillHtml = (bInfo && bInfo.isCriticalBottleneck)
                    ? `<span style="font-size: 0.65rem; background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); padding: 1px 6px; border-radius: 4px; font-weight: 700;" title="פותח ${bInfo.transitiveUnlockCount} קורסי המשך בתואר">פותח ${bInfo.transitiveUnlockCount}</span>`
                    : '';

                const engInfo = (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.getCourseEnglishInfo === 'function')
                    ? global.PLANNER_CATALOG.getCourseEnglishInfo(course.code, course)
                    : null;
                const engBadgeText = course._engBadgeLabel || (engInfo && engInfo.eligible ? engInfo.badgeLabel : '');
                const englishPillHtml = engBadgeText
                    ? `<span style="font-size: 0.65rem; background: rgba(139, 92, 246, 0.18); color: #ddd6fe; border: 1px solid rgba(167, 139, 250, 0.45); padding: 1px 6px; border-radius: 4px; font-weight: 700;">${escapeHtml(engBadgeText)}</span>`
                    : '';

                const actionButton = isMandatoryItem && !course.isPlaced
                    ? `<button type="button" class="btn-restore-mandatory" data-code="${escapeHtml(course.code)}" data-sem="${course.suggestedSemester || 1}" title="הוסף קורס זה לסמסטר בתכנון">➕ הוסף</button>`
                    : `<button type="button" class="btn-add-to-plan" data-code="${escapeHtml(course.code)}" title="${isMandatoryItem && course.isPlaced ? 'העבר לסמסטר אחר' : 'הוסף קורס זה לסמסטר'}">${isMandatoryItem && course.isPlaced ? '⇄' : '+'}</button>`;

                return `
                    <div class="planner-pool-item" draggable="true" data-code="${escapeHtml(course.code)}" data-alt-code="${escapeHtml(course.altCode || '')}" title="לחץ לצפייה בסילבוס, ביקורות והיסטוגרמות ב-CheeseFork 🧀">
                        <div class="pool-item-info">
                            <span class="pool-item-title">${escapeHtml(course.name)}</span>
                            <div class="pool-item-meta" style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
                                <span class="course-card-tag ${tagClass}">${tagLabel}</span>
                                ${clusterPillHtml}
                                ${bottleneckPillHtml}
                                ${englishPillHtml}
                                <span>${escapeHtml(course.code)}</span>
                                <span>• ${course.credits} נק״ז</span>
                                ${course.faculty ? `<span style="color: #94a3b8; font-size: 0.68rem; margin-right: 4px;" title="${escapeHtml(course.faculty)}">• ${escapeHtml(course.faculty.replace('הפקולטה ל', '').replace('המחלקה ל', ''))}</span>` : ''}
                            </div>
                            ${(() => {
                                if (isSportItem && course.clubs && course.clubs.length > 0) {
                                    const clubNames = course.clubs.map(c => c.name.replace('חינוך גופני - ', '')).slice(0, 3).join(' • ');
                                    const extra = course.clubs.length > 3 ? '...' : '';
                                    return `<div class="pool-clubs-preview" title="חוגים זמינים ברישום">🏃 ${escapeHtml(clubNames + extra)}</div>`;
                                } else if (isMalagItem && course.scheduleSlot) {
                                    return `<div class="pool-schedule-preview" title="חובת נוכחות במועד קבוע">🕒 יום ${escapeHtml(course.scheduleSlot.day)} ${escapeHtml(course.scheduleSlot.time)}</div>`;
                                }
                                return '';
                            })()}
                        </div>
                        ${actionButton}
                    </div>
                `;
            }).join('');

            const loadMoreHtml = hasMore ? `
                <button type="button" class="catalog-load-more-btn" id="btn-catalog-load-more" title="הצג קורסים נוספים ממאגר התכנון">
                    <span>▾ הצג עוד 24 קורסים (${Math.min(catalogVisibleCount, totalCount)} מתוך ${totalCount})</span>
                </button>
            ` : '';

            poolContainer.innerHTML = clusterFilterBarHtml + cardsHtml + loadMoreHtml;
        }
    }

    // --------------------------------------------------------------------------
    // Event Delegation Architecture (Zero memory leaks, robust lifecycle)
    // --------------------------------------------------------------------------
    let isEventsBound = false;

    function bindDelegatedPlannerEvents() {
        if (isEventsBound) return;
        const plannerTab = document.getElementById('planner-workspace');
        if (!plannerTab) return;
        isEventsBound = true;

        // 1. Drag Start Delegation
        plannerTab.addEventListener('dragstart', (e) => {
            const card = e.target.closest('[draggable="true"]');
            if (!card) return;

            if (card.classList.contains('planner-course-card')) {
                const code = card.getAttribute('data-code');
                const sem = parseFloat(card.getAttribute('data-semester'));
                activeDragPayload = {
                    type: 'semester-course',
                    code: code,
                    sourceSemester: sem
                };
            } else if (card.classList.contains('planner-pool-item')) {
                const code = card.getAttribute('data-code');
                activeDragPayload = {
                    type: 'pool-elective',
                    code: code
                };
            }

            e.dataTransfer.setData('text/plain', JSON.stringify(activeDragPayload));
            card.classList.add('dragging');
        });

        // ----------------------------------------------------------------------
        // Edge Auto-Scroll Engine during Drag & Drop
        // ----------------------------------------------------------------------
        let autoScrollRaf = null;
        let autoScrollSpeedX = 0;
        let autoScrollSpeedY = 0;
        let autoScrollTargetCol = null;

        function runAutoScrollStep() {
            if (!activeDragPayload) {
                stopEdgeAutoScroll();
                return;
            }

            const container = document.getElementById('planner-semesters-container');
            if (autoScrollSpeedX !== 0 && container) {
                container.scrollBy({ left: autoScrollSpeedX, behavior: 'instant' });
            }
            if (autoScrollSpeedY !== 0 && autoScrollTargetCol) {
                autoScrollTargetCol.scrollBy({ top: autoScrollSpeedY, behavior: 'instant' });
            }

            if (autoScrollSpeedX !== 0 || autoScrollSpeedY !== 0) {
                autoScrollRaf = requestAnimationFrame(runAutoScrollStep);
            } else {
                autoScrollRaf = null;
            }
        }

        function triggerEdgeAutoScroll(clientX, clientY) {
            const container = document.getElementById('planner-semesters-container');
            if (!container || !activeDragPayload) {
                stopEdgeAutoScroll();
                return;
            }

            const rect = container.getBoundingClientRect();
            const threshold = 110; // Trigger distance in pixels from viewport / container edge
            const maxSpeed = 26;   // Max velocity in px per frame

            // Check horizontal proximity to container edges
            if (clientX <= rect.left + threshold) {
                const ratio = Math.max(0, (threshold - (clientX - rect.left)) / threshold);
                autoScrollSpeedX = -Math.max(6, Math.round(ratio * maxSpeed));
            } else if (clientX >= rect.right - threshold) {
                const ratio = Math.max(0, (threshold - (rect.right - clientX)) / threshold);
                autoScrollSpeedX = Math.max(6, Math.round(ratio * maxSpeed));
            } else {
                autoScrollSpeedX = 0;
            }

            // Check inner vertical proximity inside semester course lists
            const courseList = document.elementFromPoint(clientX, clientY)?.closest('.planner-course-list');
            if (courseList) {
                const listRect = courseList.getBoundingClientRect();
                const vThresh = 40;
                if (clientY <= listRect.top + vThresh) {
                    const ratio = Math.max(0, (vThresh - (clientY - listRect.top)) / vThresh);
                    autoScrollSpeedY = -Math.max(4, Math.round(ratio * 14));
                    autoScrollTargetCol = courseList;
                } else if (clientY >= listRect.bottom - vThresh) {
                    const ratio = Math.max(0, (vThresh - (listRect.bottom - clientY)) / vThresh);
                    autoScrollSpeedY = Math.max(4, Math.round(ratio * 14));
                    autoScrollTargetCol = courseList;
                } else {
                    autoScrollSpeedY = 0;
                    autoScrollTargetCol = null;
                }
            } else {
                autoScrollSpeedY = 0;
                autoScrollTargetCol = null;
            }

            if (autoScrollSpeedX !== 0 || autoScrollSpeedY !== 0) {
                if (!autoScrollRaf) {
                    autoScrollRaf = requestAnimationFrame(runAutoScrollStep);
                }
            } else {
                stopEdgeAutoScroll();
            }
        }

        function stopEdgeAutoScroll() {
            if (autoScrollRaf) {
                cancelAnimationFrame(autoScrollRaf);
                autoScrollRaf = null;
            }
            autoScrollSpeedX = 0;
            autoScrollSpeedY = 0;
            autoScrollTargetCol = null;
        }

        // Global dragover fallback to ensure auto-scroll continues smoothly near board borders
        document.addEventListener('dragover', (e) => {
            if (activeDragPayload) {
                triggerEdgeAutoScroll(e.clientX, e.clientY);
            }
        });

        // 2. Drag End Delegation
        const clearPlannerPartingClasses = () => {
            document.querySelectorAll('.drag-shift-up, .drag-shift-down').forEach(el => {
                el.classList.remove('drag-shift-up', 'drag-shift-down');
            });
        };

        plannerTab.addEventListener('dragend', (e) => {
            const card = e.target.closest('[draggable="true"]');
            if (card) card.classList.remove('dragging');
            activeDragPayload = null;
            stopEdgeAutoScroll();
            clearPlannerPartingClasses();
            document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
        });

        // 3. Drag Over & Drag Leave Delegation
        plannerTab.addEventListener('dragover', (e) => {
            const dropZone = e.target.closest('.planner-course-list, .planner-semester-col, .planner-sidebar, #planner-unassigned-dropzone, .planner-board-area, .planner-semesters-scroll');
            if (dropZone || activeDragPayload) {
                e.preventDefault();
                if (dropZone && dropZone.classList.contains('planner-course-list')) {
                    dropZone.classList.add('drag-over');
                    clearPlannerPartingClasses();
                    if (typeof e.clientY === 'number') {
                        dropZone.querySelectorAll('.planner-course-card:not(.dragging)').forEach(cardEl => {
                            if (typeof cardEl.getBoundingClientRect !== 'function') return;
                            const r = cardEl.getBoundingClientRect();
                            if (!r || r.height <= 0) return;
                            const midY = r.top + r.height / 2;
                            cardEl.classList.add(midY <= e.clientY ? 'drag-shift-up' : 'drag-shift-down');
                        });
                    }
                }
            }
            if (activeDragPayload) {
                triggerEdgeAutoScroll(e.clientX, e.clientY);
            }
        });

        plannerTab.addEventListener('dragleave', (e) => {
            const dropZone = e.target.closest('.planner-course-list, .planner-semester-col, .planner-sidebar, #planner-unassigned-dropzone');
            if (dropZone && !dropZone.contains(e.relatedTarget)) {
                dropZone.classList.remove('drag-over');
                if (dropZone.classList.contains('planner-course-list')) {
                    dropZone.querySelectorAll('.drag-shift-up, .drag-shift-down').forEach(el => {
                        el.classList.remove('drag-shift-up', 'drag-shift-down');
                    });
                }
            }
        });

        // 4. Drop Delegation
        plannerTab.addEventListener('drop', (e) => {
            stopEdgeAutoScroll();
            clearPlannerPartingClasses();
            const semZone = e.target.closest('.planner-course-list, .planner-semester-col');
            const sidebarZone = e.target.closest('.planner-sidebar, #planner-unassigned-dropzone');

            let payload = activeDragPayload;
            if (!payload) {
                try {
                    const raw = e.dataTransfer.getData('text/plain');
                    if (raw) payload = JSON.parse(raw);
                } catch (err) {
                    return;
                }
            }
            if (!payload) return;

            document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));

            if (semZone) {
                e.preventDefault();
                e.stopPropagation();
                let targetSemester = parseFloat(semZone.getAttribute('data-semester'));
                if (isNaN(targetSemester) && semZone.closest('.planner-semester-col')) {
                    targetSemester = parseFloat(semZone.closest('.planner-semester-col').getAttribute('data-semester'));
                }
                if (targetSemester) {
                    handleCourseDrop(payload, targetSemester);
                }
            } else if (sidebarZone && payload.type === 'semester-course') {
                e.preventDefault();
                e.stopPropagation();
                sidebarZone.classList.remove('drag-over');
                handleSidebarDrop(payload);
            }
        });

        // 5. Global Click Delegation inside Planner
        plannerTab.addEventListener('click', (e) => {
            // An action closes the phone menu. Saving leaves it open, because the button itself says that it saved.
            if (e.target.closest('.planner-header-right button:not(#btn-planner-save)')) setPlannerPhoneMenu(false);

            // Mode buttons
            const modeBtn = e.target.closest('#btn-planner-mode-custom, #btn-planner-mode-suggested');
            if (modeBtn) {
                currentMode = modeBtn.id === 'btn-planner-mode-custom' ? 'custom' : 'suggested';
                renderDegreePlanner();
                return;
            }

            // Rules toggle collapse
            const rulesToggle = e.target.closest('#planner-rules-toggle');
            if (rulesToggle) {
                const body = document.getElementById('planner-rules-body');
                const icon = document.getElementById('planner-rules-toggle-icon');
                if (body) {
                    const isCollapsed = body.classList.toggle('collapsed');
                    body.style.display = isCollapsed ? 'none' : 'flex';
                    if (icon) icon.style.transform = isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
                }
                return;
            }

            // Add/Remove Semester Manager Button
            const addSemBtn = e.target.closest('#btn-planner-add-semester');
            if (addSemBtn) {
                openSemesterManagerModal();
                return;
            }

            // Reset to Suggested Button
            const resetBtn = e.target.closest('#btn-planner-reset-suggested');
            if (resetBtn) {
                if (confirm('האם אתה בטוח שברצונך לאפס את התוכנית לשיבוץ המומלץ הרשמי של הפקולטה?')) {
                    resetPlanToSuggested();
                    currentMode = 'custom';
                    renderDegreePlanner();
                }
                return;
            }

            // Manual Save Button
            const saveBtn = e.target.closest('#btn-planner-save');
            if (saveBtn) {
                handleManualPlannerSave(saveBtn);
                return;
            }

            // Filter Pills (Primary base category + combinable Summer/Unassigned/English modifiers)
            const pill = e.target.closest('.planner-elective-filters .filter-pill');
            if (pill) {
                const modifier = pill.getAttribute('data-filter-modifier');
                const categoryAttr = pill.getAttribute('data-category');
                if (modifier === 'SUMMER' || categoryAttr === 'SUMMER') {
                    filterSummerOnly = !filterSummerOnly;
                } else if (modifier === 'UNASSIGNED' || categoryAttr === 'UNASSIGNED') {
                    filterUnassignedOnly = !filterUnassignedOnly;
                } else if (modifier === 'ENGLISH' || categoryAttr === 'ENGLISH') {
                    filterEnglishOnly = !filterEnglishOnly;
                } else {
                    selectedCategory = categoryAttr || 'ALL';
                }
                catalogVisibleCount = CATALOG_WINDOW_PAGE_SIZE;
                renderAddElectivesSection(getActivePlan(), buildCourseSemesterMap(getActivePlan()));
                return;
            }

            // Specialization Cluster Filter Pills
            const clusterPill = e.target.closest('.planner-cluster-pill');
            if (clusterPill) {
                e.preventDefault();
                e.stopPropagation();
                global._plannerClusterFilter = clusterPill.getAttribute('data-cluster') || 'ALL';
                catalogVisibleCount = CATALOG_WINDOW_PAGE_SIZE;
                renderAddElectivesSection(getActivePlan(), buildCourseSemesterMap(getActivePlan()));
                return;
            }

            // Load More Catalog Courses Click (Windowed rendering pagination)
            const loadMoreBtn = e.target.closest('#btn-catalog-load-more, .catalog-load-more-btn');
            if (loadMoreBtn) {
                catalogVisibleCount += CATALOG_WINDOW_PAGE_SIZE;
                renderAddElectivesSection(getActivePlan(), buildCourseSemesterMap(getActivePlan()));
                return;
            }

            // Move Course Action Sheet Click (⇄ button)
            const moveBtn = e.target.closest('.btn-card-move');
            if (moveBtn) {
                e.stopPropagation();
                const code = moveBtn.getAttribute('data-code');
                const semNum = parseFloat(moveBtn.getAttribute('data-semester'));
                openCourseActionSheet(code, semNum);
                return;
            }

            // Remove Course Click (✕ button)
            const removeBtn = e.target.closest('.btn-card-remove');
            if (removeBtn) {
                e.stopPropagation();
                const code = removeBtn.getAttribute('data-code');
                const semNum = parseFloat(removeBtn.getAttribute('data-semester'));
                handleSidebarDrop({
                    type: 'semester-course',
                    code: code,
                    sourceSemester: semNum
                });
                return;
            }

            // Add to Plan Click (+ button)
            const addBtn = e.target.closest('.btn-add-to-plan');
            if (addBtn) {
                e.stopPropagation();
                const code = addBtn.getAttribute('data-code');
                promptAddCourseToSemester(code);
                return;
            }

            // Add/Restore Specific Mandatory Course (+ הוסף)
            const restoreBtn = e.target.closest('.btn-restore-mandatory');
            if (restoreBtn) {
                e.stopPropagation();
                const code = restoreBtn.getAttribute('data-code');
                promptAddCourseToSemester(code);
                return;
            }

            // Restore All Missing Mandatory Courses
            const restoreAllBtn = e.target.closest('#btn-restore-all-mandatory');
            if (restoreAllBtn) {
                e.stopPropagation();
                restoreAllMissingMandatoryCourses();
                return;
            }

            // What-If GPA Simulator Toggle
            const whatIfBtn = e.target.closest('#btn-planner-what-if');
            if (whatIfBtn) {
                isWhatIfMode = !isWhatIfMode;
                whatIfBtn.classList.toggle('active', isWhatIfMode);
                whatIfBtn.style.background = isWhatIfMode ? '#ca8a04' : '';
                whatIfBtn.style.color = isWhatIfMode ? '#ffffff' : '#fde047';
                renderWhatIfBanner();
                saveCustomPlan();
                renderDegreePlanner();
                if (typeof global.saveState === 'function') global.saveState();
                if (typeof global.renderUI === 'function') global.renderUI();
                return;
            }

            // What-If Presets
            const presetBtn = e.target.closest('.btn-whatif-preset');
            if (presetBtn) {
                const preset = presetBtn.getAttribute('data-preset');
                if (preset === 'reset') {
                    whatIfGrades = {};
                    defaultWhatIfGrade = 85;
                } else {
                    const num = parseInt(preset, 10);
                    if (!isNaN(num)) {
                        defaultWhatIfGrade = num;
                        whatIfGrades = {};
                    }
                }
                renderWhatIfBanner();
                saveCustomPlan();
                renderDegreePlanner();
                if (typeof global.saveState === 'function') global.saveState();
                if (typeof global.renderUI === 'function') global.renderUI();
                return;
            }

            // Export Plan Button
            const exportBtn = e.target.closest('#btn-planner-export');
            if (exportBtn) {
                promptExportPlan();
                return;
            }

            // Graduation Clearance Audit Button
            const clearanceBtn = e.target.closest('#btn-open-graduation-clearance, #planner-rules-summary-badge');
            if (clearanceBtn) {
                openGraduationClearanceModal();
                return;
            }

            // Course Workload Override Button Click (⚡ button)
            const workloadBtn = e.target.closest('.btn-course-workload');
            if (workloadBtn) {
                e.stopPropagation();
                const code = workloadBtn.getAttribute('data-code');
                const altCode = workloadBtn.getAttribute('data-alt-code');
                const name = workloadBtn.getAttribute('data-name');
                const currentWl = workloadBtn.getAttribute('data-workload');
                openWorkloadEditPopover(code, altCode, name, currentWl);
                return;
            }

            // Sport Club Selector Button Click
            const sportClubBtn = e.target.closest('.btn-select-sport-club');
            if (sportClubBtn) {
                e.stopPropagation();
                const code = sportClubBtn.getAttribute('data-code');
                const semNum = parseFloat(sportClubBtn.getAttribute('data-semester'));
                openSportClubSelectorModal(code, semNum);
                return;
            }

            // Course card click/tap -> Open Course Details Modal (CheeseFork info, reviews, histograms & Technion++ resources)
            const card = e.target.closest('.planner-course-card, .planner-pool-item');
            if (card) {
                if (e.target.closest('.course-card-whatif-input, .btn-card-move, .btn-card-remove, .btn-add-to-plan, .btn-course-workload, .btn-select-sport-club')) return;

                const code = card.getAttribute('data-code');
                const altCode = card.getAttribute('data-alt-code');
                const targetCode = code || altCode;

                if (targetCode && typeof window.openCourseDetails === 'function') {
                    window.openCourseDetails(targetCode);
                }
                return;
            }
        });

        // 6. What-If input live updates
        plannerTab.addEventListener('input', (e) => {
            const whatIfInput = e.target.closest('.course-card-whatif-input');
            if (whatIfInput) {
                const code = whatIfInput.getAttribute('data-code');
                const val = parseFloat(whatIfInput.value);
                if (!isNaN(val) && val >= 0 && val <= 100) {
                    whatIfGrades[code] = val;
                } else if (whatIfInput.value === '') {
                    delete whatIfGrades[code];
                }
                renderWhatIfBanner();
            }
        });

        // 6. Search Input Delegation (Debounced 150ms with Technion Catalog Auto-Warmup)
        const searchInput = document.getElementById('planner-elective-search-input');
        if (searchInput) {
            searchInput.addEventListener('focus', () => {
                if (typeof window !== 'undefined' && typeof window.ensureCheeseForkDatabase === 'function') {
                    window.ensureCheeseForkDatabase();
                }
            });
            searchInput.addEventListener('input', (e) => {
                if (typeof window !== 'undefined' && typeof window.ensureCheeseForkDatabase === 'function') {
                    window.ensureCheeseForkDatabase();
                }
                if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
                searchDebounceTimer = setTimeout(() => {
                    searchQuery = e.target.value.trim();
                    catalogVisibleCount = CATALOG_WINDOW_PAGE_SIZE;
                    renderAddElectivesSection(getActivePlan(), buildCourseSemesterMap(getActivePlan()));
                }, 150);
            });
        }

        // 7. Track & Cohort Selector Change Listener (Auto-Refresh on Change)
        const trackSelect = document.getElementById('planner-track-select');
        if (trackSelect) {
            trackSelect.addEventListener('change', (e) => {
                selectedTrack = e.target.value;
                catalogVisibleCount = CATALOG_WINDOW_PAGE_SIZE;
                try {
                    localStorage.setItem(getScopedPlannerKey(PLANNER_TRACK_KEY), selectedTrack);
                } catch (err) {}

                // Non-destructively migrate custom degree plan to new track syllabus
                if (getPlan()) {
                    migratePlanToTrack(selectedTrack);
                    syncCompletedCoursesFromGameState();
                    saveCustomPlan(true);
                } else {
                    const targetSyllabus = getSuggestedCatalogForTrack(selectedTrack);
                    if (targetSyllabus) {
                        setPlan(JSON.parse(JSON.stringify(targetSyllabus)));
                        setUnassigned([]);
                        syncCompletedCoursesFromGameState();
                        saveCustomPlan(true);
                    }
                }

                renderDegreePlanner();
                if (typeof global.renderUI === 'function') global.renderUI();
                if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();

                let trackName = 'תשפ״ז - אוקטובר 2026';
                if (selectedTrack === 'year_2026') trackName = 'תשפ״ו - אוקטובר 2025';
                else if (selectedTrack === 'year_2025') trackName = 'תשפ״ה - אוקטובר 2024';
                else if (selectedTrack === 'year_2024') trackName = 'תשפ״ד - אוקטובר 2023';
                else if (selectedTrack === 'year_2027') trackName = 'תשפ״ז - אוקטובר 2026';
                else if (selectedTrack === 'barak') trackName = 'מסלול ברקים';
                showPlannerToast(`תוכנית/שנתון הלימודים עודכנה ורועננה אוטומטית: ${trackName} 🏛️`, false);
            });
        }

        // 8. Reservist Credit Deduction Toggle Listener
        const reservistToggle = document.getElementById('toggle-planner-reservist');
        if (reservistToggle && !reservistToggle.dataset.bound) {
            reservistToggle.dataset.bound = 'true';
            reservistToggle.addEventListener('change', (e) => {
                isReservistDeduction = e.target.checked;
                try {
                    localStorage.setItem(getScopedPlannerKey(PLANNER_RESERVIST_KEY), isReservistDeduction ? 'true' : 'false');
                } catch (err) {}
                renderDegreePlanner();
                showPlannerToast(isReservistDeduction ? 'הופעל פטור מילואים: הופחתו 2 נק״ז מדרישות התואר! 🎖️' : 'בוטל פטור מילואים: דרישות התואר חזרו ל-157.5 נק״ז.', true);
            });
        }

        // 8.b Atuda Tironut Toggle Listener
        const atudaToggle = document.getElementById('toggle-planner-atuda');
        if (atudaToggle && !atudaToggle.dataset.bound) {
            atudaToggle.dataset.bound = 'true';
            atudaToggle.addEventListener('change', (e) => {
                isAtudaTironut = e.target.checked;
                try {
                    localStorage.setItem(getScopedPlannerKey(PLANNER_ATUDA_KEY), isAtudaTironut ? 'true' : 'false');
                } catch (err) {}
                renderDegreePlanner();
                showPlannerToast(isAtudaTironut ? 'הופעלה הכרה בטירונות עתודאים: נוספו 2 נק״ז בינארי לתואר! 🪖' : 'בוטלה הכרה בטירונות עתודאים.', true);
            });
        }

        // 9. English Level Selector Listener
        const englishSelect = document.getElementById('select-planner-english-level');
        if (englishSelect && !englishSelect.dataset.bound) {
            englishSelect.dataset.bound = 'true';
            englishSelect.addEventListener('change', (e) => {
                const newLevel = e.target.value;
                applyEnglishLevelState(newLevel);
                renderDegreePlanner();
                if (typeof renderUI === 'function') renderUI();
                if (typeof renderFlowchartTree === 'function') renderFlowchartTree();

                let toastMsg = 'עודכנה הגדרת סיווג אנגלית.';
                if (newLevel === 'exempt_all') {
                    toastMsg = 'הופעל פטור מלא מקורסי שפה (134+): פטור מ-324033 ו-324032 (חובת 2 קורסי תוכן באנגלית חלה) 🇬🇧';
                } else if (newLevel === 'exempt_a') {
                    toastMsg = 'סיווג מתקדמים ב׳: פטור מ-324032. חובה ללמוד 324033 (3 נק״ז), המכסה 1 מתוך 2 קורסי האנגלית! 🇬🇧';
                } else {
                    toastMsg = 'סיווג מתקדמים א׳: ללא פטור משפה. נדרשים מתקדמים א׳ (324032) ומתקדמים ב׳ (324033). 🇬🇧';
                }
                showPlannerToast(toastMsg, true);
            });
        }

        // Support legacy toggle if present
        const englishToggle = document.getElementById('toggle-planner-english-exemption');
        if (englishToggle && !englishToggle.dataset.bound) {
            englishToggle.dataset.bound = 'true';
            englishToggle.addEventListener('change', (e) => {
                const newLevel = e.target.checked ? 'exempt_all' : 'none';
                applyEnglishLevelState(newLevel);
                renderDegreePlanner();
                if (typeof renderUI === 'function') renderUI();
                if (typeof renderFlowchartTree === 'function') renderFlowchartTree();
                showPlannerToast(e.target.checked ? 'הופעל פטור מקורסי שפה (134+).' : 'בוטל פטור מקורסי שפה.', true);
            });
        }

        // 10. Technion Classification Exam Selectors (Mechanics, Electricity, Math)
        ['mechanics', 'electricity', 'math'].forEach(type => {
            const selectEl = document.getElementById(`select-classification-${type}`);
            if (selectEl && !selectEl.dataset.bound) {
                selectEl.dataset.bound = 'true';
                selectEl.addEventListener('change', (e) => {
                    const newVal = e.target.value;
                    if (typeof setClassificationExamStatus === 'function') {
                        setClassificationExamStatus(type, newVal);
                    } else if (typeof localStorage !== 'undefined') {
                        localStorage.setItem(`semestero_classification_${type}`, newVal);
                        if (typeof updateClassificationExamsUI === 'function') updateClassificationExamsUI();
                    }
                });
            }
        });

        // 10b. Technion Classification Card Collapsible Toggle
        const classCardHeader = document.getElementById('planner-classification-header');
        const classCardBody = document.getElementById('planner-classification-body');
        const classToggleBtn = document.getElementById('btn-toggle-classification-card');

        function setClassificationCardCollapsed(collapsed, save = true) {
            if (!classCardBody || !classToggleBtn) return;
            classCardBody.style.display = collapsed ? 'none' : 'block';
            classToggleBtn.innerText = collapsed ? '◀' : '▼';
            classToggleBtn.title = collapsed ? 'הרחב בחינות סיווג' : 'צמצם בחינות סיווג';
            if (save) {
                try {
                    localStorage.setItem('semestero_classification_collapsed', collapsed ? 'true' : 'false');
                } catch (e) {}
            }
        }

        // Restore collapsed state: check localStorage
        const savedCollapsed = localStorage.getItem('semestero_classification_collapsed');
        if (savedCollapsed === 'true') {
            setClassificationCardCollapsed(true, false);
        }

        if (classCardHeader && !classCardHeader.dataset.bound) {
            classCardHeader.dataset.bound = 'true';
            classCardHeader.addEventListener('click', (e) => {
                if (e.target.closest('select') || e.target.closest('option')) return;
                const isCurrentlyCollapsed = classCardBody && classCardBody.style.display === 'none';
                setClassificationCardCollapsed(!isCurrentlyCollapsed, true);
            });
        }
    }

    // --------------------------------------------------------------------------
    // Interactive User Workload Popover (Micro-Input Editor)
    // --------------------------------------------------------------------------
    function openWorkloadEditPopover(code, altCode, name, currentScore) {
        let overlay = document.getElementById('workload-popover-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'workload-popover-overlay';
            overlay.className = 'workload-popover-overlay';
            document.body.appendChild(overlay);
        }

        const existingOverride = getCourseUserWorkload(code, altCode);
        const displayScore = existingOverride !== null ? existingOverride : currentScore;

        overlay.innerHTML = `
            <div class="workload-popover-box" onclick="event.stopPropagation();">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <h4 class="workload-popover-title" style="display: flex; align-items: center; gap: 8px;">${CHEESEFORK_ICONS.scaleBadge} הגדרת רמת עומס</h4>
                    <span style="font-size: 0.8rem; color: #38bdf8; font-family: monospace; background: rgba(56, 189, 248, 0.12); padding: 2px 8px; border-radius: 4px; border: 1px solid rgba(56, 189, 248, 0.3);">${escapeHtml(code)}</span>
                </div>
                <div class="workload-popover-desc">
                    <strong style="color: #f1f5f9; font-size: 0.92rem;">${escapeHtml(name)}</strong>
                </div>
                <div class="workload-popover-slider-wrap">
                    <div class="workload-slider-hero">
                        <span class="workload-slider-hero-num" id="workload-slider-num">${Number(displayScore).toFixed(1)}</span>
                        <span class="workload-slider-hero-max">/ 5.0</span>
                    </div>
                    <input type="range" id="workload-slider-val" class="workload-range-slider" min="1.0" max="5.0" step="0.5" value="${displayScore}">
                </div>
                <div class="workload-popover-actions">
                    <button type="button" class="btn btn-sm btn-primary" id="btn-workload-save" style="flex: 2; background: #0284c7; border-color: #38bdf8; font-weight: 700;">
                        שמירה
                    </button>
                    ${existingOverride !== null ? `
                    <button type="button" class="btn btn-sm btn-outline" id="btn-workload-reset" style="flex: 1; border-color: rgba(239, 68, 68, 0.5); color: #f87171;" title="איפוס לבייסליין המקורי">
                        איפוס
                    </button>
                    ` : ''}
                    <button type="button" class="btn btn-sm btn-secondary" id="btn-workload-cancel" style="flex: 1;">
                        ביטול
                    </button>
                </div>
            </div>
        `;

        overlay.style.display = 'flex';

        const sliderEl = overlay.querySelector('#workload-slider-val');
        const numDisplayEl = overlay.querySelector('#workload-slider-num');

        const updateSliderDisplay = (val) => {
            if (numDisplayEl) numDisplayEl.textContent = parseFloat(val).toFixed(1);
        };

        if (sliderEl) {
            sliderEl.addEventListener('input', (e) => {
                updateSliderDisplay(e.target.value);
            });
            sliderEl.focus();
        }

        // Close handlers
        const closePopover = () => {
            overlay.style.display = 'none';
            overlay.innerHTML = '';
        };

        overlay.onclick = closePopover;
        overlay.querySelector('#btn-workload-cancel').onclick = closePopover;

        overlay.querySelector('#btn-workload-save').onclick = () => {
            const val = parseFloat(sliderEl ? sliderEl.value : displayScore);
            if (!isNaN(val) && val > 0) {
                if (!setCourseUserWorkload(code, altCode, val)) return;
                closePopover();
                renderDegreePlanner();
                showPlannerToast(`עודכן דירוג עומס אישי לקורס ${name}: ${val} מתוך 5`, false);
            } else {
                closePopover();
            }
        };

        const resetBtn = overlay.querySelector('#btn-workload-reset');
        if (resetBtn) {
            resetBtn.onclick = () => {
                setCourseUserWorkload(code, altCode, null);
                closePopover();
                renderDegreePlanner();
                showPlannerToast(`דירוג העומס אופס לבייסליין המערכת לקורס ${name}`, false);
            };
        }
    }

    // --------------------------------------------------------------------------
    // Course Placement & Rejection Engine
    // --------------------------------------------------------------------------
    
    // --------------------------------------------------------------------------
    // Mobile Tap-to-Move Action Sheet (Touch Ergonomics)
    // --------------------------------------------------------------------------
    function openCourseActionSheet(courseCode, currentSemester) {
        const overlay = document.getElementById('planner-action-sheet-overlay');
        const sheet = document.getElementById('planner-action-sheet');
        if (!overlay || !sheet) return;

        let course = null;
        const plan = getActivePlan();
        if (currentSemester) {
            const sem = plan.find(s => s.semester === currentSemester);
            if (sem) course = (sem.courses || []).find(c => c.code === courseCode);
        }
        if (!course) {
            course = getUnassigned().find(c => c.code === courseCode) ||
                     (global.PLANNER_CATALOG ? global.PLANNER_CATALOG.ALL_COURSES_MAP[courseCode] : null);
        }
        if (!course) return;

        const currentLocText = currentSemester ? `משובץ בסמסטר ${currentSemester}` : `במאגר (לא משובץ)`;

        let semButtonsHtml = '';
        plan.forEach(s => {
            const semNum = s.semester;
            const isCurrent = semNum === currentSemester;
            const isSummer = s.isSummer === true || s.type === 'summer';
            const semTitle = semesterTitle(s);
            semButtonsHtml += `
                <button type="button" class="sheet-sem-btn ${isCurrent ? 'current' : ''}" data-target-sem="${semNum}">
                    ${escapeHtml(semTitle)} ${isCurrent ? '📍' : ''}
                </button>
            `;
        });

        sheet.innerHTML = `
            <div class="sheet-handle-bar"></div>
            <div class="sheet-header-title">${escapeHtml(course.name)}</div>
            <div class="sheet-header-sub">
                <span>קוד: ${escapeHtml(course.code)}</span>
                <span>•</span>
                <span>${course.credits} נק״ז</span>
                <span>•</span>
                <span style="color: #38bdf8;">${currentLocText}</span>
            </div>
            <div style="font-size: 0.82rem; font-weight: 700; color: #94a3b8; margin-bottom: 8px;">העבר לסמסטר:</div>
            <div class="sheet-semesters-grid">
                ${semButtonsHtml}
            </div>
            <div class="sheet-actions-row">
                ${currentSemester ? `
                    <button type="button" class="sheet-btn-remove" id="sheet-btn-remove-course">
                        🗑️ הסר מהתכנון (העבר למאגר)
                    </button>
                ` : ''}
                <button type="button" class="sheet-btn-cancel" id="sheet-btn-cancel">ביטול</button>
            </div>
        `;

        overlay.classList.add('active');

        const closeSheet = () => {
            overlay.classList.remove('active');
        };

        const cancelBtn = sheet.querySelector('#sheet-btn-cancel');
        if (cancelBtn) cancelBtn.onclick = closeSheet;

        overlay.onclick = (e) => {
            if (e.target === overlay) closeSheet();
        };

        const semBtns = sheet.querySelectorAll('.sheet-sem-btn');
        semBtns.forEach(btn => {
            btn.onclick = () => {
                const targetSem = parseFloat(btn.getAttribute('data-target-sem'));
                closeSheet();
                if (targetSem === currentSemester) return;
                handleCourseDrop({
                    type: currentSemester ? 'semester-course' : 'pool-course',
                    code: courseCode,
                    sourceSemester: currentSemester
                }, targetSem);
            };
        });

        const removeBtn = sheet.querySelector('#sheet-btn-remove-course');
        if (removeBtn) {
            removeBtn.onclick = () => {
                closeSheet();
                handleSidebarDrop({
                    type: 'semester-course',
                    code: courseCode,
                    sourceSemester: currentSemester
                });
            };
        }
    }

    // --------------------------------------------------------------------------
    // Plan Export Engine (Image PNG & Clean Print)
    // --------------------------------------------------------------------------
    function promptExportPlan() {
        const overlay = document.getElementById('planner-export-modal-overlay');
        if (!overlay) return;
        overlay.classList.add('active');
        if (global.ModalHelp && typeof global.ModalHelp.setupTriggerForModal === 'function') {
            global.ModalHelp.setupTriggerForModal('planner-export-modal');
        }

        if (!overlay._isBound) {
            overlay._isBound = true;

            const btnPng = document.getElementById('btn-choice-export-png');
            const btnPdf = document.getElementById('btn-choice-export-pdf');
            const btnClose = document.getElementById('btn-close-export-modal');

            const closeExportModal = () => {
                overlay.classList.remove('active');
            };

            if (btnClose) btnClose.onclick = closeExportModal;
            overlay.onclick = (e) => {
                if (e.target === overlay) closeExportModal();
            };

            if (btnPng) {
                btnPng.onclick = () => {
                    closeExportModal();
                    exportPlanToCanvasPNG();
                };
            }

            if (btnPdf) {
                btnPdf.onclick = () => {
                    closeExportModal();
                    setTimeout(() => {
                        window.print();
                    }, 150);
                };
            }
        }
    }

    function exportPlanToCanvasPNG() {
        try {
            const plan = getActivePlan();
            if (!plan || plan.length === 0) return;

            const canvas = document.createElement('canvas');
            canvas.width = 1920;
            canvas.height = 1080;
            const ctx = canvas.getContext('2d');

            // Dark RPG Canvas Background
            ctx.fillStyle = '#0b0f19';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            // Header Banner
            const grad = ctx.createLinearGradient(0, 0, 1920, 0);
            grad.addColorStop(0, '#0284c7');
            grad.addColorStop(1, '#1e3a8a');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, 1920, 80);

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 26px Arial, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText('🎓 טכניון - הפקולטה להנדסת מכונות | תוכנית לימודים לתואר ראשון', 1880, 50);

            ctx.font = '16px Arial, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(new Date().toLocaleDateString('he-IL'), 40, 50);

            // 8 Semesters Grid (2 rows x 4 cols)
            const colWidth = 430;
            const colGap = 35;
            const startX = 40;
            const rowHeight = 440;
            const startY = 110;

            const drawBox = (x, y, w, h, r) => {
                ctx.beginPath();
                if (ctx.roundRect) {
                    ctx.roundRect(x, y, w, h, r);
                } else {
                    ctx.rect(x, y, w, h);
                }
                ctx.fill();
                ctx.stroke();
            };

            plan.slice(0, 8).forEach((sem, idx) => {
                const colIdx = idx % 4;
                const rowIdx = Math.floor(idx / 4);
                const x = startX + colIdx * (colWidth + colGap);
                const y = startY + rowIdx * (rowHeight + 40);

                ctx.fillStyle = '#111827';
                ctx.strokeStyle = '#1e293b';
                ctx.lineWidth = 2;
                drawBox(x, y, colWidth, rowHeight, 10);

                ctx.fillStyle = '#38bdf8';
                ctx.font = 'bold 18px Arial, sans-serif';
                ctx.textAlign = 'right';
                ctx.fillText(semesterTitle(sem), x + colWidth - 15, y + 30);

                let semCr = 0;
                (sem.courses || []).forEach(c => semCr += Number(c.credits) || 0);
                ctx.fillStyle = '#94a3b8';
                ctx.font = '14px Arial, sans-serif';
                ctx.textAlign = 'left';
                ctx.fillText(`${semCr.toFixed(1)} נק״ז`, x + 15, y + 30);

                let curY = y + 45;
                const coursesToRender = (sem.courses || []).slice(0, 7);
                coursesToRender.forEach(c => {
                    const completed = isCourseCompleted(c.code, c.altCode);
                    ctx.fillStyle = completed ? 'rgba(16, 185, 129, 0.15)' : '#1e293b';
                    ctx.strokeStyle = completed ? '#10b981' : '#334155';
                    ctx.lineWidth = 1;
                    drawBox(x + 10, curY, colWidth - 20, 48, 6);

                    ctx.fillStyle = completed ? '#34d399' : '#f8fafc';
                    ctx.font = 'bold 13px Arial, sans-serif';
                    ctx.textAlign = 'right';
                    const rawName = c.name || c.title || c.code || 'קורס';
                    const courseName = rawName.length > 28 ? rawName.substring(0, 26) + '...' : rawName;
                    ctx.fillText(courseName, x + colWidth - 20, curY + 22);

                    ctx.fillStyle = '#94a3b8';
                    ctx.font = '12px Arial, sans-serif';
                    ctx.textAlign = 'right';
                    ctx.fillText(`${c.code} • ${c.credits || 0} נק״ז`, x + colWidth - 20, curY + 40);

                    if (completed) {
                        ctx.fillStyle = '#10b981';
                        ctx.font = 'bold 12px Arial, sans-serif';
                        ctx.textAlign = 'left';
                        ctx.fillText('✓ הושלם', x + 20, curY + 30);
                    }

                    curY += 54;
                });

                if ((sem.courses || []).length > 7) {
                    const extra = (sem.courses || []).length - 7;
                    ctx.fillStyle = '#38bdf8';
                    ctx.font = 'bold 12px Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText(`+ עוד ${extra} קורסים בסמסטר זה`, x + (colWidth / 2), curY + 16);
                }
            });

            const link = document.createElement('a');
            link.download = `Technion_ME_Degree_Plan_${new Date().toISOString().split('T')[0]}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
            showPlannerToast('✓ תמונת התוכנית נוצרה והורדה בהצלחה!', false);
        } catch (err) {
            console.error('[Export Plan PNG] Error:', err);
            showPlannerToast('שגיאה בייצוא תמונת התכנון.');
        }
    }

    function resolveCourseObject(code) {
        if (!code) return null;
        const cKeys = new Set(getNormalizedCodes(code, code));

        // 1. Unassigned courses
        let found = getUnassigned().find(c => {
            const uKeys = getNormalizedCodes(c.code, c.altCode);
            return uKeys.some(k => cKeys.has(k));
        });
        if (found) return { ...found };

        // 2. ELECTIVE_CATALOG
        if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ELECTIVE_CATALOG) {
            for (const cat of Object.keys(global.PLANNER_CATALOG.ELECTIVE_CATALOG)) {
                found = (global.PLANNER_CATALOG.ELECTIVE_CATALOG[cat] || []).find(c => {
                    const uKeys = getNormalizedCodes(c.code, c.altCode);
                    return uKeys.some(k => cKeys.has(k));
                });
                if (found) return { ...found };
            }
        }

        // 3. ALL_COURSES_MAP
        if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP) {
            for (const k of cKeys) {
                if (global.PLANNER_CATALOG.ALL_COURSES_MAP[k]) {
                    return { ...global.PLANNER_CATALOG.ALL_COURSES_MAP[k] };
                }
            }
        }

        // 4. Global gameState
        if (global.gameState && global.gameState.courses) {
            for (const k of cKeys) {
                if (global.gameState.courses[k]) {
                    return { ...global.gameState.courses[k] };
                }
            }
        }

        // 5. SUGGESTED_MANDATORY_SYLLABUS & Suggested Tracks
        const suggestedCatalogs = [
            getSuggestedCatalogForTrack(selectedTrack),
            global.PLANNER_CATALOG ? global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS : null,
            global.PLANNER_CATALOG ? global.PLANNER_CATALOG.SUGGESTED_BARAK_SYLLABUS : null
        ];
        for (const cat of suggestedCatalogs) {
            if (!cat) continue;
            for (const sem of cat) {
                found = (sem.courses || []).find(c => {
                    const uKeys = getNormalizedCodes(c.code, c.altCode);
                    return uKeys.some(k => cKeys.has(k));
                });
                if (found) return { ...found, type: 'mandatory' };
            }
        }

        // 6. CHEESEFORK_DB / Technion-wide course catalog (2,784 Technion courses)
        let cf = null;
        if (typeof window !== 'undefined' && typeof window.findCheeseForkCourse === 'function') {
            for (const k of cKeys) {
                cf = window.findCheeseForkCourse(k);
                if (cf) break;
            }
        }
        if (!cf && typeof window !== 'undefined' && Array.isArray(window.CHEESEFORK_DB)) {
            cf = window.CHEESEFORK_DB.find(item => {
                const itemKeys = getNormalizedCodes(item.code6, item.rawNum);
                return itemKeys.some(nk => cKeys.has(nk));
            });
        }
        if (!cf && typeof CHEESEFORK_DB !== 'undefined' && Array.isArray(CHEESEFORK_DB)) {
            cf = CHEESEFORK_DB.find(item => {
                const itemKeys = getNormalizedCodes(item.code6, item.rawNum);
                return itemKeys.some(nk => cKeys.has(nk));
            });
        }
        if (cf) {
            const detectedType = cf.detectedType || (cf.faculty && (cf.faculty.includes('ספורט') || cf.faculty.includes('גופני')) ? 'sports' : (cf.faculty && (cf.faculty.includes('הומניסטיים') || cf.faculty.includes('אמנות')) ? 'humanities' : 'elective'));
            return {
                code: cf.code6 || cf.rawNum,
                altCode: cf.rawNum || cf.code6,
                name: cf.name,
                credits: typeof cf.credits === 'number' ? cf.credits : (parseFloat(cf.credits) || 3.0),
                faculty: cf.faculty || '',
                syllabus: cf.syllabus || '',
                prereqsRaw: cf.prereqsRaw || (typeof cf.prereqs === 'string' ? cf.prereqs : ''),
                prereqs: cf.parsedPrereqs || (typeof cf.prereqs === 'string' ? (cf.prereqs.match(/\d{5,8}/g) || []) : (cf.prerequisites || [])),
                type: detectedType,
                list: detectedType === 'sports' ? 'SPORTS' : (detectedType === 'humanities' ? 'MALAG' : 'E'),
                isTechnionWide: true
            };
        }

        return null;
    }

    function handleCourseDrop(data, targetSemester) {
        if (!getPlan()) return;

        const targetSemObj = getPlan().find(s => s.semester === targetSemester);
        if (!targetSemObj) return;

        let courseObj = null;
        let sourceSemester = null;

        if (data.type === 'semester-course') {
            sourceSemester = data.sourceSemester;
            if (sourceSemester === targetSemester) return; // Same column, no-op

            const sourceSemObj = getPlan().find(s => s.semester === sourceSemester);
            if (!sourceSemObj) return;

            const courseIdx = (sourceSemObj.courses || []).findIndex(c => {
                const keys = getNormalizedCodes(c.code, c.altCode);
                return keys.includes(data.code);
            });
            if (courseIdx === -1) return;
            courseObj = sourceSemObj.courses[courseIdx];

            if (isCourseCompleted(courseObj.code, courseObj.altCode)) {
                showPlannerToast(`הקורס "${courseObj.name}" כבר הושלם ואינו ניתן להזזה.`);
                return;
            }
        } else {
            courseObj = resolveCourseObject(data.code);

            if (!courseObj) {
                console.warn('[Planner] Could not resolve course for drop:', data.code);
                return;
            }

            if (isCourseCompleted(courseObj.code, courseObj.altCode)) {
                showPlannerToast(`הקורס "${courseObj.name}" כבר הושלם ואינו ניתן לשיבוץ חוזר.`);
                return;
            }

            // Check if already placed in plan
            const cKeys = new Set(getNormalizedCodes(courseObj.code, courseObj.altCode));
            const alreadyInPlan = getPlan().some(s => (s.courses || []).some(c => {
                const placedKeys = getNormalizedCodes(c.code, c.altCode);
                return placedKeys.some(k => cKeys.has(k));
            }));
            if (alreadyInPlan) {
                showPlannerToast(`הקורס "${courseObj.name}" כבר משובץ בתוכנית.`);
                return;
            }
        }

        if (!courseObj) return;

        // Build temporary map excluding moving course
        const activeCourseMap = buildCourseSemesterMap(getPlan());
        if (sourceSemester !== null) {
            getNormalizedCodes(courseObj.code, courseObj.altCode).forEach(k => {
                delete activeCourseMap[k];
            });
        }

        // === PREREQUISITE & TERM OFFERING VALIDATION ===
        const prereqStatus = checkPrerequisites(courseObj, targetSemester, activeCourseMap);
        const dependentViolations = getDownstreamDependentViolations(courseObj, targetSemester, getPlan());
        const isWinter = (global.semesterTerm(targetSemester) === 'winter' && !targetSemObj.isSummer);
        const isSpring = (global.semesterTerm(targetSemester) === 'spring' && !targetSemObj.isSummer);
        const isSummer = targetSemObj.isSummer || targetSemObj.type === 'summer';
        const isIntl = !!(global.gameState && global.gameState.isInternationalStudent);

        const termInfo = global.PLANNER_CATALOG && global.PLANNER_CATALOG.COURSE_TERM_OFFERINGS 
            ? (global.PLANNER_CATALOG.COURSE_TERM_OFFERINGS[courseObj.code] || (courseObj.altCode && global.PLANNER_CATALOG.COURSE_TERM_OFFERINGS[courseObj.altCode]))
            : null;

        const violations = [];
        if (!prereqStatus.valid) {
            violations.push({
                type: 'prereqs',
                title: 'חסימת קדם: דרישות קדם טרם הושלמו',
                message: `לא ניתן לשבץ את "${courseObj.name}" בסמסטר ${targetSemester} לפני קורסי הקדם שלו: ${prereqStatus.missing.join(', ')}`,
                codes: prereqStatus.missingCodes
            });
        }

        if (dependentViolations.length > 0) {
            const depList = dependentViolations.map(d => `• ${d.dependentCourse.name} (${d.dependentCourse.code}) בסמסטר ${d.dependentSemester}`).join('\n');
            violations.push({
                type: 'dependent_violation',
                title: 'חסימת הזזה: קורס המשך תלוי בקורס זה כקדם',
                message: `לא ניתן להעביר את "${courseObj.name}" לסמסטר ${targetSemester} מכיוון שקורסים הבאים תלויים בו כקדם ומשובצים בסמסטר מוקדם או זהה:\n${depList}`
            });
        }

        if (termInfo && termInfo.terms) {
            let termAllowed = false;
            if (isWinter && (termInfo.terms.includes('winter') || (isIntl && termInfo.terms.includes('winter_intl')))) termAllowed = true;
            if (isSpring && termInfo.terms.includes('spring')) termAllowed = true;
            if (isSummer && termInfo.terms.includes('summer')) termAllowed = true;
            if (termInfo.terms.includes('both')) termAllowed = true;

            if (!termAllowed) {
                violations.push({
                    type: 'term',
                    title: 'הגבלת מועד קורס (קורס חד-שנתי)',
                    message: `הקורס "${courseObj.name}" ${termInfo.note || 'אינו מוצע בסמסטר זה'}.`
                });
            }
        }

        // Summer semester availability verification
        if (isSummer) {
            const summerCheck = global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSummer
                ? global.PLANNER_CATALOG.isCourseOfferedInSummer(courseObj.code, courseObj)
                : { offered: true, note: '' };
            if (!summerCheck.offered) {
                if (!violations.some(v => v.type === 'term' || v.type === 'summer_offering')) {
                    violations.push({
                        type: 'summer_offering',
                        title: 'קורס אינו מוצע בסמסטר קיץ ☀️',
                        message: `הקורס "${courseObj.name}" (${courseObj.code}) אינו נפתח בסמסטר קיץ בטכניון (${summerCheck.note}).`
                    });
                }
            }
        }

        const applyPlacement = (hasOverride = false) => {
            if (data.type === 'semester-course') {
                const sourceSemObj = getPlan().find(s => s.semester === sourceSemester);
                const courseIdx = (sourceSemObj.courses || []).findIndex(c => {
                    const keys = getNormalizedCodes(c.code, c.altCode);
                    return keys.includes(data.code);
                });
                if (courseIdx !== -1) {
                    const [moved] = sourceSemObj.courses.splice(courseIdx, 1);
                    if (sourceSemester !== null && sourceSemester !== targetSemester) {
                        moved.movedFromSemester = sourceSemester;
                    }
                    if (hasOverride) moved.hasOverride = true;
                    checkAndApplySeasonalCode(moved, targetSemester, targetSemObj);
                    if (!targetSemObj.courses) targetSemObj.courses = [];
                    targetSemObj.courses.push(moved);
                }
            } else {
                const newCourse = { ...courseObj };
                if (hasOverride) newCourse.hasOverride = true;
                checkAndApplySeasonalCode(newCourse, targetSemester, targetSemObj);
                if (!targetSemObj.courses) targetSemObj.courses = [];
                const isMandatory = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS &&
                    global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS.some(s => (s.courses || []).some(c => {
                        const keys = getNormalizedCodes(c.code, c.altCode);
                        return keys.includes(newCourse.code) || (newCourse.altCode && keys.includes(newCourse.altCode));
                    })));
                if (isMandatory || courseObj.type === 'mandatory') {
                    newCourse.type = 'mandatory';
                }
                targetSemObj.courses.push(newCourse);
                const cKeys = new Set(getNormalizedCodes(data.code, data.code));
                setUnassigned(getUnassigned().filter(c => {
                    const uKeys = getNormalizedCodes(c.code, c.altCode);
                    return !uKeys.some(k => cKeys.has(k));
                }));
            }

            unremoveCourseFromGameState(courseObj.code, courseObj.altCode);
            pruneEmptyLastDragSemester();
            syncCourseToGameState(courseObj, targetSemester);
            saveCustomPlan(true);
            renderDegreePlanner();
            if (typeof window.renderUI === 'function') window.renderUI();
            if (hasOverride) {
                showPlannerToast(`אושר שיבוץ חריג עבור "${courseObj.name}" בסמסטר ${targetSemester} ⚡`, false);
            } else if (prereqStatus.unchecked) {
                tellUnchecked(courseObj);
            }
        };

        if (violations.length > 0) {
            const onlyPrereqBlock = violations.every(v => v.type === 'prereqs');
            const autoPlan = onlyPrereqBlock
                ? computePrerequisiteAutoPlacementPlan(courseObj, targetSemester, getPlan())
                : null;
            const isStrictBlocked = violations.some(v => v.type === 'prereqs' || v.type === 'dependent_violation' || v.type === 'term' || v.type === 'summer_offering');

            highlightMissingPrerequisites(
                prereqStatus.missingCodes || [],
                (autoPlan && autoPlan.feasible && autoPlan.items.length > 0)
                    ? `🧩 לקורס "${courseObj.name}" חסרים ${autoPlan.items.length} קדמים — האם לשבץ אותם בסמסטרים קודמים?`
                    : (isStrictBlocked
                        ? `❌ חסימת שיבוץ: לא ניתן לשבץ את הקורס בסמסטר זה!`
                        : `התראת שיבוץ עבור "${courseObj.name}" בסמסטר ${targetSemester}`),
                targetSemester,
                true
            );

            const applyAutoPrereqPlacement = (chosenSemByCode = {}) => {
                if (!autoPlan || !autoPlan.feasible || !autoPlan.items.length) return false;
                const simPlan = JSON.parse(JSON.stringify(getPlan()));
                let simUnassigned = JSON.parse(JSON.stringify(getUnassigned()));
                const touchedCourses = [];

                for (let i = 0; i < autoPlan.items.length; i++) {
                    const item = autoPlan.items[i];
                    const itemKeys = new Set(getNormalizedCodes(item.code, item.altCode));
                    const chosenSem = Number(chosenSemByCode[item.code] !== undefined ? chosenSemByCode[item.code] : item.suggestedSemester);
                    const targetSemEntry = simPlan.find(s => Number(s.semester) === chosenSem);
                    if (!targetSemEntry) {
                        showPlannerToast(`סמסטר יעד ${chosenSem} לא נמצא עבור "${item.name}".`);
                        return false;
                    }

                    let movedOrNew = null;
                    simPlan.forEach(s => {
                        if (!Array.isArray(s.courses)) return;
                        for (let idx = s.courses.length - 1; idx >= 0; idx--) {
                            const existing = s.courses[idx];
                            const eKeys = getNormalizedCodes(existing.code, existing.altCode);
                            if (eKeys.some(k => itemKeys.has(k))) {
                                const [extracted] = s.courses.splice(idx, 1);
                                movedOrNew = extracted;
                            }
                        }
                    });

                    if (!movedOrNew) {
                        movedOrNew = { ...item.courseObj };
                        simUnassigned = simUnassigned.filter(uc => !getNormalizedCodes(uc.code, uc.altCode).some(k => itemKeys.has(k)));
                    } else if (item.fromSemester && Number(item.fromSemester) !== chosenSem) {
                        movedOrNew.movedFromSemester = Number(item.fromSemester);
                    }

                    checkAndApplySeasonalCode(movedOrNew, chosenSem, targetSemEntry);
                    targetSemEntry.courses = targetSemEntry.courses || [];
                    targetSemEntry.courses.push(movedOrNew);
                    touchedCourses.push({ course: movedOrNew, sem: chosenSem });
                }

                // Transactional validation across placed prereq chain before mutating live customPlan
                const simMap = buildCourseSemesterMap(simPlan);
                for (let i = 0; i < touchedCourses.length; i++) {
                    const { course: placedC, sem: placedSem } = touchedCourses[i];
                    const check = checkPrerequisites(placedC, placedSem, simMap);
                    if (!check.valid) {
                        showPlannerToast(`לא ניתן לשבץ את "${placedC.name}" בסמסטר ${placedSem} לפני הקדמים שלו (${check.missing.join(', ')}).`);
                        return false;
                    }
                }
                const targetSemInSim = simPlan.find(s => Number(s.semester) === Number(targetSemester));
                const checkTarget = checkPrerequisites(courseObj, Number(targetSemester), simMap);
                if (!checkTarget.valid || !targetSemInSim) {
                    showPlannerToast(`לאחר השינוי עדיין חסרים קדמים עבור "${courseObj.name}": ${checkTarget.missing.join(', ')}`);
                    return false;
                }

                // Commit validated plan and place the target course
                setPlan(simPlan);
                setUnassigned(simUnassigned);
                reconcileFacultyCourseLists(getPlan(), getUnassigned());
                touchedCourses.forEach(({ course: tc, sem: tSem }) => {
                    unremoveCourseFromGameState(tc.code, tc.altCode);
                    syncCourseToGameState(tc, tSem);
                });

                // Place the original course cleanly into the updated customPlan
                if (data.type === 'semester-course') {
                    const srcSem = getPlan().find(s => Number(s.semester) === Number(sourceSemester));
                    const dstSem = getPlan().find(s => Number(s.semester) === Number(targetSemester));
                    if (srcSem && dstSem) {
                        const cIdx = (srcSem.courses || []).findIndex(c => getNormalizedCodes(c.code, c.altCode).includes(data.code));
                        if (cIdx !== -1) {
                            const [mv] = srcSem.courses.splice(cIdx, 1);
                            if (Number(sourceSemester) !== Number(targetSemester)) mv.movedFromSemester = sourceSemester;
                            checkAndApplySeasonalCode(mv, targetSemester, dstSem);
                            dstSem.courses = dstSem.courses || [];
                            dstSem.courses.push(mv);
                        }
                    }
                } else {
                    const dstSem = getPlan().find(s => Number(s.semester) === Number(targetSemester));
                    if (dstSem) {
                        const newC = { ...courseObj };
                        checkAndApplySeasonalCode(newC, targetSemester, dstSem);
                        const isMand = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS &&
                            global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS.some(s => (s.courses || []).some(c => {
                                const keys = getNormalizedCodes(c.code, c.altCode);
                                return keys.includes(newC.code) || (newC.altCode && keys.includes(newC.altCode));
                            })));
                        if (isMand || courseObj.type === 'mandatory') newC.type = 'mandatory';
                        dstSem.courses = dstSem.courses || [];
                        dstSem.courses.push(newC);
                        const dKeys = new Set(getNormalizedCodes(data.code, data.code));
                        setUnassigned(getUnassigned().filter(c => !getNormalizedCodes(c.code, c.altCode).some(k => dKeys.has(k))));
                    }
                }

                reconcileFacultyCourseLists(getPlan(), getUnassigned());
                unremoveCourseFromGameState(courseObj.code, courseObj.altCode);
                syncCourseToGameState(courseObj, targetSemester);
                saveCustomPlan(true);
                renderDegreePlanner();
                if (typeof window.renderUI === 'function') window.renderUI();
                showPlannerToast(`✓ שובצו ${touchedCourses.length} קורסי קדם בסמסטרים קודמים + "${courseObj.name}" בסמסטר ${targetSemester}!`, false);
                return true;
            };

            openCoursePlacementGuardModal(courseObj, targetSemester, sourceSemester, data, violations, isStrictBlocked ? null : applyPlacement, autoPlan, applyAutoPrereqPlacement);
            return;
        }

        applyPlacement(false);
    }

    function handleSidebarDrop(data) {
        if (!getPlan()) return;
        if (data.type !== 'semester-course') return;

        const sourceSemester = data.sourceSemester;
        const sourceSemObj = getPlan().find(s => s.semester === sourceSemester);
        if (!sourceSemObj) return;

        const courseIdx = (sourceSemObj.courses || []).findIndex(c => {
            const keys = getNormalizedCodes(c.code, c.altCode);
            return keys.includes(data.code);
        });
        if (courseIdx === -1) return;

        const course = sourceSemObj.courses[courseIdx];
        if (isCourseCompleted(course.code, course.altCode)) {
            showPlannerToast(`הקורס "${course.name}" כבר הושלם ואינו ניתן להסרה.`);
            return;
        }

        const [removedCourse] = sourceSemObj.courses.splice(courseIdx, 1);
        const remKeys = new Set(getNormalizedCodes(removedCourse.code, removedCourse.altCode));
        if (!getUnassigned().some(c => {
            const uKeys = getNormalizedCodes(c.code, c.altCode);
            return uKeys.some(k => remKeys.has(k));
        })) {
            setUnassigned([...getUnassigned(), removedCourse]);
        }

        // Synchronize removal to Course Tree (gameState.courses)
        pruneEmptyLastDragSemester();
        syncCourseToGameState(removedCourse, 0);

        saveCustomPlan();
        renderDegreePlanner();
        showPlannerToast(`הקורס "${removedCourse.name}" הוסר מהתכנון והועבר לרשימת הקורסים שלא שובצו.`, false);
    }

    // --------------------------------------------------------------------------
    // Mandatory Courses Quick-Restore Engine
    // --------------------------------------------------------------------------
    function restoreMandatoryCourse(code, targetSem) {
        if (!code || !getPlan()) return;
        const course = resolveCourseObject(code);
        if (!course) return;

        unremoveCourseFromGameState(course.code, course.altCode);

        let targetSemester = targetSem;
        if (!targetSemester) {
            const suggestedCatalog = getSuggestedCatalogForTrack(selectedTrack) || global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS || [];
            for (const s of suggestedCatalog) {
                if ((s.courses || []).some(c => c.code === code || c.altCode === code)) {
                    targetSemester = s.semester;
                    break;
                }
            }
        }
        if (!targetSemester) targetSemester = 1;

        let semObj = getPlan().find(s => s.semester === targetSemester);
        if (!semObj) {
            semObj = getPlan()[0];
        }

        const rawMKeys = [...getNormalizedCodes(course.code, course.altCode)];
        if (Array.isArray(course.variants)) {
            course.variants.forEach(v => rawMKeys.push(...getNormalizedCodes(v.code, v.altCode)));
        }
        const mKeys = new Set(rawMKeys);
        const alreadyPlaced = (semObj.courses || []).some(c => {
            const cKeys = getNormalizedCodes(c.code, c.altCode);
            return cKeys.some(k => mKeys.has(k));
        });

        if (!alreadyPlaced) {
            semObj.courses.push({
                code: course.code,
                altCode: course.altCode || null,
                name: course.name,
                credits: course.credits,
                type: 'mandatory',
                prereqs: course.prereqs || [],
                ...(course.variantGroupId ? { variantGroupId: course.variantGroupId } : {}),
                ...(Array.isArray(course.variants) ? { variants: course.variants } : {})
            });
        }

        // Remove from unassignedCourses if present
        setUnassigned(getUnassigned().filter(c => {
            const uKeys = getNormalizedCodes(c.code, c.altCode);
            return !uKeys.some(k => mKeys.has(k));
        }));

        syncCourseToGameState(course, semObj.semester);
        saveCustomPlan(true);
        renderDegreePlanner();
        showPlannerToast(`✓ הקורס "${course.name}" שוחזר בהצלחה לסמסטר ${semObj.semester}!`, false);
    }

    function restoreAllMissingMandatoryCourses() {
        if (!getPlan()) return;
        const suggestedCatalog = getSuggestedCatalogForTrack(selectedTrack) || global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS || [];
        const placedCodes = new Set();
        getPlan().forEach(sem => {
            (sem.courses || []).forEach(c => {
                getNormalizedCodes(c.code, c.altCode).forEach(k => placedCodes.add(k));
            });
        });

        let count = 0;
        suggestedCatalog.forEach(sem => {
            let semObj = getPlan().find(s => s.semester === sem.semester);
            if (!semObj) return;

            (sem.courses || []).forEach(course => {
                const rawKeys = [...getNormalizedCodes(course.code, course.altCode)];
                if (Array.isArray(course.variants)) {
                    course.variants.forEach(v => rawKeys.push(...getNormalizedCodes(v.code, v.altCode)));
                }
                const mKeys = new Set(rawKeys);
                if (Array.from(mKeys).some(k => placedCodes.has(k))) return;
                const anyVariantCompleted = isCourseCompleted(course.code, course.altCode) ||
                    (Array.isArray(course.variants) && course.variants.some(v => isCourseCompleted(v.code, v.altCode)));
                if (anyVariantCompleted) return;

                semObj.courses.push({
                    code: course.code,
                    altCode: course.altCode || null,
                    name: course.name,
                    credits: course.credits,
                    type: 'mandatory',
                    prereqs: course.prereqs || [],
                    ...(course.variantGroupId ? { variantGroupId: course.variantGroupId } : {}),
                    ...(Array.isArray(course.variants) ? { variants: course.variants } : {})
                });

                mKeys.forEach(k => placedCodes.add(k));

                setUnassigned(getUnassigned().filter(c => {
                    const uKeys = getNormalizedCodes(c.code, c.altCode);
                    return !uKeys.some(k => mKeys.has(k));
                }));

                unremoveCourseFromGameState(course.code, course.altCode);
                syncCourseToGameState(course, semObj.semester);
                count++;
            });
        });

        if (count > 0) {
            saveCustomPlan(true);
            renderDegreePlanner();
            showPlannerToast(`✓ שוחזרו בהצלחה ${count} קורסי חובה לסמסטרים המומלצים!`, false);
        } else {
            showPlannerToast('כל קורסי החובה כבר משובצים בתוכנית.', false);
        }
    }

    // Interactive Non-Blocking Semester Selector Modal
    function promptAddCourseToSemester(code) {
        const course = resolveCourseObject(code);

        if (!course || !getPlan()) return;

        // Check completion
        if (isCourseCompleted(course.code, course.altCode)) {
            showPlannerToast(`הקורס "${course.name}" כבר הושלם ואינו ניתן לשיבוץ חוזר.`);
            return;
        }

        const existingModal = document.getElementById('planner-sem-picker-modal');
        if (existingModal) existingModal.remove();

        const activeMap = buildCourseSemesterMap(getPlan());

        const modal = document.createElement('div');
        modal.id = 'planner-sem-picker-modal';
        modal.className = 'modal-backdrop active';
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(10, 15, 29, 0.88); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; z-index: 100060; padding: 16px; direction: rtl;';

        const semButtons = getPlan().map(s => {
            const semNum = s.semester;
            const isSummer = s.isSummer === true || s.type === 'summer';
            const semTitle = semesterTitle(s);
            const prereqCheck = checkPrerequisites(course, semNum, activeMap);
            const isValidPrereq = prereqCheck.valid;
            const depViolations = getDownstreamDependentViolations(course, semNum, getPlan());
            const isValidDep = depViolations.length === 0;
            const summerCheck = isSummer && global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSummer
                ? global.PLANNER_CATALOG.isCourseOfferedInSummer(course.code, course)
                : { offered: true, note: '' };
            const isSummerBlocked = isSummer && !summerCheck.offered;
            const isIntl = !!(global.gameState && global.gameState.isInternationalStudent);
            const termCheck = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSemester)
                ? global.PLANNER_CATALOG.isCourseOfferedInSemester(course.code, course, semNum, isIntl)
                : { offered: true, note: '' };
            const isTermBlocked = !termCheck.offered;

            const isValid = isValidPrereq && isValidDep && !isSummerBlocked && !isTermBlocked;

            let statusText = '✓ זמין לשיבוץ';
            let statusColor = '#34d399';
            let borderColor = 'rgba(56, 189, 248, 0.35)';
            let bgColor = 'rgba(15, 23, 42, 0.7)';
            let canAutoPlace = false;
            if (!isValidPrereq) {
                if (isValidDep && !isSummerBlocked && !isTermBlocked) {
                    const autoProbe = computePrerequisiteAutoPlacementPlan(course, semNum, getPlan(), true);
                    if (autoProbe && autoProbe.feasible && autoProbe.items.length > 0) {
                        canAutoPlace = true;
                        statusText = `🧩 חסרים ${autoProbe.items.length} קדמים (לשבץ אוטומטית?)`;
                        statusColor = '#fbbf24';
                        borderColor = 'rgba(251, 191, 36, 0.45)';
                        bgColor = 'rgba(251, 191, 36, 0.08)';
                    }
                }
                if (!canAutoPlace) {
                    statusText = '⛔ חסום (קדמים חסרים)';
                    statusColor = '#ef4444';
                    borderColor = 'rgba(239, 68, 68, 0.35)';
                    bgColor = 'rgba(239, 68, 68, 0.08)';
                }
            } else if (!isValidDep) {
                statusText = '⛔ חסום (קורס המשך)';
                statusColor = '#ef4444';
                borderColor = 'rgba(239, 68, 68, 0.35)';
                bgColor = 'rgba(239, 68, 68, 0.08)';
            } else if (isSummerBlocked) {
                statusText = '⛔ לא מוצע בקיץ';
                statusColor = '#ef4444';
                borderColor = 'rgba(239, 68, 68, 0.35)';
                bgColor = 'rgba(239, 68, 68, 0.08)';
            } else if (isTermBlocked) {
                statusText = '⛔ לא מוצע בסמסטר זה';
                statusColor = '#ef4444';
                borderColor = 'rgba(239, 68, 68, 0.35)';
                bgColor = 'rgba(239, 68, 68, 0.08)';
            }

            const isStrictlyBlocked = (!isValidPrereq && !canAutoPlace) || !isValidDep || isSummerBlocked || isTermBlocked;

            return `
                <button type="button" class="btn btn-outline sem-choice-btn" data-semester="${semNum}" ${isStrictlyBlocked ? 'disabled="disabled"' : ''} style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 12px; border-radius: 8px; border: 1px solid ${borderColor}; background: ${bgColor}; cursor: ${isStrictlyBlocked ? 'not-allowed' : 'pointer'}; opacity: ${isStrictlyBlocked ? '0.45' : '1'}; transition: all 0.15s ease;">
                    <span style="font-weight: 700; color: #f8fafc; font-size: 0.95rem;">${escapeHtml(semTitle)}</span>
                    <span style="font-size: 0.72rem; color: ${statusColor}; margin-top: 4px; font-weight: 600;">${statusText}</span>
                </button>
            `;
        }).join('');

        modal.innerHTML = `
            <div class="modal-card" style="max-width: 480px; width: 90%; background: #0f172a; border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 14px; padding: 22px; box-shadow: 0 10px 30px rgba(0,0,0,0.8);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 10px;">
                    <h3 style="font-size: 1.05rem; color: #f8fafc; margin: 0;">שיבוץ קורס: ${escapeHtml(course.name)}</h3>
                    <button type="button" class="btn-close-picker" style="background: none; border: none; color: #94a3b8; font-size: 1.2rem; cursor: pointer;">✕</button>
                </div>
                <p style="font-size: 0.80rem; color: #cbd5e1; margin-bottom: 14px; line-height: 1.4;">
                    בחר את הסמסטר הרצוי לשיבוץ הקורס (${course.credits} נק״ז):
                </p>
                <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin-bottom: 16px;">
                    ${semButtons}
                </div>
                <div style="display: flex; justify-content: flex-end;">
                    <button type="button" class="btn btn-secondary btn-close-picker">ביטול</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        const closeModal = () => modal.remove();
        modal.querySelectorAll('.btn-close-picker').forEach(b => b.addEventListener('click', closeModal));
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal();
        });

        modal.querySelectorAll('.sem-choice-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled) return;
                const chosenSem = parseFloat(btn.getAttribute('data-semester'));
                closeModal();
                unremoveCourseFromGameState(course.code, course.altCode);
                handleCourseDrop({ type: 'pool-elective', code: course.code }, chosenSem);
            });
        });
    }

    // --------------------------------------------------------------------------
    // Public API
    // --------------------------------------------------------------------------
    global.DegreePlanner = {
        openGraduationClearanceModal: openGraduationClearanceModal,
        openGraduationAuditModal: openGraduationClearanceModal,
        saveCustomPlan: saveCustomPlan,
        saveNow: handleManualPlannerSave,
        openSportClubSelectorModal: openSportClubSelectorModal,
        init: initPlannerState,
        render: renderDegreePlanner,
        renderDegreePlanner: renderDegreePlanner,
        evaluateDegreeRules: evaluateDegreeRules,
        getCustomPlan: getPlan,
        getUnassignedCourses: getUnassigned,
        resetPlanToSuggested: resetPlanToSuggested,
        restoreAllMissingMandatoryCourses: restoreAllMissingMandatoryCourses,
        restoreMandatoryCourse: restoreMandatoryCourse,
        checkPrerequisites: checkPrerequisites,
        isCourseCompleted: isCourseCompleted,
        getCourseGrade: getCourseGrade,
        resolveCourseObject: resolveCourseObject,
        renderAddElectivesSection: renderAddElectivesSection,
        setSearchQuery: (q) => { searchQuery = q; },
        getSearchQuery: () => searchQuery,
        getFilterState: () => ({ category: selectedCategory, summerOnly: filterSummerOnly, unassignedOnly: filterUnassignedOnly, englishOnly: filterEnglishOnly }),        adoptPlanFromState: function(plan, unassigned, options) {
            const isAdir = isAdirAuthenticated();
            const fromSync = Boolean(options && options.fromSync);
            const forceSave = Boolean(options && options.forceSave);
            if (Array.isArray(plan) && plan.length > 0) {
                const beforePlanJson = JSON.stringify([getPlan(), getUnassigned()]);
                setPlan(JSON.parse(JSON.stringify(plan)));
                setUnassigned(Array.isArray(unassigned) ? JSON.parse(JSON.stringify(unassigned)) : []);
                if (typeof global.normalizeLegacySummerNine === 'function') {
                    global.normalizeLegacySummerNine(global.gameState);
                }
                if (getPlan()) {
                    getPlan().forEach(sem => {
                        sem.courses = (sem.courses || []).filter(c => !isPurgedCourse(c.code, c.altCode));
                    });
                }
                setUnassigned(getUnassigned().filter(c => !isPurgedCourse(c.code, c.altCode)));
                reconcileFacultyCourseLists(getPlan(), getUnassigned());
                if (!fromSync) syncCompletedCoursesFromGameState();
                const afterPlanJson = JSON.stringify([getPlan(), getUnassigned()]);
                if (fromSync) {
                    removeOldPlanCopies();
                } else if (forceSave || afterPlanJson !== beforePlanJson) {
                    saveCustomPlan(true);
                }
                renderDegreePlanner();
            } else if (!isAdir && !fromSync) {
                this.resetToCleanSyllabus();
            }
        },
        // After a backup or an imported file replaced gameState
        adoptRestoredState: function() {
            if (getPlan()) this.adoptPlanFromState(getPlan(), getUnassigned(), { forceSave: true });
        },
        resetToCleanSyllabus: function() {
            if (!global.PLANNER_CATALOG) return;
            try {
                isReservistDeduction = localStorage.getItem(getScopedPlannerKey(PLANNER_RESERVIST_KEY)) === 'true';
                isAtudaTironut = localStorage.getItem(getScopedPlannerKey(PLANNER_ATUDA_KEY)) === 'true';
                const savedLevel = localStorage.getItem(getScopedPlannerKey(PLANNER_ENGLISH_LEVEL_KEY));
                applyEnglishLevelState((savedLevel === 'exempt_all' || savedLevel === 'exempt_a') ? savedLevel : 'none');
                const savedTrack = localStorage.getItem(getScopedPlannerKey(PLANNER_TRACK_KEY));
                selectedTrack = (savedTrack === 'year_2025' || savedTrack === 'year_2024' || savedTrack === 'year_2027' || savedTrack === 'year_2026' || savedTrack === 'barak') ? savedTrack : 'year_2026';
            } catch (e) {
                isReservistDeduction = false;
                isAtudaTironut = false;
                englishLevel = 'none';
                isEnglishExemption = false;
                selectedTrack = 'year_2026';
            }
            const targetSyllabus = getSuggestedCatalogForTrack(selectedTrack);
            const resolvedSyllabus = targetSyllabus || global.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS;
            setPlan(JSON.parse(JSON.stringify(resolvedSyllabus)));
            setUnassigned([]);
            restoreGameStateSemestersForSyllabus(resolvedSyllabus);
            syncCompletedCoursesFromGameState();
            saveCustomPlan(true);
            renderDegreePlanner();
        },
        syncFromGameState: () => {
            initPlannerState(true);
            renderDegreePlanner();
        },
        syncPlannerToTree: syncPlannerToTree,
        syncTreeToPlanner: () => {
            const beforePlanJson = JSON.stringify([getPlan(), getUnassigned()]);
            syncAllCoursesFromGameState();
            if (JSON.stringify([getPlan(), getUnassigned()]) !== beforePlanJson) {
                saveCustomPlan(true);
            }
            renderDegreePlanner();
        },
        removeCourse: (code) => {
            if (!code) return;
            const keys = new Set(getNormalizedCodes(code, code));
            if (getPlan()) {
                getPlan().forEach(sem => {
                    sem.courses = (sem.courses || []).filter(c => {
                        const cKeys = getNormalizedCodes(c.code, c.altCode);
                        return !cKeys.some(k => keys.has(k));
                    });
                });
            }
            setUnassigned(getUnassigned().filter(c => {
                const uKeys = getNormalizedCodes(c.code, c.altCode);
                return !uKeys.some(k => keys.has(k));
            }));
            pruneEmptyLastDragSemester();
            saveCustomPlan(true);
            renderDegreePlanner();
        },
        getNextRegularSemesterNumber: () => getNextRegularSemesterNumber(),
        // Can this course move to this semester? Changes nothing.
        checkCourseMove: function(code, targetSemester, plan) {
            if (!getPlan()) initPlannerState();
            if (!plan) plan = getPlan();
            let semNum = parseFloat(targetSemester);
            if (!code || !plan || isNaN(semNum) || semNum < 1) return { valid: false, message: '' };

            const cKeys = new Set(getNormalizedCodes(code, code));
            const isThis = x => getNormalizedCodes(x.code, x.altCode).some(k => cKeys.has(k));
            let course = null;
            plan.forEach(sem => (sem.courses || []).forEach(x => { if (isThis(x)) course = x; }));
            if (!course) course = getUnassigned().find(isThis) || resolveCourseObject(code);
            if (!course) {
                console.warn('[DegreePlanner.checkCourseMove] Course could not be resolved:', code);
                return { valid: false, message: `הקורס ${code} לא נמצא` };
            }
            const refuse = message => ({ valid: false, message, course, semester: semNum });

            const planWithoutCourse = plan.map(sem => ({ ...sem, courses: (sem.courses || []).filter(x => !isThis(x)) }));
            const activeMap = buildCourseSemesterMap(planWithoutCourse);
            // The credit rule reads the active plan, and the course must not count towards its own requirement
            let prereqCheck;
            try {
                planUnderCheck = planWithoutCourse;
                prereqCheck = checkPrerequisites(course, semNum, activeMap);
            } finally {
                planUnderCheck = null;
            }
            if (!prereqCheck.valid) {
                return refuse(`לא ניתן לשבץ את "${course.name}" בסמסטר ${semNum}: קורסי קדם חסרים (${prereqCheck.missing.join(', ')})`);
            }
            const dep = getDownstreamDependentViolations(course, semNum, planWithoutCourse)[0];
            if (dep) {
                return refuse(`לא ניתן להעביר את "${course.name}" לסמסטר ${semNum}: הקורס "${dep.dependentCourse.name}" משובץ בסמסטר ${dep.dependentSemester} ותלוי בו כקדם!`);
            }
            const isIntl = !!(global.gameState && global.gameState.isInternationalStudent);
            if (global.PLANNER_CATALOG && typeof global.PLANNER_CATALOG.isCourseOfferedInSemester === 'function') {
                const termCheck = global.PLANNER_CATALOG.isCourseOfferedInSemester(course.code, course, semNum, isIntl);
                if (!termCheck.offered) {
                    return refuse(`לא ניתן לשבץ את "${course.name}" בסמסטר ${semNum}: ${termCheck.note || 'הקורס אינו מוצע בסמסטר זה'}`);
                }
            }
            return { valid: true, message: '', course, semester: semNum, unchecked: prereqCheck.unchecked };
        },
        // Checks one move and returns the plan as it would look afterwards, so that the next move can be checked against it. Changes nothing.
        previewCourseMove: function(code, targetSemester, plan) {
            const move = this.checkCourseMove(code, targetSemester, plan);
            if (!move.valid) return move;
            const cKeys = new Set(getNormalizedCodes(code, code));
            const after = (plan || getPlan()).map(sem => ({ ...sem, courses: (sem.courses || []).filter(x => !getNormalizedCodes(x.code, x.altCode).some(k => cKeys.has(k))) }));
            const target = after.find(s => Number(s.semester) === move.semester);
            if (target) target.courses.push(move.course);
            else after.push({ semester: move.semester, isSummer: move.semester % 1 !== 0, courses: [move.course] });
            return { ...move, plan: after };
        },
        setCourseSemester: function(code, targetSemester) {
            // Check first: a refused move must leave the plan exactly as it was
            const move = this.checkCourseMove(code, targetSemester);
            if (!move.valid) {
                console.warn('[DegreePlanner.setCourseSemester] Move refused:', move.message);
                if (move.message && typeof showPlannerToast === 'function') showPlannerToast(`❌ ${move.message}`, true);
                return false;
            }
            const foundCourse = move.course;
            const semNum = move.semester;

            // Remove the course from its old place
            const cKeys = new Set(getNormalizedCodes(code, code));
            const isOther = x => !getNormalizedCodes(x.code, x.altCode).some(k => cKeys.has(k));
            getPlan().forEach(sem => { sem.courses = (sem.courses || []).filter(isOther); });
            setUnassigned(getUnassigned().filter(isOther));

            let targetSemObj = getPlan().find(s => Number(s.semester) === Number(semNum));
            if (!targetSemObj) {
                const isSummer = semNum % 1 !== 0;
                const yearNum = Math.ceil(Math.floor(semNum) / 2);
                const hebrewYears = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳'];
                const yearLabel = hebrewYears[yearNum - 1] || `${yearNum}`;
                targetSemObj = {
                    semester: semNum,
                    ...(isSummer ? { yearLabel } : {}),
                    label: isSummer ? `שנה ${yearLabel} - סמסטר קיץ ☀️` : `סמסטר ${semNum}`,
                    title: isSummer ? `סמסטר קיץ ${yearLabel}` : `סמסטר ${semNum}`,
                    isSummer: isSummer,
                    courses: []
                };
                getPlan().push(targetSemObj);
                const getSemOrder = (s) => Number(s) || 1;
                getPlan().sort((a, b) => getSemOrder(a.semester) - getSemOrder(b.semester));
            }
            targetSemObj.courses = targetSemObj.courses || [];
            targetSemObj.courses.push(foundCourse);

            pruneEmptyLastDragSemester();

            // 3. Update in gameState.courses
            syncCourseToGameState(foundCourse, semNum);

            // 4. Save and re-render
            saveCustomPlan(true);
            if (typeof global.saveState === 'function') {
                global.saveState(true);
            }
            if (typeof global.syncNotionSemesterFilterOptions === 'function') {
                global.syncNotionSemesterFilterOptions();
            }
            renderDegreePlanner();
            if (typeof syncPlannerToTree === 'function') {
                syncPlannerToTree(false);
            }
            if (typeof global.renderFlowchartTree === 'function') {
                global.renderFlowchartTree();
            }
            if (typeof global.renderUI === 'function') {
                global.renderUI();
            }
            if (typeof global.notifyStateChanged === 'function') {
                global.notifyStateChanged({ source: 'planner' });
            }
            if (move.unchecked) tellUnchecked(foundCourse);
            return true;
        },
        moveCourseToNewSemester: function(code) {
            if (!getPlan()) initPlannerState();
            if (!getPlan()) return { ok: false, semester: 9, message: '' };
            const nextSemNum = getNextRegularSemesterNumber();
            const move = this.checkCourseMove(code, nextSemNum);
            if (!move.valid) {
                console.warn('[DegreePlanner.moveCourseToNewSemester] Move refused:', move.message);
                if (move.message && typeof showPlannerToast === 'function') showPlannerToast(`❌ ${move.message}`, true);
                return { ok: false, semester: nextSemNum, message: move.message || '' };
            }

            const cKeys = new Set(getNormalizedCodes(code, code));
            const isThis = x => getNormalizedCodes(x.code, x.altCode).some(k => cKeys.has(k));
            let previousSemester = 0;
            getPlan().forEach(sem => {
                if ((sem.courses || []).some(isThis)) previousSemester = Number(sem.semester) || 0;
            });
            if (!previousSemester && global.gameState && global.gameState.courses) {
                const gc = Object.values(global.gameState.courses).find(c => c && isThis(c));
                if (gc && Number(gc.semester) >= 1) previousSemester = Number(gc.semester);
            }

            const foundCourse = move.course;
            const newSemObj = appendNextRegularSemesterToPlan({ createdByMapDrag: true });
            const createdSemester = newSemObj.semester;

            // Remove from old place
            getPlan().forEach(sem => {
                if (Number(sem.semester) === Number(createdSemester)) return;
                sem.courses = (sem.courses || []).filter(x => !isThis(x));
            });
            setUnassigned(getUnassigned().filter(x => !isThis(x)));
            newSemObj.courses = [foundCourse];

            syncCourseToGameState(foundCourse, createdSemester);
            saveCustomPlan(true);
            if (typeof global.saveState === 'function') global.saveState(true);
            if (typeof global.syncNotionSemesterFilterOptions === 'function') global.syncNotionSemesterFilterOptions();
            renderDegreePlanner();
            if (typeof syncPlannerToTree === 'function') syncPlannerToTree(false);
            if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
            if (typeof global.renderUI === 'function') global.renderUI();
            if (typeof global.notifyStateChanged === 'function') global.notifyStateChanged({ source: 'planner' });
            if (move.unchecked) tellUnchecked(foundCourse);

            return {
                ok: true,
                semester: createdSemester,
                previousSemester,
                createdSemester,
                course: foundCourse
            };
        },
        undoMoveToNewSemester: function(code, previousSemester, createdSemester) {
            if (!getPlan()) initPlannerState();
            if (!getPlan()) return false;

            const cKeys = new Set(getNormalizedCodes(code, code));
            const isThis = x => getNormalizedCodes(x.code, x.altCode).some(k => cKeys.has(k));
            let foundCourse = null;
            getPlan().forEach(sem => {
                (sem.courses || []).forEach(x => { if (!foundCourse && isThis(x)) foundCourse = x; });
                sem.courses = (sem.courses || []).filter(x => !isThis(x));
            });
            if (!foundCourse) foundCourse = getUnassigned().find(isThis) || resolveCourseObject(code);
            if (!foundCourse) return false;

            const prevSemNum = Number(previousSemester) || 0;
            if (prevSemNum > 0) {
                setUnassigned(getUnassigned().filter(x => !isThis(x)));
                let prevSemObj = getPlan().find(s => Number(s.semester) === prevSemNum);
                if (!prevSemObj) {
                    const isSummer = prevSemNum % 1 !== 0;
                    const yearNum = Math.ceil(Math.floor(prevSemNum) / 2);
                    const hebrewYears = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳'];
                    const yearLabel = hebrewYears[yearNum - 1] || `${yearNum}`;
                    prevSemObj = {
                        semester: prevSemNum,
                        ...(isSummer ? { yearLabel } : {}),
                        label: isSummer ? `שנה ${yearLabel} - סמסטר קיץ ☀️` : `סמסטר ${prevSemNum}`,
                        title: isSummer ? `סמסטר קיץ ${yearLabel}` : `סמסטר ${prevSemNum}`,
                        isSummer: isSummer,
                        courses: []
                    };
                    getPlan().push(prevSemObj);
                    getPlan().sort((a, b) => (Number(a.semester) || 1) - (Number(b.semester) || 1));
                }
                prevSemObj.courses = prevSemObj.courses || [];
                prevSemObj.courses.push(foundCourse);
            } else if (!getUnassigned().some(isThis)) {
                setUnassigned([...getUnassigned(), foundCourse]);
            }

            syncCourseToGameState(foundCourse, prevSemNum);

            if (createdSemester !== undefined && createdSemester !== null && Number(createdSemester) > 8) {
                const idx = getPlan().findIndex(s => Number(s.semester) === Number(createdSemester));
                if (idx !== -1 && (!Array.isArray(getPlan()[idx].courses) || getPlan()[idx].courses.length === 0)) {
                    getPlan().splice(idx, 1);
                }
            }
            pruneEmptyLastDragSemester();

            saveCustomPlan(true);
            if (typeof global.saveState === 'function') global.saveState(true);
            if (typeof global.syncNotionSemesterFilterOptions === 'function') global.syncNotionSemesterFilterOptions();
            renderDegreePlanner();
            if (typeof syncPlannerToTree === 'function') syncPlannerToTree(false);
            if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
            if (typeof global.renderUI === 'function') global.renderUI();
            if (typeof global.notifyStateChanged === 'function') global.notifyStateChanged({ source: 'planner' });
            return true;
        },
        calculateCourseWorkload: calculateCourseWorkload,
        calculateSemesterWorkload: calculateSemesterWorkload,
        setCourseUserWorkload: setCourseUserWorkload,
        getCourseUserWorkload: getCourseUserWorkload,
        isCourseOfferedInSummer: (code, obj) => {
            return global.PLANNER_CATALOG && global.PLANNER_CATALOG.isCourseOfferedInSummer
                ? global.PLANNER_CATALOG.isCourseOfferedInSummer(code, obj)
                : { offered: true, note: '' };
        },
        parseTechnionPrereqExpression: parseTechnionPrereqExpression,
        computePrerequisiteAutoPlacementPlan: computePrerequisiteAutoPlacementPlan,
        getNormalizedCodes: getNormalizedCodes
    };

    // --------------------------------------------------------------------------
    // Seasonal Code Adaptation & Course Placement Guard
    // --------------------------------------------------------------------------
    function checkAndApplySeasonalCode(course, targetSemesterNum, targetSemObj) {
        if (!global.PLANNER_CATALOG || !global.PLANNER_CATALOG.SEASONAL_COURSE_MAPPINGS) return;
        const sm = global.PLANNER_CATALOG.SEASONAL_COURSE_MAPPINGS;
        const entry = sm[course.code] || (course.altCode && sm[course.altCode]);
        if (!entry) return;

        const isWinter = global.semesterTerm(targetSemesterNum) === 'winter' && !targetSemObj.isSummer;
        const isSpring = global.semesterTerm(targetSemesterNum) === 'spring' && !targetSemObj.isSummer;

        if (isWinter && entry.winter && course.code !== entry.winter) {
            course.code = entry.winter;
            if (entry.altWinter) course.altCode = entry.altWinter;
            showPlannerToast(`קוד הקורס הותאם לסמסטר חורף: ${entry.winter}`, false);
        } else if (isSpring && entry.spring && course.code !== entry.spring) {
            course.code = entry.spring;
            if (entry.altSpring) course.altCode = entry.altSpring;
            showPlannerToast(`קוד הקורס הותאם לסמסטר אביב: ${entry.spring}`, false);
        }
    }

    function openCoursePlacementGuardModal(courseObj, targetSemester, sourceSemester, data, violations, onConfirmPlacement, autoPlan = null, onAutoPlacePrereqs = null) {
        let modal = document.getElementById('planner-placement-guard-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'planner-placement-guard-modal';
            modal.className = 'modal-backdrop';
            modal.style.cssText = 'position: fixed; inset: 0; background: rgba(10, 15, 29, 0.85); backdrop-filter: blur(8px); display: none; align-items: center; justify-content: center; z-index: 100060; padding: 16px; direction: rtl;';
            document.body.appendChild(modal);
        }

        const onlyPrereqBlock = violations.every(v => v.type === 'prereqs');
        const canAutoPlace = Boolean(onlyPrereqBlock && autoPlan && autoPlan.feasible && Array.isArray(autoPlan.items) && autoPlan.items.length > 0 && typeof onAutoPlacePrereqs === 'function');
        const isStrictBlocked = !canAutoPlace && (violations.some(v => v.type === 'prereqs' || v.type === 'dependent_violation' || v.type === 'term' || v.type === 'summer_offering') || !onConfirmPlacement);

        const violationItemsHtml = violations.map(v => `
            <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px;">
                <div style="color: #f87171; font-weight: bold; font-size: 0.85rem; margin-bottom: 3px;">⛔ ${escapeHtml(v.title)}</div>
                <div style="color: #cbd5e1; font-size: 0.8rem; line-height: 1.4; white-space: pre-line;">${escapeHtml(v.message)}</div>
            </div>
        `).join('');

        const formatSemLabel = (sNum) => {
            const semObj = (getPlan() || []).find(s => Number(s.semester) === Number(sNum));
            if (semObj && (semObj.isSummer || semObj.type === 'summer')) {
                return semObj.title || `קיץ ${semObj.yearLabel || sNum}`;
            }
            return global.semesterName(sNum);
        };

        const autoPlaceRowsHtml = canAutoPlace ? autoPlan.items.map(item => {
            const badgeHtml = item.action === 'move'
                ? `<span style="font-size: 0.68rem; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 4px; padding: 1px 6px;">↔️ העברה מסמ׳ ${escapeHtml(String(item.fromSemester))}</span>`
                : `<span style="font-size: 0.68rem; font-weight: 700; color: #34d399; background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 4px; padding: 1px 6px;">➕ הוספה לתוכנית</span>`;
            const optsHtml = (item.validSemesters || []).map(sNum =>
                `<option value="${sNum}" ${Number(sNum) === Number(item.suggestedSemester) ? 'selected' : ''}>${escapeHtml(formatSemLabel(sNum))}</option>`
            ).join('');
            return `
                <div class="prereq-auto-row" style="display: flex; align-items: center; justify-content: space-between; gap: 10px; background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 8px; padding: 8px 10px;">
                    <div style="display: flex; flex-direction: column; gap: 3px; min-width: 0;">
                        <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                            <span style="color: #f8fafc; font-weight: 700; font-size: 0.82rem;">${escapeHtml(item.name)}</span>
                            <span style="color: #94a3b8; font-size: 0.72rem; font-family: 'JetBrains Mono', monospace;">${escapeHtml(item.code)}</span>
                        </div>
                        <div style="display: flex; align-items: center; gap: 6px;">
                            ${badgeHtml}
                            <span style="color: #94a3b8; font-size: 0.72rem;">${item.credits} נק״ז${item.relation === 'coreq' ? ' • צמוד' : ''}</span>
                        </div>
                    </div>
                    <select class="prereq-auto-sem-select" data-code="${escapeHtml(item.code)}" aria-label="סמסטר יעד עבור ${escapeHtml(item.name)}" style="background: #1e293b; color: #f8fafc; border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 6px; padding: 5px 8px; font-size: 0.78rem; font-weight: 700; flex-shrink: 0;">
                        ${optsHtml}
                    </select>
                </div>
            `;
        }).join('') : '';

        modal.innerHTML = `
            <div class="modal-card" style="background: #161c2e; border: 1px solid ${canAutoPlace ? '#f59e0b' : (isStrictBlocked ? '#ef4444' : '#334155')}; border-radius: 12px; padding: 22px; width: 90%; max-width: 500px; direction: rtl; box-shadow: 0 10px 30px rgba(0,0,0,0.6);">
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 12px;">
                    <span style="font-size: 1.4rem;">${canAutoPlace ? '🧩' : (isStrictBlocked ? '⛔' : '⚠️')}</span>
                    <h3 style="margin: 0; font-size: 1.1rem; color: #f8fafc; font-weight: 700;">${canAutoPlace ? 'חסרים קורסי קדם — לשבץ בסמסטרים קודמים?' : (isStrictBlocked ? 'חסימת שיבוץ קורס' : 'התראת שיבוץ קורס')}: ${escapeHtml(courseObj.name)}</h3>
                </div>
                <div style="font-size: 0.82rem; color: #94a3b8; margin-bottom: 14px;">
                    ניסית לשבץ את הקורס ב<strong>סמסטר ${targetSemester}</strong>, אך התגלו המגבלות הבאות:
                </div>
                <div style="margin-bottom: 16px;">
                    ${violationItemsHtml}
                </div>
                ${canAutoPlace ? `
                    <div style="background: rgba(245, 158, 11, 0.10); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 8px; padding: 12px; margin-bottom: 16px;">
                        <div style="color: #fde68a; font-weight: 700; font-size: 0.85rem; margin-bottom: 8px;">
                            האם ברצונך לשבץ את קורסי הקדם הבאים בסמסטרים קודמים?
                        </div>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            ${autoPlaceRowsHtml}
                        </div>
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 8px;">
                        <button type="button" id="btn-guard-autoplace-prereqs" style="background: #10b981; border: none; color: #ffffff; padding: 10px 16px; border-radius: 8px; font-weight: 700; font-size: 0.88rem; cursor: pointer; width: 100%; transition: all 0.15s ease;">
                            ✅ כן, שבץ את הקדמים בסמסטרים קודמים ואת הקורס בסמסטר ${targetSemester}
                        </button>
                        <button type="button" id="btn-guard-cancel" style="background: #1e293b; border: 1px solid #475569; color: #cbd5e1; padding: 9px 14px; border-radius: 8px; font-weight: 600; font-size: 0.85rem; cursor: pointer; width: 100%; transition: all 0.15s ease;">
                            ✕ לא, בטל פעולה והשאר במקומו
                        </button>
                    </div>
                ` : (isStrictBlocked ? `
                    ${autoPlan && autoPlan.earliestFeasibleTargetSemester ? `
                        <div style="background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; padding: 9px 12px; margin-bottom: 10px; text-align: center; color: #7dd3fc; font-size: 0.8rem; font-weight: 600;">
                            💡 ניתן לשבץ קורס זה (יחד עם הקדמים שלו) החל מסמסטר ${autoPlan.earliestFeasibleTargetSemester}.
                        </div>
                    ` : ''}
                    <div style="background: rgba(239, 68, 68, 0.18); border: 1px solid rgba(239, 68, 68, 0.5); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; text-align: center;">
                        <div style="color: #f87171; font-weight: 800; font-size: 0.88rem; margin-bottom: 2px;">⛔ שיבוץ זה אינו מורשה</div>
                        <div style="color: #fecaca; font-size: 0.80rem;">${autoPlan && autoPlan.unresolvableReason ? escapeHtml(autoPlan.unresolvableReason) : 'אין אפשרות לשבץ קורס בסמסטר שאינו מוצע בו או לפני קורסי הקדם שלו.'}</div>
                    </div>
                    <button type="button" id="btn-guard-cancel" style="background: #2563eb; border: none; color: #ffffff; padding: 10px 16px; border-radius: 6px; font-weight: 700; font-size: 0.88rem; cursor: pointer; width: 100%; transition: all 0.15s ease;">
                        ✕ הבנתי, בטל פעולה והשאר את הקורס במקומו
                    </button>
                ` : `
                    <div style="font-size: 0.82rem; color: #f1f5f9; font-weight: 600; margin-bottom: 12px;">
                        מה ברצונך לעשות?
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 8px;">
                        <button type="button" id="btn-guard-override" style="background: rgba(251, 191, 36, 0.2); border: 1px solid #fbbf24; color: #fbbf24; padding: 9px 14px; border-radius: 6px; font-weight: bold; font-size: 0.85rem; cursor: pointer; text-align: right; transition: all 0.15s ease;">
                            ⚡ שבץ בכל זאת (אישור חריג)
                        </button>
                        <button type="button" id="btn-guard-cancel" style="background: #1e293b; border: 1px solid #475569; color: #cbd5e1; padding: 9px 14px; border-radius: 6px; font-weight: 600; font-size: 0.85rem; cursor: pointer; text-align: right; transition: all 0.15s ease;">
                            ✕ בטל פעולה והשאר את הקורס במקומו
                        </button>
                    </div>
                `)}
            </div>
        `;

        modal.style.display = 'flex';

        const autoPlaceBtn = document.getElementById('btn-guard-autoplace-prereqs');
        if (autoPlaceBtn && typeof onAutoPlacePrereqs === 'function') {
            autoPlaceBtn.onclick = () => {
                const chosenSemByCode = {};
                modal.querySelectorAll('.prereq-auto-sem-select').forEach(sel => {
                    const code = sel.getAttribute('data-code');
                    if (code) chosenSemByCode[code] = parseFloat(sel.value);
                });
                const ok = onAutoPlacePrereqs(chosenSemByCode);
                if (ok) modal.style.display = 'none';
            };
        }
        const overrideBtn = document.getElementById('btn-guard-override');
        if (overrideBtn) {
            overrideBtn.onclick = () => {
                modal.style.display = 'none';
                if (typeof onConfirmPlacement === 'function') onConfirmPlacement(true);
            };
        }
        document.getElementById('btn-guard-cancel').onclick = () => {
            modal.style.display = 'none';
        };
    }

    function migratePlanToTrack(newTrack) {
        const newSyllabus = getSuggestedCatalogForTrack(newTrack);
        if (!newSyllabus || !getPlan()) return;

        const placedKeys = new Set();
        getPlan().forEach(s => {
            (s.courses || []).forEach(c => {
                getNormalizedCodes(c.code, c.altCode).forEach(k => placedKeys.add(k));
            });
        });
        getUnassigned().forEach(c => {
            getNormalizedCodes(c.code, c.altCode).forEach(k => placedKeys.add(k));
        });

        newSyllabus.forEach(sem => {
            (sem.courses || []).forEach(sc => {
                const scKeys = getNormalizedCodes(sc.code, sc.altCode);
                const isAlreadyPresent = scKeys.some(k => placedKeys.has(k));
                if (!isAlreadyPresent && !isPurgedCourse(sc.code, sc.altCode)) {
                    setUnassigned([...getUnassigned(), { ...sc }]);
                    scKeys.forEach(k => placedKeys.add(k));
                }
            });
        });

        saveCustomPlan();
        if (typeof global.saveState === 'function') global.saveState(true);
    }

    // Global Action Helpers for UI Interaction
    global.addSummerSemesterAfter = function(afterSemesterNum) {
        if (!getPlan()) initPlannerState();
        if (!getPlan()) return;
        const afterIdx = getPlan().findIndex(s => s.semester === afterSemesterNum);
        if (afterIdx === -1) return;

        const nextSem = getPlan()[afterIdx + 1];
        if (nextSem && (nextSem.isSummer || nextSem.type === 'summer')) {
            showPlannerToast('כבר קיים סמסטר קיץ לאחר סמסטר זה!');
            return;
        }

        const yearNumber = Math.ceil(Math.floor(afterSemesterNum) / 2);
        const hebrewLetters = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ז׳', 'ח׳'];
        const yearLabel = hebrewLetters[yearNumber - 1] || `${yearNumber}`;

        const newSummerSem = {
            semester: afterSemesterNum + 0.5,
            isSummer: true,
            type: 'summer',
            yearLabel: yearLabel,
            title: `סמסטר קיץ ${yearLabel}`,
            targetCredits: 10.0,
            courses: []
        };

        getPlan().splice(afterIdx + 1, 0, newSummerSem);
        saveCustomPlan(true);
        renderDegreePlanner();
        if (typeof syncPlannerToTree === 'function') syncPlannerToTree(false);
        if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
        if (typeof global.renderUI === 'function') global.renderUI();
        if (typeof global.notifyStateChanged === 'function') {
            global.notifyStateChanged({ source: 'planner' });
        }
        showPlannerToast(`סמסטר קיץ ${yearLabel} נוסף בהצלחה! ☀️`, false);
    };

    global.deleteSemester = function(semNum) {
        if (!getPlan()) initPlannerState();
        if (!getPlan()) return;
        const semIdx = getPlan().findIndex(s => s.semester === semNum);
        if (semIdx === -1) return;
        const sem = getPlan()[semIdx];
        const isSummer = sem.isSummer === true || sem.type === 'summer';
        const semTitle = semesterTitle(sem);
        const courseCount = (sem.courses || []).length;

        if (getPlan().length <= 1) {
            showPlannerToast('לא ניתן להסיר את כל הסמסטרים מתכנון התואר.', true);
            return;
        }

        const confirmMsg = courseCount > 0
            ? `האם להסיר את ${semTitle}? ${courseCount} קורסים ששובצו בו יועברו חזרה לרשימת הקורסים שלא שובצו.`
            : `האם להסיר את ${semTitle} מתכנון התואר?`;

        if (!confirm(confirmMsg)) {
            return;
        }

        if (sem.courses && sem.courses.length > 0) {
            sem.courses.forEach(c => {
                const cKeys = getNormalizedCodes(c.code, c.altCode);
                const alreadyInUnassigned = getUnassigned().some(u => {
                    const uKeys = getNormalizedCodes(u.code, u.altCode);
                    return uKeys.some(k => cKeys.includes(k));
                });
                if (!alreadyInUnassigned) {
                    setUnassigned([...getUnassigned(), { ...c }]);
                }
            });
        }

        getPlan().splice(semIdx, 1);
        saveCustomPlan(true);
        renderDegreePlanner();
        if (typeof syncPlannerToTree === 'function') syncPlannerToTree(false);
        if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
        if (typeof global.renderUI === 'function') global.renderUI();
        if (typeof global.notifyStateChanged === 'function') {
            global.notifyStateChanged({ source: 'planner' });
        }
        showPlannerToast(`${semTitle} הוסר בהצלחה.`, false);
        const mgrOverlay = document.getElementById('planner-semesters-mgr-modal-overlay');
        if (mgrOverlay && mgrOverlay.classList.contains('active')) {
            openSemesterManagerModal();
        }
    };

    global.deleteSummerSemester = global.deleteSemester;

    function getNextRegularSemesterNumber() {
        if (!getPlan()) initPlannerState();
        const plan = getPlan();
        if (!Array.isArray(plan) || plan.length === 0) return 9;
        let maxSem = 0;
        plan.forEach(s => {
            if (!s.isSummer && s.type !== 'summer' && Number.isInteger(Number(s.semester))) {
                const n = Number(s.semester);
                if (n > maxSem) maxSem = n;
            }
        });
        return (maxSem > 0 ? maxSem : 8) + 1;
    }

    function appendNextRegularSemesterToPlan(options = {}) {
        if (!getPlan()) initPlannerState();
        if (!getPlan()) return null;

        const nextSemNum = getNextRegularSemesterNumber();
        const newSem = {
            semester: nextSemNum,
            isSummer: false,
            title: `סמסטר ${nextSemNum}`,
            targetCredits: 20.0,
            courses: []
        };
        if (options && options.createdByMapDrag) {
            newSem.createdByMapDrag = true;
        }

        getPlan().push(newSem);
        getPlan().sort((a, b) => (Number(a.semester) || 1) - (Number(b.semester) || 1));
        currentMode = 'custom';
        const customModeBtn = document.getElementById('btn-planner-mode-custom');
        const suggModeBtn = document.getElementById('btn-planner-mode-suggested');
        if (customModeBtn) customModeBtn.classList.add('active');
        if (suggModeBtn) suggModeBtn.classList.remove('active');
        return newSem;
    }

    function pruneEmptyLastDragSemester() {
        const plan = getPlan();
        if (!Array.isArray(plan) || plan.length <= 1) return [];
        const removed = [];
        while (plan.length > 1) {
            const last = plan[plan.length - 1];
            if (!last || last.createdByMapDrag !== true) break;
            if (Number(last.semester) <= 8) break;
            if (Array.isArray(last.courses) && last.courses.length > 0) break;
            plan.pop();
            removed.push(last.semester);
        }
        return removed;
    }

    global.addNewSemester = function() {
        if (!getPlan()) initPlannerState();
        if (!getPlan()) return;

        const newSem = appendNextRegularSemesterToPlan();
        if (!newSem) return;
        const nextSemNum = newSem.semester;
        saveCustomPlan(true);
        if (typeof global.syncNotionSemesterFilterOptions === 'function') global.syncNotionSemesterFilterOptions();
        renderDegreePlanner();
        showPlannerToast(`סמסטר ${nextSemNum} נוסף בהצלחה לתכנון התואר! ➕`, false);

        requestAnimationFrame(() => {
            const container = document.getElementById('planner-semesters-container');
            if (!container) return;
            const targetCol = container.querySelector(`[data-semester="${nextSemNum}"]`) || container.querySelector('.planner-semester-col:last-of-type, .semester-col:last-of-type');
            if (targetCol && typeof targetCol.scrollIntoView === 'function') {
                targetCol.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' });
            }
        });

        setTimeout(() => {
            if (typeof syncPlannerToTree === 'function') syncPlannerToTree(false);
            if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
            if (typeof global.renderUI === 'function') global.renderUI();
            if (typeof global.notifyStateChanged === 'function') {
                global.notifyStateChanged({ source: 'planner' });
            }
        }, 80);
    };

    function openSemesterManagerModal() {
        const overlay = document.getElementById('planner-semesters-mgr-modal-overlay');
        if (!overlay) return;
        overlay.classList.add('active');
        if (global.ModalHelp && typeof global.ModalHelp.setupTriggerForModal === 'function') {
            global.ModalHelp.setupTriggerForModal('planner-semesters-mgr-modal');
        }

        const plan = getActivePlan();
        let maxReg = 0;
        plan.forEach(s => {
            if (!s.isSummer && s.type !== 'summer' && Number.isInteger(s.semester)) {
                if (s.semester > maxReg) maxReg = s.semester;
            }
        });
        const nextSemNum = maxReg + 1;
        const nextLabelEl = document.getElementById('txt-mgr-next-sem-label');
        if (nextLabelEl) nextLabelEl.textContent = global.semesterName(nextSemNum);

        // Populate removable list
        const listEl = document.getElementById('sem-mgr-removable-list');
        if (listEl) {
            let html = '';
            // Display semesters in reverse order so latest/added semesters appear first
            const reversed = [...plan].reverse();
            reversed.forEach(s => {
                const semNum = s.semester;
                const isSummer = s.isSummer === true || s.type === 'summer';
                const semTitle = semesterTitle(s);
                const courseCount = (s.courses || []).length;
                let cr = 0;
                (s.courses || []).forEach(c => cr += Number(c.credits) || 0);

                html += `
                    <div class="sem-mgr-row">
                        <div>
                            <div style="font-weight: 700; color: #f8fafc; font-size: 0.86rem; display: flex; align-items: center; gap: 6px;">
                                ${isSummer ? '<span>☀️</span>' : '<span>📅</span>'}
                                <span>${escapeHtml(semTitle)}</span>
                            </div>
                            <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 2px;">
                                ${courseCount > 0 ? `<span style="color: #38bdf8; font-weight: 600;">${courseCount} קורסים</span> • ${cr.toFixed(1)} נק״ז` : '<span style="color: #10b981;">ריק (0 קורסים)</span>'}
                            </div>
                        </div>
                        <button type="button" class="btn-sem-mgr-delete" onclick="window.deleteSemester(${semNum})">
                            🗑️ הסר סמסטר
                        </button>
                    </div>
                `;
            });
            listEl.innerHTML = html;
        }

        if (!overlay._isBound) {
            overlay._isBound = true;
            const btnClose = document.getElementById('btn-close-sem-mgr-modal');
            const close = () => overlay.classList.remove('active');
            if (btnClose) btnClose.onclick = close;
            overlay.onclick = (e) => {
                if (e.target === overlay) close();
            };

            const btnAddReg = document.getElementById('btn-mgr-add-regular-sem');
            if (btnAddReg) {
                btnAddReg.onclick = () => {
                    global.addNewSemester();
                    openSemesterManagerModal();
                };
            }

            const btnAddSummer = document.getElementById('btn-mgr-add-summer-sem');
            if (btnAddSummer) {
                btnAddSummer.onclick = () => {
                    let lastSpring = global.semesterTerm(1) === 'spring' ? 1 : 2;
                    (getPlan() || []).forEach(s => {
                        if (!s.isSummer && s.type !== 'summer' && global.semesterTerm(s.semester) === 'spring' && s.semester > lastSpring) {
                            lastSpring = s.semester;
                        }
                    });
                    global.addSummerSemesterAfter(lastSpring);
                    openSemesterManagerModal();
                };
            }
        }
    }
    global.openSemesterManagerModal = openSemesterManagerModal;

    global.handlePhysicsVariantSelect = function(currentCode, selectedCode, event) {
        if (event && event.stopPropagation) event.stopPropagation();
        const target = selectedCode || currentCode;
        const curr = selectedCode ? currentCode : null;
        if (typeof global.selectPhysicsVariant === 'function') {
            global.selectPhysicsVariant(target, curr);
            return;
        }

        if (!getPlan()) return;
        let foundCourse = null;

        const p1Codes = ['01140051', '114051', '01140071', '114071', '01140077', '114077', '01140055', '114055'];
        const p2Codes = ['01140052', '114052', '01140075', '114075', '01140078', '114078', '01140076', '114076'];
        const isTargetP1 = p1Codes.includes(target);
        const isTargetP2 = p2Codes.includes(target);
        const searchCodes = isTargetP1 ? p1Codes : (isTargetP2 ? p2Codes : [currentCode, target].filter(Boolean));

        for (let sem of getPlan()) {
            for (let c of (sem.courses || [])) {
                const keys = getNormalizedCodes(c.code, c.altCode);
                if (keys.some(k => searchCodes.includes(k))) {
                    foundCourse = c;
                    break;
                }
            }
            if (foundCourse) break;
        }

        if (!foundCourse) {
            foundCourse = getUnassigned().find(c => {
                const keys = getNormalizedCodes(c.code, c.altCode);
                return keys.some(k => searchCodes.includes(k));
            });
        }

        const variantMeta = {
            '01140051': { name: 'פיזיקה 1', credits: 2.5, altCode: '114051', code: '01140051' },
            '114051': { name: 'פיזיקה 1', credits: 2.5, altCode: '114051', code: '01140051' },
            '01140071': { name: "פיזיקה 1מ'", credits: 3.5, altCode: '114071', code: '01140071' },
            '114071': { name: "פיזיקה 1מ'", credits: 3.5, altCode: '114071', code: '01140071' },
            '01140077': { name: "פיזיקה 1פ'", credits: 4.0, altCode: '114077', code: '01140077' },
            '114077': { name: "פיזיקה 1פ'", credits: 4.0, altCode: '114077', code: '01140077' },
            '01140055': { name: "פיזיקה 1ת'", credits: 3.5, altCode: '114055', code: '01140055' },
            '114055': { name: "פיזיקה 1ת'", credits: 3.5, altCode: '114055', code: '01140055' },
            '01140052': { name: 'פיזיקה 2', credits: 3.5, altCode: '114052', code: '01140052' },
            '114052': { name: 'פיזיקה 2', credits: 3.5, altCode: '114052', code: '01140052' },
            '01140075': { name: "פיזיקה 2ממ", credits: 5.0, altCode: '114075', code: '01140075' },
            '114075': { name: "פיזיקה 2ממ", credits: 5.0, altCode: '114075', code: '01140075' },
            '01140078': { name: "פיזיקה 2פ'", credits: 5.0, altCode: '114078', code: '01140078' },
            '114078': { name: "פיזיקה 2פ'", credits: 5.0, altCode: '114078', code: '01140078' },
            '01140076': { name: "פיזיקה 2ת'", credits: 5.0, altCode: '114076', code: '01140076' },
            '114076': { name: "פיזיקה 2ת'", credits: 5.0, altCode: '114076', code: '01140076' }
        }[target];

        if (foundCourse && variantMeta) {
            foundCourse.code = variantMeta.code;
            foundCourse.altCode = variantMeta.altCode;
            foundCourse.name = variantMeta.name;
            foundCourse.credits = variantMeta.credits;
            foundCourse.variantGroupId = isTargetP1 ? 'physics_1' : 'physics_2';
        }

        if (!global.gameState.userSettings) global.gameState.userSettings = {};
        if (!global.gameState.userSettings.physicsVariants) global.gameState.userSettings.physicsVariants = {};
        const familyKey = isTargetP1 ? 'physics1' : 'physics2';
        if (variantMeta) {
            global.gameState.userSettings.physicsVariants[familyKey] = variantMeta.code;
            try {
                localStorage.setItem(`semestero_physics_variant_${familyKey}`, variantMeta.code);
            } catch (e) {}
        }

        // Synchronize in gameState.courses so Tree and Flowchart reflect choice immediately
        if (global.gameState && global.gameState.courses && variantMeta) {
            for (let [k, cObj] of Object.entries(global.gameState.courses)) {
                const cNorms = getNormalizedCodes(cObj.code, cObj.altCode);
                if (cNorms.some(codeKey => searchCodes.includes(codeKey))) {
                    cObj.name = variantMeta.name;
                    cObj.credits = variantMeta.credits;
                    cObj.code = variantMeta.altCode;
                    cObj.altCode = variantMeta.code;
                    cObj.variantGroupId = isTargetP1 ? 'physics_1' : 'physics_2';
                }
            }
            searchCodes.forEach(oldCode => {
                if (oldCode !== variantMeta.altCode) {
                    delete global.gameState.courses[oldCode];
                }
            });
            delete global.gameState.courses[variantMeta.code];
            global.gameState.courses[variantMeta.altCode] = foundCourse || global.gameState.courses[variantMeta.altCode];
        }

        saveCustomPlan(true);
        renderDegreePlanner();
        if (typeof global.saveState === 'function') global.saveState();
        if (typeof global.renderUI === 'function') global.renderUI();
        if (typeof global.renderFlowchartTree === 'function') global.renderFlowchartTree();
        if (variantMeta && typeof showPlannerToast === 'function') {
            showPlannerToast(`עודכנה גרסת הפיזיקה: ${variantMeta.name} (${variantMeta.credits} נק״ז) ⚛️`, false);
        }
    };
    global.DegreePlanner = global.DegreePlanner || {};
    global.DegreePlanner.handlePhysicsVariantSelect = global.handlePhysicsVariantSelect;

    // Public API for English Level State & Mobile Ergonomics
    global.openSportClubSelectorModal = openSportClubSelectorModal;
    global.applyEnglishLevelState = applyEnglishLevelState;
    global.getEnglishLevel = () => englishLevel;
    global.togglePlannerHeaderCollapse = togglePlannerHeaderCollapse;
    global.setPlannerPhoneMenu = setPlannerPhoneMenu;
    global.updatePlannerCollapsedPills = updatePlannerCollapsedPills;
    global.setPlannerMobileView = setPlannerMobileView;
    if (global.DegreePlanner) {
        global.DegreePlanner.initPlannerState = initPlannerState;
        global.DegreePlanner.togglePlannerHeaderCollapse = togglePlannerHeaderCollapse;
        global.DegreePlanner.updatePlannerCollapsedPills = updatePlannerCollapsedPills;
        global.DegreePlanner.setPlannerMobileView = setPlannerMobileView;
        global.DegreePlanner.scheduleCourseFromCatalog = promptAddCourseToSemester;
        global.DegreePlanner.evaluateDegreeRules = evaluateDegreeRules;
        global.DegreePlanner.openGraduationClearanceModal = openGraduationClearanceModal;
        global.DegreePlanner.analyzeSemesterExamDensity = analyzeSemesterExamDensity;
        global.DegreePlanner.openExamDensityModal = openExamDensityModal;
        global.DegreePlanner.togglePlannedMoedBSplit = togglePlannedMoedBSplit;
    }

    // Auto initialize events on DOM load
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                if (global.gameState) initPlannerState();
                bindDelegatedPlannerEvents();
            });
        } else {
            if (global.gameState) initPlannerState(); // in the app, loadSavedState calls it when the record is ready
            bindDelegatedPlannerEvents();
        }
    }

})(typeof window !== 'undefined' ? window : global);

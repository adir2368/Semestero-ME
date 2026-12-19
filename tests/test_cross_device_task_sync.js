/**
 * Unit Test Suite: Cross-Device Task Status Sync, U-06 Opened/Gray Status & L-07 Miluim Classification
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

console.log('================================================================');
console.log('🧪 TEST SUITE: CROSS-DEVICE TASK SYNC, U-06 GRAY & L-07 MILUIM');
console.log('================================================================\n');

function extractFunctionSource(source, fnName) {
    const marker = `function ${fnName}(`;
    const startIdx = source.indexOf(marker);
    if (startIdx === -1) {
        throw new Error(`Function ${fnName} not found in source`);
    }
    const braceStart = source.indexOf('{', startIdx);
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escaped = false;

    for (let i = braceStart; i < source.length; i++) {
        const ch = source[i];
        const next = source[i + 1];

        if (inLineComment) {
            if (ch === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i++;
            }
            continue;
        }
        if (escaped) {
            escaped = false;
            continue;
        }
        if (inSingle) {
            if (ch === '\\') escaped = true;
            else if (ch === "'") inSingle = false;
            continue;
        }
        if (inDouble) {
            if (ch === '\\') escaped = true;
            else if (ch === '"') inDouble = false;
            continue;
        }
        if (inTemplate) {
            if (ch === '\\') escaped = true;
            else if (ch === '`') inTemplate = false;
            continue;
        }

        if (ch === '/' && next === '/') {
            inLineComment = true;
            i++;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i++;
            continue;
        }
        if (ch === "'") { inSingle = true; continue; }
        if (ch === '"') { inDouble = true; continue; }
        if (ch === '`') { inTemplate = true; continue; }

        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return source.slice(startIdx, i + 1);
            }
        }
    }
    throw new Error(`Unclosed braces for ${fnName}`);
}

const rootDir = path.join(__dirname, '..');
const appCode = fs.readFileSync(path.join(rootDir, 'app.js'), 'utf8');

// =========================================================================
// TEST 1: autoUpdateTaskStatusesByDueDate (Never auto-flip not_started -> in_progress)
// =========================================================================
console.log('[Test 1] Verifying autoUpdateTaskStatusesByDueDate preserves not_started HW status...');
const autoUpdateSrc = extractFunctionSource(appCode, 'autoUpdateTaskStatusesByDueDate');
const twoDaysFromNow = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const test1GameState = {
    courses: {
        '034053': {
            code: '034053',
            status: 'active',
            tasks: [
                {
                    id: 'hw_due_soon',
                    type: 'hw',
                    title: 'HW Due in 2 Days',
                    dueDate: twoDaysFromNow,
                    status: 'not_started',
                    completed: false
                },
                {
                    id: 'completed_stale_status',
                    type: 'hw',
                    title: 'Completed Task With Stale Status',
                    dueDate: threeDaysAgo,
                    status: 'in_progress',
                    completed: true
                }
            ]
        }
    }
};
const test1Ctx = vm.createContext({
    gameState: test1GameState,
    window: { _isInitialBootLoading: false },
    recalculateCourseStates: () => {},
    saveState: () => {},
    Date,
    console
});
const didChange = vm.runInContext(`${autoUpdateSrc}\nautoUpdateTaskStatusesByDueDate();`, test1Ctx);

assert.strictEqual(
    test1GameState.courses['034053'].tasks[0].status,
    'not_started',
    'not_started HW due <= 7 days must NEVER auto-flip to in_progress'
);
assert.strictEqual(
    test1GameState.courses['034053'].tasks[0].completed,
    false,
    'not_started HW must remain completed: false'
);
assert.strictEqual(
    test1GameState.courses['034053'].tasks[1].status,
    'done',
    'completed: true task with stale status should normalize to done'
);
assert.strictEqual(didChange, true, 'autoUpdateTaskStatusesByDueDate() should return true when normalizing completed task status');
console.log('  ✅ PASS: not_started HW stayed not_started while completed:true normalized to done.\n');

// =========================================================================
// TEST 2: U-06 calculateTimeRemaining isOpened logic
// =========================================================================
console.log('[Test 2] Verifying U-06 calculateTimeRemaining isOpened logic...');
const calcTimeSrc = extractFunctionSource(appCode, 'calculateTimeRemaining');
const test2Ctx = vm.createContext({
    Date,
    Math,
    parseInt,
    Number,
    isNaN,
    String
});
vm.runInContext(calcTimeSrc, test2Ctx);

const noDue = test2Ctx.calculateTimeRemaining('', false, { title: 'Unopened Manual Task' });
assert.strictEqual(noDue.isOpened, false, 'Task without dueDate must have isOpened === false');

const dueIn5Days = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const openedWindow = test2Ctx.calculateTimeRemaining(dueIn5Days, false, { title: 'HW Due Soon' });
assert.strictEqual(openedWindow.isOpened, true, 'Task due within 21 days must have isOpened === true');

const dueIn35Days = new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const farFuture = test2Ctx.calculateTimeRemaining(dueIn35Days, false, { title: 'Far HW' });
assert.strictEqual(farFuture.isOpened, false, 'Task due in > 21 days without openDate must have isOpened === false');

const pastOpenDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const explicitOpenFar = test2Ctx.calculateTimeRemaining(dueIn35Days, false, { title: 'Opened Early HW', openDate: pastOpenDate });
assert.strictEqual(explicitOpenFar.isOpened, true, 'Task with openDate <= now must have isOpened === true');
console.log('  ✅ PASS: U-06 isOpened window behaves strictly as designed.\n');

// =========================================================================
// TEST 3 & 4: Load PRELOADED_USER_STATE, MoodleSync & AuthSync in global mock
// =========================================================================
console.log('[Test 3] Verifying L-07 Miluim classification & preloaded state hygiene...');
global.window = global;
global.localStorage = {
    _data: {},
    getItem(k) { return this._data[k] !== undefined ? this._data[k] : null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; }
};
global.sessionStorage = {
    _data: {},
    getItem(k) { return this._data[k] !== undefined ? this._data[k] : null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; }
};
global.document = {
    readyState: 'complete',
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener: () => null
};
global.addEventListener = () => null;

let mockRemoteRow = null;
let upsertCalls = [];
let realtimeCallback = null;
let selectCalls = [];
let strictProjectionMode = false;

global.window.supabase = {
    createClient() {
        return {
            from() {
                return {
                    select(cols) {
                        selectCalls.push(cols || '*');
                        return {
                            eq() {
                                return {
                                    async maybeSingle() {
                                        if (strictProjectionMode && cols === 'updated_at') {
                                            return { data: mockRemoteRow ? { updated_at: mockRemoteRow.updated_at } : null, error: null };
                                        }
                                        return { data: mockRemoteRow, error: null };
                                    }
                                };
                            }
                        };
                    },
                    async upsert(payload) {
                        upsertCalls.push(payload);
                        mockRemoteRow = {
                            user_id: payload.user_id,
                            user_email: payload.user_email,
                            user_name: payload.user_name,
                            state_json: JSON.parse(JSON.stringify(payload.state_json)),
                            updated_at: payload.updated_at
                        };
                        return { data: [mockRemoteRow], error: null };
                    }
                };
            },
            channel() {
                const ch = {
                    on(_evt, _filter, cb) {
                        realtimeCallback = cb;
                        return ch;
                    },
                    subscribe() { return ch; }
                };
                return ch;
            },
            removeChannel() {}
        };
    }
};

require('../preloaded_user_state.js');
require('../moodle_sync.js');
require('../auth_sync.js');

const MoodleSync = global.window.MoodleSync;
const AuthSync = global.window.AuthSync;
const PRELOADED = global.window.PRELOADED_USER_STATE;

assert.strictEqual(MoodleSync.isMiluimTask({ title: 'שאלון מילואימניקים (תאריך סגירת שאלון)' }), true, 'Non-final Mem "שאלון מילואימניקים" must classify as Miluim');
assert.strictEqual(MoodleSync.isMiluimTask({ title: 'העלאת אישור מילואים טופס 3010' }), true, 'Form 3010 must classify as Miluim');

const pre034053 = PRELOADED.courses['034053'];
const surveyTask = (pre034053.tasks || []).find(t => t.id === '034053_miluim_survey');
assert(surveyTask && surveyTask.isMiluim === true, 'PRELOADED 034053_miluim_survey must have isMiluim: true');
const pre114052 = PRELOADED.courses['114052'];
assert(!(pre114052.tasks || []).some(t => t.id === '114052_miluim_3010'), 'PRELOADED 114052 must not contain dismissed 114052_miluim_3010');
assert(!(pre114052.tasks || []).some(t => t.id === '114052_ww1'), 'PRELOADED 114052 must not contain retired non-existent 114052_ww1');
assert(PRELOADED.dismissedTaskRegistry && PRELOADED.dismissedTaskRegistry['moodle_uid:9572@moodle26.technion.ac.il'], 'PRELOADED dismissedTaskRegistry must lock 9572@moodle26.technion.ac.il');
console.log('  ✅ PASS: L-07 regex & PRELOADED_USER_STATE hygiene verified.\n');

(async () => {
    console.log('[Test 4] Verifying AuthSync bidirectional pull, statusUpdatedAt, dedup, dismissal lock & realtime updates...');
    localStorage.clear();
    const ok = await AuthSync.loginWithPassword('adir_moshe', 'BenchyTech1');
    assert.strictEqual(ok, true, 'loginWithPassword must succeed');

    const baseLocalState = {
        gpa: 86.2,
        lastModified: 10000,
        completedTaskRegistry: {
            'task_id:034053_reset': 4000
        },
        dismissedTaskRegistry: {
            'moodle_uid:9572@moodle26.technion.ac.il': 9000
        },
        deletedTaskIds: [],
        courses: {
            '104041': { code: '104041', grade: 88, status: 'completed', tasks: [] },
            '034053': {
                code: '034053',
                name: 'מכניקת מוצקים 2',
                status: 'active',
                tasks: [
                    {
                        id: '034053_h1',
                        title: 'HW 1 - Stress Tensor',
                        status: 'not_started',
                        completed: false,
                        statusUpdatedAt: 1000
                    },
                    {
                        id: '034053_hw2',
                        title: 'HW 2',
                        status: 'in_progress',
                        completed: false,
                        statusUpdatedAt: 5000
                    },
                    {
                        id: '034053_reset',
                        title: 'HW 4',
                        status: 'not_started',
                        completed: false,
                        statusUpdatedAt: 9000
                    }
                ]
            },
            '114052': {
                code: '114052',
                name: 'פיסיקה 2',
                status: 'active',
                tasks: [
                    {
                        id: '114052_miluim_3010',
                        title: 'טופס 3010',
                        moodleUid: '9572@moodle26.technion.ac.il',
                        status: 'not_started',
                        completed: false
                    },
                    {
                        id: '114052_ww1',
                        title: 'WebWork 1: חוק קולון ושדה חשמלי',
                        type: 'webwork',
                        status: 'not_started',
                        completed: false
                    }
                ]
            }
        }
    };

    mockRemoteRow = {
        user_id: 'adir_moshe',
        user_email: 'adir.m.2368@gmail.com',
        user_name: 'אדיר משה',
        updated_at: new Date(12000).toISOString(),
        state_json: {
            gpa: 86.2,
            lastModified: 12000,
            completedTaskRegistry: {
                'task_id:034053_reset': 4000
            },
            dismissedTaskRegistry: {},
            deletedTaskIds: ['114052_miluim_3010', '9572@moodle26.technion.ac.il'],
            courses: {
                '104041': { code: '104041', grade: 88, status: 'completed', tasks: [] },
                '034053': {
                    code: '034053',
                    name: 'מכניקת מוצקים 2',
                    status: 'active',
                    tasks: [
                        {
                            id: 'task_moodle_13215_1',
                            moodleUid: '13215@moodle26.technion.ac.il',
                            title: 'HW 1 - Stress Tensor',
                            status: 'done',
                            completed: true,
                            statusUpdatedAt: 2000,
                            completedAt: 2000
                        },
                        {
                            id: '034053_hw2',
                            title: 'HW 2',
                            status: 'not_started',
                            completed: false,
                            statusUpdatedAt: 1000
                        },
                        {
                            id: '034053_reset',
                            title: 'HW 4',
                            status: 'done',
                            completed: true,
                            statusUpdatedAt: 4000,
                            completedAt: 4000
                        }
                    ]
                },
                '114052': {
                    code: '114052',
                    name: 'פיסיקה 2',
                    status: 'active',
                    tasks: [
                        {
                            id: '114052_ww1',
                            title: 'WebWork 1: חוק קולון ושדה חשמלי',
                            type: 'webwork',
                            status: 'not_started',
                            completed: false
                        }
                    ]
                }
            }
        }
    };

    global.window._isInitialBootLoading = true;
    const adirStorageKey = AuthSync.getUserStorageKey('adir_moshe');
    localStorage.setItem(adirStorageKey, JSON.stringify(baseLocalState));
    global.window.gameState = JSON.parse(JSON.stringify(baseLocalState));
    global.window.getGlobalGameState = () => global.window.gameState;
    global.window.setGlobalGameState = (s) => { global.window.gameState = s; };

    AuthSync.initSupabaseFromStorage();
    await AuthSync.pullLatestStateFromCloud(true);

    // Wait briefly for any async handlers
    const active = global.window.gameState;
    const tasks53 = active.courses['034053'].tasks;

    assert.strictEqual(tasks53.length, 3, 'Should match PRELOADED 034053_h1 with Moodle task without duplicating');
    const h1 = tasks53.find(t => t.id === 'task_moodle_13215_1');
    assert(h1 && h1.status === 'done' && h1.completed === true, 'Remote newer done at 2000 must beat local not_started at 1000');

    const hw2 = tasks53.find(t => t.id === '034053_hw2');
    assert(hw2 && hw2.status === 'in_progress' && hw2.completed === false && hw2.statusUpdatedAt === 5000, 'Local newer in_progress at 5000 must beat remote not_started at 1000');

    const resetTask = tasks53.find(t => t.id === '034053_reset');
    assert(resetTask && resetTask.status === 'not_started' && resetTask.completed === false, 'Local newer reset to not_started at 9000 must beat remote done at 4000');
    assert.strictEqual(active.completedTaskRegistry['task_id:034053_reset'], undefined, 'Reconcile must clear stale completedTaskRegistry entry for reset task');

    assert.strictEqual(active.courses['114052'].tasks.length, 0, 'Deleted/dismissed 114052_miluim_3010 and retired 114052_ww1 must be stripped from merged courses');
    assert.strictEqual(upsertCalls.length, 0, 'Boot hydration must NOT echo-upload back to cloud');

    // Scenario 4b: Realtime update from another device
    global.window._isInitialBootLoading = false;
    assert(typeof realtimeCallback === 'function', 'Realtime listener must be registered');
    realtimeCallback({
        new: {
            updated_at: new Date(30000).toISOString(),
            state_json: {
                ...mockRemoteRow.state_json,
                lastModified: 30000,
                courses: {
                    ...mockRemoteRow.state_json.courses,
                    '034053': {
                        code: '034053',
                        name: 'מכניקת מוצקים 2',
                        status: 'active',
                        tasks: [
                            {
                                id: 'task_moodle_13215_1',
                                moodleUid: '13215@moodle26.technion.ac.il',
                                title: 'HW 1 - Stress Tensor',
                                status: 'in_progress',
                                completed: false,
                                statusUpdatedAt: 25000
                            },
                            {
                                id: '034053_hw2',
                                title: 'HW 2',
                                status: 'done',
                                completed: true,
                                statusUpdatedAt: 20000,
                                completedAt: 20000
                            }
                        ]
                    }
                }
            }
        }
    });

    const rtTasks = global.window.gameState.courses['034053'].tasks;
    const rtH1 = rtTasks.find(t => t.id === 'task_moodle_13215_1');
    const rtHw2 = rtTasks.find(t => t.id === '034053_hw2');
    assert.strictEqual(rtH1.status, 'in_progress', 'Realtime revert done -> in_progress must propagate to device');
    assert.strictEqual(rtH1.completed, false, 'Realtime revert must set completed = false');
    assert.strictEqual(rtHw2.status, 'done', 'Realtime progression in_progress -> done must propagate to device');
    assert.strictEqual(rtHw2.completed, true, 'Realtime progression must set completed = true');

    // Scenario 4c (v3.2.13): Pull-Before-Push CRDT merge prevents blind overwrite between PC, Tablet & Phone
    // Simulate Device A (Phone) updating cloud row with HW 1 = done at 40000 while Device B (Tablet) missed realtime and updates HW 2 = in_progress at 45000
    mockRemoteRow.state_json = JSON.parse(JSON.stringify(global.window.gameState));
    mockRemoteRow.state_json.courses['034053'].tasks.find(t => t.id === 'task_moodle_13215_1').status = 'done';
    mockRemoteRow.state_json.courses['034053'].tasks.find(t => t.id === 'task_moodle_13215_1').completed = true;
    mockRemoteRow.state_json.courses['034053'].tasks.find(t => t.id === 'task_moodle_13215_1').statusUpdatedAt = 40000;
    mockRemoteRow.state_json.lastModified = 40000;

    const localBeforePush = JSON.parse(JSON.stringify(global.window.gameState));
    localBeforePush.courses['034053'].tasks.find(t => t.id === '034053_hw2').status = 'in_progress';
    localBeforePush.courses['034053'].tasks.find(t => t.id === '034053_hw2').completed = false;
    localBeforePush.courses['034053'].tasks.find(t => t.id === '034053_hw2').statusUpdatedAt = 45000;
    localBeforePush.lastModified = 45000;
    global.window.gameState = localBeforePush;

    await AuthSync.syncToCloud(localBeforePush);
    assert(upsertCalls.length >= 1, 'syncToCloud must upload merged state to Supabase');
    const uploadedState = upsertCalls[upsertCalls.length - 1].state_json;
    const uploadedH1 = uploadedState.courses['034053'].tasks.find(t => t.id === 'task_moodle_13215_1');
    const uploadedHw2 = uploadedState.courses['034053'].tasks.find(t => t.id === '034053_hw2');
    assert.strictEqual(uploadedH1.status, 'done', 'Pull-before-push CRDT must preserve Device A completion of HW 1 (not blindly overwrite it)');
    assert.strictEqual(uploadedH1.completed, true, 'Pull-before-push CRDT must preserve Device A completed=true on HW 1');
    assert.strictEqual(uploadedHw2.status, 'in_progress', 'Pull-before-push CRDT must preserve Device B newer edit of HW 2');

    // Scenario 4d (v3.2.14): Newer CheeseFork timetable syncedAt must NEVER be clobbered by stale cloud timetable
    const localWithFreshTt = JSON.parse(JSON.stringify(global.window.gameState));
    localWithFreshTt.timetable = {
        semester: '202601',
        syncedAt: '2026-12-01T11:00:00.000Z',
        updatedAt: Date.parse('2026-12-01T11:00:00.000Z'),
        days: [{ dayIndex: 0, isFree: true, classes: [] }, { dayIndex: 2, isFree: false, classes: [{ courseId: '104228', type: 'תרגול 23', startTime: '12:30', endTime: '14:30', room: 'אולמן 506' }] }]
    };
    localStorage.setItem(adirStorageKey, JSON.stringify(localWithFreshTt));
    global.window.gameState = localWithFreshTt;

    mockRemoteRow.state_json = JSON.parse(JSON.stringify(localWithFreshTt));
    mockRemoteRow.state_json.lastModified = 9999999999999; // even if remote lastModified is larger
    mockRemoteRow.state_json.timetable = {
        semester: '202601',
        syncedAt: '2026-11-16T12:09:46.031Z',
        days: [{ dayIndex: 0, isFree: false, classes: [{ courseId: '104228', type: 'תרגול 22', startTime: '11:30', endTime: '13:30' }] }]
    };
    await AuthSync.pullLatestStateFromCloud(true);
    assert.strictEqual(global.window.gameState.timetable.syncedAt, '2026-12-01T11:00:00.000Z', 'Fresh CheeseFork timetable must win over stale Nov 16 cloud timetable');
    assert.strictEqual(global.window.gameState.timetable.days[1].classes[0].type, 'תרגול 23', 'PDE Tutorial 23 must survive cloud pull without reverting to Tutorial 22');

    // Scenario 4e (v3.2.15): If both local & remote still had legacy 2026-11-16 snapshot, sanitizeInboundState auto-upgrades to live CheeseFork schedule (Sunday free, Tue PDE 23, Wed Thermo 12)
    const legacyBoth = JSON.parse(JSON.stringify(global.window.gameState));
    legacyBoth.timetable = {
        semester: '202601',
        syncedAt: '2026-11-16T12:09:46.031Z',
        days: [{ dayIndex: 0, isFree: false, classes: [{ courseId: '104228', type: 'תרגול 22', startTime: '11:30', endTime: '13:30' }] }]
    };
    localStorage.setItem(adirStorageKey, JSON.stringify(legacyBoth));
    global.window.gameState = JSON.parse(JSON.stringify(legacyBoth));
    mockRemoteRow.state_json = JSON.parse(JSON.stringify(legacyBoth));
    mockRemoteRow.state_json.lastModified = Date.now() + 50000;
    await AuthSync.pullLatestStateFromCloud(true);
    assert.strictEqual(global.window.gameState.timetable.syncedAt, '2026-11-30T00:00:00.000Z', 'Legacy Nov 16 timetable must auto-upgrade to Nov 30 live baseline');
    const healedSun = global.window.gameState.timetable.days.find(d => d.dayIndex === 0);
    assert.strictEqual(healedSun.classes.length, 0, 'Auto-healed Sunday must be 100% free');

    // Scenario 4f (v3.2.16): Thermo closed survey purge & commutative live Moodle task merge (zero 28<->30 oscillation)
    assert.strictEqual(MoodleSync.isNonActionableTaskItem('שאלונים מותנים סקר סדנאות נסגרו'), true, 'Non-Miluim closed workshop survey must be rejected as non-actionable');
    assert.strictEqual(MoodleSync.isNonActionableTaskItem('שאלון מילואימניקים (תאריך סגירת שאלון)'), false, 'Miluim questionnaire must NOT be filtered');
    assert.strictEqual(MoodleSync.isNonActionableTaskItem('שאלון HW 2 - מאמצים ראשיים ומוהר (Principal Stresses)'), false, 'HW questionnaire must NOT be filtered');
    assert.strictEqual(MoodleSync.isNonActionableTaskItem('HW 5 - Strain & Displacements 2'), false, 'Live Moodle HW 5 must NOT be filtered');

    const baseComm = JSON.parse(JSON.stringify(global.window.gameState));
    delete baseComm.migrationsApplied?.purge_thermo_survey_32077_v3216;
    baseComm.courses['034035'] = {
        code: '034035',
        name: 'תרמודינמיקה 1',
        status: 'active',
        tasks: [
            {
                id: 'task_moodle_32077_1796129743189',
                moodleUid: '32077@moodle26.technion.ac.il',
                moodleEventId: '32077',
                title: 'שאלונים מותנים סקר סדנאות נסגרו',
                source: 'moodle',
                status: 'not_started',
                completed: false
            }
        ]
    };
    const hw5Task = {
        id: 'task_moodle_12819_1796129743192',
        moodleUid: '12819@moodle26.technion.ac.il',
        moodleEventId: '12819',
        title: 'HW 5 - Strain & Displacements 2',
        source: 'moodle',
        status: 'not_started',
        completed: false
    };
    // Device A has HW 5 locally (unstarted live Moodle task) while Remote does NOT yet have HW 5
    const devAState = JSON.parse(JSON.stringify(baseComm));
    devAState.lastModified = Date.now() + 100000;
    devAState.courses['034053'].tasks.push(JSON.parse(JSON.stringify(hw5Task)));
    localStorage.setItem(adirStorageKey, JSON.stringify(devAState));
    global.window.gameState = JSON.parse(JSON.stringify(devAState));

    mockRemoteRow.state_json = JSON.parse(JSON.stringify(baseComm));
    mockRemoteRow.state_json.lastModified = Date.now() + 200000; // remote has larger timestamp
    await AuthSync.pullLatestStateFromCloud(true);

    const thermoTasksAfter = global.window.gameState.courses['034035']?.tasks || [];
    assert(!thermoTasksAfter.some(t => String(t.id || '').includes('32077') || /שאלונים\s+מותנים/.test(t.title || '')), 'Thermo closed workshop survey 32077 must be purged on inbound sanitization');
    assert(Array.isArray(global.window.gameState.deletedTaskIds) && global.window.gameState.deletedTaskIds.includes('32077'), 'Purged 32077 must be tombstoned in deletedTaskIds');
    const solidsTasksAfterPull = global.window.gameState.courses['034053']?.tasks || [];
    assert(solidsTasksAfterPull.some(t => t.moodleUid === '12819@moodle26.technion.ac.il'), 'Commutative merge must preserve unstarted live Moodle task HW 5 even when remote lacks it');

    // Reverse direction: syncToCloud pull-before-push when remote has HW 5 and local lacks it
    const devBState = JSON.parse(JSON.stringify(baseComm));
    devBState.lastModified = Date.now() + 300000;
    localStorage.setItem(adirStorageKey, JSON.stringify(devBState));
    global.window.gameState = JSON.parse(JSON.stringify(devBState));
    mockRemoteRow.state_json = JSON.parse(JSON.stringify(devAState));
    mockRemoteRow.state_json.lastModified = Date.now() + 250000;
    await AuthSync.syncToCloud(devBState);
    const uploadedComm = upsertCalls[upsertCalls.length - 1].state_json;
    assert(uploadedComm.courses['034053'].tasks.some(t => t.moodleUid === '12819@moodle26.technion.ac.il'), 'Pull-before-push syncToCloud must preserve remote unstarted live Moodle task HW 5');
    assert(!uploadedComm.courses['034035'].tasks.some(t => String(t.id || '').includes('32077')), 'Pull-before-push syncToCloud must never re-upload purged Thermo survey 32077');

    // Scenario 4g (v3.2.25): Egress protection — updated_at gate skips downloading full state_json when unchanged
    strictProjectionMode = true;
    selectCalls = [];
    const upsertsBeforeIdle = upsertCalls.length;
    await AuthSync.pullLatestStateFromCloud(false);
    assert.deepStrictEqual(selectCalls, ['updated_at'], 'Idle pullLatestStateFromCloud(false) must query ONLY updated_at and skip state_json egress');
    assert.strictEqual(upsertCalls.length, upsertsBeforeIdle, 'Idle pull with matching updated_at must trigger zero upserts');

    // When cloud updated_at changes, pullLatestStateFromCloud(false) fetches state_json, updated_at
    selectCalls = [];
    const bumpedTs = new Date(Date.now() + 500000).toISOString();
    mockRemoteRow.updated_at = bumpedTs;
    await AuthSync.pullLatestStateFromCloud(false);
    assert.deepStrictEqual(selectCalls, ['updated_at', 'state_json, updated_at'], 'Changed cloud updated_at must trigger projected state_json fetch (never select("*"))');
    // Immediately following idle pull again skips full state_json
    selectCalls = [];
    await AuthSync.pullLatestStateFromCloud(false);
    assert.deepStrictEqual(selectCalls, ['updated_at'], 'Subsequent pull after updated_at cache refresh must skip state_json again');
    strictProjectionMode = false;

    // Scenario 4h (v3.2.28): Bidirectional CRDT merge for customCalendarEvents & deletion tombstones
    const evKeep = { id: 'pe-local-new', title: 'רופא שיניים', date: '2026-12-20', endDate: '2026-12-20', startTime: '11:00', endTime: '12:00', isAllDay: false, updatedAt: 5000 };
    const evOldEdit = { id: 'pe-shared-edit', title: 'אימון ישן', date: '2026-12-21', updatedAt: 2000 };
    const evNewEdit = { id: 'pe-shared-edit', title: 'אימון מעודכן', date: '2026-12-21', updatedAt: 6000 };
    const evToDelete = { id: 'pe-deleted', title: 'מבוטל', date: '2026-12-22', updatedAt: 3000 };
    const stateA = {
        lastModified: 6000,
        customCalendarEvents: [evKeep, evOldEdit, evToDelete],
        customEventGroups: [{ key: 'custom:לימוד', name: 'לימוד', icon: '📚', color: '#6366f1' }],
        eventGroupColors: { '🔵': '#38bdf8' },
        deletedCalendarEventTimestamps: {}
    };
    const stateB = {
        lastModified: 7000,
        customCalendarEvents: [evNewEdit],
        customEventGroups: [],
        eventGroupColors: { '🔵': '#0ea5e9' },
        deletedCalendarEventTimestamps: { 'pe-deleted': 4500 }
    };
    const mergedAB = {};
    const mergedBA = {};
    AuthSync.mergeCustomCalendarState(stateA, stateB, mergedAB);
    AuthSync.mergeCustomCalendarState(stateB, stateA, mergedBA);
    assert.deepStrictEqual(mergedAB, mergedBA, 'mergeCustomCalendarState must be strictly commutative merge(A,B) === merge(B,A)');
    assert(mergedAB.customCalendarEvents.some(e => e.id === 'pe-local-new'), 'Local newly added personal event must survive cloud merge');
    assert.strictEqual(mergedAB.customCalendarEvents.find(e => e.id === 'pe-shared-edit')?.title, 'אימון מעודכן', 'Newer event edit updatedAt must win');
    assert(!mergedAB.customCalendarEvents.some(e => e.id === 'pe-deleted'), 'Deleted event tombstone must prevent resurrection');
    assert.strictEqual(mergedAB.deletedCalendarEventTimestamps['pe-deleted'], 4500, 'Deleted calendar tombstone must propagate cleanly');

    // Scenario 4i (v3.2.31): Cross-device homework sync, CheeseFork trailing underscore, & weekend timetable week
    const authSrcRaw = fs.readFileSync(path.join(rootDir, 'auth_sync.js'), 'utf8');
    const attSrcRaw = fs.readFileSync(path.join(rootDir, 'attendance_hub.js'), 'utf8');

    // 4i-1: Realtime TOAST omission must NOT cache updated_at before pulling full row
    const rtOmitIdx = authSrcRaw.indexOf('!payload.new.state_json');
    assert(rtOmitIdx !== -1, 'auth_sync.js must handle realtime payload missing state_json');
    const rtOmitSnippet = authSrcRaw.slice(rtOmitIdx, rtOmitIdx + 260);
    assert(rtOmitSnippet.includes('pullLatestStateFromCloud(true)'), 'Missing state_json in realtime payload must force pullLatestStateFromCloud(true)');
    assert(!rtOmitSnippet.includes('setCachedRemoteUpdatedAt'), 'Missing state_json branch must NOT cache updated_at before full pull');

    // 4i-2: Explicit status='open' reset preserved against completedTaskRegistry
    const openResetMerged = AuthSync.mergeCoursesPreservingTaskCompletion(
        { '034053': { code: '034053', tasks: [] } },
        { '034053': { code: '034053', tasks: [{ id: '034053_hw_3', title: 'גיליון 3', type: 'hw', status: 'open', completed: false, statusUpdatedAt: 999999 }] } },
        { 'task_id:034053_hw_3': { completedAt: 1000 } }
    );
    assert.strictEqual(openResetMerged['034053'].tasks[0].completed, false, 'Explicit status=open reset must NOT be flipped back to done by completedTaskRegistry');
    assert.strictEqual(openResetMerged['034053'].tasks[0].status, 'open', 'Explicit status=open must be preserved');

    // 4i-3: notifyStateChanged refreshes HW policy strip & course modal HW section on remote apply
    const notifyStart = appCode.indexOf('function notifyStateChanged(');
    assert(notifyStart !== -1, 'app.js must define notifyStateChanged');
    const notifySrc = appCode.slice(notifyStart, notifyStart + 5200);
    assert(notifySrc.includes('renderNotionHomeworkPolicyStrip'), 'notifyStateChanged must refresh renderNotionHomeworkPolicyStrip on forceAll');
    assert(notifySrc.includes('renderCourseModalHomeworkPolicy'), 'notifyStateChanged must refresh renderCourseModalHomeworkPolicy when course modal is open');

    // 4i-4: parseCheeseForkUrl supports trailing underscore semesters (e.g. 202602_)
    const pcfStart = appCode.indexOf('function parseCheeseForkUrl(');
    const pcfEnd = appCode.indexOf('function cleanTechnionCourseCode(');
    assert(pcfStart !== -1 && pcfEnd > pcfStart, 'Could not locate parseCheeseForkUrl');
    const parseCfSrc = appCode.slice(pcfStart, pcfEnd);
    const cfSandbox = { URL, URLSearchParams, console };
    vm.runInNewContext(parseCfSrc, cfSandbox);
    const parsedUnderscore = cfSandbox.parseCheeseForkUrl('https://cheesefork.cf/?semester=202602_&uid=abc123');
    assert(parsedUnderscore && parsedUnderscore.semester === '202602_' && parsedUnderscore.uid === 'abc123', 'parseCheeseForkUrl must parse trailing underscore semester IDs');
    assert(appCode.includes("altSemester = semester.endsWith('_')"), 'syncLiveCheeseForkData must retry alternate underscore semester on HTTP 404');
    assert(appCode.includes("normG = (v)"), 'matchGroupSelection must normalize leading zeros in group numbers');

    // 4i-5: AttendanceHub.getDefaultTimetableWeek advances Fri/Sat to upcoming Sunday teaching week
    const getCurWeekMatch = attSrcRaw.match(/getCurrentAcademicWeek:\s*function\([^)]*\)\s*\{[\s\S]*?\n        \},/);
    const getDefWeekMatch = attSrcRaw.match(/getDefaultTimetableWeek:\s*function\([^)]*\)\s*\{[\s\S]*?\n        \},/);
    assert(getCurWeekMatch && getDefWeekMatch, 'attendance_hub.js must define getDefaultTimetableWeek');
    const weekSandbox = { Date };
    vm.runInNewContext(`const Hub = { ${getCurWeekMatch[0]}\n${getDefWeekMatch[0]} }; globalThis.__Hub = Hub;`, weekSandbox);
    assert.strictEqual(weekSandbox.__Hub.getCurrentAcademicWeek(new Date(2026, 11, 19)), 8, 'Sat 2026-12-19 strict academic week is 8');
    assert.strictEqual(weekSandbox.__Hub.getDefaultTimetableWeek(new Date(2026, 11, 19)), 9, 'Sat 2026-12-19 default timetable week must advance to 9 (Sun 2026-12-20)');
    assert.strictEqual(weekSandbox.__Hub.getDefaultTimetableWeek(new Date(2026, 11, 16)), 8, 'Wed 2026-12-16 default timetable week must stay 8');

    console.log('  ✅ PASS: Cross-device bidirectional statusUpdatedAt sync, dedup, dismissal lock, realtime, TOAST guard, open-reset, CheeseFork resilience, weekend timetable week, pull-before-push CRDT & zero-egress updated_at gate verified.\n');
    console.log('================================================================');
    console.log('🎉 ALL CROSS-DEVICE TASK SYNC, U-06 & L-07 TESTS PASSED!');
    console.log('================================================================');
    process.exit(0);
})().catch((err) => {
    console.error('❌ TEST FAILED:', err);
    process.exit(1);
});

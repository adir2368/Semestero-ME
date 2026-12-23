// The planner must give the same answer about a course with and without the live Technion catalogue.
// The app's own copy of that catalogue (cheesefork_database.js) stands in for the live one, so this needs no internet.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const element = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === 'forEach' ? () => {} : element(), set: () => true, apply: () => element() });
const page = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, navigator: {}, location: { search: '', hostname: '' }, addEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: element, body: element() },
    gameState: { courses: {} }
};
page.window = page; vm.createContext(page);
for (const f of ['cheesefork_database.js', 'planner_catalog.js', 'planner_module.js']) vm.runInContext(read(f), page);

const technion = new Map(page.CHEESEFORK_DB.map(c => [c.rawNum, { code8: c.rawNum, code6: c.code6, name: c.name, credits: c.credits, prereqsRaw: c.prereqs || '' }]));
const eight = c => { c = String(c); return c.length === 8 ? c : '0' + c.padStart(6, '0').slice(0, 3) + '0' + c.padStart(6, '0').slice(3); };
page.findCheeseForkCourse = code => { const c = technion.get(eight(code)); return c ? { ...c, rawNum: c.code8 } : null; };
const live = { lookupCourse: code => technion.get(eight(code)) || null, hasCatalog: () => true }, notLoaded = { lookupCourse: () => null, hasCatalog: () => false };

const check = (code, semester, placed, catalogue) => {
    page.SapSyncEngine = catalogue;
    const { valid, unchecked } = page.DegreePlanner.checkPrerequisites({ code, altCode: code }, semester, placed); return { valid, unchecked };
};
const both = (code, semester, placed) => {
    const [a, b] = [check(code, semester, placed, live), check(code, semester, placed, notLoaded)];
    assert.deepStrictEqual(b, a, `${code} in semester ${semester}: a different answer without the live catalogue`); return a.valid;
};

// 1. Every course the app has rules for, in every semester, next to the recommended plan
const recommended = {}; for (const s of page.PLANNER_CATALOG.SUGGESTED_MANDATORY_SYLLABUS) for (const c of s.courses) recommended[eight(c.code)] = s.semester;
const known = Object.keys(page.PLANNER_CATALOG.ALL_COURSES_MAP).filter(c => /^\d{8}$/.test(c)); assert(known.length > 100);
for (const code of known) for (let semester = 1; semester <= 8; semester++) { const others = { ...recommended }; delete others[code]; both(code, semester, others); }

// 2. Physics 2: the Technion text also asks for 01130014, a pre-course that is not in the catalogue
const before = { '01140051': 1, '01040043': 2 };
assert.strictEqual(both('01140052', 3, before), true, 'Physics 2 after Physics 1 and Calculus 2');
assert.strictEqual(both('01140052', 1, before), false, 'Physics 2 before Calculus 2');
// 3. Linear Systems next to Dynamics, as in the recommended plan
assert.strictEqual(both('00340032', 4, { '01040065': 1, '01040131': 2, '00340010': 4 }), true, 'Linear Systems in its recommended semester');
// 4. A course the app has no rules for: the Technion text decides
const other = [...technion.values()].find(c => !page.PLANNER_CATALOG.ALL_COURSES_MAP[c.code8] && /^\d{8} או \d{8}$/.test(c.prereqsRaw)); assert(other);
assert.strictEqual(both(other.code8, 3, {}), false); assert.strictEqual(both(other.code8, 3, { [other.prereqsRaw.slice(0, 8)]: 1 }), true);
// 5. A course nobody knows: not refused, and marked as unchecked only while the live catalogue is missing
assert.deepStrictEqual(check('09990999', 3, {}, notLoaded), { valid: true, unchecked: true });
assert.strictEqual(check('09990999', 3, {}, live).unchecked, false);
console.log(`Same answers with and without the live catalogue for ${known.length} courses`);

// Semesters are called by number and season ("סמסטר 9 · חורף"), and "התחלתי באביב" turns the seasons around everywhere: names, offered courses, summers.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), app = read('app.js');
const start = app.indexOf('function getHebrewSemesterMeta(sem) {'), end = app.indexOf('window.getHebrewSemesterMeta = ', start); assert(start > 0 && end > start);
const win = { console, setTimeout, localStorage: { getItem: () => null, setItem() {} } }; win.window = win; win.gameState = {}; vm.createContext(win);
vm.runInContext(read('utils.js'), win); vm.runInContext(read('planner_catalog.js'), win); vm.runInContext(app.slice(start, end), win);
const names = () => [1, 2, 9, 10].map(win.semesterName), offered = (code, sem) => win.PLANNER_CATALOG.isCourseOfferedInSemester(code, null, sem).offered;

// 1. Started in the winter, as before
assert.deepStrictEqual(names(), ['סמסטר 1 · חורף', 'סמסטר 2 · אביב', 'סמסטר 9 · חורף', 'סמסטר 10 · אביב']);
assert.strictEqual(win.getHebrewSemesterMeta(9).fullLabel, 'שנה ה׳ - סמסטר 9 · חורף'); assert.strictEqual(win.getHebrewSemesterMeta(9).shortLabel, '9');
assert(offered('00350026', 7) && !offered('00350026', 8), 'A winter course belongs in an odd semester');
assert(offered('00340057', 8) && !offered('00340057', 7), 'A spring course belongs in an even semester');

// 2. Started in the spring
win.gameState = { startedInSpring: true };
assert.deepStrictEqual(names(), ['סמסטר 1 · אביב', 'סמסטר 2 · חורף', 'סמסטר 9 · אביב', 'סמסטר 10 · חורף']);
assert(offered('00350026', 8) && !offered('00350026', 7), 'After a start in the spring a winter course belongs in an even semester');
assert(offered('00340057', 7) && !offered('00340057', 8), 'After a start in the spring a spring course belongs in an odd semester');

// 3. A summer stays a summer
assert.strictEqual(win.semesterTerm(2.5), 'summer'); assert.strictEqual(win.semesterName(4.5), 'סמסטר קיץ ב׳'); assert(win.getHebrewSemesterMeta(2.5).fullLabel.includes('קיץ'));

// 4. No list offers a semester by letter, and nobody works out a season without the setting
for (const file of ['index.html', 'app.js', 'auth_sync.js', 'planner_module.js', 'grade_sheet.js']) {
    const text = read(file);
    assert(!/(<option[^>]*>(שנה [א-ת]['׳] - )?|notion-semester-pill[^>]*>)סמסטר [א-ח]['׳]/.test(text), file + ' names a semester by letter');
    assert(!/% 2 (===|==) [01]\)? ?\? ?'(חורף|אביב)'/.test(text), file + ' works out the season by itself: use semesterSeason()');
}
console.log('Semester names: all checks passed');

// The courses of one semester always get clearly different colors, the same on every device and every day. A color the student chose stays.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), app = read('app.js');
const between = (from, to) => { const start = app.indexOf(from), end = app.indexOf(to, start); assert(start >= 0 && end > start, 'Not found in app.js: ' + from); return app.slice(start, end); };
const code = between('const COURSE_NOTION_ICONS = {', '// Notion-Style Course Icon & Color Customizer') + between('const COURSE_ACCENT_COLORS = {', 'function normalizeIconCourseKey')
    + '\nObject.assign(window, { COURSE_COLOR_PALETTE, COURSE_COLORS_ALIKE, colorDistance });';
const sandbox = { window: {} }; sandbox.gameState = undefined; vm.createContext(sandbox); vm.runInContext(code, sandbox);
const { getCourseAccentColor, COURSE_COLOR_PALETTE: palette, COURSE_COLORS_ALIKE: alike, colorDistance } = sandbox.window;

const course = (code, status = 'active', semester = 3) => ({ code, status, semester });
const use = (courses, more = {}) => { sandbox.window.gameState = sandbox.gameState = { currentActiveSemester: 3, courses: Object.fromEntries(courses.map(c => [c.code, c])), ...more }; };
const colorsOf = codes => Object.fromEntries(codes.map(c => [c, getCourseAccentColor(c)]));
const different = (codes, what) => codes.forEach((a, i) => codes.slice(i + 1).forEach(b => {
    const [x, y] = [getCourseAccentColor(a), getCourseAccentColor(b)];
    assert(colorDistance(x, y) >= alike, `${what}: ${a} (${x}) and ${b} (${y}) look alike`);
}));

// 1. The palette itself: all colors differ, and none looks like the red of an urgent task
palette.forEach((a, i) => palette.slice(i + 1).forEach(b => assert(colorDistance(a, b) >= alike, `${a} and ${b} look alike`)));
assert(colorDistance('#ec4899', '#f43f5e') < alike, 'The old pink and red must count as alike');
['#ef4444', '#f43f5e'].forEach(red => palette.forEach(c => assert(colorDistance(c, red) > 0.1, `${c} looks like the red of an urgent task`)));

// 2. The courses of the third semester, and every pair of colors in it
const third = ['114052', '034053', '034056', '034035', '104228', '03940805'];
use(third.map(c => course(c))); different(third, 'Third semester');
const usual = colorsOf(third);

// 3. The same colors in another order, with other spellings of the code, and when a course is finished during the semester
use([...third].reverse().map(c => course(c))); assert.deepStrictEqual(colorsOf(third), usual, 'The order of the courses changed the colors');
assert.strictEqual(getCourseAccentColor('01040228'), usual['104228']); assert.strictEqual(getCourseAccentColor('34053'), usual['034053']); assert.strictEqual(getCourseAccentColor('3940805'), usual['03940805']);
use(third.map((c, i) => course(c, i % 2 ? 'mastered' : 'active'))); assert.deepStrictEqual(colorsOf(third), usual, 'Finishing a course changed the colors');

// 4. A lesson that is only in the timetable, and suggested courses of the plan, never take a color from a course the student takes
use([...third.map(c => course(c)), course('034010', 'available'), course('034028', 'locked')], { timetable: { days: [{ classes: [{ courseId: '03240033' }] }] } });
different([...third, '03240033', '034010', '034028'], 'With timetable and suggestions'); assert.deepStrictEqual(colorsOf(third), usual, 'Other courses changed the colors');

// 5. Any courses at all, as many as there are colors
for (let round = 0, seed = 7; round < 300; round++) {
    const codes = new Set(); while (codes.size < 3 + round % (palette.length - 2)) { seed = (seed * 48271) % 2147483647; codes.add(String(30000 + seed % 300000).padStart(6, '0')); }
    use([...codes].map(c => course(c))); different([...codes], 'Random courses');
}
use(Array.from({ length: 14 }, (_, i) => course('0500' + (10 + i)))); // more courses than colors: still a color for each
assert(Object.values(colorsOf(Object.keys(sandbox.gameState.courses))).every(c => palette.includes(c)));

// 6. A color the student chose stays exactly as it is, also a red one, and the other courses keep away from it
use(third.map(c => course(c)), { courseCustomIcons: { '104228': { iconKey: 'nabla', color: '#a855f7' }, '034035': { iconKey: 'flame', color: '#ef4444' } } });
assert.strictEqual(getCourseAccentColor('104228'), '#a855f7'); assert.strictEqual(getCourseAccentColor('01040228'), '#a855f7'); assert.strictEqual(getCourseAccentColor('034035'), '#ef4444');
different(third, 'With chosen colors');
use(third.map(c => course(c)), { courseCustomIcons: { '104228': { iconKey: 'nabla', color: '"><img src=x>' } } });
assert.deepStrictEqual(colorsOf(third), usual, 'Something that is not a color must not reach the page');

// 7. Courses of other semesters differ among themselves too, and an empty record still gives a color
use([...third.map(c => course(c)), course('104131', 'mastered', 2), course('104043', 'mastered', 2), course('034028', 'mastered', 2), course('125013', 'mastered', 2)]);
different(['104131', '104043', '034028', '125013'], 'Second semester'); assert.deepStrictEqual(colorsOf(third), usual);
sandbox.window.gameState = undefined; assert(palette.includes(getCourseAccentColor('104228')) && palette.includes(getCourseAccentColor('')));

// 8. No screen has its own color for a course
assert(!/timetable-card-(physics|solids|computing|thermo|pde|yoga)/.test(read('styles.css')), 'The timetable must take the color of the course');
console.log('Course colors: all checks passed. Third semester:', JSON.stringify(usual));

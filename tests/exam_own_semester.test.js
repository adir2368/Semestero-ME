// Spring is published while the winter exams are still ahead. A winter course that is also given in spring must keep its winter exam dates.
const path = require('path'), assert = require('assert');
const RealDate = Date; let today = '2027-02-10';
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.parse(today + 'T12:00:00')])); } static now() { return RealDate.parse(today + 'T12:00:00'); } };
global.window = global; global.isMidtermTask = () => false;
const engine = require(path.join(process.env.APP_ROOT || path.join(__dirname, '..'), 'sap_sync_engine.js'));

const WINTER = { year: 2026, semester: 200, start: '2026-10-28', end: '2027-03-23' }, SPRING = { year: 2026, semester: 201, start: '2027-03-24', end: '2027-08-28' };
const SUMMER = { year: 2025, semester: 202, start: '2026-08-30', end: '2026-10-27' };
const course = (code, a, b, room) => ({ general: { 'מספר מקצוע': code, 'שם מקצוע': 'קורס', 'נקודות': '4', 'מועד א': a, 'מועד ב': b },
    schedule: [{ 'יום': 'ראשון', 'קבוצה': 10, 'שעה': '09:30 - 11:30', 'בניין': 'אולמן', 'חדר': room, 'מרצה/מתרגל': 'מרצה' }] });
const catalogs = {
    '2026_200': [course('00340053', '18-02-2027', '18-03-2027', '101'), course('01040228', '24-02-2027', '26-03-2027', '102')], // the second one's מועד ב is after the official end
    '2026_201': [course('00340053', '20-07-2027', '20-08-2027', '201'), course('01040228', '22-07-2027', '22-08-2027', '202'), course('00340035', '25-07-2027', '25-08-2027', '203')],
};
let listed, asked;
global.fetch = async url => {
    const u = String(url); if (u.includes('last_semesters')) return new Response(JSON.stringify(listed)); if (u.includes('latest.json')) return new Response('{}');
    const key = (u.match(/courses_(\d+_\d+)\.json/) || [])[1]; asked.add(key);
    return catalogs[key] ? new Response(JSON.stringify(catalogs[key])) : new Response('', { status: 404 });
};
async function sync(date, { terms = [SPRING, WINTER, SUMMER], timetable = null } = {}) {
    today = date; listed = terms; asked = new Set();
    const saved = code => ({ code, name: 'קורס', status: 'active', credits: 4, tasks: [] });
    const lesson = { courseId: '034053', type: 'הרצאה 10', startTime: '09:30', room: '' };
    global.gameState = { courses: { '034053': saved('034053'), '104228': saved('104228'), '034035': saved('034035') },
        timetable: timetable ? { semester: timetable, days: [{ dayIndex: 0, name: 'ראשון', classes: [lesson] }] } : null };
    await engine.syncAll({ silent: true, showToastOnDiff: false, forceRefresh: true });
    const c = global.gameState.courses, dates = code => `${c[code].moedA || '-'} ${c[code].moedB || '-'}`;
    const task = c['034053'].tasks.find(t => t.title === 'מועד א');
    return { solids: dates('034053'), pde: dates('104228'), thermo: dates('034035'), task: task && task.dueDate, room: lesson.room, asked: [...asked].sort().join() };
}
const WINTER_SOLIDS = '2027-02-18 2027-03-18', SPRING_SOLIDS = '2027-07-20 2027-08-20', WINTER_PDE = '2027-02-24 2027-03-26', SPRING_PDE = '2027-07-22 2027-08-22';
let failed = 0; const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { failed++; console.error('✗', what, '\n   ', e.message.slice(0, 600)); } };

(async () => {
    await step('spring is published during the winter exams: the winter dates stay, and spring is not downloaded', async () => {
        const r = await sync('2027-02-10', { timetable: '202601' });
        assert.equal(r.solids, WINTER_SOLIDS); assert.equal(r.task, '2027-02-18'); assert.equal(r.room, 'אולמן 101'); assert.equal(r.asked, '2026_200');
    });
    await step('the timetable of spring is imported early: its course gets the spring dates, the others stay in winter', async () => {
        const r = await sync('2027-03-10', { timetable: '202602_' });
        assert.equal(r.solids, SPRING_SOLIDS); assert.equal(r.room, 'אולמן 201'); assert.equal(r.pde, WINTER_PDE);
    });
    await step('spring has started, and a winter exam is still ahead: that exam stays', async () => {
        const r = await sync('2027-03-25', { timetable: '202602' });
        assert.equal(r.pde, WINTER_PDE); assert.equal(r.solids, SPRING_SOLIDS); assert.equal(r.thermo, '2027-07-25 2027-08-25');
    });
    await step('the same days without the winter catalog: nothing is overwritten', async () => {
        const fresh = '2026_200';
        const r = engine.reconcileStateWithSap({ courses: { '104228': { code: '104228', status: 'active', tasks: [] } } }, engine.buildCatalogMapFromArray(catalogs['2026_201']), { termKey: '2026_201', today: '2027-03-25', previous: { termKey: fresh, map: null } });
        assert.equal(r.examsUpdated, 0);
    });
    await step('in spring every course gets the spring dates, also with an old winter timetable', async () => {
        const r = await sync('2027-05-10', { timetable: '202601' });
        assert.equal(r.solids, SPRING_SOLIDS); assert.equal(r.pde, SPRING_PDE); assert.equal(r.asked, '2026_201');
    });
    await step('only winter is listed, as today', async () => { const r = await sync('2026-12-31', { terms: [WINTER, SUMMER, { year: 2025, semester: 201 }] }); assert.equal(r.solids, WINTER_SOLIDS); assert.equal(r.thermo, '- -'); });
    await step('a list without dates works as before: the newest semester', async () => { const r = engine.pickSemesters([{ year: 2025, semester: 201 }, { year: 2026, semester: 200 }], ''); assert.equal(r.running, '2026_200'); assert.equal(r.previous, ''); });
    process.exit(failed ? 1 : 0);
})();

// The generator must lock the sport group the student chose. Yoga is one choice of several, never the default.
const assert = require('assert');
const { generateTimetableCombinations } = require('../timetable_generator.js');
const PE = '03940805';
const groups = (gameState, preferences) => {
    global.gameState = gameState;
    const options = generateTimetableCombinations([PE], preferences); assert(options.length > 0, 'no timetable was generated');
    return options.map(o => o.days.flatMap(d => d.classes)[0]);
};
const inTimetable = (dayIndex, startTime, endTime, type) => ({ timetable: { days: [{ dayIndex, classes: [{ courseId: PE, type, startTime, endTime, lecturer: 'מדריך', room: 'אולם' }] }] } });

const open = groups({});
assert.deepStrictEqual(open.map(c => c.group).sort(), ['24', '25', '26', '27'], 'a student without a group must get all of them');
assert(open.every(c => !c.isAnchor), 'nothing may be locked before the student chooses');

const athletics = groups(inTimetable(1, '08:00', '09:30', 'אתלטיקה 25'));
assert.deepStrictEqual(athletics.map(c => [c.group, c.isAnchor]), [['25', true]], 'athletics must stay athletics');

const yoga = groups(inTimetable(4, '07:30', '09:00', 'יוגה 24'));
assert.deepStrictEqual(yoga.map(c => [c.group, c.isAnchor]), [['24', true]], 'a student who chose yoga keeps it');

// A group that the built-in list does not have, chosen in the degree planner
const plan = { degreePlan: [{ semester: 3, courses: [{ code: PE, selectedClub: 'האטה יוגה', scheduleSlot: { dayIndex: 2, startTime: '12:30', endTime: '14:00', room: 'אולם קנדה' } }] }] };
assert.deepStrictEqual(groups(plan).map(c => [c.startTime, c.endTime, c.room, c.isAnchor]), [['12:30', '14:00', 'אולם קנדה', true]], 'a group from the planner must be used');

// The student released the lock
assert(groups(inTimetable(4, '07:30', '09:00', 'יוגה 24'), { anchorGroups: {} }).length > 1, 'a released group must be flexible');

delete global.gameState; const fallback = generateTimetableCombinations([], {});
assert(fallback.every(o => o.days.every(d => d.classes.every(c => c.courseId !== PE))), 'yoga must not be added when no course is selected');
console.log('Sport group test passed');

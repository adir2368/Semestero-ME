const fs = require('fs');
const assert = require('assert');

// Mock browser globals
global.window = global;
window.addEventListener = () => {};
window.removeEventListener = () => {};

const mockEl = {
    style: {},
    innerText: '',
    value: '',
    dataset: {},
    scrollIntoView: () => {},
    focus: () => {},
    setAttribute: () => {},
    getAttribute: () => '',
    querySelector: () => mockEl,
    querySelectorAll: () => [mockEl],
    appendChild: () => {},
    removeChild: () => {},
    remove: () => {},
    classList: { add: () => {}, remove: () => {}, contains: () => false, toggle: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {}
};

global.document = {
    getElementById: () => mockEl,
    querySelector: () => mockEl,
    querySelectorAll: () => [mockEl],
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement: () => mockEl,
    createElementNS: () => mockEl,
    documentElement: { style: {}, classList: { contains: () => false, add: () => {}, remove: () => {} } },
    body: mockEl
};

global.localStorage = {
    getItem: (k) => k === 'ast_cheesefork_url' ? 'https://cheesefork.cf/#/?semester=202601&uid=D4bh8oHO0GQI5Gx1iYAbWsouBVx2' : null,
    setItem: () => {},
    removeItem: () => {}
};
global.gameState = {
    courses: {},
    currentActiveSemester: 3
};

// Load app.js
const appCode = fs.readFileSync('app.js', 'utf8');
eval(appCode);

async function runTests() {
    console.log("Testing CheeseFork Precision Sync & Enrichment (v2.10.0)...");
    
    // Test 1: decodeCheeseForkHexKey
    assert.strictEqual(typeof decodeCheeseForkHexKey, 'function', 'decodeCheeseForkHexKey must be a function');
    assert.strictEqual(decodeCheeseForkHexKey('05d405e805e605d005d4'), 'הרצאה');
    assert.strictEqual(decodeCheeseForkHexKey('05ea05e805d205d505dc'), 'תרגול');
    assert.strictEqual(decodeCheeseForkHexKey('sport'), 'sport');
    console.log("✓ Test 1 Passed: decodeCheeseForkHexKey correctly decodes hex UTF-16 and preserves non-hex keys");

    // Test 2: Safe Room Enrichment
    const mockTimetable = {
        days: [
            {
                dayIndex: 1,
                classes: [
                    {
                        courseId: '034053',
                        startTime: '10:30',
                        endTime: '14:30',
                        type: 'הרצאה 10',
                        room: 'כיתת טכניון',
                        lecturer: ''
                    }
                ]
            }
        ]
    };
    enrichTimetableWithAuthenticRooms(mockTimetable);
    const enrichedClass = mockTimetable.days[0].classes[0];
    assert.strictEqual(enrichedClass.type, 'הרצאה 10', 'enrichTimetableWithAuthenticRooms must not mutate type');
    assert.strictEqual(enrichedClass.startTime, '10:30', 'enrichTimetableWithAuthenticRooms must heal startTime to 10:30');
    assert.strictEqual(enrichedClass.endTime, '14:30', 'enrichTimetableWithAuthenticRooms must heal endTime to 14:30');
    assert.strictEqual(enrichedClass.room, 'הנדסה כימית 1', 'enrichTimetableWithAuthenticRooms must enrich missing/placeholder room safely');
    assert.strictEqual(enrichedClass.lecturer, "פרופ' יוסף גבלי", 'enrichTimetableWithAuthenticRooms must enrich lecturer safely');

    // Verify enrichTimetableWithAuthenticRooms NEVER overwrites a real room fetched live from SAP/CheeseFork
    mockTimetable.days[0].classes[0].room = 'אולמן 999';
    enrichTimetableWithAuthenticRooms(mockTimetable);
    assert.strictEqual(mockTimetable.days[0].classes[0].room, 'אולמן 999', 'enrichTimetableWithAuthenticRooms must NEVER overwrite a real live room');
    console.log("✓ Test 2 Passed: enrichTimetableWithAuthenticRooms preserves live rooms and safely heals missing rooms/lecturers");

    // Test 3: Live syncLiveCheeseForkData execution using https://cheesefork.netlify.app/?semester=202601&uid=...
    // Seed locked curriculum courses (including 114052) to ensure recalculateCourseStates does NOT relock synced CheeseFork courses!
    gameState.courses['114052'] = { code: '114052', name: 'פיסיקה 2', semester: 3, status: 'locked', prerequisites: ['114051', '104043'], tasks: [] };
    await window.syncLiveCheeseForkData('https://cheesefork.netlify.app/?semester=202601&uid=D4bh8oHO0GQI5Gx1iYAbWsouBVx2', true);
    const tt = window.getActiveTimetableSchedule();
    assert.ok(tt && Array.isArray(tt.days), "Timetable must exist and have days");

    const totalRenderedClasses = tt.days.reduce((sum, d) => sum + (d.classes ? d.classes.length : 0), 0);
    assert.strictEqual(totalRenderedClasses, 12, `All 12 classes from CheeseFork (incl. 114052) must remain active after recalculateCourseStates, got ${totalRenderedClasses}`);
    assert.strictEqual(tt.days[0].classes.length, 0, "Sunday must be free (PDE moved to Tuesday Group 23)");

    // Verify Monday Solids Lecture (SAP SLcM room: הנדסה כימית 1)
    const mondaySolids = tt.days[1].classes.find(c => c.courseId.includes('34053') && c.type.includes('הרצאה'));
    assert.ok(mondaySolids, "Monday 034053 lecture must be present");
    assert.strictEqual(mondaySolids.startTime, '10:30', "Monday 034053 must start at 10:30");
    assert.strictEqual(mondaySolids.endTime, '14:30', "Monday 034053 must end at 14:30");
    assert.strictEqual(mondaySolids.room, 'הנדסה כימית 1', "Monday 034053 must be in הנדסה כימית 1");
    assert.strictEqual(mondaySolids.lecturer, "פרופ' יוסף גבלי", "Monday 034053 lecturer must be פרופ' יוסף גבלי");

    // Verify Tuesday PDE Tutorial 23 (12:30 - 14:30, אולמן 506, אמתי אלפרין)
    const tuesdayPdeTut = tt.days[2].classes.find(c => c.courseId.includes('104228') && c.type.includes('תרגול'));
    assert.ok(tuesdayPdeTut, "Tuesday 104228 tutorial 23 must be present");
    assert.strictEqual(tuesdayPdeTut.type, 'תרגול 23');
    assert.strictEqual(tuesdayPdeTut.room, 'אולמן 506');
    assert.strictEqual(tuesdayPdeTut.lecturer, 'אמתי אלפרין');

    // Verify Tuesday Computing Tutorial 11
    const tuesdayComp = tt.days[2].classes.find(c => c.courseId.includes('34056') && c.type.includes('תרגול'));
    assert.ok(tuesdayComp, "Tuesday 034056 tutorial 11 must be present");
    assert.strictEqual(tuesdayComp.startTime, '14:30');
    assert.strictEqual(tuesdayComp.endTime, '16:30');
    assert.strictEqual(tuesdayComp.room, 'אולמן 501');
    assert.strictEqual(tuesdayComp.lecturer, 'מר גיא ארבר');

    // Verify Wednesday Physics 2 Tutorial 13 (SAP SLcM room: אולמן 504) & Thermo Tutorial 12 (אולמן 606)
    const wednesdayPhysTut = tt.days[3].classes.find(c => c.courseId.includes('114052') && c.type.includes('תרגול'));
    assert.ok(wednesdayPhysTut, "Wednesday 114052 tutorial must be present");
    assert.strictEqual(wednesdayPhysTut.type, 'תרגול 13');
    assert.strictEqual(wednesdayPhysTut.room, 'אולמן 504');
    assert.strictEqual(wednesdayPhysTut.lecturer, 'גב\' נעם הנץ גמליאל');

    const wednesdayThermoTut = tt.days[3].classes.find(c => c.courseId.includes('34035') && c.type.includes('תרגול'));
    assert.ok(wednesdayThermoTut, "Wednesday 034035 tutorial 12 must be present");
    assert.strictEqual(wednesdayThermoTut.type, 'תרגול 12');
    assert.strictEqual(wednesdayThermoTut.room, 'אולמן 606');
    assert.strictEqual(wednesdayThermoTut.lecturer, 'יעקב לנצר');

    // Verify Thursday PDE Lecture 20 & Solids Tutorial 21
    const thursdayPde = tt.days[4].classes.find(c => c.courseId.includes('104228') && c.type.includes('הרצאה'));
    assert.ok(thursdayPde, "Thursday 104228 lecture must be present");
    assert.strictEqual(thursdayPde.room, 'הנדסה כימית 1');
    assert.strictEqual(thursdayPde.lecturer, 'ד"ר רועי בר און');

    const thursdaySolids = tt.days[4].classes.find(c => c.courseId.includes('34053') && c.type.includes('תרגול'));
    assert.ok(thursdaySolids, "Thursday 034053 tutorial 21 must be present");
    assert.strictEqual(thursdaySolids.startTime, '12:30');
    assert.strictEqual(thursdaySolids.endTime, '14:30');
    assert.strictEqual(thursdaySolids.room, 'אולמן 205');
    assert.strictEqual(thursdaySolids.lecturer, 'מר יובל בר-רצון');

    // Verify Wednesday HAS Computing Lecture 10 (14:30 - 17:30)
    const wednesdayComp = tt.days[3].classes.find(c => c.courseId.includes('34056') && c.type.includes('הרצאה'));
    assert.ok(wednesdayComp, "Wednesday 034056 lecture must be present on Wednesday");
    assert.strictEqual(wednesdayComp.startTime, '14:30');
    assert.strictEqual(wednesdayComp.endTime, '17:30');
    assert.strictEqual(wednesdayComp.room, 'הנדסה כימית 1');
    assert.strictEqual(wednesdayComp.lecturer, 'ד\"ר דניאל הקסנר');

    console.log("✓ Test 3 Passed: Live Netlify CheeseFork + SAP SLcM sync matches all 12 classes, rooms, and lecturers 1:1");

    console.log("\n🎉 ALL 3 CHEESEFORK PRECISION TESTS PASSED FLAWLESSLY!");
    process.exit(0);
}

runTests().catch(err => {
    console.error("Test failed:", err);
    process.exit(1);
});

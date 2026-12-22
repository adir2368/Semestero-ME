// The first restore point must show the student's own numbers. Up to v3.5.2 every student got the same fixed average.
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = name => { const i = source.indexOf(`function ${name}(`); assert(i >= 0, `${name} is missing`); return source.slice(i, source.indexOf('\n}', i) + 2); };
const run = gameState => {
    const box = vm.createContext({ gameState });
    vm.runInContext(`${fn('createCompactRevisionSnapshot')}\n${fn('ensureBaselineRevisions')}\nensureBaselineRevisions(); ensureBaselineRevisions();`, box);
    return JSON.parse(JSON.stringify(box.gameState.revisions));
};

const fresh = run({ gpa: 0 });
assert.strictEqual(fresh.length, 1); assert.strictEqual(fresh[0].gpa, undefined); assert.strictEqual(fresh[0].credits, 0);

const own = run({ gpa: 71.234, credits: 20, completedCourses: 6 });
assert.deepStrictEqual([own[0].gpa, own[0].credits, own[0].completedCourses], [71.23, 20, 6]);

const upgraded = run({ gpa: 71, revisions: [
    { id: 'rev-baseline-1', gpa: 99, stateSnapshot: null },
    { id: 'rev-baseline-2', gpa: 99, stateSnapshot: { gpa: 70, credits: 18, completedCourses: 5, courses: { a: 1 } } },
    { id: 'rev-5', gpa: 75, name: 'mine' }] });
assert.deepStrictEqual(upgraded.map(r => r.id), ['rev-baseline-start', 'rev-5']);
assert.strictEqual(upgraded[0].gpa, 70); assert.deepStrictEqual(upgraded[0].stateSnapshot.courses, { a: 1 }, 'the saved copy must stay'); assert.strictEqual(upgraded[1].gpa, 75);
console.log('Revision start point: all checks passed');

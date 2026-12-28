// Which of two devices has the newer value of a field. With three devices that sync in pairs, a device can hold an old value that it got from
// a third one, so what a pair last had in common is not enough to tell. Therefore each device keeps the last values of every field, as
// fingerprints with the time each was set, and the devices pass these lists on with every sync. A value that is in the other
// device's list, but isn't its current one, is an older one.
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.WifiHistory = make(); })(typeof self === 'undefined' ? this : self, function () {
    const KEEP = 20;
    // Fields that describe the same things are decided together
    const GROUPS = [
        ['courses', 'completedTaskRegistry', 'dismissedTaskRegistry', 'deletedTaskIds', 'deletedTaskTimestamps', 'revivedTaskTimestamps', 'userTaskOverrides'],
        ['customCalendarEvents', 'deletedCalendarEventTimestamps', 'customEventGroups', 'eventGroupColors'],
        ['degreePlan', 'degreePlanUnassigned']
    ];
    const SKIP = 'degreePlanUpdatedAt'; // showing a plan sets it again
    const keysOf = (...all) => [...new Set(all.flatMap(o => Object.keys(o || {})))].filter(k => k !== SKIP);
    const last = list => list && list[list.length - 1];
    const timeOf = (list, print) => { const found = (list || []).find(e => e[0] === print); return found ? Number(found[1]) || 0 : 0; };
    // at: when the other side set it. Later than this list knows means that it was set to the same value again
    const isOlder = (list, print, at) => (list || []).slice(0, -1).some(e => e[0] === print && at <= Number(e[1]));

    // Adds what changed here since the last time. history: { field: [[fingerprint, time], ...] }, the current value last. '' is a missing field.
    function note(history, prints, now) {
        const isNew = !history, out = {};
        keysOf(history, prints).forEach(k => {
            const list = (history && history[k]) || [], print = prints[k] || '';
            out[k] = last(list) && last(list)[0] === print ? list : [...list.filter(e => e[0] !== print), [print, isNew ? 0 : now]].slice(-KEEP);
        });
        return out;
    }

    // mine and theirs: { history, prints }. take: only one side changed since. newer: both changed, and this side did it last.
    function decide(mine, theirs) {
        const take = {}, newer = {};
        keysOf(mine.prints, theirs.prints).forEach(k => {
            const a = mine.prints[k] || '', b = theirs.prints[k] || ''; if (a === b) return;
            const mineAt = timeOf(mine.history[k], a), theirsAt = timeOf(theirs.history[k], b);
            const theirsOlder = isOlder(mine.history[k], b, theirsAt), mineOlder = isOlder(theirs.history[k], a, mineAt);
            const later = mineAt === theirsAt ? null : mineAt > theirsAt ? 'mine' : 'theirs';
            const side = theirsOlder && mineOlder ? later : theirsOlder ? 'mine' : mineOlder ? 'theirs' : null;
            if (side) take[k] = side;
            if (later) newer[k] = later;
        });
        GROUPS.forEach(group => {
            const differ = group.filter(k => (mine.prints[k] || '') !== (theirs.prints[k] || '')), sides = new Set(differ.map(k => take[k]));
            if (sides.size > 1) differ.forEach(k => { delete take[k]; });
        });
        return { take, newer };
    }

    // The list after joining: the values of both sides by time, and the joined one last
    function join(a, b, prints, now) {
        const out = {};
        keysOf(a, b, prints).forEach(k => {
            const print = prints[k] || '', times = new Map();
            [...(a && a[k]) || [], ...(b && b[k]) || []].forEach(([p, at]) => times.set(p, Math.max(times.get(p) || 0, Number(at) || 0)));
            const at = times.has(print) ? times.get(print) : now; times.delete(print);
            out[k] = [...[...times].sort((x, y) => x[1] - y[1]), [print, at]].slice(-KEEP);
        });
        return out;
    }
    return { note, decide, join };
});

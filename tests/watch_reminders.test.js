// The watch reminds about every class of a week, and gets the days without classes from the phone.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// 1. app.js marks holidays, exams and breaks for the watch
const app = read('app.js'), start = app.indexOf('const offDates = {};'), end = app.indexOf('fullTimetableDays.push(', start);
assert(start > 0 && end > start, 'app.js must send offDates to the watch');
const page = { console, Date, setTimeout, localStorage: { getItem: () => null, setItem() {} } };
page.window = page; vm.createContext(page);
vm.runInContext(read('technion_academic_calendar.js'), page);
const offDates = dIdx => vm.runInContext(`(() => { const now = new Date(2026, 11, 1, 12), dIdx = ${dIdx}; ${app.slice(start, end)} return offDates; })()`, page);
assert.strictEqual(offDates(4)['2026-12-10'], 'holiday', 'Hanukkah is a holiday');
assert.strictEqual(offDates(1)['2027-02-08'], 'exams', 'February is an exam period');
assert.strictEqual(offDates(1)['2026-12-14'], undefined, 'A normal Monday has classes');
console.log('ok: holidays and exams reach the watch');

// 2. The alarm times, in the real Java file
if (spawnSync('javac', ['-version']).status !== 0) { console.log('SKIPPED: no Java compiler on this computer'); process.exit(0); }
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-reminders-'));
fs.writeFileSync(path.join(out, 'Week.java'), `package com.technion.semestero.wear;
public class Week {
    static void check(boolean ok, String what) { if (!ok) { System.out.println("FAILED " + what); System.exit(1); } }
    public static void main(String[] a) {
        // Back to back, with a break, and early. The last day is empty.
        int[][] week = {{690}, {510, 630}, {510, 750, 870}, {510, 570, 870}, {450, 630, 750}, {}};
        for (int late = 0; late <= 6; late++) {
            int reminded = 0;
            for (int d = 0; d < week.length; d++) {
                int last = -1;
                int[][] ahead = java.util.Arrays.copyOfRange(week, d, week.length);
                for (int now = 0; now < 1440; now++) {
                    int[] next = WearReminderTimes.nextReminder(ahead, now, last);
                    for (int start : week[d]) {
                        if (now - (start - 10) < late || !WearReminderTimes.isDue(start, now, last)) continue;
                        check(next != null && next[0] == 0 && next[1] == now && next[2] == start, "a late watch reminds right away");
                        last = start; reminded++;
                    }
                }
            }
            check(reminded == 12, "12 classes, but " + reminded + " reminders with a delay of " + late + " minutes");
        }
        int[] tomorrow = WearReminderTimes.nextReminder(new int[][] {{510}, {600}}, 700, 510);
        check(tomorrow[0] == 1 && tomorrow[1] == 590, "after the last class, the next day is set");
        check(WearReminderTimes.nextReminder(new int[][] {{}, {}}, 0, -1) == null, "no classes, no reminder");
        int[][] today = {{510, 630}, {630, 870}};
        check(WearReminderTimes.nextRefresh(today, 526) == 570, "the countdown starts an hour before");
        check(WearReminderTimes.nextRefresh(today, 630) == 645, "the next class is shown after 15 minutes");
        check(WearReminderTimes.nextRefresh(today, 900) == 1441, "the day changes after midnight");
        System.out.println("ok: every class of the week gets one reminder");
    }
}`);
const env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS;
for (const [tool, args] of [['javac', ['-encoding', 'UTF-8', '-d', out, path.join(root, 'android/wear/src/main/java/com/technion/semestero/wear/WearReminderTimes.java'), path.join(out, 'Week.java')]], ['java', ['-cp', out, 'com.technion.semestero.wear.Week']]]) {
    const result = spawnSync(tool, args, { encoding: 'utf8', env });
    if (result.stdout) process.stdout.write(result.stdout);
    assert.strictEqual(result.status, 0, result.stderr);
}
fs.rmSync(out, { recursive: true, force: true });

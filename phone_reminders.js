// Class and homework reminders of the Android app. This file decides what to remind about and saves the answers given on a notification.
// Reminders.java shows them at the right time, also while the app is closed. Without it (website, computer, an older app) app.js reminds as before.
(function () {
    const bridge = () => window.SemesteroWidgetBridge;
    const active = () => Boolean(bridge() && typeof bridge().remindersPlan === 'function');
    const DAYS_AHEAD = 28, BEFORE_CLASS_MIN = 10, EVENING = 18, HOUR = 3600000, DAY_TIME = '07:30', EXAM_DAYS = 14, WAIT_MS = 1500, SAVED_KEY = 'ast_reminder_marks_saved';
    const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
    let timer = null;

    const prefs = () => (window.gameState && window.gameState.notificationPreferences) || {};
    const wants = {
        day: () => prefs().dailyBrief !== false, classes: () => prefs().class10Min !== false, tasks: () => prefs().taskDeadlines !== false, taskButtons: () => prefs().taskButtons !== false
    };
    const uid = () => String(window.AuthSync ? window.AuthSync.getActiveUser().id : 'guest');
    const loaded = () => Boolean(window.gameState && window.gameState.courses && Object.keys(window.gameState.courses).length && !window._isInitialBootLoading);
    const pad = n => String(n).padStart(2, '0'), ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const timeOn = (day, text) => { const m = String(text || '').match(/^(\d{1,2}):(\d{2})/); return m ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), +m[1], +m[2]).getTime() : null; };

    // ---- What to remind about ----
    const TASK_BUTTONS = [{ label: 'בוצע', mark: 'done', answer: 'סומן כבוצע' }, { label: 'הזכר לי אחר כך', later: true }];

    function placeOf(c) {
        const name = c.courseName || c.name || c.title || 'שיעור', room = String(c.room || '').trim();
        return room && !['טכניון', 'כיתת טכניון'].includes(room) ? `${name} · ${room}` : name;
    }

    function classItem({ c, start }, day) {
        return { id: ['class', c.courseId, day.getDay(), c.startTime, c.type, ymd(day)].join('|'), kind: 'class', tab: 'timetable', at: start - BEFORE_CLASS_MIN * 60000, until: start, title: placeOf(c),
            text: [`מתחיל ב-${c.startTime}`, c.type, c.lecturer].filter(Boolean).join(' · ') };
    }

    // The next four weeks, with the classes of each day by their time
    function days(now) {
        const calendar = window.TechnionAcademicCalendar, timetable = window.getActiveTimetableSchedule && window.getActiveTimetableSchedule();
        const teaching = calendar && timetable && timetable.days && !window.gameState.isFinalsMode;
        const term = teaching && (window.PhoneCalendar ? window.PhoneCalendar.termOf(timetable, now) : calendar.getActiveOrUpcomingTeachingTerm(now));
        return Array.from({ length: DAYS_AHEAD }, (_, i) => {
            const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), date = ymd(day), weekday = term && timetable.days.find(d => Number(d.dayIndex) === day.getDay());
            const free = !weekday || weekday.isFree || date < term.start || date > term.end || !calendar.isTeachingDay(date);
            const lessons = (free ? [] : weekday.classes || []).map(c => ({ c, start: timeOn(day, c.startTime), end: timeOn(day, c.endTime) }))
                .filter(({ c, start }) => start && !(window.isCoursePerpetualDitch && window.isCoursePerpetualDitch(c.courseId, c.type))).sort((a, b) => a.start - b.start);
            return { day, date, lessons };
        });
    }

    // One message with the whole day: at a fixed time, or two hours before the first class (then only on days with classes)
    function dayItem({ day, date, lessons }, homework, exams) {
        const beforeClass = prefs().dailyBriefWhen === 'before_class', midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
        if (beforeClass && !lessons.length) return null;
        const exam = exams.find(e => e.date >= date), left = exam ? Math.round((Date.parse(exam.date) - Date.parse(date)) / 86400000) : Infinity;
        const lines = lessons.map(({ c }) => `${c.startTime} ${placeOf(c)}`);
        homework.filter(t => t.dueDateIso === date).forEach(t => lines.push(`להגשה היום: ${t.title} · ${t.courseShortName || t.courseName}`));
        if (left <= EXAM_DAYS) lines.push(left === 0 ? `מבחן היום: ${exam.name}` : `מבחן ב${exam.name} ${left === 1 ? 'מחר' : `בעוד ${left} ימים`}`);
        if (!lines.length) return null;
        const last = Math.max(0, ...lessons.map(l => l.end || l.start)), at = beforeClass ? lessons[0].start - 2 * HOUR : timeOn(day, prefs().dailyBriefTime) || timeOn(day, DAY_TIME);
        const clock = new Date(last), count = lessons.length === 1 ? 'שיעור אחד' : `${lessons.length} שיעורים`;
        return { id: 'day|' + date, kind: 'day', tab: lessons.length ? 'timetable' : 'tasks', at, until: Math.min(midnight, Math.max(last, at + 3 * HOUR)),
            title: lessons.length ? `היום: ${count}, ${lessons[0].c.startTime} עד ${pad(clock.getHours())}:${pad(clock.getMinutes())}` : 'היום אין שיעורים', text: lines.join('\n') };
    }

    function examsAhead() {
        return Object.values(window.gameState.courses).filter(c => c && !['mastered', 'completed'].includes(c.status)).flatMap(c => (c.tasks || [])
            .filter(t => t && t.type === 'exam' && t.dueDate && !t.completed).map(t => ({ name: c.shortName || c.name || c.code, date: String(window.parseDateToIso(t.dueDate) || '').slice(0, 10) })))
            .filter(e => /^\d{4}-\d\d-\d\d$/.test(e.date)).sort((a, b) => a.date.localeCompare(b.date));
    }

    const openTasks = () => window.getUpcomingPriorityTasks(Infinity).tasks;
    const dayItems = list => { const homework = openTasks(), exams = examsAhead(); return list.map(d => dayItem(d, homework, exams)).filter(Boolean); };

    function taskItem(task, due, time) {
        const evening = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, EVENING).getTime();
        return { id: `task|${task.courseCode}|${task.id}|${ymd(due)}`, kind: 'task', tab: 'tasks', at: evening, until: timeOn(due, time) || new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1).getTime(),
            title: `${task.title} · ${task.courseShortName || task.courseName}`, text: `להגשה ביום ${DAY_NAMES[due.getDay()]}, ${due.getDate()}.${due.getMonth() + 1}${time ? `, עד ${time}` : ''}`,
            buttons: wants.taskButtons() ? TASK_BUTTONS : [], data: { task: String(task.id), course: String(task.courseCode) } };
    }

    // The evening before homework is due
    function tasks() {
        if (!wants.tasks()) return [];
        return openTasks().filter(t => t.id && t.dueDateIso && t.diffDays >= 0 && t.diffDays <= DAYS_AHEAD).map(t => {
            const [y, m, d] = t.dueDateIso.split('-').map(Number);
            return taskItem(t, new Date(y, m - 1, d), window.parseTaskDueDateParts(t.dueDate).timeStr);
        });
    }

    function collect(now = new Date()) {
        const ahead = days(now);
        const all = [...(wants.day() ? dayItems(ahead) : []), ...(wants.classes() ? ahead.flatMap(d => d.lessons.map(l => classItem(l, d.day))) : []), ...tasks()].filter(item => item.until > now.getTime()).map(item => ({ ...item, id: uid() + '|' + item.id }));
        return [...new Map(all.map(item => [item.id, item])).values()];
    }

    // ---- The answers from the notifications ----
    function saveTask(mark) {
        const list = Object.values(window.gameState.courses), holds = c => (c.tasks || []).some(t => t && String(t.id) === mark.data.task);
        const course = list.find(c => c && String(c.code) === mark.data.course && holds(c)) || list.find(c => c && holds(c));
        const task = course && course.tasks.find(t => t && String(t.id) === mark.data.task);
        if (!task || ['done', 'submitted'].includes(task.status) || Number(task.statusUpdatedAt) > mark.at) return; // changed on another device since
        window.toggleTaskStatusInState(course.code, task.id, 'done', true);
        task.statusUpdatedAt = task.completedAt = mark.at;
        window.notifyStateChanged();
        window.showToastNotification(`✅ ${task.title}: סומן כבוצע מההתראה`, 'success');
    }

    function takeMarks() {
        let marks = [], saved = [];
        try { marks = JSON.parse(bridge().remindersMarks() || '[]'); saved = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); } catch (e) {}
        const mine = marks.filter(m => m.uid === uid()), open = mine.filter(m => !saved.includes(m.key));
        if (!open.length) return;
        open.forEach(mark => { try { saveTask(mark); } catch (e) { console.warn('[Reminders] An answer was not saved:', e); } });
        // The list is written together with the record itself, so if the app is closed before the disk has both, the answer is saved again next time
        try { localStorage.setItem(SAVED_KEY, JSON.stringify([...saved, ...open.map(m => m.key)].slice(-200))); } catch (e) { return; }
        bridge().remindersMarksSaved(JSON.stringify(open.map(m => m.key)));
    }

    // ---- The Android app ----
    function sync() {
        if (!active() || !loaded()) return;
        takeMarks();
        bridge().remindersPlan(JSON.stringify({ uid: uid(), items: collect() }));
    }
    function changed() {
        if (!active()) return;
        clearTimeout(timer); timer = setTimeout(sync, WAIT_MS);
    }

    // The test button in the notification centre: one example of every kind that is turned on
    function test() {
        const now = Date.now(), text = time => { const d = new Date(time); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }, today = new Date();
        const example = classItem({ c: { courseId: 'test', courseName: 'שיעור לדוגמה', type: 'הרצאה', room: 'אולמן 506', startTime: text(now + 600000) }, start: now + 600000 }, today);
        const homework = taskItem({ id: 'test', courseCode: 'test', title: 'גיליון לדוגמה', courseName: 'קורס לדוגמה' }, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1), '23:59');
        const items = [...(wants.classes() ? [example] : []), ...(wants.tasks() ? [homework] : [])];
        bridge().remindersTest(JSON.stringify(items.map(item => ({ ...item, id: 'test|' + item.kind }))));
        return items.length;
    }

    // The test button of the daily message: today's, or the next day that has one
    function testDay() {
        const next = dayItems(days(new Date()))[0];
        if (next) bridge().remindersTest(JSON.stringify([{ ...next, at: Date.now(), until: Date.now() + HOUR, id: 'test|day' }]));
        return next ? 1 : 0;
    }

    async function allowed(ask) {
        const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
        if (!plugin) return true;
        let answer = await plugin.checkPermissions();
        if (ask && answer.display !== 'granted') answer = await plugin.requestPermissions();
        return answer.display === 'granted';
    }

    // In Settings: what stands in the way of the reminders on this device, if anything
    async function render() {
        const box = document.getElementById('phone-reminders-note'); if (!box) return;
        const isApp = Boolean(bridge()), blocked = active() && !(await allowed(false).catch(() => true));
        box.hidden = !blocked && !(isApp && !active());
        if (blocked) {
            const open = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm btn-outline', textContent: 'אשר התראות', onclick: async () => {
                if (await allowed(true)) render(); else bridge().openAppPermissions(); // after two refusals only Android's own settings can allow it
            } });
            box.replaceChildren('ההתראות של Semestero חסומות במכשיר הזה. ', open);
        } else box.textContent = 'הכפתורים ובחירת השעה של ההודעה היומית יעבדו אחרי התקנת הגרסה החדשה של האפליקציה.';
    }

    async function start() {
        if (!active()) return;
        sync();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { changed(); render(); } });
        try {
            await allowed(true);
            // Class reminders and the morning summary (73000) that an earlier version of the app set
            const plugin = window.Capacitor.Plugins.LocalNotifications, { notifications } = await plugin.getPending();
            const old = notifications.filter(n => n.id === 73000 || (n.extra && n.extra.tab === 'timetable')).map(n => ({ id: n.id }));
            if (old.length) await plugin.cancel({ notifications: old });
        } catch (e) { console.warn('[Reminders]', e); }
        render();
    }

    window.PhoneReminders = { active, changed, collect, test, testDay, render };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();

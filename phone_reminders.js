// Class and homework reminders of the Android app. This file decides what to remind about and saves the answers given on a notification.
// Reminders.java shows them at the right time, also while the app is closed. Without it (website, computer, an older app) app.js reminds as before.
(function () {
    const bridge = () => window.SemesteroWidgetBridge;
    const active = () => Boolean(bridge() && typeof bridge().remindersPlan === 'function');
    const DAYS_AHEAD = 28, BEFORE_CLASS_MIN = 10, EVENING = 18, WAIT_MS = 1500, SAVED_KEY = 'ast_reminder_marks_saved';
    const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
    let timer = null;

    const prefs = () => (window.gameState && window.gameState.notificationPreferences) || {};
    const wants = {
        classes: () => prefs().class10Min !== false, attendance: () => prefs().classAttendance === true,
        tasks: () => prefs().taskDeadlines !== false, taskButtons: () => prefs().taskButtons !== false
    };
    const uid = () => String(window.AuthSync ? window.AuthSync.getActiveUser().id : 'guest');
    const loaded = () => Boolean(window.gameState && window.gameState.courses && Object.keys(window.gameState.courses).length && !window._isInitialBootLoading);
    const pad = n => String(n).padStart(2, '0'), ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const timeOn = (day, text) => { const m = String(text || '').match(/^(\d{1,2}):(\d{2})/); return m ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), +m[1], +m[2]).getTime() : null; };

    // ---- What to remind about ----
    const ATTENDANCE_BUTTONS = [{ label: 'הייתי', mark: 'attended', answer: 'נרשם: הייתי' }, { label: 'החסרתי', mark: 'missed', answer: 'נרשם: החסרתי' }];
    const TASK_BUTTONS = [{ label: 'בוצע', mark: 'done', answer: 'סומן כבוצע' }, { label: 'הזכר לי אחר כך', later: true }];

    function classItems(c, day, start, end) {
        const name = c.courseName || c.name || c.title || 'שיעור', room = String(c.room || '').trim(), known = room && !['טכניון', 'כיתת טכניון'].includes(room);
        const id = [c.courseId, day.getDay(), c.startTime, c.type, ymd(day)].join('|');
        return {
            before: { id: 'class|' + id, kind: 'class', tab: 'timetable', at: start - BEFORE_CLASS_MIN * 60000, until: start, title: known ? `${name} · ${room}` : name,
                text: [`מתחיל ב-${c.startTime}`, c.type, c.lecturer].filter(Boolean).join(' · ') },
            after: { id: 'attend|' + id, kind: 'attend', tab: 'timetable', at: end, until: new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime(), title: `היית ב${name}?`,
                text: [c.type, `${c.startTime}–${c.endTime}`].filter(Boolean).join(' · '), buttons: ATTENDANCE_BUTTONS,
                data: { courseId: String(c.courseId || ''), courseName: name, type: c.type || '', day: day.getDay(), start: c.startTime, end: c.endTime, room, date: ymd(day) } }
        };
    }

    function classes(now) {
        const calendar = window.TechnionAcademicCalendar, timetable = window.getActiveTimetableSchedule && window.getActiveTimetableSchedule();
        if (!calendar || !timetable || !timetable.days || window.gameState.isFinalsMode) return [];
        const term = window.PhoneCalendar ? window.PhoneCalendar.termOf(timetable, now) : calendar.getActiveOrUpcomingTeachingTerm(now), items = [];
        for (let i = 0; term && i < DAYS_AHEAD; i++) {
            const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), date = ymd(day), weekday = timetable.days.find(d => Number(d.dayIndex) === day.getDay());
            if (!weekday || weekday.isFree || date < term.start || date > term.end || !calendar.isTeachingDay(date)) continue;
            (weekday.classes || []).forEach(c => {
                const start = timeOn(day, c.startTime), end = timeOn(day, c.endTime);
                if (!start || !(end > start) || (window.isCoursePerpetualDitch && window.isCoursePerpetualDitch(c.courseId, c.type))) return;
                const item = classItems(c, day, start, end);
                if (wants.classes()) items.push(item.before);
                // The attendance page knows only the weeks of one semester
                const known = wants.attendance() && hub() && hub().getCanonicalDateForSemesterWeekDay(hub().getAcademicWeekForDateStr(date), day.getDay()) === date;
                if (known && !attendanceOf(item.after.data)) items.push(item.after);
            });
        }
        return items;
    }

    function taskItem(task, due, time) {
        const evening = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, EVENING).getTime();
        return { id: `task|${task.courseCode}|${task.id}|${ymd(due)}`, kind: 'task', tab: 'tasks', at: evening, until: timeOn(due, time) || new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1).getTime(),
            title: `${task.title} · ${task.courseShortName || task.courseName}`, text: `להגשה ביום ${DAY_NAMES[due.getDay()]}, ${due.getDate()}.${due.getMonth() + 1}${time ? `, עד ${time}` : ''}`,
            buttons: wants.taskButtons() ? TASK_BUTTONS : [], data: { task: String(task.id), course: String(task.courseCode) } };
    }

    // The evening before homework is due
    function tasks() {
        if (!wants.tasks()) return [];
        return window.getUpcomingPriorityTasks(Infinity).tasks.filter(t => t.id && t.dueDateIso && t.diffDays >= 0 && t.diffDays <= DAYS_AHEAD).map(t => {
            const [y, m, d] = t.dueDateIso.split('-').map(Number);
            return taskItem(t, new Date(y, m - 1, d), window.parseTaskDueDateParts(t.dueDate).timeStr);
        });
    }

    function collect(now = new Date()) {
        const all = [...classes(now), ...tasks()].filter(item => item.until > now.getTime()).map(item => ({ ...item, id: uid() + '|' + item.id }));
        return [...new Map(all.map(item => [item.id, item])).values()];
    }

    // ---- The answers from the notifications ----
    const hub = () => window.AttendanceHub;
    function attendanceOf(data) {
        return hub().getRecord(data.courseId, data.day, data.start, null, hub().getAcademicWeekForDateStr(data.date));
    }

    function saveAttendance(mark) {
        const d = mark.data, record = attendanceOf(d);
        if (record && (record.status === mark.value || Number(record.timestamp) > mark.at)) return;
        hub().toggleAttendance(d.courseId, d.courseName, d.type, d.day, d.start, d.end, d.room, mark.value, hub().getAcademicWeekForDateStr(d.date));
    }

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
        open.forEach(mark => { try { mark.data.task ? saveTask(mark) : saveAttendance(mark); } catch (e) { console.warn('[Reminders] An answer was not saved:', e); } });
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
        const example = classItems({ courseId: 'test', courseName: 'שיעור לדוגמה', type: 'הרצאה', room: 'אולמן 506', startTime: text(now + 600000), endTime: text(now + 7800000) }, today, now + 600000, now);
        const homework = taskItem({ id: 'test', courseCode: 'test', title: 'גיליון לדוגמה', courseName: 'קורס לדוגמה' }, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1), '23:59');
        const items = [...(wants.classes() ? [example.before] : []), ...(wants.attendance() ? [{ ...example.after, until: now + 3600000 }] : []), ...(wants.tasks() ? [homework] : [])];
        bridge().remindersTest(JSON.stringify(items.map(item => ({ ...item, id: 'test|' + item.kind }))));
        return items.length;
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
        } else box.textContent = 'הכפתורים ושאלת הנוכחות יופיעו אחרי התקנת הגרסה החדשה של האפליקציה.';
    }

    async function start() {
        if (!active()) return;
        sync();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { changed(); render(); } });
        try {
            await allowed(true);
            // Class reminders that an earlier version of the app set for today. 73000 is the morning summary.
            const plugin = window.Capacitor.Plugins.LocalNotifications, { notifications } = await plugin.getPending();
            const old = notifications.filter(n => n.id !== 73000 && n.extra && n.extra.tab === 'timetable').map(n => ({ id: n.id }));
            if (old.length) await plugin.cancel({ notifications: old });
        } catch (e) { console.warn('[Reminders]', e); }
        render();
    }

    window.PhoneReminders = { active, changed, collect, test, render };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();

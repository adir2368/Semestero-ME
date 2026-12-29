// Writes classes, homework and exams into the student's Google calendar, from the Android app. Google then shows them on every device.
// This file decides what the events are and shows the card in Settings. CalendarSync.java writes them, and only touches events it wrote.
// One device does the work: another phone or tablet with the same Google account sees the events and says so (CalendarPlan.java).
(function () {
    const bridge = () => window.SemesteroWidgetBridge;
    const ready = () => Boolean(bridge() && typeof bridge().calendarAsk === 'function');
    const WAIT_MS = 2500, ANSWER_MS = 3 * 60000; // the answer can wait for the student, who is reading Android's question
    const waiting = {};
    let status = null, busy = false, syncing = null, blocked = false, lastSent = '', timer = null, failed = false;

    // ---- What goes into the calendar ----
    // Two rounds of a small hash (FNV-1a) make a fixed-length name for each item
    const nameOf = (kind, id) => {
        const round = seed => { let h = seed; for (const c of id) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
        return kind + (round(2166136261) + round(40389)).slice(0, 14);
    };
    const pad = n => String(n).padStart(2, '0');
    const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const day = (text, add = 0) => { const [y, m, d] = text.split('-').map(Number); return new Date(y, m - 1, d + add, 12); };
    const minutes = text => { const m = String(text || '').match(/^(\d{1,2}):(\d{2})/); return m && +m[1] < 24 && +m[2] < 60 ? m[1] * 60 + +m[2] : null; };
    const at = (date, min) => `${date}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
    const wholeDay = date => ({ allDay: true, start: date, end: ymd(day(date, 1)) });

    // The semester this timetable belongs to. CheeseFork names it: 202601 is winter 2026/27, 202602 the spring after it.
    function termOf(timetable, now) {
        const calendar = window.TechnionAcademicCalendar, first = calendar.getActiveOrUpcomingTeachingTerm(now);
        const named = /cheesefork live/i.test(timetable.source || '') && /^\d{4}0[123]$/.test(timetable.semester || '');
        if (!named) return first;
        const nameOfTerm = term => { const [y, m] = term.start.split('-').map(Number); return m >= 9 ? `${y}01` : `${y - 1}0${m < 6 ? 2 : 3}`; };
        return [first, calendar.getActiveOrUpcomingTeachingTerm(day(first.examEnd, 1))].find(term => nameOfTerm(term) === timetable.semester) || null;
    }

    function classes(now) {
        const calendar = window.TechnionAcademicCalendar, timetable = calendar && window.getActiveTimetableSchedule && window.getActiveTimetableSchedule();
        const term = timetable && termOf(timetable, now); if (!term) return [];
        const events = [];
        (timetable.days || []).forEach(weekday => {
            const dates = [];
            for (let d = day(term.start, (Number(weekday.dayIndex) - day(term.start).getDay() + 7) % 7); ymd(d) <= term.end; d = day(ymd(d), 7)) dates.push(ymd(d));
            const taught = dates.filter(date => calendar.isTeachingDay(date)); if (!taught.length) return;
            (weekday.classes || []).forEach(c => {
                const from = minutes(c.startTime), to = minutes(c.endTime); if (from === null || to === null || to <= from) return;
                const code = String(c.courseId || c.courseCode || ''), name = c.courseName || c.name || c.title || code || 'שיעור', type = c.type || '';
                const place = String(c.room || '').trim(), known = place && place !== 'כיתת טכניון';
                events.push({ key: nameOf('c', [code, weekday.dayIndex, c.startTime, type, term.start].join('|')), title: type ? `${name} · ${type}` : name, place: known ? place : '',
                    text: c.lecturer || c.teacher || '', start: at(taught[0], from), end: at(taught[0], to), until: term.end, skip: dates.filter(date => date > taught[0] && !taught.includes(date)) });
            });
        });
        return events;
    }

    function tasksAndExams(now) {
        const events = [], exams = new Set(), since = window.TechnionAcademicCalendar.getActiveOrUpcomingTeachingTerm(now).start;
        const active = window.getDeduplicatedCoursesList(window.gameState.courses).filter(c => c.status === 'active');
        const addExam = (course, id, label, date, from, to) => {
            if (!date || date < since || exams.has(course.code + date)) return;
            exams.add(course.code + date);
            const start = minutes(from), end = minutes(to);
            events.push({ key: nameOf('e', id), title: `מבחן: ${course.name}${label ? ' · ' + label : ''}`, place: '',
                ...(start === null ? wholeDay(date) : { start: at(date, start), end: at(date, end > start ? end : Math.min(start + 180, 1439)) }) });
        };
        active.forEach(course => {
            const moeds = [['א', 'moedA'], ['ב', 'moedB']], isExam = t => t && (/^(exam|midterm|moed_a|moed_b)$/.test(t.type) || /^(מבחן|בחינה|בוחן)/.test(String(t.title || '').trim()));
            const sameTask = new Set();
            (course.tasks || []).forEach(task => {
                if (!task || !task.dueDate) return;
                const due = window.parseTaskDueDateParts(task.dueDate), date = due.dateOnly || window.parseDateToIso(String(task.dueDate)); if (!date || date < since) return;
                const title = String(task.title || '').trim(), time = due.timeStr || task.dueTime || '';
                if (isExam(task)) {
                    const moed = !window.isMidtermTask(task) && moeds.find(([letter]) => new RegExp('מועד\\s*' + letter).test(title)), field = moed && moed[1];
                    const sameDate = field && window.parseDateToIso(String(course[field] || '')) === date;
                    return addExam(course, moed ? `${course.code}|${field}` : `${course.code}|${task.id}`, title.replace(course.name, '').trim(), date, sameDate && course[field + 'StartTime'] || time, sameDate ? course[field + 'EndTime'] : '');
                }
                if (sameTask.has(title + date)) return; sameTask.add(title + date);
                const done = task.completed || ['done', 'submitted', 'completed'].includes(task.status), end = minutes(time);
                events.push({ key: nameOf('t', `${course.code}|${task.id || title}`), title: `${done ? '✓ ' : ''}להגשה: ${title} · ${course.name}`, place: '', free: true,
                    ...(end === null || end < 30 ? wholeDay(end === null ? date : ymd(day(date, end === 0 ? -1 : 0))) : { start: at(date, end - 30), end: at(date, end) }) });
            });
            // Exam dates that have no exam task
            moeds.forEach(([letter, field]) => {
                if ((course.tasks || []).some(t => isExam(t) && !window.isMidtermTask(t) && t.dueDate && new RegExp('מועד\\s*' + letter).test(t.title || ''))) return;
                addExam(course, `${course.code}|${field}`, `מועד ${letter}׳`, window.parseDateToIso(String(course[field] || '')), course[field + 'StartTime'], course[field + 'EndTime']);
            });
        });
        return events;
    }

    const collect = (now = new Date()) => [...new Map([...classes(now), ...tasksAndExams(now)].map(e => [e.key, { ...e, text: (e.text ? e.text + '\n' : '') + 'האירוע מתעדכן לבד מ-Semestero.' }])).values()];

    // ---- The Android app ----
    const uid = () => String(window.AuthSync ? window.AuthSync.getActiveUser().id : 'guest');
    const loaded = () => Boolean(window.gameState && window.gameState.courses && Object.keys(window.gameState.courses).length && !window._isInitialBootLoading);

    function ask(action, request) {
        return new Promise(done => {
            const id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
            const finish = answer => { delete waiting[id]; clearTimeout(limit); done(answer); };
            const limit = setTimeout(() => finish(null), ANSWER_MS);
            waiting[id] = () => { try { finish(JSON.parse(bridge().calendarTake(id))); } catch (e) { finish(null); } };
            bridge().calendarAsk(id, action, JSON.stringify(request || {}));
        });
    }
    function nativeDone(id) { if (waiting[id]) waiting[id](); }

    // Started by the student. "extra": another calendar, or taking over from another device.
    async function turn(action, extra) {
        if (busy) return;
        busy = true; failed = false; const wasAsked = status && status.problem === 'permission'; render();
        await syncing;
        const events = action === 'on' ? collect() : [], account = uid();
        const answer = await ask(action, { uid: account, events, ...extra });
        busy = false; failed = !answer; if (answer) status = answer;
        lastSent = action === 'on' && answer && !answer.problem ? account + JSON.stringify(events) : '';
        if (answer && answer.problem === 'permission') blocked = Boolean(wasAsked); // Android stops asking after two refusals
        render();
    }

    // Started by the app: after every change, and when it opens
    async function sync() {
        if (busy || syncing || !status || !status.on || !loaded() || document.hidden) return;
        const events = collect(), account = uid(), sending = account + JSON.stringify(events);
        if (sending === lastSent) return;
        syncing = ask('sync', { uid: account, events });
        const answer = await syncing;
        syncing = null;
        if (answer) { status = answer; lastSent = answer.problem ? '' : sending; if (!answer.problem) blocked = false; }
        render();
    }
    function changed() {
        if (!ready() || !status || !status.on) return;
        clearTimeout(timer); timer = setTimeout(sync, WAIT_MS);
    }

    // ---- The card in Settings ----
    const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
    const line = text => el('p', { className: 'phone-calendar-line', textContent: text });
    const button = (text, action, main) => el('button', { type: 'button', className: 'btn btn-sm ' + (main ? 'btn-primary' : 'btn-outline'), textContent: text, onclick: action });
    const buttons = (...list) => el('div', { className: 'phone-calendar-buttons' }, ...list);
    const off = () => button('כבה והסר מהיומן', () => turn('off'));
    const WHAT = 'השיעורים, שיעורי הבית והמבחנים שלך יופיעו ביומן Google, ויתעדכנו לבד כשמשהו משתנה ב-Semestero.';

    function choose() {
        const list = el('select', { className: 'modal-select', id: 'phone-calendar-choice', onchange: () => turn('on', { calendar: list.value }) });
        status.calendars.forEach(c => list.append(el('option', { value: c.ref, textContent: c.primary || c.name === c.account ? c.account : `${c.name} (${c.account})`, selected: c.ref === status.calendar })));
        return el('label', { className: 'phone-calendar-choice' }, 'היומן: ', list);
    }

    function content() {
        if (!bridge()) return [line('הסנכרון ליומן Google פועל מאפליקציית האנדרואיד. בטלפון, פתח הגדרות ולחץ על ״סנכרון וחיבורים״. האירועים יופיעו גם ביומן Google שבמחשב.')];
        if (!ready()) return [line('כדי לסנכרן עם יומן Google, צריך להתקין את הגרסה החדשה של האפליקציה.')];
        if (busy) return [line('מעדכן את היומן…')];
        if (failed || !status || status.problem === 'failed') return [line('העדכון של היומן לא הצליח.'), buttons(button('נסה שוב', () => turn('on'), true), ...(status && status.on ? [off()] : []))];
        if (status.problem === 'permission') return blocked
            ? [line('ל-Semestero אין גישה ליומן. בהגדרות של הטלפון, לחץ על ״הרשאות״, אחר כך על ״יומן״, ואשר. אחר כך חזור לכאן ונסה שוב.'), buttons(button('פתח את הגדרות הטלפון', () => bridge().openAppPermissions(), true), button('נסה שוב', () => turn('on')))]
            : [line('כדי לכתוב ביומן, Semestero צריך את האישור שלך.'), buttons(button('אשר גישה ליומן', () => turn('on'), true))];
        if (status.problem === 'calendar') return [line('לא נמצא במכשיר יומן Google שאפשר לכתוב בו. ודא שחשבון Google מחובר למכשיר ושסנכרון היומן שלו פועל.'), buttons(button('נסה שוב', () => turn('on'), true))];
        if (!status.on) return [line(WHAT), buttons(button('חבר ליומן Google', () => turn('on'), true))];
        if (status.problem === 'device') return [line('מכשיר אחר שלך כבר מעדכן את היומן הזה, ולכן המכשיר הזה לא כותב בו. כך שום אירוע לא מופיע פעמיים.'), buttons(button('עדכן מהמכשיר הזה במקום', () => turn('on', { takeOver: true })), button('כבה במכשיר הזה', () => turn('off')))];
        if (status.problem === 'account') return [line('היומן חובר מחשבון Semestero אחר, ולכן הוא לא מתעדכן עכשיו.'), buttons(button('עדכן מהחשבון הזה', () => turn('on'), true), off())];
        if (status.problem === 'gone') return [line('האירועים של Semestero נמחקו מהיומן.'), buttons(button('הוסף אותם שוב', () => turn('on'), true), button('כבה', () => turn('off')))];
        const when = status.at ? 'עודכן לאחרונה: ' + new Date(status.at).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '.' : '';
        return [line('היומן מחובר ומתעדכן לבד. ' + when), ...(status.calendars.length > 1 ? [choose()] : []), line('שינוי שעושים ביומן Google לא חוזר ל-Semestero.'), buttons(off())];
    }

    function render() {
        const box = document.getElementById('phone-calendar-content');
        if (box) box.replaceChildren(...content());
    }

    const isOn = () => Boolean(status && status.on && !status.problem);
    window.PhoneCalendar = { termOf, collect, changed, nativeDone, render, isOn, updatedAt: () => (status && status.at) || 0 };

    async function start() {
        render();
        if (!ready()) return;
        status = await ask('status'); render();
        setTimeout(sync, 5000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastSent = ''; changed(); } }); // another device may have taken over meanwhile
    }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
})();

// ==========================================================================
// Technion Academic Calendar & Official Holidays Engine
// Atlas ME - Technion Faculty of Mechanical Engineering
// ==========================================================================

(function(global) {
    'use strict';

    const RAW_ACADEMIC_SCHEDULE = [
    {
        "start": "2025-09-22",
        "end": "2025-09-24",
        "title": "🍎 ראש השנה (חופשה)",
        "type": "holiday",
        "desc": "ערב וחג ראש השנה"
    },
    {
        "start": "2025-10-01",
        "end": "2025-10-02",
        "title": "🕊️ יום כיפור (חופשה)",
        "type": "holiday",
        "desc": "ערב ויום כיפור"
    },
    {
        "start": "2025-10-06",
        "end": "2025-10-15",
        "title": "⛺ סוכות ושמחת תורה (חופשה)",
        "type": "holiday",
        "desc": "חופשת סוכות וחול המועד"
    },
    {
        "date": "2025-10-29",
        "title": "🎓 פתיחת סמסטר חורף תשפ\"ו",
        "type": "academic",
        "desc": "יום לימודים ראשון בטכניון"
    },
    {
        "start": "2025-12-15",
        "end": "2025-12-22",
        "title": "🕎 חופשת חנוכה",
        "type": "holiday",
        "desc": "חופשת חנוכה - אין לימודים"
    },
    {
        "date": "2026-01-29",
        "title": "🏁 סיום הוראה סמסטר חורף תשפ\"ו",
        "type": "academic",
        "desc": "יום לימודים אחרון בסמסטר"
    },
    {
        "date": "2026-02-02",
        "title": "📝 תחילת בחינות מועד א׳ (חורף)",
        "type": "academic",
        "desc": "פתיחת תקופת בחינות מועד א׳ חורף"
    },
    {
        "date": "2026-02-26",
        "title": "🏁 סיום בחינות מועד א׳ (חורף)",
        "type": "academic",
        "desc": "תום תקופת מועדי א׳ חורף"
    },
    {
        "start": "2026-03-02",
        "end": "2026-03-03",
        "title": "🎭 חופשת פורים",
        "type": "holiday",
        "desc": "תענית אסתר וחג פורים"
    },
    {
        "date": "2026-03-05",
        "title": "🔄 תחילת בחינות מועד ב׳ (חורף)",
        "type": "academic",
        "desc": "פתיחת תקופת בחינות מועד ב׳ חורף"
    },
    {
        "date": "2026-03-24",
        "title": "🏁 סיום בחינות מועד ב׳ (חורף)",
        "type": "academic",
        "desc": "תום תקופת מועדי ב׳ חורף"
    },
    {
        "date": "2026-03-25",
        "title": "🌱 פתיחת סמסטר אביב תשפ\"ו",
        "type": "academic",
        "desc": "יום לימודים ראשון בסמסטר אביב"
    },
    {
        "start": "2026-04-01",
        "end": "2026-04-09",
        "title": "🍷 חופשת פסח (חופשה אקדמית)",
        "type": "holiday",
        "desc": "ערב פסח, חול המועד וחג שני"
    },
    {
        "date": "2026-04-21",
        "title": "🕯️ ערב יום הזיכרון",
        "type": "holiday",
        "desc": "יום הזיכרון לחללי מערכות ישראל"
    },
    {
        "date": "2026-04-22",
        "title": "🇮🇱 יום העצמאות (חופשה)",
        "type": "holiday",
        "desc": "יום העצמאות ה-78"
    },
    {
        "date": "2026-05-05",
        "title": "🔥 ל״ג בעומר (חופשה)",
        "type": "holiday",
        "desc": "חופשת ל״ג בעומר"
    },
    {
        "start": "2026-05-21",
        "end": "2026-05-22",
        "title": "🌾 חופשת שבועות",
        "type": "holiday",
        "desc": "ערב וחג שבועות"
    },
    {
        "date": "2026-07-09",
        "title": "🏁 סיום הוראה סמסטר אביב תשפ\"ו",
        "type": "academic",
        "desc": "יום לימודים אחרון בסמסטר אביב"
    },
    {
        "date": "2026-07-13",
        "title": "📝 תחילת בחינות מועד א׳ (אביב)",
        "type": "academic",
        "desc": "פתיחת תקופת בחינות מועד א׳ אביב"
    },
    {
        "date": "2026-07-23",
        "title": "🕊️ צום תשעה באב (חופשה)",
        "type": "holiday",
        "desc": "צום ט׳ באב - אין לימודים ומבחנים"
    },
    {
        "date": "2026-08-06",
        "title": "🏁 סיום בחינות מועד א׳ (אביב)",
        "type": "academic",
        "desc": "תום תקופת מועדי א׳ אביב"
    },
    {
        "date": "2026-08-17",
        "title": "🔄 תחילת בחינות מועד ב׳ (אביב)",
        "type": "academic",
        "desc": "פתיחת תקופת בחינות מועד ב׳ אביב"
    },
    {
        "date": "2026-09-10",
        "title": "🏁 סיום בחינות מועד ב׳ (אביב)",
        "type": "academic",
        "desc": "תום תקופת מועדי ב׳ אביב"
    },
    {
        "start": "2026-09-11",
        "end": "2026-09-13",
        "title": "🍎 ראש השנה תשפ\"ז (חופשה)",
        "type": "holiday",
        "desc": "ערב ושני ימי ראש השנה"
    },
    {
        "start": "2026-09-20",
        "end": "2026-09-21",
        "title": "🕊️ יום כיפור (חופשה)",
        "type": "holiday",
        "desc": "ערב ויום כיפור"
    },
    {
        "start": "2026-09-25",
        "end": "2026-10-03",
        "title": "⛺ סוכות ושמחת תורה (חופשה)",
        "type": "holiday",
        "desc": "חופשת סוכות, חול המועד ושמחת תורה"
    },
    {
        "date": "2026-10-19",
        "title": "🧭 יום הכוון לסטודנטים חדשים",
        "type": "academic",
        "desc": "יום קליטה והכוון בטכניון"
    },
    {
        "date": "2026-10-28",
        "title": "🎓 פתיחת סמסטר חורף תשפ\"ז",
        "type": "academic",
        "desc": "יום לימודים ראשון לשנת הלימודים תשפ״ז"
    },
    {
        "start": "2026-12-09",
        "end": "2026-12-11",
        "title": "🕎 חופשת חנוכה",
        "type": "holiday",
        "desc": "חופשת חנוכה רשמית בטכניון"
    },
    {
        "date": "2027-01-28",
        "title": "🏁 סיום הוראה סמסטר חורף תשפ\"ז",
        "type": "academic",
        "desc": "יום לימודים אחרון בסמסטר"
    },
    {
        "date": "2027-02-01",
        "title": "📝 תחילת בחינות מועד א׳ (חורף)",
        "type": "academic",
        "desc": "פתיחת תקופת מועדי א׳ חורף תשפ״ז"
    },
    {
        "date": "2027-02-25",
        "title": "🏁 סיום בחינות מועד א׳ (חורף)",
        "type": "academic",
        "desc": "תום תקופת מועדי א׳ חורף"
    },
    {
        "date": "2027-03-04",
        "title": "🔄 תחילת בחינות מועד ב׳ (חורף)",
        "type": "academic",
        "desc": "פתיחת תקופת מועדי ב׳ חורף תשפ״ז"
    },
    {
        "start": "2027-03-22",
        "end": "2027-03-23",
        "title": "🎭 חופשת פורים",
        "type": "holiday",
        "desc": "תענית אסתר ושושן פורים"
    },
    {
        "date": "2027-03-23",
        "title": "🏁 סיום בחינות מועד ב׳ (חורף)",
        "type": "academic",
        "desc": "תום תקופת מועדי ב׳ חורף"
    },
    {
        "date": "2027-03-24",
        "title": "🌱 פתיחת סמסטר אביב תשפ\"ז",
        "type": "academic",
        "desc": "יום לימודים ראשון בסמסטר אביב"
    },
    {
        "start": "2027-04-21",
        "end": "2027-04-28",
        "title": "🍷 חופשת פסח (חופשה אקדמית)",
        "type": "holiday",
        "desc": "ערב פסח, חול המועד ושביעי של פסח"
    },
    {
        "date": "2027-05-11",
        "title": "🕯️ יום הזיכרון לחללי מערכות ישראל",
        "type": "holiday",
        "desc": "יום הזיכרון"
    },
    {
        "date": "2027-05-12",
        "title": "🇮🇱 יום העצמאות (חופשה)",
        "type": "holiday",
        "desc": "חופשת יום העצמאות ה-79"
    },
    {
        "date": "2027-05-25",
        "title": "🔥 ל״ג בעומר (חופשה)",
        "type": "holiday",
        "desc": "חופשת ל״ג בעומר"
    },
    {
        "start": "2027-06-10",
        "end": "2027-06-11",
        "title": "🌾 חופשת שבועות",
        "type": "holiday",
        "desc": "ערב וחג שבועות"
    },
    {
        "date": "2027-07-08",
        "title": "🏁 סיום הוראה סמסטר אביב תשפ\"ז",
        "type": "academic",
        "desc": "יום לימודים אחרון בסמסטר אביב"
    },
    {
        "date": "2027-07-12",
        "title": "📝 תחילת בחינות מועד א׳ (אביב)",
        "type": "academic",
        "desc": "פתיחת תקופת מועדי א׳ אביב תשפ״ז"
    },
    {
        "date": "2027-08-05",
        "title": "🏁 סיום בחינות מועד א׳ (אביב)",
        "type": "academic",
        "desc": "תום תקופת מועדי א׳ אביב"
    },
    {
        "date": "2027-08-12",
        "title": "🕊️ צום תשעה באב (חופשה)",
        "type": "holiday",
        "desc": "צום ט׳ באב - אין לימודים ומבחנים"
    },
    {
        "date": "2027-08-16",
        "title": "🔄 תחילת בחינות מועד ב׳ (אביב)",
        "type": "academic",
        "desc": "פתיחת תקופת מועדי ב׳ אביב תשפ״ז"
    },
    {
        "date": "2027-09-09",
        "title": "🏁 סיום בחינות מועד ב׳ (אביב)",
        "type": "academic",
        "desc": "תום תקופת מועדי ב׳ אביב"
    }
];

    function expandScheduleToDateMap(rawList) {
        const dateMap = {};

        rawList.forEach(item => {
            if (item.date) {
                if (!dateMap[item.date]) dateMap[item.date] = [];
                dateMap[item.date].push({
                    title: item.title,
                    type: item.type,
                    desc: item.desc || '',
                    date: item.date
                });
            } else if (item.start && item.end) {
                let cur = new Date(item.start + 'T00:00:00');
                const last = new Date(item.end + 'T00:00:00');
                while (cur <= last) {
                    const y = cur.getFullYear();
                    const m = String(cur.getMonth() + 1).padStart(2, '0');
                    const d = String(cur.getDate()).padStart(2, '0');
                    const dStr = y + '-' + m + '-' + d;
                    if (!dateMap[dStr]) dateMap[dStr] = [];
                    dateMap[dStr].push({
                        title: item.title,
                        type: item.type,
                        desc: item.desc || '',
                        date: dStr
                    });
                    cur.setDate(cur.getDate() + 1);
                }
            }
        });

        return dateMap;
    }

    const TECHNION_DATE_EVENTS_MAP = expandScheduleToDateMap(RAW_ACADEMIC_SCHEDULE);

    const ACADEMIC_TERMS = [
        {
            name: 'חורף תשפ״ו',
            week1Sunday: '2025-10-26',
            start: '2025-10-29',
            end: '2026-01-29',
            examStart: '2026-02-02',
            examEnd: '2026-03-24',
            totalWeeks: 13
        },
        {
            name: 'אביב תשפ״ו',
            week1Sunday: '2026-03-22',
            start: '2026-03-25',
            end: '2026-07-09',
            examStart: '2026-07-13',
            examEnd: '2026-09-10',
            totalWeeks: 13
        },
        {
            name: 'חורף תשפ״ז',
            week1Sunday: '2026-10-25',
            start: '2026-10-28',
            end: '2027-01-28',
            examStart: '2027-02-01',
            examEnd: '2027-03-23',
            totalWeeks: 13
        },
        {
            name: 'אביב תשפ״ז',
            week1Sunday: '2027-03-21',
            start: '2027-03-24',
            end: '2027-07-08',
            examStart: '2027-07-12',
            examEnd: '2027-09-09',
            totalWeeks: 13
        }
    ];

    function parseUtcDayMs(ymd) {
        const parts = String(ymd || '').split('-').map(Number);
        if (parts.length !== 3 || parts.some(isNaN)) return NaN;
        return Date.UTC(parts[0], parts[1] - 1, parts[2]);
    }

    function formatLocalYmd(dateInput) {
        if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput)) {
            return dateInput.slice(0, 10);
        }
        const d = (dateInput instanceof Date && !isNaN(dateInput.getTime())) ? dateInput : new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function getTermPhaseForDate(dateInput) {
        const ymd = formatLocalYmd(dateInput);
        const dayMs = parseUtcDayMs(ymd);
        const evs = TECHNION_DATE_EVENTS_MAP[ymd] || [];
        const holiday = evs.some(e => e.type === 'holiday');
        if (isNaN(dayMs)) {
            return { ymd, phase: 'teaching', isTeachingDay: !holiday, isExamOrPrep: false, isHoliday: holiday, term: null };
        }
        for (let i = 0; i < ACADEMIC_TERMS.length; i++) {
            const term = ACADEMIC_TERMS[i];
            const startMs = parseUtcDayMs(term.start);
            const endMs = parseUtcDayMs(term.end);
            const examStartMs = parseUtcDayMs(term.examStart);
            const examEndMs = parseUtcDayMs(term.examEnd);
            if (dayMs < startMs) {
                return { ymd, phase: 'break', isTeachingDay: false, isExamOrPrep: false, isHoliday: holiday, term: term };
            }
            if (dayMs >= startMs && dayMs <= endMs) {
                return { ymd, phase: 'teaching', isTeachingDay: !holiday, isExamOrPrep: false, isHoliday: holiday, term: term };
            }
            if (dayMs > endMs && dayMs <= examEndMs) {
                const inExams = dayMs >= examStartMs;
                return { ymd, phase: inExams ? 'exams' : 'prep', isTeachingDay: false, isExamOrPrep: true, isHoliday: holiday, term: term };
            }
        }
        return { ymd, phase: 'teaching', isTeachingDay: !holiday, isExamOrPrep: false, isHoliday: holiday, term: null };
    }

    function getAcademicSemesterWeekInfo(refDate) {
        const d = refDate ? new Date(refDate) : new Date();
        const todayMs = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

        for (let i = 0; i < ACADEMIC_TERMS.length; i++) {
            const term = ACADEMIC_TERMS[i];
            const week1Ms = parseUtcDayMs(term.week1Sunday);
            const startMs = parseUtcDayMs(term.start);
            const endMs = parseUtcDayMs(term.end);
            const examStartMs = parseUtcDayMs(term.examStart);
            const examEndMs = parseUtcDayMs(term.examEnd);
            const totalWeeks = term.totalWeeks || 13;

            if (todayMs >= week1Ms && todayMs <= endMs) {
                const diffDays = Math.floor((todayMs - week1Ms) / 86400000);
                const week = Math.max(1, Math.min(totalWeeks, Math.floor(diffDays / 7) + 1));
                return {
                    phase: 'teaching',
                    week: week,
                    totalWeeks: totalWeeks,
                    termLabel: term.name,
                    badgeText: `שבוע ${week} / ${totalWeeks}`,
                    hintText: `סמסטר ${term.name}`,
                    week1Sunday: term.week1Sunday,
                    termStart: term.start,
                    termEnd: term.end,
                    examStart: term.examStart,
                    examEnd: term.examEnd
                };
            }
            if (todayMs > endMs && todayMs <= examEndMs) {
                const inExams = todayMs >= examStartMs;
                return {
                    phase: inExams ? 'exams' : 'prep',
                    week: totalWeeks,
                    totalWeeks: totalWeeks,
                    termLabel: term.name,
                    badgeText: inExams ? 'תקופת בחינות' : 'הכנה לבחינות',
                    hintText: `סמסטר ${term.name}`,
                    week1Sunday: term.week1Sunday,
                    termStart: term.start,
                    termEnd: term.end,
                    examStart: term.examStart,
                    examEnd: term.examEnd
                };
            }
            if (todayMs < week1Ms) {
                const daysUntil = Math.max(1, Math.ceil((startMs - todayMs) / 86400000));
                return {
                    phase: 'break',
                    week: 0,
                    totalWeeks: totalWeeks,
                    termLabel: term.name,
                    badgeText: 'חופשת סמסטר',
                    hintText: `עוד ${daysUntil} ימים ל${term.name}`,
                    week1Sunday: term.week1Sunday,
                    termStart: term.start,
                    termEnd: term.end,
                    examStart: term.examStart,
                    examEnd: term.examEnd
                };
            }
        }
        return {
            phase: 'teaching',
            week: 1,
            totalWeeks: 13,
            termLabel: 'טכניון',
            badgeText: 'שבוע 1 / 13',
            hintText: 'לוח אקדמי',
            week1Sunday: null,
            termStart: null,
            termEnd: null,
            examStart: null,
            examEnd: null
        };
    }

    global.TechnionAcademicCalendar = {
        RAW_SCHEDULE: RAW_ACADEMIC_SCHEDULE,
        DATE_EVENTS_MAP: TECHNION_DATE_EVENTS_MAP,
        ACADEMIC_TERMS: ACADEMIC_TERMS,
        formatLocalYmd: formatLocalYmd,
        getTermPhaseForDate: getTermPhaseForDate,
        isTeachingDay: function(dateInput) {
            return Boolean(getTermPhaseForDate(dateInput).isTeachingDay);
        },
        isExamPeriod: function(dateInput) {
            return Boolean(getTermPhaseForDate(dateInput).isExamOrPrep);
        },
        getActiveOrUpcomingTeachingTerm: function(refDate) {
            const ymd = formatLocalYmd(refDate);
            const dayMs = parseUtcDayMs(ymd);
            if (!isNaN(dayMs)) {
                for (let i = 0; i < ACADEMIC_TERMS.length; i++) {
                    const term = ACADEMIC_TERMS[i];
                    if (dayMs <= parseUtcDayMs(term.examEnd)) {
                        return term;
                    }
                }
            }
            return ACADEMIC_TERMS[2] || { name: 'חורף תשפ״ז', week1Sunday: '2026-10-25', start: '2026-10-28', end: '2027-01-28', examStart: '2027-02-01', examEnd: '2027-03-23', totalWeeks: 13 };
        },
        getHolidayDatesInRange: function(startYmd, endYmd, weekdayIndex = null) {
            const start = formatLocalYmd(startYmd);
            const end = formatLocalYmd(endYmd);
            const hasWeekday = weekdayIndex !== undefined && weekdayIndex !== null && !isNaN(Number(weekdayIndex));
            const targetDay = hasWeekday ? Number(weekdayIndex) : -1;
            const out = [];
            Object.keys(TECHNION_DATE_EVENTS_MAP).sort().forEach(dStr => {
                if (dStr < start || dStr > end) return;
                if (!this.isHoliday(dStr)) return;
                if (hasWeekday) {
                    const [y, m, day] = dStr.split('-').map(Number);
                    const dow = new Date(y, m - 1, day).getDay();
                    if (dow !== targetDay) return;
                }
                out.push(dStr);
            });
            return out;
        },
        getAcademicSemesterWeekInfo: getAcademicSemesterWeekInfo,
        getEventsForDate: function(dateStr) {
            return TECHNION_DATE_EVENTS_MAP[dateStr] || [];
        },
        getAllEventsList: function() {
            const list = [];
            Object.keys(TECHNION_DATE_EVENTS_MAP).sort().forEach(d => {
                TECHNION_DATE_EVENTS_MAP[d].forEach(ev => list.push(ev));
            });
            return list;
        },
        isHoliday: function(dateStr) {
            const evs = TECHNION_DATE_EVENTS_MAP[dateStr] || [];
            return evs.some(e => e.type === 'holiday');
        },
        isAcademicMilestone: function(dateStr) {
            const evs = TECHNION_DATE_EVENTS_MAP[dateStr] || [];
            return evs.some(e => e.type === 'academic');
        },
        applyLiveSapCalendar: function(calendarLatest, lastSemesters) {
            const sapTermToCfKey = (year, sapSem) => {
                const y = Number(year);
                const s = Number(sapSem);
                if (!Number.isFinite(y) || !Number.isFinite(s) || s < 200 || s > 202) return '';
                return String(y) + String(s - 200 + 1).padStart(2, '0');
            };
            const isValidYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').trim());
            const semByCfKey = {};
            if (Array.isArray(lastSemesters)) {
                lastSemesters.forEach(s => {
                    if (!s) return;
                    const cfKey = sapTermToCfKey(s.year, s.semester);
                    if (cfKey) semByCfKey[cfKey] = s;
                });
            }
            let daysOffAdded = 0;
            let termsUpdated = 0;
            if (calendarLatest && typeof calendarLatest === 'object') {
                Object.keys(calendarLatest).forEach(cfKey => {
                    const entry = calendarLatest[cfKey];
                    if (!entry || typeof entry !== 'object') return;
                    if (Array.isArray(entry.daysOff)) {
                        entry.daysOff.forEach(rawDate => {
                            if (!isValidYmd(rawDate)) return;
                            const ymd = String(rawDate).trim();
                            TECHNION_DATE_EVENTS_MAP[ymd] = TECHNION_DATE_EVENTS_MAP[ymd] || [];
                            const hasHoliday = TECHNION_DATE_EVENTS_MAP[ymd].some(e => e && e.type === 'holiday');
                            if (!hasHoliday) {
                                TECHNION_DATE_EVENTS_MAP[ymd].push({
                                    date: ymd,
                                    title: '🏛️ יום חופשה אקדמי (SAP)',
                                    type: 'holiday',
                                    desc: 'אין לימודים לפי לוח השנה של הטכניון'
                                });
                                daysOffAdded++;
                            }
                        });
                    }
                    const m = cfKey.match(/^(\d{4})(0[123])$/);
                    if (!m) return;
                    const termStart = isValidYmd(entry.startDate) ? entry.startDate : '';
                    const termEnd = isValidYmd(entry.endDate) ? entry.endDate : '';
                    const sapSemRow = semByCfKey[cfKey];
                    const termExamEnd = (sapSemRow && isValidYmd(sapSemRow.end)) ? sapSemRow.end : '';
                    const matchTerm = ACADEMIC_TERMS.find(t => t && (
                        (termStart && t.start === termStart) ||
                        (termEnd && t.end === termEnd) ||
                        (termStart && t.start && t.start.slice(0, 7) === termStart.slice(0, 7))
                    ));
                    if (matchTerm) {
                        if (termStart && matchTerm.start !== termStart) { matchTerm.start = termStart; termsUpdated++; }
                        if (termEnd && matchTerm.end !== termEnd) { matchTerm.end = termEnd; termsUpdated++; }
                        if (termExamEnd && matchTerm.examEnd !== termExamEnd) { matchTerm.examEnd = termExamEnd; termsUpdated++; }
                    }
                });
            }
            return { daysOffAdded, termsUpdated };
        }
    };

})(typeof window !== 'undefined' ? window : global);

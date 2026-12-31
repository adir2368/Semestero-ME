#!/usr/bin/env node
// Writes the pages people find in a search: guide.html, the four technion-*.html pages and the timetable page, sitemap.xml and llms.txt.
// Change the text here, not in the pages, then run: node scripts/build_search_pages.js (bump_version.js also runs it).
// The courses come from curriculum_template.js and the places from campus_map.js, so the pages can't disagree with the app.
// When the text of a page changes, change its date in PAGES. Say only what is certain, promise no iPhone app, and say that the app is for mechanical
// engineering at the Technion (the owner, 2026-12-31: only that, for now). It is an app first; the website comes second.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), SITE = 'https://semestero.me/Semestero-ME/';
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const VERSION = JSON.parse(read('package.json')).version;
const RELEASED = (/code:\s*"REV-(\d{4})\.(\d\d)\.(\d\d)-v/.exec(read('app.js')) || []).slice(1).join('-');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const APK = 'https://github.com/adir2368/Semestero-ME/releases/latest/download/Semestero-ME.apk', TABLET = APK.replace('.apk', '-Tablet-Clean.apk'), RELEASES = 'https://github.com/adir2368/Semestero-ME/releases/latest';

const inWindow = file => { const window = {}; vm.runInNewContext(read(file), { window, document: { readyState: 'loading', addEventListener() {} } }); return window; };
const COURSES = (() => { const box = {}; vm.runInNewContext(read('curriculum_template.js'), box); return Object.values(box.SAMPLE_ME_DEGREE); })();
const CAMPUS = inWindow('campus_map.js').CampusMap;

const appButtons = `<div class="actions">
                <a class="button for-android" href="${APK}">הורדת האפליקציה לאנדרואיד</a>
                <a class="button second" href="./">פתיחה בדפדפן</a>
            </div>
            <p class="small">חינם. קובץ ההתקנה מגיע מ-GitHub ולא מחנות האפליקציות. יש גם גרסה <a href="${TABLET}">לטאבלט</a> ו<a href="${RELEASES}">ל-Windows</a>. באייפון משתמשים ב-Semestero דרך הדפדפן.</p>`;
const phone = (file, w, h, alt) => `<div class="phone"><img src="pages/${file}" width="${w}" height="${h}" alt="${alt}" fetchpriority="high"></div>`;
const getApp = (title, text) => `<section class="panel">
            <h2>${title}</h2>
            <p>${text}</p>
            ${appButtons}
        </section>`;

// ---- The average calculator ----
// Runs in the page, and in tests/search_pages.test.js
function averageOf(rows, before) {
    let points = 0, graded = 0, credits = 0;
    if (before && before.credits > 0 && before.average > 0) { points += before.average * before.credits; graded += before.credits; credits += before.credits; }
    for (const r of rows) {
        if (!(r.credits > 0)) continue;
        if (r.passOnly) { credits += r.credits; continue; }
        if (r.grade === null || !(r.grade >= 0 && r.grade <= 100)) continue;
        points += r.grade * r.credits; graded += r.credits; credits += r.credits;
    }
    return { average: graded ? points / graded : null, points, graded, credits };
}
const neededFor = (now, target, left) => (target * (now.graded + left) - now.points) / left;
const calculator = `
    ${averageOf}
    const neededFor = ${neededFor};
    const $ = id => document.getElementById(id), number = e => e.value.trim() === '' ? null : Number(e.value);
    const inRange = (e, low, high) => { const v = number(e), ok = v === null || (v >= low && v <= high); e.setAttribute('aria-invalid', !ok); return ok ? v : null; };
    let count = 0;
    function addRow() {
        const row = $('row').content.firstElementChild.cloneNode(true), n = ++count;
        row.querySelectorAll('[data-label]').forEach(e => e.setAttribute('aria-label', e.dataset.label + ', קורס ' + n));
        row.querySelector('button').onclick = () => { row.remove(); show(); };
        $('rows').append(row); return row;
    }
    function show() {
        const rows = [...document.querySelectorAll('#rows .row')].map(r => { const pass = r.querySelector('.pass').checked, grade = r.querySelector('.grade'); grade.disabled = pass; return { credits: inRange(r.querySelector('.credits'), 0, 30) || 0, grade: inRange(grade, 0, 100), passOnly: pass }; });
        const now = averageOf(rows, { average: inRange($('before'), 0, 100) || 0, credits: inRange($('before-credits'), 0, 400) || 0 });
        $('average').textContent = now.average === null ? '–' : now.average.toFixed(2);
        $('credits').textContent = now.credits ? now.credits + ' נק״ז בסך הכול, מהן ' + now.graded + ' עם ציון מספרי' : 'ממלאים נק״ז וציון, והממוצע מופיע כאן';
        const target = inRange($('target'), 0, 100), left = inRange($('left'), 0, 400);
        let text = '';
        if (target && left && now.graded) { const need = neededFor(now, target, left); text = need > 100 ? 'היעד הזה לא אפשרי ב-' + left + ' הנק״ז שנשארו, גם עם 100 בכל קורס.' : need <= 0 ? 'היעד כבר מובטח.' : 'צריך ממוצע של ' + need.toFixed(1) + ' ב-' + left + ' הנק״ז שנשארו.'; }
        $('needed').textContent = text;
    }
    document.addEventListener('input', show); $('add').onclick = () => addRow().querySelector('input').focus();
    for (let i = 0; i < 5; i++) addRow(); show();`;

// ---- The courses ----
const byCode = new Map(COURSES.map(c => [c.code, c]));
const TRACKS = { physics_1: 'פיסיקה 1 או 1מ׳', physics_2: 'פיסיקה 2 או 2ממ׳' };
const newNumber = code => '0' + code.slice(0, 3) + '0' + code.slice(3); // 034028 is 00340028 in the Technion's current system
const plainName = c => c.name.replace(/"/g, '״').replace(/'/g, '׳');
const prerequisites = c => [...new Set(c.prerequisites.map(p => TRACKS[(byCode.get(p) || {}).trackGroup] || plainName(byCode.get(p))))];
const dependents = code => { // every course that needs this one, directly or through another course
    const group = (byCode.get(code) || {}).trackGroup, same = c => c.code === code || (group && c.trackGroup === group), found = new Set(COURSES.filter(same).map(c => c.code)), start = found.size;
    for (let grew = true; grew;) { grew = false; for (const c of COURSES) if (!found.has(c.code) && c.prerequisites.some(p => found.has(p))) { found.add(c.code); grew = true; } }
    const list = [...found].slice(start).map(c => byCode.get(c)); return new Set(list.map(c => c.trackGroup || c.code)).size;
};
const semesterTable = n => {
    const list = COURSES.filter(c => c.semester === n), seen = new Set(); let least = 0;
    for (const c of list) { if (c.trackGroup && seen.has(c.trackGroup)) continue; if (c.trackGroup) seen.add(c.trackGroup); least += c.trackGroup ? Math.min(...list.filter(o => o.trackGroup === c.trackGroup).map(o => o.credits)) : c.credits; }
    return `<table class="courses">
                <caption>סמסטר ${n} <span>${least} נק״ז חובה${seen.size ? ', לפי הגרסה הקצרה של פיסיקה' : ''}</span></caption>
                <thead><tr><th scope="col">קורס</th><th scope="col">מספר</th><th scope="col">נק״ז</th><th scope="col">קדם</th><th scope="col">פותח</th></tr></thead>
                <tbody>
${list.map(c => `                    <tr><td>${esc(plainName(c))}</td><td>${newNumber(c.code)}</td><td data-name="נק״ז">${c.credits}</td><td class="before" data-name="קדם:">${esc(prerequisites(c).join(', ')) || 'אין'}</td><td data-name="פותח">${dependents(c.code) || '–'}</td></tr>`).join('\n')}
                </tbody>
            </table>`;
};
const strongest = COURSES.filter(c => !c.trackGroup).map(c => [c, dependents(c.code)]).sort((a, b) => b[1] - a[1]).slice(0, 3);

// ---- The campus ----
const PLACES = [...CAMPUS.BUILDINGS, ...CAMPUS.MORE].filter(b => !/^תחנת אוטובוס/.test(b.faculty || ''));
const KINDS = [['study', 'בנייני לימוד ומחקר'], ['services', 'שירותים וספורט'], ['dorms', 'מעונות'], ['transport', 'שערים ורכבלית'], ['gardens', 'גנים']];
const placeList = ([kind, title]) => `<section data-kind>
            <h2>${title}</h2>
            <ul class="places">
${PLACES.filter(b => (b.kind || 'study') === kind).sort((a, b) => a.name.localeCompare(b.name, 'he')).map(b => { const under = CAMPUS.listSubtitle(b); return `                <li><a href="https://www.google.com/maps/search/?api=1&amp;query=${b.at.join(',')}">${esc(b.name)}</a>${under ? `<span>${esc(under)}</span>` : ''}</li>`; }).join('\n')}
            </ul>
        </section>`;

// ---- Questions of the guide: shown on the page, and the same text goes to search engines ----
const QUESTIONS = [
    ['מה זה Semestero ME?', 'אפליקציה חינמית לסטודנטים להנדסת מכונות בטכניון. היא מרכזת מפת קורסים עם דרישות קדם, תכנון של כל התואר, חישוב ממוצע, מטלות מהמודל, מערכת שעות ומפת קמפוס. סמסטרו הוא מיזם סטודנטיאלי ולא אתר רשמי של הטכניון.'],
    ['למי האפליקציה מתאימה?', 'כרגע רק לסטודנטים להנדסת מכונות בטכניון. תוכנית הלימודים, דרישות הקדם וחוקי הבחירה באפליקציה הם של הפקולטה להנדסת מכונות (157.5 נק״ז), והחיבור למודל הוא רק למודל של הטכניון.'],
    ['איך מתקינים?', 'באנדרואיד מורידים קובץ התקנה (APK) ומאשרים את ההתקנה. במחשב Windows מורידים קובץ ZIP. באייפון אין אפליקציה, ומשתמשים ב-Semestero דרך הדפדפן.'],
    ['צריך להירשם או לתת סיסמה של הטכניון?', 'לא. אפשר להתחיל בלי חשבון, והנתונים נשמרים במכשיר. סיסמת הטכניון לא נדרשת בשום שלב: המודל מתחבר בקישור יומן אישי.'],
    ['איך מחושב הממוצע?', 'ממוצע משוקלל לפי נקודות זכות: מכפילים כל ציון בנק״ז של הקורס, מחברים ומחלקים בסך הנק״ז של הקורסים עם ציון מספרי. עובר בינארי ופטור נספרים לנק״ז של התואר ולא משפיעים על הממוצע.'],
    ['מה חובת האנגלית בטכניון?', 'מי שהתחיל ללמוד בתשפ״ג ואילך לומד לפחות שני קורסים באנגלית במהלך התואר הראשון: קורסי הכשרה, קורסי תוכן באנגלית או שילוב, לפי רמת הסיווג. בעלי פטור לומדים שני קורסי תוכן. התנאים המלאים נמצאים בתקנות לימודי ההסמכה.']
];

const PAGES = [
    { file: 'guide.html', date: '2026-12-31', short: 'על האפליקציה', about: 'מה יש ב-Semestero, איך מתקינים ושאלות נפוצות',
        title: 'מה זה Semestero? האפליקציה למכונות בטכניון: הורדה ושאלות נפוצות', description: 'אפליקציה חינמית לסטודנטים להנדסת מכונות בטכניון: מפת קורסים, תכנון תואר, מחשבון ממוצע, מטלות מהמודל, מערכת שעות ומפת קמפוס. לאנדרואיד, ל-Windows ובדפדפן.',
        body: () => `<div class="hero">
            <div>
                <h1>משימות, מערכת שעות, תכנון תואר ועוד, באפליקציה אחת</h1>
                <p class="lead">ב-Semestero רואים מה צריך להגיש השבוע, איפה השיעור הבא, אילו קורסים כבר פתוחים ומה הממוצע. לסטודנטים להנדסת מכונות בטכניון.</p>
                ${appButtons}
            </div>
            ${phone('tasks_phone.webp', 824, 1360, 'מסך המשימות של Semestero: גיליונות של השבוע הקרוב לפי תאריך הגשה')}
        </div>
        <section>
            <h2>מה אפשר לעשות</h2>
            <ul class="links">
${PAGES.slice(1).map(p => `                <li><a href="${p.file}">${p.short}</a><span>${p.about}</span></li>`).join('\n')}
                <li><a href="./?tab=planner">תכנון התואר</a><span>גוררים קורסים בין סמסטרים ורואים עומס, נק״ז ודרישות קדם</span></li>
            </ul>
        </section>
        <section>
            <h2>איך זה משתלב עם הכלים שכבר יש</h2>
            <p>Semestero לא מחליף את הכלים האלה. הוא מתחבר אליהם או מקשר אליהם.</p>
            <table>
                <thead><tr><th scope="col">כלי</th><th scope="col">למה הוא משמש</th><th scope="col">מה Semestero עושה איתו</th></tr></thead>
                <tbody>
                    <tr><td>CheeseFork (צ׳יזפורק)</td><td>בניית מערכת שעות לסמסטר</td><td>מביא את המערכת בקישור שיתוף</td></tr>
                    <tr><td>Moodle (מודל)</td><td>אתרי הקורסים וההגשות</td><td>מביא מטלות ומועדי הגשה, ומקשר להגשה</td></tr>
                    <tr><td>Pangea (פנגייה)</td><td>חומרי לימוד</td><td>פותח את החומר של כל קורס ועוקב אחרי ההתקדמות</td></tr>
                    <tr><td>Panopto</td><td>הקלטות הרצאות</td><td>קישור מכל קורס</td></tr>
                </tbody>
            </table>
        </section>
        <section>
            <h2>שאלות נפוצות</h2>
${QUESTIONS.map(([q, a]) => `            <h3>${q}</h3>\n            <p>${a}</p>`).join('\n')}
            <p class="small">מקור לחובת האנגלית: <a href="https://ugportal.technion.ac.il/">לימודי הסמכה, הטכניון</a>.</p>
        </section>
        <section lang="en" dir="ltr">
            <h2>In English</h2>
            <p>Semestero ME is a free app for mechanical engineering students at the Technion. It brings together a course map with prerequisites, a degree planner, a credit-weighted average calculator, assignments from the Technion's Moodle, a weekly timetable from CheeseFork, and a campus map. It runs on Android and Windows, and in any browser. There is no iPhone app; on an iPhone it is used in the browser. It is a student project, not an official Technion service.</p>
        </section>`,
        data: () => ({ '@type': 'FAQPage', mainEntity: QUESTIONS.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })) }) },

    { file: 'technion-gpa-calculator.html', date: '2026-12-31', short: 'מחשבון ממוצע', about: 'ממוצע משוקלל לפי נק״ז, ומה צריך כדי להגיע ליעד',
        title: 'מחשבון ממוצע לטכניון, לפי נקודות זכות | Semestero', description: 'מחשבון ממוצע משוקלל לסטודנטים בטכניון: ממלאים נק״ז וציון, כולל עובר בינארי, ורואים את הממוצע ואיזה ציון צריך כדי להגיע ליעד. בלי הרשמה.',
        body: () => `<h1>מחשבון ממוצע לטכניון</h1>
        <p class="lead">ממלאים נק״ז וציון לכל קורס, והממוצע המשוקלל מתעדכן מיד. שום דבר לא נשמר ולא נשלח.</p>
        <div class="calc">
            <div>
                <div class="row names" aria-hidden="true"><span>קורס</span><span>נק״ז</span><span>ציון</span><span>עובר</span></div>
                <div id="rows"></div>
                <template id="row"><div class="row"><input data-label="שם" placeholder="לא חובה" autocomplete="off"><input class="credits" data-label="נקודות זכות" type="number" inputmode="decimal" min="0" max="30" step="0.5"><input class="grade" data-label="ציון" type="number" inputmode="decimal" min="0" max="100"><label><input class="pass" data-label="עובר בלי ציון" type="checkbox"></label><button type="button" data-label="הסרה">×</button></div></template>
                <button type="button" class="button second" id="add">הוספת קורס</button>
                <h3>ממוצע קודם</h3>
                <p class="small">כדי לקבל ממוצע מצטבר, מוסיפים את הממוצע ואת הנק״ז שכבר יש.</p>
                <div class="pair"><label>ממוצע עד עכשיו<input id="before" type="number" inputmode="decimal" min="0" max="100"></label><label>נק״ז עם ציון<input id="before-credits" type="number" inputmode="decimal" min="0"></label></div>
                <h3>יעד</h3>
                <div class="pair"><label>ממוצע רצוי<input id="target" type="number" inputmode="decimal" min="0" max="100"></label><label>נק״ז שנשארו<input id="left" type="number" inputmode="decimal" min="0"></label></div>
            </div>
            <div class="panel result" aria-live="polite">
                <span class="small">הממוצע</span>
                <output id="average">–</output>
                <p class="small" id="credits"></p>
                <p id="needed"></p>
            </div>
        </div>
        <noscript><p>המחשבון צריך JavaScript. הנוסחה מופיעה בהמשך העמוד.</p></noscript>
        <section>
            <h2>איך מחשבים ממוצע משוקלל</h2>
            <p>מכפילים כל ציון בנק״ז של הקורס, מחברים הכול ומחלקים בסך הנק״ז של הקורסים שיש בהם ציון מספרי.</p>
            <p>לדוגמה: 90 בקורס של 5 נק״ז ו-75 בקורס של 2.5 נק״ז. החישוב הוא (90 × 5 + 75 × 2.5) ÷ 7.5, והתוצאה היא 85.</p>
            <h3>עובר בינארי ופטור</h3>
            <p>הנק״ז נספרות לתואר, אבל אין ציון ולכן אין השפעה על הממוצע. במחשבון מסמנים ״עובר״.</p>
            <h3>קורס שנכשלים בו</h3>
            <p>המחשבון כאן סופר כל ציון מספרי שממלאים. האפליקציה סופרת רק קורסים עם ציון 55 ומעלה. הנתון הקובע הוא תמיד גיליון הציונים של הטכניון.</p>
        </section>
        ${getApp('הממוצע תמיד מעודכן באפליקציה', 'ב-Semestero הקורסים והנק״ז של הנדסת מכונות כבר מחכים. מוסיפים ציון, והממוצע לכל סמסטר ולתואר מתעדכן לבד.')}
        <script>${calculator}
        </script>` },

    { file: 'technion-mechanical-engineering-courses.html', date: '2026-12-31', short: 'קורסי הנדסת מכונות', about: 'כל קורסי החובה לפי סמסטר, עם דרישות קדם',
        title: 'קורסי חובה ודרישות קדם בהנדסת מכונות בטכניון | Semestero', description: 'קורסי החובה בהנדסת מכונות בטכניון לפי סמסטר מומלץ: מספר קורס, נק״ז, דרישות קדם וכמה קורסים כל אחד פותח.',
        body: () => `<h1>קורסי החובה בהנדסת מכונות בטכניון, לפי סמסטר</h1>
        <p class="lead">לכל קורס: המספר, הנק״ז, מה צריך לפניו וכמה קורסי חובה נשענים עליו, ישירות או דרך קורס אחר.</p>
        <p>הקורסים שמעכבים הכי הרבה אם דוחים אותם: ${strongest.map(([c, n]) => `${esc(plainName(c))} (${n})`).join(', ')}.</p>
        <section>
            ${[1, 2, 3, 4, 5, 6, 7, 8].map(semesterTable).join('\n            ')}
        </section>
        <section>
            <h2>איך מגיעים ל-157.5 נק״ז</h2>
            <p>בטבלאות למעלה אין אנגלית: אנגלית טכנית מתקדמים ב׳ (3 נק״ז) נספרת בקורסי החובה, ומועד הלימוד תלוי בסיווג.</p>
            <table>
                <thead><tr><th scope="col">חלק</th><th scope="col">נק״ז</th></tr></thead>
                <tbody>
                    <tr><td>קורסי חובה</td><td>107</td></tr>
                    <tr><td>בחירה מתקדמת מרשימות</td><td>32.5</td></tr>
                    <tr><td>פרויקט שנתי</td><td>6</td></tr>
                    <tr><td>בחירה חופשית, כולל ספורט</td><td>12</td></tr>
                </tbody>
            </table>
            <p class="small">לפי <a href="https://meeng.technion.ac.il/wp-content/uploads/2025/07/mechanichal-engineering-2025-2026.pdf">קטלוג הפקולטה לתשפ״ו</a>. יש כמה חלופות לפרויקט הגמר, וכאן מופיעה אחת מהן. לפני רישום בודקים בקטלוג של שנת הלימודים שלך.</p>
        </section>
        ${getApp('הקורסים שלך, על מפה אחת', 'באפליקציה מסמנים מה כבר הושלם ורואים מה נפתח. אפשר לגרור קורס לסמסטר אחר ולראות אם חסר לו קדם.')}` },

    { file: 'technion-moodle-tasks.html', date: '2026-12-31', short: 'מטלות מהמודל', about: 'כל ההגשות מ-Moodle של הטכניון ברשימה אחת',
        title: 'מטלות והגשות מהמודל של הטכניון, באפליקציה | Semestero', description: 'איך מחברים את Moodle של הטכניון (moodle26) ל-Semestero ורואים את כל ההגשות לפי תאריך, בלי סיסמה, בקישור יומן אישי. לסטודנטים להנדסת מכונות.',
        body: () => `<div class="hero">
            <div>
                <h1>כל ההגשות מהמודל, ברשימה אחת</h1>
                <p class="lead">האפליקציה מביאה את המטלות מ-Moodle של הטכניון ומסדרת אותן לפי מועד ההגשה. מתחברים פעם אחת, בלי סיסמה. האפליקציה מיועדת לסטודנטים להנדסת מכונות.</p>
                ${appButtons}
            </div>
            ${phone('tasks_phone.webp', 824, 1360, 'מסך המשימות: גיליון 7 בתרמודינמיקה בעוד יומיים, ואחריו שאר ההגשות')}
        </div>
        <section>
            <h2>איך מחברים</h2>
            <ol class="steps">
                <li>נכנסים ל<a href="https://moodle26.technion.ac.il/calendar/export.php">ייצוא לוח השנה במודל</a>.</li>
                <li>בוחרים ״כל האירועים״ ואת פרק הזמן הארוך ביותר.</li>
                <li>לוחצים על הכפתור שמציג את כתובת לוח השנה, ומעתיקים אותה.</li>
                <li>ב-Semestero פותחים את ההגדרות, ״סנכרון וחיבורים״, ומדביקים בשדה של קישור יומן מודל.</li>
            </ol>
        </section>
        <section>
            <h2>כדאי לדעת</h2>
            <h3>הקישור אישי</h3>
            <p>מי שמחזיק בכתובת יכול לקרוא את לוח השנה שלך במודל, לכן לא שולחים אותה לאחרים.</p>
            <h3>ההגשה עצמה נשארת במודל</h3>
            <p>מכל מטלה יש מעבר ישיר לעמוד שלה במודל, ושם מגישים.</p>
            <h3>מה לא מגיע</h3>
            <p>מטלה שהמרצה לא הוסיף לה מועד במודל לא מופיעה בלוח השנה, ולכן גם לא כאן. אפשר להוסיף אותה ידנית.</p>
        </section>` },

    { file: 'technion-timetable.html', date: '2026-12-31', short: 'מערכת שעות', about: 'המערכת מצ׳יזפורק, עם חדרים והשיעור הבא',
        title: 'מערכת שעות בטכניון: מצ׳יזפורק (CheeseFork) לטלפון | Semestero', description: 'בונים מערכת שעות ב-CheeseFork (צ׳יזפורק) ומביאים אותה לטלפון: שיעורים, חדרים ומפה לבניין, באפליקציה של הסטודנטים להנדסת מכונות.',
        body: () => `<div class="hero">
            <div>
                <h1>המערכת מצ׳יזפורק, בטלפון</h1>
                <p class="lead">את מערכת השעות בונים ב-<a href="https://cheesefork.netlify.app/">CheeseFork</a>. אחר כך מביאים אותה ל-Semestero ורואים את השיעור הבא, את החדר ואיך מגיעים אליו. האפליקציה מיועדת לסטודנטים להנדסת מכונות.</p>
                ${appButtons}
            </div>
            ${phone('timetable_phone.webp', 824, 1176, 'מערכת השעות של היום באפליקציה, עם שעות, חדר וסימון נוכחות')}
        </div>
        <section>
            <h2>איך מביאים את המערכת</h2>
            <ol class="steps">
                <li>נכנסים ל-CheeseFork ובוחרים קורסים וקבוצות.</li>
                <li>לוחצים שם על שיתוף ומעתיקים את הקישור.</li>
                <li>ב-Semestero פותחים ״לו״ז ויומן״, ״מערכת שעות״, ולוחצים על CheeseFork.</li>
                <li>מדביקים את הקישור ושומרים.</li>
            </ol>
        </section>
        <section>
            <h2>מה מקבלים</h2>
            <p>שבוע שלם או יום אחד, סימון נוכחות, שעות קבלה, ומפת קמפוס שנפתחת מהחדר של השיעור. באנדרואיד יש גם וידג׳ט של השיעור הבא למסך הבית.</p>
            <p class="small">CheeseFork הוא כלי נפרד, שלא נבנה על ידי Semestero.</p>
        </section>` },

    { file: 'technion-campus-map.html', date: '2026-12-31', short: 'מפת הקמפוס', about: `${PLACES.length} מקומות בטכניון, עם ניווט לכל אחד`,
        title: 'מפת הטכניון: בניינים, פקולטות ומעונות | Semestero', description: `מפת קמפוס הטכניון בחיפה: ${PLACES.length} בניינים, פקולטות, מעונות, שערים ושירותים, עם חיפוש וניווט לכל מקום.`, image: 'pages/technion_campus_map.webp',
        body: () => `<h1>מפת הטכניון</h1>
        <p class="lead">${PLACES.length} מקומות בקמפוס, עם הפקולטה של כל בניין. לחיצה על שם פותחת אותו במפות Google.</p>
        <figure class="map"><img src="pages/technion_campus_map.webp" width="1248" height="1124" alt="מפה של מרכז קמפוס הטכניון עם שמות הבניינים: אולמן, טאוב, אמאדו, סגו, פישבך, מאייר, לידוב, שוליך, ליידי דייוויס ועוד" fetchpriority="high"></figure>
        <p class="small">נתוני המפה: <a href="https://www.openstreetmap.org/copyright" dir="ltr">© OpenStreetMap contributors</a></p>
        <section><label for="find">חיפוש בניין או פקולטה</label><input id="find" type="search" autocomplete="off"><p class="small" id="none" role="status"></p></section>
        ${KINDS.map(placeList).join('\n        ')}
        ${getApp('מהשיעור ישר לבניין', 'Semestero היא אפליקציה לסטודנטים להנדסת מכונות. לוחצים בה על החדר במערכת השעות, והמפה נפתחת על הבניין הנכון. היא עובדת גם בלי אינטרנט.')}
        <script>
            const plain = s => s.replace(/["'״׳]/g, '').toLowerCase();
            document.getElementById('find').oninput = e => {
                const words = plain(e.target.value).split(' ').filter(Boolean); let shown = 0;
                document.querySelectorAll('[data-kind]').forEach(s => { let here = 0; s.querySelectorAll('li').forEach(li => { li.hidden = !words.every(w => plain(li.textContent).includes(w)); here += !li.hidden; }); s.hidden = !here; shown += here; });
                document.getElementById('none').textContent = shown ? '' : 'לא נמצא מקום בשם הזה';
            };
        </script>` }
];

const page = p => {
    const url = SITE + p.file, image = SITE + (p.image || `og-preview.png?v=${VERSION}`);
    const data = { '@context': 'https://schema.org', '@graph': [
        { '@type': 'WebPage', '@id': url, url, name: p.title, description: p.description, inLanguage: 'he', dateModified: p.date, isPartOf: { '@id': SITE + '#website' }, about: { '@id': SITE + '#app' } },
        { '@type': 'BreadcrumbList', itemListElement: [['Semestero', SITE], ...(p.file === 'guide.html' ? [] : [['על האפליקציה', SITE + 'guide.html']]), [p.short, url]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) },
        ...(p.data ? [p.data()] : []) ] };
    return `<!DOCTYPE html>
<!-- Written by scripts/build_search_pages.js. Change the text there. -->
<html lang="he" dir="rtl">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}">
    <link rel="canonical" href="${url}">
    <link rel="icon" type="image/svg+xml" href="favicon.svg?v=${VERSION}">
    <link rel="icon" type="image/png" sizes="96x96" href="favicon-96x96.png?v=${VERSION}">
    <link rel="stylesheet" href="pages/pages.css?v=${VERSION}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${url}">
    <meta property="og:title" content="${esc(p.title)}">
    <meta property="og:description" content="${esc(p.description)}">
    <meta property="og:image" content="${image}">
    <meta property="og:locale" content="he_IL">
    <meta property="og:site_name" content="Semestero ME">
    <meta name="twitter:card" content="summary_large_image">
    <script>if (/iPhone|iPod|iPad/.test(navigator.userAgent)) document.documentElement.classList.add('is-iphone');</script>
    <script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
</head>
<body>
    <header class="top"><div class="wrap">
        <a class="brand" href="guide.html"><img src="icon_small.webp?v=${VERSION}" width="32" height="32" alt=""><span dir="ltr">Semestero ME</span></a>
        <a href="./">פתיחת Semestero</a>
    </div></header>
    <main class="wrap">
        ${p.body()}
        ${p.file === 'guide.html' ? '' : `<section>
            <h2>עוד להנדסת מכונות בטכניון</h2>
            <ul class="links">
${PAGES.filter(o => o !== p).map(o => `                <li><a href="${o.file}">${o.short}</a><span>${o.about}</span></li>`).join('\n')}
            </ul>
        </section>`}
    </main>
    <footer><div class="wrap">
        <p>Semestero הוא מיזם סטודנטיאלי עצמאי ולא אתר רשמי של הטכניון. נבנה על ידי אדיר משה, הפקולטה להנדסת מכונות.</p>
        <p><a href="https://github.com/adir2368/Semestero-ME">הקוד ב-GitHub</a> · <a href="https://github.com/adir2368/Semestero-ME/blob/main/PRIVACY_POLICY.md">פרטיות</a></p>
    </div></footer>
</body>
</html>
`;
};

// Only real pages. The ?tab= addresses are the main page again, so Google left them out, and watch.html and widgets.html are previews inside the app.
const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by scripts/build_search_pages.js -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[['', RELEASED], ...PAGES.map(p => [p.file, p.date])].map(([file, date]) => `  <url><loc>${SITE}${file}</loc><lastmod>${date}</lastmod></url>`).join('\n')}
</urlset>
`;

// For AI chats (llmstxt.org). semestero.me/llms.txt, in the repository adir2368.github.io, is a copy without the version.
const llms = () => `# Semestero ME (סמסטרו)

> A free app for mechanical engineering students at the Technion (Haifa, Israel). It shows assignments from the Technion's Moodle, the weekly timetable, the credit-weighted average, a course map with prerequisites, a degree planner and a campus map, in Hebrew.
>
> אפליקציה חינמית לסטודנטים להנדסת מכונות בטכניון: מטלות מהמודל, מערכת שעות, ממוצע משוקלל, מפת קורסים עם דרישות קדם, תכנון התואר ומפת קמפוס.

- For whom: only mechanical engineering students at the Technion, for now. The study plan, the prerequisites and the elective rules in it are of that faculty (157.5 credits).
- It is an app first: Android phone, Android tablet and Windows. It also opens in any browser. There is no iPhone app; on an iPhone it is used in the browser.
- The Android app is installed from a file on GitHub, not from Google Play. It has home screen widgets.
- It costs nothing and has no ads. No account is needed, and it never asks for the Technion password: Moodle is connected with a personal calendar link.
- Data stays on the device, unless the student makes an account for backup and sync. Anonymous usage counts are collected.
- It is an independent student project, not an official Technion service. Made by Adir Moshe, Faculty of Mechanical Engineering.
- Current version: v${VERSION}

## Get the app

- [Android phone](${APK})
- [Android tablet](${TABLET})
- [Windows](${RELEASES})
- [In the browser](${SITE})

## Pages

${PAGES.map(p => `- [${p.title}](${SITE}${p.file}): ${p.description}`).join('\n')}

## With other tools

- CheeseFork builds the timetable of one semester. Semestero brings that timetable in through a CheeseFork share link.
- The Technion's Moodle holds the course sites and submissions. Semestero lists the assignments by due date and links to the submission page.
- Pangea holds study material. Semestero opens the material of each course and follows the progress.

## שאלות נפוצות

${QUESTIONS.map(([q, a]) => `### ${q}\n${a}`).join('\n\n')}
`;

const build = () => Object.fromEntries([...PAGES.map(p => [p.file, page(p)]), ['sitemap.xml', sitemap()], ['llms.txt', llms()]]);
module.exports = { build, averageOf, neededFor, PAGES, COURSES, QUESTIONS };
if (require.main === module) for (const [file, text] of Object.entries(build())) { fs.writeFileSync(path.join(ROOT, file), text); console.log('wrote ' + file); }

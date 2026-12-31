// The campus map: a tap on the place of a class shows which building and faculty it is, where it stands, and a link to directions.
// "מפת הקמפוס" in the timetable's "עוד" menu shows all the buildings. The shapes are in campus_map_data.js, loaded on the first opening.
// Every building here was checked on 2026-12-28 against the Technion's campus map or a page of the Technion, and against OpenStreetMap.
// The other places (MORE) were checked on 2026-12-30: each is named on one of the Technion's own maps (2006, and the one in the Board
// of Governors booklet of 2024) or in another page of the Technion, and the map of 2024 was laid over the shapes of OpenStreetMap. Bus stops and parking come
// from OpenStreetMap alone. Left out: cafés (only the map of 2006 shows them), the rubber and ceramics institute (no Hebrew name found), Kessel (Bat Galim).
// Add a building only after such a check. A place that is not here stays plain text. Still unconfirmed, so left out on purpose:
// מרכז קרסו, ביולוגיה אגף חדש, מרכז להנ' חקלאית, סמינר ב 60. "טאוב" alone is left out too: there are two Taub buildings.
(function () {
    const CIVIL = 'הפקולטה להנדסה אזרחית וסביבתית', ELECTRICAL = 'הפקולטה להנדסת חשמל ומחשבים', DATA = 'הפקולטה למדעי הנתונים וההחלטות';
    // places: how the course lists and CheeseFork write it. osm: its name in OpenStreetMap, for scripts/build_campus_map.py.
    // onMap: the two lines on the map, the name and under it the faculty. A building without one faculty says so there; never guess one.
    const BUILDINGS = [
        { id: 'ullmann', short: 'אולמן', name: 'בניין אולמן', faculty: 'מבנה לימוד משותף', onMap: ['אולמן', 'בניין משותף'], color: 'gray', at: [32.77717, 35.02354], places: ['אולמן'], osm: 'בניין אולמן' },
        { id: 'rabin', short: 'רבין', name: 'בניין רבין', faculty: CIVIL, onMap: ['רבין', 'הנ׳ אזרחית'], color: 'orange', at: [32.77909, 35.02226], places: ['הנדסה אזרחית רבין', 'רבין'], osm: 'בנין רבין - הנדסה אזרחית וסביבתית' },
        { id: 'borowitz', short: 'בורוביץ', name: 'בניין בורוביץ', faculty: CIVIL, onMap: ['בורוביץ', 'הנ׳ אזרחית'], color: 'orange', at: [32.77919, 35.02283], places: ['בורוביץ הנדסה אזרחית', 'בורוביץ'], osm: 'בנין בורוביץ' },
        { id: 'building-research', short: 'חקר הבנייה', name: 'המכון הלאומי לחקר הבנייה', faculty: CIVIL, onMap: ['חקר הבנייה', 'הנ׳ אזרחית'], color: 'orange', at: [32.77934, 35.02142], places: ['תחנה לחקר בניה', 'תחנה לחקר הבניה'], osm: 'המכון הלאומי לחקר הבנייה' },
        { id: 'meyer', short: 'מאייר', name: 'בניין מאייר', faculty: ELECTRICAL, onMap: ['מאייר', 'חשמל ומחשבים'], color: 'purple', at: [32.77589, 35.02497], places: ['הנד. חשמל בלה מאייר', 'מאייר'], osm: 'בנין מאייר להנדסת חשמל' },
        { id: 'fishbach', short: 'פישבך', name: 'בניין פישבך', faculty: ELECTRICAL, onMap: ['פישבך', 'חשמל ומחשבים'], color: 'purple', at: [32.77654, 35.02425], places: ['פישבך-חשמל', 'פישבך'], osm: 'בניין פישבך להנדסת חשמל' },
        { id: 'nano', short: 'ננו', name: 'המרכז לננו-אלקטרוניקה ע״ש זיסאפל', faculty: ELECTRICAL, onMap: ['ננו', 'חשמל ומחשבים'], color: 'purple', at: [32.77582, 35.02620], places: ['ננו-אלקטרוניקה'], osm: 'המרכז לננו-אלקטרוניקה ע"ש שרה ומשה זיסאפל' },
        { id: 'taub-cs', short: 'טאוב מדמ״ח', name: 'בניין טאוב למדעי המחשב', faculty: 'הפקולטה למדעי המחשב', onMap: ['טאוב', 'מדעי המחשב'], color: 'sky', at: [32.77769, 35.02152], places: ['מדעי המחשב', 'טאוב- מדמ"ח', 'טאוב מדעי המחשב'], osm: 'בניין טאוב למדעי המחשב' },
        { id: 'taub-humanities', short: 'טאוב הומניסטיים', name: 'בניין טאוב ללימודים הומניסטיים', faculty: 'המחלקה ללימודים הומניסטיים ואמנות', onMap: ['טאוב', 'הומניסטיים'], color: 'pink', at: [32.77740, 35.02500], places: ['טאוב-הומניסטים'], osm: 'לימודים הומניסטיים ואומנויות ע"ש טאוב' },
        { id: 'bloomfield', short: 'בלומפילד', name: 'בניין בלומפילד', faculty: DATA, onMap: ['בלומפילד', 'מדעי הנתונים'], color: 'green', at: [32.77403, 35.02423], places: ['בלומפילד - מדעי הנתונים', 'בלומפילד'], osm: 'בניין בלומפילד' },
        { id: 'cooper', short: 'קופר', name: 'בניין קופר', faculty: DATA, onMap: ['קופר', 'מדעי הנתונים'], color: 'green', at: [32.77423, 35.02371], places: ['קופר- מדעי הנתונים', 'קופר'], osm: 'בניין קופר' },
        { id: 'lady-davis', short: 'ליידי דייוויס', name: 'בניין ליידי דייוויס', faculty: 'הפקולטות להנדסת מכונות ולאווירונוטיקה וחלל', onMap: ['ליידי דייוויס', 'מכונות ואווירונוטיקה'], color: 'red', at: [32.77446, 35.02234], places: ['ליידי דייוס - אווירונוטיקה', 'ליידי דייוס - מכונות', 'ליידי דייוס', 'ליידי דיוויס', 'ליידי דייוויס'], osm: 'בניין ליידי דייויס' },
        { id: 'kahn', short: 'קאהן', name: 'בניין דן קאהן', faculty: 'הפקולטה להנדסת מכונות', onMap: ['קאהן', 'הנ׳ מכונות'], color: 'red', at: [32.77472, 35.02266], places: ['דן קאהן- מכונות', 'דן קאהן', 'קאהן'], osm: 'בניין קאהן' },
        { id: 'aerospace', short: 'אווירונוטיקה', name: 'בניין הנדסת אווירונוטיקה וחלל', faculty: 'הפקולטה להנדסת אווירונוטיקה וחלל', onMap: ['אווירונוטיקה', 'הפקולטה לאווירונוטיקה'], color: 'sky', at: [32.77426, 35.02133], places: ["הנ' אוירונאוטית"], osm: 'בניין הנדסת אווירונוטיקה וחלל' },
        { id: 'chemical', short: 'הנ׳ כימית', name: 'בניין הנדסה כימית', faculty: 'הפקולטה להנדסה כימית', onMap: ['הנ׳ כימית', 'הפקולטה להנ׳ כימית'], color: 'orange', at: [32.77800, 35.02727], places: ['הנדסה כימית'], osm: 'בניין הנדסה כימית' },
        { id: 'food', short: 'מזון', name: 'בניין הנדסת ביוטכנולוגיה ומזון', faculty: 'הפקולטה להנדסת ביוטכנולוגיה ומזון', onMap: ['מזון', 'ביוטכנולוגיה ומזון'], color: 'green', at: [32.77782, 35.02678], places: ['ביוטכנולוגיה ומזון', "הנ' מזון וביוטכנולוג", "הנ' מזון וביוטכנולוגיה"], osm: 'בניין הנדסת ביוטכנולוגיה ומזון' },
        { id: 'physics', short: 'פיזיקה', name: 'מכלול לידוב לפיזיקה', faculty: 'הפקולטה לפיזיקה', onMap: ['לידוב', 'פיזיקה'], color: 'sky', at: [32.77669, 35.02494], places: ['פיזיקה'], osm: 'הפקולטה לפיסיקה על שם לידוב' },
        { id: 'chemistry', short: 'כימיה', name: 'בניין כימיה ע״ש שוליך', faculty: 'הפקולטה לכימיה', onMap: ['שוליך', 'כימיה'], color: 'yellow', at: [32.77762, 35.02579], places: ['כימיה'], osm: 'בניין כימיה' },
        { id: 'segoe', short: 'סגו', name: 'בניין סגו', faculty: 'הפקולטה לארכיטקטורה ובינוי ערים', onMap: ['סגו', 'ארכיטקטורה'], color: 'pink', at: [32.77816, 35.02281], places: ['ארכיטקטורה', 'סגו'], osm: 'בנין סגו - ארכיטקטורה' },
        { id: 'amado', short: 'אמאדו', name: 'בניין אמאדו', faculty: 'הפקולטה למתמטיקה', onMap: ['אמאדו', 'מתמטיקה'], color: 'purple', at: [32.77793, 35.02316], places: ['מתמטיקה', 'אמדו', 'אמאדו'], osm: 'בניין אמאדו למתמטיקה' },
        { id: 'maydan', short: 'מידן', name: 'בניין מידן', faculty: 'הפקולטה למדע והנדסה של חומרים', onMap: ['מידן', 'הנ׳ חומרים'], color: 'red', at: [32.77528, 35.02545], places: ['הנדסת חומרים', 'מידן-חומרים', 'הנדסת חומרים על שם מידן', 'מידן'], osm: 'הפקולטה להנדסת חומרים' },
        { id: 'biomedical', short: 'ביו-רפואה', name: 'בניין הנדסה ביו-רפואית', faculty: 'הפקולטה להנדסה ביו-רפואית', onMap: ['ביו-רפואה', 'הנ׳ ביו-רפואית'], color: 'pink', at: [32.77520, 35.02637], places: ["מכון להנ' ביו רפואה"], osm: 'בניין הנדסה ביו רפואית' },
        { id: 'sherman', short: 'שרמן', name: 'מרכז שרמן לחינוך', faculty: 'הפקולטה לחינוך למדע וטכנולוגיה', onMap: ['שרמן', 'חינוך למדע'], color: 'purple', at: [32.77661, 35.02693], places: ['חינוך למדע וטכנולוגיה', 'שרמן - חינוך למדע וטכנולוגיה', 'שרמן'], osm: 'הפקולטה לחינוך למדע וטכנולוגיה' },
        { id: 'emerson', short: 'אמרסון', name: 'בניין אמרסון למדעי החיים', faculty: 'הפקולטה לביולוגיה', onMap: ['אמרסון', 'ביולוגיה'], color: 'green', at: [32.77705, 35.02712], places: ['אמרסון'], osm: 'בניין מדעי החיים' },
        { id: 'student-house', short: 'בית הסטודנט', name: 'בית הסטודנט ע״ש זילוני', faculty: 'אגודת הסטודנטים', onMap: ['בית הסטודנט', 'אגודת הסטודנטים'], color: 'gray', at: [32.77619, 35.02270], places: ['אולם קולנוע בית הסטודנט', 'בית הסטודנט'], osm: 'בית הסטודנט ע"ש זילוני' },
        { id: 'churchill', short: 'צ׳רצ׳יל', name: 'אודיטוריום צ׳רצ׳יל', faculty: 'אולם משותף', onMap: ['צ׳רצ׳יל', 'אולם משותף'], color: 'gray', at: [32.77660, 35.02163], places: ["בית צ'רצ'יל", "צ'רצ'יל"], osm: 'אודיטוריום צ\'רצ\'יל' },
        // Medicine is on another campus, so it has directions but no spot on the map
        { id: 'medicine', short: 'רפואה', name: 'הפקולטה לרפואה ע״ש רפפורט', faculty: 'הפקולטה לרפואה', color: 'pink', at: [32.83432, 34.98376], places: ['רפפורט-רפואה', 'רפפורט'], away: 'הבניין לא נמצא בקמפוס הראשי, אלא ליד בית החולים רמב״ם.' }
    ];

    // Everything else on campus. kind: which button above the list shows it. osm: its name in OpenStreetMap, or a point inside a shape that has no name
    // there, or a list of these; without it the place is a sign at "at".
    // area: the shape is the grounds of dormitories or a garden, not one building
    const RESEARCH = 'מחקר', DORMS = 'מעונות סטודנטים', GARDEN = 'שטח ירוק', STOP = 'תחנת אוטובוס', AGRI = 'מבנה אקדמי', AERO = 'הפקולטה להנדסת אווירונוטיקה וחלל', MECHANICAL = 'הפקולטה להנדסת מכונות';
    const more = (kind, color, list) => list.map(([id, short, name, faculty, under, at, osm, extra]) => ({ id, short, name, faculty, onMap: [short, under], color, at, osm, kind, places: [], ...extra }));
    const DORM_AT = {'dorm-rifkin': [32.77791, 35.01902], 'dorm-dejur': [32.77675, 35.01911], 'dorm-senate': [32.77615, 35.02003], 'dorm-hasmacha': [32.77719, 35.01829], 'dorm-palm-beach': [32.77766, 35.01652], 'dorm-neve-america': [32.77701, 35.01557], 'dorm-graduates': [32.77371, 35.01573], 'dorm-east-old': [32.7738, 35.02728], 'dorm-east-new': [32.77334, 35.02819], 'dorm-staff': [32.78043, 35.0209], 'dorm-canada': [32.78108, 35.02085], 'dorm-broshim': [32.78043, 35.02207], 'dorm-towers': [32.78059, 35.01902]};
    const SHADES = {
        // Purple (Electrical): Meyer, Fishbach, Zisapel are all within 25m
        meyer: 1, fishbach: 2, zisapel: 3,
        // Orange (Civil)
        rabin: 1, borowitz: 2, environmental: 2, marine: 3, 'transport-research': 1,
        // Green (Data & Biology)
        bloomfield: 1, cooper: 2, emerson: 1, biology: 2,
        // Red (Mechanical & Materials)
        'lady-davis': 1, kahn: 2, manufacturing: 2,
        // Sky (Aerospace)
        'aero-labs': 1, turbo: 2, rocket: 1,
        // Gray (Shared / Academic)
        ullmann: 1, 'computer-center': 2, international: 1, agricultural: 2, 'agricultural-old': 1,
        // Teal (Services & Sports)
        library: 1, senate: 2, synagogue: 1, employees: 2, counseling: 1, daycare: 2,
        'sports-hall': 1, pool: 2, 'sports-woolf': 2, gymnasium: 3, tennis: 1,
        // Bronze (Dormitories)
        'dorm-dejur': 1, 'dorm-senate': 2, 'dorm-hasmacha': 2,
        'dorm-palm-beach': 1, 'dorm-neve-america': 2,
        'dorm-east-old': 1, 'dorm-east-new': 2,
        'dorm-staff': 1, 'dorm-canada': 2, 'dorm-broshim': 3,
        // Lime (Gardens)
        'garden-lokey': 1, 'garden-schacht': 2
    };
    const LIST_SUB_OVERRIDE = {
        synagogue: 'ספרייה תורנית',
        neaman: 'מכון מחקר ובית הארחה',
        mechina: 'המכינה',
        sherman: 'מדע וטכנולוגיה',
        environmental: 'הפקולטה להנדסה אזרחית',
        josepho: '',
        'gate-east': '',
        'gate-north': '',
        'taub-humanities': '',
        counseling: ''
    };
    const LIST_STOP = new Set(['הפקולטה', 'פקולטה', 'המחלקה', 'מחלקה', 'בניין', 'בנין', 'מבנה', 'מרכז', 'יום', 'לימודי', 'תחנת', 'סטודנטים', 'עש']);
    const heVariants = w => {
        const clean = w.replace(/["'״׳`.,()\-–־:]/g, '').trim();
        const out = new Set([clean]);
        for (const p of ['ה', 'ל', 'ב', 'ו', 'מ', 'ש', 'לה', 'ול', 'וב', 'ומ', 'מה', 'בה']) {
            if (clean.length > p.length + 2 && clean.startsWith(p)) out.add(clean.slice(p.length));
        }
        return out;
    };
    const wordsMatch = (a, b) => {
        const va = heVariants(a), vb = heVariants(b);
        for (const x of va) if (vb.has(x)) return true;
        return false;
    };
    const listSubtitle = b => {
        if (Object.prototype.hasOwnProperty.call(LIST_SUB_OVERRIDE, b.id)) return LIST_SUB_OVERRIDE[b.id];
        if (!b.faculty) return '';
        if (b.kind === 'dorms' && b.name.startsWith('מעונות ')) return '';
        const nameWords = plain(b.name).split(' ').filter(w => w.length > 1);
        const meaningful = plain(b.faculty).split(' ').filter(w => w && !LIST_STOP.has(w) && w.length > 1);
        if (!meaningful.length) return '';
        return meaningful.every(fw => nameWords.some(nw => wordsMatch(fw, nw))) ? '' : b.faculty;
    };
    const MORE = [
        ...more('study', 'purple', [['zisapel', 'זיסאפל', 'בניין זיסאפל', ELECTRICAL, 'חשמל ומחשבים', [32.77611, 35.02441], 'בניין זיסאפל להנדסת חשמל']]),
        ...more('study', 'green', [['biology', 'ביולוגיה', 'בניין ביולוגיה', 'הפקולטה לביולוגיה', 'הפקולטה לביולוגיה', [32.77698, 35.02659], 'בניין ביולוגיה'],
            // The Technion: an existing building of its own beside the food faculty. OpenStreetMap has one such building there
            ['carasso', 'קרסו', 'מרכז קרסו לחדשנות בטכנולוגיות מזון', 'הפקולטה להנדסת ביוטכנולוגיה ומזון', 'ביוטכנולוגיה ומזון', [32.77737, 35.02782], 'הנדסת ביוטכנולוגיה ומזון', { places: ['מרכז קרסו'] }]]),
        ...more('study', 'red', [['danciger', 'דנציגר', 'מעבדות דנציגר', MECHANICAL, 'הנ׳ מכונות', [32.7744, 35.02546], 'מעבדות דנציגר'],
            ['manufacturing', 'מרכז אולמן', 'מרכז אולמן לייצור ורובוטיקה', MECHANICAL, 'ייצור ורובוטיקה', [32.77375, 35.02235], [[32.77375, 35.02235]]]]),
        ...more('study', 'sky', [
            ['aero-labs', 'מעבדות', 'מעבדות אווירונוטיקה', AERO, 'אווירונוטיקה', [32.7735, 35.02187], [[32.7735, 35.02187]]],
            ['turbo', 'מנועי סילון', 'מעבדת הטורבו ומנועי הסילון', AERO, 'אווירונוטיקה', [32.77326, 35.02226], [[32.77326, 35.02226]]],
            ['rocket', 'הנעה רקטית', 'המרכז להנעה רקטית ע״ש פיין', AERO, 'אווירונוטיקה', [32.77287, 35.02244], [[32.77287, 35.02244]]]]),
        ...more('study', 'orange', [
            ['environmental', 'הנ׳ סביבתית', 'בניין הנדסה סביבתית ומכון המים', CIVIL, 'הנ׳ אזרחית', [32.7786, 35.02241], 'הנדסה סביבתית'],
            ['transport-research', 'חקר התחבורה', 'המכון לחקר התחבורה', CIVIL, 'הנ׳ אזרחית', [32.77895, 35.02338], [[32.77895, 35.02338]]],
            ['marine', 'הנדסה ימית', 'המכון לחקר הנדסה ימית', CIVIL, 'הנ׳ אזרחית', [32.77934, 35.02308], [[32.77934, 35.02308]]]]),
        ...more('study', 'gray', [
            ['international', 'מאוארברגר', 'בניין מאוארברגר', 'בית הספר הבינלאומי של הטכניון', 'הבינלאומי', [32.77863, 35.02381], 'בניין מאוארברגר להנדסת קרקע'],
            ['agricultural', 'הנ׳ חקלאית', 'בניין הנדסה חקלאית', AGRI, AGRI, [32.7792, 35.02428], 'בניין הנדסה חקלאית'],
            ['agricultural-old', 'חקלאית הישן', 'בניין הנדסה חקלאית הישן', AGRI, AGRI, [32.77927, 35.02486], 'בניין הנדסה חקלאית הישן'],
            ['solid-state', 'מצב מוצק', 'המכון למצב מוצק ע״ש רוזן', 'מכון מחקר', RESEARCH, [32.7761, 35.02582], 'המכון למצב מוצק'],
            ['computer-center', 'מרכז המחשבים', 'מרכז המחשבים ע״ש טאוב', 'מחשוב הטכניון', 'מחשוב', [32.77723, 35.02457], 'מרכז המחשבים ע"ש טאוב'],
            ['asher', 'מכון אשר', 'מכון אשר לחקר החלל', 'מכון מחקר', RESEARCH, [32.77387, 35.02048], 'מכון אשר לחקר החלל'],
            ['neaman', 'מוסד נאמן', 'מוסד נאמן ומועדון הסגל', 'מכון מחקר, מועדון סגל ובית הארחה', 'ומועדון הסגל', [32.77831, 35.02083], 'מוסד נאמן'],
            ['canada-building', 'בניין קנדה', 'בניין קנדה', 'לימודי המשך', 'לימודי המשך', [32.7733, 35.02001], 'בניין קנדה'],
            ['mechina', 'המכינה', 'המרכז לחינוך קדם-אקדמי', 'המכינה הקדם-אקדמית', 'קדם-אקדמי', [32.77466, 35.02768], 'המכינה ללימודים קדם אקדמיים'],
            ['handasaim', 'הנדסאים', 'בית הספר הארצי להנדסאים', 'לימודי הנדסאים', 'בית ספר', [32.77612, 35.02858], 'בית הספר הארצי להנדסאים'],
            ['josepho', 'יוזפו', 'מרכז יוזפו למחקר תעשייתי', 'מחקר ותעשייה', RESEARCH, [32.77687, 35.02892], 'Ganna & Anatol Josepho Industrial Research Center'],
            ['gutwirth', 'גוטווירט', 'מרכז גוטווירט לתעשייה עתירת מדע', 'חמישה בניינים', 'תעשייה ומדע', [32.77848, 35.02848], ['A', 'B', 'C', 'D', 'E'].map(x => 'Gutwirth Science-Based Industry Center- ' + x)]]),
        ...more('services', 'teal', [
            ['library', 'הספרייה', 'הספרייה המרכזית ע״ש אלישר', 'ספרייה', 'המרכזית', [32.77576, 35.02253], 'הספרייה המרכזית ע"ש אלישר'],
            ['senate', 'הסנאט', 'בניין הסנאט', 'הנהלת הטכניון', 'הנהלה', [32.77582, 35.02188], 'בנין הסנאט'],
            ['visitors', 'מרכז המבקרים', 'מרכז המבקרים ע״ש פולק', 'מרכז מבקרים', 'ע״ש פולק', [32.77442, 35.02461], 'מרכז המבקרים ע”ש דייוויד וג’נט פולק'],
            ['synagogue', 'אוהל אהרון', 'בית הכנסת אוהל אהרון', 'בית כנסת וספרייה תורנית', 'בית כנסת', [32.77697, 35.02077], 'בית כנסת אוהל אהרון'],
            ['counseling', 'מרכז הייעוץ', 'מרכז הייעוץ לסטודנטים ע״ש פריד', 'ייעוץ ותמיכה', 'לסטודנטים', [32.78073, 35.01957], 'מרכז יעוץ לסטודנטים ע"ש פרייד'],
            ['perach', 'פר״ח', 'מרכז פר״ח', 'חונכות והעשרה', 'חונכות', [32.77423, 35.02642], 'מרכז העשרה פר"ח טכניון'],
            ['canada-center', 'מרכז קהילתי', 'המרכז הקהילתי קנדה', 'מרכז קהילתי', 'קנדה', [32.78105, 35.02163], ['מרכז קהילתי קנדה', 'מועדון קהילתי קנדה'], { places: ['אולם קנדה', 'אולם סטודיו קנדה'] }],
            ['daycare', 'מעון ילדים', 'מעון הילדים ע״ש פפ', 'מעון יום לילדים', 'ע״ש פפ', [32.7806, 35.02009], 'מעון ילדים ע"ש פפ'],
            ['warehouse', 'המחסן הכללי', 'המחסן הכללי ומחלקת הרכש', 'שירותי הטכניון', 'רכש וציוד', [32.77423, 35.02746], 'מחלקת רכש, מחסן כללי ומדור ציוד'],
            ['sports-hall', 'היכל הספורט', 'היכל הספורט ע״ש עמוס חורב', 'ספורט', 'ע״ש חורב', [32.77923, 35.01957], 'היכל הספורט ע"ש עמוס חורב'],
            ['pool', 'הבריכה', 'בריכת השחייה', 'ספורט', 'שחייה', [32.7797, 35.01905], [[32.7797, 35.01905], [32.77978, 35.01953]], { places: ['בריכת הטכניון'] }],
            ['sports-woolf', 'אולם וולף', 'אולם הספורט ע״ש וולף', 'ספורט', 'ספורט', [32.77909, 35.01908], [[32.77909, 35.01908]]],
            ['gymnasium', 'אולם ההתעמלות', 'אולם ההתעמלות ע״ש מירוצ׳ניק', 'ספורט', 'ספורט', [32.77932, 35.01889], [[32.77932, 35.01889]]],
// The halls and the pool stand side by side. In which of them a class is, the course list does not say
            ['sports-center', 'מרכז הספורט', 'מרכז הספורט', 'היכל הספורט, האולמות והבריכה', 'האולמות והבריכה', [32.7793, 35.01928], null, { sign: 'sports', places: ['מרכז הספורט הטכניוני', 'מרכז הספורט - חדר מכשירים', 'מרכז הספורט - מכשירים'] }],
                        ['tennis', 'הטניס', 'מגרשי הטניס', 'ספורט', 'מגרשים', [32.77932, 35.01774], [32.77932, 35.01774], { area: true, places: ['מגרשי טניס', 'מגרש טניס', 'מגרש הטניס'] }],
            ['employees', 'מועדון העובדים', 'מועדון העובדים ע״ש אלפרט', 'מועדון עובדים', 'ע״ש אלפרט', [32.7767, 35.0208], [[32.7767, 35.0208]]],
            ['daycare-village', 'מעון ילדים', 'מעון הילדים בכפר המשתלמים', 'מעון יום לילדים', 'כפר המשתלמים', [32.77528, 35.01569], 'מק"מ, גן נעמת כפר משתלמים'],
            ['chemical-store', 'המחסן', 'מחסן הכימיה', 'שירותי הטכניון', 'כימיה', [32.778, 35.0247], 'מחסן כימיה'],
            ['amphitheater', 'האמפיתאטרון', 'אמפיתאטרון קלנר', 'ליד בניין אמאדו', 'ע״ש קלנר', [32.77745, 35.023], null, { sign: 'dot' }],
            ['clinic', 'קופת חולים', 'קופת חולים כללית', 'מרפאה ובית מרקחת', 'מרפאה', [32.77708, 35.02393], null, { sign: 'clinic' }],
            ['post', 'הדואר', 'סניף הדואר', 'ליד הספרייה המרכזית', 'ליד הספרייה', [32.77607, 35.02252], null, { sign: 'post' }],
            ['atm', 'כספומט', 'כספומט', 'בבית הסטודנט', 'בית הסטודנט', [32.77648, 35.02272], null, { sign: 'atm' }]]),
        ...more('dorms', 'bronze', [
            ['dorm-rifkin', 'ריפקין', 'מעונות ריפקין', 'מעונות ריפקין'], ['dorm-dejur', 'דה ז׳ור', 'מעונות דה ז׳ור', "מעונות דה ז'ור"], ['dorm-senate', 'הסנאט', 'מעונות הסנאט', 'מעונות הסנאט'],
            ['dorm-hasmacha', 'כפר הסמכה', 'כפר הסמכה', 'מעונות כפר הסמכה'], ['dorm-palm-beach', 'פאלם ביץ׳', 'מעונות פאלם ביץ׳', 'מעונות פלמביץ'], ['dorm-neve-america', 'נווה אמריקה', 'מעונות נווה אמריקה', 'מעונות נווה אמריקה'],
            ['dorm-graduates', 'כפר המשתלמים', 'כפר המשתלמים ע״ש זילוני', 'מעונות כפר המשתלמים'], ['dorm-east-old', 'מזרח ישן', 'מעונות מזרח ישן', 'מעונות מזרח ישן'], ['dorm-east-new', 'מזרח חדש', 'מעונות מזרח חדש', 'מעונות מזרח חדש'],
            ['dorm-staff', 'סגל זוטר', 'מעונות סגל זוטר', 'מעונות סגל זוטר'], ['dorm-canada', 'קנדה', 'מעונות קנדה', 'מעונות קנדה'], ['dorm-broshim', 'הברושים', 'מעונות הברושים', 'מעונות הברושים'], ['dorm-towers', 'המגדלים', 'מעונות המגדלים', 'מגדלים']
        ].map(([id, short, name, osm]) => [id, short, name, DORMS, 'מעונות', DORM_AT[id], osm, { area: true }])),
        ...more('gardens', 'lime', [
            ['garden-ecological', 'הגן האקולוגי', 'הגן האקולוגי ע״ש גוטווירט', GARDEN, '', [32.7782, 35.02433], 'טכניון הגן האקולוגי', { area: true }],
            ['garden-kislak', 'גן קיסלק', 'גן קיסלק', GARDEN, '', [32.77569, 35.02386], 'גן קיסלק', { area: true }],
            ['garden-lokey', 'גן לוקיי', 'גן לוקיי', GARDEN, '', [32.7752, 35.02088], 'גן לוקיי', { area: true }],
            ['garden-schacht', 'גן שכט', 'גן שכט', GARDEN, '', [32.77542, 35.02173], 'גן שכט', { area: true }]]),
        ...more('transport', 'indigo', [
            ['gate-west', 'שער וילסטין', 'שער וילסטין (מערב)', 'הכניסה הראשית לקמפוס', 'הכניסה הראשית', [32.77885, 35.01524], null, { sign: 'gate' }],
            ['gate-east', 'שער מרטנס', 'שער מרטנס (מזרח)', 'הכניסה המזרחית לקמפוס', 'הכניסה המזרחית', [32.77453, 35.02892], null, { sign: 'gate' }],
            ['gate-north', 'שער קנדה', 'שער קנדה (צפון)', 'הכניסה הצפונית לקמפוס', 'הכניסה הצפונית', [32.78135, 35.02286], null, { sign: 'gate' }],
            ['cable-car', 'הרכבלית', 'הרכבלית: תחנת טכניון מרכז', 'תחנת רכבלית', 'טכניון מרכז', [32.77383, 35.02655], 'תחנת רכבל טכניון מרכז', { sign: 'cable' }],
            ...[['neve-america', 'מעונות נווה אמריקה', 32.77821, 35.0162], ['sport', 'בניין הספורט', 32.77899, 35.01962], ['nations', 'מעונות העמים', 32.77673, 35.01999], ['civil', 'הנדסה אזרחית', 32.77992, 35.02111], ['agricultural', 'הנדסה חקלאית', 32.78019, 35.02473], ['chemical', 'הנדסה כימית', 32.77856, 35.02719],
                ['food', 'ביוטכנולוגיה ומזון', 32.77722, 35.02848], ['handasaim', 'בית ספר להנדסאים', 32.77602, 35.02728], ['materials', 'הנדסת חומרים', 32.77478, 35.02558], ['visitors', 'מרכז המבקרים', 32.77458, 35.02359]
            ].map(([id, name, lat, lng]) => ['stop-' + id, name, name, STOP, STOP, [lat, lng], null, { sign: 'stop' }])])
    ];
    BUILDINGS.forEach(b => { b.kind = 'study'; b.main = true; });
    const ALL = [...BUILDINGS, ...MORE];
    ALL.forEach(b => { b.shade = SHADES[b.id] || 2; });
    const colorClass = b => `campus-color-${b.color} campus-shade-${b.shade || 2}`;
    const KINDS = [['', 'הכול'], ['study', 'לימודים'], ['dorms', 'מעונות'], ['gardens', 'גנים'], ['services', 'שירותים וספורט'], ['transport', 'שערים ותחבורה']];

    const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text) e.textContent = text; return e; };
    const icon = name => { const e = el('span', 'campus-icon'); e.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`; return e; };

    // ---- Which building is it? ----
    const plain = text => String(text || '').replace(/["'״׳`]/g, '').replace(/[-–־.,]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^בניי?ן /, '');
    // Names that fit more than one place, or that say too little, never open the map: a wrong building is worse than none
    const UNCLEAR = ['agricultural', 'agricultural-old', 'biology', 'zisapel', 'daycare', 'daycare-village', 'dorm-senate', 'canada-building'];
    const PLACES = [...new Map(ALL.filter(b => b.kind !== 'transport' && !UNCLEAR.includes(b.id)).flatMap(b => [b.name, ...(b.main ? [b.short] : []), ...b.places].map(place => [plain(place), b]))).entries()].sort((a, b) => b[0].length - a[0].length);
    // In the course list "טאוב" with one digit is always computer science. The rooms in humanities are 10, 11 and 100
    PLACES.push(['טאוב', BUILDINGS.find(b => b.id === 'taub-cs'), /^[1-9]$/]);
    // From the owner: mechanical engineering is in Kahn, and a faculty with a number means that hall in its building. The
    // mechanical rooms with three digits are in Lady Davis too. Faculties that teach in more than one building stay out
    PLACES.push(['הנדסת מכונות', BUILDINGS.find(b => b.id === 'kahn'), /^\d?$/]);
    const ROOM = /^[\dא-תA-Za-z]{0,2}\d+[א-תA-Za-z]?$/, ABOUT_ROOM = /^(חדר|אולם|כיתה|מעבדה|אודיטוריום|קומה)$/;
    // Before or after the name only a room may stand, or nothing: "כימיה 3" and "חדר 3 כימיה", not "כימיה פיזיקלית"
    function find(place) {
        const words = plain(plain(place).replace(/📍/gu, '').replace(/\//g, ' ')).split(' ').filter(Boolean), before = [];
        while (words.length > 1 && (ROOM.test(words[0]) || (ABOUT_ROOM.test(words[0]) && ROOM.test(words[1])))) before.push(words.shift());
        const written = words.join(' ');
        for (const text of before.length && written.startsWith('ב') ? [written, plain(written.slice(1))] : [written]) for (const [name, building, only] of PLACES) {
            if (text !== name && !text.startsWith(name + ' ')) continue;
            const about = [...before, ...text.slice(name.length).split(' ').filter(Boolean)]; if (!about.every(word => ROOM.test(word) || ABOUT_ROOM.test(word))) continue;
            const room = about.some(word => ROOM.test(word)) ? about.join(' ').replace(/^(חדר|אולם|כיתה) /, '') : ''; if (only && !only.test(room)) continue;
            return { building, room };
        }
        return null;
    }

    // ---- The shapes ----
    let loading = null;
    const shapes = () => window.CAMPUS_MAP_SHAPES ? Promise.resolve(window.CAMPUS_MAP_SHAPES) : loading = loading || new Promise((done, fail) => {
        const script = el('script'), own = document.querySelector('script[src*="campus_map.js"]');
        script.src = 'campus_map_data.js' + (own && own.src.includes('?') ? own.src.slice(own.src.indexOf('?')) : '');
        script.onload = () => window.CAMPUS_MAP_SHAPES ? done(window.CAMPUS_MAP_SHAPES) : fail(new Error('no shapes'));
        script.onerror = () => { script.remove(); fail(new Error('not loaded')); };
        document.head.append(script);
    }).catch(e => { loading = null; throw e; });

    // The same grid as in scripts/build_campus_map.py: half metres from the middle of the campus
    const toGrid = ([lat, lng]) => [(lng - 35.0243) * 2 * 111320 * Math.cos(32.7768 * Math.PI / 180), (32.7768 - lat) * 2 * 110900];
    const CAMPUS = { x: -2200, y: -1130, width: 3750, height: 2160 };
    const MIN_WIDTH = 300; // half metres across, at the closest zoom

    // Drawn on a grid of 24
    const SIGNS = {
        gate: '<path d="M5 20V8a7 7 0 0 1 14 0v12M5 13h14M10 6v14M14 6v14"/>', stop: '<path d="M5 5h14v12H5zM5 12h14M8 17v2.5M16 17v2.5"/>',
        clinic: '<path d="M12 5v14M5 12h14"/>', post: '<path d="M4 6.500h16v11H4zM4 7l8 6 8-6"/>', atm: '<path d="M4 6.500h16v11H4zM4 11h16"/>', dot: '',
        sports: '<path d="M7 6v12M17 6v12M4 9v6M20 9v6M7 12h10"/>',
        cable: '<path d="M3 6 21 3M12 4.500V9M6 9h12v10H6zM6 14h12"/>', parking: '<path d="M8.500 20V5h4.500a4.500 4.500 0 0 1 0 9H8.500"/>'
    };
    const BIG = b => b.sign === 'gate' || b.sign === 'cable' || b.sign === 'sports';
    const CLOSE = 1.7; // half metres in a pixel: closer than this, bus stops, parking and the small services show too

    // Where the name of a place stands: the point inside its own shape with the most room for a line of words, so on a wing of a building with a yard.
    // The spots after the first one have a bit less room, for a name whose best spot is too close to another name.
    // Room to the sides counts half as much as room above and below, because words are wide. Without a shape it is the marked spot
    const spotsOf = new Map(), middleOf = (b, d) => insideOf(b, d)[0];
    function insideOf(b, d) {
        if (!d) return [toGrid(b.at)];
        if (spotsOf.has(b)) return spotsOf.get(b);
        const sides = [];
        d.split('z').filter(Boolean).forEach(ring => {
            const n = ring.match(/-?\d+/g).map(Number), points = [[n[0] / 2, n[1]]];
            for (let i = 2; i < n.length; i += 2) points.push([points[points.length - 1][0] + n[i] / 2, points[points.length - 1][1] + n[i + 1]]);
            points.forEach((p, i) => sides.push([...p, ...points[(i + 1) % points.length]]));
        });
        const room = (x, y) => { // how far the nearest side is; below zero outside the shape
            let near = Infinity, inside = false;
            for (const [x1, y1, x2, y2] of sides) {
                const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
                near = Math.min(near, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
                if ((y1 > y) !== (y2 > y) && x < dx * (y - y1) / dy + x1) inside = !inside;
            }
            return inside ? near : -near;
        };
        const xs = sides.map(p => p[0]), ys = sides.map(p => p[1]), at = toGrid(b.at); let best = [at[0] / 2, at[1]], most = room(...best);
        let [x, y, w, h] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
        const box = [x, y, w, h], others = [];
        for (let round = 0; round < 3; round++) {
            for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) { const p = [x + (i / 24 - .5) * w, y + (j / 24 - .5) * h], r = room(...p); if (r > most) { most = r; best = p; } }
            [x, y] = best; w /= 8; h /= 8;
        }
        [x, y, w, h] = box;
        for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) { const p = [x + (i / 10 - .5) * w, y + (j / 10 - .5) * h]; if (room(...p) > most * .55) others.push(p); }
        const from = p => Math.hypot(p[0] - best[0], p[1] - best[1]), spots = [best, ...others.sort((p, q) => from(p) - from(q))].map(p => [p[0] * 2, p[1]]);
        spotsOf.set(b, spots); return spots;
    }

    // Two things on the map, each a spot and boxes around it in pixels. Returns the zoom (half metres in a pixel) from which on, closer, they never touch
    function apartFrom(a, aBoxes, b, bBoxes) {
        let zoom = Infinity;
        for (const p of aBoxes) for (const q of bBoxes) {
            let from = 0, to = Infinity; // pixels in half a metre, for which the two boxes touch
            for (const i of [0, 1]) {
                const away = b[i] - a[i], low = p[i] - q[i + 2], high = p[i + 2] - q[i];
                if (Math.abs(away) < 1e-6) { if (low >= 0 || high <= 0) to = 0; } else { from = Math.max(from, Math.min(low / away, high / away)); to = Math.min(to, Math.max(low / away, high / away)); }
            }
            if (to > from) zoom = Math.min(zoom, 1 / to);
        }
        return zoom;
    }

    // Draws the map in "box". With "chosen", it starts around that building; otherwise it shows the whole campus. onPick is called with a tapped building.
    function drawMap(box, data, chosen, onPick) {
        const onMap = ALL.filter(b => !b.away), signs = [...onMap.filter(b => b.sign), ...data.parking.map(at => ({ sign: 'parking', at, color: 'gray', shade: 2 }))];
        const shapeOf = b => { const d = data.buildings[b.id] || data.areas[b.id]; return d ? `<path class="${b.area ? 'campus-area' : 'campus-building'} ${colorClass(b)}${b === chosen ? ' is-chosen' : ''}" data-kind="${b.kind}" data-building="${b.id}" d="${d}"/>` : ''; };
        const boundsOf = items => {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            const add = (px, py) => { if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; };
            items.forEach(b => {
                const d = data.buildings[b.id] || data.areas[b.id];
                if (d) d.split('z').filter(Boolean).forEach(ring => {
                    const n = ring.match(/-?\d+/g).map(Number); let cx = n[0], cy = n[1]; add(cx, cy);
                    for (let i = 2; i < n.length; i += 2) { cx += n[i]; cy += n[i + 1]; add(cx, cy); }
                });
                else add(...toGrid(b.at));
            });
            return [x0, y0, x1, y1];
        };
        let kind = '';
        box.innerHTML = `<svg class="campus-map-svg" role="img" aria-label="${chosen ? 'מפה: ' + chosen.name.replace(/"/g, '&quot;') : 'מפת קמפוס הטכניון'}">
            <path class="campus-garden" d="${data.gardens}"/>${onMap.filter(b => b.area).map(shapeOf).join('')}<path class="campus-path" d="${data.paths}"/><path class="campus-road" d="${data.roads}"/><path class="campus-other" d="${data.other}"/>
            ${onMap.filter(b => !b.area).map(shapeOf).join('')}<g class="campus-signs">${signs.map(b => `<g class="campus-sign is-${b.sign} ${colorClass(b)}" data-kind="${b.kind || 'transport'}"${b.id ? ` data-building="${b.id}"` : ''}><circle r="${BIG(b) ? 11 : b.sign === 'dot' ? 4 : 8}"/><g transform="scale(${BIG(b) ? .62 : .46}) translate(-12 -12)">${SIGNS[b.sign]}</g></g>`).join('')}</g><g class="campus-labels"></g></svg>
            <a class="campus-credit" dir="ltr" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>`;
        const svg = box.firstElementChild, labels = svg.querySelector('.campus-labels'), signsOnMap = [...svg.querySelectorAll('.campus-sign')], pen = document.createElement('canvas').getContext('2d');
        const family = getComputedStyle(box).fontFamily;
        let view = null, width = 0, height = 0;

        const show = next => {
            const w = Math.min(Math.max(next.width, MIN_WIDTH), Math.max(CAMPUS.width, CAMPUS.height * width / height)), h = w * height / width;
            const keep = (at, size, from, all) => size >= all ? from + (all - size) / 2 : Math.min(Math.max(at, from), from + all - size);
            view = { width: w, height: h, x: keep(next.x + (next.width - w) / 2, w, CAMPUS.x, CAMPUS.width), y: keep(next.y + (next.height - h) / 2, h, CAMPUS.y, CAMPUS.height) };
            svg.setAttribute('viewBox', `${view.x} ${view.y} ${w} ${h}`);
            svg.style.setProperty('--campus-road', Math.min(8, 14 * width / w) + 'px');
            nameThem();
        };
        // Every name has one spot, on its own building, at every zoom. What has no room waits: planNames finds for each name, second line and sign
        // the zoom from which on it is shown, the important ones first. So zooming in only adds names, and none of them jumps or flickers.
        let plan = null, drawnAt = '', opening = 0; // opening: the zoom at which the map opens
        const planNames = () => {
            const isPhone = width < 600, shapeOfPlace = b => data.buildings[b.id] || data.areas[b.id], MORE_NAMES = chosen || kind ? Infinity : 3.1, SECOND_LINE = isPhone ? 2.1 : 2.6;
            const measure = (text, weight, px) => { pen.font = `${weight} ${px}px ${family}`; return pen.measureText(text).width * 1.04 + 6; };
            const radius = b => BIG(b) ? 11 : b.sign === 'dot' ? 4 : 8, placed = [], centers = onMap.filter(b => data.buildings[b.id] && (!kind || b.kind === kind)).map(b => [b, middleOf(b, data.buildings[b.id])]);
            const zoomFor = (item, boxes) => placed.reduce((zoom, other) => { // the closest look at which something more important is in the way
                if (other.b === item.b) return zoom;
                const apart = apartFrom(item.at, boxes, other.at, other.boxes); zoom = other.from > apart ? Math.min(zoom, apart) : zoom;
                if (!other.second) return zoom;
                const both = apartFrom(item.at, boxes, other.at, other.second); return other.secondFrom > both ? Math.min(zoom, both) : zoom;
            }, Infinity);
            const addSign = b => {
                const r = radius(b) + 2, item = { b, at: toGrid(b.at), boxes: [[-r, -r, r, r]] };
                item.from = b === chosen ? Infinity : Math.min(zoomFor(item, item.boxes), BIG(b) || (kind && kind === (b.kind || 'transport')) ? Infinity : kind ? 0 : CLOSE);
                placed.push(item); return item;
            };
            const addName = (b, most, sign) => {
                const main = b === chosen, size = main ? 15 : isPhone ? 11.5 : 13, under = main ? 12.5 : isPhone ? 10 : 11.5, half = size * .62 + 2, item = { b, size, under }, spots = insideOf(b, shapeOfPlace(b));
                item.drop = b.sign ? radius(b) + 3 + half : 0; // the words of a sign stand below it
                const w = measure(b.onMap[0], 600, size) / 2, box = [-w, item.drop - half, w, item.drop + half];
                item.pin = main ? (b.sign ? 0 : -half) : null;
                item.boxes = main ? [box, [-13, item.pin - 35, 13, item.pin]] : [box];
                const covers = boxes => centers.reduce((zoom, [other, at]) => other === b ? zoom : Math.min(zoom, apartFrom(item.at, boxes, at, [[0, 0, 0, 0]])), Infinity);
                for (const at of main ? spots.slice(0, 1) : spots) { // the best spot, or the nearest one that lets the name show earlier
                    const was = item.at; item.at = at;
                    const from = main ? Infinity : Math.min(most, zoomFor(item, item.boxes), covers(item.boxes), sign ? sign.from : Infinity);
                    if (was && from <= item.from * 1.05) item.at = was; else item.from = from;
                    if (item.from >= Math.min(most, opening)) break;
                }
                placed.push(item); return item;
            };
            const picked = b => kind && kind !== 'study' ? b.kind === kind : b.main, names = [], signItems = new Map(), sizeOf = b => { const [x0, y0, x1, y1] = boundsOf([b]); return (x1 - x0) * (y1 - y0); };
            const bySize = list => list.map(b => [b, sizeOf(b)]).sort((p, q) => q[1] - p[1]).map(p => p[0]);
            const early = signs.filter(b => b === chosen || BIG(b) || (kind && b.kind === kind));
            if (chosen) names.push(addName(chosen, Infinity));
            const name = (b, most) => { if (b !== chosen && !names.some(item => item.b === b)) names.push(addName(b, most, signItems.get(b))); };
            early.filter(b => b === chosen || BIG(b)).forEach(b => signItems.set(b, addSign(b)));
            if (kind) early.filter(b => BIG(b) && b.kind === kind).forEach(b => name(b, Infinity)); // gates come before the bus stops around them
            early.filter(b => !signItems.has(b)).forEach(b => signItems.set(b, addSign(b)));
            bySize(onMap.filter(picked)).forEach(b => name(b, Infinity));
            bySize(onMap.filter(b => !picked(b) && (!kind || b.kind === kind) && (!b.sign || BIG(b)))).forEach(b => name(b, MORE_NAMES));
            signs.filter(b => !signItems.has(b)).forEach(b => signItems.set(b, addSign(b)));
            if (!kind) onMap.filter(b => b.sign && !BIG(b)).forEach(b => name(b, CLOSE));
            names.forEach(item => { // the second line comes last, so it never costs another place its name
                const { b, at, size, under, drop } = item; item.secondFrom = 0; if (!b.onMap[1]) return;
                const w = measure(b.onMap[1], 500, under) / 2, first = item.boxes[0], second = [[Math.min(first[0], -w), first[1], Math.max(first[2], w), first[3] + under * 1.3], ...item.boxes.slice(1)];
                const covers = centers.reduce((zoom, [other, spot]) => other === b ? zoom : Math.min(zoom, apartFrom(at, second, spot, [[0, 0, 0, 0]])), Infinity);
                item.secondFrom = b === chosen ? Infinity : Math.min(item.from, SECOND_LINE, zoomFor(item, second), covers); item.second = second;
            });
            return { names, signs: signs.map(b => signItems.get(b)) };
        };
        const nameThem = () => {
            const unit = view.width / width; if (!plan) { plan = planNames(); drawnAt = ''; }
            if (drawnAt !== unit.toFixed(4)) {
                drawnAt = unit.toFixed(4);
                signsOnMap.forEach((g, i) => { const item = plan.signs[i]; g.style.display = unit <= item.from ? '' : 'none'; g.setAttribute('transform', `translate(${item.at[0]} ${item.at[1]}) scale(${unit})`); });
                labels.innerHTML = plan.names.filter(item => unit <= item.from).map(({ b, at: [x, y], size, under, drop, secondFrom }) => {
                    const line = (text, down, px, name) => `<text class="${name}" x="${x}" y="${y + (drop + down) * unit}" font-size="${px * unit}" stroke-width="${3.2 * unit}">${text}</text>`;
                    return `<g data-name="${b.id}">${line(b.onMap[0], size * .34, size, 'campus-name')}${unit <= secondFrom ? line(b.onMap[1], size * .34 + under * 1.3, under, 'campus-under') : ''}</g>`;
                }).join('') + plan.names.filter(item => item.pin !== null).map(({ at: [x, y], pin }) => `<g class="campus-pin" transform="translate(${x} ${y + pin * unit}) scale(${unit})"><path d="M0 0C-4-8-11-13-11-21a11 11 0 1 1 22 0C11-13 4-8 0 0Z"/><circle cy="-21" r="4"/></g>`).join('');
            }
            // A name that the edge of the map or the credit would cut waits until the map is moved
            const credit = box.lastElementChild, edge = [credit.offsetLeft + credit.offsetWidth + 4, credit.offsetTop - 2], shown = new Map([...labels.querySelectorAll('[data-name]')].map(g => [g.dataset.name, g]));
            plan.names.forEach(item => {
                const g = shown.get(item.b.id); if (!g || item.b === chosen) return;
                const [x0, y0, x1, y1] = (unit <= item.secondFrom ? item.second : item.boxes)[0], x = (item.at[0] - view.x) / unit, y = (item.at[1] - view.y) / unit;
                g.style.display = x + x0 < 0 || x + x1 > width || y + y0 < 0 || y + y1 > height || (x + x0 < edge[0] && y + y1 > edge[1]) ? 'none' : '';
            });
        };
        const start = () => {
            // The chosen place and its neighbours, a filtered kind fitted & centered to its shapes, or the full opening view for "הכול"
            let [x, y] = chosen ? toGrid(chosen.at) : [-10, 0], w = chosen ? Math.max(560, 1.35 * width) : Math.max(1540, 1400 * width / height);
            if (!chosen && kind) {
                const items = onMap.filter(b => b.kind === kind);
                if (items.length) {
                    const [x0, y0, x1, y1] = boundsOf(items);
                    const padX = Math.min(72, width * 0.14), padY = Math.min(56, height * 0.14);
                    x = (x0 + x1) / 2; y = (y0 + y1) / 2;
                    w = Math.max(600, (x1 - x0) * width / Math.max(60, width - 2 * padX), (y1 - y0) * width / Math.max(60, height - 2 * padY));
                }
            }
            plan = null; opening = w / width; show({ x: x - w / 2, y: y - w * height / width / 2, width: w, height: w * height / width });
        };
        const zoom = (factor, x, y) => show({ x: view.x + x / width * view.width * (1 - factor), y: view.y + y / height * view.height * (1 - factor), width: view.width * factor, height: view.height * factor });
        new ResizeObserver(() => {
            const w = box.clientWidth, h = box.clientHeight; if (!w || !h || (w === width && h === height)) return;
            const before = view, share = width; width = w; height = h; plan = null;
            if (before) show({ ...before, width: before.width * w / share, height: before.width * h / share }); else start();
        }).observe(box);

        // One finger or the mouse moves the map, two fingers or the wheel zoom
        const fingers = new Map(); let moved = 0;
        const place = e => { const r = box.getBoundingClientRect(); return [(e.clientX - r.left) * width / r.width, (e.clientY - r.top) * height / r.height]; };
        svg.addEventListener('pointerdown', e => { if (!fingers.size) moved = 0; fingers.set(e.pointerId, place(e)); });
        svg.addEventListener('pointermove', e => {
            const before = fingers.get(e.pointerId); if (!before) return;
            const now = place(e), other = [...fingers].find(([id]) => id !== e.pointerId); fingers.set(e.pointerId, now);
            moved += Math.hypot(now[0] - before[0], now[1] - before[1]);
            if (moved > 6 && !svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId);
            if (other) { const [x, y] = other[1], apart = p => Math.max(20, Math.hypot(p[0] - x, p[1] - y)); zoom(apart(before) / apart(now), x, y); }
            else if (moved > 6) show({ ...view, x: view.x - (now[0] - before[0]) * view.width / width, y: view.y - (now[1] - before[1]) * view.height / height });
        });
        ['pointerup', 'pointercancel'].forEach(type => svg.addEventListener(type, e => fingers.delete(e.pointerId)));
        svg.addEventListener('pointerleave', e => { if (!svg.hasPointerCapture(e.pointerId)) fingers.delete(e.pointerId); });
        svg.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * .004), ...place(e)); }, { passive: false });
        svg.addEventListener('click', e => {
            const on = e.target.closest('[data-building]'), id = on && on.dataset.building;
            if (id && moved <= 6 && (!chosen || id !== chosen.id)) onPick(ALL.find(b => b.id === id));
        });
        box.showKind = next => { kind = next; svg.dataset.only = kind; if (width) start(); }; box.showKind(box.kind || '');
    }

    function mapBox(chosen, kind = '') {
        const box = el('div', 'campus-map'); box.kind = kind; box.showKind = next => { box.kind = next; }; box.append(el('p', 'campus-map-note', 'טוען מפה…'));
        shapes().then(data => drawMap(box, data, chosen, b => showBuilding(b)), () => { box.firstChild.textContent = 'המפה לא נטענה. אפשר לסגור ולפתוח שוב.'; });
        return box;
    }

    // ---- The window ----
    let modal = null, content = null, focusBefore = null, fromList = false, fullMap = null, // fullMap: the full map as it was left, while one of its buildings is shown
        search = '', kind = '';
    function close() { if (!modal) return; modal.classList.remove('active'); content.textContent = ''; fullMap = null; if (focusBefore && focusBefore.isConnected) focusBefore.focus(); }
    function openWindow() {
        if (!modal) {
            modal = el('div', 'modal-overlay'); modal.id = 'campus-map-modal'; modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'campus-map-title');
            content = el('div', 'modal-content campus-window'); modal.append(content); document.body.append(modal);
            modal.addEventListener('click', e => { if (e.target === modal) close(); });
            document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) { e.preventDefault(); e.stopImmediatePropagation(); goBack(); } }, true);
        }
        if (!isOpen()) focusBefore = document.activeElement;
        modal.classList.add('active');
    }
    const isOpen = () => Boolean(modal && modal.classList.contains('active'));
    function goBack() {
        if (!fullMap) { if (fromList) showList(); else close(); return; }
        const { parts, scrolled } = fullMap; fullMap = null; fromList = false; // the same map again: same place, zoom, search and list
        content.className = 'modal-content campus-window is-list'; content.replaceChildren(...parts);
        scrolled.forEach(([e, top, left]) => { e.scrollTop = top; e.scrollLeft = left; }); content.querySelector('h2').focus({ preventScroll: true });
    }
    function head(title, under) {
        const top = el('div', 'campus-head'), words = el('div'), h = el('h2', '', title), x = el('button', 'campus-close modal-close'); h.id = 'campus-map-title'; h.tabIndex = -1;
        x.type = 'button'; x.setAttribute('aria-label', 'סגור'); x.append(icon('cross')); x.onclick = close;
        words.append(h); if (under) words.append(under); top.append(words, x); return top;
    }
    const wide = (tag, name, text) => { const e = el(tag, 'campus-action'); e.append(icon(name), el('span', '', text)); return e; };

    // lesson: { course, room, time }, all optional
    function showBuilding(building, lesson) {
        fromList = isOpen(); if (fromList && content.classList.contains('is-list')) fullMap = { parts: [...content.childNodes], scrolled: [content, ...content.querySelectorAll('.campus-list, .campus-kinds')].map(e => [e, e.scrollTop, e.scrollLeft]) };
        openWindow();
        const faculty = el('p', `campus-faculty ${colorClass(building)}`, building.faculty);
        content.className = 'modal-content campus-window is-building' + (fullMap ? ' is-large' : ''); content.replaceChildren(head(building.name, faculty));
        if (fullMap) { // the arrow beside the X
            const back = el('button', 'campus-close campus-back modal-close'), x = content.querySelector('.campus-close'), buttons = el('div', 'campus-head-buttons'); back.type = 'button'; back.title = 'חזרה למפה'; back.setAttribute('aria-label', back.title);
            back.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 12h16M13 5l7 7-7 7"/></svg>'; back.onclick = goBack; x.replaceWith(buttons); buttons.append(back, x);
        }
        const about = lesson && [lesson.course, lesson.room && 'חדר ' + lesson.room, lesson.time].filter(Boolean);
        if (about && about.length) { const row = el('p', 'campus-lesson'); row.append(icon('place')); about.forEach((text, i) => { if (i) row.append(el('span', '', '•')); row.append(el('bdi', '', text)); }); content.append(row); }
        if (building.away) content.append(el('p', 'campus-away', building.away)); else content.append(mapBox(building));
        const go = wide('a', 'external', building.away ? 'הוראות הגעה בגוגל מפות' : 'הוראות הליכה בגוגל מפות'); go.classList.add('is-main');
        go.href = `https://www.google.com/maps/dir/?api=1&destination=${building.at.join(',')}${building.away ? '' : '&travelmode=walking'}`; go.target = '_blank'; go.rel = 'noopener noreferrer';
        const actions = el('div', 'campus-actions'); actions.append(go); content.append(actions);
        if (!fullMap) { const all = wide('button', 'map', 'כל המקומות בקמפוס'); all.type = 'button'; all.onclick = () => { showList(); }; actions.append(all); }
        content.scrollTop = 0; content.querySelector('h2').focus({ preventScroll: true });
    }

    function showList() {
        const returning = fromList; fromList = false; fullMap = null; if (!isOpen()) search = kind = ''; openWindow();
        content.className = 'modal-content campus-window is-list';
        const field = el('label', 'campus-search'), input = el('input'), list = el('div', 'campus-list'), kinds = el('div', 'campus-kinds'), map = mapBox(null, kind); field.append(icon('search'), input);
        input.type = 'search'; input.placeholder = 'חיפוש מקום או פקולטה'; input.setAttribute('aria-label', input.placeholder); input.value = returning ? search : ''; input.autocomplete = 'off';
        const order = b => b.away ? 1 : b.main ? 0 : 2 + KINDS.findIndex(k => k[0] === b.kind), sorted = [...ALL].sort((a, b) => order(a) - order(b) || (a.sign === 'stop' ? 1 : 0) - (b.sign === 'stop' ? 1 : 0) || a.short.localeCompare(b.short, 'he'));
        const fill = () => {
            search = input.value; const words = plain(search).split(' ').filter(Boolean);
            const fits = sorted.filter(b => { if (kind && b.kind !== kind) return false; const text = plain([b.name, b.short, b.faculty, ...b.places].join(' ')); return words.every(w => text.includes(w)); });
            list.replaceChildren(...fits.map(b => {
                const row = el('button', 'campus-row'), text = el('span', 'campus-row-text'); row.type = 'button'; row.dataset.building = b.id;
                const sub = listSubtitle(b);
                text.append(el('strong', '', b.name)); if (sub) text.append(el('small', '', sub));
                row.append(el('i', `campus-dot ${colorClass(b)}`), text, icon('left')); row.onclick = () => showBuilding(b); return row;
            }));
            if (!fits.length) list.append(el('p', 'campus-empty', 'לא נמצא מקום כזה. אפשר לחפש לפי שם המקום או הפקולטה.'));
        };
        kinds.setAttribute('role', 'group'); kinds.setAttribute('aria-label', 'מה להציג');
        kinds.append(...KINDS.map(([id, text]) => {
            const b = el('button', 'campus-kind', text); b.type = 'button'; b.dataset.kind = id; b.setAttribute('aria-pressed', String(id === kind));
            b.onclick = () => { kind = id; [...kinds.children].forEach(o => o.setAttribute('aria-pressed', String(o === b))); map.showKind(id); fill(); list.scrollTop = 0; b.scrollIntoView({ block: 'nearest', inline: 'center' }); }; return b;
        }));
        input.oninput = fill; fill();
        content.replaceChildren(head('מפת הקמפוס'), field, kinds, map, list);
        content.querySelector('h2').focus({ preventScroll: true });
    }

    // ---- The place on a class card ----
    function openFrom(line) {
        const found = find((line.querySelector('.room-text') || line).textContent); if (!found) return;
        const card = line.closest('.timetable-card'), read = s => { const e = card && card.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
        const title = card && card.querySelector('.timetable-card-title');
        showBuilding(found.building, { course: title ? title.firstChild.textContent.trim() : '', room: found.room, time: read('.timetable-card-time').split(' - ')[0] });
    }
    // Before the card's own click, which opens the course
    document.addEventListener('click', e => {
        const line = e.target.closest && e.target.closest('.opens-map'); if (!line) return;
        e.preventDefault(); e.stopPropagation(); openFrom(line);
    }, true);
    document.addEventListener('keydown', e => {
        if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.classList || !e.target.classList.contains('opens-map')) return;
        e.preventDefault(); e.stopPropagation(); openFrom(e.target);
    }, true);

    window.CampusMap = { find, open: showList, isOpen, goBack, close, BUILDINGS, MORE, listSubtitle };
})();

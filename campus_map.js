// The campus map: a tap on the place of a class shows which building and faculty it is, where it stands, and a link to directions.
// "מפת הקמפוס" in the timetable's "עוד" menu shows all the buildings. The shapes are in campus_map_data.js, loaded on the first opening.
// Every building here was checked on 2026-12-28 against the Technion's campus map or a page of the Technion, and against OpenStreetMap.
// Add a building only after such a check. A place that is not here stays plain text. Still unconfirmed, so left out on purpose:
// מרכז קרסו, ביולוגיה אגף חדש, מרכז להנ' חקלאית, סמינר ב 60. "טאוב" alone is left out too: there are two Taub buildings.
(function () {
    const CIVIL = 'הפקולטה להנדסה אזרחית וסביבתית', ELECTRICAL = 'הפקולטה להנדסת חשמל ומחשבים', DATA = 'הפקולטה למדעי הנתונים וההחלטות';
    // places: how the course lists and CheeseFork write it. osm: its name in OpenStreetMap, for scripts/build_campus_map.py.
    const BUILDINGS = [
        { id: 'ullmann', short: 'אולמן', name: 'בניין אולמן', faculty: 'מבנה לימוד משותף', color: 'gray', at: [32.77717, 35.02354], places: ['אולמן'], osm: 'בניין אולמן' },
        { id: 'rabin', short: 'רבין', name: 'בניין רבין', faculty: CIVIL, color: 'orange', at: [32.77909, 35.02226], places: ['הנדסה אזרחית רבין', 'רבין'], osm: 'בנין רבין - הנדסה אזרחית וסביבתית' },
        { id: 'borowitz', short: 'בורוביץ', name: 'בניין בורוביץ', faculty: CIVIL, color: 'orange', at: [32.77919, 35.02283], places: ['בורוביץ הנדסה אזרחית', 'בורוביץ'], osm: 'בנין בורוביץ' },
        { id: 'building-research', short: 'חקר הבנייה', name: 'המכון הלאומי לחקר הבנייה', faculty: CIVIL, color: 'orange', at: [32.77934, 35.02142], places: ['תחנה לחקר בניה', 'תחנה לחקר הבניה'], osm: 'המכון הלאומי לחקר הבנייה' },
        { id: 'meyer', short: 'מאייר', name: 'בניין מאייר', faculty: ELECTRICAL, color: 'purple', at: [32.77589, 35.02497], places: ['הנד. חשמל בלה מאייר', 'מאייר'], osm: 'בנין מאייר להנדסת חשמל' },
        { id: 'fishbach', short: 'פישבך', name: 'בניין פישבך', faculty: ELECTRICAL, color: 'purple', at: [32.77654, 35.02425], places: ['פישבך-חשמל', 'פישבך'], osm: 'בניין פישבך להנדסת חשמל' },
        { id: 'nano', short: 'ננו', name: 'המרכז לננו-אלקטרוניקה ע״ש זיסאפל', faculty: ELECTRICAL, color: 'purple', at: [32.77582, 35.02620], places: ['ננו-אלקטרוניקה'], osm: 'המרכז לננו-אלקטרוניקה ע"ש שרה ומשה זיסאפל' },
        { id: 'taub-cs', short: 'טאוב מדמ״ח', name: 'בניין טאוב למדעי המחשב', faculty: 'הפקולטה למדעי המחשב', color: 'sky', at: [32.77769, 35.02152], places: ['טאוב- מדמ"ח', 'טאוב מדעי המחשב'], osm: 'בניין טאוב למדעי המחשב' },
        { id: 'taub-humanities', short: 'טאוב הומניסטיים', name: 'בניין טאוב ללימודים הומניסטיים', faculty: 'המחלקה ללימודים הומניסטיים ואמנות', color: 'pink', at: [32.77740, 35.02500], places: ['טאוב-הומניסטים'], osm: 'לימודים הומניסטיים ואומנויות ע"ש טאוב' },
        { id: 'bloomfield', short: 'בלומפילד', name: 'בניין בלומפילד', faculty: DATA, color: 'green', at: [32.77403, 35.02423], places: ['בלומפילד - מדעי הנתונים', 'בלומפילד'], osm: 'בניין בלומפילד' },
        { id: 'cooper', short: 'קופר', name: 'בניין קופר', faculty: DATA, color: 'green', at: [32.77423, 35.02371], places: ['קופר- מדעי הנתונים', 'קופר'], osm: 'בניין קופר' },
        { id: 'lady-davis', short: 'ליידי דייוויס', name: 'בניין ליידי דייוויס', faculty: 'הפקולטות להנדסת מכונות ולאווירונוטיקה וחלל', color: 'red', at: [32.77446, 35.02234], places: ['ליידי דייוס - אווירונוטיקה', 'ליידי דייוס - מכונות', 'ליידי דייוס', 'ליידי דיוויס', 'ליידי דייוויס'], osm: 'בניין ליידי דייויס' },
        { id: 'kahn', short: 'קאהן', name: 'בניין דן קאהן', faculty: 'הפקולטה להנדסת מכונות', color: 'red', at: [32.77472, 35.02266], places: ['דן קאהן- מכונות', 'דן קאהן', 'קאהן'], osm: 'בניין קאהן' },
        { id: 'aerospace', short: 'אווירונוטיקה', name: 'בניין הנדסת אווירונוטיקה וחלל', faculty: 'הפקולטה להנדסת אווירונוטיקה וחלל', color: 'sky', at: [32.77426, 35.02133], places: ["הנ' אוירונאוטית"], osm: 'בניין הנדסת אווירונוטיקה וחלל' },
        { id: 'chemical', short: 'הנ׳ כימית', name: 'בניין הנדסה כימית', faculty: 'הפקולטה להנדסה כימית', color: 'orange', at: [32.77800, 35.02727], places: ['הנדסה כימית'], osm: 'בניין הנדסה כימית' },
        { id: 'food', short: 'מזון', name: 'בניין הנדסת ביוטכנולוגיה ומזון', faculty: 'הפקולטה להנדסת ביוטכנולוגיה ומזון', color: 'green', at: [32.77782, 35.02678], places: ["הנ' מזון וביוטכנולוג", "הנ' מזון וביוטכנולוגיה"], osm: 'בניין הנדסת ביוטכנולוגיה ומזון' },
        { id: 'physics', short: 'פיזיקה', name: 'מכלול לידוב לפיזיקה', faculty: 'הפקולטה לפיזיקה', color: 'sky', at: [32.77669, 35.02494], places: ['פיזיקה'], osm: 'הפקולטה לפיסיקה על שם לידוב' },
        { id: 'chemistry', short: 'כימיה', name: 'בניין כימיה ע״ש שוליך', faculty: 'הפקולטה לכימיה', color: 'yellow', at: [32.77762, 35.02579], places: ['כימיה'], osm: 'בניין כימיה' },
        { id: 'segoe', short: 'סגו', name: 'בניין סגו', faculty: 'הפקולטה לארכיטקטורה ובינוי ערים', color: 'pink', at: [32.77816, 35.02281], places: ['סגו'], osm: 'בנין סגו - ארכיטקטורה' },
        { id: 'amado', short: 'אמאדו', name: 'בניין אמאדו', faculty: 'הפקולטה למתמטיקה', color: 'purple', at: [32.77793, 35.02316], places: ['אמדו', 'אמאדו'], osm: 'בניין אמאדו למתמטיקה' },
        { id: 'maydan', short: 'מידן', name: 'בניין מידן', faculty: 'הפקולטה למדע והנדסה של חומרים', color: 'red', at: [32.77528, 35.02545], places: ['מידן-חומרים', 'הנדסת חומרים על שם מידן', 'מידן'], osm: 'הפקולטה להנדסת חומרים' },
        { id: 'biomedical', short: 'ביו-רפואה', name: 'בניין הנדסה ביו-רפואית', faculty: 'הפקולטה להנדסה ביו-רפואית', color: 'pink', at: [32.77520, 35.02637], places: ["מכון להנ' ביו רפואה"], osm: 'בניין הנדסה ביו רפואית' },
        { id: 'sherman', short: 'שרמן', name: 'מרכז שרמן לחינוך', faculty: 'הפקולטה לחינוך למדע וטכנולוגיה', color: 'purple', at: [32.77661, 35.02693], places: ['שרמן - חינוך למדע וטכנולוגיה', 'שרמן'], osm: 'הפקולטה לחינוך למדע וטכנולוגיה' },
        { id: 'emerson', short: 'אמרסון', name: 'בניין אמרסון למדעי החיים', faculty: 'הפקולטה לביולוגיה', color: 'green', at: [32.77705, 35.02712], places: ['אמרסון'], osm: 'בניין מדעי החיים' },
        { id: 'student-house', short: 'בית הסטודנט', name: 'בית הסטודנט ע״ש זילוני', faculty: 'אגודת הסטודנטים', color: 'gray', at: [32.77619, 35.02270], places: ['אולם קולנוע בית הסטודנט', 'בית הסטודנט'], osm: 'בית הסטודנט ע"ש זילוני' },
        { id: 'churchill', short: 'צ׳רצ׳יל', name: 'אודיטוריום צ׳רצ׳יל', faculty: 'אולם משותף', color: 'gray', at: [32.77660, 35.02163], places: ["בית צ'רצ'יל", "צ'רצ'יל"], osm: 'אודיטוריום צ\'רצ\'יל' },
        // Medicine is on another campus, so it has directions but no spot on the map
        { id: 'medicine', short: 'רפואה', name: 'הפקולטה לרפואה ע״ש רפפורט', faculty: 'הפקולטה לרפואה', color: 'pink', at: [32.83432, 34.98376], places: ['רפפורט-רפואה', 'רפפורט'], away: 'הבניין לא נמצא בקמפוס הראשי, אלא ליד בית החולים רמב״ם.' }
    ];

    const el = (tag, className, text) => { const e = document.createElement(tag); if (className) e.className = className; if (text) e.textContent = text; return e; };
    const icon = name => { const e = el('span', 'campus-icon'); e.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`; return e; };

    // ---- Which building is it? ----
    const plain = text => String(text || '').replace(/["'״׳`]/g, '').replace(/[-–־.,]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^בניי?ן /, '');
    const PLACES = BUILDINGS.flatMap(b => b.places.map(place => [plain(place), b])).sort((a, b) => b[0].length - a[0].length);
    // The name has to be at the start, and only a room number, or nothing, may follow it: "כימיה 3", not "כימיה פיזיקלית"
    function find(place) {
        const text = plain(place);
        for (const [name, building] of PLACES) {
            if (text !== name && !text.startsWith(name + ' ')) continue;
            const room = text.slice(name.length).trim().replace(/^(חדר|אולם|כיתה) /, '');
            if (!room || /^[\dא-תA-Za-z]{0,2}\d+[א-תA-Za-z]?$/.test(room)) return { building, room };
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
    const CAMPUS = { x: -930, y: -690, width: 1920, height: 1440 };
    const MIN_WIDTH = 300; // half metres across, at the closest zoom

    // Draws the map in "box". With "chosen", it starts around that building; otherwise it shows the whole campus. onPick is called with a tapped building.
    function drawMap(box, data, chosen, onPick) {
        const colorOf = b => `campus-color-${b.color}`, shown = BUILDINGS.filter(b => data.buildings[b.id]);
        box.innerHTML = `<svg class="campus-map-svg" role="img" aria-label="${chosen ? 'מפה: ' + chosen.name.replace(/"/g, '&quot;') : 'מפת קמפוס הטכניון'}">
            <path class="campus-garden" d="${data.gardens}"/><path class="campus-path" d="${data.paths}"/><path class="campus-road" d="${data.roads}"/><path class="campus-other" d="${data.other}"/>
            ${shown.map(b => `<path class="campus-building ${colorOf(b)}${b === chosen ? ' is-chosen' : ''}" data-building="${b.id}" d="${data.buildings[b.id]}"/>`).join('')}<g class="campus-labels"></g></svg>
            <a class="campus-credit" dir="ltr" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>`;
        const svg = box.firstElementChild, labels = svg.querySelector('.campus-labels'), pen = document.createElement('canvas').getContext('2d');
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
        // Names keep their size at every zoom. One that would cover another waits until there is room.
        const nameThem = () => {
            const unit = view.width / width, taken = [], parts = [];
            const order = chosen ? [chosen, ...shown.filter(b => b !== chosen)] : shown;
            if (chosen) { const [x, y] = toGrid(chosen.at).map((v, i) => (v - (i ? view.y : view.x)) / unit); taken.push([x - 13, y - 34, x + 13, y + 2]); }
            order.forEach(b => {
                const main = b === chosen, size = main ? 15 : width < 600 ? 11.5 : 13; pen.font = `700 ${size}px ${family}`;
                const w = pen.measureText(b.short).width + 6, h = size + 4, [x, y] = toGrid(b.at).map((v, i) => (v - (i ? view.y : view.x)) / unit);
                const places = main ? [[0, 14]] : [[0, 0], [0, 13], [0, -13], [18, 8], [-18, 8], [18, -8], [-18, -8]];
                const spot = places.map(([dx, dy]) => [x + dx - w / 2, y + dy - h / 2, x + dx + w / 2, y + dy + h / 2])
                    .find(r => r[0] > 2 && r[1] > 2 && r[2] < width - 2 && r[3] < height - 16 && taken.every(t => r[2] < t[0] || r[0] > t[2] || r[3] < t[1] || r[1] > t[3]));
                if (!spot) return; taken.push(spot);
                parts.push(`<text class="${main ? 'is-chosen' : ''}" x="${view.x + (spot[0] + spot[2]) / 2 * unit}" y="${view.y + ((spot[1] + spot[3]) / 2 + size * .35) * unit}" font-size="${size * unit}" stroke-width="${3 * unit}">${b.short}</text>`);
            });
            if (chosen) { const [x, y] = toGrid(chosen.at); parts.push(`<g class="campus-pin" transform="translate(${x} ${y}) scale(${unit})"><path d="M0 0C-4-8-11-13-11-21a11 11 0 1 1 22 0C11-13 4-8 0 0Z"/><circle cy="-21" r="4"/></g>`); }
            labels.innerHTML = parts.join('');
        };
        const start = () => {
            // All the buildings, or the chosen one and its neighbours
            const [x, y] = chosen ? toGrid(chosen.at) : [-10, 0], w = chosen ? Math.max(560, 1.35 * width) : Math.max(1500, 1340 * width / height);
            show({ x: x - w / 2, y: y - w * height / width / 2, width: w, height: w * height / width });
        };
        const zoom = (factor, x, y) => show({ x: view.x + x / width * view.width * (1 - factor), y: view.y + y / height * view.height * (1 - factor), width: view.width * factor, height: view.height * factor });
        new ResizeObserver(() => {
            const w = box.clientWidth, h = box.clientHeight; if (!w || !h || (w === width && h === height)) return;
            const before = view, share = width; width = w; height = h;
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
            const id = e.target.dataset && e.target.dataset.building;
            if (id && moved <= 6 && (!chosen || id !== chosen.id)) onPick(BUILDINGS.find(b => b.id === id));
        });
    }

    function mapBox(chosen) {
        const box = el('div', 'campus-map'); box.append(el('p', 'campus-map-note', 'טוען מפה…'));
        shapes().then(data => drawMap(box, data, chosen, b => showBuilding(b)), () => { box.firstChild.textContent = 'המפה לא נטענה. אפשר לסגור ולפתוח שוב.'; });
        return box;
    }

    // ---- The window ----
    let modal = null, content = null, focusBefore = null, fromList = false, search = '';
    function close() { if (!modal) return; modal.classList.remove('active'); content.textContent = ''; if (focusBefore && focusBefore.isConnected) focusBefore.focus(); }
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
    function goBack() { if (fromList) showList(); else close(); }
    function head(title, under) {
        const top = el('div', 'campus-head'), words = el('div'), h = el('h2', '', title), x = el('button', 'campus-close modal-close'); h.id = 'campus-map-title';
        x.type = 'button'; x.setAttribute('aria-label', 'סגור'); x.append(icon('cross')); x.onclick = close;
        words.append(h); if (under) words.append(under); top.append(words, x); return top;
    }
    const wide = (tag, name, text) => { const e = el(tag, 'campus-action'); e.append(icon(name), el('span', '', text)); return e; };

    // lesson: { course, room, time }, all optional
    function showBuilding(building, lesson) {
        fromList = isOpen(); openWindow();
        const faculty = el('p', `campus-faculty campus-color-${building.color}`, building.faculty);
        content.className = 'modal-content campus-window is-building'; content.replaceChildren(head(building.name, faculty));
        const about = lesson && [lesson.course, lesson.room && 'חדר ' + lesson.room, lesson.time].filter(Boolean);
        if (about && about.length) { const row = el('p', 'campus-lesson'); row.append(icon('place')); about.forEach((text, i) => { if (i) row.append(el('span', '', '•')); row.append(el('bdi', '', text)); }); content.append(row); }
        if (building.away) content.append(el('p', 'campus-away', building.away)); else content.append(mapBox(building));
        const go = wide('a', 'external', building.away ? 'הוראות הגעה בגוגל מפות' : 'הוראות הליכה בגוגל מפות'); go.classList.add('is-main');
        go.href = `https://www.google.com/maps/dir/?api=1&destination=${building.at.join(',')}${building.away ? '' : '&travelmode=walking'}`; go.target = '_blank'; go.rel = 'noopener noreferrer';
        const all = wide('button', 'map', 'כל הבניינים בקמפוס'); all.type = 'button'; all.onclick = () => { showList(); };
        const actions = el('div', 'campus-actions'); actions.append(go, all); content.append(actions);
        content.scrollTop = 0; content.querySelector('.campus-close').focus({ preventScroll: true });
    }

    function showList() {
        const returning = fromList; fromList = false; if (!isOpen()) search = ''; openWindow();
        content.className = 'modal-content campus-window is-list';
        const field = el('label', 'campus-search'), input = el('input'), list = el('div', 'campus-list'); field.append(icon('search'), input);
        input.type = 'search'; input.placeholder = 'חיפוש בניין או פקולטה'; input.setAttribute('aria-label', input.placeholder); input.value = returning ? search : ''; input.autocomplete = 'off';
        const sorted = [...BUILDINGS].sort((a, b) => (a.away ? 1 : 0) - (b.away ? 1 : 0) || a.short.localeCompare(b.short, 'he'));
        const fill = () => {
            search = input.value; const words = plain(search).split(' ').filter(Boolean);
            const fits = sorted.filter(b => { const text = plain([b.name, b.short, b.faculty, ...b.places].join(' ')); return words.every(w => text.includes(w)); });
            list.replaceChildren(...fits.map(b => {
                const row = el('button', 'campus-row'), text = el('span', 'campus-row-text'); row.type = 'button'; row.dataset.building = b.id;
                text.append(el('strong', '', b.name), el('small', '', b.faculty)); row.append(el('i', `campus-dot campus-color-${b.color}`), text, icon('left')); row.onclick = () => showBuilding(b); return row;
            }));
            if (!fits.length) list.append(el('p', 'campus-empty', 'לא נמצא בניין כזה. אפשר לחפש לפי שם הבניין או הפקולטה.'));
        };
        input.oninput = fill; fill();
        content.replaceChildren(head('מפת הקמפוס'), field, mapBox(null), list);
        content.querySelector('.campus-close').focus({ preventScroll: true });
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

    window.CampusMap = { find, open: showList, isOpen, goBack, close, BUILDINGS };
})();

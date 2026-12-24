// Every icon that the app asks for is in the list at the top of index.html, the maker of the Solar icons is credited,
// and icons.js shows listed emoji as icons on the page without touching what the student types or the release notes.
const fs = require('fs'), path = require('path'), assert = require('assert'), { chromium } = require('playwright');
const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'), html = read('index.html');
const { ICONS, SIGNS } = require('../icons.js');
const scripts = fs.readdirSync(root).filter(f => f.endsWith('.js')).map(read).join('\n');
const listed = [...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map(m => m[1]);
const used = [...(html + scripts).matchAll(/<use href="#i-([\w-]+)"/g), ...scripts.matchAll(/uiIcon\('([\w-]+)'/g)].map(m => m[1]).concat(Object.keys(ICONS), Object.values(SIGNS));
assert(used.length > 80, 'the icons were not found'); assert.equal(new Set(listed).size, listed.length, 'an icon is listed twice');
used.forEach(name => assert(name === 'name' || listed.includes(name), 'missing icon: ' + name));
listed.forEach(name => assert(used.includes(name), 'unused icon: ' + name));
const emoji = Object.values(ICONS).join(' ').split(' '); assert.equal(new Set(emoji).size, emoji.length, 'an emoji has two icons');
assert(html.includes('480 Design') && html.includes('https://creativecommons.org/licenses/by/4.0/'), 'the credit is missing');

(async () => {
    const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
    try {
        const page = await browser.newPage();
        await page.setContent(`<body><b id="a">⚠️ שימו לב</b><b id="lone">🗑️</b><b id="party">🦉 סיימת 👩‍💻</b><button id="add">+ הוסף</button><button id="x">×</button><b id="math">3 × 2</b><b id="grade">+5</b><b id="dot">🟢 פעיל</b>
            <b id="typed" contenteditable="true">📅 שלי</b><ul id="notes" data-keep-emoji><li>📅 גרסה</li></ul>
            <select><option id="row" value="x">🔒 נעול</option><option id="plain">🔒 נעול</option><option id="only" value="🏃">🏃</option></select></body>`);
        await page.addScriptTag({ content: read('icons.js') });
        const got = await page.evaluate(async () => {
            const $ = id => document.getElementById(id), seen = {}, icons = id => [...$(id).querySelectorAll('use')].map(u => u.getAttribute('href')).join();
            for (const id of ['a', 'lone', 'party', 'dot', 'add', 'x', 'math', 'grade', 'typed', 'notes', 'row', 'plain', 'only']) seen[id] = [icons(id), $(id).textContent];
            seen.dots = $('dot').querySelectorAll('.ico-dot').length;
            $('a').textContent = '⏳ טוען'; $('lone').innerHTML = '<i>📌</i>'; $('party').firstChild.data = '🔍 חיפוש';
            await new Promise(r => setTimeout(r));
            return { ...seen, later: ['a', 'lone', 'party'].map(icons) };
        });
        assert.deepEqual(got.a, ['#i-warning', ' שימו לב']); assert.equal(got.lone[0], '#i-trash');
        assert.deepEqual(got.party, ['', '🦉 סיימת 👩‍💻'], 'unlisted emoji stay');
        assert.deepEqual([got.dot[0], got.dot[1], got.dots], ['', ' פעיל', 1]);
        assert.deepEqual([got.add, got.x], [['#i-plus', ' הוסף'], ['#i-cross', '']]);
        assert.deepEqual([got.math[1], got.grade[1]], ['3 × 2', '+5'], 'signs in ordinary text stay');
        assert.equal(got.typed[1], '📅 שלי', 'text being edited must not change'); assert.equal(got.notes[1], '📅 גרסה');
        assert.deepEqual([got.row[1], got.plain[1], got.only[1]], ['נעול', '🔒 נעול', '🏃'], 'a row whose text is its value must not change');
        assert.deepEqual(got.later, ['#i-waiting', '#i-pin', '#i-search'], 'later changes are converted too');
        console.log(`✓ ${listed.length} icons listed, all used and credited; emoji on the page become icons`);
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });

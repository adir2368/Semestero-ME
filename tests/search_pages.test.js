// The pages for search engines and AI chats: written from the app's own data, up to date, linked to each other, and without promises that aren't true.
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const { build, averageOf, neededFor, PAGES, COURSES } = require('../scripts/build_search_pages.js');
const SITE = 'https://semestero.me/Semestero-ME/';

for (const [file, text] of Object.entries(build())) assert.equal(read(file), text.replace(/\r\n/g, '\n'), file + ' is old. Run: node scripts/build_search_pages.js');

const titles = new Set(), index = read('index.html'), sitemap = read('sitemap.xml');
for (const { file, title, description } of PAGES) {
    const html = read(file);
    titles.add(title); assert(description.length <= 165, file + ': the description is too long for a search result');
    assert(html.includes(`<link rel="canonical" href="${SITE}${file}">`), file + ' must name itself as the address to show');
    assert(sitemap.includes(`<loc>${SITE}${file}</loc>`) && index.includes(SITE + file), file + ' must be in the sitemap and linked from the app');
    assert.equal(html.match(/<h1/g).length, 1, file + ' needs one main heading');
    assert(/מכונות/.test(html.replace(/<footer[\s\S]*/, '')), file + ' must say for whom the app is');
    JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    for (const [, link] of html.matchAll(/(?:href|src)="([^"#]+)"/g)) if (!/^https?:/.test(link)) assert(fs.existsSync(path.join(ROOT, link.split('?')[0])), `${file} links to ${link}, which doesn't exist`);
    assert(!/undefined|NaN|\[object/.test(html), file + ' has a hole in it');
}
assert.equal(titles.size, PAGES.length, 'Two pages have the same title');
JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(index)[1]);
for (const f of ['index.html', 'guide.html', 'llms.txt']) assert(!/operatingSystem[^\n]*iOS|iOS PWA|אייפון \(PWA\)/.test(read(f)), f + ' promises an iPhone app');

// The average
const near = (a, b) => assert(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const row = (credits, grade, passOnly = false) => ({ credits, grade, passOnly });
const now = averageOf([row(5, 90), row(2.5, 75), row(3, null, true), row(4, null), row(0, 100)]);
near(now.average, 85); assert.equal(now.graded, 7.5); assert.equal(now.credits, 10.5);
near(averageOf([row(5, 90)], { average: 80, credits: 15 }).average, 82.5);
assert.equal(averageOf([]).average, null); near(averageOf([row(3, 0), row(3, 100)]).average, 50);
near(neededFor(averageOf([row(10, 80)]), 85, 10), 90);

// The compulsory courses add up to the faculty's 107 credits: these, the shorter physics courses and 3 credits of English, without the yearly project
const compulsory = COURSES.filter(c => !['114071', '114075', '034379', '034380', '034382', '034383'].includes(c.code)).reduce((sum, c) => sum + c.credits, 0);
assert.equal(compulsory + 3, 107);
console.log('Search pages: ' + PAGES.length + ' pages are up to date and correct.');

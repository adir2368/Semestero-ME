// Every icon that the app asks for is in the list at the top of index.html, and the maker of the Solar icons is credited.
const fs = require('fs'), path = require('path'), assert = require('assert');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), html = read('index.html'), app = read('app.js');
const listed = [...html.matchAll(/<symbol id="i-([\w-]+)"/g)].map(m => m[1]);
const used = [...html.matchAll(/<use href="#i-([\w-]+)"/g), ...app.matchAll(/uiIcon\('([\w-]+)'/g)].map(m => m[1]);
assert(used.length > 30, 'the icons were not found'); assert.equal(new Set(listed).size, listed.length, 'an icon is listed twice');
used.forEach(name => assert(name === 'name' || listed.includes(name), 'missing icon: ' + name));
listed.forEach(name => assert(used.includes(name), 'unused icon: ' + name));
assert(html.includes('480 Design') && html.includes('https://creativecommons.org/licenses/by/4.0/'), 'the credit is missing');
console.log(`✓ ${listed.length} icons listed, all of them used and credited`);

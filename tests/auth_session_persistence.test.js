const { PASSWORD: TEST_OWNER_PASSWORD } = require('./helpers/owner_login.js');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

// Mock browser environment
global.window = global;
global.localStorage = {
    _data: {},
    getItem(k) { return this._data[k] !== undefined ? this._data[k] : null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; }
};
global.sessionStorage = {
    _data: {},
    getItem(k) { return this._data[k] !== undefined ? this._data[k] : null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; },
    clear() { this._data = {}; }
};
global.document = {
    getElementById(id) { return null; },
    querySelectorAll(s) { return []; }
};

// Load preloaded_user_state.js
require('../preloaded_user_state.js');

// Verify window.PRELOADED_USER_STATE loaded
assert(global.window.PRELOADED_USER_STATE, 'PRELOADED_USER_STATE must be attached to window');
assert.deepStrictEqual(Object.keys(global.window.PRELOADED_USER_STATE), [], 'No student data may ship with the app');

// Load auth_sync.js
require('../auth_sync.js');
const AuthSync = global.window.AuthSync;
assert(AuthSync, 'AuthSync must be attached to window');

(async () => {
    console.log('Testing AuthSync Session Persistence, Zero-Default Guest & Cryptographic Proof Shield...');

    // Test 1a: Unverified ast_logged_in_user = 'adir_moshe' (legacy APK auto-login) MUST be evicted to 'guest'
    localStorage.clear();
    localStorage.setItem('ast_logged_in_user', 'adir_moshe');
    localStorage.setItem('ast_is_developer_device', 'true');
    AuthSync.init();

    assert.strictEqual(localStorage.getItem('ast_logged_in_user'), 'guest', 'Unverified adir_moshe session must be evicted to guest');
    assert.strictEqual(localStorage.getItem('ast_is_developer_device'), null, 'Unverified developer flag must be stripped');
    assert.strictEqual(AuthSync.isLoggedIn(), false, 'Unverified user must not be logged in');
    assert.strictEqual(AuthSync.isAdirActive(), false, 'Unverified user must not be Adir');
    console.log('✓ Test 1a Passed: Unverified adir_moshe session retroactively evicted to guest');

    // Test 1b: Password-verified adir_moshe session MUST persist across refresh (AuthSync.init())
    localStorage.clear();
    const loginOk = await AuthSync.loginWithPassword('adir_moshe', TEST_OWNER_PASSWORD);
    assert.strictEqual(loginOk, true, 'Password login for adir_moshe must succeed');
    assert(localStorage.getItem('ast_auth_verified_v3'), 'Cryptographic session proof must be issued');

    AuthSync.init(); // Simulate page refresh
    assert.strictEqual(localStorage.getItem('ast_logged_in_user'), 'adir_moshe', 'Verified session must remain adir_moshe on refresh');
    assert.strictEqual(localStorage.getItem('ast_is_developer_device'), 'true', 'ast_is_developer_device must remain true');
    assert.strictEqual(AuthSync.isLoggedIn(), true, 'isLoggedIn() must be true');
    assert.strictEqual(AuthSync.isAdirActive(), true, 'isAdirActive() must be true');
    console.log('✓ Test 1b Passed: Verified adir_moshe session preserved on refresh without demotion');

    // Test 2: Clean visitor starts as guest and is NOT adir_moshe
    localStorage.clear();
    AuthSync.init();
    assert.strictEqual(localStorage.getItem('ast_logged_in_user'), 'guest', 'Clean visitor must be guest');
    assert.strictEqual(AuthSync.isLoggedIn(), false, 'Guest is not logged in');
    assert.strictEqual(AuthSync.isAdirActive(), false, 'Guest is not Adir');
    console.log('✓ Test 2 Passed: Clean visitor defaults to guest safely');

    // Test 3: A strong student's or guest's own data must never be deleted on load
    localStorage.clear();
    AuthSync.init();
    const own = {
        completedCourses: 12, gpa: 90, credits: 45,
        courses: { '234128': { code: '234128', semester: 1, grade: 95, status: 'mastered' }, '114051': { code: '114051', semester: 1, grade: 100, status: 'mastered' } },
        degreePlan: [{ semester: 1, courses: [{ code: '02340128' }] }]
    };
    localStorage.setItem('ast_user_state_guest', JSON.stringify(own));
    const guestLoaded = AuthSync.loadActiveUserState();
    assert(guestLoaded && guestLoaded.courses['234128'].grade === 95 && guestLoaded.degreePlan.length === 1, 'Own data must load unchanged');
    assert(localStorage.getItem('ast_user_state_guest'), 'Own data must stay saved');
    console.log('✓ Test 3 Passed: Python in semester 1 and a high average no longer erase saved data');

    // Test 4: loginWithPassword identifier supports adir.moshe@campus.technion.ac.il
    localStorage.clear();
    const emailLoginOk = await AuthSync.loginWithPassword('adir.moshe@campus.technion.ac.il', TEST_OWNER_PASSWORD);
    assert.strictEqual(emailLoginOk, true, 'Email login must succeed');
    assert.strictEqual(localStorage.getItem('ast_logged_in_user'), 'adir_moshe', 'Must log in as adir_moshe with adir.moshe@campus.technion.ac.il');
    assert.strictEqual(AuthSync.isAdirActive(), true, 'Must be active Adir');
    assert.strictEqual(localStorage.getItem('ast_is_developer_device'), 'true', 'Must set developer device flag');
    console.log('✓ Test 4 Passed: adir.moshe@campus.technion.ac.il recognized as Adir developer identifier');

    // Test 5: an empty state must never overwrite the owner's cloud copy, and nothing is invented in its place
    let stateReplaced = false;
    AuthSync.saveActiveUserState = function(s) {
        stateReplaced = true;
    };
    await AuthSync.syncToCloud({ gpa: 0, courses: {} });
    assert.strictEqual(stateReplaced, false, 'A blocked sync must leave local data alone');
    console.log('✓ Test 5 Passed: syncToCloud blocks an empty state');

    console.log('\n🎉 ALL AUTH & PERSISTENCE TESTS PASSED FLAWLESSLY!');
})().catch(err => {
    console.error(err);
    process.exit(1);
});

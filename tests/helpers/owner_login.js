// Lets tests exercise logging in without the internet or the real password.
// When a test loads auth_sync.js with require() and has not set up its own window.supabase, a small fake server answers.
// Browser tests talk to the real server, so they read the password from an environment variable instead.
const Module = require('module');
const PASSWORD = 'throwaway-test-password';
let n = 0;
const fakeServer = {
    async rpc(fn, args) {
        const now = new Date().toISOString();
        const answers = {
            sem_login: () => (args.p_ident === 'adir_moshe' && args.p_password === PASSWORD)
                ? { token: 'a'.repeat(64), user_id: 'adir_moshe', user_name: 'Owner', user_email: '', state_json: {}, updated_at: now } : { error: 'invalid' },
            sem_register: () => ({ token: 'b'.repeat(64), user_id: 'student_test' + (++n), user_name: args.p_name, user_email: args.p_email, updated_at: now }),
            sem_load: () => ({ missing: true }), sem_save: () => ({ updated_at: now })
        };
        return { data: answers[fn] ? answers[fn]() : { ok: true }, error: null };
    }
};
const loadJs = Module._extensions['.js'];
Module._extensions['.js'] = (module, filename) => {
    if (/[\\/]auth_sync\.js$/.test(filename) && !global.window.supabase) global.window.supabase = { createClient: () => fakeServer };
    loadJs(module, filename);
    if (/[\\/]auth_sync\.js$/.test(filename)) global.window.AuthSync.initSupabaseFromStorage();
};
module.exports = { PASSWORD, REAL_PASSWORD: process.env.SEMESTERO_OWNER_PASSWORD || '' };

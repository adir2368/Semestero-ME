// Atlas ME - Single-User Authentication & Supabase Cloud Sync Engine

(function(window) {
    'use strict';

    const SESSION_USER_KEY = 'ast_logged_in_user';
    const SESSION_PROOF_KEY = 'ast_auth_verified_v3';
    const DEVICE_NONCE_KEY = 'ast_device_auth_nonce_v3';
    const LEGACY_SAVE_KEY = 'academic_skill_tree_save';
    const SUPABASE_CONFIG_KEY = 'ast_supabase_config';

    // Atlas ME Global Supabase Cloud Configuration
    const DEFAULT_SUPABASE_URL = 'https://asxpbepuvhbafsjlogag.supabase.co';
    const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_BdrsUJFsNOGssCY7Gv7eNQ_UXkm2zFy';

    // Cryptographic SHA-256 Auth Salt & Salted Digests (Zero Plaintext Master Passwords)
    const AUTH_SALT = 'semestero_me_auth_salt_v3:';
    const MASTER_PASSWORD_HASHES = [
        '9fde76d07323ae5ceef210c0bab19469c2100b9d7dc994fe745b9bef54857623'
    ];
    const QA_PASSWORD_HASH = '3ed7eda9992687623a8d0074090bf22cd88be50e3f20eba5b086b1e634ff97ed';

    // #1 Stored XSS Protection: Escape HTML entities and strip active vector tokens
    function escapeAuthHtml(str) {
        if (typeof window !== 'undefined' && window.__semesteroUtils && window.__semesteroUtils.escapeHtml) {
            return window.__semesteroUtils.escapeHtml(str);
        }
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sanitizeAvatarSymbol(raw) {
        const cleaned = String(raw || '')
            .replace(/<[^>]*>/g, '')
            .replace(/[<>"'\\]/g, '')
            .replace(/\b(script|onload|onerror|javascript)\b/gi, '')
            .trim();
        if (!cleaned) return '🎓';
        return Array.from(cleaned).slice(0, 8).join('');
    }

    // #15 PostgREST Filter / Wildcard Injection Protection
    function sanitizePostgrestLiteral(input) {
        const raw = String(input || '').trim();
        if (!raw) return '';
        const cleaned = raw
            .replace(/[%,()*\\'"`;{}\r\n]/g, '')
            .trim();
        return cleaned;
    }

    // #11 Brute-Force Exponential Backoff Lockout (5 free attempts -> 15s, 30s, 60s... up to 15m)
    const AUTH_LOCKOUT_STORAGE_KEY = 'ast_auth_lockout_state_v1';
    const MAX_FREE_AUTH_ATTEMPTS = 5;
    let inMemoryLockoutState = { failedCount: 0, lockoutUntil: 0 };

    function readLockoutState() {
        try {
            const raw = localStorage.getItem(AUTH_LOCKOUT_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    inMemoryLockoutState = {
                        failedCount: Math.max(0, Number(parsed.failedCount) || 0),
                        lockoutUntil: Math.max(0, Number(parsed.lockoutUntil) || 0)
                    };
                }
            }
        } catch (e) {}
        return inMemoryLockoutState;
    }

    function writeLockoutState(nextState) {
        inMemoryLockoutState = {
            failedCount: Math.max(0, Number(nextState.failedCount) || 0),
            lockoutUntil: Math.max(0, Number(nextState.lockoutUntil) || 0)
        };
        try {
            localStorage.setItem(AUTH_LOCKOUT_STORAGE_KEY, JSON.stringify(inMemoryLockoutState));
        } catch (e) {}
        return inMemoryLockoutState;
    }

    function checkAuthRateLimit() {
        const st = readLockoutState();
        const now = Date.now();
        if (st.lockoutUntil > now) {
            return {
                allowed: false,
                remainingSec: Math.ceil((st.lockoutUntil - now) / 1000),
                failedCount: st.failedCount
            };
        }
        return { allowed: true, remainingSec: 0, failedCount: st.failedCount };
    }

    function recordAuthFailure() {
        const prev = readLockoutState();
        const nextCount = prev.failedCount + 1;
        let nextUntil = prev.lockoutUntil;
        if (nextCount >= MAX_FREE_AUTH_ATTEMPTS) {
            const penaltyMs = Math.min(
                15 * 60 * 1000,
                15000 * Math.pow(2, nextCount - MAX_FREE_AUTH_ATTEMPTS)
            );
            nextUntil = Date.now() + penaltyMs;
        }
        return writeLockoutState({ failedCount: nextCount, lockoutUntil: nextUntil });
    }

    function clearAuthFailures() {
        return writeLockoutState({ failedCount: 0, lockoutUntil: 0 });
    }

    // Synchronous Pure-JS UTF-8 SHA-256 (works identically across HTTPS, HTTP, file://, Capacitor, and Node.js)
    function sha256Hex(input) {
        const str = String(input || '');
        const bytes = [];
        for (let i = 0; i < str.length; i++) {
            let code = str.charCodeAt(i);
            if (code < 0x80) {
                bytes.push(code);
            } else if (code < 0x800) {
                bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
            } else if (code < 0xd800 || code >= 0xe000) {
                bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
            } else {
                i++;
                code = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
                bytes.push(
                    0xf0 | (code >> 18),
                    0x80 | ((code >> 12) & 0x3f),
                    0x80 | ((code >> 6) & 0x3f),
                    0x80 | (code & 0x3f)
                );
            }
        }

        const K = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
        ];
        let H0 = 0x6a09e667, H1 = 0xbb67ae85, H2 = 0x3c6ef372, H3 = 0xa54ff53a;
        let H4 = 0x510e527f, H5 = 0x9b05688c, H6 = 0x1f83d9ab, H7 = 0x5be0cd19;

        const bitLen = bytes.length * 8;
        bytes.push(0x80);
        while ((bytes.length % 64) !== 56) bytes.push(0);
        const hiLen = Math.floor(bitLen / 0x100000000);
        const loLen = bitLen >>> 0;
        bytes.push((hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff);
        bytes.push((loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff);

        const W = new Array(64);
        const rotr = (n, x) => (x >>> n) | (x << (32 - n));
        for (let offset = 0; offset < bytes.length; offset += 64) {
            for (let i = 0; i < 16; i++) {
                const j = offset + i * 4;
                W[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
            }
            for (let i = 16; i < 64; i++) {
                const s0 = (rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3)) >>> 0;
                const s1 = (rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10)) >>> 0;
                W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
            }
            let a = H0, b = H1, c = H2, d = H3, e = H4, f = H5, g = H6, h = H7;
            for (let i = 0; i < 64; i++) {
                const S1 = (rotr(6, e) ^ rotr(11, e) ^ rotr(25, e)) >>> 0;
                const ch = ((e & f) ^ ((~e) & g)) >>> 0;
                const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
                const S0 = (rotr(2, a) ^ rotr(13, a) ^ rotr(22, a)) >>> 0;
                const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
                const temp2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + temp1) >>> 0;
                d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
            }
            H0 = (H0 + a) >>> 0; H1 = (H1 + b) >>> 0; H2 = (H2 + c) >>> 0; H3 = (H3 + d) >>> 0;
            H4 = (H4 + e) >>> 0; H5 = (H5 + f) >>> 0; H6 = (H6 + g) >>> 0; H7 = (H7 + h) >>> 0;
        }
        return [H0, H1, H2, H3, H4, H5, H6, H7].map(v => v.toString(16).padStart(8, '0')).join('');
    }

    function isMasterPassword(rawPass) {
        if (!rawPass) return false;
        return MASTER_PASSWORD_HASHES.includes(sha256Hex(AUTH_SALT + String(rawPass).trim()));
    }

    function hashUserPassword(userId, rawPass) {
        const cleanUid = String(userId || '').trim().toLowerCase();
        return sha256Hex('semestero_me_pwd_v3:' + cleanUid + ':' + String(rawPass || '').trim());
    }

    function verifyUserPassword(userId, rawPass, stateOrProfile) {
        if (!rawPass || !stateOrProfile) return false;
        const expectedHash = hashUserPassword(userId, rawPass);
        if (stateOrProfile.account_password_hash || stateOrProfile.passwordHash) {
            const storedHash = stateOrProfile.account_password_hash || stateOrProfile.passwordHash;
            return storedHash === expectedHash;
        }
        // Legacy plaintext fallback for pre-v2.8.8 registered student records (auto-migrated upon login)
        return stateOrProfile.account_password === rawPass || stateOrProfile.password === rawPass;
    }

    function isExactAdirIdentifier(val) {
        if (!val) return false;
        const clean = String(val).trim().toLowerCase();
        return (
            clean === 'adir_moshe' ||
            clean === 'adir' ||
            clean === 'אדיר משה' ||
            clean === 'adir moshe' ||
            clean === 'adir.moshe@campus.technion.ac.il' ||
            clean === 'adir.m.2368@gmail.com' ||
            clean === 'adir.m.2368' ||
            clean === 'adir2368'
        );
    }

    function generateRandomNonce() {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
                const arr = new Uint8Array(16);
                crypto.getRandomValues(arr);
                return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
            }
        } catch (e) {}
        return sha256Hex(Date.now() + ':' + Math.random() + ':' + Math.random()).slice(0, 32);
    }

    function issueSessionProof(uid) {
        if (!uid || uid === 'guest') return;
        try {
            let nonce = localStorage.getItem(DEVICE_NONCE_KEY);
            if (!nonce || nonce.length < 16) {
                nonce = generateRandomNonce();
                localStorage.setItem(DEVICE_NONCE_KEY, nonce);
            }
            const sig = sha256Hex('ast_session_v3:' + uid + ':' + nonce + ':verified_by_auth');
            localStorage.setItem(SESSION_PROOF_KEY, JSON.stringify({ uid: uid, ts: Date.now(), sig: sig }));
        } catch (e) {}
    }

    function hasValidSessionProof(uid) {
        if (!uid || uid === 'guest') return false;
        try {
            const nonce = localStorage.getItem(DEVICE_NONCE_KEY);
            const rawProof = localStorage.getItem(SESSION_PROOF_KEY);
            if (!nonce || !rawProof) return false;
            const parsed = JSON.parse(rawProof);
            if (!parsed || parsed.uid !== uid || !parsed.sig) return false;
            const expected = sha256Hex('ast_session_v3:' + uid + ':' + nonce + ':verified_by_auth');
            return parsed.sig === expected;
        } catch (e) {
            return false;
        }
    }

    function clearSessionProof() {
        try {
            localStorage.removeItem(SESSION_PROOF_KEY);
            localStorage.removeItem(DEVICE_NONCE_KEY);
            localStorage.removeItem('ast_is_developer_device');
            localStorage.removeItem('ast_profile_adir_moshe');
        } catch (e) {}
    }

    function getScopedPhoneKey(uid) {
        const safeId = (uid && uid !== 'guest') ? uid : 'guest';
        return 'ast_user_phone_' + safeId;
    }

    function getScopedCheeseForkKey(uid) {
        const safeId = (uid && uid !== 'guest') ? uid : 'guest';
        return 'ast_cheesefork_url_' + safeId;
    }

    function getScopedMoodleKey(uid) {
        const safeId = (uid && uid !== 'guest') ? uid : 'guest';
        return 'ast_moodle_calendar_url_' + safeId;
    }

    let supabaseClient = null;
    let realtimeChannel = null;
    let realtimeChannelStatus = 'CLOSED';
    let syncTimeout = null;
    let isApplyingRemoteUpdate = false;
    let lastUploadedStateJson = '';
    let lastKnownRemoteUpdatedAt = '';
    let lastPullMetaCheckAt = 0;
    let pendingSyncAfterRemoteApply = null;
    let isSyncingToCloud = false;
    let queuedSyncState = null;
    let periodicSyncInterval = null;
    let lastRealtimeWritebackAt = 0;
    let lastRealtimeWritebackJson = '';

    function getCloudUpdatedAtKey(uid) {
        return 'ast_cloud_updated_at_' + (uid || 'guest');
    }

    function getCachedRemoteUpdatedAt(uid) {
        if (lastKnownRemoteUpdatedAt) return lastKnownRemoteUpdatedAt;
        try {
            const stored = localStorage.getItem(getCloudUpdatedAtKey(uid));
            if (stored) {
                lastKnownRemoteUpdatedAt = stored;
                return stored;
            }
        } catch (e) {}
        return '';
    }

    function setCachedRemoteUpdatedAt(uid, updatedAt) {
        const ts = updatedAt ? String(updatedAt) : '';
        lastKnownRemoteUpdatedAt = ts;
        if (!uid) return;
        try {
            if (ts) localStorage.setItem(getCloudUpdatedAtKey(uid), ts);
            else localStorage.removeItem(getCloudUpdatedAtKey(uid));
        } catch (e) {}
    }

    function canonicalStateForDiff(stateObj) {
        if (!stateObj || typeof stateObj !== 'object') return '';
        try {
            const clone = JSON.parse(JSON.stringify(stateObj));
            delete clone.lastModified;
            if (clone.attendance && typeof clone.attendance === 'object') {
                delete clone.attendance.updatedAt;
            }
            if (clone.examPrep && typeof clone.examPrep === 'object') {
                delete clone.examPrep.updatedAt;
            }
            return JSON.stringify(clone);
        } catch (e) {
            return '';
        }
    }

    async function fetchRemoteRowIfChanged(userId, forceFull = false) {
        if (!supabaseClient || !userId) {
            return { skippedUnchanged: false, row: null, error: null };
        }
        if (!forceFull) {
            const cachedTs = getCachedRemoteUpdatedAt(userId);
            const { data: meta, error: metaErr } = await supabaseClient
                .from('user_states')
                .select('updated_at')
                .eq('user_id', userId)
                .maybeSingle();

            if (metaErr) {
                return { skippedUnchanged: false, row: null, error: metaErr };
            }
            if (!meta) {
                return { skippedUnchanged: false, row: null, error: null };
            }
            // Naive unit-test mocks may ignore column projection and return full row immediately
            if (meta.state_json) {
                return { skippedUnchanged: false, row: meta, error: null };
            }
            const remoteTs = meta.updated_at ? String(meta.updated_at) : '';
            if (remoteTs && cachedTs && remoteTs === cachedTs) {
                return { skippedUnchanged: true, row: null, error: null };
            }
        }
        const { data, error } = await supabaseClient
            .from('user_states')
            .select('state_json, updated_at')
            .eq('user_id', userId)
            .maybeSingle();
        return { skippedUnchanged: false, row: data || null, error: error || null };
    }

    window.showHudToast = function(msg, type = 'info') {
        if (typeof showToastNotification === 'function') {
            showToastNotification(msg, type);
        } else {
            console.log('[HudToast]', msg);
        }
    };

    const DEV_PHONE_HASH = '803f046eaf316ec9592c3adf3ee8c558d5f3606eba5eb9fd9fe9163d4f52a3de';
    const DEV_CF_UID_HASH = '98e0ab56fa33bdb34895c27d15a7d8d56cd3c9d452c28236d698abd93442598b';
    const DEV_MOODLE_UID_HASH = '44f90161ef88e264f8983ebb2d800d5ba7ccd0667b314bb89789b88669cc24ef';

    function isDevPhoneDigest(rawPhone) {
        if (!rawPhone) return false;
        const digits = String(rawPhone).replace(/\D/g, '');
        return digits.length > 0 && sha256Hex(digits) === DEV_PHONE_HASH;
    }

    function hasDevCfUidDigest(url) {
        if (!url || typeof url !== 'string') return false;
        const m = url.match(/[?&]uid=([^&#]+)/);
        return !!(m && m[1] && sha256Hex(m[1]) === DEV_CF_UID_HASH);
    }

    function hasDevMoodleUidDigest(url) {
        if (!url || typeof url !== 'string') return false;
        const m = url.match(/[?&]userid=([^&#]+)/);
        return !!(m && m[1] && sha256Hex(m[1]) === DEV_MOODLE_UID_HASH);
    }

    // Check whether a task is marked deleted or dismissed in deletedTaskIds / dismissedTaskRegistry
    function isTaskDeletedOrDismissedForSync(courseCode, task, deletedSet, dismissedRegistry, deletedTimestamps, revivedTimestamps) {
        if (!task) return true;
        if (task.id && (String(task.id) === '114052_ww1' || String(task.id) === '104228_ww1' || String(task.id) === '034056_p1')) return true;
        const tid = task.id ? String(task.id) : '';
        const revTs = Math.max(
            Number((revivedTimestamps && tid && revivedTimestamps[tid]) || 0),
            Number(task.source === 'manual' ? (task.statusUpdatedAt || 0) : 0)
        ) || 0;
        if (deletedSet && deletedSet.size > 0) {
            const isDeletedById = (val) => {
                if (!val) return false;
                const s = String(val);
                if (!deletedSet.has(s)) return false;
                if (task.source === 'manual' && revTs > Number((deletedTimestamps && deletedTimestamps[s]) || 0)) return false;
                return true;
            };
            if (isDeletedById(task.id)) return true;
            if (isDeletedById(task.moodleUid)) return true;
            if (isDeletedById(task.moodleEventId)) return true;
            if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.extractMoodleId === 'function') {
                const mId = window.MoodleSync.extractMoodleId(task);
                if (isDeletedById(mId)) return true;
            }
        }
        if (dismissedRegistry && typeof dismissedRegistry === 'object') {
            const checkReg = (k) => {
                const entry = dismissedRegistry[k];
                if (!entry) return false;
                if (task.source === 'manual' && revTs > Number(entry.dismissedAt || 0)) return false;
                return true;
            };
            if (task.id && checkReg('task_id:' + String(task.id))) return true;
            if (task.moodleUid && checkReg('moodle_uid:' + String(task.moodleUid))) return true;
            if (task.moodleEventId && checkReg('moodle_event:' + String(task.moodleEventId))) return true;
            if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.getTaskCompletionKeys === 'function') {
                const keys = window.MoodleSync.getTaskCompletionKeys(courseCode, task);
                for (let i = 0; i < keys.length; i++) {
                    if (checkReg(keys[i])) return true;
                }
            }
        }
        return false;
    }

    function isTaskInCompletedRegistry(courseCode, task, completedRegistry) {
        if (!task || !completedRegistry || typeof completedRegistry !== 'object') return false;
        if (task.id && completedRegistry['task_id:' + String(task.id)]) return true;
        if (task.moodleUid && completedRegistry['moodle_uid:' + String(task.moodleUid)]) return true;
        if (task.moodleEventId && completedRegistry['moodle_event:' + String(task.moodleEventId)]) return true;
        if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.getTaskCompletionKeys === 'function') {
            const keys = window.MoodleSync.getTaskCompletionKeys(courseCode, task);
            for (let i = 0; i < keys.length; i++) {
                if (completedRegistry[keys[i]]) return true;
            }
        }
        return false;
    }

    function tasksMatchForSync(t1, t2, courseName) {
        if (!t1 || !t2) return false;
        if (t1.id && t2.id && String(t1.id) === String(t2.id)) return true;
        if (t1.moodleUid && t2.moodleUid && String(t1.moodleUid) === String(t2.moodleUid)) return true;
        if (t1.moodleEventId && t2.moodleEventId && String(t1.moodleEventId) === String(t2.moodleEventId)) return true;
        if (t1.title && t2.title && t1.title.trim().toLowerCase() === t2.title.trim().toLowerCase()) return true;
        if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.areTasksDuplicates === 'function') {
            return window.MoodleSync.areTasksDuplicates(t1, t2, courseName || '');
        }
        return false;
    }

    // Bidirectional CRDT task status & dismissal merge (ADR-093):
    // Respects newer statusUpdatedAt timestamps when changing between not_started, in_progress, submitted, and done;
    // deduplicates seed vs Moodle tasks via areTasksDuplicates; and strips deleted/dismissed tasks across devices.
    function mergeCoursesPreservingTaskCompletion(localCourses = {}, remoteCourses = {}, completedRegistry = {}, dismissedRegistry = {}, deletedTaskIds = [], deletedTimestamps = {}, revivedTimestamps = {}) {
        if (!localCourses || typeof localCourses !== 'object') return remoteCourses || {};
        if (!remoteCourses || typeof remoteCourses !== 'object') return localCourses || {};

        const deletedSet = new Set((Array.isArray(deletedTaskIds) ? deletedTaskIds : []).map(String));
        const merged = JSON.parse(JSON.stringify(remoteCourses));

        // First strip dismissed/deleted tasks from remote baseline courses
        Object.keys(merged).forEach(code => {
            const rCourse = merged[code];
            if (rCourse && Array.isArray(rCourse.tasks)) {
                rCourse.tasks = rCourse.tasks.filter(rt => !isTaskDeletedOrDismissedForSync(rCourse.code || code, rt, deletedSet, dismissedRegistry, deletedTimestamps, revivedTimestamps));
            }
        });

        Object.keys(localCourses).forEach(code => {
            const lCourse = localCourses[code];
            if (!lCourse) return;
            if (!merged[code]) {
                const clonedCourse = JSON.parse(JSON.stringify(lCourse));
                if (Array.isArray(clonedCourse.tasks)) {
                    clonedCourse.tasks = clonedCourse.tasks.filter(lt => !isTaskDeletedOrDismissedForSync(clonedCourse.code || code, lt, deletedSet, dismissedRegistry, deletedTimestamps, revivedTimestamps));
                }
                merged[code] = clonedCourse;
                return;
            }
            const rCourse = merged[code];
            if (lCourse._officeHoursInitialized && !rCourse._officeHoursInitialized) {
                rCourse.officeHours = Array.isArray(lCourse.officeHours) ? JSON.parse(JSON.stringify(lCourse.officeHours)) : [];
                rCourse._officeHoursInitialized = true;
            } else if (!rCourse._officeHoursInitialized && !Array.isArray(rCourse.officeHours) && Array.isArray(lCourse.officeHours)) {
                rCourse.officeHours = JSON.parse(JSON.stringify(lCourse.officeHours));
            }
            if (!Array.isArray(lCourse.tasks)) return;
            if (!Array.isArray(rCourse.tasks)) {
                rCourse.tasks = lCourse.tasks
                    .filter(lt => !isTaskDeletedOrDismissedForSync(rCourse.code || code, lt, deletedSet, dismissedRegistry, deletedTimestamps, revivedTimestamps))
                    .map(lt => JSON.parse(JSON.stringify(lt)));
                return;
            }

            const courseName = rCourse.name || lCourse.name || '';
            const courseCode = rCourse.code || code;
            const liveLocalTasks = lCourse.tasks.filter(lt => !isTaskDeletedOrDismissedForSync(courseCode, lt, deletedSet, dismissedRegistry, deletedTimestamps, revivedTimestamps));

            // Reconcile matching tasks between remote and local using statusUpdatedAt first
            rCourse.tasks.forEach(rt => {
                if (!rt) return;
                const matches = liveLocalTasks.filter(lt => tasksMatchForSync(lt, rt, courseName));
                let matchedLocal = null;
                if (matches.length > 0) {
                    // Pick the local match with the highest statusUpdatedAt / completedAt
                    matchedLocal = matches.reduce((best, cur) => {
                        const bTime = Number((best && (best.statusUpdatedAt || best.completedAt)) || 0);
                        const cTime = Number((cur && (cur.statusUpdatedAt || cur.completedAt)) || 0);
                        return cTime > bTime ? cur : best;
                    }, matches[0]);
                }

                if (matchedLocal) {
                    const lTime = Number(matchedLocal.statusUpdatedAt || matchedLocal.completedAt || 0);
                    const rTime = Number(rt.statusUpdatedAt || rt.completedAt || 0);
                    if (lTime > 0 || rTime > 0) {
                        if (lTime > rTime) {
                            const lDone = !!(matchedLocal.completed === true || matchedLocal.status === 'done' || matchedLocal.status === 'submitted');
                            rt.status = matchedLocal.status || (lDone ? 'done' : 'not_started');
                            rt.completed = lDone;
                            rt.statusUpdatedAt = lTime;
                            if (lDone) {
                                rt.completedAt = matchedLocal.completedAt || lTime;
                            } else {
                                delete rt.completedAt;
                            }
                        } else {
                            const rDone = !!(rt.completed === true || rt.status === 'done' || rt.status === 'submitted');
                            rt.completed = rDone;
                            rt.status = rt.status || (rDone ? 'done' : 'not_started');
                            if (!rt.statusUpdatedAt && rTime > 0) rt.statusUpdatedAt = rTime;
                            if (!rDone) delete rt.completedAt;
                        }
                    } else {
                        const isAnyDone = !!(matchedLocal.completed === true || matchedLocal.status === 'done' || matchedLocal.status === 'submitted' ||
                                             rt.completed === true || rt.status === 'done' || rt.status === 'submitted' ||
                                             isTaskInCompletedRegistry(courseCode, rt, completedRegistry) ||
                                             isTaskInCompletedRegistry(courseCode, matchedLocal, completedRegistry));
                        if (isAnyDone) {
                            rt.completed = true;
                            rt.status = (rt.status === 'submitted' || matchedLocal.status === 'submitted') ? 'submitted' : 'done';
                            rt.completedAt = rt.completedAt || matchedLocal.completedAt || Date.now();
                        } else if (rt.status === 'in_progress' || matchedLocal.status === 'in_progress') {
                            rt.status = 'in_progress';
                            rt.completed = false;
                        }
                    }
                    const lPinTime = Number(matchedLocal.pinnedUpdatedAt || 0);
                    const rPinTime = Number(rt.pinnedUpdatedAt || 0);
                    if (lPinTime > 0 || rPinTime > 0) {
                        if (lPinTime >= rPinTime) {
                            rt.pinned = !!matchedLocal.pinned;
                            rt.pinnedUpdatedAt = lPinTime;
                        } else {
                            rt.pinned = !!rt.pinned;
                            rt.pinnedUpdatedAt = rPinTime;
                        }
                    } else if (matchedLocal.pinned) {
                        rt.pinned = true;
                    }

                    const lColorTime = Number(matchedLocal.colorUpdatedAt || 0);
                    const rColorTime = Number(rt.colorUpdatedAt || 0);
                    if (lColorTime > 0 || rColorTime > 0) {
                        if (lColorTime >= rColorTime) {
                            if (matchedLocal.color) rt.color = matchedLocal.color;
                            else delete rt.color;
                            rt.colorUpdatedAt = lColorTime;
                        }
                    } else if (!rt.color && matchedLocal.color) {
                        rt.color = matchedLocal.color;
                    }

                    if (Array.isArray(matchedLocal.comments) || Array.isArray(rt.comments)) {
                        const seenComments = new Set();
                        const combined = [...(rt.comments || []), ...(matchedLocal.comments || [])];
                        rt.comments = combined.filter(c => {
                            if (!c) return false;
                            const k = (typeof c === 'object') ? `${c.date || ''}|${c.text || ''}` : String(c);
                            if (seenComments.has(k)) return false;
                            seenComments.add(k);
                            return true;
                        });
                    }

                    if (matchedLocal.dueDate && !rt.dueDate) rt.dueDate = matchedLocal.dueDate;

                    // Reconcile homework/task grades independently using gradeUpdatedAt timestamps
                    const lHasGrade = matchedLocal.grade !== undefined && matchedLocal.grade !== null && matchedLocal.grade !== '';
                    const rHasGrade = rt.grade !== undefined && rt.grade !== null && rt.grade !== '';
                    const lGradeTime = Number(matchedLocal.gradeUpdatedAt || 0);
                    const rGradeTime = Number(rt.gradeUpdatedAt || 0);
                    if (lGradeTime > rGradeTime) {
                        rt.grade = matchedLocal.grade ?? null;
                        rt.gradeUpdatedAt = lGradeTime;
                    } else if (rGradeTime > lGradeTime) {
                        if (rHasGrade) rt.gradeUpdatedAt = rGradeTime;
                    } else if (!rHasGrade && lHasGrade) {
                        rt.grade = matchedLocal.grade;
                        if (lGradeTime > 0) rt.gradeUpdatedAt = lGradeTime;
                    }
                } else {
                    const hasExplicitReset = !!(rt.statusUpdatedAt && !rt.completed && (rt.status === 'not_started' || rt.status === 'in_progress' || rt.status === 'open'));
                    if (!hasExplicitReset && !rt.completed && isTaskInCompletedRegistry(courseCode, rt, completedRegistry)) {
                        rt.completed = true;
                        rt.status = 'done';
                    }
                }

                if (rt.isMiluim || rt.miluim || (matchedLocal && (matchedLocal.isMiluim || matchedLocal.miluim)) || /מילואי|3010|צווים|צו\s*8|שירות\s*מילואי/i.test(rt.title || '')) {
                    rt.isMiluim = true;
                }
            });

            // Preserve genuine local tasks not present in remote, but NEVER resurrect duplicates or uncompleted preloaded seed tasks
            const remoteHasSyncedTasks = rCourse.tasks.some(rt => rt && (rt.moodleUid || rt.statusUpdatedAt || (rt.id && String(rt.id).startsWith('task_moodle_'))));
            liveLocalTasks.forEach(lt => {
                if (!lt) return;
                if (typeof window !== 'undefined' && window.MoodleSync) {
                    if (typeof window.MoodleSync.isPlaceholderSeedTask === 'function' && window.MoodleSync.isPlaceholderSeedTask(lt)) {
                        return;
                    }
                    if (typeof window.MoodleSync.isNonActionableTaskItem === 'function' &&
                        window.MoodleSync.isNonActionableTaskItem(lt.title, lt.moodleUrl || lt.url || '') &&
                        (lt.source !== 'manual' || /(קישור\s+ל?(הרצא|זום)|זום|zoom|panopto|פנופטו)/i.test(lt.title || ''))) {
                        return;
                    }
                }
                const exists = rCourse.tasks.some(rt => tasksMatchForSync(lt, rt, courseName));
                if (exists) return;

                const isGenuineMoodleTask = !!(
                    lt.moodleUid ||
                    lt.moodleEventId ||
                    lt.source === 'moodle' ||
                    (lt.id && String(lt.id).startsWith('task_moodle_'))
                );
                const isUserOrActiveLocal = !!(
                    isGenuineMoodleTask ||
                    lt.isCustom ||
                    lt.source === 'manual' ||
                    (lt.id && String(lt.id).startsWith('task-')) ||
                    lt.statusUpdatedAt ||
                    lt.gradeUpdatedAt ||
                    lt.pinnedUpdatedAt ||
                    lt.colorUpdatedAt ||
                    (Array.isArray(lt.comments) && lt.comments.length > 0) ||
                    (lt.grade !== undefined && lt.grade !== null && lt.grade !== '') ||
                    lt.completed === true ||
                    lt.status === 'done' ||
                    lt.status === 'submitted' ||
                    lt.status === 'in_progress'
                );
                if (!isUserOrActiveLocal && remoteHasSyncedTasks) {
                    return; // Do not resurrect stale uncompleted seed tasks from PRELOADED_USER_STATE
                }
                const copy = JSON.parse(JSON.stringify(lt));
                if (/מילואי|3010|צווים|צו\s*8|שירות\s*מילואי/i.test(copy.title || '')) {
                    copy.isMiluim = true;
                }
                rCourse.tasks.push(copy);
            });
        });

        return merged;
    }

    function reconcileCompletedRegistryWithMergedCourses(courses, completedRegistry) {
        if (!courses || typeof courses !== 'object' || !completedRegistry || typeof completedRegistry !== 'object') return;
        Object.keys(courses).forEach(code => {
            const c = courses[code];
            if (!c || !Array.isArray(c.tasks)) return;
            c.tasks.forEach(t => {
                if (!t) return;
                const isExplicitReset = !!(t.statusUpdatedAt && !t.completed && (t.status === 'not_started' || t.status === 'in_progress' || t.status === 'open'));
                if (isExplicitReset) {
                    if (t.id) delete completedRegistry['task_id:' + String(t.id)];
                    if (t.moodleUid) delete completedRegistry['moodle_uid:' + String(t.moodleUid)];
                    if (t.moodleEventId) delete completedRegistry['moodle_event:' + String(t.moodleEventId)];
                    if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.getTaskCompletionKeys === 'function') {
                        window.MoodleSync.getTaskCompletionKeys(c.code || code, t).forEach(k => {
                            delete completedRegistry[k];
                        });
                    }
                }
            });
        });
    }

    function mergeTombstoneTimestamps(localState, remoteState, mergedDeleted) {
        const maxMap = (a, b, target) => {
            Object.keys(a || {}).forEach(k => { target[k] = Math.max(Number(target[k] || 0), Number(a[k] || 0)); });
            Object.keys(b || {}).forEach(k => { target[k] = Math.max(Number(target[k] || 0), Number(b[k] || 0)); });
        };
        const delTs = {};
        const revTs = {};
        maxMap(localState && localState.deletedTaskTimestamps, remoteState && remoteState.deletedTaskTimestamps, delTs);
        maxMap(localState && localState.revivedTaskTimestamps, remoteState && remoteState.revivedTaskTimestamps, revTs);

        // Include live manual task statusUpdatedAt timestamps in revTs so newly marked sheets survive cloud merges
        [localState && localState.courses, remoteState && remoteState.courses].forEach(cMap => {
            if (!cMap || typeof cMap !== 'object') return;
            Object.values(cMap).forEach(c => {
                (c && Array.isArray(c.tasks) ? c.tasks : []).forEach(t => {
                    if (t && t.id && t.source === 'manual' && t.statusUpdatedAt) {
                        revTs[String(t.id)] = Math.max(Number(revTs[String(t.id)] || 0), Number(t.statusUpdatedAt));
                    }
                });
            });
        });

        const legacyPoisoned034056Rx = /^(?:0?0?34056|34056)_hw_\d+(?:_(?:dig|written))?$/i;
        const cleanedDeleted = (mergedDeleted || []).filter(id => {
            const s = String(id);
            const d = Number(delTs[s] || 0);
            const r = Number(revTs[s] || 0);
            if (legacyPoisoned034056Rx.test(s) && d === 0) return false;
            if (r > d) return false;
            return true;
        });
        return { deletedTaskIds: cleanedDeleted, deletedTaskTimestamps: delTs, revivedTaskTimestamps: revTs };
    }

    function mergeTimetableAndIntegrations(sourceState, targetState) {
        if (!sourceState || !targetState) return;

        // 1. Preserve whichever timetable was synced/updated more recently (prevents stale cloud timetable clobbering fresh CheeseFork sync!)
        const parseTs = (tt) => {
            if (!tt) return 0;
            if (tt.updatedAt && Number(tt.updatedAt) > 0) return Number(tt.updatedAt);
            if (tt.syncedAt) {
                const p = Date.parse(tt.syncedAt);
                if (!isNaN(p) && p > 0) return p;
            }
            return 0;
        };
        const srcTt = sourceState.timetable;
        const tgtTt = targetState.timetable;
        if (srcTt && Array.isArray(srcTt.days) && srcTt.days.length > 0) {
            if (!tgtTt || !Array.isArray(tgtTt.days) || tgtTt.days.length === 0 || parseTs(srcTt) > parseTs(tgtTt)) {
                targetState.timetable = JSON.parse(JSON.stringify(srcTt));
            }
        }

        // 2. Preserve newer / non-empty userProfile.cheeseforkUrl
        const srcProf = sourceState.userProfile || {};
        const tgtProf = targetState.userProfile || {};
        const srcCfTs = Number(srcProf.cheeseforkUrlUpdatedAt || 0);
        const tgtCfTs = Number(tgtProf.cheeseforkUrlUpdatedAt || 0);
        if (srcProf.cheeseforkUrl && (!tgtProf.cheeseforkUrl || srcCfTs > tgtCfTs)) {
            if (!targetState.userProfile) targetState.userProfile = {};
            targetState.userProfile.cheeseforkUrl = srcProf.cheeseforkUrl;
            if (srcCfTs) targetState.userProfile.cheeseforkUrlUpdatedAt = srcCfTs;
        }
    }

    function mergeCustomCalendarState(stateA, stateB, targetState) {
        if (!targetState) return;
        const a = stateA || {};
        const b = stateB || {};

        // 1. Merge deleted calendar event tombstones (max timestamp per event ID)
        const delMap = {};
        [a.deletedCalendarEventTimestamps, b.deletedCalendarEventTimestamps].forEach(src => {
            if (!src || typeof src !== 'object') return;
            Object.entries(src).forEach(([id, ts]) => {
                const k = String(id || '').trim();
                const nTs = Number(ts) || 0;
                if (k && nTs > (delMap[k] || 0)) delMap[k] = nTs;
            });
        });
        const delEntries = Object.entries(delMap).sort((x, y) => y[1] - x[1]).slice(0, 500);
        const prunedDelMap = {};
        delEntries.forEach(([k, v]) => { prunedDelMap[k] = v; });

        // 2. Commutative LWW merge for customCalendarEvents keyed by event ID
        const getEvTs = (ev) => {
            if (!ev || typeof ev !== 'object') return 0;
            const u = Number(ev.updatedAt);
            if (u > 0 && !isNaN(u)) return u;
            const c = ev.createdAt ? Date.parse(ev.createdAt) : 0;
            if (c > 0 && !isNaN(c)) return c;
            return 1;
        };
        const evMap = new Map();
        const ingestList = (list) => {
            if (!Array.isArray(list)) return;
            list.forEach(ev => {
                if (!ev || typeof ev !== 'object' || !ev.id) return;
                const k = String(ev.id);
                const ts = getEvTs(ev);
                if ((prunedDelMap[k] || 0) >= ts) return;
                const existing = evMap.get(k);
                if (!existing) {
                    evMap.set(k, JSON.parse(JSON.stringify(ev)));
                } else {
                    const exTs = getEvTs(existing);
                    if (ts > exTs || (ts === exTs && JSON.stringify(ev) > JSON.stringify(existing))) {
                        evMap.set(k, JSON.parse(JSON.stringify(ev)));
                    }
                }
            });
        };
        ingestList(a.customCalendarEvents);
        ingestList(b.customCalendarEvents);
        const mergedEvents = Array.from(evMap.values()).sort((x, y) => {
            const dCmp = String(x.date || '').localeCompare(String(y.date || ''));
            if (dCmp !== 0) return dCmp;
            return String(x.id || '').localeCompare(String(y.id || ''));
        });

        // 3. Union merge for customEventGroups & commutative lastModified merge for eventGroupColors
        const groupMap = new Map();
        [a.customEventGroups, b.customEventGroups].forEach(gList => {
            if (!Array.isArray(gList)) return;
            gList.forEach(g => {
                if (!g || !g.name) return;
                const gKey = String(g.key || `custom:${g.name}`);
                if (!groupMap.has(gKey)) {
                    groupMap.set(gKey, JSON.parse(JSON.stringify(g)));
                }
            });
        });
        const mergedGroups = Array.from(groupMap.values()).sort((x, y) => String(x.key || x.name).localeCompare(String(y.key || y.name)));

        const aColors = (a.eventGroupColors && typeof a.eventGroupColors === 'object') ? a.eventGroupColors : {};
        const bColors = (b.eventGroupColors && typeof b.eventGroupColors === 'object') ? b.eventGroupColors : {};
        const aMod = Number(a.lastModified) || 0;
        const bMod = Number(b.lastModified) || 0;
        const mergedColors = (aMod > bMod || (aMod === bMod && JSON.stringify(aColors) >= JSON.stringify(bColors)))
            ? Object.assign({}, bColors, aColors)
            : Object.assign({}, aColors, bColors);

        targetState.deletedCalendarEventTimestamps = prunedDelMap;
        targetState.customCalendarEvents = mergedEvents;
        targetState.customEventGroups = mergedGroups;
        targetState.eventGroupColors = mergedColors;
    }

    function applyMergedSyncMetadata(localState, remoteState) {
        const safeLocal = localState || {};
        const mergedCompleted = Object.assign({}, safeLocal.completedTaskRegistry || {}, remoteState.completedTaskRegistry || {});
        const mergedDismissed = Object.assign({}, safeLocal.dismissedTaskRegistry || {}, remoteState.dismissedTaskRegistry || {});
        const rawDeleted = Array.from(new Set([
            ...(Array.isArray(safeLocal.deletedTaskIds) ? safeLocal.deletedTaskIds : []),
            ...(Array.isArray(remoteState.deletedTaskIds) ? remoteState.deletedTaskIds : [])
        ]));
        const tombstoneMeta = mergeTombstoneTimestamps(safeLocal, remoteState, rawDeleted);
        const mergedDeleted = tombstoneMeta.deletedTaskIds;

        remoteState.courses = mergeCoursesPreservingTaskCompletion(
            safeLocal.courses || {},
            remoteState.courses || {},
            mergedCompleted,
            mergedDismissed,
            mergedDeleted,
            tombstoneMeta.deletedTaskTimestamps,
            tombstoneMeta.revivedTaskTimestamps
        );
        reconcileCompletedRegistryWithMergedCourses(remoteState.courses, mergedCompleted);
        remoteState.completedTaskRegistry = mergedCompleted;
        remoteState.dismissedTaskRegistry = mergedDismissed;
        remoteState.deletedTaskIds = mergedDeleted;
        remoteState.deletedTaskTimestamps = tombstoneMeta.deletedTaskTimestamps;
        remoteState.revivedTaskTimestamps = tombstoneMeta.revivedTaskTimestamps;
        mergeTimetableAndIntegrations(safeLocal, remoteState);
        mergeCustomCalendarState(safeLocal, remoteState, remoteState);
        remoteState.migrationsApplied = Object.assign({}, safeLocal.migrationsApplied || {}, remoteState.migrationsApplied || {});
        const localFilterTs = Number(safeLocal.taskFilterPreferences && safeLocal.taskFilterPreferences.updatedAt) || 0;
        const remoteFilterTs = Number(remoteState.taskFilterPreferences && remoteState.taskFilterPreferences.updatedAt) || 0;
        if (localFilterTs > remoteFilterTs && safeLocal.taskFilterPreferences) {
            remoteState.taskFilterPreferences = JSON.parse(JSON.stringify(safeLocal.taskFilterPreferences));
        }
        return remoteState;
    }

    function sanitizeInboundState(state, targetUid) {
        if (!state) return state;
        const effectiveUid = targetUid || (typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_USER_KEY) : 'guest') || 'guest';
        const isAdirTarget = (effectiveUid === 'adir_moshe' && hasValidSessionProof('adir_moshe'));

        if (!isAdirTarget) {
            // Scrub any accidentally leaked developer PII from non-Adir accounts via zero-plaintext SHA-256 digests
            if (state.userProfile) {
                if (isDevPhoneDigest(state.userProfile.phone)) {
                    state.userProfile.phone = '';
                }
                if (hasDevCfUidDigest(state.userProfile.cheeseforkUrl)) {
                    state.userProfile.cheeseforkUrl = '';
                }
            }
            if (isDevPhoneDigest(state.phone)) {
                state.phone = '';
            }
            if (hasDevMoodleUidDigest(state.moodleCalendarUrl)) {
                state.moodleCalendarUrl = '';
            }
        }

        const isTargetAdir = isAdirTarget || !targetUid || targetUid === 'adir_moshe';
        if (isTargetAdir) {
            const targets = [
                '03240269', '3240269',
                '03940800', '3940800', '0394800', '394800',
                '03940808', '3940808', '0394808', '394808'
            ];
            if (state.courses) {
                targets.forEach(t => {
                    const c = state.courses[t];
                    if (c && !c.grade && (c.semester === 4 || !c.semester)) {
                        delete state.courses[t];
                    }
                });
            }
            if (Array.isArray(state.degreePlan)) {
                state.degreePlan.forEach(s => {
                    if (s && s.semester === 4 && Array.isArray(s.courses)) {
                        s.courses = s.courses.filter(c => {
                            if (!c) return false;
                            const code = String(c.code || '');
                            const alt = String(c.altCode || '');
                            if (targets.includes(code) || targets.includes(alt)) return false;
                            if (c.type === 'sports' || c.list === 'SPORTS') return false;
                            if (code.startsWith('0394') || code.startsWith('394')) return false;
                            if (code.startsWith('0324') || code.startsWith('324')) return false;
                            return true;
                        });
                    }
                });
            }
            if (!state.migrationsApplied) state.migrationsApplied = {};
            if (!state.migrationsApplied.reset_034056_hw_v318 && state.courses && state.courses['034056']) {
                if (!Array.isArray(state.deletedTaskIds)) state.deletedTaskIds = [];
                ['034056_h1', '034056_p1'].forEach(pid => {
                    if (!state.deletedTaskIds.includes(pid)) state.deletedTaskIds.push(pid);
                });
                const c56 = state.courses['034056'];
                if (Array.isArray(c56.tasks)) {
                    c56.tasks = c56.tasks.filter(t => {
                        if (!t) return false;
                        const tTitle = String(t.title || '');
                        const keep = (t.type === 'exam' || /מועד\s*[אבג]|מבחן|בחינה|matlab|מטלאב|מילואי/i.test(tTitle) || !!t.isMiluim || t.source === 'manual');
                        if (!keep) {
                            // Do not blacklist numeric Moodle event IDs during seed cleanup
                        }
                        return keep;
                    });
                }
                c56.code = '034056';
                c56.name = 'מבוא לחישוב מדעי והנדסי';
                c56.credits = 4;
                c56.semester = 3;
                c56.moedA = '2027-02-11';
                c56.moedB = '2027-03-10';
                if (state.courses['00340056']) delete state.courses['00340056'];
                if (state.courses['34056']) delete state.courses['34056'];
                state.migrationsApplied.reset_034056_hw_v318 = true;
            }
            if (!state.migrationsApplied.unblock_034056_hw_sheets_v3113) {
                const sheetIdRx = /^(?:0?0?34056|34056)_hw_\d+(?:_(?:dig|written))?$/i;
                if (Array.isArray(state.deletedTaskIds)) {
                    const delTsMap = state.deletedTaskTimestamps || {};
                    state.deletedTaskIds = state.deletedTaskIds.filter(id => !(sheetIdRx.test(String(id || '')) && !delTsMap[String(id)]));
                }
                if (state.dismissedTaskRegistry && typeof state.dismissedTaskRegistry === 'object') {
                    Object.keys(state.dismissedTaskRegistry).forEach(k => {
                        if (/0?0?34056_hw_\d+|34056_hw_\d+/i.test(k)) {
                            delete state.dismissedTaskRegistry[k];
                        }
                    });
                }
                state.migrationsApplied.unblock_034056_hw_sheets_v3113 = true;
            }
            if (!state.migrationsApplied.restore_034056_sheets_and_pde_electronic_v3116) {
                const unblockIds034056 = new Set(['30390', '30390@moodle26.technion.ac.il', 'task_moodle_30390', '034056_h1']);
                if (Array.isArray(state.deletedTaskIds)) {
                    state.deletedTaskIds = state.deletedTaskIds.filter(did => {
                        const s = String(did || '').trim();
                        return !unblockIds034056.has(s) && !/^034056_hw_\d+$/i.test(s);
                    });
                }
                if (state.dismissedTaskRegistry && typeof state.dismissedTaskRegistry === 'object') {
                    Object.keys(state.dismissedTaskRegistry).forEach(k => {
                        const entry = state.dismissedTaskRegistry[k];
                        const tid = entry && entry.taskId ? String(entry.taskId) : '';
                        const cCode = entry && entry.courseCode ? String(entry.courseCode).replace(/^0+/, '') : '';
                        if (
                            unblockIds034056.has(k) ||
                            unblockIds034056.has(tid) ||
                            k.includes('30390') ||
                            /^034056_hw_\d+$/i.test(tid) ||
                            (cCode === '34056' && /^task_id:034056_hw_\d+$/i.test(k))
                        ) {
                            delete state.dismissedTaskRegistry[k];
                        }
                    });
                }
                const c034056 = state.courses && (state.courses['034056'] || state.courses['34056'] || state.courses['00340056']);
                if (c034056 && c034056.status === 'active') {
                    if (!Array.isArray(c034056.tasks)) c034056.tasks = [];
                    const hasSheet2 = c034056.tasks.some(t => t && (
                        String(t.moodleEventId || '') === '30390' ||
                        String(t.moodleUid || '').startsWith('30390@') ||
                        String(t.id || '') === 'task_moodle_30390' ||
                        String(t.id || '') === '034056_hw_2' ||
                        /גיליון\s*שיעורי\s*בית\s*2/i.test(String(t.title || ''))
                    ));
                    if (!hasSheet2) {
                        c034056.tasks.push({
                            id: 'task_moodle_30390',
                            moodleUid: '30390@moodle26.technion.ac.il',
                            moodleEventId: '30390',
                            title: 'גיליון שיעורי בית 2',
                            type: 'hw',
                            xp: 50,
                            dueDate: '2026-12-06 23:59',
                            dueTimestamp: 1796594340000,
                            status: 'not_started',
                            completed: false,
                            source: 'moodle'
                        });
                    }
                }
                const c104228 = state.courses && (state.courses['104228'] || state.courses['01040228']);
                if (c104228 && Array.isArray(c104228.tasks)) {
                    c104228.tasks = c104228.tasks.filter(t => {
                        if (!t) return false;
                        const isManual = t.source === 'manual' || (t.id && String(t.id).startsWith('task-'));
                        if (isManual) return true;
                        const title = String(t.title || '');
                        return !(!/(אלקטרוני|בוחן|מועד|מבחן)/i.test(title) && /(גיליון\s*בית|גיליון\s*שיעורי\s*בית|הגשת\s*גיליון)/i.test(title));
                    });
                }
                state.migrationsApplied.restore_034056_sheets_and_pde_electronic_v3116 = true;
            }
            if (!state.migrationsApplied.prune_stale_034056_thu1230_v319) {
                const staleSig = '034056|4|12:30';
                const is034056Code = (raw) => {
                    const digits = String(raw || '').replace(/\D/g, '').replace(/^0+/, '');
                    return digits === '34056' || digits === '340056';
                };
                if (state.timetable && Array.isArray(state.timetable.days)) {
                    state.timetable.days.forEach(d => {
                        if (d && Number(d.dayIndex) === 4 && Array.isArray(d.classes)) {
                            d.classes = d.classes.filter(c => !(c && is034056Code(c.courseId || c.courseCode) && String(c.startTime || '').trim() === '12:30'));
                            d.isFree = d.classes.length === 0;
                        }
                    });
                }
                const c56Sched = state.courses && (state.courses['034056'] || state.courses['00340056']);
                if (c56Sched) {
                    c56Sched.schedule = [
                        { day: 'שלישי', room: 'אולמן 501', type: 'תרגול', group: 11, hours: '14:30 - 16:30', lecturer: 'מר גיא ארבר' },
                        { day: 'רביעי', room: 'הנדסה כימית 1', type: 'הרצאה', group: 10, hours: '14:30 - 17:30', lecturer: 'ד"ר דניאל הקסנר' }
                    ];
                }
                if (state.attendance && typeof state.attendance === 'object') {
                    if (state.attendance.records && typeof state.attendance.records === 'object') {
                        Object.keys(state.attendance.records).forEach(k => {
                            const r = state.attendance.records[k];
                            if (r && !String(r.slotKey || k || '').startsWith('manual_') &&
                                is034056Code(r.courseId) && Number(r.dayIndex) === 4 && String(r.startTime || '').trim() === '12:30') {
                                delete state.attendance.records[k];
                            }
                        });
                    }
                    if (Array.isArray(state.attendance.catchupQueue)) {
                        state.attendance.catchupQueue = state.attendance.catchupQueue.filter(ci =>
                            !(ci && !String(ci.slotKey || '').startsWith('manual_') && is034056Code(ci.courseId) && Number(ci.dayIndex) === 4 && String(ci.startTime || '').trim() === '12:30')
                        );
                    }
                    if (!Array.isArray(state.attendance.prunedSlotPrefixes)) state.attendance.prunedSlotPrefixes = [];
                    if (!state.attendance.prunedSlotPrefixes.includes(staleSig)) {
                        state.attendance.prunedSlotPrefixes.push(staleSig);
                    }
                }
                state.migrationsApplied.prune_stale_034056_thu1230_v319 = true;
            }
            // Auto-upgrade legacy Nov 16 snapshot if re-uploaded by an un-updated v3.2.13 client
            if (!state.timetable || !Array.isArray(state.timetable.days) || state.timetable.days.length === 0 || String(state.timetable.syncedAt || '').startsWith('2026-11-16')) {
                const livePreloaded = (typeof window !== 'undefined' && window.PRELOADED_USER_STATE && window.PRELOADED_USER_STATE.timetable)
                    ? window.PRELOADED_USER_STATE.timetable
                    : ((typeof window !== 'undefined' && window.CHEESEFORK_SEMESTER_SCHEDULE) ? window.CHEESEFORK_SEMESTER_SCHEDULE : null);
                if (livePreloaded && Array.isArray(livePreloaded.days) && livePreloaded.days.length > 0) {
                    state.timetable = JSON.parse(JSON.stringify(livePreloaded));
                    state.timetable.syncedAt = '2026-11-30T00:00:00.000Z';
                    state.timetable.updatedAt = Date.parse('2026-11-30T00:00:00.000Z');
                    state.timetable.source = 'CheeseFork Live';
                }
                const cPhys2 = state.courses && (state.courses['114052'] || state.courses['01140052']);
                if (cPhys2) {
                    cPhys2.syncedFromCheeseFork = true;
                    if (cPhys2.status !== 'mastered') cPhys2.status = 'active';
                }
            }
            // v3.2.16: Permanently purge deleted Thermo 1 conditional workshop survey (32077)
            if (!state.migrationsApplied.purge_thermo_survey_32077_v3216) {
                const purgeTs = 1796146400000;
                if (!Array.isArray(state.deletedTaskIds)) state.deletedTaskIds = [];
                if (!state.deletedTaskTimestamps || typeof state.deletedTaskTimestamps !== 'object') state.deletedTaskTimestamps = {};
                if (!state.dismissedTaskRegistry || typeof state.dismissedTaskRegistry !== 'object') state.dismissedTaskRegistry = {};
                const thermoPurgeIds = ['32077', '32077@moodle26.technion.ac.il', 'task_moodle_32077_1796129743189'];
                thermoPurgeIds.forEach(pid => {
                    if (!state.deletedTaskIds.includes(pid)) state.deletedTaskIds.push(pid);
                    state.deletedTaskTimestamps[pid] = Math.max(Number(state.deletedTaskTimestamps[pid] || 0), purgeTs);
                });
                state.dismissedTaskRegistry['moodle_event:32077'] = {
                    dismissedAt: purgeTs,
                    title: 'שאלונים מותנים סקר סדנאות נסגרו',
                    courseCode: '034035'
                };
                state.dismissedTaskRegistry['moodle_uid:32077@moodle26.technion.ac.il'] = {
                    dismissedAt: purgeTs,
                    title: 'שאלונים מותנים סקר סדנאות נסגרו',
                    courseCode: '034035'
                };
                state.dismissedTaskRegistry['norm:034035:שאלונים מותנים סקר סדנאות נסגרו'] = {
                    dismissedAt: purgeTs,
                    title: 'שאלונים מותנים סקר סדנאות נסגרו',
                    courseCode: '034035'
                };
                const cThermo = state.courses && (state.courses['034035'] || state.courses['34035'] || state.courses['00340035']);
                if (cThermo && Array.isArray(cThermo.tasks)) {
                    cThermo.tasks = cThermo.tasks.filter(t => {
                        if (!t) return false;
                        const tid = String(t.id || '');
                        const mUid = String(t.moodleUid || '');
                        const mEv = String(t.moodleEventId || '');
                        const title = String(t.title || '');
                        if (tid.includes('32077') || mUid.startsWith('32077@') || mEv === '32077') return false;
                        if (/שאלונים\s+מותנים|סקר\s+סדנאות/i.test(title)) return false;
                        return true;
                    });
                }
                state.migrationsApplied.purge_thermo_survey_32077_v3216 = true;
            }
        }
        // v3.2.13: Purge untouched placeholder seed tasks & non-task lecture/Zoom links across all synced accounts
        if (state && state.courses && typeof state.courses === 'object') {
            const isPlaceholderTask = (t) => {
                if (!t || typeof t !== 'object') return false;
                if (t.completed === true || t.status === 'done' || t.status === 'completed' || t.status === 'submitted') return false;
                if (t.statusUpdatedAt) return false;
                if (t.moodleUid || t.moodleUrl) return false;
                if (t.source === 'manual') return false;
                if (t.dueDate && String(t.dueDate).trim()) return false;
                if (t.notes && String(t.notes).trim()) return false;
                if (t.grade !== undefined && t.grade !== null && t.grade !== '') return false;
                return /^[0-9a-zA-Z]+_(h\d+|p\d+|ex)$/.test(String(t.id || ''));
            };
            const isLectureOrZoomLink = (t) => {
                if (!t || typeof t !== 'object') return false;
                const title = String(t.title || '').trim();
                const url = String(t.moodleUrl || t.url || '').trim();
                if (window.MoodleSync && typeof window.MoodleSync.isNonActionableTaskItem === 'function') {
                    const flagged = window.MoodleSync.isNonActionableTaskItem(title, url);
                    if (flagged && (t.source !== 'manual' || /(קישור\s+ל?(הרצא|זום)|זום|zoom|panopto|פנופטו)/i.test(title))) {
                        return true;
                    }
                    return false;
                }
                if (/(זום|zoom|פנופטו|panopto|קישור\s+ל?(הרצא|זום|תרגול)|לינק\s+ל?(הרצא|זום|תרגול)|הרצא(ה|ות)\s+מוקלט|הקלט(ה|ות)\s+הרצא|lecture\s+link|zoom\s+link)/i.test(title)) {
                    return true;
                }
                if (/(zoom\.us|technion\.zoom|panopto\.eu|panopto\.com|\/mod\/zoom\/|\/mod\/bigbluebuttonbn\/)/i.test(url)) {
                    return true;
                }
                if (!/מילואי|3010|צו\s*8/i.test(title) && !/שאלון\s*hw/i.test(title)) {
                    if (
                        /שאלת[\s\-־]*סקר|שאלונים\s+מותנים|סקר\s+(סדנאות|הוראה|מיקום|בנוגע)/i.test(title) ||
                        (/(שאלון|שאלונים|סקר)/i.test(title) && /(?:^|\s)(נסגר|נסגרה|נסגרת|נסגרו)\s*$/i.test(title))
                    ) {
                        return true;
                    }
                }
                return false;
            };
            Object.values(state.courses).forEach(course => {
                if (!course || !Array.isArray(course.tasks) || course.tasks.length === 0) return;
                course.tasks = course.tasks.filter(t => !isPlaceholderTask(t) && !isLectureOrZoomLink(t));
            });
        }
        return state;
    }

    function isCapacitorOrNative() {
        return typeof window !== 'undefined' && !!(window.Capacitor || (window.location && window.location.protocol === 'capacitor:'));
    }

    function getPreloadedUserState() {
        try {
            if (typeof window !== 'undefined' && window.PRELOADED_USER_STATE && window.PRELOADED_USER_STATE.courses) {
                return window.PRELOADED_USER_STATE;
            }
            if (typeof PRELOADED_USER_STATE !== 'undefined' && PRELOADED_USER_STATE && PRELOADED_USER_STATE.courses) {
                return PRELOADED_USER_STATE;
            }
        } catch (e) {}
        return null;
    }

    function clearNativeWidgetsIfAvailable() {
        try {
            if (typeof window !== 'undefined' && window.SemesteroWidgetBridge) {
                if (typeof window.SemesteroWidgetBridge.clearWidgetData === 'function') {
                    window.SemesteroWidgetBridge.clearWidgetData();
                }
            }
        } catch (e) {}
    }

    const AuthSync = {
        // Synchronize active runtime integration keys strictly to the active user (and purge cross-session leaks)
        syncScopedIntegrationKeys(uid, stateObj) {
            const safeUid = (uid && uid !== 'guest' && hasValidSessionProof(uid)) ? uid : 'guest';
            try {
                // Always remove legacy global unscoped PII keys
                localStorage.removeItem('ast_persistent_user_phone');
                localStorage.removeItem('atlas_me_moodle_sync_default');

                if (safeUid === 'guest') {
                    localStorage.removeItem('ast_cheesefork_url');
                    localStorage.removeItem('ast_moodle_calendar_url');
                    localStorage.removeItem('ast_user_phone_guest');
                    localStorage.removeItem('ast_cheesefork_url_guest');
                    localStorage.removeItem('ast_moodle_calendar_url_guest');
                    if (typeof window !== 'undefined' && window.MoodleSync && window.MoodleSync.config) {
                        window.MoodleSync.config.url = '';
                    }
                    clearNativeWidgetsIfAvailable();
                    return;
                }

                // Authenticated user: restore only THEIR scoped integration URLs/phone
                const userCf = (stateObj && stateObj.userProfile && stateObj.userProfile.cheeseforkUrl) || localStorage.getItem(getScopedCheeseForkKey(safeUid)) || '';
                const userMoodle = (stateObj && stateObj.moodleCalendarUrl) || localStorage.getItem(getScopedMoodleKey(safeUid)) || '';
                const userPhone = (stateObj && stateObj.userProfile && stateObj.userProfile.phone) || localStorage.getItem(getScopedPhoneKey(safeUid)) || '';

                if (userPhone) {
                    localStorage.setItem(getScopedPhoneKey(safeUid), userPhone);
                }
                if (userCf) {
                    localStorage.setItem(getScopedCheeseForkKey(safeUid), userCf);
                    localStorage.setItem('ast_cheesefork_url', userCf);
                    if (typeof window !== 'undefined' && window.SemesteroWidgetBridge && typeof window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl === 'function') {
                        window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl(userCf);
                    }
                } else {
                    localStorage.removeItem('ast_cheesefork_url');
                    if (typeof window !== 'undefined' && window.SemesteroWidgetBridge && typeof window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl === 'function') {
                        window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl('https://cheesefork.cf/');
                    }
                }

                if (userMoodle) {
                    localStorage.setItem(getScopedMoodleKey(safeUid), userMoodle);
                    localStorage.setItem('ast_moodle_calendar_url', userMoodle);
                    if (typeof window !== 'undefined' && window.MoodleSync && window.MoodleSync.config) {
                        window.MoodleSync.config.url = userMoodle;
                        if (typeof window.MoodleSync.saveConfig === 'function') window.MoodleSync.saveConfig();
                        if (userMoodle && typeof window.MoodleSync.triggerThrottledAutoSync === 'function') {
                            setTimeout(() => {
                                window.MoodleSync.triggerThrottledAutoSync('auth_ready');
                            }, 250);
                        }
                    }
                } else {
                    localStorage.removeItem('ast_moodle_calendar_url');
                    if (typeof window !== 'undefined' && window.MoodleSync && window.MoodleSync.config) {
                        window.MoodleSync.config.url = '';
                    }
                }
            } catch (e) {}
        },

        // Initialize zero-default user auth & cloud sync
        init() {
            // Always purge legacy unscoped global phone key so it can never leak across accounts
            try {
                localStorage.removeItem('ast_persistent_user_phone');
            } catch (e) {}

            let sessionUser = localStorage.getItem(SESSION_USER_KEY);

            // ZERO-DEFAULT ACCOUNT LAW:
            // Never auto-login into adir_moshe or any specific user on Web, Capacitor APK, Electron, or via URL query params.
            // Furthermore, retroactively evict any pre-existing unverified session (e.g. APK installs from v2.7.9-v2.8.7).
            if (!sessionUser || sessionUser === 'guest') {
                sessionUser = 'guest';
                localStorage.setItem(SESSION_USER_KEY, 'guest');
                clearSessionProof();
                if (isCapacitorOrNative()) {
                    try {
                        localStorage.removeItem(LEGACY_SAVE_KEY);
                        localStorage.removeItem('atlas_me_custom_degree_plan_v2_adir');
                        localStorage.removeItem('atlas_me_custom_degree_plan_v1_adir');
                        localStorage.removeItem('atlas_me_custom_degree_plan_v2');
                        localStorage.removeItem('atlas_me_custom_degree_plan_v1');
                    } catch (e) {}
                    clearNativeWidgetsIfAvailable();
                }
            } else if (!hasValidSessionProof(sessionUser)) {
                console.warn('[AuthSync Security] Evicting unverified session lacking cryptographic auth proof:', sessionUser);
                const evictedUid = sessionUser;
                sessionUser = 'guest';
                localStorage.setItem(SESSION_USER_KEY, 'guest');
                clearSessionProof();
                try {
                    localStorage.removeItem('ast_cheesefork_url');
                    localStorage.removeItem('ast_moodle_calendar_url');
                    localStorage.removeItem('atlas_me_moodle_sync_default');
                    localStorage.removeItem('atlas_me_custom_degree_plan_v2');
                    localStorage.removeItem('atlas_me_custom_degree_plan_v1');
                    if (evictedUid === 'adir_moshe') {
                        localStorage.removeItem('atlas_me_custom_degree_plan_v2_adir');
                        localStorage.removeItem('atlas_me_custom_degree_plan_v1_adir');
                        if (isCapacitorOrNative()) {
                            localStorage.removeItem(LEGACY_SAVE_KEY);
                        }
                    }
                } catch (e) {}
                if (typeof window !== 'undefined' && window.MoodleSync && window.MoodleSync.config) {
                    window.MoodleSync.config.url = '';
                }
                clearNativeWidgetsIfAvailable();
            } else if (sessionUser === 'adir_moshe') {
                // Verified Adir session with valid cryptographic proof
                try {
                    localStorage.setItem('ast_is_developer_device', 'true');
                    if (!localStorage.getItem('ast_profile_adir_moshe')) {
                        localStorage.setItem('ast_profile_adir_moshe', 'true');
                    }
                } catch (e) {}
            }

            this.initSupabaseFromStorage();
            this.updateHudAuthControls();
            console.log('[AuthSync] Initialized. Logged in:', this.isLoggedIn() ? this.getActiveUser().name : 'אורח (Logged Out)');

            // Auto-trigger auth modal (login prompt) on entrance for unauthenticated visitors
            try {
                const isQaTest = typeof window !== 'undefined' && window.location && window.location.search && window.location.search.includes('qa_health_test');
                const dismissed = sessionStorage.getItem('ast_auth_prompt_dismissed') === 'true';
                if (!isQaTest && !dismissed && !this.isLoggedIn()) {
                    setTimeout(() => {
                        this.openAuthModal('login');
                    }, 1000);
                }
            } catch (e) {}
        },

        // Check if currently authenticated (requires BOTH non-guest user AND valid cryptographic session proof)
        isLoggedIn() {
            const uid = localStorage.getItem(SESSION_USER_KEY);
            return !!(uid && uid !== 'guest' && hasValidSessionProof(uid));
        },

        // Get active user object
        getActiveUser() {
            if (!this.isLoggedIn()) {
                let guestProfile = {};
                try {
                    guestProfile = JSON.parse(localStorage.getItem('ast_profile_guest') || '{}');
                } catch (e) {}
                return { 
                    id: 'guest', 
                    name: guestProfile.name || 'אורח', 
                    avatar: guestProfile.avatar || '🎓', 
                    role: 'guest', 
                    startingSemester: 1 
                };
            }
            const uid = localStorage.getItem(SESSION_USER_KEY);
            const currentSem = (window.gameState && window.gameState.currentActiveSemester) ? window.gameState.currentActiveSemester : 1;

            let scopedPhone = '';
            try {
                scopedPhone = localStorage.getItem(getScopedPhoneKey(uid)) || '';
            } catch (e) {}
            const statePhone = (window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || '';
            const fallbackPhone = scopedPhone || (uid !== 'adir_moshe' && isDevPhoneDigest(statePhone) ? '' : statePhone) || '';

            if (uid === 'adir_moshe') {
                let customProfile = null;
                try {
                    const saved = localStorage.getItem('ast_profile_' + uid);
                    if (saved && saved !== 'true') customProfile = JSON.parse(saved);
                } catch (e) {}

                const base = Object.assign({
                    id: 'adir_moshe',
                    name: 'אדיר משה',
                    email: 'adir.moshe@campus.technion.ac.il',
                    phone: scopedPhone || fallbackPhone,
                    avatar: '🎓',
                    avatarImg: 'adir_avatar_small.webp?v=2.3.1',
                    role: 'developer',
                    startingSemester: (window.gameState && window.gameState.currentActiveSemester) ? window.gameState.currentActiveSemester : 3
                }, customProfile || {});
                if (scopedPhone) base.phone = scopedPhone;
                else if (!base.phone && fallbackPhone) base.phone = fallbackPhone;
                base.isInternationalStudent = Boolean(
                    base.isInternationalStudent ||
                    (window.gameState && window.gameState.isInternationalStudent) ||
                    (window.gameState && window.gameState.userProfile && window.gameState.userProfile.isInternationalStudent)
                );
                return base;
            }
            try {
                const saved = localStorage.getItem('ast_profile_' + uid);
                if (saved) {
                    let parsed = JSON.parse(saved);
                    parsed = sanitizeInboundState(parsed, uid);
                    if (window.gameState && window.gameState.currentActiveSemester) {
                        parsed.startingSemester = window.gameState.currentActiveSemester;
                    }
                    if (scopedPhone) parsed.phone = scopedPhone;
                    else if (!parsed.phone && fallbackPhone) parsed.phone = fallbackPhone;
                    if (!parsed.avatar) parsed.avatar = '🎓';
                    parsed.isInternationalStudent = Boolean(
                        parsed.isInternationalStudent ||
                        (window.gameState && window.gameState.isInternationalStudent) ||
                        (window.gameState && window.gameState.userProfile && window.gameState.userProfile.isInternationalStudent)
                    );
                    return parsed;
                }
            } catch (e) {}

            return {
                id: uid,
                name: (window.gameState && window.gameState.student_name) ? window.gameState.student_name : 'סטודנט להנדסת מכונות',
                email: '',
                phone: fallbackPhone,
                avatar: '🎓',
                role: 'student',
                startingSemester: currentSem,
                isInternationalStudent: Boolean((window.gameState && window.gameState.isInternationalStudent) || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.isInternationalStudent))
            };
        },

        // Check if active account is Adir Moshe (strictly verified via user_id AND cryptographic proof)
        isAdirActive() {
            if (!this.isLoggedIn()) return false;
            const uid = localStorage.getItem(SESSION_USER_KEY);
            return uid === 'adir_moshe' && hasValidSessionProof('adir_moshe');
        },

        // Get storage key for active user
        getUserStorageKey(userId) {
            if (userId === 'adir_moshe') {
                return LEGACY_SAVE_KEY;
            }
            return 'ast_user_state_' + userId;
        },

        // Load state for active user (persists in user's browser localStorage even if logged out)
        loadActiveUserState() {
            const user = this.getActiveUser();
            const key = this.getUserStorageKey(user.id);
            const saved = localStorage.getItem(key);

            if (saved) {
                try {
                    const parsed = JSON.parse(saved);
                    // Contamination purge for guest / non-developer:
                    // If a guest state contains developer's old test signature or contaminated preloaded data:
                    if (user.id === 'guest' || user.id !== 'adir_moshe') {
                        const hasAdirPlan = parsed && parsed.degreePlan && Array.isArray(parsed.degreePlan) && (
                            parsed.degreePlan.some(s => s.semester === 1 && (s.courses || []).some(c => c.code === '02340128' || c.code === '234128')) ||
                            (
                                parsed.degreePlan.some(s => s.semester === 1 && (s.courses || []).some(c => c.code === '01140051' || c.code === '114051')) &&
                                parsed.degreePlan.some(s => s.semester === 2 && (s.courses || []).some(c => c.code === '01250013' || c.code === '125013')) &&
                                parsed.degreePlan.some(s => s.semester === 3 && (s.courses || []).some(c => c.code === '03940805'))
                            )
                        );
                        const hasAdirGradesOrCourses = parsed && parsed.courses && (
                            (parsed.courses['114051'] && parsed.courses['114051'].semester === 1 && parsed.courses['114051'].grade === 100) ||
                            (parsed.courses['125013'] && parsed.courses['125013'].semester === 2 && parsed.courses['125013'].grade === 94) ||
                            (parsed.courses['03940805'] && parsed.courses['03940805'].grade === 98)
                        );
                        const isContaminated = (
                            parsed.characterClass === 'סטודנט למדעי המחשב' ||
                            (parsed.completedCourses >= 10 && (parsed.gpa >= 86 || parsed.credits >= 38)) ||
                            hasAdirPlan ||
                            hasAdirGradesOrCourses
                        );
                        if (isContaminated) {
                            console.warn('[AuthSync] Detected contaminated guest/student state. Purging and resetting to clean curriculum...');
                            localStorage.removeItem(key);
                            localStorage.removeItem('atlas_me_custom_degree_plan_v2_guest');
                            localStorage.removeItem('atlas_me_custom_degree_plan_v1_guest');
                            localStorage.removeItem(`atlas_me_custom_degree_plan_v2_${user.id}`);
                            localStorage.removeItem(`atlas_me_custom_degree_plan_v1_${user.id}`);
                        } else if (parsed && parsed.courses && Object.keys(parsed.courses).length > 0) {
                            if (hasAdirPlan) {
                                delete parsed.degreePlan;
                                delete parsed.degreePlanUnassigned;
                            }
                            return parsed;
                        }
                    } else if (parsed && parsed.courses && Object.keys(parsed.courses).length > 0) {
                        if (user.id === 'adir_moshe') {
                            const isAdirCorrupted = !parsed.gpa || parsed.gpa === 0 || !parsed.courses['104041'] || !parsed.courses['104041'].grade;
                            if (isAdirCorrupted) {
                                console.warn('[AuthSync] Adir Moshe local save is corrupted/reset. Restoring from PRELOADED_USER_STATE...');
                                const preloaded = getPreloadedUserState();
                                if (preloaded) {
                                    const restored = JSON.parse(JSON.stringify(preloaded));
                                    localStorage.setItem(key, JSON.stringify(restored));
                                    localStorage.setItem(LEGACY_SAVE_KEY, JSON.stringify(restored));
                                    return restored;
                                }
                            }
                        }
                        return parsed;
                    }
                } catch (e) {
                    console.error('[AuthSync] Failed to parse local state:', e);
                }
            }

            // Fallback for Adir Moshe ONLY
            if (user.id === 'adir_moshe') {
                const preloaded = getPreloadedUserState();
                if (preloaded) {
                    const restored = JSON.parse(JSON.stringify(preloaded));
                    localStorage.setItem(key, JSON.stringify(restored));
                    localStorage.setItem(LEGACY_SAVE_KEY, JSON.stringify(restored));
                    return restored;
                }
            }

            // Clean syllabus template for fresh student or guest
            if (typeof window.getCleanCurriculumState === 'function') {
                const cleanState = window.getCleanCurriculumState(user.startingSemester || 1);
                cleanState.student_name = user.name || (user.id === 'guest' ? 'אורח' : 'סטודנט');
                cleanState.characterClass = 'סטודנט להנדסת מכונות - הטכניון';
                return cleanState;
            }
            return null;
        },

        // Save state for active user
        saveActiveUserState(state, options = {}) {
            if (!state) return;
            const user = this.getActiveUser();
            const key = this.getUserStorageKey(user.id);
            const skipCloud = !!(options && options.skipCloudSync) || !!(typeof window !== 'undefined' && window._isInitialBootLoading);
            try {
                state = sanitizeInboundState(state, user.id);
                if (!skipCloud) {
                    state.lastModified = Math.max(state.lastModified || 0, Date.now());
                } else if (!state.lastModified) {
                    state.lastModified = 0;
                }

                if (user.id && user.id !== 'guest') {
                    const scopedPhone = localStorage.getItem(getScopedPhoneKey(user.id));
                    if (scopedPhone) {
                        if (!state.userProfile) state.userProfile = {};
                        if (!state.userProfile.phone) state.userProfile.phone = scopedPhone;
                    }
                }

                // Ensure student state preserves hashed password digest and student_name (never plaintext password)
                if (user.id !== 'adir_moshe' && user.id !== 'guest') {
                    if (!state.student_name && user.name) state.student_name = user.name;
                    if (!state.account_password_hash) {
                        try {
                            const prof = JSON.parse(localStorage.getItem('ast_profile_' + user.id) || '{}');
                            if (prof.passwordHash) {
                                state.account_password_hash = prof.passwordHash;
                            } else if (prof.password) {
                                state.account_password_hash = hashUserPassword(user.id, prof.password);
                            } else if (state.account_password) {
                                state.account_password_hash = hashUserPassword(user.id, state.account_password);
                            }
                        } catch (e) {}
                    }
                    if (state.account_password_hash && state.account_password) {
                        delete state.account_password;
                    }
                }
                localStorage.setItem(key, JSON.stringify(state));
                if (user.id === 'adir_moshe' && this.isAdirActive()) {
                    localStorage.setItem(LEGACY_SAVE_KEY, JSON.stringify(state));
                }
                if (!skipCloud && this.isLoggedIn()) {
                    this.triggerDebouncedCloudSync(state);
                }
            } catch (e) {
                console.error('[AuthSync] Failed to save state locally:', e);
            }
        },

        // Helper for non-blocking auth feedback
        _notifyFeedback(msg, type = 'warning') {
            if (typeof showHudToast === 'function') {
                showHudToast(msg, type);
            } else if (typeof showToastNotification === 'function') {
                showToastNotification(msg, type);
            } else {
                console.warn('[AuthSync]', msg);
            }
        },

        // Login with Identifier (username/email) and Password
        async loginWithPassword(identifier, password) {
            const cleanUser = (identifier || '').trim();
            const cleanPass = (password || '').trim();

            if (!cleanUser) {
                this._notifyFeedback('נא להזין שם משתמש או אימייל.', 'warning');
                return false;
            }
            if (!cleanPass) {
                this._notifyFeedback('נא להזין סיסמה.', 'warning');
                return false;
            }

            const rlCheck = checkAuthRateLimit();
            if (!rlCheck.allowed) {
                this._notifyFeedback(`יותר מדי ניסיונות כושלים. המערכת נעולה זמנית למשך ${rlCheck.remainingSec} שניות להגנה מפני ניסיונות פריצה.`, 'error');
                return false;
            }

            const cleanUserLower = cleanUser.toLowerCase();
            const isAdirIdentifier = isExactAdirIdentifier(cleanUser);

            // 1. Check Salted SHA-256 Master Password for Developer Adir Moshe ONLY on exact Adir identifier
            if (isMasterPassword(cleanPass) && isAdirIdentifier) {
                clearAuthFailures();
                issueSessionProof('adir_moshe');
                localStorage.setItem(SESSION_USER_KEY, 'adir_moshe');
                try {
                    localStorage.setItem('ast_profile_adir_moshe', 'true');
                    localStorage.setItem('ast_is_developer_device', 'true');
                } catch (e) {}

                const localState = this.loadActiveUserState();
                if (window.setGlobalGameState && localState && localState.courses) {
                    window.setGlobalGameState(localState);
                }
                this.syncScopedIntegrationKeys('adir_moshe', localState);

                this.setupRealtimeSubscription();
                await this.pullLatestStateFromCloud(true);
                this.refreshAllAppViews();
                this.updateHudAuthControls();
                this.closeAuthModal();
                if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                    window.SiteAnalytics.updateSettingsPills();
                    if (typeof window.SiteAnalytics.fetchStats === 'function') {
                        window.SiteAnalytics.fetchStats();
                    }
                }
                this._notifyFeedback('שלום אדיר! התחברת בהצלחה 🎓', 'success');
                return true;
            }

            // Reject developer master passwords for any non-Adir account
            if (isMasterPassword(cleanPass) && !isAdirIdentifier) {
                recordAuthFailure();
                this._notifyFeedback('סיסמה שגויה לחשבון זה.', 'error');
                return false;
            }

            // Reject wrong password for Adir identifiers immediately (never fall through to student query)
            if (isAdirIdentifier) {
                recordAuthFailure();
                this._notifyFeedback('סיסמה שגויה לחשבון זה.', 'error');
                return false;
            }

            // Dedicated QA tester isolated sandbox (requires exact identifier AND QA password hash)
            if (cleanUserLower === 'qa_tester') {
                if (sha256Hex(AUTH_SALT + cleanPass) === QA_PASSWORD_HASH) {
                    clearAuthFailures();
                    return this.loginAsQA(cleanPass);
                }
                recordAuthFailure();
                this._notifyFeedback('סיסמה שגויה לחשבון בדיקות QA.', 'error');
                return false;
            }

            // Local offline fallback if matching student account exists locally
            let localMatch = null;
            try {
                Object.keys(localStorage).forEach(k => {
                    if (k.startsWith('ast_profile_') && k !== 'ast_profile_guest' && k !== 'ast_profile_adir_moshe') {
                        const prof = JSON.parse(localStorage.getItem(k) || '{}');
                        const pName = (prof.name || '').trim().toLowerCase();
                        const pEmail = (prof.email || '').trim().toLowerCase();
                        const pId = (prof.id || '').trim().toLowerCase();
                        if (pName === cleanUserLower || pEmail === cleanUserLower || pId === cleanUserLower) {
                            if (verifyUserPassword(prof.id, cleanPass, prof)) {
                                localMatch = prof;
                            }
                        }
                    }
                });
            } catch (e) {}

            if (localMatch && !supabaseClient) {
                clearAuthFailures();
                issueSessionProof(localMatch.id);
                localStorage.setItem(SESSION_USER_KEY, localMatch.id);
                const localStateKey = this.getUserStorageKey(localMatch.id);
                const localState = sanitizeInboundState(JSON.parse(localStorage.getItem(localStateKey) || '{}'), localMatch.id);
                this.syncScopedIntegrationKeys(localMatch.id, localState);
                if (window.setGlobalGameState && localState && localState.courses) {
                    window.setGlobalGameState(localState);
                }
                this.refreshAllAppViews();
                this.updateHudAuthControls();
                this.closeAuthModal();
                if (typeof showHudToast === 'function') {
                    showHudToast('התחברת בהצלחה! שלום ' + localMatch.name + ' 🚀', 'success');
                }
                return true;
            }

            // 2. Check Registered Students via Supabase Cloud
            if (!supabaseClient) {
                this._notifyFeedback('חיבור הענן אינו זמין כרגע. נסה שוב בעוד מספר שניות.', 'warning');
                return false;
            }

            const safePgIdent = sanitizePostgrestLiteral(cleanUserLower);
            if (!safePgIdent) {
                recordAuthFailure();
                this._notifyFeedback('נא להזין שם משתמש או אימייל תקין ללא תווי סינון מיוחדים.', 'warning');
                return false;
            }

            try {
                // Targeted point-query by sanitized identifier (user_id, user_name, or user_email) - zero PostgREST wildcard injection
                const { data, error } = await supabaseClient
                    .from('user_states')
                    .select('user_id, user_name, user_email, state_json, updated_at')
                    .or(`user_id.ilike.${safePgIdent},user_name.ilike.${safePgIdent},user_email.ilike.${safePgIdent}`);
                if (error || !data || data.length === 0) {
                    recordAuthFailure();
                    if (typeof alert === 'function') alert('לא נמצאו משתמשים בענן. וודא שהפרטים נכונים או הירשם כסטודנט חדש.');
                    return false;
                }

                // Exact case-insensitive match ONLY (no substring .includes() matching, no empty wildcard)
                const matchedRows = data.filter(row => {
                    if (!row || !row.user_id || row.user_id === 'adir_moshe' || row.user_id.startsWith('__')) return false;
                    const rName = (row.user_name || '').trim().toLowerCase();
                    const rEmail = (row.user_email || '').trim().toLowerCase();
                    const rId = (row.user_id || '').trim().toLowerCase();
                    return (rName && rName === cleanUserLower) ||
                           (rEmail && rEmail === cleanUserLower) ||
                           (rId && rId === cleanUserLower);
                });

                if (matchedRows.length === 0) {
                    recordAuthFailure();
                    if (typeof alert === 'function') alert('לא נמצא משתמש תואם לשם או אימייל זה. וודא שהפרטים נכונים או הירשם כסטודנט חדש.');
                    return false;
                }

                // Sort candidates by most recently updated
                matchedRows.sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));

                // Verify password strictly via salted SHA-256 hash (or legacy plaintext for transparent migration)
                const matched = matchedRows.find(row => verifyUserPassword(row.user_id, cleanPass, row.state_json));

                if (!matched) {
                    recordAuthFailure();
                    if (typeof alert === 'function') alert('סיסמה שגויה. נסה שוב, או לחץ על "שכחת סיסמה?" להגדרה מחדש.');
                    return false;
                }

                clearAuthFailures();

                const computedHash = hashUserPassword(matched.user_id, cleanPass);
                matched.state_json = sanitizeInboundState(matched.state_json || {}, matched.user_id);

                // Transparent migration from legacy plaintext account_password -> salted SHA-256 digest
                if (!matched.state_json.account_password_hash || matched.state_json.account_password || matched.state_json.password) {
                    matched.state_json.account_password_hash = computedHash;
                    delete matched.state_json.account_password;
                    delete matched.state_json.password;
                    try {
                        await supabaseClient.from('user_states').update({
                            state_json: matched.state_json,
                            updated_at: new Date().toISOString()
                        }).eq('user_id', matched.user_id);
                    } catch (e) {}
                }

                // Login successful — issue cryptographic session proof
                issueSessionProof(matched.user_id);
                localStorage.setItem(SESSION_USER_KEY, matched.user_id);
                localStorage.setItem('ast_profile_' + matched.user_id, JSON.stringify({
                    id: matched.user_id,
                    name: matched.user_name || 'סטודנט',
                    email: matched.user_email || '',
                    passwordHash: computedHash,
                    avatar: (matched.state_json && matched.state_json.avatar) || '👤',
                    role: 'student',
                    startingSemester: matched.state_json && matched.state_json.currentActiveSemester ? matched.state_json.currentActiveSemester : 1
                }));

                const key = this.getUserStorageKey(matched.user_id);
                const stateToApply = matched.state_json;
                localStorage.setItem(key, JSON.stringify(stateToApply));
                this.syncScopedIntegrationKeys(matched.user_id, stateToApply);

                if (window.setGlobalGameState) {
                    window.setGlobalGameState(stateToApply);
                }

                if (stateToApply && stateToApply.degreePlan && Array.isArray(stateToApply.degreePlan)) {
                    if (window.DegreePlanner && typeof window.DegreePlanner.adoptPlanFromState === 'function') {
                        window.DegreePlanner.adoptPlanFromState(stateToApply.degreePlan, stateToApply.degreePlanUnassigned);
                    }
                } else {
                    if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                        window.DegreePlanner.resetToCleanSyllabus();
                    }
                }

                this.setupRealtimeSubscription();
                this.refreshAllAppViews();
                this.updateHudAuthControls();
                this.closeAuthModal();

                if (typeof showHudToast === 'function') {
                    showHudToast('התחברת בהצלחה! שלום ' + matched.user_name + ' 🚀', 'success');
                } else if (typeof alert === 'function') {
                    alert('התחברת בהצלחה!');
                }
                return true;
            } catch (err) {
                console.error('[AuthSync] Login error:', err);
                if (typeof alert === 'function') alert('אירעה שגיאה בעת ההתחברות: ' + err.message);
                return false;
            }
        },

        // Dedicated QA user login (Student isolation mode - gated by QA_PASSWORD_HASH)
        loginAsQA(qaPassword) {
            if (!qaPassword || sha256Hex(AUTH_SALT + String(qaPassword).trim()) !== QA_PASSWORD_HASH) {
                console.warn('[AuthSync Security] Blocked unauthorized loginAsQA invocation without valid QA credentials.');
                return false;
            }

            let qaProfile = null;
            try {
                Object.keys(localStorage).forEach(k => {
                    if (k.startsWith('ast_profile_') && k !== 'ast_profile_adir_moshe' && k !== 'ast_profile_guest') {
                        const prof = JSON.parse(localStorage.getItem(k) || '{}');
                        if (prof.name && prof.name.includes('בודק איכות')) qaProfile = prof;
                    }
                });
            } catch(e) {}

            const qaId = qaProfile ? qaProfile.id : 'student_mvbfvvtuf9w';
            const qaName = qaProfile ? qaProfile.name : 'בודק איכות QA';
            const qaEmail = qaProfile ? qaProfile.email : 'qa_tester_1792183672290@semestero.local';

            issueSessionProof(qaId);
            localStorage.setItem(SESSION_USER_KEY, qaId);
            localStorage.setItem('ast_profile_' + qaId, JSON.stringify({
                id: qaId,
                name: qaName,
                email: qaEmail,
                role: 'student',
                startingSemester: 3,
                avatar: '🧪'
            }));

            const key = this.getUserStorageKey(qaId);
            let state = null;
            try {
                state = JSON.parse(localStorage.getItem(key) || 'null');
            } catch(e) {}

            if (!state || !state.courses || Object.keys(state.courses).length === 0) {
                if (typeof window.getCleanCurriculumState === 'function') {
                    state = window.getCleanCurriculumState(3);
                } else {
                    state = { courses: {}, credits: 0, gpa: 0 };
                }
                state.student_name = qaName;
                state.characterClass = 'בודק איכות QA - הטכניון';
                state.currentActiveSemester = 3;
                localStorage.setItem(key, JSON.stringify(state));
            }

            this.syncScopedIntegrationKeys(qaId, state);

            if (window.setGlobalGameState) {
                window.setGlobalGameState(state);
            }

            this.refreshAllAppViews();
            this.updateHudAuthControls();
            this.closeAuthModal();
            if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                window.SiteAnalytics.updateSettingsPills();
            }
            if (typeof showHudToast === 'function') {
                showHudToast('מחובר כעת כ-בודק איכות QA 🧪 (סביבת בדיקות מבודדת ובטוחה)', 'success');
            }
            return true;
        },

        // Reset password for existing student account (requires BOTH exact registered name AND exact registered email; developer account is locked)
        async resetPassword(identifier, newPassword, confirmEmail) {
            const cleanId = (identifier || '').trim().toLowerCase();
            const cleanEmail = (confirmEmail || '').trim().toLowerCase();
            const cleanPass = (newPassword || '').trim();

            if (isExactAdirIdentifier(cleanId) || isExactAdirIdentifier(cleanEmail)) {
                recordAuthFailure();
                if (typeof alert === 'function') alert('לא ניתן לאפס סיסמה לחשבון המפתח הראשי.');
                return false;
            }
            if (!cleanId) {
                if (typeof alert === 'function') alert('נא להזין את השם המלא כפי שנרשם בחשבון.');
                return false;
            }
            if (!cleanEmail || !cleanEmail.includes('@')) {
                if (typeof alert === 'function') alert('נא להזין את כתובת האימייל הרשומה בחשבון לאימות זהות.');
                return false;
            }
            if (!cleanPass || cleanPass.length < 4) {
                if (typeof alert === 'function') alert('נא להזין סיסמה חדשה בת 4 תווים לפחות.');
                return false;
            }
            const rlCheck = checkAuthRateLimit();
            if (!rlCheck.allowed) {
                if (typeof alert === 'function') alert(`יותר מדי ניסיונות כושלים. המערכת נעולה זמנית למשך ${rlCheck.remainingSec} שניות להגנה מפני ניסיונות פריצה.`);
                return false;
            }
            if (!supabaseClient) {
                if (typeof alert === 'function') alert('חיבור הענן אינו זמין כרגע. נסה שוב בעוד מספר שניות.');
                return false;
            }

            const safeResetEmail = sanitizePostgrestLiteral(cleanEmail);
            if (!safeResetEmail) {
                recordAuthFailure();
                if (typeof alert === 'function') alert('כתובת אימייל אינה תקינה.');
                return false;
            }

            try {
                // Targeted point-query strictly by sanitized registered user_email
                const { data, error } = await supabaseClient
                    .from('user_states')
                    .select('user_id, user_name, user_email, state_json, updated_at')
                    .ilike('user_email', safeResetEmail);
                if (error || !data || data.length === 0) {
                    recordAuthFailure();
                    if (typeof alert === 'function') alert('לא נמצאו משתמשים בענן עם כתובת אימייל זו.');
                    return false;
                }

                // Dual-factor exact verification: BOTH registered user_name (or user_id) AND registered user_email must match!
                const userRows = data.filter(row => {
                    if (!row || !row.user_id || row.user_id === 'adir_moshe' || row.user_id.startsWith('__')) return false;
                    const rName = (row.user_name || '').trim().toLowerCase();
                    const rEmail = (row.user_email || '').trim().toLowerCase();
                    const rId = (row.user_id || '').trim().toLowerCase();
                    if (!rEmail || rEmail !== cleanEmail) return false;
                    return (rName === cleanId || rId === cleanId);
                });

                if (userRows.length === 0) {
                    recordAuthFailure();
                    if (typeof alert === 'function') alert('פרטי האימות אינם תואמים לחשבון קיים (נדרשת התאמה מלאה של שם ואימייל רשום).');
                    return false;
                }

                userRows.sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
                const target = userRows[0];
                if (target.user_id === 'adir_moshe') {
                    return false;
                }

                const newHash = hashUserPassword(target.user_id, cleanPass);
                target.state_json = sanitizeInboundState(target.state_json || {}, target.user_id);
                target.state_json.account_password_hash = newHash;
                delete target.state_json.account_password;
                delete target.state_json.password;
                target.state_json.student_name = target.user_name;

                await supabaseClient.from('user_states').update({
                    state_json: target.state_json,
                    updated_at: new Date().toISOString()
                }).eq('user_id', target.user_id);

                // Auto-login into verified student account
                clearAuthFailures();
                issueSessionProof(target.user_id);
                localStorage.setItem(SESSION_USER_KEY, target.user_id);
                localStorage.setItem('ast_profile_' + target.user_id, JSON.stringify({
                    id: target.user_id,
                    name: target.user_name || 'סטודנט',
                    email: target.user_email,
                    passwordHash: newHash,
                    avatar: target.state_json.avatar || '👤',
                    role: 'student',
                    startingSemester: target.state_json.currentActiveSemester || 1
                }));

                const key = this.getUserStorageKey(target.user_id);
                localStorage.setItem(key, JSON.stringify(target.state_json));
                this.syncScopedIntegrationKeys(target.user_id, target.state_json);
                if (window.setGlobalGameState) {
                    window.setGlobalGameState(target.state_json);
                }

                this.setupRealtimeSubscription();
                this.refreshAllAppViews();
                this.updateHudAuthControls();
                this.closeAuthModal();

                if (typeof showHudToast === 'function') {
                    showHudToast('הסיסמה עודכנה בהצלחה! שלום ' + target.user_name + ' 🚀', 'success');
                } else if (typeof alert === 'function') {
                    alert('הסיסמה עודכנה בהצלחה!');
                }
                return true;
            } catch (e) {
                console.error('[AuthSync] Reset password error:', e);
                if (typeof alert === 'function') alert('שגיאה בעדכון הסיסמה: ' + e.message);
                return false;
            }
        },

        // Register a new student account
        async registerStudent(params) {
            const name = String(params.name || '').replace(/[<>]/g, '').trim();
            const password = (params.password || '').trim();
            const email = (params.email || '').trim();
            const startingSemester = Math.min(12, Math.max(1, parseInt(params.startingSemester, 10) || 1));
            const priorCompleted = params.priorCompleted || {};

            if (!name) {
                if (typeof alert === 'function') alert('נא להזין שם מלא.');
                return false;
            }
            if (!email || !email.includes('@')) {
                if (typeof alert === 'function') alert('נא להזין כתובת אימייל תקינה (חובה בהרשמה).');
                return false;
            }
            if (isExactAdirIdentifier(name) || isExactAdirIdentifier(email)) {
                if (typeof alert === 'function') alert('שם משתמש או אימייל זה שמורים במערכת. נא להתחבר במסך ההתחברות.');
                return false;
            }
            if (!password || password.length < 4) {
                if (typeof alert === 'function') alert('נא להזין סיסמה בת לפחות 4 תווים.');
                return false;
            }

            const safeRegEmail = sanitizePostgrestLiteral(email);
            const uid = 'student_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 3);
            if (supabaseClient && safeRegEmail) {
                try {
                    const { data: existingRows } = await supabaseClient
                        .from('user_states')
                        .select('user_id, user_email')
                        .ilike('user_email', safeRegEmail);
                    const exactConflict = (existingRows || []).some(r => (r.user_email || '').trim().toLowerCase() === email.toLowerCase());
                    if (exactConflict) {
                        if (typeof alert === 'function') alert('כתובת אימייל זו כבר רשומה במערכת. נא להתחבר לחשבון הקיים או לאפס סיסמה.');
                        return false;
                    }
                } catch (e) {}
            }

            let cleanState = null;
            if (typeof window.getCleanCurriculumState === 'function') {
                cleanState = window.getCleanCurriculumState(startingSemester, priorCompleted);
            } else {
                cleanState = { courses: {}, credits: 0, gpa: 0 };
            }
            const pwdHash = hashUserPassword(uid, password);
            cleanState.currentActiveSemester = startingSemester;
            cleanState.account_password_hash = pwdHash;
            cleanState.student_name = name;
            cleanState = sanitizeInboundState(cleanState, uid);

            // Push to Supabase Cloud
            if (supabaseClient) {
                try {
                    await supabaseClient.from('user_states').upsert({
                        user_id: uid,
                        user_name: name,
                        user_email: email,
                        state_json: cleanState,
                        updated_at: new Date().toISOString()
                    });
                } catch (e) {
                    console.warn('[AuthSync] Cloud register notice:', e);
                }
            }

            // Save locally with cryptographic session proof & strictly isolated integration keys
            issueSessionProof(uid);
            localStorage.setItem(SESSION_USER_KEY, uid);
            localStorage.setItem('ast_profile_' + uid, JSON.stringify({
                id: uid,
                name: name,
                email: email,
                passwordHash: pwdHash,
                avatar: '👤',
                role: 'student',
                startingSemester: startingSemester
            }));
            const key = this.getUserStorageKey(uid);
            localStorage.setItem(key, JSON.stringify(cleanState));
            this.syncScopedIntegrationKeys(uid, cleanState);

            if (window.setGlobalGameState) {
                window.setGlobalGameState(cleanState);
            }

            if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                window.DegreePlanner.resetToCleanSyllabus();
            }

            this.setupRealtimeSubscription();
            this.refreshAllAppViews();
            this.updateHudAuthControls();
            this.closeAuthModal();
            if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                window.SiteAnalytics.updateSettingsPills();
            }

            if (typeof showHudToast === 'function') {
                showHudToast('ברוך הבא ל-Semestero ME, ' + name + '! 🎉', 'success');
            } else if (typeof alert === 'function') {
                alert('החשבון נוצר בהצלחה!');
            }

            // Launch interactive guided tour right after successful registration
            setTimeout(() => {
                if (window.InteractiveTour && typeof window.InteractiveTour.startTour === 'function') {
                    window.InteractiveTour.startTour(0);
                } else if (typeof window.startInteractiveTour === 'function') {
                    window.startInteractiveTour(0);
                }
            }, 600);
            return true;
        },

        // Logout active user
        logout(skipConfirm = false) {
            if (!skipConfirm) {
                const hasCustomConfirmMock = typeof confirm === 'function' && !Function.prototype.toString.call(confirm).includes('[native code]');
                if (hasCustomConfirmMock) {
                    if (!confirm('האם אתה בטוח שברצונך להתנתק מהחשבון?')) return false;
                } else if (window.SemesteroDialog && typeof window.SemesteroDialog.confirm === 'function') {
                    window.SemesteroDialog.confirm({
                        title: 'התנתקות מהחשבון',
                        message: 'האם אתה בטוח שברצונך להתנתק מהחשבון?',
                        confirmText: 'התנתק',
                        danger: true
                    }).then((ok) => {
                        if (ok) this.logout(true);
                    });
                    return false;
                }
            }

            // 1. Unsubscribe from real-time channel
            if (realtimeChannel && supabaseClient) {
                try {
                    supabaseClient.removeChannel(realtimeChannel);
                } catch (e) {}
                realtimeChannel = null;
            }
            realtimeChannelStatus = 'CLOSED';
            lastKnownRemoteUpdatedAt = '';
            lastPullMetaCheckAt = 0;

            // 2. Clear cryptographic session proof, developer flags, active integration mirrors, and set explicit guest state
            clearSessionProof();
            localStorage.setItem(SESSION_USER_KEY, 'guest');
            try {
                localStorage.removeItem('atlas_me_custom_degree_plan_v2');
                localStorage.removeItem('atlas_me_custom_degree_plan_v1');
                localStorage.removeItem('atlas_me_custom_degree_plan_v2_guest');
                localStorage.removeItem('atlas_me_custom_degree_plan_v1_guest');
            } catch (e) {}
            this.syncScopedIntegrationKeys('guest', null);

            // 3. Reset to clean empty syllabus
            if (typeof window.getCleanCurriculumState === 'function') {
                const clean = window.getCleanCurriculumState(1);
                if (window.setGlobalGameState) {
                    window.setGlobalGameState(clean);
                }
            }

            // Reset DegreePlanner to official clean suggested syllabus
            if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                window.DegreePlanner.resetToCleanSyllabus();
            }

            // 4. Update UI
            this.refreshAllAppViews();
            this.updateHudAuthControls();
            this.closeAuthModal();
            if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                window.SiteAnalytics.updateSettingsPills();
            }

            this._notifyFeedback('התנתקת בהצלחה. להתחברות מחדש לחץ על "התחברות". 👋', 'info');
            return true;
        },

        // Update profile details (Name, Email, Phone, Semester, and optional Password)
        async updateUserProfile(params) {
            if (!this.isLoggedIn()) return false;
            const user = this.getActiveUser();
            const name = String(params.name || '').replace(/[<>]/g, '').trim();
            const email = (params.email || '').trim();
            const rawPhone = (params.phone || '').trim();
            const semester = Math.min(12, Math.max(1, parseInt(params.semester, 10) || 1));
            const password = (params.password || '').trim();

            if (!name) {
                if (typeof alert === 'function') alert('נא להזין שם מלא.');
                return false;
            }
            if (email && !email.includes('@')) {
                if (typeof alert === 'function') alert('נא להזין כתובת אימייל תקינה.');
                return false;
            }

            // Normalize phone number (Israeli 05X-XXXXXXX or standard international)
            let cleanPhone = rawPhone.replace(/[\s\-()]/g, '');
            if (cleanPhone) {
                if (/^05\d{8}$/.test(cleanPhone)) {
                    cleanPhone = cleanPhone.slice(0, 3) + '-' + cleanPhone.slice(3);
                } else if (/^\+9725\d{8}$/.test(cleanPhone)) {
                    cleanPhone = '0' + cleanPhone.slice(4, 6) + '-' + cleanPhone.slice(6);
                }
            } else {
                cleanPhone = '';
            }

            // Update strictly user-scoped phone storage (never unscoped global key)
            try {
                localStorage.removeItem('ast_persistent_user_phone');
                if (cleanPhone) {
                    localStorage.setItem(getScopedPhoneKey(user.id), cleanPhone);
                } else {
                    localStorage.removeItem(getScopedPhoneKey(user.id));
                }
            } catch (e) {}

            // Update in-memory state
            const state = (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState) || {};
            state.student_name = name;
            state.currentActiveSemester = semester;
            state.lastModified = Date.now();
            if (!state.userProfile) state.userProfile = {};
            state.userProfile.phone = cleanPhone;

            if (user.id !== 'adir_moshe') {
                if (password) {
                    state.account_password_hash = hashUserPassword(user.id, password);
                    delete state.account_password;
                } else if (!state.account_password_hash) {
                    try {
                        const prof = JSON.parse(localStorage.getItem('ast_profile_' + user.id) || '{}');
                        if (prof.passwordHash) state.account_password_hash = prof.passwordHash;
                        else if (prof.password) state.account_password_hash = hashUserPassword(user.id, prof.password);
                        else if (state.account_password) state.account_password_hash = hashUserPassword(user.id, state.account_password);
                    } catch (e) {}
                    if (state.account_password_hash) delete state.account_password;
                }
            }

            const chosenAvatar = sanitizeAvatarSymbol(params.avatar || user.avatar || '🎓');
            state.avatar = chosenAvatar;

            const isIntl = params.isInternationalStudent !== undefined 
                ? Boolean(params.isInternationalStudent) 
                : Boolean(state.isInternationalStudent || user.isInternationalStudent);
            state.isInternationalStudent = isIntl;
            if (!state.userProfile) state.userProfile = {};
            state.userProfile.isInternationalStudent = isIntl;

            // Update user profile object (hashed digest only, never plaintext password)
            const updatedProfile = {
                id: user.id,
                name: name,
                email: email,
                phone: cleanPhone,
                passwordHash: state.account_password_hash || '',
                avatar: chosenAvatar,
                role: user.role || 'student',
                startingSemester: semester,
                isInternationalStudent: isIntl
            };
            localStorage.setItem('ast_profile_' + user.id, JSON.stringify(updatedProfile));

            // Save state locally
            const key = this.getUserStorageKey(user.id);
            localStorage.setItem(key, JSON.stringify(state));
            if (user.id === 'adir_moshe' && this.isAdirActive()) {
                localStorage.setItem(LEGACY_SAVE_KEY, JSON.stringify(state));
            }

            // Update Supabase Cloud
            if (supabaseClient && user.id !== 'guest') {
                try {
                    await supabaseClient.from('user_states').update({
                        user_name: name,
                        user_email: email,
                        state_json: state,
                        updated_at: new Date().toISOString()
                    }).eq('user_id', user.id);
                    console.log('[AuthSync] Updated user profile in Supabase Cloud');
                } catch (err) {
                    console.warn('[AuthSync] Error updating user in Supabase:', err);
                }
            }

            // Refresh UI
            this.updateHudAuthControls();
            this.refreshAllAppViews();
            this.renderAuthModal();
            if (typeof renderPhoneAndNotificationPreferences === 'function') {
                renderPhoneAndNotificationPreferences();
            }

            if (typeof showHudToast === 'function') {
                showHudToast('פרטי החשבון עודכנו בהצלחה! ✨', 'success');
            } else if (typeof showToastNotification === 'function') {
                showToastNotification('פרטי החשבון עודכנו בהצלחה! ✨', 'success');
            } else if (typeof alert === 'function') {
                alert('פרטי החשבון עודכנו בהצלחה!');
            }
            return true;
        },

        // Permanently delete student user account and cloud data (developer account protected)
        async deleteAccount(skipConfirm = false) {
            if (!this.isLoggedIn()) return false;
            const user = this.getActiveUser();
            if (user.id === 'adir_moshe' || this.isAdirActive()) {
                this._notifyFeedback('לא ניתן למחוק את חשבון המפתח הראשי דרך ממשק הלקוח.', 'error');
                return false;
            }

            if (!skipConfirm) {
                const hasCustomConfirmMock = typeof confirm === 'function' && !Function.prototype.toString.call(confirm).includes('[native code]');
                if (hasCustomConfirmMock) {
                    const confirmed = confirm(`⚠️ אזהרה: האם אתה בטוח שברצונך למחוק לצמיתות את החשבון "${user.name}"?\n\nפעולה זו תמחק את כל נתוני הקורסים, הציונים והסנכרון שלך מענן Semestero ME ולא ניתנת לשחזור!`);
                    if (!confirmed) return false;
                    const finalConfirm = confirm(`אישור סופי: למחוק לצמיתות את כל הנתונים של "${user.name}" ולאפס את המערכת?`);
                    if (!finalConfirm) return false;
                } else if (window.SemesteroDialog && typeof window.SemesteroDialog.confirm === 'function') {
                    const ok1 = await window.SemesteroDialog.confirm({
                        title: 'מחיקת חשבון לצמיתות',
                        message: `האם אתה בטוח שברצונך למחוק לצמיתות את החשבון "${user.name}"?\nפעולה זו תמחק את כל נתוני הקורסים, הציונים והסנכרון שלך מענן Semestero ME ולא ניתנת לשחזור!`,
                        confirmText: 'המשך למחיקה',
                        danger: true
                    });
                    if (!ok1) return false;
                    const ok2 = await window.SemesteroDialog.confirm({
                        title: 'אישור סופי',
                        message: `למחוק לצמיתות את כל הנתונים של "${user.name}" ולאפס את המערכת?`,
                        confirmText: 'מחק חשבון לצמיתות',
                        danger: true
                    });
                    if (!ok2) return false;
                }
            }

            // 1. Delete from Supabase Cloud
            if (supabaseClient && user.id && user.id !== 'guest' && user.id !== 'adir_moshe') {
                try {
                    const { error } = await supabaseClient
                        .from('user_states')
                        .delete()
                        .eq('user_id', user.id);
                    if (error) {
                        console.error('[AuthSync] Error deleting account from Supabase:', error);
                    } else {
                        console.log('[AuthSync] Successfully deleted account from Supabase:', user.id);
                    }
                } catch (e) {
                    console.error('[AuthSync] Cloud deletion exception:', e);
                }
            }

            // 2. Unsubscribe real-time channel
            if (realtimeChannel && supabaseClient) {
                try {
                    supabaseClient.removeChannel(realtimeChannel);
                } catch (e) {}
                realtimeChannel = null;
            }
            realtimeChannelStatus = 'CLOSED';
            lastKnownRemoteUpdatedAt = '';
            lastPullMetaCheckAt = 0;

            // 3. Clear local storage keys & session proof
            clearSessionProof();
            localStorage.setItem(SESSION_USER_KEY, 'guest');
            localStorage.removeItem('ast_profile_' + user.id);
            localStorage.removeItem(this.getUserStorageKey(user.id));
            localStorage.removeItem(getScopedPhoneKey(user.id));
            localStorage.removeItem(getScopedCheeseForkKey(user.id));
            localStorage.removeItem(getScopedMoodleKey(user.id));
            localStorage.removeItem(`atlas_me_custom_degree_plan_v2_${user.id}`);
            localStorage.removeItem(`atlas_me_custom_degree_plan_v1_${user.id}`);
            localStorage.removeItem(`atlas_me_moodle_sync_${user.id}`);
            this.syncScopedIntegrationKeys('guest', null);

            // 4. Reset gameState to clean template
            if (typeof window.getCleanCurriculumState === 'function') {
                const clean = window.getCleanCurriculumState();
                if (window.setGlobalGameState) {
                    window.setGlobalGameState(clean);
                } else if (window.gameState) {
                    window.gameState = clean;
                }
            }

            // Reset DegreePlanner to clean syllabus
            if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                window.DegreePlanner.resetToCleanSyllabus();
            }

            // 5. Update UI
            this.refreshAllAppViews();
            this.updateHudAuthControls();
            this.closeAuthModal();
            if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                window.SiteAnalytics.updateSettingsPills();
            }

            this._notifyFeedback('החשבון נמחק לצמיתות. המערכת אופסה 🗑️', 'info');
            return true;
        },

        // Force UI re-render across all application modules
        refreshAllAppViews() {
            if (typeof window !== 'undefined' && typeof window.normalizeAdirActiveSemesterState === 'function') {
                window.normalizeAdirActiveSemesterState();
            }
            if (typeof window !== 'undefined' && typeof window.restoreNotionFilterPreferences === 'function') {
                window.restoreNotionFilterPreferences(true);
            }
            if (typeof notifyStateChanged === 'function') {
                notifyStateChanged({ forceAll: true });
            } else {
                if (typeof recalculateCourseStates === 'function') recalculateCourseStates();
                if (typeof updateHud === 'function') updateHud();
                if (typeof renderUI === 'function') renderUI();
                if (typeof renderNotionTasksTable === 'function') renderNotionTasksTable();
                if (typeof updateDailyTimetableFocus === 'function') updateDailyTimetableFocus();
                if (typeof renderTodayTimetableBanner === 'function') renderTodayTimetableBanner();
                if (typeof updateNotificationBadge === 'function') updateNotificationBadge();
            }
            if (typeof DegreePlanner !== 'undefined') {
                if (typeof DegreePlanner.initPlannerState === 'function') DegreePlanner.initPlannerState();
                if (typeof DegreePlanner.renderDegreePlanner === 'function') DegreePlanner.renderDegreePlanner();
            }
            if (typeof window !== 'undefined' && window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') {
                window.AttendanceHub.loadFromGameState();
            }
            if (!isApplyingRemoteUpdate && typeof window !== 'undefined' && typeof window.scheduleAutoCheeseForkSync === 'function') {
                window.scheduleAutoCheeseForkSync(900);
            }
        },

        // Update top-right auth controls (Login button vs User chip)
        updateHudAuthControls() {
            const container = document.getElementById('hud-auth-controls');
            if (!container) return;

            const isOnline = !!supabaseClient;
            if (this.isLoggedIn()) {
                const user = this.getActiveUser();
                const isDev = user.id === 'adir_moshe';
                const safeUserName = escapeAuthHtml(user.name);
                const safeAvatarSym = sanitizeAvatarSymbol(user.avatar);
                const safeAvatarImg = user.avatarImg ? escapeAuthHtml(user.avatarImg) : '';
                const avatarHtml = isDev
                    ? `<picture><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" class="hud-user-avatar-img" alt="Adir Moshe" width="34" height="34"></picture>`
                    : (safeAvatarImg ? `<img src="${safeAvatarImg}" class="hud-user-avatar-img" alt="${safeUserName}">` : escapeAuthHtml(safeAvatarSym));
                container.innerHTML = `
                    <button type="button" class="btn-hud-user-chip" id="btn-hud-user-chip" onclick="AuthSync.openAuthModal()" title="לחץ לצפייה בפרטי חשבון והתנתקות" aria-label="פרופיל משתמש">
                        <span class="user-avatar-pill">${avatarHtml}</span>
                        <span class="user-name-text">${safeUserName}</span>
                        <span class="login-status-dot ${isOnline ? 'connected' : 'offline'}" id="top-login-status-dot"></span>
                    </button>
                `;
                const hudCharAvatar = document.getElementById('hud-char-avatar');
                if (hudCharAvatar) {
                    if (isDev) {
                        hudCharAvatar.innerHTML = `<picture><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" alt="Adir Moshe" class="char-avatar-img" width="40" height="40" style="width: 100%; height: 100%; object-fit: contain; padding: 2px; filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.45));"></picture>`;
                    } else {
                        hudCharAvatar.textContent = safeAvatarSym;
                    }
                }
            } else {
                container.innerHTML = `
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <button type="button" class="btn btn-outline btn-xs" onclick="if (window.startInteractiveTour) window.startInteractiveTour(); else AuthSync.openOnboardingWizard();" title="סיור מודרך והסבר על המערכת" style="font-size: 0.78rem; padding: 4px 8px; border-color: rgba(56, 189, 248, 0.4); color: #38bdf8; border-radius: 6px;">
                            🧭 סיור
                        </button>
                        <button type="button" class="btn-hud-login-top" id="btn-hud-login-top" onclick="AuthSync.openAuthModal()" title="התחברות ל-Semestero ME" aria-label="התחברות">
                            <span class="login-icon">🔑</span>
                            <span class="login-text">התחברות</span>
                        </button>
                    </div>
                `;
                const hudCharAvatar = document.getElementById('hud-char-avatar');
                if (hudCharAvatar) {
                    const guestUser = this.getActiveUser();
                    hudCharAvatar.textContent = sanitizeAvatarSymbol(guestUser.avatar);
                }
            }
        },

        // Open Auth & Profile Modal
        openAuthModal(tab) {
            const modal = document.getElementById('auth-modal');
            if (!modal) return;
            this.renderAuthModal(tab);
            modal.classList.add('active');
        },

        // Close Auth Modal
        closeAuthModal() {
            const modal = document.getElementById('auth-modal');
            if (modal) modal.classList.remove('active');
            sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');
        },

        // Open Onboarding Wizard for new students
        openOnboardingWizard() {
            const modal = document.getElementById('onboarding-wizard-modal');
            if (!modal) return;
            const container = document.getElementById('onboarding-courses-checklist');
            if (container && typeof SAMPLE_ME_DEGREE !== 'undefined') {
                container.innerHTML = '';
                // Group courses from semesters 1 and 2
                [1, 2, 3, 4].forEach(sem => {
                    const semCourses = Object.values(SAMPLE_ME_DEGREE).filter(c => (c.semester || 1) === sem);
                    if (semCourses.length > 0) {
                        const header = document.createElement('div');
                        header.className = 'onboarding-sem-header';
                        header.style.cssText = 'font-size: 0.85rem; font-weight: 700; color: #38bdf8; margin-top: 6px;';
                        header.innerText = `סמסטר ${['א׳','ב׳','ג׳','ד׳'][sem - 1]}`;
                        container.appendChild(header);

                        const grid = document.createElement('div');
                        grid.className = 'onboarding-chips-grid';
                        grid.style.cssText = 'display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; margin-top: 4px;';

                        semCourses.forEach(c => {
                            const card = document.createElement('div');
                            card.className = 'onboarding-course-chip';
                            card.style.cssText = 'display: flex; flex-direction: column; gap: 6px; background: rgba(30, 41, 59, 0.7); border: 1px solid #334155; border-radius: 8px; padding: 10px 12px; transition: all 0.2s ease;';

                            const topRow = document.createElement('label');
                            topRow.style.cssText = 'display: flex; align-items: center; gap: 10px; cursor: pointer; font-size: 0.85rem; color: #f1f5f9; user-select: none; margin: 0;';
                            const safeCourseCode = escapeAuthHtml(c.code);
                            const safeCourseName = escapeAuthHtml(c.name);
                            const safeCourseCredits = escapeAuthHtml(c.credits || 0);
                            topRow.innerHTML = `
                                <input type="checkbox" value="${safeCourseCode}" aria-label="סימון קורס ${safeCourseName} כהושלם" class="onboarding-course-checkbox" style="width: 18px; height: 18px; cursor: pointer; accent-color: #38bdf8;">
                                <span style="font-weight: 600; flex: 1;">${safeCourseName} <span style="font-size: 0.74rem; color: #94a3b8; font-weight: normal;">(${safeCourseCredits} נק״ז)</span></span>
                            `;

                            const gradeRow = document.createElement('div');
                            gradeRow.className = 'onboarding-grade-row';
                            gradeRow.style.cssText = 'display: none; align-items: center; gap: 8px; padding-top: 8px; border-top: 1px dashed rgba(56, 189, 248, 0.25); margin-top: 2px;';
                            gradeRow.innerHTML = `
                                <span style="font-size: 0.78rem; color: #38bdf8; font-weight: 700;">ציון סופי:</span>
                                <input type="number" min="0" max="100" placeholder="למשל 85" aria-label="ציון סופי עבור ${safeCourseName}" class="onboarding-grade-input" style="width: 76px; padding: 4px 8px; background: #0f172a; border: 1px solid #38bdf8; border-radius: 6px; color: #38bdf8; font-size: 0.84rem; font-weight: 800; text-align: center;">
                                <span style="font-size: 0.72rem; color: #94a3b8;">(לא חובה)</span>
                            `;

                            const chk = topRow.querySelector('.onboarding-course-checkbox');
                            chk.addEventListener('change', () => {
                                if (chk.checked) {
                                    card.style.borderColor = '#38bdf8';
                                    card.style.background = 'rgba(14, 165, 233, 0.12)';
                                    gradeRow.style.display = 'flex';
                                    const gInput = gradeRow.querySelector('.onboarding-grade-input');
                                    if (gInput) setTimeout(() => gInput.focus(), 50);
                                } else {
                                    card.style.borderColor = '#334155';
                                    card.style.background = 'rgba(30, 41, 59, 0.7)';
                                    gradeRow.style.display = 'none';
                                    const gInput = gradeRow.querySelector('.onboarding-grade-input');
                                    if (gInput) gInput.value = '';
                                }
                            });

                            card.appendChild(topRow);
                            card.appendChild(gradeRow);
                            grid.appendChild(card);
                        });
                        container.appendChild(grid);
                    }
                });
            }
            modal.classList.add('active');
        },

        // Finish Onboarding Wizard
        finishOnboarding() {
            // Guard: If developer Adir tests onboarding, do NOT overwrite his authentic degree data
            if (this.isAdirActive()) {
                console.log('[AuthSync] Developer Adir testing onboarding: preserving authentic state');
                localStorage.setItem('ast_onboarding_shown', 'true');
                const modal = document.getElementById('onboarding-wizard-modal');
                if (modal) modal.classList.remove('active');
                if (typeof showToastNotification === 'function') {
                    showToastNotification('🎓 ברוך הבא אדיר משה! (מצב מפתח - נתוני התואר המקוריים נשמרו)', 'success');
                } else if (typeof showHudToast === 'function') {
                    showHudToast('🎓 ברוך הבא אדיר משה! (מצב מפתח - נתוני התואר המקוריים נשמרו)', 'success');
                }
                setTimeout(() => {
                    if (window.InteractiveTour && typeof window.InteractiveTour.startTour === 'function') {
                        window.InteractiveTour.startTour(0);
                    } else if (typeof window.startInteractiveTour === 'function') {
                        window.startInteractiveTour(0);
                    }
                }, 600);
                return;
            }
            const nameInput = document.getElementById('onboarding-student-name-input');
            const semSelect = document.getElementById('onboarding-current-sem-select');
            const emailInput = document.getElementById('onboarding-student-email-input');
            const passInput = document.getElementById('onboarding-student-pass-input');

            const name = (nameInput && nameInput.value.trim()) || 'סטודנט חדש';
            const semester = parseInt(semSelect && semSelect.value) || 1;
            const email = (emailInput && emailInput.value.trim()) || '';
            const password = (passInput && passInput.value.trim()) || '';

            const priorCompleted = {};
            document.querySelectorAll('#onboarding-courses-checklist input[type="checkbox"]:checked').forEach(chk => {
                const card = chk.closest('.onboarding-course-chip');
                const gInput = card ? card.querySelector('.onboarding-grade-input') : null;
                const gVal = (gInput && gInput.value.trim() !== '') ? parseFloat(gInput.value.trim()) : null;
                priorCompleted[chk.value] = {
                    completed: true,
                    grade: (gVal !== null && !isNaN(gVal) && gVal >= 0 && gVal <= 100) ? gVal : null
                };
            });

            // If user supplied email & password, register account with cloud sync
            if (email && email.includes('@') && password && password.length >= 4) {
                this.registerStudent({
                    name: name,
                    password: password,
                    startingSemester: semester,
                    email: email,
                    priorCompleted: priorCompleted
                });
                const modal = document.getElementById('onboarding-wizard-modal');
                if (modal) modal.classList.remove('active');
                localStorage.setItem('ast_onboarding_shown', 'true');
                return;
            }

            if (typeof window.getCleanCurriculumState === 'function') {
                const newState = window.getCleanCurriculumState(semester, priorCompleted);
                newState.student_name = name;
                this.saveActiveUserState(newState);
                window.gameState = newState;
                if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                    window.DegreePlanner.resetToCleanSyllabus();
                }
                if (typeof notifyStateChanged === 'function') notifyStateChanged({ forceAll: true });
            }
            localStorage.setItem('ast_onboarding_shown', 'true');
            const modal = document.getElementById('onboarding-wizard-modal');
            if (modal) modal.classList.remove('active');
            if (typeof showToastNotification === 'function') {
                showToastNotification(`🎓 ברוך הבא ${name}! מסלול הלימודים הוגדר בהצלחה.`, 'success');
            } else if (typeof showHudToast === 'function') {
                showHudToast(`🎓 ברוך הבא ${name}! מסלול הלימודים הוגדר בהצלחה.`, 'success');
            }

            // Immediately launch the interactive tour after registration / onboarding!
            setTimeout(() => {
                if (window.InteractiveTour && typeof window.InteractiveTour.startTour === 'function') {
                    window.InteractiveTour.startTour(0);
                } else if (typeof window.startInteractiveTour === 'function') {
                    window.startInteractiveTour(0);
                }
            }, 600);
        },

        // Backward compatibility: alias openAccountsModal to openAuthModal

        // Toggle Integrations & Services Collapsible Drawer
        toggleIntegrationsHub(forceOpen) {
            const content = document.getElementById('integrations-hub-content');
            const arrow = document.getElementById('integrations-hub-toggle-arrow');
            const text = document.getElementById('integrations-hub-toggle-text');
            if (!content) return false;
            const isCurrentlyOpen = content.style.display !== 'none' && content.style.display !== '';
            const shouldOpen = forceOpen !== undefined ? !!forceOpen : !isCurrentlyOpen;
            content.style.display = shouldOpen ? 'block' : 'none';
            if (arrow) {
                arrow.style.transform = shouldOpen ? 'rotate(180deg)' : 'rotate(0deg)';
            }
            if (text) {
                text.innerText = shouldOpen ? 'הסתר חיבורים' : 'הצג חיבורים';
            }
            return shouldOpen;
        },

        // Save and immediately sync CheeseFork timetable share URL (race-free)
        async saveCheeseForkUrl(customUrl) {
            let url = typeof customUrl === 'string' ? customUrl.trim() : '';
            if (!url) {
                const input = document.getElementById('integrations-cheesefork-url') || document.getElementById('cheesefork-url');
                if (input) url = input.value.trim();
            }
            if (!url) {
                const msg = '⚠️ נא להזין קישור שיתוף תקין מ-CheeseFork.';
                if (typeof showToastNotification === 'function') {
                    showToastNotification(msg, 'warning');
                } else if (typeof showHudToast === 'function') {
                    showHudToast(msg, 'warning');
                } else {
                    alert(msg);
                }
                return false;
            }
            try {
                const nowTs = Date.now();
                const activeUid = this.isLoggedIn() ? this.getActiveUser().id : 'guest';
                localStorage.setItem('ast_cheesefork_url', url);
                if (activeUid !== 'guest') {
                    localStorage.setItem(getScopedCheeseForkKey(activeUid), url);
                }
                if (typeof window !== 'undefined' && window.SemesteroWidgetBridge && typeof window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl === 'function') {
                    window.SemesteroWidgetBridge.updateLaunchpadCheeseForkUrl(url);
                }
                const cfInput = document.getElementById('cheesefork-url');
                if (cfInput) cfInput.value = url;

                const liveBefore = (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
                if (liveBefore) {
                    liveBefore.userProfile = liveBefore.userProfile || {};
                    liveBefore.userProfile.cheeseforkUrl = url;
                    liveBefore.userProfile.cheeseforkUrlUpdatedAt = nowTs;
                }

                const badge = document.getElementById('badge-status-cheesefork');
                if (badge) {
                    badge.innerText = '⏳ מסנכרן מערכת...';
                    badge.style.color = '#38bdf8';
                }

                if (typeof window.syncLiveCheeseForkData === 'function') {
                    await window.syncLiveCheeseForkData(url, true);
                } else if (typeof updateDailyTimetableFocus === 'function') {
                    updateDailyTimetableFocus();
                }

                // Re-read live global gameState AFTER async syncLiveCheeseForkData completes (never upload stale pre-sync reference!)
                const liveAfter = (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
                if (liveAfter) {
                    liveAfter.userProfile = liveAfter.userProfile || {};
                    liveAfter.userProfile.cheeseforkUrl = url;
                    liveAfter.userProfile.cheeseforkUrlUpdatedAt = Date.now();
                    liveAfter.lastModified = Date.now();
                    if (typeof saveState === 'function') saveState(true);
                }

                if (badge) {
                    badge.innerText = '🟢 מחובר ומסונכרן';
                    badge.style.color = '#10b981';
                    badge.style.background = 'rgba(16, 185, 129, 0.15)';
                    badge.style.borderColor = '#10b981';
                }
                const countBadge = document.getElementById('integrations-hub-count-badge');
                if (countBadge) {
                    const hasMoodle = !!((window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url'));
                    const hasPhone = !!((window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || (AuthSync.getActiveUser && AuthSync.getActiveUser().phone));
                    const cnt = 1 + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1;
                    countBadge.innerText = `${cnt}/4 מחוברים`;
                }

                if (this.isLoggedIn() && liveAfter) {
                    await this.syncToCloud(liveAfter);
                }
                return true;
            } catch (e) {
                console.error('[AuthSync] Error saving CheeseFork URL:', e);
                const badge = document.getElementById('badge-status-cheesefork');
                if (badge) {
                    badge.innerText = '⚠️ שגיאת סנכרון';
                    badge.style.color = '#f87171';
                }
                return false;
            }
        },

        // Save and immediately sync Moodle calendar/tasks URL
        async saveMoodleUrl(customUrl) {
            let url = typeof customUrl === 'string' ? customUrl.trim() : '';
            if (!url) {
                const input = document.getElementById('integrations-moodle-url') || document.getElementById('modal-moodle-calendar-url');
                if (input) url = input.value.trim();
            }
            if (!url) {
                const msg = '⚠️ נא להזין קישור לוח שנה תקין ממודל הטכניון.';
                if (typeof showToastNotification === 'function') {
                    showToastNotification(msg, 'warning');
                } else if (typeof showHudToast === 'function') {
                    showHudToast(msg, 'warning');
                } else {
                    alert(msg);
                }
                return false;
            }
            try {
                const activeUid = this.isLoggedIn() ? this.getActiveUser().id : 'guest';
                localStorage.setItem('ast_moodle_calendar_url', url);
                localStorage.removeItem('atlas_me_moodle_sync_default');
                if (activeUid !== 'guest') {
                    localStorage.setItem(getScopedMoodleKey(activeUid), url);
                }
                if (window.MoodleSync && window.MoodleSync.config) {
                    window.MoodleSync.config.url = url;
                    if (typeof window.MoodleSync.saveConfig === 'function') {
                        window.MoodleSync.saveConfig();
                    }
                }
                const curState = (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState) || {};
                curState.moodleCalendarUrl = url;
                if (typeof saveState === 'function') saveState();

                const badge = document.getElementById('badge-status-moodle');
                if (badge) {
                    badge.innerText = '🟢 מחובר ומסונכרן';
                    badge.style.color = '#10b981';
                    badge.style.background = 'rgba(16, 185, 129, 0.15)';
                    badge.style.borderColor = '#10b981';
                }
                const countBadge = document.getElementById('integrations-hub-count-badge');
                if (countBadge) {
                    const hasCheeseFork = !!(localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl));
                    const hasPhone = !!((window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || (AuthSync.getActiveUser && AuthSync.getActiveUser().phone));
                    const cnt = (hasCheeseFork ? 1 : 0) + 1 + (hasPhone ? 1 : 0) + 1;
                    countBadge.innerText = `${cnt}/4 מחוברים`;
                }

                const msg = 'קישור מודל הטכניון נשמר בהצלחה! 🎓';
                if (typeof showToastNotification === 'function') {
                    showToastNotification(msg, 'success');
                } else if (typeof showHudToast === 'function') {
                    showHudToast(msg, 'success');
                }

                if (window.MoodleSync && typeof window.MoodleSync.sync === 'function') {
                    window.MoodleSync.sync({ isSilent: false });
                } else if (typeof window.refreshTasks === 'function') {
                    window.refreshTasks({ isSilent: false });
                }

                if (this.isLoggedIn()) {
                    this.triggerDebouncedCloudSync(curState);
                }
                return true;
            } catch (e) {
                console.error('[AuthSync] Error saving Moodle URL:', e);
                return false;
            }
        },

        // Unified Open Connect Modal: jumps directly to the service input and pulses highlight
        openConnectModal(targetService = 'cheesefork') {
            if (this.isLoggedIn()) {
                this.openAuthModal();
            } else {
                this.openAuthModal('integrations');
            }
            this.toggleIntegrationsHub(true);

            const targetKey = String(targetService).toLowerCase();
            const serviceMap = {
                'cheesefork': { card: 'integration-card-cheesefork', input: 'integrations-cheesefork-url' },
                'cf': { card: 'integration-card-cheesefork', input: 'integrations-cheesefork-url' },
                'moodle': { card: 'integration-card-moodle', input: 'integrations-moodle-url' },
                'gcal': { card: 'integration-card-gcal', input: null },
                'google': { card: 'integration-card-gcal', input: null },
                'phone': { card: 'integration-card-phone', input: 'edit-profile-phone' }
            };
            const target = serviceMap[targetKey] || serviceMap['cheesefork'];

            setTimeout(() => {
                const cardEl = document.getElementById(target.card);
                if (cardEl) {
                    cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    cardEl.style.boxShadow = '0 0 18px rgba(56, 189, 248, 0.85)';
                    cardEl.style.borderColor = '#38bdf8';
                    setTimeout(() => {
                        if (cardEl) {
                            cardEl.style.boxShadow = '';
                            cardEl.style.borderColor = 'rgba(255, 255, 255, 0.1)';
                        }
                    }, 2500);
                }
                if (target.input) {
                    const inputEl = document.getElementById(target.input);
                    if (inputEl) {
                        inputEl.focus();
                        if (typeof inputEl.select === 'function') inputEl.select();
                    }
                }
            }, 180);
        },

        // Render standalone integrations modal for guests/unconnected users
        renderGuestIntegrationsModal() {
            const container = document.getElementById('auth-modal-content-container');
            if (!container) return;
            const hasCheeseFork = !!(localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl));
            const cfUrl = localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl) || '';
            const hasMoodle = !!((window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url'));
            const moodleUrl = (window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url') || '';
            const userPhone = (window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || '';
            const hasPhone = !!userPhone;
            const connectedCount = (hasCheeseFork ? 1 : 0) + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1;

            container.innerHTML = `
                <div class="modal-header">
                    <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem;">
                        <span>🔗</span> <span>מרכז חיבורים ואינטגרציות</span>
                    </h2>
                    <p style="margin: 6px 0 0 0; font-size: 0.82rem; color: var(--text-muted);">
                        סנכרון שירותים אקדמיים (CheeseFork, Moodle, יומן גוגל)
                    </p>
                </div>
                <div class="modal-body" style="padding-top: 14px; max-height: 75vh; overflow-y: auto;">
                    <div style="background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                        <div style="font-size: 0.80rem; color: #cbd5e1;">
                            💡 <strong>התחבר לחשבון</strong> כדי שהשירותים יסונכרנו אוטומטית בין המחשב לאפליקציה בטלפון.
                        </div>
                        <button type="button" class="btn btn-xs btn-primary" onclick="AuthSync.renderAuthModal('login')" style="background: #0284c7; font-weight: 700; padding: 5px 12px; border-radius: 6px;">
                            🔑 התחבר לחשבון
                        </button>
                    </div>

                    ${this.getIntegrationsHubCardsHtml(hasCheeseFork, cfUrl, hasMoodle, moodleUrl, hasPhone, userPhone)}

                    <div style="text-align: center; margin-top: 14px; padding-top: 10px; border-top: 1px dashed rgba(255,255,255,0.12);">
                        <button type="button" class="btn btn-sm btn-outline" onclick="AuthSync.renderAuthModal('login')" style="font-size: 0.82rem;">
                            ⬅️ חזרה למסך התחברות
                        </button>
                    </div>
                </div>
            `;
        },
        // Generate HTML for Integrations Cards (CheeseFork, Moodle, Google Calendar, Phone Alerts)
        getIntegrationsHubCardsHtml(hasCheeseFork, cfUrl, hasMoodle, moodleUrl, hasPhone, userPhone) {
            const safeCfUrl = escapeAuthHtml(cfUrl || '');
            const safeMoodleUrl = escapeAuthHtml(moodleUrl || '');
            const safeUserPhone = escapeAuthHtml(userPhone || '');
            return `
                <!-- Card 1: CheeseFork -->
                <div id="integration-card-cheesefork" style="background: rgba(30, 41, 59, 0.55); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; padding: 12px; margin-bottom: 12px; transition: box-shadow 0.3s, border-color 0.3s;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <img src="cheesefork_icon.png" alt="CheeseFork" style="width: 20px; height: 20px; object-fit: contain; vertical-align: middle; border-radius: 4px;">
                            <strong style="color: #f8fafc; font-size: 0.88rem;">צ'יזפורק הטכניון (CheeseFork)</strong>
                        </div>
                        <span id="badge-status-cheesefork" style="font-size: 0.72rem; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: ${hasCheeseFork ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.12)'}; color: ${hasCheeseFork ? '#10b981' : '#94a3b8'}; border: 1px solid ${hasCheeseFork ? '#10b981' : 'rgba(148, 163, 184, 0.3)'};">
                            ${hasCheeseFork ? '🟢 מחובר ומסונכרן' : '⚪ לא מחובר'}
                        </span>
                    </div>
                    <p style="font-size: 0.75rem; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
                        סנכרון מערכת שעות שבועית, חדרים ובניינים, ומועדי בחינות ישירות מלוח השעות של הטכניון.
                    </p>
                    <div style="display: flex; gap: 6px; margin-bottom: 6px;">
                        <input type="text" dir="ltr" id="integrations-cheesefork-url" class="form-input" style="flex: 1; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem; text-align: left;" placeholder="https://cheesefork.netlify.app/?semester=202601&uid=..." value="${safeCfUrl}">
                        <button type="button" class="btn btn-sm btn-primary" onclick="AuthSync.saveCheeseForkUrl()" style="padding: 7px 12px; font-size: 0.82rem; font-weight: 600; white-space: nowrap; background: #0284c7; border: none; border-radius: 6px; cursor: pointer;">
                            💾 שמור וסנכרן
                        </button>
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.73rem;">
                        <a href="https://cheesefork.netlify.app/" target="_blank" rel="noopener noreferrer" style="color: #38bdf8; text-decoration: underline; display: flex; align-items: center; gap: 4px;">
                            <span>🌐</span> <span>פתח את CheeseFork</span>
                        </a>
                        <button type="button" onclick="const h = document.getElementById('cf-help-tooltip'); if(h) h.style.display = h.style.display === 'none' ? 'block' : 'none';" style="background: none; border: none; color: #94a3b8; cursor: pointer; text-decoration: underline; padding: 0;">
                            💡 איך מקבלים קישור שיתוף?
                        </button>
                    </div>
                    <div id="cf-help-tooltip" style="display: none; margin-top: 8px; padding: 8px; background: rgba(15, 23, 42, 0.8); border-radius: 6px; font-size: 0.72rem; color: #cbd5e1; line-height: 1.4; border-right: 3px solid #38bdf8;">
                        1. היכנס למערכת השעות שלך ב-CheeseFork.<br>
                        2. לחץ על כפתור <strong>שיתוף</strong> (Share / 🔗) בראש המסך.<br>
                        3. העתק את הקישור שנוצר, הדבק אותו כאן ולחץ <strong>שמור וסנכרן</strong>.
                    </div>
                </div>

                <!-- Card 2: Moodle -->
                <div id="integration-card-moodle" style="background: rgba(30, 41, 59, 0.55); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; padding: 12px; margin-bottom: 12px; transition: box-shadow 0.3s, border-color 0.3s;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <img src="moodle_icon.svg" alt="Moodle" style="width: 20px; height: 20px; object-fit: contain; vertical-align: middle;">
                            <strong style="color: #f8fafc; font-size: 0.88rem;">מודל הטכניון (Moodle Technion)</strong>
                        </div>
                        <span id="badge-status-moodle" style="font-size: 0.72rem; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: ${hasMoodle ? 'rgba(16, 185, 129, 0.15)' : 'rgba(148, 163, 184, 0.12)'}; color: ${hasMoodle ? '#10b981' : '#94a3b8'}; border: 1px solid ${hasMoodle ? '#10b981' : 'rgba(148, 163, 184, 0.3)'};">
                            ${hasMoodle ? '🟢 מחובר ומסונכרן' : '⚪ לא מחובר'}
                        </span>
                    </div>
                    <p style="font-size: 0.75rem; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
                        סנכרון אוטומטי של שיעורי בית, תרגילי הגשה ודדליינים ישירות מטבלת המטלות של המודל.
                    </p>
                    <div style="display: flex; gap: 6px; margin-bottom: 6px;">
                        <input type="url" id="integrations-moodle-url" class="form-input" style="flex: 1; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem;" placeholder="הדבק כתובת לוח שנה ממודל (webcal:// או https://moodle...)" value="${safeMoodleUrl}">
                        <button type="button" class="btn btn-sm btn-primary" onclick="AuthSync.saveMoodleUrl()" style="padding: 7px 12px; font-size: 0.82rem; font-weight: 600; white-space: nowrap; background: #0284c7; border: none; border-radius: 6px; cursor: pointer;">
                            💾 שמור וסנכרן
                        </button>
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.73rem;">
                        <a href="https://moodle26.technion.ac.il/my/" target="_blank" rel="noopener noreferrer" style="color: #38bdf8; text-decoration: underline; display: flex; align-items: center; gap: 4px;">
                            <span>🌐</span> <span>פתח את Moodle הטכניון</span>
                        </a>
                        <button type="button" onclick="if(window.MoodleSync && typeof window.MoodleSync.openModal==='function') { window.MoodleSync.openModal(); } else { const h=document.getElementById('moodle-help-tooltip'); if(h) h.style.display = h.style.display === 'none' ? 'block' : 'none'; }" style="background: none; border: none; color: #94a3b8; cursor: pointer; text-decoration: underline; padding: 0;">
                            📖 פתח אשף מדריך מודל
                        </button>
                    </div>
                    <div id="moodle-help-tooltip" style="display: none; margin-top: 8px; padding: 8px; background: rgba(15, 23, 42, 0.8); border-radius: 6px; font-size: 0.72rem; color: #cbd5e1; line-height: 1.4; border-right: 3px solid #38bdf8;">
                        1. היכנס למודל הטכניון ובחר ב<strong>לוח שנה</strong>.<br>
                        2. לחץ על <strong>ייצוא לוח שנה</strong> (Export calendar).<br>
                        3. בחר בכל האירועים, לחץ <strong>קבל כתובת URL של לוח שנה</strong>, העתק והדבק כאן.
                    </div>
                </div>

                <!-- Card 3: Google Calendar -->
                <div id="integration-card-gcal" style="background: rgba(30, 41, 59, 0.55); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; padding: 12px; margin-bottom: 12px; transition: box-shadow 0.3s, border-color 0.3s;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <img src="gcal_icon.svg" alt="Google Calendar" style="width: 20px; height: 20px; object-fit: contain; vertical-align: middle;">
                            <strong style="color: #f8fafc; font-size: 0.88rem;">יומן גוגל (Google Calendar / Apple)</strong>
                        </div>
                        <span style="font-size: 0.72rem; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid #10b981;">
                            🟢 זמין לייצוא וסנכרון
                        </span>
                    </div>
                    <p style="font-size: 0.75rem; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
                        סנכרן את לוח המבחנים, מערכת השעות ודדליינים ישירות ליומן האישי בטלפון או במחשב.
                    </p>
                    <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                        <button type="button" class="btn btn-sm btn-outline" onclick="if(typeof openCalendarSyncModal==='function') openCalendarSyncModal();" style="flex: 1; min-width: 130px; padding: 7px 10px; font-size: 0.80rem; border-color: #38bdf8; color: #38bdf8; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px;">
                            <span>🗓️</span> <span>אשף חיבור ליומן Webcal</span>
                        </button>
                        <button type="button" class="btn btn-sm btn-secondary" onclick="if(typeof exportCalendarToICS==='function') exportCalendarToICS(); else if(typeof exportCalendarData==='function') exportCalendarData();" style="flex: 1; min-width: 130px; padding: 7px 10px; font-size: 0.80rem; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px;">
                            <span>📥</span> <span>הורד קובץ יומן (.ics)</span>
                        </button>
                    </div>
                </div>

                <!-- Card 4: Phone Alerts -->
                <div id="integration-card-phone" style="background: rgba(30, 41, 59, 0.55); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 7px; padding: 12px; margin-bottom: 6px; transition: box-shadow 0.3s, border-color 0.3s;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <span style="font-size: 1.15rem;">📱</span>
                            <strong style="color: #f8fafc; font-size: 0.88rem;">התראות ותזכורות לנייד (SMS / WhatsApp)</strong>
                        </div>
                        <span id="badge-status-phone" style="font-size: 0.72rem; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: ${hasPhone ? 'rgba(16, 185, 129, 0.15)' : 'rgba(251, 191, 36, 0.15)'}; color: ${hasPhone ? '#10b981' : '#fbbf24'}; border: 1px solid ${hasPhone ? '#10b981' : '#fbbf24'};">
                            ${hasPhone ? '🟢 מוגדר לקבלת התראות' : '⚠️ לא הוגדר טלפון'}
                        </span>
                    </div>
                    <p style="font-size: 0.75rem; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
                        תזכורות אוטומטיות לשיעורים 10 דקות לפני ההתחלה, סקירה יומית כל בוקר, והתראות דחופות על דדליינים של שיעורי בית.
                    </p>
                    <div style="font-size: 0.78rem; color: #cbd5e1; display: flex; align-items: center; justify-content: space-between; background: rgba(15, 23, 42, 0.6); padding: 6px 10px; border-radius: 6px; border: 1px solid #334155;">
                        <span>טלפון מוגדר: <strong style="color: #38bdf8;" dir="ltr">${safeUserPhone || 'לא הוגדר עדיין'}</strong></span>
                        <button type="button" onclick="const p=document.getElementById('edit-profile-phone'); if(p){ p.focus(); p.scrollIntoView({behavior:'smooth', block:'center'}); }" style="background: none; border: none; color: #38bdf8; font-size: 0.75rem; cursor: pointer; text-decoration: underline;">
                            ✏️ ערוך מספר בפרטי החשבון
                        </button>
                    </div>
                </div>
            `;
        },

        openAccountsModal() {
            this.openAuthModal();
        },

        // Render Auth Modal Content dynamically based on auth state
        renderAuthModal(activeTab) {
            if (activeTab === 'register') {
                this.closeAuthModal();
                this.openOnboardingWizard();
                return;
            }
            if (activeTab === 'integrations') {
                this.renderGuestIntegrationsModal();
                return;
            }
            const container = document.getElementById('auth-modal-content-container');
            if (this.isLoggedIn() && activeTab !== 'register' && activeTab !== 'reset_password') {
                // Render Logged-In User Profile View
                const user = this.getActiveUser();
                const isDev = user.id === 'adir_moshe';
                const safeUserAvatar = escapeAuthHtml(sanitizeAvatarSymbol(user.avatar));
                const safeUserName = escapeAuthHtml(user.name);
                const safeUserId = escapeAuthHtml(user.id);
                const safeUserEmail = escapeAuthHtml(user.email || '');
                const currentSem = (window.gameState && window.gameState.currentActiveSemester) ? window.gameState.currentActiveSemester : (user.startingSemester || 1);
                const headerAvatar = isDev 
                    ? `<picture><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" alt="Adir Moshe" width="28" height="28" style="width: 28px; height: 28px; object-fit: contain; vertical-align: middle; filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.45));"></picture>` 
                    : `<span>${safeUserAvatar}</span>`;

                const hasCheeseFork = !!(localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl));
                const cfUrl = localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl) || '';
                const hasMoodle = !!((window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url'));
                const moodleUrl = (window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url') || '';
                const userPhone = (user && user.phone) || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || '';
                const safeUserPhone = escapeAuthHtml(userPhone);
                const hasPhone = !!userPhone;
                const connectedCount = (hasCheeseFork ? 1 : 0) + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1;

                const integrationsCollapsibleHtml = `
                    <!-- Collapsible Integrations Center (חלונית נפתחת לאינטגרציות ושירותים) -->
                    <div id="integrations-hub-container" style="background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; margin-bottom: 14px; overflow: hidden; transition: all 0.25s ease; flex-shrink: 0; min-height: fit-content; width: 100%; box-sizing: border-box;">
                        <div onclick="AuthSync.toggleIntegrationsHub();" style="padding: 12px 14px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; background: rgba(56, 189, 248, 0.08); user-select: none;">
                            <div style="display: flex; align-items: center; gap: 10px;">
                                <span style="font-size: 1.2rem;">🔗</span>
                                <div>
                                    <div style="font-weight: 700; color: #f8fafc; font-size: 0.92rem; display: flex; align-items: center; gap: 8px;">
                                        <span>מרכז חיבורים ואינטגרציות</span>
                                        <span id="integrations-hub-count-badge" style="font-size: 0.72rem; font-weight: 600; padding: 2px 7px; border-radius: 12px; background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3);">
                                            ${connectedCount}/4 מחוברים
                                        </span>
                                    </div>
                                    <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 2px;">
                                        חיבור וסנכרון מערכת שעות מ-CheeseFork, מטלות ממודל, יומן גוגל והתראות
                                    </div>
                                </div>
                            </div>
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span style="font-size: 0.75rem; color: #38bdf8; font-weight: 600;" id="integrations-hub-toggle-text">הצג חיבורים</span>
                                <span id="integrations-hub-toggle-arrow" style="font-size: 0.85rem; color: #38bdf8; transition: transform 0.25s ease; display: inline-block;">▼</span>
                            </div>
                        </div>

                        <div id="integrations-hub-content" style="display: none; padding: 14px; border-top: 1px solid rgba(56, 189, 248, 0.15); background: rgba(10, 15, 30, 0.5); flex-shrink: 0; min-height: fit-content;">
                            ${this.getIntegrationsHubCardsHtml(hasCheeseFork, cfUrl, hasMoodle, moodleUrl, hasPhone, userPhone)}
                        </div>
                    </div>
                `;
                container.innerHTML = `
                    <div class="modal-header">
                        <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem;">
                            ${headerAvatar} <span>פרטי חשבון מחובר</span>
                        </h2>
                        <div class="cloud-status-pill connected" style="margin-top: 6px;">
                            🟢 <span>מסונכרן בזמן אמת לענן Semestero ME</span>
                        </div>
                    </div>
                    <div class="modal-body" style="padding-top: 14px; max-height: 75vh; overflow-y: auto;">


                        <!-- Overview Card -->
                        <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
                            <div style="display: flex; align-items: center; gap: 14px; margin-bottom: 10px;">
                                ${isDev 
                                    ? `<div style="width: 48px; height: 48px; border-radius: 50%; background: radial-gradient(circle, rgba(56, 189, 248, 0.25) 0%, rgba(15, 23, 42, 0.95) 100%); border: 1.5px solid #38bdf8; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 12px rgba(56, 189, 248, 0.45); flex-shrink: 0; overflow: hidden;">
                                         <picture style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;">
                                             <source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp">
                                             <img src="adir_avatar_small.png?v=2.3.1" alt="Adir Moshe" width="48" height="48" style="width: 100%; height: 100%; object-fit: contain; padding: 3px;">
                                         </picture>
                                       </div>` 
                                    : `<div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(56, 189, 248, 0.15); display: flex; align-items: center; justify-content: center; font-size: 1.5rem; flex-shrink: 0;">${safeUserAvatar}</div>`
                                }
                                <div style="flex: 1;">
                                    <div style="display: flex; justify-content: space-between; align-items: center;">
                                        <strong style="font-size: 1.05rem; color: #f8fafc;">${safeUserName}</strong>
                                        <span style="font-size: 0.76rem; background: rgba(56, 189, 248, 0.2); color: #38bdf8; padding: 2px 8px; border-radius: 12px;">
                                            ${isDev ? 'מפתח ראשי ⚡' : 'סטודנט 👤'}
                                        </span>
                                    </div>
                                    <div style="font-size: 0.75rem; color: #94a3b8; margin-top: 2px;">${isDev ? 'סמל מפתח מאומת • Technion ME' : 'חשבון סטודנט'}</div>
                                </div>
                            </div>
                            <div style="font-size: 0.82rem; color: #94a3b8; line-height: 1.6;">
                                <div>מזהה חשבון: <code style="color: #38bdf8; font-family: monospace;">${safeUserId}</code></div>
                                <div>אימייל: <span style="color: #e2e8f0;">${safeUserEmail || 'לא הוגדר'}</span></div>
                                <div>טלפון להתראות: <span style="color: #38bdf8; font-weight: 600;" dir="ltr">${safeUserPhone || '⚠️ לא הוגדר'}</span></div>
                                <div>סמסטר נוכחי פעיל: <span style="color: #fbbf24; font-weight: bold;">סמסטר ${currentSem}</span></div>
                                <div>מעמד אקדמי: <span style="color: ${(window.gameState && window.gameState.isInternationalStudent) || user.isInternationalStudent ? '#38bdf8' : '#94a3b8'}; font-weight: 600;">${(window.gameState && window.gameState.isInternationalStudent) || user.isInternationalStudent ? '🌍 סטודנט בינלאומי' : '🇮🇱 סטודנט ישראלי'}</span></div>
                                <div>סטטוס סנכרון: 🟢 פעיל ומסונכרן אוטומטית בין מכשירים</div>
                            </div>
                        </div>

                        ${integrationsCollapsibleHtml}

                        <!-- Admin Telemetry & User Stats (Adir Moshe Only) -->
                        ${isDev ? `
                        <div style="background: rgba(14, 165, 233, 0.08); border: 1px solid rgba(56, 189, 248, 0.4); border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                            <div>
                                <div style="font-weight: 700; color: #38bdf8; font-size: 0.88rem; display: flex; align-items: center; gap: 6px;">
                                    <span>👥</span> <span>סטטיסטיקת שימוש, משתמשים וכניסות</span>
                                </div>
                                <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 2px;">
                                    צפייה בזמן אמת בכמות משתמשי האפליקציה, כניסות אופליין ואורחים
                                </div>
                            </div>
                            <button type="button" class="btn btn-xs btn-primary" onclick="AuthSync.closeAuthModal(); if (window.SiteAnalytics) SiteAnalytics.openModal();" style="background: linear-gradient(135deg, #0284c7, #2563eb); font-weight: 700; padding: 6px 12px; border-radius: 6px;">
                                🔍 פתח לוח סטטיסטיקה
                            </button>
                        </div>

                        <!-- Sentry & Crash Diagnostics (Developer & Stability) -->
                        <div style="background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                            <div>
                                <div style="font-weight: 700; color: #f87171; font-size: 0.88rem; display: flex; align-items: center; gap: 6px;">
                                    <span>🛡️</span> <span>ניטור שגיאות ודוחות קריסה (Sentry Engine)</span>
                                </div>
                                <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 2px;">
                                    דוחות שמורים מקומית: <strong id="sentry-crashes-count" style="color: #fca5a5;">${(window.SemesteroSentry && window.SemesteroSentry.getCrashReports().length) || 0}</strong> • לכידה אוטומטית של חריגות וקריסות
                                </div>
                            </div>
                            <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
                                <button type="button" class="btn btn-xs" onclick="const rep = (window.SemesteroSentry ? window.SemesteroSentry.getCrashReports() : []); if (!rep.length) { AuthSync._notifyFeedback('אין קריסות או שגיאות שמורות במערכת ✓', 'success'); } else if (window.SemesteroDialog) { window.SemesteroDialog.confirm({ title: 'דוחות קריסה אחרונים (' + rep.length + ')', message: rep.slice(-3).map(r => '[' + r.timestamp.slice(11,19) + '] ' + r.message).join('\n'), confirmText: 'סגור' }); }" style="background: rgba(239, 68, 68, 0.2); border: 1px solid rgba(239, 68, 68, 0.4); color: #fca5a5; font-weight: 700; padding: 5px 10px; border-radius: 6px; cursor: pointer;">
                                    📋 הצג דוחות
                                </button>
                                <button type="button" class="btn btn-xs" onclick="if (window.SemesteroSentry) { window.SemesteroSentry.triggerTestError(); const c = document.getElementById('sentry-crashes-count'); if (c) c.innerText = window.SemesteroSentry.getCrashReports().length; AuthSync._notifyFeedback('שגיאת בדיקה נוצרה ונרשמה בהצלחה ב-Sentry ✓', 'info'); }" style="background: rgba(245, 158, 11, 0.2); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; font-weight: 700; padding: 5px 10px; border-radius: 6px; cursor: pointer;">
                                    ⚡ בדיקת שגיאה
                                </button>
                                <button type="button" class="btn btn-xs" onclick="if (window.SemesteroSentry && window.SemesteroDialog) { window.SemesteroDialog.prompt({ title: 'הגדרת Sentry DSN', confirmText: 'שמור DSN', fields: [{ key: 'dsn', label: 'Sentry DSN:', defaultValue: window.SemesteroSentry.getDsn() || '' }] }).then((res) => { if (res !== null) { window.SemesteroSentry.setDsn(res.dsn || ''); AuthSync._notifyFeedback(res.dsn ? 'Sentry DSN עודכן בהצלחה ✓' : 'Sentry DSN אופס.', 'info'); } }); }" style="background: rgba(56, 189, 248, 0.2); border: 1px solid rgba(56, 189, 248, 0.4); color: #7dd3fc; font-weight: 700; padding: 5px 10px; border-radius: 6px; cursor: pointer;">
                                    ⚙️ DSN
                                </button>
                            </div>
                        </div>
                        ` : ''}

                        <!-- Edit Account Form -->
                        <div style="background: rgba(30, 41, 59, 0.4); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
                            <h3 style="font-size: 0.9rem; color: #38bdf8; margin: 0 0 10px 0; display: flex; align-items: center; gap: 6px;">
                                ✏️ עריכת פרטי חשבון
                            </h3>
                            <form onsubmit="event.preventDefault(); const n = document.getElementById('edit-profile-name').value; const e = document.getElementById('edit-profile-email').value; const ph = document.getElementById('edit-profile-phone').value; const s = document.getElementById('edit-profile-sem').value; const p = document.getElementById('edit-profile-pass').value; const a = (document.getElementById('edit-profile-avatar') ? document.getElementById('edit-profile-avatar').value : ''); const isIntl = (document.getElementById('edit-profile-intl') ? document.getElementById('edit-profile-intl').checked : false); AuthSync.updateUserProfile({ name: n, email: e, phone: ph, semester: s, password: p, avatar: a, isInternationalStudent: isIntl });">
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">שם מלא / כינוי:</label>
                                    <input type="text" id="edit-profile-name" class="form-input" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;" value="${safeUserName}" required>
                                </div>
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">כתובת אימייל (אישי או טכניוני):</label>
                                    <input type="email" id="edit-profile-email" class="form-input" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;" placeholder="your.name@gmail.com" value="${safeUserEmail}">
                                </div>
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                                        <label style="font-size: 0.78rem; color: #94a3b8; margin: 0;">📱 מספר טלפון להתראות נייד (SMS / WhatsApp):</label>
                                        <span style="font-size: 0.72rem; color: ${user.phone ? '#10b981' : '#fbbf24'};">${user.phone ? '✓ מוגדר' : '⚠️ לא הוגדר'}</span>
                                    </div>
                                    <input type="tel" id="edit-profile-phone" class="form-input" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;" placeholder="050-1234567" dir="ltr" value="${safeUserPhone}">
                                    <span style="display: block; font-size: 0.72rem; color: #64748b; margin-top: 2px;">לקבלת תזכורות לשיעורים (10 דק׳ מראש), סקירה יומית ודדליינים</span>
                                </div>
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">סמל אישי (Avatar Icon):</label>
                                    <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px;">
                                        ${['🎓', '⚡', '⚙️', '🚀', '🔬', '🤖', '🦁', '🦉', '🦅', '💻', '📐', '🛠️', '🏎️', '🪐', '🎯', '💡'].map(sym => `
                                            <button type="button" class="btn-avatar-pick-item" onclick="document.getElementById('edit-profile-avatar').value='${sym}'; document.querySelectorAll('.btn-avatar-pick-item').forEach(b => b.style.borderColor='rgba(255,255,255,0.12)'); this.style.borderColor='#38bdf8';" style="width: 34px; height: 34px; border-radius: 6px; border: 1.5px solid ${(user.avatar === sym || (!user.avatar && sym === '🎓')) ? '#38bdf8' : 'rgba(255,255,255,0.12)'}; background: rgba(15,23,42,0.85); font-size: 1.15rem; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.15s;">
                                                ${sym}
                                            </button>
                                        `).join('')}
                                    </div>
                                    <div style="display: flex; align-items: center; gap: 8px;">
                                        <input type="text" id="edit-profile-avatar" class="form-input" style="width: 60px; text-align: center; font-size: 1.1rem; padding: 4px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" value="${safeUserAvatar || '🎓'}" maxlength="4" placeholder="סמל">
                                        <span style="font-size: 0.72rem; color: #64748b;">בחר מהרשימה או הזן אימוג'י/אות לבחירתך</span>
                                    </div>
                                </div>
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">איזה סמסטר אתה לומד עכשיו?</label>
                                    <select id="edit-profile-sem" class="form-select" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;">
                                        <option value="1" ${currentSem === 1 ? 'selected' : ''}>סמסטר א׳ (שנה א׳)</option>
                                        <option value="2" ${currentSem === 2 ? 'selected' : ''}>סמסטר ב׳ (שנה א׳)</option>
                                        <option value="3" ${currentSem === 3 ? 'selected' : ''}>סמסטר ג׳ (שנה ב׳)</option>
                                        <option value="4" ${currentSem === 4 ? 'selected' : ''}>סמסטר ד׳ (שנה ב׳)</option>
                                        <option value="5" ${currentSem === 5 ? 'selected' : ''}>סמסטר ה׳ (שנה ג׳)</option>
                                        <option value="6" ${currentSem === 6 ? 'selected' : ''}>סמסטר ו׳ (שנה ג׳)</option>
                                        <option value="7" ${currentSem === 7 ? 'selected' : ''}>סמסטר ז׳ (שנה ד׳)</option>
                                        <option value="8" ${currentSem === 8 ? 'selected' : ''}>סמסטר ח׳ (שנה ד׳)</option>
                                    </select>
                                </div>
                                <div class="form-group" style="margin-bottom: 10px; background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 6px; padding: 8px 10px;">
                                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; margin: 0; font-size: 0.82rem; color: #f8fafc; font-weight: 600;">
                                        <input type="checkbox" id="edit-profile-intl" style="width: 17px; height: 17px; accent-color: #38bdf8; cursor: pointer;" ${(window.gameState && window.gameState.isInternationalStudent) || user.isInternationalStudent ? 'checked' : ''}>
                                        <span>🌍 סטודנט בינלאומי (International Student)</span>
                                    </label>
                                    <span style="display: block; font-size: 0.70rem; color: #94a3b8; margin-top: 3px;">מאפשר רישום לקורסים המוצעים בסמסטר חורף לבינלאומיים (כגון דינמיקה בחורף)</span>
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">שינוי סיסמה (אופציונלי):</label>
                                    <input type="password" id="edit-profile-pass" class="form-input" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;" placeholder="סיסמה חדשה (השאר ריק אם אין שינוי)">
                                </div>
                                <button type="submit" class="btn btn-sm btn-primary" id="btn-save-profile-details" style="width: 100%; padding: 8px; font-weight: 600; font-size: 0.86rem; background: #0284c7; border: none; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;">
                                    💾 שמור פרטי חשבון
                                </button>
                            </form>
                        </div>

                        <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px;">
                            <button type="button" class="btn btn-primary" id="btn-force-pull-cloud" style="padding: 10px; font-size: 0.88rem; font-weight: bold; background: linear-gradient(135deg, #0284c7, #0369a1); border: 1px solid #38bdf8; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; color: #fff; transition: all 0.2s;" onclick="AuthSync.handleUserCloudRestore(this);">
                                📥 שחזר ומשוך עכשיו נתונים מהענן (סנכרון מהטלפון)
                            </button>
                            <div style="display: flex; gap: 8px;">
                                <button type="button" class="btn btn-secondary" style="flex: 1; padding: 8px; font-size: 0.84rem;" onclick="AuthSync.syncToCloud(); if (typeof showHudToast==='function') showHudToast('סונכרן לענן ☁️', 'success');">
                                    📤 גבה מצב נוכחי לענן
                                </button>
                                <button type="button" class="btn btn-outline" style="flex: 1; padding: 8px; font-size: 0.84rem;" onclick="AuthSync.logout()">
                                    🚪 התנתקות
                                </button>
                            </div>
                        </div>

                        <!-- Delete Account Danger Zone (Students Only - Developer Protected) -->
                        ${!isDev ? `
                        <div style="border-top: 1px solid rgba(239, 68, 68, 0.2); padding-top: 10px; margin-top: 6px;">
                            <button type="button" class="btn btn-danger" id="btn-delete-account" style="width: 100%; padding: 7px; font-size: 0.8rem; background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; color: #f87171; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;" onclick="AuthSync.deleteAccount()">
                                🗑️ מחיקת חשבון לצמיתות
                            </button>
                        </div>
                        ` : ''}
                    </div>
                `;
            } else {
                // Render Login / Register / Reset Password View
                const isRegister = activeTab === 'register';
                const isReset = activeTab === 'reset_password';
                
                let titleText = 'התחברות ל-Semestero ME';
                let subText = 'התחבר לחשבון האישי שלך ב-Semestero ME';
                if (isRegister) {
                    titleText = 'יצירת חשבון סטודנט חדש';
                    subText = 'חיבור לענן וסנכרון ההתקדמות שלך';
                } else if (isReset) {
                    titleText = 'איפוס / הגדרת סיסמה';
                    subText = 'אימות דו-שלבי של שם מלא ואימייל רשום לבחירת סיסמה חדשה';
                }

                container.innerHTML = `
                    <div class="modal-header">
                        <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem;">
                            <span>${isReset ? '🔄' : (isRegister ? '✨' : '🔑')}</span> <span>${titleText}</span>
                        </h2>
                        <p style="margin: 6px 0 0 0; font-size: 0.82rem; color: var(--text-muted);">
                            ${subText}
                        </p>
                    </div>
                    <div class="modal-body" style="padding-top: 15px;">
                        <div style="display: flex; gap: 8px; margin-bottom: 14px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 8px;">
                            <button type="button" class="btn btn-sm ${(!isRegister && !isReset) ? 'btn-primary' : 'btn-outline'}" onclick="AuthSync.renderAuthModal('login')" style="flex: 1;">
                                🔑 התחברות
                            </button>
                            <button type="button" class="btn btn-sm btn-outline" onclick="AuthSync.closeAuthModal(); AuthSync.openOnboardingWizard();" style="flex: 1;">
                                ✨ הרשמה (סטודנט חדש)
                            </button>
                        </div>

                        ${isReset ? `
                            <form onsubmit="event.preventDefault(); const id = document.getElementById('reset-ident-input').value; const em = document.getElementById('reset-email-input').value; const p = document.getElementById('reset-pass-input').value; AuthSync.resetPassword(id, p, em);">
                                <div style="margin-bottom: 12px; font-size: 0.82rem; color: #94a3b8; line-height: 1.4;">
                                    לאבטחת חשבונך, הזן את השם המלא <strong>וגם</strong> את כתובת האימייל כפי שנרשמו בחשבון, ובחר סיסמה חדשה.
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">שם מלא (כפי שנרשם בחשבון):</label>
                                    <input type="text" id="reset-ident-input" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="למשל: יוסף כהן" required autofocus>
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">כתובת אימייל רשומה לאימות:</label>
                                    <input type="email" id="reset-email-input" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="student@campus.technion.ac.il" required>
                                </div>
                                <div class="form-group" style="margin-bottom: 16px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">סיסמה חדשה:</label>
                                    <input type="password" id="reset-pass-input" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="הזן סיסמה חדשה (לפחות 4 תווים)" required minlength="4">
                                </div>
                                <button type="submit" class="btn btn-primary btn-block" style="margin-bottom: 10px;">
                                    🔄 אמת פרטים ועדכן סיסמה
                                </button>
                                <div style="text-align: center;">
                                    <button type="button" class="btn btn-ghost btn-sm" onclick="AuthSync.renderAuthModal('login')">
                                        ← חזרה למסך התחברות
                                    </button>
                                </div>
                            </form>
                        ` : (!isRegister ? `
                            <form onsubmit="event.preventDefault(); const u = document.getElementById('auth-username-input').value; const p = document.getElementById('auth-password-input').value; AuthSync.loginWithPassword(u, p);">
                                <div class="form-group" style="margin-bottom: 12px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">שם משתמש או אימייל:</label>
                                    <input type="text" id="auth-username-input" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="שם משתמש או אימייל (למשל: יוסף כהן)" autofocus>
                                </div>
                                <div class="form-group" style="margin-bottom: 16px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">סיסמה:</label>
                                    <input type="password" id="auth-password-input" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="הזן סיסמה" required>
                                </div>
                                <button type="submit" class="btn btn-primary btn-block" style="margin-bottom: 10px;">
                                    🚀 התחבר לחשבון
                                </button>
                                <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px dashed rgba(255,255,255,0.12);">
                                    <button type="button" class="btn btn-secondary btn-block auth-secondary-cta" id="btn-switch-to-register" onclick="AuthSync.closeAuthModal(); AuthSync.openOnboardingWizard();" style="border-color: rgba(56, 189, 248, 0.45); color: #7dd3fc;">
                                        <span>✨</span> <span>צור חשבון חדש (סטודנט חדש) ←</span>
                                    </button>
                                    <button type="button" class="btn btn-ghost btn-block auth-ghost-cta" onclick="AuthSync.closeAuthModal(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');">
                                        <span>👀</span> <span>נסה את המערכת כאורח (ללא התחברות) ←</span>
                                    </button>
                                    <button type="button" class="btn btn-ghost btn-sm" onclick="AuthSync.renderAuthModal('reset_password')" style="color: #38bdf8;">
                                        שכחת סיסמה? / אפס סיסמה
                                    </button>
                                </div>
                            </form>
                        ` : `
                            <form onsubmit="event.preventDefault(); const n = document.getElementById('reg-name-input').value; const p = document.getElementById('reg-password-input').value; const s = document.getElementById('reg-sem-select').value; const e = document.getElementById('reg-email-input').value; const priorCompleted = {}; document.querySelectorAll('.prior-course-check:checked').forEach(chk => { const code = chk.dataset.code; const g = document.getElementById('prior_grade_' + code); priorCompleted[code] = { completed: true, grade: g && g.value ? parseFloat(g.value) : null }; }); AuthSync.registerStudent({ name: n, password: p, startingSemester: s, email: e, priorCompleted: priorCompleted });">
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">שם מלא / כינוי:</label>
                                    <input type="text" id="reg-name-input" class="form-input" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" placeholder="למשל: יוסף כהן" required>
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">סיסמה אישית:</label>
                                    <input type="password" id="reg-password-input" class="form-input" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" placeholder="בחר סיסמה" required minlength="4">
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: var(--text-muted); margin-bottom: 4px;">איזה סמסטר אתה מתחיל עכשיו?</label>
                                    <select id="reg-sem-select" class="form-select" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" onchange="AuthSync.onRegisterSemesterChanged(this.value)">
                                        <option value="1">סמסטר א׳ (שנה א׳ - מתחיל מאפס)</option>
                                        <option value="2">סמסטר ב׳ (שנה א׳)</option>
                                        <option value="3">סמסטר ג׳ (שנה ב׳)</option>
                                        <option value="4">סמסטר ד׳ (שנה ב׳)</option>
                                        <option value="5">סמסטר ה׳ (שנה ג׳)</option>
                                        <option value="6">סמסטר ו׳ (שנה ג׳)</option>
                                        <option value="7">סמסטר ז׳ (שנה ד׳)</option>
                                        <option value="8">סמסטר ח׳ (שנה ד׳)</option>
                                    </select>
                                </div>

                                <!-- Dynamic Prior Courses Checklist for Students Starting > Semester 1 -->
                                <div id="reg-prior-courses-section" style="display: none;"></div>

                                <div class="form-group" style="margin-bottom: 14px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">כתובת אימייל (כל אימייל אישי או טכניוני):</label>
                                    <input type="email" id="reg-email-input" class="form-input" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem;" placeholder="your.name@gmail.com (או כל אימייל)" required>
                                </div>
                                <button type="submit" class="btn btn-primary btn-block">
                                    ✨ צור חשבון והתחל בסיור
                                </button>
                                <div style="display: flex; flex-direction: column; gap: 6px; margin-top: 10px;">
                                    <button type="button" class="btn btn-ghost btn-block auth-ghost-cta" onclick="AuthSync.closeAuthModal(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');">
                                        <span>👀</span> <span>נסה את המערכת כאורח (ללא התחברות) ←</span>
                                    </button>
                                    <button type="button" class="btn btn-ghost btn-sm" onclick="AuthSync.renderAuthModal('login')" style="color: #38bdf8;">
                                        כבר יש לך חשבון קיים? לחץ כאן להתחברות ←
                                    </button>
                                </div>
                            </form>
                        `)}
                    </div>
                `;
            }
        },

        // Dynamic prior courses handler for registration
        onRegisterSemesterChanged(semVal) {
            const sem = parseInt(semVal) || 1;
            const container = document.getElementById('reg-prior-courses-section');
            if (!container) return;
            if (sem <= 1) {
                container.style.display = 'none';
                container.innerHTML = '';
                return;
            }

            // Get curriculum courses from window.SAMPLE_ME_DEGREE
            const allCourses = window.SAMPLE_ME_DEGREE || {};
            let priorCourses = Object.values(allCourses)
                .filter(c => (c.semester || 1) < sem);

            // Special support: Physics 2 variants (114052, 114075) can be completed in Semester 2!
            // When student starts semester >= 2, make sure Physics 1 variants and Physics 2 variants are available in prior courses!
            if (sem >= 2) {
                const hasP2 = priorCourses.some(c => c.code === '114052' || c.code === '114075');
                if (!hasP2) {
                    if (allCourses['114052']) {
                        priorCourses.push({ ...allCourses['114052'], semester: 2, name: allCourses['114052'].name + ' (במידה והוקדם לסמ׳ 2)' });
                    }
                    if (allCourses['114075']) {
                        priorCourses.push({ ...allCourses['114075'], semester: 2, name: allCourses['114075'].name + ' (במידה והוקדם לסמ׳ 2)' });
                    }
                }
            }

            priorCourses.sort((a, b) => (a.semester - b.semester) || a.code.localeCompare(b.code));

            if (priorCourses.length === 0) {
                container.style.display = 'none';
                container.innerHTML = '';
                return;
            }

            let html = `
                <div style="background: rgba(15, 23, 42, 0.7); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 8px; padding: 12px; margin-top: 6px; margin-bottom: 12px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                        <span style="font-size: 0.82rem; font-weight: bold; color: #38bdf8;">
                            📚 קורסים שכבר עשית (סמסטרים 1 עד ${sem - 1}):
                        </span>
                        <button type="button" class="btn btn-xs btn-outline" style="font-size: 0.72rem; padding: 2px 8px; cursor: pointer;" onclick="AuthSync.toggleSelectAllPriorCourses()">
                            סמן הכל / נקה
                        </button>
                    </div>
                    <div style="font-size: 0.76rem; color: #94a3b8; margin-bottom: 8px; line-height: 1.4;">
                        סמן את הקורסים שהשלמת והקלד את ציונם הסופי (0-100). אנו נחשב עבורך ממוצע ונק״ז התחלתיים!
                    </div>
                    <!-- Atuda Tironut option during onboarding -->
                    <div style="background: rgba(56, 189, 248, 0.12); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 6px; padding: 7px 10px; margin-bottom: 8px;">
                        <label style="display: flex; align-items: center; gap: 8px; margin: 0; cursor: pointer; font-size: 0.78rem; color: #f8fafc; font-weight: 600;">
                            <input type="checkbox" class="prior-course-check" data-code="00920001" id="prior_chk_00920001" onchange="AuthSync.togglePriorGradeInput('00920001', this.checked)" style="cursor: pointer; accent-color: #38bdf8; width: 15px; height: 15px;">
                            <span>🪖 עתודאי? השלמת טירונות (2 נק״ז בינארי לתואר)</span>
                        </label>
                        <input type="hidden" id="prior_grade_00920001" value="עובר">
                    </div>
                    <div style="max-height: 200px; overflow-y: auto; padding-right: 4px; display: flex; flex-direction: column; gap: 6px;">
            `;

            priorCourses.forEach(c => {
                html += `
                    <div style="display: flex; align-items: center; justify-content: space-between; background: rgba(30, 41, 59, 0.5); padding: 6px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05); gap: 8px;">
                        <label style="display: flex; align-items: center; gap: 8px; margin: 0; cursor: pointer; flex: 1; font-size: 0.8rem; color: #f1f5f9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                            <input type="checkbox" class="prior-course-check" data-code="${c.code}" id="prior_chk_${c.code}" onchange="AuthSync.togglePriorGradeInput('${c.code}', this.checked)" style="cursor: pointer;">
                            <span style="color: #fbbf24; font-size: 0.74rem;">[סמ׳ ${c.semester}]</span>
                            <span style="font-weight: 500;">${c.name}</span>
                            <span style="color: #64748b; font-size: 0.72rem;">(${c.credits} נק״ז)</span>
                        </label>
                        <div style="display: flex; align-items: center; gap: 4px;">
                            <span style="font-size: 0.72rem; color: #94a3b8;">ציון:</span>
                            <input type="number" min="0" max="100" id="prior_grade_${c.code}" class="prior-course-grade" data-code="${c.code}" placeholder="—" style="width: 52px; padding: 3px 6px; background: #0f172a; border: 1px solid #334155; border-radius: 4px; color: #fff; font-size: 0.8rem; text-align: center;" disabled>
                        </div>
                    </div>
                `;
            });

            html += `
                    </div>
                </div>
            `;
            container.innerHTML = html;
            container.style.display = 'block';
        },

        // Toggle disabled state of prior course grade input
        togglePriorGradeInput(code, isChecked) {
            const gradeInp = document.getElementById('prior_grade_' + code);
            if (!gradeInp) return;
            gradeInp.disabled = !isChecked;
            if (isChecked) {
                gradeInp.focus();
            } else {
                gradeInp.value = '';
            }
        },

        // Toggle select all prior courses in registration form
        toggleSelectAllPriorCourses() {
            const checks = document.querySelectorAll('.prior-course-check');
            if (!checks.length) return;
            const allChecked = Array.from(checks).every(c => c.checked);
            checks.forEach(c => {
                c.checked = !allChecked;
                this.togglePriorGradeInput(c.dataset.code, c.checked);
            });
        },

        // Initialize Supabase Client
        initSupabaseFromStorage() {
            let url = DEFAULT_SUPABASE_URL;
            let anonKey = DEFAULT_SUPABASE_ANON_KEY;

            try {
                const confStr = localStorage.getItem(SUPABASE_CONFIG_KEY);
                if (confStr) {
                    const conf = JSON.parse(confStr);
                    if (conf.url && conf.anonKey) {
                        url = conf.url.trim();
                        anonKey = conf.anonKey.trim();
                    }
                }
            } catch (e) {}

            if (url && anonKey && window.supabase) {
                try {
                    supabaseClient = window.supabase.createClient(url, anonKey);
                    console.log('[AuthSync] Supabase Cloud connected to:', url);
                    if (this.isLoggedIn()) {
                        this.setupRealtimeSubscription();
                        this.pullLatestStateFromCloud(true);
                    }
                    this.setupResumeCloudPull();
                    return;
                } catch (e) {
                    console.warn('[AuthSync] Supabase client init error:', e);
                }
            }
        },

        // Automatically re-pull from Supabase Cloud when app/tab returns from background, reconnects, or periodically while visible
        setupResumeCloudPull() {
            if (typeof window === 'undefined' || window._authSyncResumeHooked) return;
            window._authSyncResumeHooked = true;
            const triggerResumePull = (forcePull = false) => {
                if (!supabaseClient || !this.isLoggedIn()) return;
                if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                const now = Date.now();
                if (!forcePull && window._lastAuthResumePullAt && (now - window._lastAuthResumePullAt) < 5000) return;
                window._lastAuthResumePullAt = now;
                // Re-establish realtime channel if it was dropped while device slept
                try {
                    if (realtimeChannel && realtimeChannel.state && realtimeChannel.state !== 'joined' && realtimeChannel.state !== 'joining') {
                        this.setupRealtimeSubscription();
                    }
                } catch (e) {}
                // Metadata-gated pull (~90B updated_at check unless remote changed)
                this.pullLatestStateFromCloud(false).then(() => {
                    if (typeof window.syncNativeAndroidWidgets === 'function') {
                        window.syncNativeAndroidWidgets();
                    }
                }).catch(() => {});
            };
            const flushPendingUpload = () => {
                if (!supabaseClient || !this.isLoggedIn() || isApplyingRemoteUpdate) return;
                if (syncTimeout) {
                    clearTimeout(syncTimeout);
                    syncTimeout = null;
                    this.syncToCloud();
                }
            };
            if (typeof document !== 'undefined' && document.addEventListener) {
                document.addEventListener('visibilitychange', () => {
                    if (document.hidden) {
                        flushPendingUpload();
                    } else {
                        triggerResumePull(false);
                    }
                });
            }
            if (window.addEventListener) {
                window.addEventListener('focus', () => triggerResumePull(false));
                window.addEventListener('pagehide', flushPendingUpload);
                window.addEventListener('online', () => {
                    triggerResumePull(true);
                    flushPendingUpload();
                });
            }
            // Low-egress periodic fallback check: 60s when Realtime WebSocket is live (30s if disconnected), gated by ~90B updated_at check
            if (!periodicSyncInterval && typeof setInterval === 'function') {
                periodicSyncInterval = setInterval(() => {
                    if (typeof document !== 'undefined' && document.hidden) return;
                    if (!supabaseClient || !this.isLoggedIn()) return;
                    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                    const minCheckGapMs = (realtimeChannelStatus === 'SUBSCRIBED') ? 60000 : 30000;
                    if ((Date.now() - lastPullMetaCheckAt) < minCheckGapMs) return;
                    this.pullLatestStateFromCloud(false).catch(() => {});
                }, 30000);
                if (periodicSyncInterval && typeof periodicSyncInterval.unref === 'function') {
                    periodicSyncInterval.unref();
                }
            }
        },

        // Setup real-time postgres changes listener for active user
        setupRealtimeSubscription() {
            if (!supabaseClient || !this.isLoggedIn()) return;
            const user = this.getActiveUser();
            if (!user || !user.id || user.id === 'guest') return;

            if (realtimeChannel) {
                try {
                    supabaseClient.removeChannel(realtimeChannel);
                } catch (e) {}
                realtimeChannel = null;
            }

            try {
                realtimeChannel = supabaseClient
                    .channel('public:user_states:' + user.id)
                    .on(
                        'postgres_changes',
                        {
                            event: '*',
                            schema: 'public',
                            table: 'user_states',
                            filter: 'user_id=eq.' + user.id
                        },
                        (payload) => {
                            console.log('[AuthSync Realtime] Remote update received:', payload);
                            if (payload && payload.new && !payload.new.state_json) {
                                // Large TOASTed row omitted state_json in WAL event: NEVER cache updated_at before pulling full row!
                                this.pullLatestStateFromCloud(true).catch(() => {});
                                return;
                            }
                            if (payload && payload.new && payload.new.state_json) {
                                if (payload.new.updated_at) {
                                    setCachedRemoteUpdatedAt(user.id, payload.new.updated_at);
                                }
                                const remoteState = sanitizeInboundState(payload.new.state_json, user.id);
                                const remoteJson = JSON.stringify(remoteState);

                                // Avoid echoing our own state that was just uploaded
                                if (remoteJson === lastUploadedStateJson) {
                                    return;
                                }

                                const key = this.getUserStorageKey(user.id);
                                const localRaw = localStorage.getItem(key);
                                let localState = null;
                                try {
                                    localState = localRaw ? JSON.parse(localRaw) : null;
                                } catch (e) {}

                                // Preserve strictly user-scoped phone number if remote state lacks it
                                const scopedPhone = localStorage.getItem(getScopedPhoneKey(user.id));
                                if (scopedPhone && (!remoteState.userProfile || !remoteState.userProfile.phone)) {
                                    if (!remoteState.userProfile) remoteState.userProfile = {};
                                    remoteState.userProfile.phone = scopedPhone;
                                }

                                // Non-destructive bidirectional task & dismissal merge
                                const rawCanonicalBefore = canonicalStateForDiff(remoteState);
                                applyMergedSyncMetadata(localState, remoteState);

                                // Sync Attendance bidirectionally if remote carries it
                                if (remoteState.attendance && window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') {
                                    window.AttendanceHub.loadFromGameState(remoteState.attendance);
                                }
                                // Sync Exam Readiness & Past Exams bidirectionally if remote carries it
                                if (remoteState.examPrep && window.ExamReadinessHub && typeof window.ExamReadinessHub.loadFromGameState === 'function') {
                                    window.ExamReadinessHub.loadFromGameState(remoteState.examPrep);
                                }

                                let mergedRemoteJson = JSON.stringify(remoteState);
                                // Push merged result back only when semantic CRDT data (not volatile timestamps) enriched remote
                                const localContributedNewerData = (canonicalStateForDiff(remoteState) !== rawCanonicalBefore);
                                if (localContributedNewerData) {
                                    remoteState.lastModified = Math.max(
                                        Date.now(),
                                        Number((localState && localState.lastModified) || 0),
                                        Number(remoteState.lastModified || 0)
                                    );
                                    mergedRemoteJson = JSON.stringify(remoteState);
                                }
                                const canWritebackNow = localContributedNewerData &&
                                    ((Date.now() - lastRealtimeWritebackAt) >= 15000) &&
                                    (mergedRemoteJson !== lastRealtimeWritebackJson);

                                if (localRaw !== mergedRemoteJson) {
                                    isApplyingRemoteUpdate = true;
                                    try {
                                        if (!canWritebackNow) {
                                            lastUploadedStateJson = mergedRemoteJson;
                                        }
                                        localStorage.setItem(key, mergedRemoteJson);
                                        if (user.id === 'adir_moshe' && this.isAdirActive()) {
                                            localStorage.setItem(LEGACY_SAVE_KEY, mergedRemoteJson);
                                        }
                                        this.syncScopedIntegrationKeys(user.id, remoteState);
                                        if (window.setGlobalGameState) {
                                            window.setGlobalGameState(remoteState);
                                        }
                                        if (remoteState.degreePlan && Array.isArray(remoteState.degreePlan)) {
                                            try {
                                                const v2Key = user.id === 'adir_moshe' ? 'atlas_me_custom_degree_plan_v2_adir' : `atlas_me_custom_degree_plan_v2_${user.id}`;
                                                const v1Key = user.id === 'adir_moshe' ? 'atlas_me_custom_degree_plan_v1_adir' : `atlas_me_custom_degree_plan_v1_${user.id}`;
                                                const planPayload = JSON.stringify({
                                                    semesters: remoteState.degreePlan,
                                                    unassigned: remoteState.degreePlanUnassigned || []
                                                });
                                                localStorage.setItem(v2Key, planPayload);
                                                localStorage.setItem(v1Key, JSON.stringify(remoteState.degreePlan));

                                                if (window.DegreePlanner && typeof window.DegreePlanner.adoptPlanFromState === 'function') {
                                                    window.DegreePlanner.adoptPlanFromState(remoteState.degreePlan, remoteState.degreePlanUnassigned);
                                                }
                                            } catch (e) {}
                                        }
                                        this.refreshAllAppViews();
                                        const nowTs = Date.now();
                                        const silentCooldownOk = !window._lastRealtimeSyncToastAt || (nowTs - window._lastRealtimeSyncToastAt >= 45000);
                                        if (silentCooldownOk && typeof showHudToast === 'function') {
                                            window._lastRealtimeSyncToastAt = nowTs;
                                            showHudToast('סונכרן בזמן אמת מענן Semestero ME ☁️', 'info');
                                        }
                                    } finally {
                                        isApplyingRemoteUpdate = false;
                                        if (pendingSyncAfterRemoteApply) {
                                            const queued = pendingSyncAfterRemoteApply;
                                            pendingSyncAfterRemoteApply = null;
                                            this.triggerDebouncedCloudSync(queued);
                                        } else if (canWritebackNow) {
                                            lastRealtimeWritebackAt = Date.now();
                                            lastRealtimeWritebackJson = mergedRemoteJson;
                                            this.triggerDebouncedCloudSync(remoteState);
                                        }
                                    }
                                } else if (canWritebackNow) {
                                    lastRealtimeWritebackAt = Date.now();
                                    lastRealtimeWritebackJson = mergedRemoteJson;
                                    this.triggerDebouncedCloudSync(remoteState);
                                }
                            }
                        }
                    )
                    .subscribe((status) => {
                        realtimeChannelStatus = status || 'CLOSED';
                        console.log('[AuthSync Realtime] Channel status for', user.id, ':', status);
                        this.updateHudAuthControls();
                    });
            } catch (err) {
                console.warn('[AuthSync] Realtime subscribe error:', err);
            }
        },

        // Pull latest state for active user from Supabase Cloud (updated_at-gated when !force)
        async pullLatestStateFromCloud(force = false) {
            if (!supabaseClient || !this.isLoggedIn()) return null;
            const user = this.getActiveUser();
            if (!user || !user.id || user.id === 'guest') return null;

            try {
                lastPullMetaCheckAt = Date.now();
                const key = this.getUserStorageKey(user.id);
                const localRaw = localStorage.getItem(key);
                let localState = null;
                try {
                    localState = localRaw ? JSON.parse(localRaw) : null;
                } catch (e) {}

                const fetchRes = await fetchRemoteRowIfChanged(user.id, Boolean(force || !localRaw));
                if (fetchRes.error) {
                    console.warn('[AuthSync] Cloud query notice:', fetchRes.error.message);
                    return null;
                }
                if (fetchRes.skippedUnchanged && localState) {
                    return localState;
                }
                const data = fetchRes.row;

                if (data && data.updated_at) {
                    setCachedRemoteUpdatedAt(user.id, data.updated_at);
                }

                if (data && data.state_json) {
                    let remoteState = sanitizeInboundState(data.state_json, user.id);
                    if (user.id === 'adir_moshe' && this.isAdirActive()) {
                        const remoteGpa = remoteState ? (remoteState.gpa || 0) : 0;
                        const remoteHasCalc = remoteState && remoteState.courses && remoteState.courses['104041'] && remoteState.courses['104041'].grade;
                        if (remoteGpa === 0 || !remoteHasCalc) {
                            console.warn('[AuthSync] Remote cloud state for Adir has GPA 0 or missing grades. Rejecting cloud state and auto-healing from PRELOADED_USER_STATE...');
                            const preloaded = getPreloadedUserState();
                            if (preloaded) {
                                remoteState = JSON.parse(JSON.stringify(preloaded));
                                this.syncToCloud(remoteState);
                            }
                        }
                    }

                    const localLastMod = (localState && localState.lastModified) || 0;
                    const remoteLastMod = (remoteState && remoteState.lastModified) || (data && data.updated_at ? new Date(data.updated_at).getTime() : 0);

                    // Preserve strictly user-scoped phone number if remote state lacks it
                    const scopedPhone = localStorage.getItem(getScopedPhoneKey(user.id));
                    if (scopedPhone && (!remoteState.userProfile || !remoteState.userProfile.phone)) {
                        if (!remoteState.userProfile) remoteState.userProfile = {};
                        remoteState.userProfile.phone = scopedPhone;
                    }

                    // Always run non-destructive bidirectional merge between local and remote (even if localLastMod >= remoteLastMod)
                    const rawCanonicalBefore = canonicalStateForDiff(remoteState);
                    let finalState = remoteState;
                    if (!force && localLastMod > 0 && remoteLastMod < localLastMod && localState) {
                        const localBased = JSON.parse(JSON.stringify(localState));
                        const rawDel = Array.from(new Set([...(localBased.deletedTaskIds || []), ...(remoteState.deletedTaskIds || [])]));
                        const tsMeta = mergeTombstoneTimestamps(localBased, remoteState, rawDel);
                        localBased.courses = mergeCoursesPreservingTaskCompletion(
                            localBased.courses || {},
                            remoteState.courses || {},
                            Object.assign({}, remoteState.completedTaskRegistry || {}, localBased.completedTaskRegistry || {}),
                            Object.assign({}, remoteState.dismissedTaskRegistry || {}, localBased.dismissedTaskRegistry || {}),
                            tsMeta.deletedTaskIds,
                            tsMeta.deletedTaskTimestamps,
                            tsMeta.revivedTaskTimestamps
                        );
                        localBased.completedTaskRegistry = Object.assign({}, remoteState.completedTaskRegistry || {}, localBased.completedTaskRegistry || {});
                        localBased.dismissedTaskRegistry = Object.assign({}, remoteState.dismissedTaskRegistry || {}, localBased.dismissedTaskRegistry || {});
                        localBased.deletedTaskIds = tsMeta.deletedTaskIds;
                        localBased.deletedTaskTimestamps = tsMeta.deletedTaskTimestamps;
                        localBased.revivedTaskTimestamps = tsMeta.revivedTaskTimestamps;
                        reconcileCompletedRegistryWithMergedCourses(localBased.courses, localBased.completedTaskRegistry);
                        mergeTimetableAndIntegrations(remoteState, localBased);
                        mergeCustomCalendarState(remoteState, localBased, localBased);
                        finalState = localBased;
                    } else {
                        applyMergedSyncMetadata(localState, remoteState);
                        finalState = remoteState;
                    }

                    // Sync Attendance bidirectionally if merged state carries it
                    if (finalState.attendance && window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') {
                        window.AttendanceHub.loadFromGameState(finalState.attendance);
                    }
                    // Sync Exam Readiness & Past Exams bidirectionally if merged state carries it
                    if (finalState.examPrep && window.ExamReadinessHub && typeof window.ExamReadinessHub.loadFromGameState === 'function') {
                        window.ExamReadinessHub.loadFromGameState(finalState.examPrep);
                    }

                    let mergedStateJson = JSON.stringify(finalState);
                    const hasLocalMergeUpdates = (canonicalStateForDiff(finalState) !== rawCanonicalBefore);
                    if (hasLocalMergeUpdates && !window._isInitialBootLoading) {
                        finalState.lastModified = Math.max(Date.now(), localLastMod, remoteLastMod);
                        mergedStateJson = JSON.stringify(finalState);
                    }

                    isApplyingRemoteUpdate = true;
                    try {
                        if (!hasLocalMergeUpdates) {
                            lastUploadedStateJson = mergedStateJson;
                        }
                        localStorage.setItem(key, mergedStateJson);
                        if (user.id === 'adir_moshe' && this.isAdirActive()) {
                            localStorage.setItem(LEGACY_SAVE_KEY, mergedStateJson);
                        }
                        this.syncScopedIntegrationKeys(user.id, finalState);
                        if (window.setGlobalGameState) {
                            window.setGlobalGameState(finalState);
                        }
                        if (finalState.degreePlan && Array.isArray(finalState.degreePlan)) {
                            try {
                                const v2Key = user.id === 'adir_moshe' ? 'atlas_me_custom_degree_plan_v2_adir' : `atlas_me_custom_degree_plan_v2_${user.id}`;
                                const v1Key = user.id === 'adir_moshe' ? 'atlas_me_custom_degree_plan_v1_adir' : `atlas_me_custom_degree_plan_v1_${user.id}`;
                                const planPayload = JSON.stringify({
                                    semesters: finalState.degreePlan,
                                    unassigned: finalState.degreePlanUnassigned || []
                                });
                                localStorage.setItem(v2Key, planPayload);
                                localStorage.setItem(v1Key, JSON.stringify(finalState.degreePlan));

                                if (window.DegreePlanner && typeof window.DegreePlanner.adoptPlanFromState === 'function') {
                                    window.DegreePlanner.adoptPlanFromState(finalState.degreePlan, finalState.degreePlanUnassigned);
                                }
                            } catch (e) {}
                        }
                        this.refreshAllAppViews();
                        console.log('[AuthSync] Pulled and merged remote state for:', user.name);
                    } finally {
                        isApplyingRemoteUpdate = false;
                        if (pendingSyncAfterRemoteApply) {
                            const queued = pendingSyncAfterRemoteApply;
                            pendingSyncAfterRemoteApply = null;
                            this.triggerDebouncedCloudSync(queued);
                        }
                    }
                    // Write back merged state whenever local contributed newer task/plan changes (avoiding boot echo-upload)
                    if (hasLocalMergeUpdates && !window._isInitialBootLoading) {
                        this.triggerDebouncedCloudSync(finalState);
                    }
                    return finalState;
                } else if (user.id === 'adir_moshe' && this.isAdirActive()) {
                    // Upload initial local state to cloud if missing
                    this.syncToCloud();
                }
            } catch (e) {
                console.warn('[AuthSync] Exception in pullLatestStateFromCloud:', e);
            }
            return null;
        },

        // User clicked Cloud Restore button in Account modal
        async handleUserCloudRestore(btnElement) {
            if (!btnElement) btnElement = document.getElementById('btn-force-pull-cloud');
            const originalHtml = btnElement ? btnElement.innerHTML : '📥 שחזר ומשוך עכשיו נתונים מהענן (סנכרון מהטלפון)';
            if (btnElement) {
                btnElement.disabled = true;
                btnElement.innerHTML = '⏳ מושך נתונים מהענן של הטלפון...';
                btnElement.style.opacity = '0.7';
            }

            try {
                const res = await this.pullLatestStateFromCloud(true);
                if (res && res.courses) {
                    const count = Object.keys(res.courses).length;
                    if (btnElement) {
                        btnElement.innerHTML = '✅ שוחזר בהצלחה!';
                        btnElement.style.background = '#10b981';
                    }
                    if (typeof showToastNotification === 'function') {
                        showToastNotification(`✅ שוחזרו בהצלחה ${count} קורסים והעדפות מהטלפון!`, 'success');
                    }
                    setTimeout(() => {
                        this.closeAuthModal();
                    }, 800);
                } else {
                    if (btnElement) {
                        btnElement.innerHTML = '⚠️ לא נמצאו נתונים חדשים בענן';
                    }
                    if (typeof showToastNotification === 'function') {
                        showToastNotification('⚠️ לא נמצאו נתונים מעודכנים יותר בענן.', 'warning');
                    }
                    setTimeout(() => {
                        if (btnElement) {
                            btnElement.disabled = false;
                            btnElement.innerHTML = originalHtml;
                            btnElement.style.opacity = '1';
                        }
                    }, 2000);
                }
            } catch (err) {
                console.error('[AuthSync] Restore error:', err);
                if (btnElement) {
                    btnElement.disabled = false;
                    btnElement.innerHTML = originalHtml;
                    btnElement.style.opacity = '1';
                }
                if (typeof showToastNotification === 'function') {
                    showToastNotification('❌ שגיאה במשיכת נתונים: ' + (err.message || err), 'error');
                }
            }
        },

        // Debounced sync to Supabase Cloud (never silently drops edits during remote apply)
        triggerDebouncedCloudSync(state) {
            if (!supabaseClient || !this.isLoggedIn()) return;
            if (isApplyingRemoteUpdate) {
                pendingSyncAfterRemoteApply = state || (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
                return;
            }
            clearTimeout(syncTimeout);
            syncTimeout = setTimeout(() => {
                syncTimeout = null;
                this.syncToCloud(state);
            }, 1200);
        },

        // Force immediate sync to cloud with pull-before-push CRDT merge (eliminates PC/Tablet/Phone blind overwrites)
        async syncToCloud(stateToSync) {
            if (!this.isLoggedIn()) return;
            if (isApplyingRemoteUpdate) {
                pendingSyncAfterRemoteApply = stateToSync || (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
                return;
            }
            const user = this.getActiveUser();
            if (!user || !user.id || user.id === 'guest') return;

            let state = stateToSync || (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
            if (!state) return;

            if (isSyncingToCloud) {
                queuedSyncState = state;
                return;
            }

            if (user.id === 'adir_moshe') {
                const isCorrupted = !state || !state.courses || !state.gpa || state.gpa === 0 || !state.courses['104041'] || !state.courses['104041'].grade;
                if (isCorrupted) {
                    console.error('[AuthSync] BLOCKED: Attempt to sync corrupted GPA=0 state for Adir Moshe to cloud. Healing from PRELOADED_USER_STATE...');
                    const preloaded = getPreloadedUserState();
                    if (preloaded) {
                        state = JSON.parse(JSON.stringify(preloaded));
                        this.saveActiveUserState(state);
                        if (window.setGlobalGameState) window.setGlobalGameState(state);
                    } else {
                        return; // ABORT - do not overwrite cloud with corrupted data!
                    }
                }
            }

            // Ensure Attendance state is packaged into cloud payload without mutating updatedAt on idle syncs
            if (window.AttendanceHub && typeof window.AttendanceHub.records === 'object') {
                const nextRecords = window.AttendanceHub.records || {};
                const nextQueue = window.AttendanceHub.catchupQueue || [];
                const nextQuotas = window.AttendanceHub.quotas || {};
                const prevAtt = state.attendance || {};
                const prevSignature = JSON.stringify({
                    records: prevAtt.records || {},
                    catchupQueue: prevAtt.catchupQueue || [],
                    quotas: prevAtt.quotas || {}
                });
                const nextSignature = JSON.stringify({
                    records: nextRecords,
                    catchupQueue: nextQueue,
                    quotas: nextQuotas
                });
                state.attendance = {
                    records: nextRecords,
                    catchupQueue: nextQueue,
                    quotas: nextQuotas,
                    updatedAt: (prevSignature === nextSignature && prevAtt.updatedAt) ? prevAtt.updatedAt : Date.now()
                };
            }

            // Ensure Exam Prep state is packaged into cloud payload
            if (window.gameState && window.gameState.examPrep) {
                state.examPrep = window.gameState.examPrep;
            }

            if (!supabaseClient) return;
            const initialStateJson = JSON.stringify(state);
            if (initialStateJson === lastUploadedStateJson) {
                return; // State identical to cloud copy, skip upload
            }

            isSyncingToCloud = true;
            try {
                // Pull-before-push CRDT check (updated_at-gated to skip downloading unchanged 240KB payloads)
                let stateForUpload = state;
                try {
                    const preRes = await fetchRemoteRowIfChanged(user.id, false);
                    const remoteRow = (!preRes.skippedUnchanged && !preRes.error) ? preRes.row : null;
                    if (remoteRow && remoteRow.updated_at) {
                        setCachedRemoteUpdatedAt(user.id, remoteRow.updated_at);
                    }
                    if (remoteRow && remoteRow.state_json) {
                        const remoteSanitized = sanitizeInboundState(remoteRow.state_json, user.id);
                        const remoteJson = JSON.stringify(remoteSanitized);
                        if (remoteJson && remoteJson !== lastUploadedStateJson && remoteJson !== initialStateJson) {
                            const mergedLocal = JSON.parse(JSON.stringify(state));
                            const rawDel = Array.from(new Set([...(mergedLocal.deletedTaskIds || []), ...(remoteSanitized.deletedTaskIds || [])]));
                            const tsMeta = mergeTombstoneTimestamps(mergedLocal, remoteSanitized, rawDel);
                            mergedLocal.courses = mergeCoursesPreservingTaskCompletion(
                                mergedLocal.courses || {},
                                remoteSanitized.courses || {},
                                Object.assign({}, remoteSanitized.completedTaskRegistry || {}, mergedLocal.completedTaskRegistry || {}),
                                Object.assign({}, remoteSanitized.dismissedTaskRegistry || {}, mergedLocal.dismissedTaskRegistry || {}),
                                tsMeta.deletedTaskIds,
                                tsMeta.deletedTaskTimestamps,
                                tsMeta.revivedTaskTimestamps
                            );
                            mergedLocal.completedTaskRegistry = Object.assign({}, remoteSanitized.completedTaskRegistry || {}, mergedLocal.completedTaskRegistry || {});
                            mergedLocal.dismissedTaskRegistry = Object.assign({}, remoteSanitized.dismissedTaskRegistry || {}, mergedLocal.dismissedTaskRegistry || {});
                            mergedLocal.deletedTaskIds = tsMeta.deletedTaskIds;
                            mergedLocal.deletedTaskTimestamps = tsMeta.deletedTaskTimestamps;
                            mergedLocal.revivedTaskTimestamps = tsMeta.revivedTaskTimestamps;
                            reconcileCompletedRegistryWithMergedCourses(mergedLocal.courses, mergedLocal.completedTaskRegistry);
                            mergeTimetableAndIntegrations(remoteSanitized, mergedLocal);
                            mergeCustomCalendarState(remoteSanitized, mergedLocal, mergedLocal);
                            if (remoteSanitized.attendance && (!mergedLocal.attendance || (remoteSanitized.attendance.updatedAt || 0) > (mergedLocal.attendance.updatedAt || 0))) {
                                mergedLocal.attendance = remoteSanitized.attendance;
                            }
                            if (remoteSanitized.examPrep && (!mergedLocal.examPrep || (remoteSanitized.examPrep.updatedAt || 0) > (mergedLocal.examPrep.updatedAt || 0))) {
                                mergedLocal.examPrep = remoteSanitized.examPrep;
                            }
                            stateForUpload = mergedLocal;
                            const mergedUploadJson = JSON.stringify(stateForUpload);
                            if (mergedUploadJson !== initialStateJson) {
                                isApplyingRemoteUpdate = true;
                                try {
                                    const key = this.getUserStorageKey(user.id);
                                    localStorage.setItem(key, mergedUploadJson);
                                    if (user.id === 'adir_moshe' && this.isAdirActive()) {
                                        localStorage.setItem(LEGACY_SAVE_KEY, mergedUploadJson);
                                    }
                                    if (window.setGlobalGameState) window.setGlobalGameState(stateForUpload);
                                    this.refreshAllAppViews();
                                } finally {
                                    isApplyingRemoteUpdate = false;
                                }
                            }
                        }
                    }
                } catch (preErr) {
                    // Proceed with upload if pre-fetch is unavailable in mock/offline test
                }

                const stateJson = JSON.stringify(stateForUpload);
                if (stateJson === lastUploadedStateJson) {
                    return;
                }

                const upsertUpdatedAt = new Date().toISOString();
                const { data, error } = await supabaseClient
                    .from('user_states')
                    .upsert({
                        user_id: user.id,
                        user_email: user.email || '',
                        user_name: user.name,
                        state_json: stateForUpload,
                        updated_at: upsertUpdatedAt
                    }, { onConflict: 'user_id' });

                if (error) {
                    console.error('[AuthSync] Cloud sync error:', error);
                } else {
                    lastUploadedStateJson = stateJson;
                    setCachedRemoteUpdatedAt(user.id, upsertUpdatedAt);
                    console.log('[AuthSync] Synced state to cloud for user:', user.name);
                }
            } catch (err) {
                console.error('[AuthSync] Network error during cloud sync:', err);
            } finally {
                isSyncingToCloud = false;
                if (queuedSyncState) {
                    const nextState = queuedSyncState;
                    queuedSyncState = null;
                    this.triggerDebouncedCloudSync(nextState);
                }
            }
        },
        escapeAuthHtml,
        sanitizeAvatarSymbol,
        sanitizePostgrestLiteral,
        checkAuthRateLimit,
        recordAuthFailure,
        clearAuthFailures,
        mergeCoursesPreservingTaskCompletion,
        mergeCustomCalendarState
    };

    window.AuthSync = AuthSync;
    window.openConnectModal = function(service) {
        if (window.AuthSync && typeof window.AuthSync.openConnectModal === 'function') {
            window.AuthSync.openConnectModal(service);
        }
    };
})(window);

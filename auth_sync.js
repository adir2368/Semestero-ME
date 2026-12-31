// Atlas ME - Single-User Authentication & Supabase Cloud Sync Engine

(function(window) {
    'use strict';

    const SESSION_USER_KEY = 'ast_logged_in_user';
    const SESSION_PROOF_KEY = 'ast_auth_verified_v3';
    const DEVICE_NONCE_KEY = 'ast_device_auth_nonce_v3';
    const CLOUD_SESSION_KEY = 'ast_cloud_session_v1';
    const LEGACY_SAVE_KEY = 'academic_skill_tree_save';
    const SUPABASE_CONFIG_KEY = 'ast_supabase_config';

    // Atlas ME Global Supabase Cloud Configuration
    const DEFAULT_SUPABASE_URL = 'https://asxpbepuvhbafsjlogag.supabase.co';
    const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_BdrsUJFsNOGssCY7Gv7eNQ_UXkm2zFy';

    // Salt for the isolated QA sandbox. Real passwords are checked on the server (supabase/001_server_login.sql).
    const AUTH_SALT = 'semestero_me_auth_salt_v3:';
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
            localStorage.removeItem(CLOUD_SESSION_KEY);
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

    const QA_USER_ID = 'student_mvbfvvtuf9w';
    const CLOUD_UPLOAD_DEBOUNCE_MS = 30000;
    const CLOUD_UPLOAD_MAX_WAIT_MS = 3 * 60 * 1000;
    const CLOUD_CONFLICT_RETRY_MS = 1200;
    const CLOUD_POLL_INTERVAL_MS = 5 * 60 * 1000;
    let pendingUploadState = null;
    let pendingUploadFirstAt = 0;
    let queuedSyncPending = false;
    let queuedSyncImmediate = false;
    let supabaseClient = null;
    let syncTimeout = null;
    let isApplyingRemoteUpdate = false;
    let lastUploadedStateJson = '';
    let lastKnownRemoteUpdatedAt = '';
    let lastPullMetaCheckAt = 0;
    let pendingSyncAfterRemoteApply = null;
    let isSyncingToCloud = false;
    let queuedSyncState = null;
    let periodicSyncInterval = null;
    let lastUploadedCanonical = '';
    let saveConflictRetries = 0;
    let sessionNoticeShown = false;
    let lastKnownServerEpochMs = 0;
    let lastIssuedSyncTs = 0;
    let offlineBackupOfferReady = false;
    let offlineBackupAccounts = [];

    function recordServerTimestampAnchor(tsInput) {
        const ms = (typeof tsInput === 'number') ? tsInput : Date.parse(String(tsInput || ''));
        if (Number.isFinite(ms) && ms > lastKnownServerEpochMs) {
            lastKnownServerEpochMs = ms;
        }
    }

    function nextMonotonicSyncTs() {
        const now = Date.now();
        const anchor = Math.max(now, lastKnownServerEpochMs + 1, lastIssuedSyncTs + 1);
        lastIssuedSyncTs = anchor;
        return anchor;
    }

    if (typeof window !== 'undefined') {
        window.nextSemesteroSyncTs = nextMonotonicSyncTs;
    }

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

    function readSavedLocalRecord(storageKey) {
        const raw = localStorage.getItem(storageKey);
        let state = null;
        try {
            state = raw ? JSON.parse(raw) : null;
            if (state) normalizeLegacySummerNine(state);
        } catch (e) {}
        const hasData = Boolean(state && state.courses && typeof state.courses === 'object' && Object.keys(state.courses).length > 0);
        return { raw, state, hasData };
    }

    function isSameActiveUser(authSync, uid) {
        if (!authSync || !uid || uid === 'guest' || !authSync.isLoggedIn()) return false;
        const cur = authSync.getActiveUser();
        return Boolean(cur && cur.id === uid);
    }

    function packageRuntimeHubsIntoState(state) {
        if (!state || typeof state !== 'object') return state;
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
        if (window.gameState && window.gameState.examPrep) {
            state.examPrep = window.gameState.examPrep;
        }
        return state;
    }

    function resolveLatestStateForUpload(uid, storageKey, explicitState) {
        if (explicitState && uid === 'adir_moshe') {
            const isCorrupted = !explicitState.courses || !explicitState.gpa || explicitState.gpa === 0 || !explicitState.courses['104041'] || !explicitState.courses['104041'].grade;
            if (isCorrupted) return explicitState; // let Adir corruption guard handle it
        }
        const saved = readSavedLocalRecord(storageKey);
        if (!explicitState) {
            const base = saved.hasData ? saved.state : (window.getGlobalGameState ? window.getGlobalGameState() : window.gameState);
            return base ? JSON.parse(JSON.stringify(base)) : null;
        }
        if (saved.hasData) {
            const savedMod = Number(saved.state.lastModified) || 0;
            const explicitMod = Number(explicitState.lastModified) || 0;
            if (savedMod >= explicitMod) {
                return JSON.parse(JSON.stringify(saved.state));
            }
        }
        return JSON.parse(JSON.stringify(explicitState));
    }

    function replaceWaitingUploadCopy(mergedState) {
        if (pendingUploadState) pendingUploadState = mergedState;
        if (queuedSyncState) queuedSyncState = mergedState;
        if (pendingSyncAfterRemoteApply) pendingSyncAfterRemoteApply = mergedState;
    }

    // Text that is equal whenever two saves hold the same data. The database returns fields in its own order, so
    // fields are sorted here; comparing raw text made devices re-upload identical data to each other endlessly.
    function stableStringify(value) {
        if (Array.isArray(value)) {
            const parts = value.map(stableStringify);
            const plain = value.every(v => v === null || typeof v !== 'object');
            return '[' + (plain ? parts.sort() : parts).join(',') + ']';
        }
        if (value && typeof value === 'object') {
            return '{' + Object.keys(value).sort().filter(k => value[k] !== undefined)
                .map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
        }
        return JSON.stringify(value === undefined ? null : value);
    }

    function canonicalStateForDiff(stateObj) {
        if (!stateObj || typeof stateObj !== 'object') return '';
        try {
            const clone = Object.assign({}, stateObj);
            ['lastModified', 'degreePlanUpdatedAt', 'usageTelemetry', 'account_password', 'account_password_hash', 'password'].forEach(k => delete clone[k]);
            ['userTaskOverrides', 'completedTaskRegistry', 'dismissedTaskRegistry', 'deletedTaskTimestamps', 'revivedTaskTimestamps', 'deletedCalendarEventTimestamps', 'eventGroupColors', 'migrationsApplied'].forEach(k => {
                if (clone[k] && typeof clone[k] === 'object' && !Array.isArray(clone[k]) && Object.keys(clone[k]).length === 0) delete clone[k];
            });
            ['deletedTaskIds', 'customCalendarEvents', 'customEventGroups'].forEach(k => {
                if (Array.isArray(clone[k]) && clone[k].length === 0) delete clone[k];
            });
            ['attendance', 'examPrep'].forEach(k => {
                if (clone[k] && typeof clone[k] === 'object') {
                    clone[k] = Object.assign({}, clone[k]);
                    delete clone[k].updatedAt;
                }
            });
            return stableStringify(clone);
        } catch (e) {
            return '';
        }
    }

    // ---- What this device last had in common with the cloud ----
    // A fingerprint per field shows which side changed a field since then, so a change made while the cloud was
    // unavailable is never replaced by an older cloud value.
    const SYNC_BASE_KEY = 'ast_sync_base_v1_';
    const FIELDS_WITH_OWN_MERGE = new Set(['courses', 'timetable', 'customCalendarEvents', 'deletedCalendarEventTimestamps', 'customEventGroups', 'eventGroupColors',
        'degreePlan', 'degreePlanUnassigned', 'degreePlanUpdatedAt', 'studyTracking', 'completedTaskRegistry', 'dismissedTaskRegistry', 'deletedTaskIds',
        'deletedTaskTimestamps', 'revivedTaskTimestamps', 'userTaskOverrides', 'migrationsApplied', 'taskFilterPreferences']);
    const FIELDS_NOT_COMPARED = new Set(['lastModified', 'usageTelemetry', 'account_password', 'account_password_hash', 'password']);

    function fieldFingerprint(value) {
        let v = value;
        if (v && typeof v === 'object' && !Array.isArray(v) && v.updatedAt !== undefined) { v = Object.assign({}, v); delete v.updatedAt; }
        const text = stableStringify(v);
        let a = 5381, b = 52711;
        for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; }
        return (a >>> 0).toString(36) + (b >>> 0).toString(36) + text.length.toString(36);
    }

    function stateFingerprints(state) {
        const out = {};
        Object.keys(state || {}).forEach(k => { if (!FIELDS_NOT_COMPARED.has(k) && state[k] !== undefined) out[k] = fieldFingerprint(state[k]); });
        return out;
    }

    function getSyncBase(uid) {
        try { return JSON.parse(localStorage.getItem(SYNC_BASE_KEY + uid) || 'null'); } catch (e) { return null; }
    }

    // savedAt is the lastModified of the device copy that equals the cloud copy, or -1 when the device has more than the cloud
    function saveSyncBaseFields(uid, fields, savedAt) {
        try { localStorage.setItem(SYNC_BASE_KEY + uid, JSON.stringify({ savedAt: Number(savedAt) || 0, fields })); } catch (e) {}
    }

    function setSyncBase(uid, cloudState, savedAt) {
        saveSyncBaseFields(uid, stateFingerprints(cloudState), savedAt);
    }

    function hasUnsyncedChanges(uid, state) {
        if (!state || !uid || uid === 'guest') return false;
        const base = getSyncBase(uid);
        const savedAt = Number(state.lastModified) || 0;
        if (!base) {
            const remoteMs = Date.parse(getCachedRemoteUpdatedAt(uid));
            return !Number.isFinite(remoteMs) || savedAt > remoteMs; // first run after an update
        }
        if (savedAt === base.savedAt) return false;
        const now = stateFingerprints(state);
        const samePlan = (now.degreePlan || '') === (base.fields.degreePlan || '') &&
            (now.degreePlanUnassigned || '') === (base.fields.degreePlanUnassigned || '');
        return Object.keys(Object.assign({}, now, base.fields)).some(k => {
            if (k === 'degreePlanUpdatedAt' && samePlan) return false;
            return now[k] !== base.fields[k];
        });
    }

    // Both sides changed the same field: keep entries from both, and the newer value where they disagree
    function combineFieldVersions(older, newer) {
        const plain = v => v && typeof v === 'object' && !Array.isArray(v);
        if (!plain(older) || !plain(newer)) return newer === undefined ? older : newer;
        const out = Object.assign({}, older);
        Object.keys(newer).forEach(k => { out[k] = combineFieldVersions(older[k], newer[k]); });
        return out;
    }

    // Settles every field that has no merge of its own. cloudUnchanged: nobody saved since this device last synced.
    // base: what the two sides last had in common, or null when that is unknown.
    function mergeRemainingFields(local, cloud, target, cloudUnchanged, base) {
        if (!local || !cloud || !target) return;
        const chosen = {};
        new Set([...Object.keys(local), ...Object.keys(cloud)]).forEach(k => {
            if (FIELDS_WITH_OWN_MERGE.has(k) || FIELDS_NOT_COMPARED.has(k)) return;
            const l = local[k], c = cloud[k];
            const lp = l === undefined ? undefined : fieldFingerprint(l), cp = c === undefined ? undefined : fieldFingerprint(c);
            if (lp === cp) { chosen[k] = c; return; }
            const localChanged = base ? lp !== base.fields[k] : true;
            const cloudChanged = base ? cp !== base.fields[k] : !cloudUnchanged;
            if (localChanged && !cloudChanged) chosen[k] = l === undefined ? c : l;
            else if (cloudChanged && !localChanged) chosen[k] = c === undefined ? l : c;
            else {
                const time = (state, v) => Number((v && v.updatedAt) || state.lastModified) || 0, known = base && base.newer && base.newer[k];
                chosen[k] = (known ? known === 'mine' : time(local, l) > time(cloud, c)) ? combineFieldVersions(c, l) : combineFieldVersions(l, c);
            }
        });
        Object.keys(chosen).forEach(k => { if (chosen[k] !== undefined) target[k] = JSON.parse(JSON.stringify(chosen[k])); });
    }

    // ---- Server session: every cloud call goes through a database function that checks this token ----
    function getCloudToken(uid) {
        try {
            const saved = JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY) || 'null');
            return (saved && saved.uid === uid && saved.token) ? saved.token : '';
        } catch (e) {
            return '';
        }
    }

    function setCloudToken(uid, token) {
        try {
            if (token) localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify({ uid, token }));
            else localStorage.removeItem(CLOUD_SESSION_KEY);
        } catch (e) {}
        if (token) sessionNoticeShown = false;
    }

    // Separate connection for email codes, so the session it creates is never mixed with the app's own calls
    let emailCodeClient = null;
    let resetFlow = null; // { step: 'email' | 'code', email, verified, sentAt }
    const RESET_RESEND_SECONDS = 60;
    const RESET_CODE_LENGTH = 8; // must match Supabase > Authentication > Email > "Email OTP length"
    const NEW_PASSWORD_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
    const EYE_OPEN = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#i-eye"/></svg>';
    const EYE_CLOSED = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#i-eye-off"/></svg>';

    // A password field with a button that shows or hides what was typed
    function passwordFieldHtml(id, placeholder, autocomplete, extra = '') {
        return `<div class="auth-pw-wrap">
                    <input type="password" id="${id}" name="${id}" class="form-input auth-field" placeholder="${placeholder}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false" oninput="AuthSync.showPasswordMatch('${id.replace(/-repeat$/, '')}')" ${extra}>
                    <button type="button" class="auth-pw-toggle" onclick="AuthSync.togglePasswordVisibility('${id}', this)" aria-label="הצג סיסמה" title="הצג סיסמה" aria-pressed="false">${EYE_OPEN}</button>
                </div>`;
    }

    // The same password a second time, to catch typing mistakes
    function repeatPasswordHtml(id, extra = 'required') {
        return `<label for="${id}-repeat" class="auth-repeat-label">הזן שוב את הסיסמה החדשה:</label>
                ${passwordFieldHtml(id + '-repeat', 'אותה סיסמה שוב', 'new-password', extra)}
                <div id="${id}-match" class="auth-match" role="status"></div>`;
    }

    // One real input lies over the boxes, so pasting, autofill and screen readers work as usual
    function codeBoxesHtml(id) {
        return `<div class="auth-code" dir="ltr">
                    <div class="auth-code-boxes" aria-hidden="true">${'<span></span>'.repeat(RESET_CODE_LENGTH)}</div>
                    <input type="text" id="${id}" inputmode="numeric" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" oninput="AuthSync.onCodeInput(this)" onfocus="AuthSync.onCodeInput(this)" onclick="AuthSync.onCodeInput(this)" onkeyup="AuthSync.onCodeInput(this)" required>
                </div>`;
    }

    function suggestPassword() {
        const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // without characters that look alike
        const bytes = new Uint8Array(64);
        window.crypto.getRandomValues(bytes);
        const picked = [...bytes].filter(b => b < 248).slice(0, 15).map(b => letters[b % 31]).join('');
        return picked.slice(0, 5) + '-' + picked.slice(5, 10) + '-' + picked.slice(10, 15);
    }

    // '' = working, 'offline' = this device has no internet, 'down' = the cloud service itself is not answering
    let cloudProblem = '';
    const OUTAGE_NOTICE_KEY = 'ast_outage_notice_at';

    function setCloudProblem(problem) {
        const before = cloudProblem;
        cloudProblem = problem;
        if (!window.AuthSync) return;
        if (before !== problem) window.AuthSync.updateSyncStatus();
        if (problem !== 'down' || !window.AuthSync.isLoggedIn()) return;
        // Once a day is enough; the account button keeps showing the state
        try {
            if (Date.now() - Number(localStorage.getItem(OUTAGE_NOTICE_KEY) || 0) < 24 * 60 * 60 * 1000) return;
            localStorage.setItem(OUTAGE_NOTICE_KEY, String(Date.now()));
        } catch (e) { return; }
        // The cloud is expected back on 14 January 2027; from the 15th the notice no longer names a date
        const backOn = Date.now() < new Date(2027, 0, 15).getTime() ? ', והסנכרון צפוי לחזור ב-14.1' : '';
        window.AuthSync._notifyFeedback(`הענן של Semestero לא זמין כרגע${backOn}. אפשר להמשיך כרגיל: השינויים נשמרים במכשיר הזה ויעלו כשהענן יחזור. עד אז, אל תתנתק ואל תמחק את נתוני הדפדפן.`, 'warning');
    }

    function problemFrom(status) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
        return (status === 402 || status >= 500) ? 'down' : 'offline';
    }

    function cloudProblemText(action) {
        return cloudProblem === 'down'
            ? `הענן של Semestero לא זמין כרגע, ולכן אי אפשר ${action}. זו לא תקלה אצלך. נסה שוב מאוחר יותר.`
            : `אין חיבור לענן כרגע, ולכן אי אפשר ${action}. בדוק את החיבור לאינטרנט ונסה שוב.`;
    }

    // Returns the function's answer, or { error }. "network" means the server could not be reached.
    async function cloudRpc(fn, args) {
        if (!supabaseClient) return { error: 'network' };
        try {
            const { data, error, status } = await supabaseClient.rpc(fn, args || {});
            const missingOptionalRpc = error && fn === 'sem_account' && /does not exist/i.test(String(error.message || ''));
            if (missingOptionalRpc) return { error: 'network' };
            if (error && (status === 402 || status >= 500 || !status)) setCloudProblem(problemFrom(status));
            else setCloudProblem('');
            if (error || !data) {
                console.warn('[AuthSync] Cloud call failed:', fn, error && error.message);
                return { error: 'network' };
            }
            return data;
        } catch (e) {
            setCloudProblem('offline');
            return { error: 'network' };
        }
    }

    function noticeSessionEnded(uid) {
        setCloudToken(uid, '');
        if (sessionNoticeShown || !window.AuthSync) return;
        sessionNoticeShown = true;
        window.AuthSync.updateHudAuthControls();
        window.AuthSync._notifyFeedback('כדי להמשיך לסנכרן עם הענן, התחבר מחדש. הנתונים שלך שמורים במכשיר הזה.', 'warning');
    }

    async function fetchRemoteRowIfChanged(userId, forceFull = false) {
        const token = getCloudToken(userId);
        if (!supabaseClient || !userId || !token) {
            return { skippedUnchanged: false, row: null, error: { message: 'no cloud session' } };
        }
        const known = forceFull ? null : (getCachedRemoteUpdatedAt(userId) || null);
        const res = await cloudRpc('sem_load', { p_token: token, p_known: known });
        if (res.error === 'session') noticeSessionEnded(userId);
        if (res.error) return { skippedUnchanged: false, row: null, error: { message: res.error } };
        if (res.unchanged) return { skippedUnchanged: true, row: null, error: null };
        return { skippedUnchanged: false, row: res.missing ? null : res, error: null };
    }

    window.showHudToast = function(msg, type = 'info') {
        if (typeof showToastNotification === 'function') {
            showToastNotification(msg, type);
        } else {
            console.log('[HudToast]', msg);
        }
    };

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
                if (revTs > Number((deletedTimestamps && deletedTimestamps[s]) || 0)) return false; // restored after the deletion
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
                if (!entry || (window.MoodleSync && window.MoodleSync.isMarkOfOtherExam && window.MoodleSync.isMarkOfOtherExam(entry, task))) return false;
                if (revTs > Number(entry.dismissedAt || 0)) return false;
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
        const isMarked = key => { const entry = completedRegistry[key]; return !!entry && !(typeof window !== 'undefined' && window.MoodleSync && window.MoodleSync.isMarkOfOtherExam && window.MoodleSync.isMarkOfOtherExam(entry, task)); };
        if (task.id && isMarked('task_id:' + String(task.id))) return true;
        if (task.moodleUid && completedRegistry['moodle_uid:' + String(task.moodleUid)]) return true;
        if (task.moodleEventId && completedRegistry['moodle_event:' + String(task.moodleEventId)]) return true;
        if (typeof window !== 'undefined' && window.MoodleSync && typeof window.MoodleSync.getTaskCompletionKeys === 'function') {
            const keys = window.MoodleSync.getTaskCompletionKeys(courseCode, task);
            for (let i = 0; i < keys.length; i++) {
                if (isMarked(keys[i])) return true;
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
            // Gap 2 (v3.4.6): Symmetric course-level LWW merge (grade, binaryPass, status, semester, moedA/B, credits, _sapMeta)
            const lGradeTs = Number(lCourse.gradeUpdatedAt || lCourse.courseUpdatedAt || 0);
            const rGradeTs = Number(rCourse.gradeUpdatedAt || rCourse.courseUpdatedAt || 0);
            const lHasGradeVal = lCourse.grade !== undefined && lCourse.grade !== null && lCourse.grade !== '';
            const rHasGradeVal = rCourse.grade !== undefined && rCourse.grade !== null && rCourse.grade !== '';
            if (lGradeTs > rGradeTs) {
                rCourse.grade = lCourse.grade ?? null;
                rCourse.isBinaryPass = !!lCourse.isBinaryPass;
                rCourse.gradeUpdatedAt = lGradeTs;
            } else if (rGradeTs === lGradeTs && lHasGradeVal && !rHasGradeVal) {
                rCourse.grade = lCourse.grade;
                rCourse.isBinaryPass = !!lCourse.isBinaryPass;
            }

            const lStatusTs = Number(lCourse.statusUpdatedAt || lCourse.courseUpdatedAt || 0);
            const rStatusTs = Number(rCourse.statusUpdatedAt || rCourse.courseUpdatedAt || 0);
            if (lStatusTs > rStatusTs) {
                if (lCourse.status) rCourse.status = lCourse.status;
                if (lCourse.semester !== undefined && lCourse.semester !== null) rCourse.semester = lCourse.semester;
                rCourse.statusUpdatedAt = lStatusTs;
            } else if (rStatusTs === lStatusTs && lCourse.status === 'mastered' && rCourse.status !== 'mastered') {
                rCourse.status = 'mastered';
            }

            const lSapTs = Number((lCourse._sapMeta && lCourse._sapMeta.updatedAt) || 0);
            const rSapTs = Number((rCourse._sapMeta && rCourse._sapMeta.updatedAt) || 0);
            if (lSapTs > rSapTs) {
                rCourse._sapMeta = JSON.parse(JSON.stringify(lCourse._sapMeta));
                if (lCourse._sapMidtermsOptional) {
                    rCourse._sapMidtermsOptional = JSON.parse(JSON.stringify(lCourse._sapMidtermsOptional));
                }
                if (Number(lCourse.credits) > 0) rCourse.credits = lCourse.credits;
                ['moedA', 'moedAStartTime', 'moedAEndTime', 'moedANotes', 'moedB', 'moedBStartTime', 'moedBEndTime', 'moedBNotes'].forEach(k => {
                    if (lCourse[k] && rCourse.status !== 'mastered') rCourse[k] = lCourse[k];
                });
            }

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
                            // Neither copy knows when it was finished, so no time is written: "now" would beat real changes and sort as the newest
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

                    // Gap 1 (v3.4.6): Reconcile task type, title, dueDate & SAP lock metadata by timestamp + sourceTier
                    const lTypeTs = Number(matchedLocal.typeUpdatedAt || 0);
                    const rTypeTs = Number(rt.typeUpdatedAt || 0);
                    if (lTypeTs > rTypeTs || (lTypeTs === rTypeTs && matchedLocal.typeUserOverridden && !rt.typeUserOverridden)) {
                        rt.type = matchedLocal.type;
                        rt.typeUserOverridden = !!matchedLocal.typeUserOverridden;
                        if (matchedLocal.quizExplicitNonMidterm !== undefined) rt.quizExplicitNonMidterm = !!matchedLocal.quizExplicitNonMidterm;
                        if (lTypeTs > 0) rt.typeUpdatedAt = lTypeTs;
                    } else if (rt.typeUserOverridden && rTypeTs > 0) {
                        rt.typeUpdatedAt = rTypeTs;
                    }

                    const lTitleTs = Number(matchedLocal.titleUpdatedAt || 0);
                    const rTitleTs = Number(rt.titleUpdatedAt || 0);
                    if (lTitleTs > rTitleTs && matchedLocal.title) {
                        rt.title = matchedLocal.title;
                        rt.titleUpdatedAt = lTitleTs;
                    }

                    const lDueTs = Number(matchedLocal.dueDateUpdatedAt || 0);
                    const rDueTs = Number(rt.dueDateUpdatedAt || 0);
                    if (lDueTs > rDueTs) {
                        rt.dueDate = matchedLocal.dueDate || '';
                        rt.dueDateUpdatedAt = lDueTs;
                        if (matchedLocal.dueTime !== undefined) rt.dueTime = matchedLocal.dueTime;
                        if (matchedLocal.examEndTime !== undefined) rt.examEndTime = matchedLocal.examEndTime;
                        rt.manualDateLocked = !!matchedLocal.manualDateLocked;
                        if (matchedLocal.sourceTier !== undefined) rt.sourceTier = matchedLocal.sourceTier;
                        if (matchedLocal.sapOfficialDueDate !== undefined) rt.sapOfficialDueDate = matchedLocal.sapOfficialDueDate;
                        if (matchedLocal.sapDateDrifted !== undefined) rt.sapDateDrifted = matchedLocal.sapDateDrifted;
                    } else if (rDueTs === lDueTs) {
                        const lTier = Number(matchedLocal.sourceTier || 99);
                        const rTier = Number(rt.sourceTier || 99);
                        if (lTier < rTier && matchedLocal.dueDate) {
                            rt.dueDate = matchedLocal.dueDate;
                            rt.sourceTier = matchedLocal.sourceTier;
                            if (matchedLocal.dueTime) rt.dueTime = matchedLocal.dueTime;
                            if (matchedLocal.examEndTime) rt.examEndTime = matchedLocal.examEndTime;
                            if (matchedLocal.sapOfficialDueDate) rt.sapOfficialDueDate = matchedLocal.sapOfficialDueDate;
                        } else if (matchedLocal.dueDate && !rt.dueDate) {
                            rt.dueDate = matchedLocal.dueDate;
                        }
                        if (!rt.sapOfficialDueDate && matchedLocal.sapOfficialDueDate) rt.sapOfficialDueDate = matchedLocal.sapOfficialDueDate;
                    }
                    if (matchedLocal.dueDate && !rt.dueDate && rDueTs === 0) rt.dueDate = matchedLocal.dueDate;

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

    function mergeUserTaskOverrides(localOv = {}, remoteOv = {}) {
        const merged = {};
        const a = (localOv && typeof localOv === 'object') ? localOv : {};
        const b = (remoteOv && typeof remoteOv === 'object') ? remoteOv : {};
        const allIds = new Set([...Object.keys(a), ...Object.keys(b)]);
        allIds.forEach(taskId => {
            const oa = a[taskId];
            const ob = b[taskId];
            if (oa && !ob) { merged[taskId] = JSON.parse(JSON.stringify(oa)); return; }
            if (ob && !oa) { merged[taskId] = JSON.parse(JSON.stringify(ob)); return; }
            if (!oa || typeof oa !== 'object' || !ob || typeof ob !== 'object') return;
            const out = JSON.parse(JSON.stringify(ob));
            // updatedAt belongs to whichever field changed last. It may stand in for a field's own time only in old records that have none
            const timeOf = (o, field) => Number(o[field] || (o.typeUpdatedAt || o.dueDateUpdatedAt || o.titleUpdatedAt || o.courseUpdatedAt ? 0 : o.updatedAt) || 0);
            const aTypeTs = timeOf(oa, 'typeUpdatedAt');
            const bTypeTs = timeOf(ob, 'typeUpdatedAt');
            if (aTypeTs > bTypeTs || (aTypeTs === bTypeTs && oa.type && !ob.type)) {
                if (oa.type !== undefined) out.type = oa.type;
                if (oa.quizExplicitNonMidterm !== undefined) out.quizExplicitNonMidterm = oa.quizExplicitNonMidterm;
                if (aTypeTs > 0) out.typeUpdatedAt = aTypeTs;
            }
            const aDueTs = timeOf(oa, 'dueDateUpdatedAt');
            const bDueTs = timeOf(ob, 'dueDateUpdatedAt');
            if (aDueTs > bDueTs) {
                if (oa.dueDate !== undefined) out.dueDate = oa.dueDate; else delete out.dueDate;
                if (oa.dueDateLocked !== undefined) out.dueDateLocked = !!oa.dueDateLocked; else delete out.dueDateLocked;
                out.dueDateUpdatedAt = aDueTs;
            }
            const aTitleTs = timeOf(oa, 'titleUpdatedAt');
            const bTitleTs = timeOf(ob, 'titleUpdatedAt');
            if (aTitleTs > bTitleTs && oa.title !== undefined) {
                out.title = oa.title;
                out.titleUpdatedAt = aTitleTs;
            }
            const aCourseTs = timeOf(oa, 'courseUpdatedAt');
            const bCourseTs = timeOf(ob, 'courseUpdatedAt');
            if (aCourseTs > bCourseTs && oa.courseCode !== undefined) {
                out.courseCode = oa.courseCode;
                out.courseUpdatedAt = aCourseTs;
            }
            out.updatedAt = Math.max(Number(oa.updatedAt || 0), Number(ob.updatedAt || 0), Number(out.typeUpdatedAt || 0), Number(out.dueDateUpdatedAt || 0), Number(out.titleUpdatedAt || 0), Number(out.courseUpdatedAt || 0));
            merged[taskId] = out;
        });
        return merged;
    }

    function mergeDegreePlanState(stateA, stateB, targetState, baseFields = null) {
        if (!targetState) return;
        const a = stateA || {};
        const b = stateB || {};
        const aHas = Array.isArray(a.degreePlan) && a.degreePlan.length > 0;
        const bHas = Array.isArray(b.degreePlan) && b.degreePlan.length > 0;
        if (!aHas && !bHas) return;
        let aTs = Number(a.degreePlanUpdatedAt || 0);
        let bTs = Number(b.degreePlanUpdatedAt || 0);
        if (baseFields && aHas && bHas && baseFields.degreePlan !== undefined) {
            const planSig = s => fieldFingerprint(s.degreePlan) + '|' + fieldFingerprint(s.degreePlanUnassigned);
            const lastSig = (baseFields.degreePlan || '') + '|' + (baseFields.degreePlanUnassigned || '');
            const aSig = planSig(a), bSig = planSig(b);
            const latest = Math.max(aTs, bTs);
            if (aSig === lastSig && bSig !== lastSig) bTs = latest + 1;
            else if (bSig === lastSig && aSig !== lastSig) aTs = latest + 1;
        }
        if (aHas && (!bHas || aTs > bTs)) {
            targetState.degreePlan = JSON.parse(JSON.stringify(a.degreePlan));
            targetState.degreePlanUnassigned = Array.isArray(a.degreePlanUnassigned) ? JSON.parse(JSON.stringify(a.degreePlanUnassigned)) : [];
            targetState.degreePlanUpdatedAt = aTs;
        } else if (bHas) {
            targetState.degreePlan = JSON.parse(JSON.stringify(b.degreePlan));
            targetState.degreePlanUnassigned = Array.isArray(b.degreePlanUnassigned) ? JSON.parse(JSON.stringify(b.degreePlanUnassigned)) : [];
            targetState.degreePlanUpdatedAt = bTs;
        }
    }

    function mergeStudyTrackingState(stateA, stateB, targetState) {
        if (!targetState) return;
        const sa = (stateA && stateA.studyTracking && typeof stateA.studyTracking === 'object') ? stateA.studyTracking : null;
        const sb = (stateB && stateB.studyTracking && typeof stateB.studyTracking === 'object') ? stateB.studyTracking : null;
        if (!sa && !sb) return;
        if (sa && !sb) { targetState.studyTracking = JSON.parse(JSON.stringify(sa)); return; }
        if (sb && !sa) { targetState.studyTracking = JSON.parse(JSON.stringify(sb)); return; }

        const mergedProgress = JSON.parse(JSON.stringify(sb.progress || {}));
        Object.keys(sa.progress || {}).forEach(code => {
            const pa = sa.progress[code];
            const pb = mergedProgress[code];
            if (!pb) {
                mergedProgress[code] = JSON.parse(JSON.stringify(pa));
                return;
            }
            const aTs = Number(pa.updatedAt || 0);
            const bTs = Number(pb.updatedAt || 0);
            if (aTs > bTs) {
                mergedProgress[code] = JSON.parse(JSON.stringify(pa));
            } else if (aTs === bTs) {
                const doneSet = new Set([...(Array.isArray(pb.done) ? pb.done : []), ...(Array.isArray(pa.done) ? pa.done : [])]);
                mergedProgress[code] = Object.assign({}, pb, pa, { done: Array.from(doneSet) });
            }
        });

        const mergedNotes = JSON.parse(JSON.stringify(sb.notes || {}));
        Object.keys(sa.notes || {}).forEach(k => {
            if (sa.notes[k] && (!mergedNotes[k] || Number(sa.updatedAt || 0) >= Number(sb.updatedAt || 0))) {
                mergedNotes[k] = sa.notes[k];
            }
        });

        const bmMap = new Map();
        [...(Array.isArray(sb.bookmarks) ? sb.bookmarks : []), ...(Array.isArray(sa.bookmarks) ? sa.bookmarks : [])].forEach(bm => {
            if (!bm) return;
            const k = (typeof bm === 'string') ? bm : String(bm.url || bm.label || JSON.stringify(bm));
            const prev = bmMap.get(k);
            if (!prev || Number((bm && bm.updatedAt) || 0) >= Number((prev && prev.updatedAt) || 0)) {
                bmMap.set(k, typeof bm === 'object' ? JSON.parse(JSON.stringify(bm)) : bm);
            }
        });
        const mergedBookmarks = Array.from(bmMap.values()).filter(bm => !(bm && typeof bm === 'object' && bm._deleted));

        targetState.studyTracking = {
            progress: mergedProgress,
            notes: mergedNotes,
            bookmarks: mergedBookmarks,
            updatedAt: Math.max(Number(sa.updatedAt || 0), Number(sb.updatedAt || 0))
        };
    }

    function applyMergedSyncMetadata(localState, remoteState, planBaseFields = null) {
        const safeLocal = localState || {};
        recordServerTimestampAnchor(remoteState && remoteState.lastModified);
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
        remoteState.userTaskOverrides = mergeUserTaskOverrides(safeLocal.userTaskOverrides, remoteState.userTaskOverrides);
        reconcileCompletedRegistryWithMergedCourses(remoteState.courses, mergedCompleted);
        remoteState.completedTaskRegistry = mergedCompleted;
        remoteState.dismissedTaskRegistry = mergedDismissed;
        remoteState.deletedTaskIds = mergedDeleted;
        remoteState.deletedTaskTimestamps = tombstoneMeta.deletedTaskTimestamps;
        remoteState.revivedTaskTimestamps = tombstoneMeta.revivedTaskTimestamps;
        mergeTimetableAndIntegrations(safeLocal, remoteState);
        mergeCustomCalendarState(safeLocal, remoteState, remoteState);
        mergeDegreePlanState(safeLocal, remoteState, remoteState, planBaseFields);
        mergeStudyTrackingState(safeLocal, remoteState, remoteState);
        remoteState.migrationsApplied = Object.assign({}, safeLocal.migrationsApplied || {}, remoteState.migrationsApplied || {});
        const localFilterTs = Number(safeLocal.taskFilterPreferences && safeLocal.taskFilterPreferences.updatedAt) || 0;
        const remoteFilterTs = Number(remoteState.taskFilterPreferences && remoteState.taskFilterPreferences.updatedAt) || 0;
        if (localFilterTs > remoteFilterTs && safeLocal.taskFilterPreferences) {
            remoteState.taskFilterPreferences = JSON.parse(JSON.stringify(safeLocal.taskFilterPreferences));
        }
        return remoteState;
    }

    // Delegates to utils.js when loaded; includes a minimal self-contained fallback for isolated Node VM tests.
    function normalizeLegacySummerNine(state) {
        if (!state || typeof state !== 'object') return false;
        if (typeof window !== 'undefined' && typeof window.normalizeLegacySummerNine === 'function') {
            return window.normalizeLegacySummerNine(state);
        }
        let changed = false;
        const isSummerEntry = s => Boolean(s && (s.isSummer === true || s.type === 'summer'));
        const keysOf = (code, altCode, extraId) => {
            const set = new Set();
            const add = (val) => {
                if (val === undefined || val === null || val === '') return;
                const clean = String(val).trim().replace(/[-\s]/g, '');
                if (!clean) return;
                set.add(clean);
                set.add(clean.replace(/^0+/, ''));
                if (/^\d{8}$/.test(clean) && clean.startsWith('0') && clean[4] === '0') {
                    const c6 = clean.slice(1, 4) + clean.slice(5);
                    set.add(c6);
                    set.add(c6.replace(/^0+/, ''));
                } else if (/^\d{6}$/.test(clean)) {
                    const c8 = '0' + clean.slice(0, 3) + '0' + clean.slice(3);
                    set.add(c8);
                    set.add(c8.replace(/^0+/, ''));
                }
            };
            add(code); add(altCode); add(extraId);
            return Array.from(set);
        };
        const regNineKeys = new Set(), legSumKeys = new Set();
        if (Array.isArray(state.degreePlan)) {
            let summerChanged = false, target25 = null;
            const legacyEntries = [];
            state.degreePlan.forEach(s => {
                if (!s || typeof s !== 'object') return;
                const semNum = Number(s.semester);
                if (semNum === 9) {
                    if (isSummerEntry(s)) {
                        (s.courses || []).forEach(c => c && keysOf(c.code, c.altCode, c.id).forEach(k => legSumKeys.add(k)));
                        legacyEntries.push(s);
                    } else {
                        (s.courses || []).forEach(c => c && keysOf(c.code, c.altCode, c.id).forEach(k => regNineKeys.add(k)));
                    }
                } else if (semNum === 2.5 && isSummerEntry(s) && !target25) {
                    target25 = s;
                }
            });
            if (legacyEntries.length > 0) {
                summerChanged = true; changed = true;
                const kept = [];
                state.degreePlan.forEach(s => {
                    if (!s || typeof s !== 'object') return;
                    if (legacyEntries.includes(s)) {
                        if (target25) {
                            target25.courses = Array.isArray(target25.courses) ? target25.courses : [];
                            const existing = new Set();
                            target25.courses.forEach(ec => ec && keysOf(ec.code, ec.altCode, ec.id).forEach(k => existing.add(k)));
                            (s.courses || []).forEach(c => {
                                if (!c) return;
                                const ck = keysOf(c.code, c.altCode, c.id);
                                if (!ck.some(k => existing.has(k))) { target25.courses.push(c); ck.forEach(k => existing.add(k)); }
                            });
                            return;
                        }
                        s.semester = 2.5; s.isSummer = true; s.yearLabel = 'א׳';
                        if (!s.title || s.title === 'סמסטר 9' || s.title === 'סמסטר קיץ ב׳') s.title = 'סמסטר קיץ א׳';
                        target25 = s;
                    }
                    kept.push(s);
                });
                state.degreePlan = kept;
            }
            if (target25 && isSummerEntry(target25)) {
                if (target25.yearLabel === 'ב׳' || !target25.yearLabel) {
                    if (target25.yearLabel !== 'א׳') { target25.yearLabel = 'א׳'; changed = true; }
                }
                if (!target25.title || target25.title === 'סמסטר 9' || target25.title === 'סמסטר קיץ ב׳') {
                    target25.title = 'סמסטר קיץ א׳'; changed = true;
                }
            }
            if (summerChanged) state.degreePlan.sort((a, b) => (Number(a && a.semester) || 1) - (Number(b && b.semester) || 1));
        }
        if (state.courses && typeof state.courses === 'object' && !Array.isArray(state.courses)) {
            Object.entries(state.courses).forEach(([key, course]) => {
                if (!course || typeof course !== 'object') return;
                const ck = keysOf(course.code || key, course.altCode, key);
                if (course.id) keysOf(course.id).forEach(k => ck.push(k));
                const inReg = ck.some(k => regNineKeys.has(k));
                const inLeg = ck.some(k => legSumKeys.has(k));
                if ((inLeg && !inReg && Number(course.semester) !== 2.5) || (Number(course.semester) === 9 && !inReg)) {
                    course.semester = 2.5; changed = true;
                }
            });
        }
        return changed;
    }

    // Joins this device's copy with another copy of the same account: the cloud's, or another device's over Wi-Fi.
    // localFirst: this device's copy is the newer one. otherWins: the other copy replaces fields that can't be joined.
    function mergeTwoCopies(localState, remoteState, { base = null, cloudUnchanged = false, localFirst = false, otherWins = false } = {}) {
        if (localState) normalizeLegacySummerNine(localState);
        if (remoteState) normalizeLegacySummerNine(remoteState);
        const planBaseFields = (!otherWins && base && base.fields) ? base.fields : null;
        if (!localFirst || !localState) {
            if (!otherWins) mergeRemainingFields(localState, Object.assign({}, remoteState), remoteState, cloudUnchanged, base);
            return applyMergedSyncMetadata(localState, remoteState, planBaseFields);
        }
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
        localBased.userTaskOverrides = mergeUserTaskOverrides(localBased.userTaskOverrides, remoteState.userTaskOverrides);
        reconcileCompletedRegistryWithMergedCourses(localBased.courses, localBased.completedTaskRegistry);
        mergeTimetableAndIntegrations(remoteState, localBased);
        mergeCustomCalendarState(remoteState, localBased, localBased);
        mergeDegreePlanState(remoteState, localBased, localBased, planBaseFields);
        mergeStudyTrackingState(remoteState, localBased, localBased);
        localBased.migrationsApplied = Object.assign({}, remoteState.migrationsApplied || {}, localBased.migrationsApplied || {});
        const filterTime = state => Number(state.taskFilterPreferences && state.taskFilterPreferences.updatedAt) || 0;
        if (filterTime(remoteState) > filterTime(localBased)) localBased.taskFilterPreferences = JSON.parse(JSON.stringify(remoteState.taskFilterPreferences));
        mergeRemainingFields(localState, remoteState, localBased, cloudUnchanged, base);
        return localBased;
    }

    function sanitizeInboundState(state, targetUid) {
        if (!state) return state;
        normalizeLegacySummerNine(state);
        const effectiveUid = targetUid || (typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_USER_KEY) : 'guest') || 'guest';
        const isAdirTarget = (effectiveUid === 'adir_moshe' && hasValidSessionProof('adir_moshe'));

        const isTargetAdir = isAdirTarget || effectiveUid === 'adir_moshe';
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
                if (window.MoodleSync && typeof window.MoodleSync.rememberPollTasks === 'function') window.MoodleSync.rememberPollTasks(state, course);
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
                if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.restoreAccount === 'function') {
                    window.AndroidBackup.restoreAccount('guest');
                }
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
                if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.restoreAccount === 'function') {
                    window.AndroidBackup.restoreAccount(sessionUser);
                }
            } else if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.restoreAccount === 'function') {
                window.AndroidBackup.restoreAccount(sessionUser);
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
                        // The student may have been faster: opening again would redraw the window and clear what was typed
                        if (window.RequiredInstall && typeof window.RequiredInstall.isOpen === 'function' && window.RequiredInstall.isOpen()) return;
                        const alreadyOpen = document.getElementById('auth-modal')?.classList.contains('active');
                        if (alreadyOpen || this.isLoggedIn() || sessionStorage.getItem('ast_auth_prompt_dismissed') === 'true') return;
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
                    role: 'guest'
                };
            }
            const uid = localStorage.getItem(SESSION_USER_KEY);
            const currentSem = (window.gameState && window.gameState.currentActiveSemester) ? window.gameState.currentActiveSemester : 1;

            let scopedPhone = '';
            try {
                scopedPhone = localStorage.getItem(getScopedPhoneKey(uid)) || '';
            } catch (e) {}
            const statePhone = (window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || '';
            const fallbackPhone = scopedPhone || statePhone;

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
                    if (parsed && parsed.courses && Object.keys(parsed.courses).length > 0) {
                        normalizeLegacySummerNine(parsed);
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
                if (!user.startingSemester) cleanState.currentActiveSemester = null; // not chosen yet: app.js picks it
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
                    state.lastModified = Math.max((Number(state.lastModified) || 0) + 1, Date.now());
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

                if (user.id !== 'adir_moshe' && user.id !== 'guest' && !state.student_name && user.name) {
                    state.student_name = user.name;
                }
                // Password data never belongs in the saved record
                delete state.account_password;
                delete state.account_password_hash;
                const json = JSON.stringify(state), feedback = window.TapFeedback;
                const before = feedback && feedback.isWaiting() ? localStorage.getItem(key) : null;
                localStorage.setItem(key, json);
                this._unsavedInMemory = false;
                if (before !== null) feedback.saved(before, json); // a short check mark on the button that was tapped
                if (user.id === 'adir_moshe' && this.isAdirActive()) {
                    localStorage.setItem(LEGACY_SAVE_KEY, json);
                }
                if (!skipCloud && this.isLoggedIn()) {
                    this.triggerDebouncedCloudSync(state);
                }
                if (!skipCloud && window.AndroidBackup && typeof window.AndroidBackup.scheduleSave === 'function') {
                    window.AndroidBackup.scheduleSave();
                }
                if (window.WifiSync) window.WifiSync.changed();
            } catch (e) {
                console.error('[AuthSync] Failed to save state locally:', e);
                if (!this.goBackAfterFailedTap(key, user.id)) this.warnSaveFailed();
                return false;
            }
        },

        // The screen already shows what the tap did. When that could not be saved, this puts back the last saved record and says so.
        // Returns false when the change should stay on the screen instead: it was typed, it didn't come from a tap,
        // or an earlier change is also waiting to be saved and would be lost.
        goBackAfterFailedTap(key, uid) {
            if (this._goingBack) return true;
            const tap = window.TapFeedback && !this._unsavedInMemory && typeof window.setGlobalGameState === 'function' ? window.TapFeedback.tapToUndo() : null;
            let stored = null;
            try { stored = tap && JSON.parse(localStorage.getItem(key) || 'null'); } catch (err) {}
            if (!stored) {
                this._unsavedInMemory = true;
                return false;
            }
            this._goingBack = true;
            setTimeout(() => { // after everything the tap still has to do
                try {
                    if (this.getActiveUser().id !== uid) return;
                    const state = sanitizeInboundState(stored, uid), hub = window.AttendanceHub, attendance = state.attendance || {};
                    if (hub) Object.assign(hub, { records: attendance.records || {}, catchupQueue: attendance.catchupQueue || [], quotas: attendance.quotas || hub.quotas, prunedSlotPrefixes: attendance.prunedSlotPrefixes || [] });
                    window.setGlobalGameState(state);
                    if (syncTimeout) this.triggerDebouncedCloudSync(state); // the change must not reach the cloud either
                    this.refreshAllAppViews();
                    if (hub && typeof hub.refreshUI === 'function') hub.refreshUI();
                    window.refreshOpenCourseWindows && window.refreshOpenCourseWindows();
                    document.querySelectorAll('.ast-toast').forEach(el => { if (!tap.messages.has(el) && el.dataset.toastType !== 'error') el.remove(); }); // "saved" messages of this tap
                    this._notifyFeedback('⚠️ השינוי לא נשמר ולכן בוטל: שטח האחסון בדפדפן מלא או חסום. כדאי לייצא גיבוי JSON בהגדרות.', 'error');
                } finally {
                    this._goingBack = false;
                }
            }, 0);
            return true;
        },

        // Tells the student that a change was not saved, at most once every 30 seconds. The change stays in memory and the next save tries again.
        warnSaveFailed() {
            if (this._goingBack || (this._saveWarningAt && Date.now() - this._saveWarningAt < 30000)) return;
            this._saveWarningAt = Date.now();
            this._notifyFeedback('⚠️ השינוי לא נשמר: שטח האחסון בדפדפן מלא או חסום. כדאי לייצא גיבוי JSON בהגדרות לפני סגירת האפליקציה.', 'error');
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

            const loginOffline = () => {
                if (!localMatch) return false;
                clearAuthFailures();
                issueSessionProof(localMatch.id);
                localStorage.setItem(SESSION_USER_KEY, localMatch.id);
                const localStateKey = this.getUserStorageKey(localMatch.id);
                const localState = sanitizeInboundState(JSON.parse(localStorage.getItem(localStateKey) || '{}'), localMatch.id);
                this.syncScopedIntegrationKeys(localMatch.id, localState);
                if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.clearSignedOut === 'function') {
                    window.AndroidBackup.clearSignedOut(localMatch.id);
                }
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
            };

            const res = await cloudRpc('sem_login', { p_ident: isAdirIdentifier ? 'adir_moshe' : cleanUser, p_password: cleanPass });
            if (res.error === 'network') {
                if (loginOffline()) return true;
                this.checkOfflineBackupOffer();
                this._notifyFeedback(cloudProblemText('להתחבר במכשיר חדש'), 'warning');
                return false;
            }
            if (res.error === 'throttled') {
                this._notifyFeedback('יותר מדי ניסיונות כושלים. נסה שוב בעוד כ-15 דקות.', 'error');
                return false;
            }
            if (res.error || !res.token) {
                recordAuthFailure();
                this._notifyFeedback('שם המשתמש או הסיסמה שגויים. שכחת סיסמה? לחץ על "שכחת סיסמה?" במסך ההתחברות.', 'error');
                return false;
            }
            clearAuthFailures();
            await this._adoptCloudLogin(res, cleanPass);
            this._notifyFeedback('התחברת בהצלחה! שלום ' + (res.user_name || '') + ' 🚀', 'success');
            setTimeout(() => this.offerNewPassword(), 1200);
            return true;
        },

        // Opens a session the server approved. Data already on this device is merged with the cloud copy, not overwritten.
        async _adoptCloudLogin(res, password) {
            const uid = res.user_id;
            const isOwner = uid === 'adir_moshe';
            const key = this.getUserStorageKey(uid);
            if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.restoreAccount === 'function') {
                window.AndroidBackup.restoreAccount(uid);
            }
            let deviceState = null;
            try {
                const saved = JSON.parse(localStorage.getItem(key) || 'null');
                if (saved && saved.courses) deviceState = saved;
            } catch (e) {}

            issueSessionProof(uid);
            setCloudToken(uid, res.token);
            localStorage.setItem(SESSION_USER_KEY, uid);
            pendingUploadState = null;
            pendingUploadFirstAt = 0;
            queuedSyncPending = false;
            queuedSyncImmediate = false;
            queuedSyncState = null;
            lastUploadedStateJson = '';
            lastUploadedCanonical = '';
            const cloudState = sanitizeInboundState(res.state_json || {}, uid);
            if (isOwner) {
                try {
                    localStorage.setItem('ast_profile_adir_moshe', 'true');
                    localStorage.setItem('ast_is_developer_device', 'true');
                } catch (e) {}
            } else {
                localStorage.setItem('ast_profile_' + uid, JSON.stringify({
                    id: uid,
                    name: res.user_name || 'סטודנט',
                    email: res.user_email || '',
                    passwordHash: hashUserPassword(uid, password), // only for logging in on this device while offline
                    avatar: cloudState.avatar || '👤',
                    role: 'student',
                    startingSemester: cloudState.currentActiveSemester || 1
                }));
            }

            const state = deviceState ? this.loadActiveUserState() : cloudState;
            if (!deviceState) {
                const stateJson = JSON.stringify(state);
                localStorage.setItem(key, stateJson);
                setSyncBase(uid, state, state && state.lastModified);
                setCachedRemoteUpdatedAt(uid, res.updated_at);
                lastUploadedStateJson = stateJson;
                lastUploadedCanonical = canonicalStateForDiff(state);
            } else {
                setCachedRemoteUpdatedAt(uid, '');
            }
            this.syncScopedIntegrationKeys(uid, state);
            if (window.setGlobalGameState && state) window.setGlobalGameState(state);
            const planner = window.DegreePlanner;
            if (!deviceState) isApplyingRemoteUpdate = true;
            try {
                if (state && Array.isArray(state.degreePlan)) {
                    if (planner && typeof planner.adoptPlanFromState === 'function') planner.adoptPlanFromState(state.degreePlan, state.degreePlanUnassigned, { fromSync: true });
                } else if (planner && typeof planner.resetToCleanSyllabus === 'function') {
                    planner.resetToCleanSyllabus();
                }
                if (deviceState) await this.pullLatestStateFromCloud(false);
                if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.clearSignedOut === 'function') {
                    window.AndroidBackup.clearSignedOut(uid);
                }

                this.refreshAllAppViews();
            } finally {
                if (!deviceState) {
                    isApplyingRemoteUpdate = false;
                    pendingSyncAfterRemoteApply = null;
                }
            }
            this.updateHudAuthControls();
            this.closeAuthModal();
            if (window.SiteAnalytics && typeof window.SiteAnalytics.updateSettingsPills === 'function') {
                window.SiteAnalytics.updateSettingsPills();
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
            if (!password || password.length < 8) {
                if (typeof alert === 'function') alert('נא להזין סיסמה בת לפחות 8 תווים.');
                return false;
            }

            let cleanState = null;
            if (typeof window.getCleanCurriculumState === 'function') {
                cleanState = window.getCleanCurriculumState(startingSemester, priorCompleted);
            } else {
                cleanState = { courses: {}, credits: 0, gpa: 0 };
            }
            cleanState.currentActiveSemester = startingSemester;
            cleanState.student_name = name;

            const res = await cloudRpc('sem_register', { p_name: name, p_email: email, p_password: password, p_state: cleanState });
            if (res.error || !res.token) {
                const messages = {
                    email_taken: 'כתובת אימייל זו כבר רשומה במערכת. נא להתחבר לחשבון הקיים.',
                    weak_password: 'נא להזין סיסמה בת לפחות 8 תווים.',
                    throttled: 'נוצרו יותר מדי חשבונות מהחיבור הזה. נסה שוב בעוד שעה.',
                    network: cloudProblemText('ליצור חשבון')
                };
                if (typeof alert === 'function') alert(messages[res.error] || 'יצירת החשבון נכשלה. בדוק את הפרטים ונסה שוב.');
                return false;
            }
            const uid = res.user_id;
            cleanState = sanitizeInboundState(cleanState, uid);
            lastUploadedStateJson = '';
            lastUploadedCanonical = '';

            // Save locally with cryptographic session proof & strictly isolated integration keys
            issueSessionProof(uid);
            setCloudToken(uid, res.token);
            localStorage.setItem(SESSION_USER_KEY, uid);
            localStorage.setItem('ast_profile_' + uid, JSON.stringify({
                id: uid,
                name: name,
                email: email,
                passwordHash: hashUserPassword(uid, password),
                avatar: '👤',
                role: 'student',
                startingSemester: startingSemester
            }));
            const key = this.getUserStorageKey(uid);
            const cleanJson = JSON.stringify(cleanState);
            localStorage.setItem(key, cleanJson);
            setSyncBase(uid, cleanState, cleanState && cleanState.lastModified);
            setCachedRemoteUpdatedAt(uid, res.updated_at);
            lastUploadedStateJson = cleanJson;
            lastUploadedCanonical = canonicalStateForDiff(cleanState);
            this.syncScopedIntegrationKeys(uid, cleanState);

            if (window.setGlobalGameState) {
                window.setGlobalGameState(cleanState);
            }

            if (window.DegreePlanner && typeof window.DegreePlanner.resetToCleanSyllabus === 'function') {
                window.DegreePlanner.resetToCleanSyllabus();
            }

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

            // 1. Mark account signed out in Android Auto Backup immediately, then end the server session
            const activeUid = this.getActiveUser().id;
            if (activeUid && activeUid !== 'guest' && typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.markSignedOut === 'function') {
                window.AndroidBackup.markSignedOut(activeUid);
            }
            const endedToken = getCloudToken(activeUid);
            if (endedToken) cloudRpc('sem_logout', { p_token: endedToken });
            clearTimeout(syncTimeout);
            syncTimeout = null;
            pendingUploadState = null;
            pendingUploadFirstAt = 0;
            queuedSyncPending = false;
            queuedSyncImmediate = false;
            queuedSyncState = null;
            lastUploadedStateJson = '';
            lastUploadedCanonical = '';
            lastKnownRemoteUpdatedAt = '';
            lastPullMetaCheckAt = 0;
            offlineBackupOfferReady = false;
            offlineBackupAccounts = [];
            this.renderOfflineBackupBanner();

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
                clean.currentActiveSemester = null; // a guest did not choose one: app.js picks it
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

        togglePasswordVisibility(id, button) {
            const input = document.getElementById(id);
            if (!input) return;
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            if (!button) return;
            button.innerHTML = show ? EYE_CLOSED : EYE_OPEN;
            button.setAttribute('aria-pressed', String(show));
            button.setAttribute('aria-label', show ? 'הסתר סיסמה' : 'הצג סיסמה');
            button.title = show ? 'הסתר סיסמה' : 'הצג סיסמה';
        },

        suggestPasswordInto(id) {
            const input = document.getElementById(id);
            if (!input) return;
            input.value = suggestPassword();
            const repeat = document.getElementById(id + '-repeat');
            if (repeat) repeat.value = input.value;
            [input, repeat].forEach(field => {
                if (field && field.type === 'password') this.togglePasswordVisibility(field.id, field.parentElement && field.parentElement.querySelector('.auth-pw-toggle'));
            });
            this.showPasswordMatch(id);
            input.focus();
        },

        showPasswordMatch(id) {
            const input = document.getElementById(id), repeat = document.getElementById(id + '-repeat'), box = document.getElementById(id + '-match');
            if (!input || !repeat || !box) return;
            const same = repeat.value.trim() === input.value.trim();
            box.textContent = !repeat.value ? '' : (same ? '✓ הסיסמאות זהות' : 'הסיסמאות עדיין לא זהות');
            box.dataset.match = String(same);
        },

        // Draws the typed digits in the boxes
        onCodeInput(input) {
            const before = input.dataset.code || '';
            const code = input.value.replace(/\D/g, '').slice(0, RESET_CODE_LENGTH);
            if (input.value !== code) input.value = code;
            input.dataset.code = code;
            try { input.setSelectionRange(code.length, code.length); } catch (e) {}
            input.parentElement.querySelectorAll('.auth-code-boxes span').forEach((box, i) => {
                box.textContent = code[i] || '';
                box.classList.toggle('is-next', i === Math.min(code.length, RESET_CODE_LENGTH - 1));
            });
            if (code.length === RESET_CODE_LENGTH && before.length < RESET_CODE_LENGTH) {
                const next = document.getElementById('reset-password-input');
                if (next && !next.value) next.focus();
            }
        },

        _authFormMessage(text, type) {
            const box = document.getElementById('auth-form-message');
            if (!box) { if (text) this._notifyFeedback(text, type || 'error'); return; }
            box.textContent = text || '';
            box.dataset.type = type || 'error';
        },

        // Password reset, step 1: Supabase emails a one-time code to the address
        async requestResetCode(rawEmail) {
            const email = String(rawEmail || '').trim().toLowerCase();
            if (!/^[^@\s]+@[^@\s]+$/.test(email)) { this._authFormMessage('נא להזין כתובת אימייל תקינה.'); return false; }
            if (!emailCodeClient) { this._authFormMessage('אין חיבור לענן כרגע. נסה שוב בעוד מספר שניות.'); return false; }
            const wait = resetFlow && resetFlow.email === email && resetFlow.sentAt ? Math.ceil(RESET_RESEND_SECONDS - (Date.now() - resetFlow.sentAt) / 1000) : 0;
            if (wait > 0) { this._authFormMessage(`אפשר לשלוח קוד נוסף בעוד ${wait} שניות.`, 'info'); return false; }
            this._authFormMessage('שולח קוד...', 'info');
            let error = null;
            try { ({ error } = await emailCodeClient.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })); } catch (e) { error = e; }
            // 403 means the address has no account. The screen looks the same, so it does not reveal who is registered.
            if (error && error.status !== 403) {
                console.warn('[AuthSync] Reset code was not sent:', error.status, error.code);
                if (error.status === 402) { setCloudProblem('down'); this._authFormMessage(cloudProblemText('לאפס סיסמה')); return false; }
                this._authFormMessage(error.status === 429
                    ? 'נשלחו יותר מדי קודים. נסה שוב בעוד כמה דקות.'
                    : 'לא הצלחנו לשלוח קוד כרגע. נסה שוב מאוחר יותר, או פנה לאדיר משה לקבלת סיסמה זמנית.');
                return false;
            }
            resetFlow = { step: 'code', email, verified: false, sentAt: Date.now() };
            this.renderAuthModal('reset_password');
            return true;
        },

        // Password reset, step 2: check the code, save the new password and log in
        async confirmPasswordReset(rawCode, rawPassword, rawRepeat) {
            const code = String(rawCode || '').replace(/\D/g, '');
            const password = String(rawPassword || '').trim();
            if (!resetFlow || !resetFlow.email || !emailCodeClient) { resetFlow = null; this.renderAuthModal('reset_password'); return false; }
            // Checked first, because a code works only once
            if (password.length < 8) { this._authFormMessage('בחר סיסמה בת לפחות 8 תווים.'); return false; }
            if (String(rawRepeat || '').trim() !== password) { this._authFormMessage('שתי הסיסמאות לא זהות. הזן אותן שוב.'); return false; }
            if (!resetFlow.verified) {
                if (code.length !== RESET_CODE_LENGTH) { this._authFormMessage(`הזן את כל ${RESET_CODE_LENGTH} הספרות של הקוד מהאימייל.`); return false; }
                this._authFormMessage('בודק את הקוד...', 'info');
                let error = null;
                try { ({ error } = await emailCodeClient.auth.verifyOtp({ email: resetFlow.email, token: code, type: 'email' })); } catch (e) { error = e; }
                if (error) {
                    this._authFormMessage(error.status === 429 ? 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות.'
                        : (error.status >= 400 && error.status < 500 ? 'הקוד שגוי או שפג תוקפו. בדוק אותו או בקש קוד חדש.' : 'אין חיבור לענן כרגע. נסה שוב.'));
                    return false;
                }
                resetFlow.verified = true;
            }
            this._authFormMessage('שומר סיסמה...', 'info');
            let res = null;
            try { ({ data: res } = await emailCodeClient.rpc('sem_reset_password', { p_new_password: password })); } catch (e) {}
            if (!res || !res.token) {
                const reason = res && res.error;
                if (reason === 'code') resetFlow = { step: 'email', email: resetFlow.email };
                if (reason === 'code') this.renderAuthModal('reset_password');
                this._authFormMessage(reason === 'code' ? 'עבר יותר מדי זמן מאז אימות הקוד. בקש קוד חדש.'
                    : (reason === 'missing' ? 'לא נמצא חשבון עם האימייל הזה.' : 'הסיסמה לא נשמרה. בדוק את החיבור ונסה שוב.'));
                return false;
            }
            resetFlow = null;
            try { await emailCodeClient.auth.signOut({ scope: 'local' }); } catch (e) {}
            clearAuthFailures();
            await this._adoptCloudLogin(res, password);
            this._notifyFeedback('הסיסמה החדשה נשמרה והתחברת לחשבון. מכשירים אחרים יצטרכו להתחבר מחדש.', 'success');
            return true;
        },

        resendResetCode() {
            return this.requestResetCode(resetFlow && resetFlow.email);
        },

        restartPasswordReset() {
            resetFlow = null;
            this.renderAuthModal('reset_password');
        },

        // Asks, without blocking the app, to replace a password from before the security update or a temporary one
        async offerNewPassword() {
            const user = this.isLoggedIn() ? this.getActiveUser() : null;
            const token = user && getCloudToken(user.id);
            if (!token) return false;
            const snoozeKey = 'ast_new_password_later_' + user.id;
            if (Date.now() - Number(localStorage.getItem(snoozeKey) || 0) < NEW_PASSWORD_SNOOZE_MS) return false;
            const res = await cloudRpc('sem_account', { p_token: token });
            if (!res.needs_new || getCloudToken(user.id) !== token) return false;
            if (document.querySelector('.modal-overlay.active')) return false; // never cover something the student is doing; asked again next time
            this._newPasswordEmail = res.user_email || '';
            this.openAuthModal('new_password');
            return true;
        },

        postponeNewPassword() {
            try { localStorage.setItem('ast_new_password_later_' + this.getActiveUser().id, String(Date.now())); } catch (e) {}
            this.closeAuthModal();
        },

        async saveNewPassword(rawPassword, rawRepeat) {
            const user = this.getActiveUser();
            const password = String(rawPassword || '').trim();
            if (password.length < 8) { this._authFormMessage('בחר סיסמה בת לפחות 8 תווים.'); return false; }
            if (String(rawRepeat || '').trim() !== password) { this._authFormMessage('שתי הסיסמאות לא זהות. הזן אותן שוב.'); return false; }
            this._authFormMessage('שומר...', 'info');
            const token = getCloudToken(user.id);
            const res = token ? await cloudRpc('sem_set_password', { p_token: token, p_new_password: password }) : { error: 'session' };
            if (!res.ok) {
                if (res.error === 'session') noticeSessionEnded(user.id);
                this._authFormMessage({
                    same_password: 'זו הסיסמה הנוכחית שלך. בחר סיסמה אחרת.', weak_password: 'בחר סיסמה בת לפחות 8 תווים.',
                    session: 'צריך להתחבר מחדש לפני שינוי הסיסמה.', network: cloudProblemText('לשנות סיסמה')
                }[res.error] || 'הסיסמה לא נשמרה. נסה שוב.');
                return false;
            }
            try {
                const profileKey = 'ast_profile_' + user.id;
                const profile = JSON.parse(localStorage.getItem(profileKey) || 'null');
                if (profile && user.id !== 'adir_moshe') localStorage.setItem(profileKey, JSON.stringify({ ...profile, passwordHash: hashUserPassword(user.id, password) }));
            } catch (e) {}
            this.closeAuthModal();
            this._notifyFeedback('הסיסמה החדשה נשמרה. מכשירים אחרים יצטרכו להתחבר מחדש.', 'success');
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

            if (password && password.length < 8) {
                if (typeof alert === 'function') alert('נא להזין סיסמה בת לפחות 8 תווים.');
                return false;
            }
            if (params.passwordRepeat !== undefined && String(params.passwordRepeat).trim() !== password) {
                if (typeof alert === 'function') alert('שתי הסיסמאות לא זהות. הזן אותן שוב.');
                return false;
            }

            // Name, email and password live on the server, so save them there before changing anything on the device
            if (password || name !== user.name || email.toLowerCase() !== String(user.email || '').toLowerCase()) {
                const token = getCloudToken(user.id);
                const res = token ? await cloudRpc('sem_update_profile', { p_token: token, p_name: name, p_email: email, p_new_password: password || null }) : { error: 'session' };
                if (res.error) {
                    if (res.error === 'session') noticeSessionEnded(user.id);
                    const messages = {
                        session: 'כדי לשנות שם, אימייל או סיסמה, התחבר מחדש ונסה שוב.',
                        email_taken: 'כתובת אימייל זו כבר שייכת לחשבון אחר.',
                        weak_password: 'נא להזין סיסמה בת לפחות 8 תווים.',
                        network: cloudProblemText('לשמור את השינוי')
                    };
                    if (typeof alert === 'function') alert(messages[res.error] || 'השמירה נכשלה. בדוק את הפרטים ונסה שוב.');
                    return false;
                }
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

            const chosenAvatar = sanitizeAvatarSymbol(params.avatar || user.avatar || '🎓');
            state.avatar = chosenAvatar;
            if (params.useSymbol && window.OwnPhoto) window.OwnPhoto.remove(user.id);

            const isIntl = params.isInternationalStudent !== undefined 
                ? Boolean(params.isInternationalStudent) 
                : Boolean(state.isInternationalStudent || user.isInternationalStudent);
            state.isInternationalStudent = isIntl;
            if (!state.userProfile) state.userProfile = {};
            state.userProfile.isInternationalStudent = isIntl;

            // Update user profile object (hashed digest only, never plaintext password)
            let previousHash = '';
            try {
                previousHash = (JSON.parse(localStorage.getItem('ast_profile_' + user.id) || '{}') || {}).passwordHash || '';
            } catch (e) {}
            const updatedProfile = {
                id: user.id,
                name: name,
                email: email,
                phone: cleanPhone,
                passwordHash: password ? hashUserPassword(user.id, password) : previousHash,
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

            this.syncToCloud(state);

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

            // 1. Delete from the cloud first. If that fails, keep everything on the device so the user can try again.
            if (user.id && user.id !== 'guest' && user.id !== 'adir_moshe' && user.id !== QA_USER_ID) {
                const token = getCloudToken(user.id);
                const res = token ? await cloudRpc('sem_delete_account', { p_token: token }) : { error: 'session' };
                if (res.error) {
                    this._notifyFeedback(res.error === 'network'
                        ? 'החשבון לא נמחק, כי אין חיבור לענן. נסה שוב מאוחר יותר.'
                        : 'החשבון לא נמחק. התחבר מחדש ונסה שוב.', 'error');
                    return false;
                }
            }

            // 2. Reset sync bookkeeping
            clearTimeout(syncTimeout);
            syncTimeout = null;
            pendingUploadState = null;
            pendingUploadFirstAt = 0;
            queuedSyncPending = false;
            queuedSyncImmediate = false;
            queuedSyncState = null;
            lastUploadedStateJson = '';
            lastUploadedCanonical = '';
            lastKnownRemoteUpdatedAt = '';
            lastPullMetaCheckAt = 0;

            // 3. Clear local storage keys & session proof
            clearSessionProof();
            localStorage.setItem(SESSION_USER_KEY, 'guest');
            localStorage.removeItem('ast_profile_' + user.id);
            localStorage.removeItem(this.getUserStorageKey(user.id));
            if (window.OwnPhoto) window.OwnPhoto.remove(user.id);
            localStorage.removeItem(getScopedPhoneKey(user.id));
            localStorage.removeItem(getScopedCheeseForkKey(user.id));
            localStorage.removeItem(getScopedMoodleKey(user.id));
            localStorage.removeItem(`atlas_me_custom_degree_plan_v2_${user.id}`);
            localStorage.removeItem(`atlas_me_custom_degree_plan_v1_${user.id}`);
            localStorage.removeItem(`atlas_me_moodle_sync_${user.id}`);
            ['form', 'draft', 'run'].forEach(part => localStorage.removeItem(`semestero_ai_planner_${part}_${user.id}`)); // ai_assistant.js
            this.syncScopedIntegrationKeys('guest', null);

            // 4. Reset gameState to clean template
            if (typeof window.getCleanCurriculumState === 'function') {
                const clean = window.getCleanCurriculumState();
                clean.currentActiveSemester = null; // a guest did not choose one: app.js picks it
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
                notifyStateChanged({ forceAll: true, skipSave: isApplyingRemoteUpdate });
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
        // 'synced' | 'waiting' (changes only on this device) | 'offline' | 'down'
        getSyncStatus() {
            const uid = this.isLoggedIn() ? this.getActiveUser().id : '';
            if (!uid) return { state: 'offline', waiting: false, text: '' };
            let waiting = false;
            try { waiting = hasUnsyncedChanges(uid, JSON.parse(localStorage.getItem(this.getUserStorageKey(uid)) || 'null')); } catch (e) {}
            const state = !getCloudToken(uid) || !supabaseClient ? 'offline' : (cloudProblem || (waiting ? 'waiting' : 'synced'));
            const saved = waiting ? 'יש שינויים ששמורים רק במכשיר הזה. הם יעלו לבד כשהחיבור יחזור.' : 'כל השינויים כבר בענן.';
            const text = {
                synced: 'מסונכרן לענן',
                waiting: 'יש שינויים שעוד לא עלו לענן. הם יעלו בקרוב.',
                offline: getCloudToken(uid) ? `אין חיבור לענן. ${saved}` : 'לא מסונכרן. התחבר מחדש כדי לסנכרן.',
                down: `הענן של Semestero לא זמין כרגע. ${saved}`
            }[state];
            return { state, waiting, text };
        },

        updateSyncStatus() {
            if (!this.isLoggedIn()) return;
            const status = this.getSyncStatus();
            const dot = document.getElementById('top-login-status-dot');
            if (dot) dot.className = 'login-status-dot is-' + status.state;
            const chip = document.getElementById('btn-hud-user-chip');
            if (chip) chip.title = status.text;
            // The picture in the top bar gets a small dot only for a problem, and not while the cloud is known to be down (until 14 January 2027)
            const picture = document.getElementById('hud-char-avatar');
            if (picture) picture.classList.toggle('has-sync-problem', ['offline', 'down'].includes(status.state) && Date.now() >= new Date(2027, 0, 15).getTime());
            const pill = document.getElementById('account-sync-status');
            if (pill) { pill.className = 'cloud-status-pill is-' + status.state; pill.textContent = status.text; }
        },

        // For buttons and shortcuts that promise a sync: says what really happened
        async syncNow() {
            await this.syncToCloud();
            const status = this.getSyncStatus();
            this._notifyFeedback(status.state === 'synced' ? 'הנתונים נשמרו וסונכרנו לענן.' : status.text, status.state === 'synced' ? 'success' : 'warning');
        },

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
                const ownPhoto = window.OwnPhoto ? window.OwnPhoto.html(user.id) : '';
                const avatarHtml = ownPhoto ? ownPhoto : isDev
                    ? `<picture><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" class="hud-user-avatar-img" alt="Adir Moshe" width="34" height="34"></picture>`
                    : (safeAvatarImg ? `<img src="${safeAvatarImg}" class="hud-user-avatar-img" alt="${safeUserName}">` : escapeAuthHtml(safeAvatarSym));
                container.innerHTML = `
                    <button type="button" class="btn-hud-user-chip" id="btn-hud-user-chip" onclick="AuthSync.openAuthModal()" title="לחץ לצפייה בפרטי חשבון והתנתקות" aria-label="פרופיל משתמש">
                        <span class="user-avatar-pill">${avatarHtml}</span>
                        <span class="user-name-text">${safeUserName}</span>
                        <span class="login-status-dot ${isOnline ? 'connected' : 'offline'}" id="top-login-status-dot"></span>
                    </button>
                `;
                this.updateSyncStatus();
                const hudCharAvatar = document.getElementById('hud-char-avatar');
                if (hudCharAvatar) {
                    if (ownPhoto) {
                        hudCharAvatar.innerHTML = ownPhoto;
                    } else if (isDev) {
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

        // The picture in the account window: the student's own photo, or the symbol
        accountPictureHtml(user, large) {
            const photo = window.OwnPhoto ? window.OwnPhoto.html(user.id) : '';
            if (photo) return `<span class="account-photo${large ? ' is-large' : ''}">${photo}</span>`;
            if (user.id === 'adir_moshe') return large
                ? `<div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(56, 189, 248, 0.1); border: 1.5px solid #38bdf8; display: flex; align-items: center; justify-content: center; box-shadow: none; flex-shrink: 0; overflow: hidden;"><picture style="width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;"><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" alt="Adir Moshe" width="48" height="48" style="width: 100%; height: 100%; object-fit: contain; padding: 3px;"></picture></div>`
                : `<picture><source srcset="adir_avatar_small.webp?v=2.3.1" type="image/webp"><img src="adir_avatar_small.png?v=2.3.1" alt="Adir Moshe" width="28" height="28" style="width: 28px; height: 28px; object-fit: contain; vertical-align: middle; filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.45));"></picture>`;
            const symbol = escapeAuthHtml(sanitizeAvatarSymbol(user.avatar));
            return large ? `<div style="width: 48px; height: 48px; border-radius: 50%; background: rgba(56, 189, 248, 0.15); display: flex; align-items: center; justify-content: center; font-size: 1.5rem; flex-shrink: 0;">${symbol}</div>` : `<span>${symbol}</span>`;
        },

        ownPhotoRowHtml(user) {
            const photo = window.OwnPhoto ? window.OwnPhoto.html(user.id) : '';
            return `
                ${photo ? `<span class="account-photo is-large">${photo}</span>` : ''}
                <button type="button" class="btn btn-sm btn-outline" id="btn-choose-own-photo" onclick="document.getElementById('own-photo-file').click()">${photo ? 'החלף תמונה' : 'הוסף תמונה שלך'}</button>
                ${photo ? '<button type="button" class="btn btn-sm btn-outline" id="btn-remove-own-photo" onclick="AuthSync.removeOwnPhoto()">חזרה לסמל</button>' : ''}`;
        },

        // Only the pictures are drawn again, so what the student typed in the form and didn't save yet stays
        showAccountPicture() {
            const user = this.getActiveUser();
            const parts = { 'account-picture-small': () => this.accountPictureHtml(user, false), 'account-picture-large': () => this.accountPictureHtml(user, true), 'own-photo-row': () => this.ownPhotoRowHtml(user) };
            for (const id in parts) { const place = document.getElementById(id); if (place) place.innerHTML = parts[id](); }
            this.updateHudAuthControls();
        },

        async chooseOwnPhoto(input) {
            const file = input.files && input.files[0], user = this.getActiveUser();
            input.value = ''; // the same photo can be chosen again
            if (!file || !this.isLoggedIn()) return;
            try {
                await window.OwnPhoto.save(user.id, file);
            } catch (e) {
                this._notifyFeedback(e.message === 'full' ? 'התמונה לא נשמרה: שטח האחסון בדפדפן מלא או חסום.' : 'אי אפשר לפתוח את הקובץ הזה כתמונה. נסה תמונה אחרת, למשל JPG או PNG.', 'error');
                return;
            }
            this._symbolPicked = false;
            this.showAccountPicture();
        },

        removeOwnPhoto() {
            const uid = this.getActiveUser().id, photo = window.OwnPhoto.of(uid);
            window.OwnPhoto.remove(uid);
            this.showAccountPicture();
            if (photo && typeof offerUndo === 'function') offerUndo('התמונה הוסרה', () => { try { window.OwnPhoto.put(uid, photo); } catch (e) {} this.showAccountPicture(); }, 'התמונה חזרה');
        },

        // Open Auth & Profile Modal
        openAuthModal(tab) {
            const modal = document.getElementById('auth-modal');
            if (!modal) return;
            this.renderAuthModal(tab);
            modal.classList.add('active');
            this.renderOfflineBackupBanner();
        },

        // Close Auth Modal
        closeAuthModal() {
            const modal = document.getElementById('auth-modal');
            if (modal) modal.classList.remove('active');
            sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');
            this.renderOfflineBackupBanner();
        },

        // ---- Offline Android Auto Backup restore (user tap only, no cloud token, no password hash) ----
        offlineBackupPanelHtml(inModal) {
            if (!offlineBackupOfferReady || this.isLoggedIn() || !offlineBackupAccounts.length) return '';
            const accounts = offlineBackupAccounts;
            const single = accounts.length === 1;
            const nameCounts = {};
            accounts.forEach(a => { nameCounts[a.name] = (nameCounts[a.name] || 0) + 1; });
            const text = single
                ? `הענן לא זמין כרגע. נמצא גיבוי מקומי במכשיר עבור ${escapeAuthHtml(accounts[0].name)}. ניתן לפתוח אותו במכשיר זה ולהתחבר לענן כשהוא יחזור.`
                : 'הענן לא זמין כרגע. נמצאו גיבויים מקומיים במכשיר. בחר חשבון לפתיחה במכשיר זה.';
            const selectHtml = single ? '' : `
                <select id="restored-backup-account-select" class="android-backup-banner__select" aria-label="בחירת חשבון מהגיבוי המקומי">
                    ${accounts.map(a => {
                        const label = escapeAuthHtml(nameCounts[a.name] > 1 && a.email ? `${a.name} (${a.email})` : a.name);
                        return `<option value="${escapeAuthHtml(a.uid)}">${label}</option>`;
                    }).join('')}
                </select>`;
            const targetArg = single
                ? escapeAuthHtml(JSON.stringify(accounts[0].uid))
                : `(document.getElementById('restored-backup-account-select') && document.getElementById('restored-backup-account-select').value) || ''`;
            const id = inModal ? 'android-backup-restore-panel' : 'android-backup-restore-bar';
            const cls = inModal ? 'android-backup-banner is-modal' : 'android-backup-banner';
            return `
                <div id="${id}" class="${cls}" role="region" aria-label="גיבוי מקומי במכשיר">
                    <p class="android-backup-banner__text">${text}</p>
                    <div class="android-backup-banner__controls">
                        ${selectHtml}
                        <button type="button" id="btn-open-restored-backup" class="android-backup-banner__btn" onclick="AuthSync.openRestoredBackupAccount(${targetArg})">פתח גיבוי במכשיר</button>
                    </div>
                </div>`;
        },

        renderOfflineBackupBanner() {
            if (typeof document === 'undefined') return;
            const oldBar = document.getElementById('android-backup-restore-bar');
            const oldPanel = document.getElementById('android-backup-restore-panel');
            if (!offlineBackupOfferReady || this.isLoggedIn() || !offlineBackupAccounts.length) {
                if (oldBar && oldBar.remove) oldBar.remove();
                if (oldPanel && oldPanel.remove) oldPanel.remove();
                return;
            }
            const modal = document.getElementById('auth-modal');
            const modalOpen = Boolean(modal && modal.classList && modal.classList.contains('active'));
            const modalContainer = document.getElementById('auth-modal-content-container');
            if (modalOpen && modalContainer && modalContainer.querySelector && modalContainer.querySelector('#auth-username-input')) {
                if (oldBar && oldBar.remove) oldBar.remove();
                if (oldPanel && oldPanel.remove) oldPanel.remove();
                const modalBody = modalContainer.querySelector('.modal-body') || modalContainer;
                if (modalBody && modalBody.insertAdjacentHTML) {
                    modalBody.insertAdjacentHTML('afterbegin', this.offlineBackupPanelHtml(true));
                }
                return;
            }
            if (oldPanel && oldPanel.remove) oldPanel.remove();
            if (oldBar) return;
            const header = document.querySelector && document.querySelector('.hud-header');
            if (header && header.insertAdjacentHTML) {
                header.insertAdjacentHTML('afterend', this.offlineBackupPanelHtml(false));
            } else if (document.body && document.body.insertAdjacentHTML) {
                document.body.insertAdjacentHTML('afterbegin', this.offlineBackupPanelHtml(false));
            }
        },

        async checkOfflineBackupOffer() {
            if (this.isLoggedIn()) return false;
            const backup = typeof window !== 'undefined' ? window.AndroidBackup : null;
            if (!backup || typeof backup.listRestorableAccounts !== 'function') return false;
            const accounts = backup.listRestorableAccounts();
            if (!Array.isArray(accounts) || !accounts.length) {
                offlineBackupOfferReady = false;
                offlineBackupAccounts = [];
                this.renderOfflineBackupBanner();
                return false;
            }
            let unavailable = false;
            if ((typeof navigator !== 'undefined' && navigator.onLine === false) || !supabaseClient || cloudProblem === 'down' || cloudProblem === 'offline') {
                unavailable = true;
            } else {
                const res = await Promise.race([
                    cloudRpc('sem_load', { p_token: '', p_known: null }),
                    new Promise((resolve) => setTimeout(() => resolve({ error: 'network' }), 4000))
                ]);
                unavailable = Boolean(res && res.error === 'network');
            }
            if (this.isLoggedIn()) return false;
            offlineBackupOfferReady = unavailable;
            offlineBackupAccounts = unavailable ? accounts : [];
            this.renderOfflineBackupBanner();
            return unavailable;
        },

        openRestoredBackupAccount(uid) {
            if (this.isLoggedIn()) return false;
            const cleanUid = String(uid || '').trim();
            if (!cleanUid || cleanUid === 'guest') return false;
            const backup = typeof window !== 'undefined' ? window.AndroidBackup : null;
            if (!backup || typeof backup.listRestorableAccounts !== 'function' || typeof backup.restoreAccount !== 'function') return false;
            if (typeof backup.isAccountSignedOut === 'function' && backup.isAccountSignedOut(cleanUid)) return false;
            if (typeof backup.hasLocalAccountData === 'function' && backup.hasLocalAccountData(cleanUid)) return false;
            const allowed = backup.listRestorableAccounts().some(a => a.uid === cleanUid);
            if (!allowed) return false;

            backup.restoreAccount(cleanUid);
            // Device-local session only: never create a cloud token or store a password hash
            issueSessionProof(cleanUid);
            setCloudToken(cleanUid, '');
            localStorage.setItem(SESSION_USER_KEY, cleanUid);
            if (cleanUid === 'adir_moshe') {
                try { localStorage.setItem('ast_profile_adir_moshe', 'true'); } catch (e) {}
            }
            offlineBackupOfferReady = false;
            offlineBackupAccounts = [];

            const state = this.loadActiveUserState();
            this.syncScopedIntegrationKeys(cleanUid, state);
            if (window.setGlobalGameState && state) window.setGlobalGameState(state);
            if (state && Array.isArray(state.degreePlan) && window.DegreePlanner && typeof window.DegreePlanner.adoptPlanFromState === 'function') {
                try { window.DegreePlanner.adoptPlanFromState(state.degreePlan, state.degreePlanUnassigned); } catch (e) {}
            }
            if (state && state.attendance && window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') {
                try { window.AttendanceHub.loadFromGameState(state.attendance); } catch (e) {}
            }
            if (state && state.examPrep && window.ExamReadinessHub && typeof window.ExamReadinessHub.loadFromGameState === 'function') {
                try { window.ExamReadinessHub.loadFromGameState(state.examPrep); } catch (e) {}
            }
            this.renderOfflineBackupBanner();
            this.refreshAllAppViews();
            this.updateHudAuthControls();
            this.closeAuthModal();
            return true;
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
                        header.innerText = `סמסטר ${sem}`;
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
        async finishOnboarding() {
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

            // Email and password go together: with both, create an account with cloud sync
            if (email || password) {
                if (!email || !password) {
                    if (typeof alert === 'function') alert('כדי ליצור חשבון צריך גם אימייל וגם סיסמה. אפשר גם להשאיר את שניהם ריקים ולהמשיך בלי חשבון.');
                    return;
                }
                const created = await this.registerStudent({
                    name: name,
                    password: password,
                    startingSemester: semester,
                    email: email,
                    priorCompleted: priorCompleted
                });
                if (!created) return; // the message is already on screen, and nothing typed is lost
                const modal = document.getElementById('onboarding-wizard-modal');
                if (modal) modal.classList.remove('active');
                localStorage.setItem('ast_onboarding_shown', 'true');
                return;
            }

            if (typeof window.getCleanCurriculumState === 'function') {
                const newState = window.getCleanCurriculumState(semester, priorCompleted);
                newState.student_name = name;
                this.saveActiveUserState(newState);
                window.setGlobalGameState(newState);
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
                    const hasAi = Boolean(window.SemesteroAI && typeof window.SemesteroAI.hasKey === 'function' && window.SemesteroAI.hasKey());
                    const cnt = 1 + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1 + (hasAi ? 1 : 0);
                    countBadge.innerText = `${cnt}/5 מחוברים`;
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
                    const hasAi = Boolean(window.SemesteroAI && typeof window.SemesteroAI.hasKey === 'function' && window.SemesteroAI.hasKey());
                    const cnt = (hasCheeseFork ? 1 : 0) + 1 + (hasPhone ? 1 : 0) + 1 + (hasAi ? 1 : 0);
                    countBadge.innerText = `${cnt}/5 מחוברים`;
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
            const hasAi = Boolean(window.SemesteroAI && typeof window.SemesteroAI.hasKey === 'function' && window.SemesteroAI.hasKey());
            const connectedCount = (hasCheeseFork ? 1 : 0) + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1 + (hasAi ? 1 : 0);

            container.innerHTML = `
                <div class="modal-header">
                    <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem;">
                        <span>🔗</span> <span>מרכז חיבורים ואינטגרציות</span>
                    </h2>
                    <p style="margin: 6px 0 0 0; font-size: 0.82rem; color: var(--text-muted);">
                        סנכרון שירותים אקדמיים (CheeseFork, Moodle, יומן גוגל)
                    </p>
                </div>
                <div class="modal-body" style="padding-top: 14px;">
                    <div style="background: rgba(56, 189, 248, 0.1); border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;">
                        <div style="font-size: 0.80rem; color: #cbd5e1;">
                            💡 <strong>התחבר לחשבון</strong> כדי שהשירותים יסונכרנו אוטומטית בין המחשב לאפליקציה בטלפון.
                        </div>
                        <button type="button" class="btn btn-xs btn-primary" onclick="AuthSync.renderAuthModal('login')" style="background: #0369a1; font-weight: 700; padding: 5px 12px; border-radius: 6px;">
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
                        <input type="text" dir="ltr" id="integrations-cheesefork-url" class="form-input" style="flex: 1; min-width: 0; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem; text-align: left;" placeholder="https://cheesefork.netlify.app/?semester=202601&uid=..." value="${safeCfUrl}">
                        <button type="button" class="btn btn-sm btn-primary" onclick="AuthSync.saveCheeseForkUrl()" style="padding: 7px 12px; font-size: 0.82rem; font-weight: 600; white-space: nowrap; background: #0369a1; border: none; border-radius: 6px; cursor: pointer;">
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
                        <input type="url" id="integrations-moodle-url" class="form-input" style="flex: 1; min-width: 0; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem;" placeholder="הדבק כתובת לוח שנה ממודל (webcal:// או https://moodle...)" value="${safeMoodleUrl}">
                        <button type="button" class="btn btn-sm btn-primary" onclick="AuthSync.saveMoodleUrl()" style="padding: 7px 12px; font-size: 0.82rem; font-weight: 600; white-space: nowrap; background: #0369a1; border: none; border-radius: 6px; cursor: pointer;">
                            💾 שמור וסנכרן
                        </button>
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.73rem;">
                        <a href="https://moodle26.technion.ac.il/my/" target="_blank" rel="noopener noreferrer" style="color: #38bdf8; text-decoration: underline; display: flex; align-items: center; gap: 4px;">
                            <span>🌐</span> <span>פתח את Moodle הטכניון</span>
                        </a>
                        <button type="button" onclick="if(window.MoodleSync && typeof window.MoodleSync.openModal==='function') { window.MoodleSync.openModal(); } else { const h=document.getElementById('moodle-help-tooltip'); if(h) h.style.display = h.style.display === 'none' ? 'block' : 'none'; }" style="background: none; border: none; color: #94a3b8; cursor: pointer; text-decoration: underline; padding: 0;">
                            📓 פתח אשף מדריך מודל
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

                <!-- Card 5: Personal BYOK AI API (#7) -->
                <div id="integration-card-ai" style="margin-top: 10px;">
                    ${(window.SemesteroAI && typeof window.SemesteroAI.buildSetupWidgetHtml === 'function') ? window.SemesteroAI.buildSetupWidgetHtml('ai-integrations-hub') : ''}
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
            if (activeTab === 'reauth' && this.isLoggedIn()) {
                const currentUser = this.getActiveUser();
                const prefill = escapeAuthHtml(currentUser.email || currentUser.name || '');
                container.innerHTML = `
                    <div class="modal-header">
                        <h2 style="margin: 0; font-size: 1.25rem;">התחברות לסנכרון בענן</h2>
                        <p style="margin: 6px 0 0 0; font-size: 0.82rem; color: var(--text-muted);">
                            הזן את הסיסמה כדי למזג את השינויים המקומיים עם הענן
                        </p>
                    </div>
                    <div class="modal-body" style="padding-top: 15px;">
                        <form onsubmit="event.preventDefault(); const u = document.getElementById('auth-username-input').value; const p = document.getElementById('auth-password-input').value; AuthSync.loginWithPassword(u, p);">
                            <div class="form-group" style="margin-bottom: 12px;">
                                <label for="auth-username-input" style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">שם משתמש או אימייל:</label>
                                <input type="text" id="auth-username-input" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" value="${prefill}" required>
                            </div>
                            <div class="form-group" style="margin-bottom: 16px;">
                                <label for="auth-password-input" style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">סיסמה:</label>
                                ${passwordFieldHtml('auth-password-input', 'הזן סיסמה', 'current-password', 'required')}
                            </div>
                            <button type="submit" class="btn btn-primary btn-block" style="margin-bottom: 10px;">התחבר</button>
                            <button type="button" class="btn btn-ghost btn-block" onclick="AuthSync.renderAuthModal()">חזרה לפרטי החשבון</button>
                        </form>
                    </div>
                `;
                return;
            }
            if (activeTab === 'new_password' && this.isLoggedIn()) {
                container.innerHTML = `
                    <div class="modal-header">
                        <h2 style="margin: 0; font-size: 1.25rem;">בוא נבחר סיסמה חדשה</h2>
                    </div>
                    <div class="modal-body auth-form">
                        <p>שדרגנו את אבטחת החשבונות ב-Semestero. סיסמאות מלפני העדכון היו מוגנות פחות, ולכן חשוב להחליף אותן. גם סיסמה זמנית צריך להחליף.</p>
                        <form onsubmit="event.preventDefault(); AuthSync.saveNewPassword(document.getElementById('new-password-input').value, document.getElementById('new-password-input-repeat').value);">
                            <input type="text" name="username" autocomplete="username" value="${escapeAuthHtml(this._newPasswordEmail || this.getActiveUser().email || '')}" hidden>
                            <label for="new-password-input">סיסמה חדשה (לפחות 8 תווים):</label>
                            ${passwordFieldHtml('new-password-input', 'בחר סיסמה', 'new-password', 'required minlength="8"')}
                            <button type="button" class="auth-link" onclick="AuthSync.suggestPasswordInto('new-password-input')">הצע לי סיסמה חזקה</button>
                            ${repeatPasswordHtml('new-password-input')}
                            <div id="auth-form-message" role="status"></div>
                            <button type="submit" class="btn btn-primary btn-block">שמור סיסמה</button>
                            <button type="button" class="btn btn-ghost btn-block" onclick="AuthSync.postponeNewPassword()">אחר כך</button>
                        </form>
                        <p class="auth-hint">השתמשת בסיסמה הישנה גם באתרים אחרים? חשוב להחליף גם שם.</p>
                        ${this._newPasswordEmail ? `<p class="auth-hint">אם תשכח סיסמה, קוד האיפוס יישלח אל <bdi dir="ltr">${escapeAuthHtml(this._newPasswordEmail)}</bdi>. לא נכון? <button type="button" class="auth-link" onclick="AuthSync.renderAuthModal()">עדכן אימייל</button></p>` : ''}
                    </div>
                `;
                return;
            }
            if (this.isLoggedIn() && activeTab !== 'register' && activeTab !== 'reset_password' && activeTab !== 'new_password') {
                // Render Logged-In User Profile View
                const user = this.getActiveUser();
                const isDev = user.id === 'adir_moshe';
                const safeUserAvatar = escapeAuthHtml(sanitizeAvatarSymbol(user.avatar));
                const safeUserName = escapeAuthHtml(user.name);
                const safeUserId = escapeAuthHtml(user.id);
                this._symbolPicked = false; // a symbol tapped in the form replaces the photo when the form is saved
                const safeUserEmail = escapeAuthHtml(user.email || '');
                const currentSem = (window.gameState && window.gameState.currentActiveSemester) ? window.gameState.currentActiveSemester : (user.startingSemester || 1);
                const headerAvatar = `<span id="account-picture-small">${this.accountPictureHtml(user, false)}</span>`;

                const hasCheeseFork = !!(localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl));
                const cfUrl = localStorage.getItem('ast_cheesefork_url') || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.cheeseforkUrl) || '';
                const hasMoodle = !!((window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url'));
                const moodleUrl = (window.MoodleSync && window.MoodleSync.config && window.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url') || '';
                const userPhone = (user && user.phone) || (window.gameState && window.gameState.userProfile && window.gameState.userProfile.phone) || '';
                const safeUserPhone = escapeAuthHtml(userPhone);
                const hasPhone = !!userPhone;
                const hasAi = Boolean(window.SemesteroAI && typeof window.SemesteroAI.hasKey === 'function' && window.SemesteroAI.hasKey());
                const connectedCount = (hasCheeseFork ? 1 : 0) + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1 + (hasAi ? 1 : 0);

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
                                            ${connectedCount}/5 מחוברים
                                        </span>
                                    </div>
                                    <div style="font-size: 0.74rem; color: #94a3b8; margin-top: 2px;">
                                        חיבור וסנכרון CheeseFork, מודל, יומן גוגל, התראות ו-AI אישי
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
                const syncStatus = this.getSyncStatus();
                const hasCloudSession = Boolean(getCloudToken(user.id));
                container.innerHTML = `
                    <div class="modal-header">
                        <h2 style="display: flex; align-items: center; gap: 10px; margin: 0; font-size: 1.25rem;">
                            ${headerAvatar} <span>פרטי חשבון מחובר</span>
                        </h2>
                        <div class="cloud-status-pill is-${syncStatus.state}" id="account-sync-status" role="status" style="margin-top: 6px;">${syncStatus.text}</div>
                        ${hasCloudSession ? '' : '<button type="button" class="btn btn-sm android-backup-reauth-btn" id="btn-reauth-cloud-sync" onclick="AuthSync.renderAuthModal(\'reauth\')">התחבר עם סיסמה לסנכרון בענן</button>'}
                    </div>
                    <div class="modal-body" style="padding-top: 14px;">


                        <!-- Overview Card -->
                        <div style="background: rgba(15, 23, 42, 0.6); border: 1px solid rgba(56, 189, 248, 0.3); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px;">
                            <div style="display: flex; align-items: center; gap: 14px; margin-bottom: 10px;">
                                <span id="account-picture-large" style="flex-shrink: 0;">${this.accountPictureHtml(user, true)}</span>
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
                                <div>סמסטר נוכחי פעיל: <span style="color: #fbbf24; font-weight: bold;">${window.semesterName(currentSem)}</span></div>
                                <div>מעמד אקדמי: <span style="color: ${(window.gameState && window.gameState.isInternationalStudent) || user.isInternationalStudent ? '#38bdf8' : '#94a3b8'}; font-weight: 600;">${(window.gameState && window.gameState.isInternationalStudent) || user.isInternationalStudent ? '🌍 סטודנט בינלאומי' : '🇮🇱 סטודנט ישראלי'}</span></div>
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
                            <button type="button" class="btn btn-xs btn-primary" onclick="AuthSync.closeAuthModal(); if (window.SiteAnalytics) SiteAnalytics.openModal();" style="background: #0369a1; font-weight: 700; padding: 6px 12px; border-radius: 6px;">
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
                            <form onsubmit="event.preventDefault(); const n = document.getElementById('edit-profile-name').value; const e = document.getElementById('edit-profile-email').value; const ph = document.getElementById('edit-profile-phone').value; const s = document.getElementById('edit-profile-sem').value; const p = document.getElementById('edit-profile-pass').value; const a = (document.getElementById('edit-profile-avatar') ? document.getElementById('edit-profile-avatar').value : ''); const isIntl = (document.getElementById('edit-profile-intl') ? document.getElementById('edit-profile-intl').checked : false); AuthSync.updateUserProfile({ name: n, email: e, phone: ph, semester: s, password: p, passwordRepeat: document.getElementById('edit-profile-pass-repeat').value, avatar: a, useSymbol: AuthSync._symbolPicked, isInternationalStudent: isIntl });">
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
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">תמונה או סמל אישי:</label>
                                    <div id="own-photo-row" class="own-photo-row">${this.ownPhotoRowHtml(user)}</div>
                                    <input type="file" id="own-photo-file" accept="image/*" onchange="AuthSync.chooseOwnPhoto(this)" aria-label="בחירת תמונה" hidden>
                                    <span style="display: block; font-size: 0.72rem; color: #94a3b8; margin-bottom: 8px;">התמונה נשמרת רק במכשיר הזה. במכשירים אחרים יופיע הסמל שלך.</span>
                                    <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px;">
                                        ${['🎓', '⚡', '⚙️', '🚀', '🔬', '🤖', '🦁', '🦉', '🦅', '💻', '📐', '🛠️', '🏎️', '🪐', '🎯', '💡'].map(sym => `
                                            <button type="button" class="btn-avatar-pick-item" data-keep-emoji onclick="AuthSync._symbolPicked = true; document.getElementById('edit-profile-avatar').value='${sym}'; document.querySelectorAll('.btn-avatar-pick-item').forEach(b => b.style.borderColor='rgba(255,255,255,0.12)'); this.style.borderColor='#38bdf8';" style="width: 34px; height: 34px; border-radius: 6px; border: 1.5px solid ${(user.avatar === sym || (!user.avatar && sym === '🎓')) ? '#38bdf8' : 'rgba(255,255,255,0.12)'}; background: rgba(15,23,42,0.85); font-size: 1.15rem; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.15s;">
                                                ${sym}
                                            </button>
                                        `).join('')}
                                    </div>
                                    <div style="display: flex; align-items: center; gap: 8px;">
                                        <input type="text" id="edit-profile-avatar" oninput="AuthSync._symbolPicked = true" class="form-input" style="width: 60px; text-align: center; font-size: 1.1rem; padding: 4px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" value="${safeUserAvatar || '🎓'}" maxlength="4" placeholder="סמל">
                                        <span style="font-size: 0.72rem; color: #64748b;">בחר מהרשימה או הזן אימוג'י/אות לבחירתך</span>
                                    </div>
                                </div>
                                <div class="form-group" style="margin-bottom: 8px;">
                                    <label style="display: block; font-size: 0.78rem; color: #94a3b8; margin-bottom: 3px;">איזה סמסטר אתה לומד עכשיו?</label>
                                    <select id="edit-profile-sem" class="form-select" style="width: 100%; padding: 6px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.86rem;">
                                        ${(() => {
                                            const planSems = Array.isArray(window.gameState && window.gameState.degreePlan)
                                                ? window.gameState.degreePlan.map(s => Number(s && s.semester)).filter(n => Number.isInteger(n) && n >= 1)
                                                : [];
                                            const maxOptSem = Math.min(12, Math.max(8, currentSem || 1, ...planSems));
                                            const yearNames = ['', 'שנה א׳', 'שנה ב׳', 'שנה ג׳', 'שנה ד׳', 'שנה ה׳', 'שנה ו׳'];
                                            const opts = [];
                                            for (let s = 1; s <= maxOptSem; s++) {
                                                const yLabel = yearNames[Math.ceil(s / 2)] || `שנה ${Math.ceil(s / 2)}`;
                                                opts.push(`<option value="${s}" ${currentSem === s ? 'selected' : ''}>${window.semesterName(s)} (${yLabel})</option>`);
                                            }
                                            return opts.join('');
                                        })()}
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
                                    ${passwordFieldHtml('edit-profile-pass', 'סיסמה חדשה (השאר ריק אם אין שינוי)', 'new-password', '')}
                                    ${repeatPasswordHtml('edit-profile-pass', '')}
                                </div>
                                <button type="submit" class="btn btn-sm btn-primary" id="btn-save-profile-details" style="width: 100%; padding: 8px; font-weight: 600; font-size: 0.86rem; background: #0369a1; border: none; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;">
                                    💾 שמור פרטי חשבון
                                </button>
                            </form>
                        </div>

                        <div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px;">
                            <button type="button" class="btn btn-primary" id="btn-force-pull-cloud" style="padding: 10px; font-size: 0.88rem; font-weight: bold; background: #0369a1; border: 1px solid #38bdf8; border-radius: 6px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; color: #fff; transition: all 0.2s;" onclick="AuthSync.handleUserCloudRestore(this);">
                                📥 שחזר ומשוך עכשיו נתונים מהענן (סנכרון מהטלפון)
                            </button>
                            <div style="display: flex; gap: 8px;">
                                <button type="button" class="btn btn-secondary" style="flex: 1; padding: 8px; font-size: 0.84rem;" onclick="AuthSync.syncNow()">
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
                    titleText = 'שכחת סיסמה?';
                    subText = 'בחירת סיסמה חדשה בעזרת קוד באימייל';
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
                                👤 הרשמה (סטודנט חדש)
                            </button>
                        </div>

                        ${isReset ? `
                            <div class="auth-form">
                                ${resetFlow && resetFlow.step === 'code' ? `
                                    <p>אם יש חשבון עם הכתובת <bdi dir="ltr">${escapeAuthHtml(resetFlow.email)}</bdi>, שלחנו אליה קוד. לא הגיע? בדוק גם בתיקיית הספאם.</p>
                                    <form onsubmit="event.preventDefault(); AuthSync.confirmPasswordReset(document.getElementById('reset-code-input').value, document.getElementById('reset-password-input').value, document.getElementById('reset-password-input-repeat').value);">
                                        <input type="text" name="username" autocomplete="username" value="${escapeAuthHtml(resetFlow.email)}" hidden>
                                        <label for="reset-code-input">הקוד מהאימייל (8 ספרות):</label>
                                        ${codeBoxesHtml('reset-code-input')}
                                        <label for="reset-password-input">סיסמה חדשה (לפחות 8 תווים):</label>
                                        ${passwordFieldHtml('reset-password-input', 'בחר סיסמה', 'new-password', 'required minlength="8"')}
                                        <button type="button" class="auth-link" onclick="AuthSync.suggestPasswordInto('reset-password-input')">הצע לי סיסמה חזקה</button>
                                        ${repeatPasswordHtml('reset-password-input')}
                                        <div id="auth-form-message" role="status"></div>
                                        <button type="submit" class="btn btn-primary btn-block">שמור והתחבר</button>
                                    </form>
                                    <div class="auth-row">
                                        <button type="button" class="auth-link" onclick="AuthSync.resendResetCode()">שלח קוד חדש</button>
                                        <button type="button" class="auth-link" onclick="AuthSync.restartPasswordReset()">אימייל אחר</button>
                                    </div>
                                ` : `
                                    <p>הזן את האימייל שרשום בחשבון, ונשלח אליו קוד לבחירת סיסמה חדשה.</p>
                                    <form onsubmit="event.preventDefault(); AuthSync.requestResetCode(document.getElementById('reset-email-input').value);">
                                        <label for="reset-email-input">אימייל:</label>
                                        <input type="email" id="reset-email-input" name="email" class="form-input auth-field" autocomplete="email" dir="ltr" placeholder="your.name@gmail.com" value="${escapeAuthHtml((resetFlow && resetFlow.email) || '')}" required>
                                        <div id="auth-form-message" role="status"></div>
                                        <button type="submit" class="btn btn-primary btn-block">שלח לי קוד</button>
                                    </form>
                                    <p class="auth-hint">אין לך גישה לאימייל הזה? פנה לאדיר משה, והוא ייתן לך סיסמה זמנית.</p>
                                `}
                                <button type="button" class="btn btn-ghost btn-sm" onclick="AuthSync.renderAuthModal('login')">חזרה להתחברות</button>
                            </div>
                        ` : (!isRegister ? `
                            <form onsubmit="event.preventDefault(); const u = document.getElementById('auth-username-input').value; const p = document.getElementById('auth-password-input').value; AuthSync.loginWithPassword(u, p);">
                                <div class="form-group" style="margin-bottom: 12px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">שם משתמש או אימייל:</label>
                                    <input type="text" id="auth-username-input" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" class="form-input" style="width: 100%; padding: 8px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.9rem;" placeholder="שם משתמש או אימייל (למשל: יוסף כהן)" autofocus>
                                </div>
                                <div class="form-group" style="margin-bottom: 16px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">סיסמה:</label>
                                    ${passwordFieldHtml('auth-password-input', 'הזן סיסמה', 'current-password', 'required')}
                                </div>
                                <div style="margin: -8px 0 12px;"><button type="button" class="auth-link" onclick="AuthSync.renderAuthModal('reset_password')">שכחת סיסמה?</button></div>
                                <button type="submit" class="btn btn-primary btn-block" style="margin-bottom: 10px;">
                                    🚀 התחבר לחשבון
                                </button>
                                <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px dashed rgba(255,255,255,0.12);">
                                    <button type="button" class="btn btn-secondary btn-block auth-secondary-cta" id="btn-switch-to-register" onclick="AuthSync.closeAuthModal(); AuthSync.openOnboardingWizard();" style="border-color: rgba(56, 189, 248, 0.45); color: #7dd3fc;">
                                        <span>👤</span> <span>צור חשבון חדש (סטודנט חדש) ←</span>
                                    </button>
                                    <button type="button" class="btn btn-ghost btn-block auth-ghost-cta" onclick="AuthSync.closeAuthModal(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');">
                                        <span>👀</span> <span>נסה את המערכת כאורח (ללא התחברות) ←</span>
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
                                    ${passwordFieldHtml('reg-password-input', 'בחר סיסמה', 'new-password', 'required minlength="8"')}
                                </div>
                                <div class="form-group" style="margin-bottom: 10px;">
                                    <label style="display: block; font-size: 0.82rem; color: var(--text-muted); margin-bottom: 4px;">איזה סמסטר אתה מתחיל עכשיו?</label>
                                    <select id="reg-sem-select" class="form-select" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff;" onchange="AuthSync.onRegisterSemesterChanged(this.value)">
                                        <option value="1">סמסטר 1 (שנה א׳ - מתחיל מאפס)</option>
                                        <option value="2">סמסטר 2 (שנה א׳)</option>
                                        <option value="3">סמסטר 3 (שנה ב׳)</option>
                                        <option value="4">סמסטר 4 (שנה ב׳)</option>
                                        <option value="5">סמסטר 5 (שנה ג׳)</option>
                                        <option value="6">סמסטר 6 (שנה ג׳)</option>
                                        <option value="7">סמסטר 7 (שנה ד׳)</option>
                                        <option value="8">סמסטר 8 (שנה ד׳)</option>
                                    </select>
                                </div>

                                <!-- Dynamic Prior Courses Checklist for Students Starting > Semester 1 -->
                                <div id="reg-prior-courses-section" style="display: none;"></div>

                                <div class="form-group" style="margin-bottom: 14px;">
                                    <label style="display: block; font-size: 0.82rem; color: #f8fafc; font-weight: 600; margin-bottom: 4px;">כתובת אימייל (כל אימייל אישי או טכניוני):</label>
                                    <input type="email" id="reg-email-input" class="form-input" style="width: 100%; padding: 7px 10px; background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #fff; font-size: 0.82rem;" placeholder="your.name@gmail.com (או כל אימייל)" required>
                                </div>
                                <button type="submit" class="btn btn-primary btn-block">
                                    👤 צור חשבון והתחל בסיור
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
                    supabaseClient = window.supabase.createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
                    emailCodeClient = window.supabase.createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'semestero-reset-code' } });
                    console.log('[AuthSync] Supabase Cloud connected to:', url);
                    if (this.isLoggedIn()) {
                        const uid = this.getActiveUser().id;
                        if (getCloudToken(uid)) {
                            this.pullLatestStateFromCloud(false);
                            setTimeout(() => this.offerNewPassword(), 5000);
                        }
                        else if (uid !== QA_USER_ID && cloudProblem !== 'down' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
                            setTimeout(() => { if (!getCloudToken(uid) && this.getActiveUser().id === uid) noticeSessionEnded(uid); }, 1500); // signed in before v3.5.1
                        }
                    } else if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.listRestorableAccounts === 'function') {
                        setTimeout(() => this.checkOfflineBackupOffer(), 0);
                    }
                    this.setupResumeCloudPull();
                    return;
                } catch (e) {
                    console.warn('[AuthSync] Supabase client init error:', e);
                }
            }
            if (!this.isLoggedIn() && typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.listRestorableAccounts === 'function') {
                setTimeout(() => this.checkOfflineBackupOffer(), 0);
            }
        },

        // Flushes any queued or unsynced local changes immediately (when leaving/closing the app)
        flushPendingCloudSync() {
            if (!supabaseClient || !this.isLoggedIn() || isApplyingRemoteUpdate) return Promise.resolve();
            const user = this.getActiveUser();
            const uid = user && user.id;
            if (!uid || uid === 'guest') return Promise.resolve();
            const saved = readSavedLocalRecord(this.getUserStorageKey(uid));
            const hasTimer = Boolean(syncTimeout);
            if (syncTimeout) {
                clearTimeout(syncTimeout);
                syncTimeout = null;
            }
            pendingUploadFirstAt = 0;
            pendingUploadState = null;
            if (isSyncingToCloud) {
                if (hasTimer || (saved.hasData && hasUnsyncedChanges(uid, saved.state))) {
                    queuedSyncPending = true;
                    queuedSyncImmediate = true;
                }
                return Promise.resolve();
            }
            if (hasTimer || (saved.hasData && hasUnsyncedChanges(uid, saved.state))) {
                return this.syncToCloud();
            }
            return Promise.resolve();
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
                // Metadata-gated pull (~90B updated_at check unless remote changed)
                this.pullLatestStateFromCloud(false).then(() => {
                    if (typeof window.syncNativeAndroidWidgets === 'function') {
                        window.syncNativeAndroidWidgets();
                    }
                }).catch(() => {});
            };
            const flushPendingUpload = () => {
                this.flushPendingCloudSync();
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
                window.addEventListener('beforeunload', flushPendingUpload);
                window.addEventListener('online', () => {
                    triggerResumePull(false);
                    flushPendingUpload();
                });
            }
            // Checks every 5 minutes while visible whether another device saved. The answer is tiny unless something changed.
            if (!periodicSyncInterval && typeof setInterval === 'function') {
                periodicSyncInterval = setInterval(() => {
                    if (typeof document !== 'undefined' && document.hidden) return;
                    if (!supabaseClient || !this.isLoggedIn()) return;
                    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                    const minCheckGapMs = CLOUD_POLL_INTERVAL_MS - 5000;
                    if ((Date.now() - lastPullMetaCheckAt) < minCheckGapMs) return;
                    this.pullLatestStateFromCloud(false).catch(() => {});
                }, CLOUD_POLL_INTERVAL_MS);
                if (periodicSyncInterval && typeof periodicSyncInterval.unref === 'function') {
                    periodicSyncInterval.unref();
                }
            }
        },

        // Fetches the cloud copy if another device changed it, and merges it with this device
        async pullLatestStateFromCloud(force = false, options = {}) {
            if (!supabaseClient || !this.isLoggedIn()) return null;
            const user = this.getActiveUser();
            if (!user || !user.id || user.id === 'guest') return null;
            const uid = user.id;
            const key = this.getUserStorageKey(uid);

            try {
                lastPullMetaCheckAt = Date.now();
                const hadLocalData = readSavedLocalRecord(key).hasData;
                const lastSyncedAt = getCachedRemoteUpdatedAt(uid);
                const fetchRes = await fetchRemoteRowIfChanged(uid, Boolean(force || !hadLocalData));
                if (fetchRes.error) {
                    console.warn('[AuthSync] Cloud query notice:', fetchRes.error.message);
                    return null;
                }
                // Guard against logout/account switch while the download was in flight
                if (!isSameActiveUser(this, uid)) return null;

                // Re-read the newest saved local record right before merging (no await between this read and the write)
                const latestLocal = readSavedLocalRecord(key);
                const localRaw = latestLocal.raw;
                const localState = latestLocal.state;
                const hasLocalData = latestLocal.hasData;

                if (fetchRes.skippedUnchanged && hasLocalData) {
                    // Changes made before the app was closed/killed or while offline/cloud-down must still upload
                    if (hasUnsyncedChanges(uid, localState)) {
                        if (syncTimeout) {
                            clearTimeout(syncTimeout);
                            syncTimeout = null;
                        }
                        pendingUploadFirstAt = 0;
                        pendingUploadState = null;
                        if (isSyncingToCloud) {
                            queuedSyncPending = true;
                            queuedSyncImmediate = true;
                        } else {
                            await this.syncToCloud();
                        }
                    } else if (!syncTimeout && !lastUploadedCanonical && getSyncBase(uid)) {
                        lastUploadedStateJson = localRaw || JSON.stringify(localState);
                        lastUploadedCanonical = canonicalStateForDiff(localState);
                    }
                    return localState;
                }
                const data = fetchRes.row;

                if (data && data.updated_at) {
                    recordServerTimestampAnchor(data.updated_at);
                }

                if (data && data.state_json) {
                    let remoteState = sanitizeInboundState(data.state_json, uid);
                    if (uid === 'adir_moshe' && this.isAdirActive()) {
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
                    const scopedPhone = localStorage.getItem(getScopedPhoneKey(uid));
                    if (scopedPhone && (!remoteState.userProfile || !remoteState.userProfile.phone)) {
                        if (!remoteState.userProfile) remoteState.userProfile = {};
                        remoteState.userProfile.phone = scopedPhone;
                    }

                    // Always run non-destructive bidirectional merge between newest local and remote (even if localLastMod >= remoteLastMod)
                    const rawCanonicalBefore = canonicalStateForDiff(remoteState);
                    const cloudFields = stateFingerprints(remoteState);
                    const cloudUnchanged = Boolean(lastSyncedAt && data.updated_at && Date.parse(lastSyncedAt) === Date.parse(data.updated_at));
                    const finalState = mergeTwoCopies(localState, remoteState, { base: getSyncBase(uid), cloudUnchanged, localFirst: !force && localLastMod > 0 && remoteLastMod < localLastMod, otherWins: options.cloudWins });

                    // Sync Attendance bidirectionally if merged state carries it
                    if (finalState.attendance && window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') {
                        window.AttendanceHub.loadFromGameState(finalState.attendance);
                    }
                    // Sync Exam Readiness & Past Exams bidirectionally if merged state carries it
                    if (finalState.examPrep && window.ExamReadinessHub && typeof window.ExamReadinessHub.loadFromGameState === 'function') {
                        window.ExamReadinessHub.loadFromGameState(finalState.examPrep);
                    }

                    const hasLocalMergeUpdates = (canonicalStateForDiff(finalState) !== rawCanonicalBefore);
                    if (hasLocalMergeUpdates && !window._isInitialBootLoading) {
                        finalState.lastModified = Math.max(Date.now(), localLastMod + 1, remoteLastMod);
                    } else if (localLastMod > (Number(finalState.lastModified) || 0)) {
                        finalState.lastModified = Math.max(localLastMod + 1, remoteLastMod);
                    }
                    const mergedStateJson = JSON.stringify(finalState);

                    isApplyingRemoteUpdate = true;
                    try {
                        localStorage.setItem(key, mergedStateJson);
                        if (data && data.updated_at) {
                            setCachedRemoteUpdatedAt(uid, data.updated_at);
                        }
                        if (!hasLocalMergeUpdates) {
                            lastUploadedStateJson = mergedStateJson;
                            lastUploadedCanonical = canonicalStateForDiff(finalState);
                            if (syncTimeout) {
                                clearTimeout(syncTimeout);
                                syncTimeout = null;
                            }
                            pendingUploadFirstAt = 0;
                            pendingUploadState = null;
                        }
                        replaceWaitingUploadCopy(finalState);
                        saveSyncBaseFields(uid, cloudFields, hasLocalMergeUpdates ? -1 : finalState.lastModified);
                        this.showMergedState(uid, finalState, mergedStateJson);
                        console.log('[AuthSync] Pulled and merged remote state for:', user.name);
                    } catch (storeErr) {
                        console.warn('[AuthSync] Could not store downloaded cloud record locally:', storeErr);
                        this.warnSaveFailed();
                        return null;
                    } finally {
                        isApplyingRemoteUpdate = false;
                        if (pendingSyncAfterRemoteApply) {
                            const queued = pendingSyncAfterRemoteApply;
                            pendingSyncAfterRemoteApply = null;
                            this.triggerDebouncedCloudSync(queued === true ? undefined : queued);
                        }
                    }
                    // Write back merged state immediately whenever local contributed newer task/plan changes (avoiding boot echo-upload)
                    if (hasLocalMergeUpdates && !window._isInitialBootLoading) {
                        if (syncTimeout) {
                            clearTimeout(syncTimeout);
                            syncTimeout = null;
                        }
                        pendingUploadFirstAt = 0;
                        pendingUploadState = null;
                        if (isSyncingToCloud) {
                            queuedSyncPending = true;
                            queuedSyncImmediate = true;
                            queuedSyncState = finalState;
                        } else {
                            await this.syncToCloud();
                        }
                    }
                    return finalState;
                } else if (uid === 'adir_moshe' && this.isAdirActive()) {
                    // Upload initial local state to cloud if missing
                    this.syncToCloud();
                }
            } catch (e) {
                console.warn('[AuthSync] Exception in pullLatestStateFromCloud:', e);
            }
            return null;
        },

        // Shows a merged record that was just stored on this device
        showMergedState(uid, finalState, json) {
            if (uid === 'adir_moshe' && this.isAdirActive()) {
                localStorage.setItem(LEGACY_SAVE_KEY, json);
            }
            this.syncScopedIntegrationKeys(uid, finalState);
            if (window.setGlobalGameState) {
                window.setGlobalGameState(finalState);
            }
            if (finalState.degreePlan && Array.isArray(finalState.degreePlan)) {
                try {
                    if (window.DegreePlanner && typeof window.DegreePlanner.adoptPlanFromState === 'function') {
                        window.DegreePlanner.adoptPlanFromState(finalState.degreePlan, finalState.degreePlanUnassigned, { fromSync: true });
                    }
                } catch (e) {}
            }
            this.refreshAllAppViews();
            if (typeof window !== 'undefined' && window.AndroidBackup && typeof window.AndroidBackup.scheduleSave === 'function') {
                window.AndroidBackup.scheduleSave();
            }
        },

        // ---- Sync over the home Wi-Fi (wifi_sync.js) ----
        // This account's saved record, and a fingerprint of each of its fields
        getSavedCopy() {
            const uid = this.getActiveUser().id;
            let state = null;
            try {
                state = JSON.parse(localStorage.getItem(this.getUserStorageKey(uid)) || 'null');
                if (state) normalizeLegacySummerNine(state);
            } catch (e) {}
            return { uid, state };
        },
        normalizeLegacySummerNine,
        fingerprintsOf(state) { return stateFingerprints(state); },

        // Joins another device's copy of this account into this device. fields: fingerprints of what both devices last had in common, or null.
        // decided: { take, newer } by field, 'mine' or 'theirs' (wifi_history.js), or null. take: one side only has an older value, so the other is used as it is.
        // Returns the joined record, or null if it could not be used or stored.
        mergeCopyFromDevice(copy, fields, decided) {
            const { uid, state: localState } = this.getSavedCopy();
            if (!copy || typeof copy !== 'object' || !copy.courses || !Object.keys(copy.courses).length || isApplyingRemoteUpdate) return null;
            const other = sanitizeInboundState(JSON.parse(JSON.stringify(copy)), uid);
            const localTime = Number(localState && localState.lastModified) || 0, otherTime = Number(other.lastModified) || 0;
            // Showing a plan stamps it with the current time, so the stamp alone can't say who changed the plan. The fingerprints can.
            const plan = f => (f.degreePlan || '') + '|' + (f.degreePlanUnassigned || '');
            if (fields && localState) {
                const mine = plan(stateFingerprints(localState)), theirs = plan(stateFingerprints(other)), last = plan(fields);
                const latest = Math.max(Number(localState.degreePlanUpdatedAt) || 0, Number(other.degreePlanUpdatedAt) || 0);
                if (mine === last && theirs !== last) other.degreePlanUpdatedAt = latest + 1;
                else if (theirs === last && mine !== last) localState.degreePlanUpdatedAt = latest + 1;
            }
            const content = state => canonicalStateForDiff(Object.assign({}, state, { degreePlanUpdatedAt: 0 }));
            const before = content(localState);
            const joined = mergeTwoCopies(localState, other, { base: fields || decided ? { fields: fields || {}, newer: decided && decided.newer } : null, localFirst: localTime > otherTime });
            Object.entries((decided && decided.take) || {}).forEach(([k, side]) => {
                const value = (side === 'mine' ? localState : other)[k];
                if (value === undefined) delete joined[k]; else joined[k] = JSON.parse(JSON.stringify(value));
            });
            if (content(joined) === before) return localState;
            joined.lastModified = Math.max(Date.now(), localTime, otherTime);
            const json = JSON.stringify(joined);
            isApplyingRemoteUpdate = true;
            try {
                localStorage.setItem(this.getUserStorageKey(uid), json);
                this.showMergedState(uid, joined, json);
            } catch (e) {
                console.warn('[AuthSync] Could not store the copy from the other device:', e);
                return null;
            } finally {
                isApplyingRemoteUpdate = false;
                pendingSyncAfterRemoteApply = null; // the upload below covers it
            }
            if (this.isLoggedIn()) this.triggerDebouncedCloudSync(joined);
            return JSON.parse(json);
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
                const res = await this.pullLatestStateFromCloud(true, { cloudWins: true });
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

        // Debounced sync to Supabase Cloud with a 3-minute max-wait cap so continuous edits still upload
        triggerDebouncedCloudSync(state, delayMs = CLOUD_UPLOAD_DEBOUNCE_MS) {
            if (!supabaseClient || !this.isLoggedIn()) return;
            if (isApplyingRemoteUpdate) {
                pendingSyncAfterRemoteApply = state || true;
                return;
            }
            const now = Date.now();
            if (!pendingUploadFirstAt) pendingUploadFirstAt = now;
            const elapsed = Math.max(0, now - pendingUploadFirstAt);
            const remainingMaxWait = Math.max(0, CLOUD_UPLOAD_MAX_WAIT_MS - elapsed);
            const effectiveDelay = Math.min(delayMs, remainingMaxWait);
            pendingUploadState = state || null;
            clearTimeout(syncTimeout);
            syncTimeout = setTimeout(() => {
                syncTimeout = null;
                pendingUploadFirstAt = 0;
                pendingUploadState = null;
                this.syncToCloud();
            }, effectiveDelay);
        },

        // Force immediate sync to cloud with pull-before-push CRDT merge (eliminates PC/Tablet/Phone blind overwrites)
        async syncToCloud(stateToSync) {
            if (!this.isLoggedIn()) return;
            if (isApplyingRemoteUpdate) {
                pendingSyncAfterRemoteApply = stateToSync || true;
                return;
            }
            const user = this.getActiveUser();
            if (!user || !user.id || user.id === 'guest') return;
            const uid = user.id;
            const key = this.getUserStorageKey(uid);

            if (isSyncingToCloud) {
                queuedSyncPending = true;
                queuedSyncState = stateToSync || true;
                return;
            }

            let state = resolveLatestStateForUpload(uid, key, stateToSync);
            if (!state) return;

            if (syncTimeout) {
                clearTimeout(syncTimeout);
                syncTimeout = null;
            }
            pendingUploadFirstAt = 0;
            pendingUploadState = null;

            if (uid === 'adir_moshe') {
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

            packageRuntimeHubsIntoState(state);

            if (!supabaseClient) return;
            const initialStateJson = JSON.stringify(state);
            if (initialStateJson === lastUploadedStateJson) {
                return; // State identical to cloud copy, skip upload
            }
            const cloudToken = getCloudToken(uid);
            if (!cloudToken) return; // stays on this device until the user logs in again
            if (lastUploadedCanonical && canonicalStateForDiff(state) === lastUploadedCanonical) {
                setSyncBase(uid, state, state.lastModified);
                this.updateSyncStatus();
                return;
            }

            isSyncingToCloud = true;
            try {
                // Pull-before-push CRDT check (updated_at-gated to skip downloading unchanged payloads)
                let stateForUpload = state;
                try {
                    const lastSyncedAt = getCachedRemoteUpdatedAt(uid);
                    const preRes = await fetchRemoteRowIfChanged(uid, false);
                    if (!isSameActiveUser(this, uid)) return;

                    // Re-read newest saved local record right before merging (no await between this read and write)
                    const currentLocal = resolveLatestStateForUpload(uid, key, state);
                    if (!currentLocal) return;
                    packageRuntimeHubsIntoState(currentLocal);
                    const localBeforeMergeJson = JSON.stringify(currentLocal);
                    stateForUpload = currentLocal;

                    const remoteRow = (!preRes.skippedUnchanged && !preRes.error) ? preRes.row : null;
                    if (remoteRow && remoteRow.updated_at) {
                        recordServerTimestampAnchor(remoteRow.updated_at);
                    }
                    let wroteRemoteLocally = false;
                    let remoteStoredOk = true;
                    if (remoteRow && remoteRow.state_json) {
                        const remoteSanitized = sanitizeInboundState(remoteRow.state_json, uid);
                        const remoteJson = JSON.stringify(remoteSanitized);
                        if (remoteJson && remoteJson !== lastUploadedStateJson && remoteJson !== localBeforeMergeJson) {
                            const mergedLocal = JSON.parse(JSON.stringify(currentLocal));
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
                            mergedLocal.userTaskOverrides = mergeUserTaskOverrides(mergedLocal.userTaskOverrides, remoteSanitized.userTaskOverrides);
                            reconcileCompletedRegistryWithMergedCourses(mergedLocal.courses, mergedLocal.completedTaskRegistry);
                            mergeTimetableAndIntegrations(remoteSanitized, mergedLocal);
                            mergeCustomCalendarState(remoteSanitized, mergedLocal, mergedLocal);
                            const preBase = getSyncBase(uid);
                            mergeDegreePlanState(remoteSanitized, mergedLocal, mergedLocal, preBase && preBase.fields);
                            mergeStudyTrackingState(remoteSanitized, mergedLocal, mergedLocal);
                            const cloudUnchanged = Boolean(lastSyncedAt && Date.parse(lastSyncedAt) === Date.parse(remoteRow.updated_at));
                            mergeRemainingFields(currentLocal, remoteSanitized, mergedLocal, cloudUnchanged, preBase);
                            mergedLocal.lastModified = Math.max((Number(currentLocal.lastModified) || 0) + 1, Number(remoteSanitized.lastModified) || 0, Date.now());
                            stateForUpload = mergedLocal;
                            const mergedUploadJson = JSON.stringify(stateForUpload);
                            if (mergedUploadJson !== localBeforeMergeJson) {
                                wroteRemoteLocally = true;
                                remoteStoredOk = false;
                                isApplyingRemoteUpdate = true;
                                try {
                                    localStorage.setItem(key, mergedUploadJson);
                                    remoteStoredOk = true;
                                    setSyncBase(uid, remoteSanitized, -1);
                                    if (remoteRow && remoteRow.updated_at) {
                                        setCachedRemoteUpdatedAt(uid, remoteRow.updated_at);
                                    }
                                    replaceWaitingUploadCopy(mergedLocal);
                                    this.showMergedState(uid, mergedLocal, mergedUploadJson);
                                } finally {
                                    isApplyingRemoteUpdate = false;
                                }
                            } else {
                                setSyncBase(uid, remoteSanitized, -1);
                            }
                            if (canonicalStateForDiff(stateForUpload) === canonicalStateForDiff(remoteSanitized)) {
                                lastUploadedStateJson = JSON.stringify(stateForUpload);
                                lastUploadedCanonical = canonicalStateForDiff(stateForUpload);
                                setSyncBase(uid, stateForUpload, stateForUpload.lastModified);
                                return;
                            }
                        }
                    }
                    if (!wroteRemoteLocally && remoteStoredOk && remoteRow && remoteRow.updated_at) {
                        setCachedRemoteUpdatedAt(uid, remoteRow.updated_at);
                    }
                } catch (preErr) {
                    // Proceed with upload if pre-fetch is unavailable in mock/offline test
                }

                if (!isSameActiveUser(this, uid)) return;
                const stateJson = JSON.stringify(stateForUpload);
                const uploadedCanonical = canonicalStateForDiff(stateForUpload);
                if (stateJson === lastUploadedStateJson || (lastUploadedCanonical && uploadedCanonical === lastUploadedCanonical)) {
                    return;
                }

                const saved = await cloudRpc('sem_save', {
                    p_token: cloudToken,
                    p_state: stateForUpload,
                    p_base: getCachedRemoteUpdatedAt(uid) || null
                });
                if (!isSameActiveUser(this, uid)) return;

                if (saved.error === 'session') {
                    noticeSessionEnded(uid);
                } else if (saved.error) {
                    console.error('[AuthSync] Cloud sync error:', saved.error);
                } else if (saved.conflict) {
                    // Another device saved in between: clear base timestamp and retry with the newest saved record
                    setCachedRemoteUpdatedAt(uid, '');
                    if (saveConflictRetries < 3) {
                        saveConflictRetries += 1;
                        queuedSyncPending = true;
                        queuedSyncState = null;
                    }
                } else {
                    saveConflictRetries = 0;
                    lastUploadedStateJson = stateJson;
                    lastUploadedCanonical = uploadedCanonical;
                    setCachedRemoteUpdatedAt(uid, saved.updated_at);
                    setSyncBase(uid, stateForUpload, stateForUpload.lastModified);
                    recordServerTimestampAnchor(saved.updated_at);
                    // Ensure any edit made while sem_save was in flight is uploaded afterwards
                    const freshAfterSave = readSavedLocalRecord(key);
                    if (freshAfterSave.hasData && freshAfterSave.state.lastModified !== stateForUpload.lastModified) {
                        const freshPackaged = packageRuntimeHubsIntoState(JSON.parse(JSON.stringify(freshAfterSave.state)));
                        if (canonicalStateForDiff(freshPackaged) !== lastUploadedCanonical && !syncTimeout && !queuedSyncPending) {
                            queuedSyncPending = true;
                            queuedSyncState = null;
                        }
                    }
                    console.log('[AuthSync] Synced state to cloud for user:', user.name);
                }
            } catch (err) {
                console.error('[AuthSync] Network error during cloud sync:', err);
            } finally {
                isSyncingToCloud = false;
                this.updateSyncStatus();
                if ((queuedSyncPending || queuedSyncState) && isSameActiveUser(this, uid)) {
                    const runNow = queuedSyncImmediate;
                    queuedSyncPending = false;
                    queuedSyncImmediate = false;
                    queuedSyncState = null;
                    if (runNow) {
                        this.syncToCloud();
                    } else {
                        this.triggerDebouncedCloudSync(undefined, saveConflictRetries > 0 ? CLOUD_CONFLICT_RETRY_MS : CLOUD_UPLOAD_DEBOUNCE_MS);
                    }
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
        mergeCustomCalendarState,
        mergeUserTaskOverrides,
        mergeDegreePlanState,
        mergeStudyTrackingState,
        _mergeTwoCopies: mergeTwoCopies,
        getCloudToken: () => getCloudToken(window.AuthSync ? window.AuthSync.getActiveUser().id : ''),
        _canonicalStateForDiff: canonicalStateForDiff,
        nextSyncTimestamp: nextMonotonicSyncTs,
        _recordServerTimestampAnchor: recordServerTimestampAnchor
    };

    window.AuthSync = AuthSync;
    window.openConnectModal = function(service) {
        if (window.AuthSync && typeof window.AuthSync.openConnectModal === 'function') {
            window.AuthSync.openConnectModal(service);
        }
    };
})(window);

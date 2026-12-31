// Automatic backup and safe restore for the Android app (AutoBackup.java / AutoBackupStore.java).
// Mirrors only allowlisted non-secret student data and settings into filesDir/auto_backup/snapshot.json.
// Secrets, login tokens, password hashes, Wi-Fi pairing keys, own photo, and caches are never written or restored.
// Must load right after safe_storage.js, before accessibility.js and app.js read localStorage.
(function (global) {
    'use strict';

    const VERSION = 1;
    const MAX_BYTES = 20 * 1024 * 1024;
    const COMPACT_BYTES = 18 * 1024 * 1024;
    const SAVE_DEBOUNCE_MS = 1500;

    const KNOWN_AT_KEY = 'semestero_auto_backup_known_at';
    const RESTORED_AT_KEY = 'semestero_auto_backup_restored_at';
    const RESTORED_UID_PREFIX = 'semestero_auto_backup_restored_uid_';
    const SETTINGS_AT_KEY = 'semestero_local_settings_updated_at';
    const SYNC_BASE_PREFIX = 'ast_sync_base_v1_';
    const LEGACY_SAVE_KEY = 'academic_skill_tree_save';

    const SETTING_KEYS = [
        'theme',
        'semestero_a11y_prefs',
        'ast_ui_font_scale_v1',
        'semestero_show_office_hours',
        'semestero_swipe_vibration',
        'semestero_hw_strip_collapsed',
        'semestero_notion_focus_mode',
        'semestero_classification_collapsed',
        'semestero_classification_mechanics',
        'semestero_classification_electricity',
        'semestero_classification_math',
        'semestero_classification_english',
        'semestero_planner_english_level_v2',
        'semestero_physics_variant_physics1',
        'semestero_physics_variant_physics2',
        'semestero_planner_banner_collapsed',
        'semestero_planner_mobile_view',
        'ast_exam_runway_collapsed',
        'ast_timetable_view_mode',
        'ast_planned_moed_b_splits',
        'semestero_is_active_reservist',
        'semestero_miluim_days',
        'semestero_reservist_deduction_active',
        'semestero_tasks_filters_v1',
        'ast_onboarding_shown',
        'ast_whats_new_seen'
    ];
    const SETTING_KEY_SET = new Set(SETTING_KEYS);

    const EXTRA_KEY_SPECS = [
        { field: 'wishlist', prefix: 'ast_course_wishlist_v1_', guestOk: true },
        { field: 'recent', prefix: 'ast_recently_viewed_v1_', guestOk: true },
        { field: 'anchors', prefix: 'ast_timetable_user_anchors_', guestOk: true },
        { field: 'studyState', prefix: 'semestero_v340_study_state_', guestOk: true },
        { field: 'readerSpots', prefix: 'semestero_reader_spots_v1_', guestOk: true },
        { field: 'taskFilters', prefix: 'semestero_tasks_filters_v1_', guestOk: true },
        { field: 'phone', prefix: 'ast_user_phone_', guestOk: false },
        { field: 'cheeseforkUrl', prefix: 'ast_cheesefork_url_', guestOk: false },
        { field: 'moodleUrl', prefix: 'ast_moodle_calendar_url_', guestOk: false }
    ];

    const PROFILE_FIELDS = [
        'id', 'name', 'email', 'avatar', 'role', 'startingSemester', 'isInternationalStudent', 'phone'
    ];

    const FORBIDDEN_FIELDS = new Set([
        'account_password',
        'account_password_hash',
        'password',
        'passwordHash',
        'usageTelemetry',
        '__proto__',
        'constructor',
        'prototype'
    ]);

    const FORBIDDEN_MARKERS = [
        '"semestero_byok_ai_config"',
        '"ast_cloud_session_v1"',
        '"ast_device_auth_nonce_v3"',
        '"ast_auth_verified_v3"',
        '"semestero_wifi_pair"',
        '"semestero_wifi_host"',
        '"passwordHash"',
        '"account_password"',
        '"account_password_hash"',
        '"github_gist_token"',
        '"academic_skill_tree_github_token"',
        '"ast_supabase_config"'
    ];

    let store;
    try { store = global.localStorage; } catch (e) { store = null; }
    if (!store) return;

    const proto = typeof Storage !== 'undefined' ? Storage.prototype : null;
    const rawGet = proto ? proto.getItem : (k) => store.getItem(k);
    const rawSet = proto ? proto.setItem : (k, v) => store.setItem(k, v);
    const rawRemove = proto ? proto.removeItem : (k) => store.removeItem(k);

    const bridge = () => global.SemesteroWidgetBridge;
    const canPeek = () => Boolean(bridge() && typeof bridge().autoBackupSavedAt === 'function');
    const canRead = () => Boolean(bridge() && typeof bridge().autoBackupRead === 'function');
    const canWrite = () => Boolean(bridge() && typeof bridge().autoBackupWrite === 'function');
    const canClear = () => Boolean(bridge() && typeof bridge().autoBackupClear === 'function');

    const getRaw = (key) => { try { return rawGet.call(store, key); } catch (e) { return null; } };
    const setRaw = (key, value) => { try { rawSet.call(store, key, String(value)); } catch (e) {} };
    const removeRaw = (key) => { try { rawRemove.call(store, key); } catch (e) {} };

    let cachedSnapshot = null;
    let lastWrittenJson = '';
    let signedOutOverrides = Object.create(null);
    let saveTimer = null;
    let idleHandle = null;
    let restoring = false;
    let deferredGuestRestore = false;

    function byteLength(str) {
        if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
        return unescape(encodeURIComponent(str)).length;
    }

    function exceedsBytes(str, limit) {
        if (str.length * 3 <= limit) return false;
        return byteLength(str) > limit;
    }

    function containsForbiddenMarker(json) {
        if (typeof json !== 'string') return true;
        for (let i = 0; i < FORBIDDEN_MARKERS.length; i++) {
            if (json.indexOf(FORBIDDEN_MARKERS[i]) !== -1) return true;
        }
        return false;
    }

    function sanitizeReplacer(k, v) {
        if (k && FORBIDDEN_FIELDS.has(k)) return undefined;
        return v;
    }

    function sanitizeProfile(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const out = {};
        for (let i = 0; i < PROFILE_FIELDS.length; i++) {
            const f = PROFILE_FIELDS[i];
            if (raw[f] !== undefined && raw[f] !== null) out[f] = raw[f];
        }
        return Object.keys(out).length ? out : null;
    }

    function parseJson(raw) {
        if (!raw || typeof raw !== 'string') return null;
        try { return JSON.parse(raw); } catch (e) { return null; }
    }

    function parseSnapshot(raw) {
        if (!raw || typeof raw !== 'string') return null;
        if (exceedsBytes(raw, MAX_BYTES) || containsForbiddenMarker(raw)) return null;
        const parsed = parseJson(raw);
        if (!parsed || typeof parsed !== 'object' || parsed.version !== VERSION) return null;
        const settings = parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {};
        const values = settings.values && typeof settings.values === 'object' ? settings.values : {};
        const cleanValues = {};
        for (let i = 0; i < SETTING_KEYS.length; i++) {
            const k = SETTING_KEYS[i];
            if (typeof values[k] === 'string') cleanValues[k] = values[k];
        }
        const accounts = parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {};
        return {
            version: VERSION,
            savedAt: Number(parsed.savedAt) || 0,
            settings: {
                updatedAt: Number(settings.updatedAt) || 0,
                values: cleanValues
            },
            accounts: accounts
        };
    }

    function loadCachedSnapshot() {
        if (cachedSnapshot) return cachedSnapshot;
        if (!canRead()) return null;
        if (canPeek()) {
            let diskSavedAt = 0;
            try { diskSavedAt = Number(bridge().autoBackupSavedAt()) || 0; } catch (e) { return null; }
            if (diskSavedAt <= 0) return null;
        }
        try {
            cachedSnapshot = parseSnapshot(bridge().autoBackupRead());
        } catch (e) {
            cachedSnapshot = null;
        }
        return cachedSnapshot;
    }

    function emptySnapshot() {
        return {
            version: VERSION,
            savedAt: 0,
            settings: { updatedAt: 0, values: {} },
            accounts: {}
        };
    }

    function getActiveUid() {
        try {
            if (global.AuthSync && typeof global.AuthSync.getActiveUser === 'function') {
                const u = global.AuthSync.getActiveUser();
                if (u && u.id) return String(u.id);
            }
        } catch (e) {}
        return 'guest';
    }

    function getStateKeyForUid(uid) {
        try {
            if (global.AuthSync && typeof global.AuthSync.getUserStorageKey === 'function') {
                return global.AuthSync.getUserStorageKey(uid);
            }
        } catch (e) {}
        return uid === 'adir_moshe' ? LEGACY_SAVE_KEY : ('ast_user_state_' + uid);
    }

    function isExtraKey(key) {
        if (key.indexOf(SYNC_BASE_PREFIX) === 0) return true;
        for (let i = 0; i < EXTRA_KEY_SPECS.length; i++) {
            if (key.indexOf(EXTRA_KEY_SPECS[i].prefix) === 0) return true;
        }
        return false;
    }

    function hasCourses(state) {
        return Boolean(state && typeof state === 'object' && state.courses && typeof state.courses === 'object' && Object.keys(state.courses).length > 0);
    }

    function getLocalSettingsUpdatedAt() {
        return Number(getRaw(SETTINGS_AT_KEY) || 0) || 0;
    }

    function writeAccountExtras(uid, extras) {
        if (!extras || typeof extras !== 'object') return;
        for (let i = 0; i < EXTRA_KEY_SPECS.length; i++) {
            const spec = EXTRA_KEY_SPECS[i];
            if (uid === 'guest' && !spec.guestOk) continue;
            const val = extras[spec.field];
            if (typeof val !== 'string') continue;
            const key = spec.prefix + uid;
            if (getRaw(key) === null) setRaw(key, val);
        }
    }

    function readAccountExtras(uid) {
        const extras = {};
        for (let i = 0; i < EXTRA_KEY_SPECS.length; i++) {
            const spec = EXTRA_KEY_SPECS[i];
            if (uid === 'guest' && !spec.guestOk) continue;
            const val = getRaw(spec.prefix + uid);
            if (typeof val === 'string') extras[spec.field] = val;
        }
        return extras;
    }

    function restoreSettingsFromSnapshot(snapshot) {
        if (!snapshot || !snapshot.settings) return false;
        const lastRestoredAt = Number(getRaw(RESTORED_AT_KEY) || 0) || 0;
        if (snapshot.savedAt <= lastRestoredAt) return false;
        const backupSettingsAt = Number(snapshot.settings.updatedAt) || 0;
        const localSettingsAt = getLocalSettingsUpdatedAt();
        const values = snapshot.settings.values || {};
        let restoredAny = false;
        restoring = true;
        try {
            for (let i = 0; i < SETTING_KEYS.length; i++) {
                const key = SETTING_KEYS[i];
                if (typeof values[key] !== 'string') continue;
                const localVal = getRaw(key);
                if (localVal === null || backupSettingsAt > localSettingsAt) {
                    if (localVal !== values[key]) {
                        setRaw(key, values[key]);
                        restoredAny = true;
                    }
                }
            }
            if (restoredAny && backupSettingsAt > localSettingsAt) {
                setRaw(SETTINGS_AT_KEY, String(backupSettingsAt));
            }
        } finally {
            restoring = false;
        }
        return restoredAny;
    }

    function cloneAccountsShallow(accounts) {
        const out = {};
        if (!accounts || typeof accounts !== 'object') return out;
        const ids = Object.keys(accounts);
        for (let i = 0; i < ids.length; i++) {
            const k = ids[i];
            const v = accounts[k];
            out[k] = (v && typeof v === 'object') ? Object.assign({}, v) : v;
        }
        return out;
    }

    function hasLocalAccountData(uid) {
        const cleanUid = String(uid || '').trim();
        if (!cleanUid || cleanUid === 'guest') return false;
        return hasCourses(parseJson(getRaw(getStateKeyForUid(cleanUid))));
    }

    function isAccountSignedOut(uid) {
        const cleanUid = String(uid || '').trim();
        if (!cleanUid || cleanUid === 'guest') return false;
        if (Object.prototype.hasOwnProperty.call(signedOutOverrides, cleanUid)) {
            return Boolean(signedOutOverrides[cleanUid]);
        }
        const snapshot = loadCachedSnapshot();
        if (!snapshot || !snapshot.accounts) return false;
        const acct = snapshot.accounts[cleanUid];
        return Boolean(acct && acct.signedOut === true);
    }

    function listRestorableAccounts() {
        const snapshot = loadCachedSnapshot();
        if (!snapshot || !snapshot.accounts) return [];
        const out = [];
        const ids = Object.keys(snapshot.accounts);
        for (let i = 0; i < ids.length; i++) {
            const uid = ids[i];
            if (!uid || uid === 'guest') continue;
            if (isAccountSignedOut(uid)) continue;
            if (hasLocalAccountData(uid)) continue;
            const acct = snapshot.accounts[uid];
            if (!acct || typeof acct !== 'object' || !hasCourses(acct.state)) continue;
            const profile = sanitizeProfile(acct.profile);
            const name = (profile && profile.name)
                || (acct.state && typeof acct.state.student_name === 'string' && acct.state.student_name.trim())
                || (uid === 'adir_moshe' ? 'אדיר משה' : uid);
            const email = (profile && typeof profile.email === 'string') ? profile.email : '';
            const savedAt = Number(acct.savedAt) || Number(acct.state.lastModified) || 0;
            out.push({ uid, name, email, savedAt });
        }
        out.sort((a, b) => b.savedAt - a.savedAt);
        return out;
    }

    function restoreAccount(uid) {
        if (!uid) return false;
        const snapshot = loadCachedSnapshot();
        if (!snapshot || !snapshot.accounts) return false;
        const acct = snapshot.accounts[uid];
        if (!acct || typeof acct !== 'object' || !hasCourses(acct.state)) return false;

        const backupSavedAt = Number(acct.savedAt) || Number(acct.state.lastModified) || 0;
        const markerKey = RESTORED_UID_PREFIX + uid;
        const lastRestoredUid = Number(getRaw(markerKey) || 0) || 0;
        if (backupSavedAt <= lastRestoredUid) return false;

        const stateKey = getStateKeyForUid(uid);
        const localRaw = getRaw(stateKey);
        const localState = parseJson(localRaw);
        const cleanBackupJson = JSON.stringify(acct.state, sanitizeReplacer);
        const backupState = parseJson(cleanBackupJson);
        if (!hasCourses(backupState)) return false;

        let changed = false;
        restoring = true;
        try {
            if (!hasCourses(localState)) {
                setRaw(stateKey, cleanBackupJson);
                changed = true;
            } else {
                const localLastMod = Number(localState.lastModified) || 0;
                if (localLastMod < backupSavedAt) {
                    const mergeFn = global.AuthSync && typeof global.AuthSync._mergeTwoCopies === 'function'
                        ? global.AuthSync._mergeTwoCopies
                        : null;
                    if (!mergeFn) {
                        if (uid === 'guest') deferredGuestRestore = true;
                        return false;
                    }
                    const merged = mergeFn(localState, backupState, { localFirst: false });
                    if (merged && hasCourses(merged)) {
                        merged.lastModified = Math.max(backupSavedAt, localLastMod);
                        setRaw(stateKey, JSON.stringify(merged, sanitizeReplacer));
                        changed = true;
                    }
                }
            }

            if (uid !== 'adir_moshe' && acct.profile && getRaw('ast_profile_' + uid) === null) {
                const cleanProfile = sanitizeProfile(acct.profile);
                if (cleanProfile) setRaw('ast_profile_' + uid, JSON.stringify(cleanProfile));
            }
            if (acct.extras) writeAccountExtras(uid, acct.extras);
            if (uid !== 'guest' && acct.syncBase && typeof acct.syncBase === 'string' && getRaw(SYNC_BASE_PREFIX + uid) === null) {
                const parsedBase = parseJson(acct.syncBase);
                if (parsedBase && typeof parsedBase === 'object') {
                    setRaw(SYNC_BASE_PREFIX + uid, JSON.stringify(parsedBase, sanitizeReplacer));
                }
            }
            setRaw(markerKey, String(backupSavedAt));
            if (uid === 'guest') deferredGuestRestore = false;
        } finally {
            restoring = false;
        }
        return changed;
    }

    function restoreOnBoot() {
        if (!canRead()) return;
        // Fast path: peek only the first 96 bytes on normal launches when nothing new is on disk
        if (canPeek()) {
            let diskSavedAt = 0;
            try { diskSavedAt = Number(bridge().autoBackupSavedAt()) || 0; } catch (e) { return; }
            const knownAt = Number(getRaw(KNOWN_AT_KEY) || 0) || 0;
            if (diskSavedAt <= 0 || diskSavedAt <= knownAt) return;
        }
        let raw = '';
        try { raw = bridge().autoBackupRead(); } catch (e) { return; }
        const snapshot = parseSnapshot(raw);
        if (!snapshot) return;
        cachedSnapshot = snapshot;

        restoreSettingsFromSnapshot(snapshot);
        if (snapshot.accounts && snapshot.accounts.guest) {
            restoreAccount('guest');
        }
        restoring = true;
        try {
            if (!deferredGuestRestore && snapshot.savedAt > (Number(getRaw(RESTORED_AT_KEY) || 0) || 0)) {
                setRaw(RESTORED_AT_KEY, String(snapshot.savedAt));
            }
            if (!deferredGuestRestore && snapshot.savedAt > 0) {
                setRaw(KNOWN_AT_KEY, String(snapshot.savedAt));
            }
        } finally {
            restoring = false;
        }
    }

    function buildAccountEntry(uid, existing) {
        const stateKey = getStateKeyForUid(uid);
        const state = parseJson(getRaw(stateKey));
        if (!hasCourses(state)) return existing || null;
        const localLastMod = Number(state.lastModified) || 0;
        const existingSavedAt = existing ? (Number(existing.savedAt) || 0) : 0;

        // Never replace an existing backed-up state with an untouched template or older state
        if (existingSavedAt > 0 && (localLastMod === 0 || localLastMod < existingSavedAt)) {
            return existing;
        }

        const entry = {
            savedAt: localLastMod || Date.now(),
            state: state,
            extras: readAccountExtras(uid)
        };
        if (existing && existing.signedOut === true) {
            entry.signedOut = true;
        }
        if (uid !== 'adir_moshe') {
            const prof = sanitizeProfile(parseJson(getRaw('ast_profile_' + uid)));
            if (prof) entry.profile = prof;
        }
        if (uid !== 'guest') {
            const baseRaw = getRaw(SYNC_BASE_PREFIX + uid);
            const parsedBase = parseJson(baseRaw);
            if (parsedBase && typeof parsedBase === 'object') {
                entry.syncBase = JSON.stringify(parsedBase, sanitizeReplacer);
            }
        }
        return entry;
    }

    function buildSnapshot(uid) {
        const existing = loadCachedSnapshot();
        const base = existing
            ? {
                version: VERSION,
                savedAt: Number(existing.savedAt) || 0,
                settings: {
                    updatedAt: Number(existing.settings && existing.settings.updatedAt) || 0,
                    values: Object.assign({}, (existing.settings && existing.settings.values) || {})
                },
                accounts: cloneAccountsShallow(existing.accounts)
            }
            : emptySnapshot();

        const localSettingsAt = getLocalSettingsUpdatedAt();
        let settingsChanged = false;
        for (let i = 0; i < SETTING_KEYS.length; i++) {
            const key = SETTING_KEYS[i];
            const val = getRaw(key);
            if (typeof val === 'string') {
                if (base.settings.values[key] !== val) {
                    base.settings.values[key] = val;
                    settingsChanged = true;
                }
            } else if (Object.prototype.hasOwnProperty.call(base.settings.values, key)) {
                delete base.settings.values[key];
                settingsChanged = true;
            }
        }
        if (settingsChanged || localSettingsAt > base.settings.updatedAt) {
            base.settings.updatedAt = Math.max(localSettingsAt, base.settings.updatedAt, settingsChanged && !localSettingsAt ? Date.now() : 0);
        }

        if (!global._isInitialBootLoading && uid) {
            const updatedAcct = buildAccountEntry(uid, base.accounts[uid]);
            if (updatedAcct) base.accounts[uid] = updatedAcct;
        }

        let signedOutChanged = false;
        const overrideIds = Object.keys(signedOutOverrides);
        for (let i = 0; i < overrideIds.length; i++) {
            const oUid = overrideIds[i];
            if (!oUid || oUid === 'guest') continue;
            const wantSignedOut = Boolean(signedOutOverrides[oUid]);
            if (!base.accounts[oUid] && !global._isInitialBootLoading) {
                const builtAcct = buildAccountEntry(oUid, null);
                if (builtAcct) base.accounts[oUid] = builtAcct;
            }
            const targetAcct = base.accounts[oUid];
            if (!targetAcct || typeof targetAcct !== 'object') continue;
            if (wantSignedOut) {
                if (targetAcct.signedOut !== true) {
                    targetAcct.signedOut = true;
                    signedOutChanged = true;
                }
            } else if (targetAcct.signedOut === true) {
                delete targetAcct.signedOut;
                signedOutChanged = true;
            }
        }

        let maxAccountAt = 0;
        const acctIds = Object.keys(base.accounts);
        for (let i = 0; i < acctIds.length; i++) {
            const t = Number(base.accounts[acctIds[i]] && base.accounts[acctIds[i]].savedAt) || 0;
            if (t > maxAccountAt) maxAccountAt = t;
        }
        base.savedAt = Math.max(
            base.savedAt,
            base.settings.updatedAt,
            maxAccountAt,
            signedOutChanged ? Math.max(Date.now(), base.savedAt + 1) : 0
        );

        let json = JSON.stringify(base, sanitizeReplacer);
        if (exceedsBytes(json, COMPACT_BYTES) && base.accounts) {
            for (let i = 0; i < acctIds.length; i++) {
                const a = base.accounts[acctIds[i]];
                if (a && a.state && Array.isArray(a.state.revisions)) {
                    a.state = Object.assign({}, a.state, { revisions: [] });
                }
            }
            json = JSON.stringify(base, sanitizeReplacer);
        }
        if (exceedsBytes(json, MAX_BYTES) || containsForbiddenMarker(json)) {
            console.warn('[AndroidBackup] Snapshot rejected (size or secret guard).');
            return null;
        }
        return { snapshot: base, json };
    }

    function cancelPendingSave() {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        if (idleHandle && typeof global.cancelIdleCallback === 'function') {
            global.cancelIdleCallback(idleHandle);
            idleHandle = null;
        }
    }

    function saveNow(targetUid) {
        cancelPendingSave();
        if (!canWrite() || restoring) return false;
        const uid = targetUid || getActiveUid();
        const built = buildSnapshot(uid);
        if (!built) return false;
        if (built.json === lastWrittenJson) return false;
        try {
            const wrote = Boolean(bridge().autoBackupWrite(built.json));
            if (!wrote) return false;
            cachedSnapshot = built.snapshot;
            lastWrittenJson = built.json;
            signedOutOverrides = Object.create(null);
            restoring = true;
            try { setRaw(KNOWN_AT_KEY, String(built.snapshot.savedAt)); } finally { restoring = false; }
            return true;
        } catch (e) {
            console.warn('[AndroidBackup] Failed to write snapshot:', e && e.message);
            return false;
        }
    }

    function markSignedOut(uid) {
        const cleanUid = String(uid || '').trim();
        if (!cleanUid || cleanUid === 'guest') return false;
        signedOutOverrides[cleanUid] = true;
        return saveNow(cleanUid);
    }

    function clearSignedOut(uid) {
        const cleanUid = String(uid || '').trim();
        if (!cleanUid || cleanUid === 'guest') return false;
        if (!isAccountSignedOut(cleanUid) && !Object.prototype.hasOwnProperty.call(signedOutOverrides, cleanUid)) {
            return false;
        }
        signedOutOverrides[cleanUid] = false;
        return saveNow(cleanUid);
    }

    function scheduleSave() {
        if (!canWrite() || restoring) return;
        cancelPendingSave();
        saveTimer = setTimeout(() => {
            saveTimer = null;
            if (typeof global.requestIdleCallback === 'function') {
                idleHandle = global.requestIdleCallback(() => {
                    idleHandle = null;
                    saveNow();
                }, { timeout: 2500 });
            } else {
                saveNow();
            }
        }, SAVE_DEBOUNCE_MS);
    }

    function clearBackup() {
        cancelPendingSave();
        cachedSnapshot = null;
        lastWrittenJson = '';
        signedOutOverrides = Object.create(null);
        deferredGuestRestore = false;
        if (canClear()) {
            try { bridge().autoBackupClear(); } catch (e) {}
        }
    }

    function hookStorage() {
        if (!proto || proto.__androidBackupHooked) return;
        const prevSet = proto.setItem;
        const prevRemove = proto.removeItem;
        const prevClear = proto.clear;

        proto.setItem = function (key, value) {
            if (this !== store || restoring) return prevSet.call(this, key, value);
            const k = String(key);
            const v = String(value);
            const old = getRaw(k);
            prevSet.call(this, k, v);
            if (old !== v) {
                if (SETTING_KEY_SET.has(k)) {
                    setRaw(SETTINGS_AT_KEY, String(Date.now()));
                    scheduleSave();
                } else if (isExtraKey(k)) {
                    scheduleSave();
                }
            }
        };

        proto.removeItem = function (key) {
            if (this !== store || restoring) return prevRemove.call(this, key);
            const k = String(key);
            const old = getRaw(k);
            prevRemove.call(this, k);
            if (old !== null) {
                if (SETTING_KEY_SET.has(k)) {
                    setRaw(SETTINGS_AT_KEY, String(Date.now()));
                    scheduleSave();
                } else if (isExtraKey(k)) {
                    scheduleSave();
                }
            }
        };

        proto.clear = function () {
            if (this !== store || restoring) return prevClear.call(this);
            clearBackup();
            return prevClear.call(this);
        };

        proto.__androidBackupHooked = true;
    }

    // 1. Restore settings & guest state before app scripts read localStorage
    restoreOnBoot();

    // 2. Watch setting/extra changes and full clears only when Android Auto Backup bridge exists
    if (canRead() || canWrite() || canClear()) {
        hookStorage();
    }

    // 3. Flush pending backup when backgrounded or closing
    if (global.document && typeof global.document.addEventListener === 'function') {
        global.document.addEventListener('visibilitychange', () => {
            if (global.document.hidden && (saveTimer || idleHandle)) saveNow();
        });
    }
    if (typeof global.addEventListener === 'function') {
        global.addEventListener('pagehide', () => {
            if (saveTimer || idleHandle) saveNow();
        });
    }

    global.AndroidBackup = {
        SETTING_KEYS: SETTING_KEYS.slice(),
        EXTRA_KEY_SPECS: EXTRA_KEY_SPECS.slice(),
        listRestorableAccounts,
        isAccountSignedOut,
        hasLocalAccountData,
        markSignedOut,
        clearSignedOut,
        restoreAccount,
        saveNow,
        scheduleSave,
        clear: clearBackup,
        _buildSnapshot: buildSnapshot,
        _parseSnapshot: parseSnapshot
    };
})(typeof window !== 'undefined' ? window : globalThis);

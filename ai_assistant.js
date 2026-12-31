/**
 * Semestero ME v3.4.0 — Client-Side Multi-Provider BYOK AI Suite
 * 100% browser-local API key (localStorage). Never sent to Semestero servers.
 * Strictly preserves existing user data, grades, and completed/active semesters.
 */
(function (global) {
    'use strict';

    const AI_CONFIG_KEY = 'semestero_byok_ai_config';
    const AI_BACKUP_PREFIX = 'semestero_v340_pre_ai_plan_backup_';

    const DEFAULT_MODELS = {
        gemini: 'gemini-3.8-flash',
        openai: 'gpt-6.2-sol',
        anthropic: 'claude-sonnet-5-5'
    };

    const PROVIDER_PRESET_MODELS = {
        gemini: [
            { id: 'gemini-3.8-flash', label: '✨ Gemini 3.8 Flash (פעיל — מהיר וחינמי)' },
            { id: 'gemini-helium', label: '⚡ Gemini Helium (חינמי)' },
            { id: 'gemini-4-hydrogen', label: '🔬 Gemini 4 Hydrogen (חינמי)' },
            { id: 'gemini-4-carbon', label: '🧠 Gemini 4 Carbon (חשיבה מתקדמת, בתשלום)' }
        ],
        openai: [
            { id: 'gpt-6.2-sol', label: '✨ GPT-6.2 Sol (מומלץ — מאוזן ומהיר)' },
            { id: 'gpt-6.3-astra', label: '🧠 GPT-6.3 Astra (חשיבה מעמיקה)' },
            { id: 'gpt-6.1-terra', label: '⚡ GPT-6.1 Terra' },
            { id: 'gpt-6-luna', label: '💡 GPT-6 Luna (מהיר וחסכוני)' }
        ],
        anthropic: [
            { id: 'claude-sonnet-5-5', label: '✨ Claude Sonnet 5.5 (מומלץ — מהיר וחכם)' },
            { id: 'claude-opus-5-5', label: '🧠 Claude Opus 5.5 (תכנון מעמיק)' },
            { id: 'claude-fable-5-2', label: '🔬 Claude Fable 5.2 (Reasoning)' },
            { id: 'claude-haiku-5-5', label: '⚡ Claude Haiku 5.5 (מהיר וחסכוני)' }
        ]
    };

// Models that Google shut down, or that it now answers with another model (checked 2026-12-28, https://ai.google.dev/gemini-api/docs/deprecations)
    const RETIRED_GEMINI_RX = /^gemini-(?:1\.|2\.|3\.0\b|3-|3\.[57]-flash$|3\.8-pro|4-argon|4-helium)/i;

    const _providerModelsCache = new Map();

    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const getUid = () => {
        try {
            const u = global.AuthSync && typeof global.AuthSync.getActiveUser === 'function' ? global.AuthSync.getActiveUser() : null;
            return (u && u.id) ? String(u.id) : 'guest';
        } catch (_) {
            return 'guest';
        }
    };

    const notify = (msg, type = 'info') => {
        if (typeof global.showToastNotification === 'function') global.showToastNotification(msg, type);
        else if (typeof global.showHudToast === 'function') global.showHudToast(msg, type);
    };

    // A key copied from a chat or a PDF can bring marks that nobody sees (direction marks, line breaks) or quotes. No key has them.
    const cleanKey = (key) => String(key || '').replace(/[\s"'`\u00ad\u05f3\u05f4\u200b-\u200f\u2018-\u201f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');

    function loadConfig() {
        try {
            const raw = localStorage.getItem(AI_CONFIG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    const provider = ['gemini', 'openai', 'anthropic'].includes(parsed.provider) ? parsed.provider : 'gemini';
                    let model = String(parsed.model || '').trim();
                    // Auto-upgrade retired/deprecated Gemini models so existing users never hit 404 or stale routing
                    if (provider === 'gemini' && RETIRED_GEMINI_RX.test(model)) {
                        model = '';
                    }
                    return {
                        provider,
                        apiKey: cleanKey(parsed.apiKey),
                        model
                    };
                }
            }
        } catch (_) {}
        return { provider: 'gemini', apiKey: '', model: '' };
    }

    // `at` says when the key was last changed, for the sync between devices. A removed key leaves only its time.
    const readStored = () => { try { return JSON.parse(localStorage.getItem(AI_CONFIG_KEY)) || {}; } catch (_) { return {}; } };
    const changedAt = (stored) => Number(stored.at) || (stored.apiKey ? 1 : 0); // 1: a key from an older version, its age is unknown
    const cleanConfig = (cfg) => ({
        provider: ['gemini', 'openai', 'anthropic'].includes(cfg.provider) ? cfg.provider : 'gemini',
        apiKey: cleanKey(cfg.apiKey),
        model: String(cfg.model || '').trim()
    });

    // The Wi-Fi sync (wifi_sync.js) passes the key between approved devices, encrypted. The key is not part of the saved record,
    // because that one also goes to Supabase and to backup files, and it is never sent to a watch.
    function keyForDevices() {
        const stored = readStored();
        const at = changedAt(stored);
        if (!at) return null;
        return stored.apiKey ? { ...cleanConfig(stored), at } : { at };
    }
    // The last change wins, also when it was a removal. On a tie (two keys from older versions) the device that asked takes the answer
    // and counts it as newer, so that three devices end with the same key. Returns whether something changed here.
    function takeKeyFromDevice(given, isAnswer = false) {
        const at = given && Number(given.at);
        if (!(at > 0 && at < 1e15) || String(given.apiKey || '').length > 1000 || String(given.model || '').length > 200) return false;
        const stored = readStored(), tie = at === changedAt(stored);
        const clean = cleanConfig(given);
        const same = clean.apiKey === (stored.apiKey || '') && (!clean.apiKey || clean.provider === stored.provider);
        if (at < changedAt(stored) || (tie && (same || !isAnswer))) return false;
        try { localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(clean.apiKey ? { ...clean, at: at + (tie ? 1 : 0) } : { at: at + (tie ? 1 : 0) })); } catch (_) { return false; }
        syncConnectedClass();
        refreshAllSetupWidgets();
        return !same;
    }

    function saveConfig(cfg) {
        const clean = cleanConfig(cfg);
        const before = readStored();
        const sameKey = clean.apiKey === (before.apiKey || '') && (!clean.apiKey || clean.provider === before.provider); // another model is not another key
        const at = sameKey ? changedAt(before) : Math.max(Date.now(), changedAt(before) + 1);
        let stored = true;
        try {
            if (at) localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(clean.apiKey ? { ...clean, at } : { at }));
        } catch (_) { stored = false; }
        if (stored && !sameKey && global.WifiSync && global.WifiSync.changed) global.WifiSync.changed(true);
        syncConnectedClass();
        refreshAllSetupWidgets();
        try {
            const countBadge = document.getElementById('integrations-hub-count-badge');
            if (countBadge) {
                const gs = global.gameState || {};
                const hasCf = !!(localStorage.getItem('ast_cheesefork_url') || (gs.userProfile && gs.userProfile.cheeseforkUrl));
                const hasMoodle = !!((global.MoodleSync && global.MoodleSync.config && global.MoodleSync.config.url) || localStorage.getItem('ast_moodle_calendar_url'));
                const hasPhone = !!((gs.userProfile && gs.userProfile.phone) || (global.AuthSync && global.AuthSync.getActiveUser && global.AuthSync.getActiveUser().phone));
                const cnt = (hasCf ? 1 : 0) + (hasMoodle ? 1 : 0) + (hasPhone ? 1 : 0) + 1 + (clean.apiKey ? 1 : 0);
                countBadge.innerText = `${cnt}/5 מחוברים`;
            }
        } catch (_) {}
        return stored;
    }

    function hasKey() {
        return Boolean(loadConfig().apiKey);
    }

    function syncConnectedClass() {
        if (document.body) {
            document.body.classList.toggle('v340-ai-connected', hasKey());
            try { global.dispatchEvent(new CustomEvent('semestero-ai-config')); } catch (_) {}
        }
    }

    // The Android app's own network layer has no time limit and can't be stopped, so the wait itself ends
    const inTime = (promise, ms) => {
        let timer;
        return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('ה-AI לא ענה בזמן.'), { late: true })), ms); })]).finally(() => clearTimeout(timer));
    };
    const quickFetch = (...a) => inTime(fetch(...a), 10000); // for short questions: is the key good, which models are there
    const MODEL_CHECK_MS = 12000;
    const askTool = (question) => inTime(callAI(question), 180000); // the windows of the tools have no stop button
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const NON_TEXT_MODEL_RX = /image|imagen|banana|veo|video|genie|sora|tts|speech|audio|voice|realtime|live|omni|lyria|music|embedding|embed|rerank|aqa|bison|gecko|vision|robotics|computer-use|learnlm|med-|gemma|shield/i;
    const TEST_VERSION_RX = /-exp\b|-experimental\b|-\d{4}-\d{2}-\d{2}|-\d{3}$|-8b\b|-preview\b/i;
    // Only paid keys can use these, so the app never moves to them by itself. The student can still choose them.
    const PAID_GEMINI_RX = /^gemini-.*(?:carbon|neon|pro\b)/i;
    const KNOWN_GEMINI = ['gemini-3.8-flash', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    const HOUR = 3600000;

    // ---------------- Which Gemini models work with this key ----------------
    // Kept on the device: the list Google gives for the key (for a day), and the models that failed (until they may work again).
    const GEMINI_MODELS_KEY = 'semestero_ai_gemini_models_v1';
    const keyMark = (key) => { let h = 5381; for (const c of String(key)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
    function geminiMemory(apiKey) {
        const mark = keyMark(apiKey);
        try {
            const m = JSON.parse(localStorage.getItem(GEMINI_MODELS_KEY) || 'null');
            if (m && m.mark === mark) return { mark, at: Number(m.at) || 0, models: Array.isArray(m.models) ? m.models : [], off: m.off && typeof m.off === 'object' ? m.off : {} };
        } catch (_) {}
        return { mark, at: 0, models: [], off: {} };
    }
    function keepGeminiMemory(memory) {
        try { localStorage.setItem(GEMINI_MODELS_KEY, JSON.stringify(memory)); } catch (_) {}
    }
    function setGeminiOff(apiKey, model, off) {
        const memory = geminiMemory(apiKey);
        if (off) memory.off[model] = off;
        else if (memory.off[model]) delete memory.off[model];
        else return;
        keepGeminiMemory(memory);
    }
    // The free daily quota starts again at midnight in California
    function nextQuotaDay() {
        const now = {};
        new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
            .formatToParts(new Date()).forEach((p) => { now[p.type] = Number(p.value); });
        return Date.now() + 24 * HOUR - (now.hour * 3600 + now.minute * 60 + now.second) * 1000;
    }
    /** How long a model that failed is left alone: { until, why }, or null when the failure is not about the model. */
    function geminiFailure(status, body) {
        const why = String(body || '');
        if (status === 404) return { until: Date.now() + 7 * 24 * HOUR, why: 'gone' };
        if (status === 403 && !/api[_ ]?key|has not been used|SERVICE_DISABLED|location/i.test(why)) return { until: Date.now() + 7 * 24 * HOUR, why: 'gone' };
        if (status === 429) {
            if (/limit:\s*0\b|"quotaValue":\s*"0"/i.test(why)) return { until: Date.now() + 7 * 24 * HOUR, why: 'gone' }; // not part of this key's plan
            if (/PerDay/i.test(why)) return { until: nextQuotaDay(), why: 'day' };
            const wait = Number((/"retryDelay":\s*"(\d+)/.exec(why) || [])[1]) || 60;
            return { until: Date.now() + Math.min(wait, 3600) * 1000, why: 'busy' };
        }
        if (status >= 500) return { until: Date.now() + 2 * 60000, why: 'busy' };
        return null;
    }

    function readGeminiList(data) {
        const rank = (id) => { const i = KNOWN_GEMINI.indexOf(id); return PAID_GEMINI_RX.test(id) ? 200 : i >= 0 ? i : /flash|lite/i.test(id) ? 50 : 100; };
        return (Array.isArray(data && data.models) ? data.models : [])
            .filter((m) => m && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent') && !m.deprecationDate)
            .map((m) => ({ id: String(m.name || '').replace(/^models\//, '').trim(), disp: String(m.displayName || '').trim(), desc: String(m.description || '') }))
            .filter((m) => m.id && !/deprecated|discontinued|legacy/i.test(m.desc) && !NON_TEXT_MODEL_RX.test(`${m.id} ${m.disp}`) && !RETIRED_GEMINI_RX.test(m.id) && !TEST_VERSION_RX.test(m.id))
            .sort((a, b) => rank(a.id) - rank(b.id) || b.id.localeCompare(a.id))
            .map(({ id, disp }) => ({ id, label: `${id === DEFAULT_MODELS.gemini ? '✨ ' : ''}${disp && disp !== id ? `${disp} (${id})` : id}` }));
    }
    function keepGeminiList(apiKey, list) {
        if (!list.length) return;
        const memory = geminiMemory(apiKey);
        memory.models = list;
        memory.at = Date.now();
        keepGeminiMemory(memory);
    }
    async function discoverGeminiModels(apiKey) {
        const memory = geminiMemory(apiKey);
        if (memory.models.length && Date.now() - memory.at < 24 * HOUR) return memory.models;
        try {
            const res = await quickFetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`);
            if (!res.ok) return memory.models;
            const list = readGeminiList(await res.json());
            keepGeminiList(apiKey, list);
            return list;
        } catch (_) {
            return memory.models;
        }
    }
    /** The models to move to when the chosen one can't answer: only ones on the key's own list, and none that failed lately. */
    async function otherGeminiModels(apiKey, tried) {
        const live = (await discoverGeminiModels(apiKey)).map((m) => m.id);
        const { off } = geminiMemory(apiKey);
        return (live.length ? live : KNOWN_GEMINI).filter((id) => !tried.has(id) && !PAID_GEMINI_RX.test(id) && !(off[id] && off[id].until > Date.now()));
    }

    const refusedKey = (text) => Object.assign(new Error(text), { refused: true });

    // ---------------- What the student reads when the AI fails ----------------
    // Never the provider's own answer: that is English or raw JSON. `refused`: only another key helps.
    const PROVIDER_NAMES = { gemini: 'Google', openai: 'OpenAI', anthropic: 'Anthropic' };
    function providerError(provider, status, body) {
        const why = String(body || ''), name = PROVIDER_NAMES[provider] || 'ה-AI';
        const reason = (/"(?:reason|code|type|status)":\s*"([\w.-]+)"/.exec(why) || [])[1] || '';
        console.warn(`[AI] ${name} answered ${status} ${reason}`);
        const fail = (text) => Object.assign(new Error(text), { status });
        if (/location is not supported|unsupported_country/i.test(why)) return fail(`${name} לא מאפשר להשתמש ב-AI מהמיקום הזה. אם מופעל VPN, כבה אותו ונסה שוב.`);
        if (/insufficient_quota|credit balance|billing_error/i.test(why) || status === 402) return fail(`נגמרה היתרה בחשבון ה-AI שלך אצל ${name}.`);
        if (status === 401 || status === 403 || /API_KEY_|api key (?:not valid|expired|not found)|authentication_error|invalid_api_key/i.test(why)) {
            return Object.assign(refusedKey(`${name} לא מקבל את מפתח ה-AI השמור. צור מפתח חדש והדבק אותו במקום הקודם.`), { status });
        }
        if (status === 404) return fail('מודל ה-AI שנבחר לא זמין. בחר מודל אחר בהגדרות ה-AI.');
        if (status === 429 || status >= 500 || /overloaded|unavailable|resource_exhausted|rate_limit/i.test(why)) return fail(`${name} עמוס כרגע. המתן כחצי דקה ונסה שוב.`);
        return fail(status ? `ה-AI לא הצליח לענות על הבקשה (שגיאה ${status}). נסה שוב.` : 'ה-AI הפסיק באמצע התשובה. נסה שוב.');
    }
    /** Our own messages are in Hebrew. Anything else comes from the browser or the phone. */
    function errorText(err) {
        const text = String((err && err.message) || '');
        if (/[א-ת]/.test(text)) return text;
        console.warn('[AI]', text);
        return err instanceof SyntaxError ? 'התשובה מה-AI הגיעה משובשת. נסה שוב.' : 'ה-AI לא ענה. בדוק את החיבור לאינטרנט ונסה שוב.';
    }

    // The saved key that the provider refused, so that the form does not go on saying that it is connected
    let refusedNow = '';
    function markKey(key, refused) {
        if (key !== loadConfig().apiKey || refused === (refusedNow === key)) return;
        refusedNow = refused ? key : '';
        refreshAllSetupWidgets();
    }

    async function verifyProviderKeyAndModels(provider, apiKey) {
        const prov = ['gemini', 'openai', 'anthropic'].includes(provider) ? provider : 'gemini';
        const key = String(apiKey || '').trim();
        if (!key) throw new Error('לא הוזן מפתח API.');
        if (prov === 'gemini') {
            const res = await quickFetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key=${encodeURIComponent(key)}`);
            if (res.status === 400 || res.status === 401 || res.status === 403) {
                throw refusedKey('מפתח ה-API של Google Gemini אינו תקין — ודא שהעתקת את המפתח המלא מ-Google AI Studio.');
            }
            if (!res.ok) return { keyValid: false, status: res.status, models: [] };
            const data = await res.json();
            const list = readGeminiList(data);
            keepGeminiList(key, list);
            if (list.length) _providerModelsCache.set(`v346:gemini:${key.slice(0, 12)}:${key.length}`, list);
            return { keyValid: true, status: 200, models: list };
        }
        if (prov === 'openai') {
            const res = await quickFetch('https://api.openai.com/v1/models', { headers: { 'Authorization': `Bearer ${key}` } });
            if (res.status === 401 || res.status === 403) {
                throw refusedKey('מפתח ה-API של OpenAI אינו תקין.');
            }
            const models = res.ok ? await discoverProviderModels('openai', key) : [];
            return { keyValid: res.ok, status: res.status, models };
        }
        const res = await quickFetch('https://api.anthropic.com/v1/models', {
            headers: {
                'x-api-key': key,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true'
            }
        });
        if (res.status === 401 || res.status === 403) {
            throw refusedKey('מפתח ה-API של Anthropic אינו תקין.');
        }
        const models = res.ok ? await discoverProviderModels('anthropic', key) : [];
        return { keyValid: res.ok, status: res.status, models };
    }

    async function discoverProviderModels(provider, apiKey) {
        const prov = ['gemini', 'openai', 'anthropic'].includes(provider) ? provider : 'gemini';
        const key = String(apiKey || '').trim();
        if (!key) return [];
        const cacheKey = `v346:${prov}:${key.slice(0, 12)}:${key.length}`;
        if (_providerModelsCache.has(cacheKey)) return _providerModelsCache.get(cacheKey);
        let list = [];
        try {
            if (prov === 'gemini') {
                list = await discoverGeminiModels(key);
            } else if (prov === 'openai') {
                const res = await quickFetch('https://api.openai.com/v1/models', {
                    headers: { 'Authorization': `Bearer ${key}` }
                });
                if (res.ok) {
                    const data = await res.json();
                    list = (Array.isArray(data.data) ? data.data : [])
                        .map(m => String(m.id || '').trim())
                        .filter(id => /^(gpt-|o1|o3|o4|o5|chatgpt-)/i.test(id) && !/image|dall-e|audio|realtime|live|tts|speech|voice|whisper|transcribe|embedding|embed|moderation|search|vision|computer-use|babbage|davinci|gpt-3\.5|gpt-4(?:-0|-turbo|-vision|o-audio|o-realtime)|-\d{4}-\d{2}-\d{2}/i.test(id))
                        .sort((a, b) => b.localeCompare(a))
                        .slice(0, 25)
                        .map(id => ({ id, label: id === 'gpt-6.2-sol' ? `✨ ${id}` : id }));
                }
            } else if (prov === 'anthropic') {
                const res = await quickFetch('https://api.anthropic.com/v1/models', {
                    headers: {
                        'x-api-key': key,
                        'anthropic-version': '2023-06-01',
                        'anthropic-dangerous-direct-browser-access': 'true'
                    }
                });
                if (res.ok) {
                    const data = await res.json();
                    list = (Array.isArray(data.data) ? data.data : [])
                        .filter(m => m && !m.deprecated)
                        .map(m => ({ id: String(m.id || '').trim(), label: String(m.display_name || m.id || '').trim() }))
                        .filter(item => /^claude-/i.test(item.id) && !/image|audio|voice|embed|claude-[12]-|claude-instant|claude-3-[05]-/i.test(item.id))
                        .slice(0, 20);
                }
            }
        } catch (_) {
            list = [];
        }
        if (list.length) _providerModelsCache.set(cacheKey, list);
        return list;
    }

    function normalizeModelItem(item) {
        if (item && typeof item === 'object' && item.id) return { id: String(item.id), label: String(item.label || item.id) };
        const id = String(item || '').trim();
        return id ? { id, label: id } : null;
    }

    // Strictly prefer LIVE discovered models when available so zero retired/unreleased presets appear
    function getCombinedModelOptions(provider, discoveredList) {
        const prov = ['gemini', 'openai', 'anthropic'].includes(provider) ? provider : 'gemini';
        const liveNormalized = (Array.isArray(discoveredList) ? discoveredList : []).map(normalizeModelItem).filter(Boolean);
        if (liveNormalized.length > 0) {
            return liveNormalized;
        }
        return (PROVIDER_PRESET_MODELS[prov] || []).map(p => ({ id: p.id, label: p.label }));
    }

    async function hydrateLiveModelsInDom() {
        const cfg = loadConfig();
        if (!cfg.apiKey) return;
        const cacheKey = `v346:${cfg.provider}:${cfg.apiKey.slice(0, 12)}:${cfg.apiKey.length}`;
        if (_providerModelsCache.has(cacheKey)) return;
        const live = await discoverProviderModels(cfg.provider, cfg.apiKey);
        if (!live.length) return;
        const activeMod = cfg.model || DEFAULT_MODELS[cfg.provider] || live[0].id;
        const quickSel = document.getElementById('v343-planner-quick-model');
        if (quickSel) {
            const opts = getCombinedModelOptions(cfg.provider, live);
            const finalOpts = opts.some(o => o.id === activeMod) ? opts : [{ id: activeMod, label: activeMod }, ...opts];
            quickSel.innerHTML = finalOpts.map(o => `<option value="${esc(o.id)}" ${o.id === activeMod ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
        }
        document.querySelectorAll('[data-ai-model-select]').forEach((sel) => {
            const prefix = sel.dataset.aiModelSelect;
            const provEl = document.getElementById(`${prefix}-provider`);
            if (provEl && provEl.value !== cfg.provider) return;
            populateModelSelectEl(sel, cfg.provider, activeMod, live, document.getElementById(`${prefix}-model`));
        });
    }

    function populateModelSelectEl(selectEl, provider, currentModel, discoveredList, customInputEl) {
        if (!selectEl) return;
        const opts = getCombinedModelOptions(provider, discoveredList);
        const activeModel = String(currentModel || '').trim() || DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;
        const foundInOpts = opts.some(o => o.id === activeModel);
        selectEl.innerHTML = opts.map(o => `<option value="${esc(o.id)}" ${o.id === activeModel ? 'selected' : ''}>${esc(o.label)}</option>`).join('') +
            `<option value="__custom__" ${!foundInOpts ? 'selected' : ''}>✍️ הזן מזהה מודל ידנית...</option>`;
        if (customInputEl) {
            customInputEl.hidden = foundInOpts;
            customInputEl.value = foundInOpts ? activeModel : activeModel;
        }
    }

    async function refreshModelDropdownForPrefix(idPrefix, forceLiveFetch = false) {
        const provEl = document.getElementById(`${idPrefix}-provider`);
        const keyEl = document.getElementById(`${idPrefix}-key`);
        const selEl = document.getElementById(`${idPrefix}-model-select`);
        const customEl = document.getElementById(`${idPrefix}-model`);
        const msgEl = document.getElementById(`${idPrefix}-msg`);
        if (!selEl) return;
        const prov = provEl ? provEl.value : loadConfig().provider;
        const key = keyEl ? keyEl.value.trim() : '';
        const curModel = (customEl && customEl.value.trim()) || (selEl.value && selEl.value !== '__custom__' ? selEl.value : '') || DEFAULT_MODELS[prov];
        populateModelSelectEl(selEl, prov, curModel, [], customEl);
        if (forceLiveFetch && key) {
            if (msgEl) msgEl.textContent = '⏳ טוען רשימת מודלים זמינים...';
            const live = await discoverProviderModels(prov, key);
            populateModelSelectEl(selEl, prov, curModel, live, customEl);
            if (msgEl) msgEl.textContent = live.length ? `✓ נמצאו ${live.length} מודלים זמינים לחשבון.` : 'מוצגים המודלים המומלצים לספק.';
        } else if (key) {
            const cacheKey = `v346:${prov}:${key.slice(0, 12)}:${key.length}`;
            if (_providerModelsCache.has(cacheKey)) {
                populateModelSelectEl(selEl, prov, curModel, _providerModelsCache.get(cacheKey), customEl);
            }
        }
    }

    /** Read an answer that arrives in parts. `pick` gives { text, done, error: an Error } for one part. */
    async function readParts(res, pick, onText, onSign) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let waiting = '';
        let text = '';
        let ended = false;
        const take = (line) => {
            const data = line.startsWith('data:') ? line.slice(5).trim() : '';
            if (!data) return;
            if (data === '[DONE]') { ended = true; return; }
            const part = pick(JSON.parse(data));
            if (part.error) throw part.error;
            if (part.done) ended = true;
            if (part.text) { text += part.text; onText(text); }
        };
        for (;;) {
            const { done, value } = await reader.read();
            if (value) onSign();
            waiting += done ? decoder.decode() : decoder.decode(value, { stream: true });
            const lines = waiting.split(/\r?\n/);
            waiting = done ? '' : lines.pop();
            lines.forEach(take);
            if (done) break;
        }
        if (!ended) throw new Error('החיבור נקטע באמצע התשובה. נסה שוב.');
        return text;
    }
    const inParts = (res) => Boolean(res.body) && /event-stream/i.test(res.headers.get('content-type') || '');

    /**
     * With `onText` the answer is asked for in parts: onText(all the text so far) runs on every part, and onSign() on every
     * sign of life. The Android app's own network layer can't do that. It also has no time limit and can't be stopped, so a
     * lost connection waited forever. Such a request therefore goes through the browser engine (CapacitorWebFetch).
     */
    async function callAI(question) {
        const { apiKey } = question.configOverride || loadConfig();
        try {
            const answer = await askProvider(question);
            markKey(apiKey, false);
            return answer;
        } catch (err) {
            if (err && err.refused && apiKey) markKey(apiKey, true);
            throw err;
        }
    }
    async function askProvider({ systemPrompt = '', userPrompt = '', jsonMode = false, configOverride = null, onStatus = null, maxOutputTokens = 0, fastProbe = false, images = [], history = [], signal = null, onText = null, onSign = () => {} }) {
        const send = onText && global.CapacitorWebFetch ? global.CapacitorWebFetch.bind(global) : (...a) => fetch(...a);
        const cfg = configOverride || loadConfig();
        if (!cfg.apiKey) {
            throw refusedKey('לא הוגדר מפתח AI. הוסף מפתח אישי (חינמי ב-Google AI Studio).');
        }
        const preferredModel = cfg.model || DEFAULT_MODELS[cfg.provider] || DEFAULT_MODELS.gemini;
        callAI.lastUsedModel = preferredModel;

        if (cfg.provider === 'gemini') {
            const postGemini = async (m) => {
                const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:${onText ? 'streamGenerateContent?alt=sse&' : 'generateContent?'}key=${encodeURIComponent(cfg.apiKey)}`;
                const body = {
                    contents: [
                        ...history.map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] })),
                        { role: 'user', parts: [...images.map(im => ({ inlineData: { mimeType: im.mime, data: im.data } })), { text: userPrompt }] }
                    ],
                    generationConfig: {
                        temperature: jsonMode ? 0.25 : 0.45,
                        ...(maxOutputTokens > 0 ? { maxOutputTokens } : {}),
                        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
                    }
                };
                if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
                return send(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                    ...(signal ? { signal } : {})
                });
            };

            // A model that failed lately is skipped at once. A check of the settings form tries again.
            const tried = new Set();
            const resting = geminiMemory(cfg.apiKey).off[preferredModel];
            const skip = !fastProbe && resting && resting.until > Date.now();
            const queue = skip ? [] : [preferredModel];
            let lastStatus = 0;
            let dayQuota = false;
            if (skip) tried.add(preferredModel);
            const addOthers = async () => (await otherGeminiModels(cfg.apiKey, tried)).forEach(m => { if (!queue.includes(m)) queue.push(m); });
            if (skip) {
                dayQuota = resting.why === 'day';
                await addOthers();
                if (!queue.length) { tried.delete(preferredModel); queue.push(preferredModel); }
            }
            let secondChance = !fastProbe;

            for (let step = 0; step < 8 && queue.length > 0; step++) {
                if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
                const curModel = queue.shift();
                if (!curModel || tried.has(curModel)) continue;
                tried.add(curModel);
                const res = await postGemini(curModel);
                lastStatus = res.status;
                onSign();

                if (res.ok) {
                    const data = inParts(res) ? null : await res.json();
                    const txt = !data ? await readParts(res, (d) => {
                        const c = (d.candidates || [])[0] || {};
                        return {
                            text: ((c.content || {}).parts || []).filter(p => !p.thought).map(p => p.text || '').join(''),
                            done: Boolean(c.finishReason || (d.promptFeedback || {}).blockReason),
                            error: d.error && providerError('gemini', Number(d.error.code) || 0, JSON.stringify(d.error))
                        };
                    }, onText, onSign) : data && data.candidates && data.candidates[0] && data.candidates[0].content && Array.isArray(data.candidates[0].content.parts)
                        ? data.candidates[0].content.parts.map(p => p.text || '').join('\n')
                        : '';
                    if (!txt.trim()) throw new Error('Gemini החזיר תשובה ריקה.');
                    callAI.lastUsedModel = curModel;
                    setGeminiOff(cfg.apiKey, curModel, null);
                    return txt.trim();
                }

                const errTxt = await res.text().catch(() => '');
                const off = geminiFailure(res.status, errTxt);
                if (!off) throw providerError('gemini', res.status, errTxt);
                if (res.status >= 500 && secondChance) { // a short overload often passes
                    secondChance = false;
                    if (onStatus) onStatus('⏳ עומס זמני במודל, מנסה שוב...');
                    await sleep(800);
                    tried.delete(curModel);
                    queue.unshift(curModel);
                    continue;
                }
                setGeminiOff(cfg.apiKey, curModel, off);
                if (off.why === 'day') dayQuota = true;
                if (onStatus) onStatus(`⏳ ${off.why === 'gone' ? 'המודל לא זמין למפתח' : off.why === 'day' ? 'המכסה היומית של המודל נגמרה' : 'המודל עמוס'}, עובר למודל אחר...`);
                await addOthers();
            }

            if (dayQuota) {
                const at = new Date(nextQuotaDay()).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
                throw new Error(`המכסה היומית של Gemini למפתח נגמרה. היא מתחדשת בשעה ${at}.`);
            }
            if (lastStatus === 429 || lastStatus >= 500) {
                throw new Error(`Google Gemini בעומס גבוה כרגע. המתן כחצי דקה ונסה שוב, או בחר מודל חלופי בהגדרות.`);
            }
            throw new Error(`לא נמצא מודל Gemini זמין עבור המפתח.`);
        }

        const model = preferredModel;

        if (cfg.provider === 'openai') {
            const messages = [];
            if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
            history.forEach(h => messages.push({ role: h.role, content: h.text }));
            messages.push({
                role: 'user',
                content: images.length > 0
                    ? [...images.map(im => ({ type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.data}` } })), { type: 'text', text: userPrompt }]
                    : userPrompt
            });
            const body = {
                model,
                messages,
                ...(onText ? { stream: true } : {}),
                temperature: jsonMode ? 0.25 : 0.45,
                ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
            };
            const res = await send('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${cfg.apiKey}`
                },
                body: JSON.stringify(body),
                ...(signal ? { signal } : {})
            });
            if (!res.ok) {
                const errTxt = await res.text().catch(() => '');
                throw providerError('openai', res.status, errTxt);
            }
            onSign();
            if (inParts(res)) {
                return (await readParts(res, (d) => {
                    const c = (d.choices || [])[0] || {};
                    return { text: (c.delta || {}).content || '', done: Boolean(c.finish_reason), error: d.error && providerError('openai', 0, JSON.stringify(d.error)) };
                }, onText, onSign)).trim();
            }
            const data = await res.json();
            return String(data?.choices?.[0]?.message?.content || '').trim();
        }

        // Anthropic Claude
        const body = {
            model,
            ...(onText ? { stream: true } : {}),
            max_tokens: 8192, // current Claude models reject a custom temperature, so none is sent
            ...(systemPrompt ? { system: systemPrompt } : {}),
            messages: [
                ...history.map(h => ({ role: h.role, content: h.text })),
                {
                    role: 'user',
                    content: images.length > 0
                        ? [...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })), { type: 'text', text: userPrompt }]
                        : userPrompt
                }
            ]
        };
        const res = await send('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': cfg.apiKey,
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true'
            },
            body: JSON.stringify(body),
            ...(signal ? { signal } : {})
        });
        if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw providerError('anthropic', res.status, errTxt);
        }
        onSign();
        if (inParts(res)) {
            return (await readParts(res, (d) => ({
                text: d.type === 'content_block_delta' ? (d.delta || {}).text || '' : '',
                done: d.type === 'message_stop',
                error: d.type === 'error' && providerError('anthropic', 0, JSON.stringify(d.error || {}))
            }), onText, onSign)).trim();
        }
        const data = await res.json();
        const txt = Array.isArray(data?.content) ? data.content.map(c => c.text || '').join('\n') : '';
        return txt.trim();
    }

    function extractJson(raw) {
        const cleaned = String(raw || '').trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
        try { return JSON.parse(cleaned); } catch (_) {}
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return JSON.parse(cleaned.slice(start, end + 1));
        }
        throw new Error('התשובה מה-AI לא הייתה בפורמט JSON תקין. נסה שוב.');
    }

    function buildSetupWidgetHtml(idPrefix) {
        const cfg = loadConfig();
        const refused = Boolean(cfg.apiKey) && refusedNow === cfg.apiKey;
        const connected = Boolean(cfg.apiKey) && !refused;
        const activeMod = cfg.model || DEFAULT_MODELS[cfg.provider] || DEFAULT_MODELS.gemini;
        const cacheKey = cfg.apiKey ? `v346:${cfg.provider}:${cfg.apiKey.slice(0, 12)}:${cfg.apiKey.length}` : '';
        const cachedDisc = cacheKey && _providerModelsCache.has(cacheKey) ? _providerModelsCache.get(cacheKey) : [];
        const modelOpts = getCombinedModelOptions(cfg.provider, cachedDisc);
        const inList = modelOpts.some(o => o.id === activeMod);
        return `
            <div class="v340-ai-card" data-ai-setup-widget="${esc(idPrefix)}">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                    <div style="font-size:0.96rem; font-weight:800; color:var(--text-light);">✨ חיבור AI אישי (מפתח API פרטי — BYOK)</div>
                    <span class="v340-ai-status-pill" style="font-size:0.74rem; font-weight:700; padding:2px 9px; border-radius:999px; ${refused ? 'background:rgba(248,113,113,0.14); color:#f87171; border:1px solid rgba(248,113,113,0.4);' : connected ? 'background:rgba(16,185,129,0.16); color:#34d399; border:1px solid rgba(16,185,129,0.4);' : 'background:rgba(148,163,184,0.14); color:#94a3b8; border:1px solid rgba(148,163,184,0.3);'}">${refused ? 'המפתח נדחה' : connected ? 'מחובר ✓' : 'לא מוגדר'}</span>
                </div>
                <div style="font-size:0.8rem; color:#cbd5e1; line-height:1.45;">
                    המפתח נשמר <strong>אך ורק במכשירים שלך</strong> — הוא לעולם לא נשלח לשרתי סמסטרו, ומפתח שהוזן במסך אחד עובד בכל האפליקציה. מכשירים שחיברת ביניהם ב-Wi-Fi (הגדרות, ״סנכרון וחיבורים״) מקבלים אותו לבד, מוצפן, וגם הסרה של המפתח עוברת ביניהם. בכל מכשיר אחר מזינים אותו פעם אחת. כשלא מוגדר מפתח, כפתורי ה-AI המשניים נשארים מוסתרים כדי לשמור על ממשק נקי.
                </div>
                <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap:8px;">
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.76rem; color:#cbd5e1;">
                        ספק AI
                        <select id="${idPrefix}-provider" data-ai-provider-select="${esc(idPrefix)}" class="notion-filter-btn" style="padding:7px 10px;">
                            <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini (חינמי, מומלץ)</option>
                            <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI (ChatGPT API)</option>
                            <option value="anthropic" ${cfg.provider === 'anthropic' ? 'selected' : ''}>Anthropic (Claude API)</option>
                        </select>
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.76rem; color:#cbd5e1;">
                        מפתח API אישי
                        <div style="display:flex; gap:4px;">
                            <input type="password" id="${idPrefix}-key" data-ai-key-input="${esc(idPrefix)}" value="${esc(cfg.apiKey)}" placeholder="הדבק מפתח API..." autocomplete="off" style="flex:1; min-width:0; padding:7px 10px; border-radius:8px; border:1px solid rgba(238,240,245,0.16); background:#0a0d14; color:#eef0f5; font-family:monospace; font-size:0.78rem;" dir="ltr">
                            <button type="button" class="btn btn-xs btn-outline" data-ai-toggle-pw="${idPrefix}-key" title="הצג/הסתר מפתח">👁️</button>
                        </div>
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.76rem; color:#cbd5e1;">
                        מודל (אוטומטי לפי ספק)
                        <div style="display:flex; gap:4px; align-items:center;">
                            <select id="${idPrefix}-model-select" data-ai-model-select="${esc(idPrefix)}" class="notion-filter-btn" style="flex:1; min-width:0; padding:7px 8px; font-size:0.76rem;" dir="ltr">
                                ${modelOpts.map(o => `<option value="${esc(o.id)}" ${o.id === activeMod ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                                <option value="__custom__" ${!inList ? 'selected' : ''}>✍️ הזן מזהה מודל ידנית...</option>
                            </select>
                            <button type="button" class="btn btn-xs btn-outline" data-ai-refresh-models="${esc(idPrefix)}" title="רענן רשימת מודלים זמינים מהספק">🔄</button>
                        </div>
                        <input type="text" id="${idPrefix}-model" value="${esc(activeMod)}" placeholder="${esc(DEFAULT_MODELS[cfg.provider] || 'gemini-3.8-flash')}" ${inList ? 'hidden' : ''} style="margin-top:4px; padding:6px 9px; border-radius:8px; border:1px solid rgba(238,240,245,0.16); background:#0a0d14; color:#eef0f5; font-family:monospace; font-size:0.76rem;" dir="ltr">
                    </label>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="btn btn-sm btn-primary" data-ai-test-save="${idPrefix}">🔌 בדוק ושמור חיבור</button>
                    <button type="button" class="btn btn-sm btn-outline" data-ai-clear="${idPrefix}">🗑️ הסר מפתח</button>
                    <button type="button" class="btn btn-sm btn-outline" data-ai-toggle-guide="${idPrefix}" style="border-color:rgba(148,163,184,0.4); color:var(--text-light);">❓ מה זה API ואיך משיגים בחינם?</button>
                    <span id="${idPrefix}-msg" style="font-size:0.78rem; color:#94a3b8;">${refused ? `${PROVIDER_NAMES[cfg.provider]} לא מקבל את המפתח השמור. צור מפתח חדש, הדבק אותו כאן ולחץ "בדוק ושמור חיבור".` : ''}</span>
                </div>
                <div class="v340-ai-guide" id="${idPrefix}-guide" ${connected ? 'hidden' : ''}>
                    <div style="font-weight:800; color:var(--text-light); margin-bottom:6px;">מדריך מהיר (ללא צורך בידע טכני — חינם תוך 60 שניות):</div>
                    <p style="margin:0 0 8px;"><strong>מה זה מפתח API?</strong> תחשוב עליו כמו כרטיס גישה אישי שמאפשר לסמסטרו לבקש עזרה מה-AI בשמך, עם הנתונים שלך (קורסים, קדמים, סיכומים וציונים) — בלי שסמסטרו ישמור את המפתח או ישלם עליך. <strong>המידע והמפתח נשארים 100% בדפדפן שלך.</strong></p>
                    <ol style="margin:0 0 8px; padding-inline-start:20px;">
                        <li>היכנס אל <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="color:#38bdf8; text-decoration:underline;">Google AI Studio (Gemini)</a> עם חשבון Google רגיל (חינם, ללא כרטיס אשראי).</li>
                        <li>לחץ על הכפתור <strong>"Create API Key"</strong> והעתק את המחרוזת שנוצרה (מתחילה ב-<code>AQ.</code>, ובמפתחות ישנים ב-<code>AIza</code>).</li>
                        <li>הדבק אותה בשדה למעלה ולחץ <strong>"🔌 בדוק ושמור חיבור"</strong>.</li>
                    </ol>
                    <div style="font-size:0.75rem; color:#94a3b8;">
                        אפשר גם לחבר ספקים בתשלום:
                        <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" style="color:#38bdf8; text-decoration:underline;">OpenAI (ChatGPT)</a> •
                        <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer" style="color:#38bdf8; text-decoration:underline;">Anthropic (Claude)</a>
                    </div>
                </div>
            </div>
        `;
    }

    function refreshAllSetupWidgets() {
        document.querySelectorAll('[data-ai-setup-widget]').forEach((el) => {
            const prefix = el.dataset.aiSetupWidget;
            const tmp = document.createElement('div');
            tmp.innerHTML = buildSetupWidgetHtml(prefix);
            if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild);
        });
    }

    function showAiAnswer(el, text) {
        if (global.SemesteroAIRender) global.SemesteroAIRender.renderInto(el, text);
        else el.textContent = text;
    }

    const clearAiError = (el) => { if (el && el.nextElementSibling && el.nextElementSibling.matches('.v340-ai-error-more')) el.nextElementSibling.remove(); };
    /** An error in the window of a tool. When only another key helps, the form for it opens under the message. */
    function showAiError(el, err, again) {
        if (!el) return;
        clearAiError(el);
        el.textContent = `❌ ${errorText(err)}`;
        const more = document.createElement('div');
        more.className = 'v340-ai-error-more';
        more.style.cssText = 'display:flex; flex-direction:column; gap:10px;';
        if (err && err.refused) more.innerHTML = buildSetupWidgetHtml('ai-error');
        if (again) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-sm btn-outline';
            btn.textContent = 'נסה שוב';
            btn.addEventListener('click', again);
            more.appendChild(btn);
        }
        el.after(more);
    }

    function closeModal(id) {
        const el = document.getElementById(id);
        if (el) el.remove();
    }

    function openResultModal({ id = 'v340-ai-result-modal', title, subtitle = '', bodyHtml }) {
        closeModal(id);
        const overlay = document.createElement('div');
        overlay.className = 'v340-ai-modal-overlay';
        overlay.id = id;
        overlay.innerHTML = `
            <div class="v340-ai-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
                <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
                    <div>
                        <h3 style="margin:0; font-size:1.05rem; color:var(--text-light);">${esc(title)}</h3>
                        ${subtitle ? `<div style="font-size:0.78rem; color:#94a3b8; margin-top:2px;">${esc(subtitle)}</div>` : ''}
                    </div>
                    <button type="button" class="btn btn-sm btn-outline v339-icon-btn" data-ai-close-modal="${esc(id)}" aria-label="סגור">✕</button>
                </div>
                <div class="v340-ai-modal-body" style="display:flex; flex-direction:column; gap:10px;">${bodyHtml}</div>
            </div>
        `;
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeWindowByUser(id);
        });
        document.body.appendChild(overlay);
        return overlay;
    }

    function getManualFutureSkeleton(curSem) {
        if (global.DegreePlanner && typeof global.DegreePlanner.getCustomPlan === 'function') {
            const existing = global.DegreePlanner.getCustomPlan();
            if ((!Array.isArray(existing) || existing.length === 0) && typeof global.DegreePlanner.init === 'function') {
                try { global.DegreePlanner.init(); } catch (_) {}
            }
        }
        const rawPlan = (global.DegreePlanner && typeof global.DegreePlanner.getCustomPlan === 'function' && Array.isArray(global.DegreePlanner.getCustomPlan()) && global.DegreePlanner.getCustomPlan().length > 0)
            ? global.DegreePlanner.getCustomPlan()
            : ((global.gameState && Array.isArray(global.gameState.degreePlan)) ? global.gameState.degreePlan : []);
        const lockedSems = rawPlan.filter(s => s && Number(s.semester) <= curSem);
        const manualFutureSems = rawPlan.filter(s => s && Number(s.semester) > curSem).map(s => ({
            semester: Number(s.semester),
            isSummer: Boolean(s.isSummer || s.type === 'summer'),
            title: s.title || `סמסטר ${s.semester}`,
            rationale: 'מהתכנון הידני הקיים שלך',
            courses: (Array.isArray(s.courses) ? s.courses : []).filter(c => c && c.code).map(c => ({
                code: String(c.code),
                name: String(c.name || c.code),
                credits: Number(c.credits) || 0,
                type: String(c.type || 'core'),
                list: String(c.list || '')
            }))
        }));
        const courseCount = manualFutureSems.reduce((acc, s) => acc + s.courses.length, 0);
        const electiveCount = manualFutureSems.reduce((acc, s) => acc + s.courses.filter(c =>
            ['A', 'B', 'C', 'D', 'E', 'MALAG', 'SPORTS', 'elective', 'humanities', 'sports', 'free'].includes(String(c.list || c.type || ''))
        ).length, 0);
        return { lockedSems, manualFutureSems, courseCount, electiveCount };
    }

    function readSelectOrCustom(selectId, customInputId) {
        const sel = document.getElementById(selectId);
        const customInp = document.getElementById(customInputId);
        const val = sel ? String(sel.value || '') : '';
        const customTxt = customInp ? String(customInp.value || '').trim() : '';
        if (val === '__custom__') return customTxt || 'custom (unspecified)';
        if (customTxt) return `${val} (${customTxt})`;
        return val;
    }

    // ---------------- v3.4.5 Helpers: MALAG/Sports Deficits (#3) & Prerequisite Validation/Repair (#4) ----------------
    function getCodeVariants(code, altCode) {
        const out = new Set();
        [code, altCode].forEach(raw => {
            if (!raw) return;
            const s = String(raw).trim();
            out.add(s);
            const digits = s.replace(/\D/g, '');
            if (digits) {
                const stripped = digits.replace(/^0+/, '');
                if (stripped) out.add(stripped);
                if (digits.length <= 6) {
                    out.add(digits.padStart(6, '0'));
                    out.add('00' + digits.padStart(6, '0'));
                } else if (digits.length === 8 && digits.startsWith('00')) {
                    out.add(digits.slice(2));
                }
            }
        });
        return [...out];
    }

    function lookupAuthoritativeCourse(course) {
        if (!course || !course.code) return course || {};
        let meta = null;
        if (global.DegreePlanner && typeof global.DegreePlanner.resolveCourseObject === 'function') {
            try { meta = global.DegreePlanner.resolveCourseObject(course.code, course.altCode); } catch (_) {}
        }
        const map = global.PLANNER_CATALOG && global.PLANNER_CATALOG.ALL_COURSES_MAP;
        if (!meta && map) {
            const variants = getCodeVariants(course.code, course.altCode);
            for (const v of variants) {
                if (map[v]) { meta = map[v]; break; }
            }
        }
        return meta ? { ...meta, ...course, prereqs: (Array.isArray(course.prereqs) && course.prereqs.length) ? course.prereqs : (meta.prereqs || []), coreqs: (Array.isArray(course.coreqs) && course.coreqs.length) ? course.coreqs : (meta.coreqs || []), prereqGroups: (Array.isArray(course.prereqGroups) && course.prereqGroups.length) ? course.prereqGroups : (meta.prereqGroups || []), altCode: course.altCode || meta.altCode || '' } : course;
    }

    function isMalagCourseItem(c) {
        if (!c) return false;
        const clean = String(c.code || '').replace(/^0+/, '');
        if (clean === '324032' || clean === '324033') return false;
        const name = String(c.name || '');
        if (c.type === 'final_project') return false;
        return (c.list === 'MALAG' && c.type !== 'free') || c.type === 'malag' || c.type === 'humanities' || clean.startsWith('324') || /מל["׳]?ג/.test(name);
    }

    function isSportCourseItem(c) {
        if (!c) return false;
        const clean = String(c.code || '').replace(/^0+/, '');
        const name = String(c.name || '');
        return c.list === 'SPORTS' || c.type === 'sports' || clean.startsWith('394') || /ספורט|חינוך גופני/.test(name);
    }

    function computeMalagAndSportDeficit(lockedSems, manualFutureSems) {
        let isReservist = false;
        let doneMalagCredits = 0;
        let doneSportCourses = 0;

        if (global.DegreePlanner && typeof global.DegreePlanner.evaluateDegreeRules === 'function') {
            try {
                const ev = global.DegreePlanner.evaluateDegreeRules(lockedSems || []);
                isReservist = Boolean(ev && ev.isReservistDeduction);
                doneMalagCredits = Number(ev && ev.creditsMalag) || 0;
                doneSportCourses = Number(ev && ev.countSport) || 0;
            } catch (_) {}
        } else {
            const seen = new Set();
            const tally = (c) => {
                if (!c || !c.code) return;
                const key = String(c.altCode || c.code).replace(/^0+/, '');
                if (seen.has(key)) return;
                seen.add(key);
                if (isMalagCourseItem(c)) doneMalagCredits += Number(c.credits) || 0;
                if (isSportCourseItem(c)) doneSportCourses += 1;
            };
            (lockedSems || []).forEach(s => (s.courses || []).forEach(tally));
            Object.values((global.gameState && global.gameState.courses) || {}).forEach(c => {
                if (c && c.status === 'mastered') tally(c);
            });
        }

        let plannedFutureMalagCredits = 0;
        let plannedFutureMalagCount = 0;
        let plannedFutureSportCourses = 0;
        const seenFut = new Set();
        (manualFutureSems || []).forEach(s => (s.courses || []).forEach(c => {
            if (!c || !c.code) return;
            const key = String(c.altCode || c.code).replace(/^0+/, '');
            if (seenFut.has(key)) return;
            seenFut.add(key);
            if (isMalagCourseItem(c)) {
                plannedFutureMalagCredits += Number(c.credits) || 0;
                plannedFutureMalagCount += 1;
            }
            if (isSportCourseItem(c)) {
                plannedFutureSportCourses += 1;
            }
        }));

        const requiredMalagCredits = isReservist ? 4.0 : 6.0;
        const requiredSportCourses = 2;
        const missingMalagCreditsTotal = Math.max(0, Math.round((requiredMalagCredits - doneMalagCredits) * 10) / 10);
        const missingMalagCoursesTotal = missingMalagCreditsTotal > 0 ? Math.ceil(missingMalagCreditsTotal / 2.0) : 0;
        const missingSportCoursesTotal = Math.max(0, requiredSportCourses - doneSportCourses);
        const unscheduledMalagCredits = Math.max(0, Math.round((missingMalagCreditsTotal - plannedFutureMalagCredits) * 10) / 10);
        const unscheduledMalagCourses = unscheduledMalagCredits > 0 ? Math.ceil(unscheduledMalagCredits / 2.0) : 0;
        const unscheduledSportCourses = Math.max(0, missingSportCoursesTotal - plannedFutureSportCourses);

        return {
            isReservist,
            requiredMalagCredits,
            doneMalagCredits,
            missingMalagCreditsTotal,
            missingMalagCoursesTotal,
            plannedFutureMalagCredits,
            plannedFutureMalagCount,
            unscheduledMalagCredits,
            unscheduledMalagCourses,
            requiredSportCourses,
            doneSportCourses,
            missingSportCoursesTotal,
            plannedFutureSportCourses,
            unscheduledSportCourses
        };
    }

    function buildDraftCourseSemMap(lockedSems, propSems) {
        const map = {};
        const gsCourses = (global.gameState && global.gameState.courses) || {};
        Object.values(gsCourses).forEach(c => {
            if (!c || !c.code) return;
            if (c.status === 'mastered' || c.grade || c.completed) {
                getCodeVariants(c.code, c.altCode).forEach(k => { map[k] = 0; });
            }
        });
        (lockedSems || []).forEach(s => {
            const semNum = Number(s.semester) || 1;
            (s.courses || []).forEach(c => {
                if (!c || !c.code) return;
                getCodeVariants(c.code, c.altCode).forEach(k => {
                    if (map[k] === undefined || semNum < map[k]) map[k] = semNum;
                });
            });
        });
        (propSems || []).forEach(s => {
            const semNum = Number(s.semester) || 1;
            (s.courses || []).forEach(c => {
                if (!c || !c.code) return;
                getCodeVariants(c.code, c.altCode).forEach(k => {
                    if (map[k] === undefined || semNum < map[k]) map[k] = semNum;
                });
            });
        });
        return map;
    }

    function getCapstoneKind(code, altCode) {
        const vars = getCodeVariants(code, altCode);
        if (vars.some(k => k === '00340379' || k === '034379' || k === '34379' || k === '00340384' || k === '034384' || k === '34384')) return 1;
        if (vars.some(k => k === '00340380' || k === '034380' || k === '34380' || k === '00340385' || k === '034385' || k === '34385')) return 2;
        return 0;
    }

    function validateAndRepairDraftPrerequisites(lockedSems, propSems, autoRepair = false) {
        const sems = Array.isArray(propSems) ? propSems : [];
        const autoRepairs = [];

        const evaluateAll = () => {
            const semMap = buildDraftCourseSemMap(lockedSems, sems);
            const violationsMap = {}; // `${sem}:${code}` -> string[]
            const violationsList = [];

            const sortedAll = [...(lockedSems || []), ...sems].sort((a, b) => Number(a.semester) - Number(b.semester));
            const cap1Sems = [];
            sems.concat(lockedSems || []).forEach(s => {
                (s.courses || []).forEach(c => {
                    if (getCapstoneKind(c.code, c.altCode) === 1) cap1Sems.push(Number(s.semester));
                });
            });
            const earliestCap1 = cap1Sems.length ? Math.min(...cap1Sems) : null;

            sems.forEach(s => {
                const semNum = Number(s.semester);
                let priorCredits = 0;
                const seenCred = new Set();
                sortedAll.forEach(ps => {
                    if (Number(ps.semester) < semNum) {
                        (ps.courses || []).forEach(pc => {
                            const rk = String(pc.altCode || pc.code || '').replace(/^0+/, '');
                            if (rk && !seenCred.has(rk)) {
                                seenCred.add(rk);
                                priorCredits += Number(pc.credits) || 0;
                            }
                        });
                    }
                });

                (s.courses || []).forEach(c => {
                    if (!c || !c.code) return;
                    const full = lookupAuthoritativeCourse(c);
                    const msgs = [];
                    let targetMinSem = semNum;

                    if (global.DegreePlanner && typeof global.DegreePlanner.checkPrerequisites === 'function') {
                        const res = global.DegreePlanner.checkPrerequisites(full, semNum, semMap);
                        if (res && !res.valid && Array.isArray(res.missing)) {
                            res.missing.forEach(m => {
                                if (!/צבירת.*נק״ז/.test(String(m))) msgs.push(String(m));
                            });
                            if (Array.isArray(res.missingCodes)) {
                                res.missingCodes.forEach(mc => {
                                    const pSems = getCodeVariants(mc).map(v => semMap[v]).filter(x => x !== undefined && x > 0);
                                    if (pSems.length) {
                                        const earliestP = Math.min(...pSems);
                                        const isCoreq = Array.isArray(full.coreqs) && full.coreqs.some(cq => getCodeVariants(cq).some(v => getCodeVariants(mc).includes(v)));
                                        targetMinSem = Math.max(targetMinSem, isCoreq ? earliestP : earliestP + 1);
                                    }
                                });
                            }
                        }
                    } else if (Array.isArray(full.prereqs)) {
                        full.prereqs.forEach(pCode => {
                            if (typeof pCode !== 'string') return;
                            const pVars = getCodeVariants(pCode);
                            const pSem = pVars.map(v => semMap[v]).find(x => x !== undefined);
                            if (pSem === undefined || pSem >= semNum) {
                                msgs.push(`קדם ${pCode}`);
                                if (pSem !== undefined && pSem >= semNum) targetMinSem = Math.max(targetMinSem, pSem + 1);
                            }
                        });
                    }

                    const capKind = getCapstoneKind(full.code, full.altCode);
                    if (capKind === 1 && semNum < 7 && priorCredits < 110) {
                        msgs.push(`דרישת 110 נק״ז לפרויקט גמר 1 (לפני סמ׳ ${semNum}: ${priorCredits.toFixed(1)})`);
                        targetMinSem = Math.max(targetMinSem, 7);
                    }
                    if (capKind === 2 && earliestCap1 !== null && semNum <= earliestCap1) {
                        msgs.push(`פרויקט גמר 2 חייב להגיע אחרי פרויקט גמר 1 (סמ׳ ${earliestCap1})`);
                        targetMinSem = Math.max(targetMinSem, earliestCap1 + 1);
                    }

                    if (msgs.length > 0) {
                        const key = `${semNum}:${c.code}`;
                        violationsMap[key] = msgs;
                        violationsList.push({ semNum, course: c, msgs, targetMinSem });
                    }
                });
            });

            return { violationsMap, violationsList };
        };

        if (autoRepair && sems.length > 0) {
            for (let pass = 0; pass < 6; pass++) {
                const { violationsList } = evaluateAll();
                const movable = violationsList.filter(v => v.targetMinSem > v.semNum && v.targetMinSem <= 12);
                if (!movable.length) break;
                let movedAny = false;
                movable.forEach(v => {
                    const src = sems.find(s => Number(s.semester) === v.semNum);
                    if (!src || !Array.isArray(src.courses)) return;
                    const idx = src.courses.findIndex(x => String(x.code) === String(v.course.code));
                    if (idx < 0) return;
                    let dst = sems.find(s => Number(s.semester) === v.targetMinSem);
                    if (!dst) {
                        dst = { semester: v.targetMinSem, isSummer: false, title: `סמסטר ${v.targetMinSem}`, rationale: 'נוסף אוטומטית לשמירת סדר קדמים', courses: [] };
                        sems.push(dst);
                        sems.sort((a, b) => Number(a.semester) - Number(b.semester));
                    }
                    const [course] = src.courses.splice(idx, 1);
                    dst.courses = Array.isArray(dst.courses) ? dst.courses : [];
                    dst.courses.push(course);
                    autoRepairs.push(`${course.name || course.code}: הועבר מסמסטר ${v.semNum} ← ${v.targetMinSem} (לשמירת סדר קדמים)`);
                    movedAny = true;
                });
                if (!movedAny) break;
            }
        }

        const finalCheck = evaluateAll();
        return {
            violationsMap: finalCheck.violationsMap,
            violationsList: finalCheck.violationsList,
            violationCount: finalCheck.violationsList.length,
            autoRepairs
        };
    }

    const customSelectHtml = (id, opts, extraPlaceholder = 'פרט העדפה אישית במילים שלך...') => `
        <select id="${id}" data-v344-custom-target="${id}-custom" class="notion-filter-btn" style="padding:6px 8px; font-size:0.76rem;">
            ${opts.map(o => `<option value="${esc(o.v)}" ${o.selected ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}
            <option value="__custom__">✍️ אחר — אגדיר במילים שלי...</option>
        </select>
        <input type="text" id="${id}-custom" class="v344-custom-q-input" hidden placeholder="${esc(extraPlaceholder)}">
    `;

    // ---------------- What the planner keeps on this device, for each user ----------------
    // form: the answers in the window. draft: the last plan. run: a question to the AI that has not ended, or a result nobody has seen yet.
    const plannerKey = (part, uid) => `semestero_ai_planner_${part}_${uid}`;
    const readKept = (part, uid = getUid()) => { try { return JSON.parse(localStorage.getItem(plannerKey(part, uid))) || null; } catch (_) { return null; } };
    const keep = (part, value, uid = getUid()) => {
        try {
            if (value) localStorage.setItem(plannerKey(part, uid), JSON.stringify(value));
            else localStorage.removeItem(plannerKey(part, uid));
        } catch (_) {} // full: it still stays until the app closes
    };

    const plannerWindow = () => document.getElementById('v340-ai-planner-modal');
    const PLANNER_CHOICES = ['v340-ai-elective-timing', 'v340-ai-total-sems', 'v340-ai-chill-sem', 'v343-q-work', 'v343-q-style', 'v343-q-exams', 'v343-q-pace', 'v343-q-track'];
    // Named one by one, so that the AI key in the same window is never part of it
    const PLANNER_FIELDS = [...PLANNER_CHOICES, ...PLANNER_CHOICES.map(id => `${id}-custom`), 'v344-skeleton-mode', 'v340-ai-planner-notes', 'v340-ai-max-cr', 'v340-ai-allow-summer', 'v344-quiz-extra-notes', 'v343-ai-refine-input'];

    function keepPlannerForm() {
        if (!plannerWindow()) return;
        const fields = { ...((readKept('form') || {}).fields || {}) };
        PLANNER_FIELDS.forEach(id => {
            const el = document.getElementById(id);
            if (el) fields[id] = el.type === 'checkbox' ? el.checked : el.value;
        });
        keep('form', {
            fields,
            interests: [...document.querySelectorAll('#v340-ai-interest-chips .v340-ai-chip.active')].map(b => b.dataset.aiInterest),
            clarify: [...document.querySelectorAll('.v343-ai-clarify-input')].map(inp => ({ question: inp.dataset.question || '', answer: inp.value }))
        });
    }

    function restorePlannerForm() {
        const form = readKept('form');
        if (!form) return;
        Object.entries(form.fields || {}).forEach(([id, value]) => {
            const el = PLANNER_FIELDS.includes(id) && document.getElementById(id);
            if (!el) return;
            if (el.type === 'checkbox') el.checked = Boolean(value);
            else if (el.tagName !== 'SELECT' || [...el.options].some(o => o.value === value)) el.value = value; // a semester that has passed is no longer a choice
        });
        PLANNER_CHOICES.forEach(id => { document.getElementById(`${id}-custom`).hidden = document.getElementById(id).value !== '__custom__'; });
        document.getElementById('v340-ai-max-cr-val').textContent = document.getElementById('v340-ai-max-cr').value;
        document.querySelectorAll('#v340-ai-interest-chips .v340-ai-chip').forEach(b => b.classList.toggle('active', (form.interests || []).includes(b.dataset.aiInterest)));
        renderClarifyQuestions(form.clarify || []);
    }

    const planPrint = (futureSems) => JSON.stringify(futureSems.map(s => [s.semester, s.courses.map(c => c.code).sort()]));
    const planPrintNow = () => planPrint(getManualFutureSkeleton(Number((global.gameState || {}).currentActiveSemester || 3)).manualFutureSems);

    // The courses that are done and the locked semesters are not kept. They are read again, because they can change after the plan was built.
    function keepDraft(draft, uid = getUid()) {
        draft.uid = uid;
        const { lockedSems, doneCodes, electivePool, ...kept } = draft;
        keep('draft', kept, uid);
    }
    function refreshDraft(draft) {
        const gs = global.gameState || {};
        const curSem = Number(gs.currentActiveSemester || 3);
        const lockedSems = JSON.parse(JSON.stringify(getManualFutureSkeleton(curSem).lockedSems));
        const doneCodes = new Set(Object.values(gs.courses || {}).filter(c => c && c.status === 'mastered').map(c => c.code));
        lockedSems.forEach(s => (s.courses || []).forEach(c => doneCodes.add(c.code)));
        const open = (courses) => (Array.isArray(courses) ? courses : []).filter(c => c && c.code && !doneCodes.has(c.code));
        const passed = draft.propSems.filter(s => Number(s.semester) <= curSem);
        draft.propSems = draft.propSems.filter(s => Number(s.semester) > curSem);
        draft.propSems.forEach(s => { s.courses = open(s.courses); });
        draft.removedPool = open([...(draft.removedPool || []), ...passed.flatMap(s => s.courses || [])]);
        draft.lockedSems = lockedSems;
        draft.doneCodes = [...doneCodes];
        draft.electivePool = getElectivePoolSample(doneCodes, []);
        return draft;
    }
    function openKeptDraft() {
        const uid = getUid();
        let draft = global._v340LastAiPlan;
        if (!draft || (draft.uid && draft.uid !== uid)) draft = readKept('draft', uid);
        const usable = draft && Array.isArray(draft.propSems) && refreshDraft(draft).propSems.length;
        global._v340LastAiPlan = usable ? draft : null;
    }
    function setDraft(draft, uid) {
        keepDraft(draft, uid);
        if (uid === getUid()) global._v340LastAiPlan = draft;
    }

    // ---------------- A question to the AI that goes on when the planner window is closed ----------------
    let plannerJob = null;
    const PLANNER_TICK_MS = 5000, PLANNER_TICKS = 72; // 6 minutes without an answer. Time in which the device sleeps does not count.
    const pageVisible = () => new Promise(done => {
        if (!document.hidden) { done(); return; }
        const seen = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', seen); done(); } };
        document.addEventListener('visibilitychange', seen);
    });
    const setPlannerStatus = (text) => {
        const el = document.getElementById('v340-ai-planner-status');
        if (el) el.textContent = text;
    };
    function showPlannerKeyForm() {
        const box = document.getElementById('v341-planner-inline-setup') || document.querySelector('[data-ai-setup-widget="ai-planner-setup"]');
        if (!box) return;
        box.hidden = false;
        box.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    function showPlannerBusy() {
        const busy = Boolean(plannerJob);
        ['v343-ai-ask-clarify', 'v344-load-manual-to-draft', 'v340-ai-restore-plan'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.disabled = busy || el.hasAttribute('data-nothing-to-load');
        });
        const run = document.getElementById('v340-ai-run-planner');
        if (run) run.textContent = busy ? '✕ עצור' : '✨ בנה תוכנית מומלצת';
        const preview = document.getElementById('v340-ai-planner-preview');
        if (preview) preview.inert = busy; // an edit now would be lost when the answer arrives
    }

    // finish(parsed, uid) stores the answer and returns the message for the student
    async function startPlannerJob(kind, firstStatus, question, finish) {
        if (plannerJob) return;
        const uid = getUid();
        const stopper = new AbortController();
        const job = plannerJob = { kind, status: firstStatus };
        const say = (text) => { job.status = text; if (uid === getUid()) setPlannerStatus(text); };
        let giveUp, ticks = 0, wasHidden = document.hidden;
        const stopped = new Promise((_, no) => { giveUp = (text) => { stopper.abort(); no(new Error(text)); }; });
        stopped.catch(() => {});
        job.stop = () => giveUp('הבנייה נעצרה.');
        const timer = setInterval(() => { if (++ticks >= PLANNER_TICKS) giveUp('ה-AI לא ענה. אפשר לנסות שוב.'); }, PLANNER_TICK_MS);
        const watchHidden = () => { if (document.hidden) wasHidden = true; };
        document.addEventListener('visibilitychange', watchHidden);
        keep('run', { kind }, uid);
        say(firstStatus);
        showPlannerBusy();

        let message, done = false, refused = false;
        try {
            let raw;
            for (let left = 2; raw === undefined; left--) {
                try {
                    raw = await Promise.race([callAI({ ...question, jsonMode: true, signal: stopper.signal, onStatus: say }), stopped]);
                } catch (err) {
                    // A phone cuts the connection of an app in the background. Our own messages are in Hebrew, those of the connection are not.
                    if (!left || !wasHidden || stopper.signal.aborted || /[א-ת]/.test(err.message || '')) throw err;
                    await Promise.race([pageVisible(), stopped]);
                    wasHidden = false;
                    say('⏳ החיבור נקטע ברקע, שואל שוב...');
                }
            }
            message = finish(extractJson(raw), uid);
            done = true;
        } catch (err) {
            message = `❌ ${errorText(err)}`;
            refused = Boolean(err.refused);
        }
        clearInterval(timer);
        document.removeEventListener('visibilitychange', watchHidden);
        plannerJob = null;
        keep('run', { message, refused }, uid);
        showPlannerBusy();
        if (uid !== getUid()) return;
        if (plannerWindow()) {
            setPlannerStatus(message);
            if (refused) showPlannerKeyForm();
            renderPlannerDraftPreview();
            keep('run', null, uid);
            return;
        }
        await pageVisible();
        if (plannerWindow() || uid !== getUid() || typeof global.showToastNotification !== 'function') return;
        const text = !done ? message : kind === 'clarify' ? 'שאלות המיקוד מה-AI מוכנות' : 'תוכנית התואר מה-AI מוכנה';
        global.showToastNotification(text, done ? 'success' : 'warning', { action: { text: 'פתח', run: openPlannerBuilder } });
    }

    // Closing by the student: with ✕, beside the window, Escape or "back"
    function closeWindowByUser(id) {
        closeModal(id);
        if (plannerJob && id === 'v340-ai-planner-modal') notify('ה-AI ממשיך לעבוד ברקע. תופיע הודעה כשהוא יסיים.', 'info');
    }

    // ---------------- Tool 1: Auto Degree-Plan Builder (#4 + #11 + v3.4.5) ----------------
    function openPlannerBuilder() {
        const gs = global.gameState || {};
        const curSem = Number(gs.currentActiveSemester || 3);
        const backupKey = AI_BACKUP_PREFIX + getUid();
        const hasBackup = Boolean(localStorage.getItem(backupKey));
        const skel = getManualFutureSkeleton(curSem);
        const deficit = computeMalagAndSportDeficit(skel.lockedSems, skel.manualFutureSems);
        const interests = [
            'רובוטיקה ובקרה',
            'תרמו-זורמים ואנרגיה',
            'תכן מכני וחומרים',
            'מכטרוניקה וחיישנים',
            'חישוב מדעי ואלגוריתמים',
            'ביו-מכניקה'
        ];
        const chillOpts = [];
        for (let s = curSem + 1; s <= 11; s++) chillOpts.push({ v: String(s), l: `סמסטר ${s} (עומס מופחת ~13–14.5 נק״ז)` });

        const cfgNow = loadConfig();
        const provNames = { gemini: 'Google Gemini', openai: 'OpenAI', anthropic: 'Anthropic Claude' };
        const activeMod = cfgNow.model || DEFAULT_MODELS[cfgNow.provider] || DEFAULT_MODELS.gemini;
        const quickModelCacheKey = cfgNow.apiKey ? `v345:${cfgNow.provider}:${cfgNow.apiKey.slice(0, 12)}:${cfgNow.apiKey.length}` : '';
        const quickCachedDisc = quickModelCacheKey && _providerModelsCache.has(quickModelCacheKey) ? _providerModelsCache.get(quickModelCacheKey) : [];
        const quickOpts = getCombinedModelOptions(cfgNow.provider, quickCachedDisc);
        if (!quickOpts.some(o => o.id === activeMod)) quickOpts.unshift({ id: activeMod, label: activeMod });

        const setupBlock = !hasKey()
            ? buildSetupWidgetHtml('ai-planner-setup')
            : `
                <div class="v341-ai-compact-bar" style="flex-wrap:wrap; gap:8px;">
                    <span style="display:inline-flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <span>🟢 מחובר ל-<strong>${esc(provNames[cfgNow.provider] || cfgNow.provider)}</strong></span>
                        <select id="v343-planner-quick-model" class="v343-quick-model-select" dir="ltr" aria-label="בחירת מודל מהירה">
                            ${quickOpts.map(o => `<option value="${esc(o.id)}" ${o.id === activeMod ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                        </select>
                        <button type="button" class="btn btn-xs btn-outline" data-ai-refresh-models="ai-planner-setup" title="רענן רשימת מודלים זמינים">🔄</button>
                    </span>
                    <button type="button" class="btn btn-xs btn-outline" id="v341-toggle-planner-setup">⚙️ הגדרות מפתח</button>
                </div>
                <div id="v341-planner-inline-setup" hidden>${buildSetupWidgetHtml('ai-planner-setup')}</div>
            `;

        const quickSnippets = [
            'משלב עבודה במהלך התואר',
            'שירות מילואים פעיל',
            'איזון מקצועות מתמטיקה וליבה כבדים',
            'עדיפות למעבדות ופרויקטים',
            'מרווח מירבי בין מועדי א׳'
        ];

        const bodyHtml = `
            ${setupBlock}
            <div style="padding:9px 12px; border-radius:10px; background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.35); color:#6ee7b7; font-size:0.8rem; font-weight:600;">
                🔒 קורסים שהושלמו, ציונים וסמסטרים קיימים (סמסטר 1 עד ${curSem}) נעולים ומוגנים — המתכנן משבץ אך ורק סמסטרים עתידיים (${curSem + 1} והלאה).
            </div>
            <div class="v344-skeleton-card">
                <div class="v344-skeleton-head">
                    <span>🧱 שלד התחלתי מהתכנון הידני שלך</span>
                    <span class="v344-skeleton-badge">נמצאו ${skel.courseCount} קורסים ב-${skel.manualFutureSems.length} סמסטרים עתידיים (${skel.electiveCount} בחירה/מל״ג/ספורט)</span>
                </div>
                <div class="v345-deficit-strip">
                    <span class="v345-deficit-pill ${deficit.missingMalagCreditsTotal <= 0 ? 'done' : ''}">
                        🎭 מל״ג לתואר: ${deficit.missingMalagCreditsTotal <= 0 ? 'הושלם ✓' : `חסר ${deficit.missingMalagCreditsTotal} נק״ז (~${deficit.missingMalagCoursesTotal} קורסים)${deficit.plannedFutureMalagCount ? ` • ${deficit.plannedFutureMalagCount} בשלד` : ''}`}
                    </span>
                    <span class="v345-deficit-pill ${deficit.missingSportCoursesTotal <= 0 ? 'done' : ''}">
                        🏃 ספורט לתואר: ${deficit.missingSportCoursesTotal <= 0 ? 'הושלם ✓' : `חסר ${deficit.missingSportCoursesTotal} מתוך ${deficit.requiredSportCourses} קורסים${deficit.plannedFutureSportCourses ? ` • ${deficit.plannedFutureSportCourses} בשלד` : ''}`}
                    </span>
                </div>
                <select id="v344-skeleton-mode" class="notion-filter-btn" style="padding:7px 10px; font-size:0.78rem; width:100%;">
                    <option value="skeleton_keep_and_optimize" selected>📥 השתמש בתכנון הידני שלי כשלד התחלתי — שמור על הקורסים שבחרתי, אזן עומסים והשלם חוסרים</option>
                    <option value="skeleton_strict_courses">📌 שמור בדיוק את הקורסים שבחרתי בתכנון הידני — רק סדר אותם מחדש לפי ההעדפות שלי</option>
                    <option value="fresh_mandatory_only">🔄 בנה מאפס (שמור קורסי חובה בלבד והצע קורסי בחירה חדשים)</option>
                </select>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                    <button type="button" class="btn btn-xs btn-outline" id="v344-load-manual-to-draft" ${skel.manualFutureSems.length ? '' : 'disabled data-nothing-to-load'} style="border-color:rgba(56,189,248,0.55); color:#7dd3fc;">
                        📥 טען את התכנון הידני שלי לטיוטה לעריכה מיידית
                    </button>
                    <span style="font-size:0.72rem; color:#94a3b8;">טעינה מיידית לטיוטה כולל בדיקת קדמים ללא קריאה ל-AI.</span>
                </div>
            </div>
            <div>
                <div style="font-size:0.82rem; font-weight:700; margin-bottom:6px;">1. אילו תחומי בחירה מעניינים אותך?</div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;" id="v340-ai-interest-chips">
                    ${interests.map(i => `<button type="button" class="v340-ai-chip" data-ai-interest="${esc(i)}">${esc(i)}</button>`).join('')}
                </div>
                <div class="v343-ai-snippet-row">
                    ${quickSnippets.map(sn => `<button type="button" class="v343-ai-snippet-chip" data-ai-note-snippet="${esc(sn)}">+ ${esc(sn)}</button>`).join('')}
                </div>
                <textarea id="v340-ai-planner-notes" class="v343-ai-textarea" rows="3" placeholder="כתוב הוראות מפורטות, קורסים שתרצה לכלול או לדחות, אילוצי עבודה/מילואים וכל דגש אישי לתכנון..."></textarea>
            </div>
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap:10px;">
                <label style="display:flex; flex-direction:column; gap:4px; font-size:0.78rem; color:#cbd5e1;">
                    2. מתי לשבץ ספורט / מל״ג / בחירה?
                    ${customSelectHtml('v340-ai-elective-timing', [
                        { v: 'balanced', l: 'פיזור מאוזן לאורך התואר', selected: true },
                        { v: 'core_first_late_gened', l: 'קודם להתמקד בקורסי חובה — מל״ג וספורט בסמסטרים מתקדמים' },
                        { v: 'early_gened', l: 'ספורט ומל״ג מוקדם, בחירה פקולטית בשנים ג׳-ד׳' },
                        { v: 'relief_anchors', l: 'כעוגני הקלה בסמסטרים כבדים' }
                    ], 'פרט מתי ואיך לשבץ ספורט/מל״ג/בחירה...')}
                </label>
                <label style="display:flex; flex-direction:column; gap:4px; font-size:0.78rem; color:#cbd5e1;">
                    3. סך סמסטרים יעד לתואר
                    ${customSelectHtml('v340-ai-total-sems', [
                        { v: '8', l: '8 סמסטרים (רגיל)', selected: true },
                        { v: '9', l: '9 סמסטרים (+1 סמסטר מרווח)' },
                        { v: '10', l: '10 סמסטרים (+2 סמסטרים רגוע)' },
                        { v: '11', l: '11 סמסטרים (פריסה רחבה לעבודה/מילואים)' },
                        { v: 'flexible', l: 'גמיש — תוסיף סמסטר או שניים במידת הצורך לאיזון עומס' }
                    ], 'פרט כמה סמסטרים מתאימים לך ולמה...')}
                </label>
                <label style="display:flex; flex-direction:column; gap:6px; font-size:0.78rem; color:#cbd5e1;">
                    <span style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                        <span>4. עומס מקסימלי לסמסטר</span>
                        <strong style="color:#38bdf8; white-space:nowrap;"><span id="v340-ai-max-cr-val">19.5</span> נק״ז</strong>
                    </span>
                    <input type="range" id="v340-ai-max-cr" min="12" max="30" step="0.5" value="19.5">
                </label>
                <label style="display:flex; flex-direction:column; gap:4px; font-size:0.78rem; color:#cbd5e1;">
                    5. סמסטר רגיעה / מילואים / הורדת עומס
                    ${customSelectHtml('v340-ai-chill-sem', [
                        { v: '', l: 'ללא', selected: true },
                        ...chillOpts
                    ], 'פרט באיזה סמסטר תרצה להוריד עומס ולמה...')}
                </label>
            </div>
            <details class="v343-ai-quiz-box" open>
                <summary>🧭 שאלון הכוונה חכם להתאמה אישית (בכל שאלה ניתן לבחור ״אחר״ ולפרט בכתב)</summary>
                <div class="v343-ai-quiz-grid">
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.75rem; color:#cbd5e1;">
                        שילוב עבודה / מילואים
                        ${customSelectHtml('v343-q-work', [
                            { v: 'full_student', l: 'לימודים מלאים ללא עבודה קבועה', selected: true },
                            { v: 'part_work_15', l: 'משרת סטודנט (~10–15 שעות בשבוע)' },
                            { v: 'heavy_work_20', l: 'עבודה אינטנסיבית (20+ שעות בשבוע)' },
                            { v: 'frequent_miluim', l: 'שירות מילואים תכוף / פוטנציאל צו' }
                        ], 'פרט מתי ואיך אתה משלב עבודה או מילואים...')}
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.75rem; color:#cbd5e1;">
                        סגנון למידה מועדף
                        ${customSelectHtml('v343-q-style', [
                            { v: 'balanced', l: 'מאוזן (תיאוריה + מעבדות)', selected: true },
                            { v: 'hands_on_labs', l: 'מעשי (מעבדות, תכן ופרויקטים)' },
                            { v: 'analytical_theory', l: 'אנליטי ותיאורטי (מתמטיקה/חישוב)' }
                        ], 'פרט סגנון למידה מועדף...')}
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.75rem; color:#cbd5e1;">
                        צפיפות מבחנים סופיים
                        ${customSelectHtml('v343-q-exams', [
                            { v: 'balanced_3_4', l: '3–4 מבחנים מאוזנים בסמסטר', selected: true },
                            { v: 'min_exams_projects', l: 'פחות מבחנים (עדיפות לקורסי פרויקט/מעבדה)' },
                            { v: 'fast_graduation', l: 'דגש על סיום מהיר גם עם לוח צפוף' }
                        ], 'פרט מגבלת מבחנים או מועדים...')}
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.75rem; color:#cbd5e1;">
                        פיזור עומס לאורך התואר
                        ${customSelectHtml('v343-q-pace', [
                            { v: 'steady', l: 'עומס קבוע ויציב', selected: true },
                            { v: 'front_load_easy_end', l: 'כבד יותר מוקדם ← רגוע בשנה האחרונה' },
                            { v: 'gradual_ramp', l: 'כניסה הדרגתית ← עומס גבוה יותר בהמשך' }
                        ], 'פרט איך תרצה לפזר את העומס בין הסמסטרים...')}
                    </label>
                    <label style="display:flex; flex-direction:column; gap:4px; font-size:0.75rem; color:#cbd5e1;">
                        יעד המשך / פרויקט גמר
                        ${customSelectHtml('v343-q-track', [
                            { v: 'industry_design', l: 'תעשייה, תכן ופיתוח מוצרים', selected: true },
                            { v: 'research_msc', l: 'מחקר / תואר שני' },
                            { v: 'undecided_explore', l: 'עדיין מתלבט — מעדיף לשלב טעימות מגוונות' }
                        ], 'פרט כיוון מקצועי או תחום פרויקט...')}
                    </label>
                </div>
                <label class="v344-quiz-extra-wrap">
                    <span>📝 פירוט חופשי נוסף לשאלון (אילוצי לו״ז, שינוי עומס בין שנים או דגשים אישיים):</span>
                    <input type="text" id="v344-quiz-extra-notes" class="v344-custom-q-input" placeholder="למשל: אילוצי לו״ז, שינוי עומס בין שנים או דגשים אישיים..." style="margin-top:0;">
                </label>
            </details>
            <label style="display:flex; align-items:center; gap:8px; font-size:0.8rem; color:#cbd5e1; cursor:pointer;">
                <input type="checkbox" id="v340-ai-allow-summer" style="width:16px; height:16px;">
                אפשר להמליץ על סמסטר קיץ במידת הצורך כדי לאזן עומס
            </label>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <button type="button" class="btn btn-sm btn-primary" id="v340-ai-run-planner">✨ בנה תוכנית מומלצת</button>
                <button type="button" class="btn btn-sm btn-outline" id="v343-ai-ask-clarify" style="border-color:rgba(56,189,248,0.45); color:#7dd3fc;">🤔 שאל אותי שאלות מיקוד נוספות (AI)</button>
                ${hasBackup ? `<button type="button" class="btn btn-sm btn-outline" id="v340-ai-restore-plan" style="border-color:#f59e0b; color:#fbbf24;">↩️ שחזר תוכנית קודמת</button>` : ''}
                <span id="v340-ai-planner-status" style="font-size:0.8rem; color:#94a3b8;"></span>
            </div>
            <div id="v343-ai-clarify-container"></div>
            <div id="v340-ai-planner-preview"></div>
        `;

        openResultModal({
            id: 'v340-ai-planner-modal',
            title: '✨ מתכנן תואר אוטומטי (AI)',
            subtitle: 'מתבסס על קטלוג הקורסים, הקדמים, הנק״ז והקורסים שכבר סיימת בסמסטרו ME',
            bodyHtml
        });
        hydrateLiveModelsInDom();
        restorePlannerForm();
        openKeptDraft();
        if (!plannerJob || plannerJob.kind !== 'plan') renderPlannerDraftPreview();
        const run = readKept('run');
        if (plannerJob) setPlannerStatus(plannerJob.status);
        else if (run) {
            setPlannerStatus(run.message || '⚠️ הבנייה הקודמת נעצרה כי האפליקציה נסגרה. ההגדרות נשמרו, ואפשר להפעיל אותה שוב.');
            keep('run', null);
        }
        showPlannerBusy();
        if (plannerJob || run) document.getElementById('v340-ai-planner-status').scrollIntoView({ block: 'center', behavior: 'instant' }); // the news, and the plan under it
        if (!plannerJob && run && run.refused) showPlannerKeyForm();
    }

    function collectPlannerPreferences() {
        const selectedInterests = [...document.querySelectorAll('#v340-ai-interest-chips .v340-ai-chip.active')].map(b => b.dataset.aiInterest);
        const freeNotes = (document.getElementById('v340-ai-planner-notes')?.value || '').trim();
        const timing = readSelectOrCustom('v340-ai-elective-timing', 'v340-ai-elective-timing-custom') || 'balanced';
        const totalSemsRaw = readSelectOrCustom('v340-ai-total-sems', 'v340-ai-total-sems-custom') || '8';
        const totalSemsNum = Number(totalSemsRaw);
        const totalSems = Number.isFinite(totalSemsNum) && totalSemsNum >= 4 && totalSemsNum <= 14 ? totalSemsNum : totalSemsRaw;
        const maxCredits = Number(document.getElementById('v340-ai-max-cr')?.value || 19.5);
        const chillSem = readSelectOrCustom('v340-ai-chill-sem', 'v340-ai-chill-sem-custom') || '';
        const allowSummer = Boolean(document.getElementById('v340-ai-allow-summer')?.checked);
        const skeletonMode = document.getElementById('v344-skeleton-mode')?.value || 'skeleton_keep_and_optimize';
        const questionnaire = {
            workOrMiluim: readSelectOrCustom('v343-q-work', 'v343-q-work-custom') || 'full_student',
            learningStyle: readSelectOrCustom('v343-q-style', 'v343-q-style-custom') || 'balanced',
            examDensity: readSelectOrCustom('v343-q-exams', 'v343-q-exams-custom') || 'balanced_3_4',
            loadPace: readSelectOrCustom('v343-q-pace', 'v343-q-pace-custom') || 'steady',
            careerTrack: readSelectOrCustom('v343-q-track', 'v343-q-track-custom') || 'industry_design',
            extraWrittenNotes: (document.getElementById('v344-quiz-extra-notes')?.value || '').trim()
        };
        const clarifyAnswers = [...document.querySelectorAll('.v343-ai-clarify-input')]
            .map(inp => ({ question: inp.dataset.question || '', answer: String(inp.value || '').trim() }))
            .filter(item => item.answer);
        return { selectedInterests, freeNotes, timing, totalSems, maxCredits, chillSem, allowSummer, skeletonMode, questionnaire, clarifyAnswers };
    }

    function getElectivePoolSample(doneCodes, futureMandatory) {
        const done = doneCodes || new Set();
        const used = new Set((futureMandatory || []).map(m => String(m.code)));
        const seen = new Set();
        const rawList = [];

        if (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ELECTIVE_CATALOG && typeof global.PLANNER_CATALOG.ELECTIVE_CATALOG === 'object') {
            Object.entries(global.PLANNER_CATALOG.ELECTIVE_CATALOG).forEach(([listKey, items]) => {
                if (Array.isArray(items)) {
                    items.forEach(c => rawList.push({ ...c, list: c.list || listKey }));
                }
            });
        } else if (Array.isArray(global.PLANNER_CATALOG)) {
            rawList.push(...global.PLANNER_CATALOG);
        } else if (Array.isArray(global.COURSE_CATALOG)) {
            rawList.push(...global.COURSE_CATALOG);
        }

        return rawList
            .filter(c => {
                if (!c || !c.code) return false;
                const code = String(c.code);
                if (done.has(code) || used.has(code) || seen.has(code)) return false;
                seen.add(code);
                return true;
            })
            .slice(0, 80)
            .map(c => ({
                code: String(c.code),
                name: String(c.name || c.code),
                credits: Number(c.credits) || 2,
                list: String(c.list || c.type || 'elective'),
                cluster: c.cluster || ''
            }));
    }

    function renderClarifyQuestions(items) {
        const host = document.getElementById('v343-ai-clarify-container');
        if (!host) return;
        host.innerHTML = !items.length ? '' : `
            <div class="v343-ai-clarify-box">
                <div style="font-size:0.8rem; font-weight:800; color:#7dd3fc;">🤔 שאלות מיקוד מה-AI (התשובות ייכנסו אוטומטית לבניית התוכנית):</div>
                ${items.map((item, i) => `
                    <label class="v343-ai-clarify-item">
                        <span>${i + 1}. ${esc(item.question)}</span>
                        <input type="text" class="v343-ai-clarify-input notion-filter-btn" data-question="${esc(item.question)}" value="${esc(item.answer)}" placeholder="תשובה קצרה..." style="padding:6px 9px; font-size:0.78rem;">
                    </label>
                `).join('')}
            </div>
        `;
    }

    function askClarifyingQuestions() {
        if (!hasKey()) {
            setPlannerStatus('⚠️ חבר קודם מפתח API בחלק העליון.');
            return;
        }
        const prefs = collectPlannerPreferences();
        const curSem = Number((global.gameState || {}).currentActiveSemester || 3);
        startPlannerJob('clarify', '⏳ מכין 3 שאלות מיקוד אישיות...', {
            systemPrompt: 'You are a Technion ME academic advisor. Return ONLY valid JSON: { "questions": ["q1", "q2", "q3"] }. Write 3 short, specific Hebrew follow-up questions to tailor the student degree plan better.',
            userPrompt: `Active semester: ${curSem}. Preferences so far: ${JSON.stringify(prefs)}`
        }, (parsed, uid) => {
            const clarify = (Array.isArray(parsed.questions) ? parsed.questions.slice(0, 3) : []).map(q => ({ question: String(q), answer: '' }));
            if (!clarify.length) throw new Error('לא חזרו שאלות מה-AI.');
            keep('form', { ...readKept('form', uid), clarify }, uid);
            if (uid === getUid()) renderClarifyQuestions(clarify);
            return '✓ ענה על השאלות למעלה ולחץ ״בנה תוכנית מומלצת״!';
        });
    }

    function renderPlannerDraftPreview() {
        const previewEl = document.getElementById('v340-ai-planner-preview');
        const draft = global._v340LastAiPlan;
        if (!previewEl || !draft || !Array.isArray(draft.propSems)) return;
        const maxCredits = Number(document.getElementById('v340-ai-max-cr')?.value || draft.maxCredits || 19.5);
        draft.removedPool = Array.isArray(draft.removedPool) ? draft.removedPool : [];
        const assignedCodes = new Set();
        draft.propSems.forEach(s => (s.courses || []).forEach(c => assignedCodes.add(String(c.code))));
        const addableCatalog = (Array.isArray(draft.electivePool) ? draft.electivePool : []).filter(c => !assignedCodes.has(String(c.code)));
        const semNums = draft.propSems.map(s => Number(s.semester));
        const prereqAudit = validateAndRepairDraftPrerequisites(draft.lockedSems || [], draft.propSems, false);
        const repairsNote = (Array.isArray(draft.autoRepairs) && draft.autoRepairs.length)
            ? `<div style="margin-top:4px; font-weight:600; font-size:0.72rem; color:#e2e8f0;">🔧 תוקן אוטומטית: ${draft.autoRepairs.slice(0, 4).map(esc).join(' • ')}</div>`
            : '';

        previewEl.innerHTML = `
            ${draft.planPrint && draft.planPrint !== planPrintNow() ? '<div class="v345-prereq-banner warn">📝 התכנון הידני שלך השתנה מאז שהטיוטה נבנתה. החלת הטיוטה תחליף את הסמסטרים העתידיים שבו.</div>' : ''}
            <div class="v345-prereq-banner ${prereqAudit.violationCount === 0 ? 'ok' : 'warn'}">
                ${prereqAudit.violationCount === 0
                    ? '🟢 בדיקת קדמים אוטומטית: כל הקורסים בטיוטה עומדים בדרישות הקדם והצמודים!'
                    : `⚠️ בדיקת קדמים אוטומטית: זוהו ${prereqAudit.violationCount} התנגשויות קדמים/סדר בטיוטה (מסומנות בכתום בכרטיסים למטה).`}
                ${repairsNote}
            </div>
            ${draft.malagSportAdvice ? `<div class="v345-malag-advice-box"><strong>🎯 המלצת שיבוץ מל״ג וספורט לפי החוסר המדויק שלך:</strong> ${esc(draft.malagSportAdvice)}</div>` : ''}
            <div class="v340-ai-output" style="margin-bottom:10px;"><strong>💡 למה התוכנית בנויה כך:</strong>\n${esc(draft.summary || '')}</div>
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
                <span style="font-size:0.78rem; color:#94a3b8;">✏️ ניתן להזיז כל קורס בין סמסטרים, להסיר, להוסיף קורס חדש או לבקש שינוי מה-AI לפני ההחלה:</span>
                <button type="button" class="btn btn-xs btn-outline" id="v343-draft-add-sem">+ הוסף סמסטר נוסף לטיוטה</button>
            </div>
            <div class="v340-ai-sem-grid">
                ${draft.propSems.map(s => {
                    const cr = (s.courses || []).reduce((acc, c) => acc + (Number(c.credits) || 0), 0);
                    const over = cr > maxCredits + 0.01;
                    const addOptions = [
                        ...draft.removedPool.map(c => ({ ...c, _src: 'removed' })),
                        ...addableCatalog.slice(0, 35).map(c => ({ ...c, _src: 'cat' }))
                    ];
                    return `
                        <div class="v343-draft-sem-card ${over ? 'overloaded' : ''}">
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; font-weight:800; color:${over ? '#fbbf24' : '#38bdf8'};">
                                <span>${esc(!s.title || /^סמסטר \d+$/.test(s.title.trim()) ? window.semesterName(s.semester) : s.title)}</span>
                                <span style="font-family:monospace; font-size:0.8rem;">${cr.toFixed(1)} נק״ז ${over ? '⚠️' : ''}</span>
                            </div>
                            ${s.rationale ? `<div style="font-size:0.71rem; color:#94a3b8;">${esc(s.rationale)}</div>` : ''}
                            <div style="display:flex; flex-direction:column; gap:5px;">
                                ${(s.courses || []).map(c => {
                                    const pWarns = prereqAudit.violationsMap[`${Number(s.semester)}:${c.code}`] || [];
                                    const isMalag = isMalagCourseItem(c);
                                    const isSport = isSportCourseItem(c);
                                    const catTag = isSport
                                        ? '<span class="v345-course-cat-tag sport">🏃 ספורט</span>'
                                        : (isMalag ? '<span class="v345-course-cat-tag">🎭 מל״ג</span>' : '');
                                    return `
                                    <div class="v343-draft-course-row ${pWarns.length ? 'has-prereq-warn' : ''}">
                                        <div class="v343-draft-course-info">
                                            <span class="v343-draft-course-name" title="${esc(c.name || c.code)}">${esc(c.name || c.code)}${catTag}</span>
                                            <span class="v343-draft-course-meta">${esc(c.code)} • ${Number(c.credits || 0).toFixed(1)} נק״ז</span>
                                            ${pWarns.length ? `<span class="v345-course-prereq-warn">⚠️ חסר קדם: ${esc(pWarns.slice(0, 2).join(', '))}</span>` : ''}
                                        </div>
                                        <div class="v343-draft-course-actions">
                                            <select class="v343-draft-move-sem" data-from-sem="${Number(s.semester)}" data-course-code="${esc(c.code)}" title="העבר לסמסטר אחר">
                                                ${semNums.map(sn => `<option value="${sn}" ${sn === Number(s.semester) ? 'selected' : ''}>סמ׳ ${sn}</option>`).join('')}
                                            </select>
                                            <button type="button" class="v343-draft-remove-btn" data-v343-draft-remove="${Number(s.semester)}:${esc(c.code)}" title="הסר קורס מהסמסטר">✕</button>
                                        </div>
                                    </div>`;
                                }).join('') || '<div style="font-size:0.72rem; color:#64748b; text-align:center; padding:6px 0;">אין קורסים בסמסטר זה</div>'}
                            </div>
                            ${addOptions.length ? `
                                <select class="v343-draft-add-course" data-target-sem="${Number(s.semester)}">
                                    <option value="">+ הוסף קורס לסמסטר ${Number(s.semester)}...</option>
                                    ${addOptions.map(c => `<option value="${esc(c.code)}" data-src="${c._src}">${c._src === 'removed' ? '↩️ ' : ''}${esc(c.name || c.code)} (${Number(c.credits || 0).toFixed(1)})</option>`).join('')}
                                </select>
                            ` : ''}
                        </div>
                    `;
                }).join('')}
            </div>
            ${draft.removedPool.length ? `
                <div class="v343-draft-removed-pool">
                    <strong>📦 קורסים שהוסרו מהטיוטה (${draft.removedPool.length}) — לחץ להחזרה לסמסטר הראשון הפנוי:</strong>
                    <div class="v343-draft-removed-chips">
                        ${draft.removedPool.map(c => `<button type="button" class="v343-ai-snippet-chip" data-v343-draft-restore="${esc(c.code)}">+ ${esc(c.name || c.code)} (${Number(c.credits || 0).toFixed(1)})</button>`).join('')}
                    </div>
                </div>
            ` : ''}
            <div class="v343-draft-refine-bar">
                <div style="font-size:0.78rem; font-weight:700; color:#ddd6fe;">💬 רוצה שה-AI יבצע שינוי בטיוטה הזו?</div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <input type="text" id="v343-ai-refine-input" class="notion-filter-btn" placeholder="למשל: תעביר מעבדה מסמסטר 5 ל-6, ותוריד את סמסטר 4 ל-16 נק״ז..." style="flex:1; min-width:220px; padding:7px 10px; font-size:0.8rem;">
                    <button type="button" class="btn btn-sm btn-outline" id="v343-ai-refine-btn" style="border-color:rgba(148,163,184,0.4); color:var(--text-light);">🔄 עדכן טיוטה ב-AI</button>
                </div>
            </div>
            <div style="display:flex; gap:8px; margin-top:12px; flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" id="v340-ai-apply-plan">✅ החל על סמסטרים עתידיים בלבד</button>
                <span style="font-size:0.74rem; color:#94a3b8; align-self:center;">(נשמר גיבוי אוטומטי לפני ההחלה לשחזור בלחיצה אחת)</span>
            </div>
        `;
        document.getElementById('v343-ai-refine-input').value = ((readKept('form') || {}).fields || {})['v343-ai-refine-input'] || '';
        keepDraft(draft); // every change of the draft ends here
    }

    function refineAiDraft() {
        const draft = global._v340LastAiPlan;
        const req = (document.getElementById('v343-ai-refine-input')?.value || '').trim();
        if (!draft || !req) {
            setPlannerStatus('⚠️ כתוב מה תרצה לשנות בטיוטה.');
            return;
        }
        const curSem = Number((global.gameState || {}).currentActiveSemester || 3);
        const doneCodes = draft.doneCodes ? new Set(draft.doneCodes) : new Set();
        startPlannerJob('refine', '⏳ מעדכן את הטיוטה לפי הבקשה שלך...', {
            systemPrompt: 'You are an expert Technion Mechanical Engineering academic advisor. Modify the provided future degree-plan draft strictly according to the student edit instruction. Respond ONLY with valid JSON matching { "summary": "Hebrew summary of what changed", "semesters": [{ "semester": number, "isSummer": boolean, "title": "string", "rationale": "string", "courses": [{ "code": "...", "name": "...", "credits": number, "type": "...", "list": "" }] }] }.',
            userPrompt: `Locked semesters: 1..${curSem} (DO NOT touch codes: ${JSON.stringify([...doneCodes])}).\nCurrent draft:\n${JSON.stringify(draft.propSems)}\nRemoved pool:\n${JSON.stringify(draft.removedPool || [])}\nAvailable electives:\n${JSON.stringify((draft.electivePool || []).slice(0, 40))}\nStudent edit request: ${req}`
        }, (parsed, uid) => {
            const nextSems = Array.isArray(parsed.semesters) ? parsed.semesters.filter(s => Number(s.semester) > curSem) : [];
            if (!nextSems.length) throw new Error('לא הוחזרו סמסטרים תקינים מה-AI.');
            nextSems.forEach(s => {
                s.courses = (Array.isArray(s.courses) ? s.courses : []).filter(c => c && c.code && !doneCodes.has(c.code));
            });
            const repairRes = validateAndRepairDraftPrerequisites(draft.lockedSems || [], nextSems, true);
            const form = readKept('form', uid);
            if (form && form.fields) { form.fields['v343-ai-refine-input'] = ''; keep('form', form, uid); }
            setDraft({
                ...draft,
                propSems: nextSems,
                summary: parsed.summary || draft.summary,
                malagSportAdvice: parsed.malagSportAdvice || draft.malagSportAdvice || '',
                autoRepairs: repairRes.autoRepairs,
                removedPool: []
            }, uid);
            return repairRes.autoRepairs.length ? `✓ הטיוטה עודכנה ותוקנו אוטומטית ${repairRes.autoRepairs.length} סדרי קדמים!` : '✓ הטיוטה עודכנה! תוכל להמשיך לערוך או להחיל.';
        });
    }

    function runPlannerBuilder() {
        if (!hasKey()) {
            setPlannerStatus('⚠️ חבר קודם מפתח API בחלק העליון של החלון.');
            return;
        }
        const gs = global.gameState || {};
        const curSem = Number(gs.currentActiveSemester || 3);
        const skel = getManualFutureSkeleton(curSem);
        const lockedSems = skel.lockedSems;
        const futureExistingSems = skel.manualFutureSems;
        const deficit = computeMalagAndSportDeficit(lockedSems, futureExistingSems);

        const doneCodes = new Set(Object.values(gs.courses || {}).filter(c => c && c.status === 'mastered').map(c => c.code));
        lockedSems.forEach(s => (s.courses || []).forEach(c => doneCodes.add(c.code)));

        const futureWithPrereqs = futureExistingSems.map(s => ({
            ...s,
            courses: (s.courses || []).map(c => {
                const full = lookupAuthoritativeCourse(c);
                return {
                    ...c,
                    prereqs: Array.isArray(full.prereqs) ? full.prereqs : [],
                    coreqs: Array.isArray(full.coreqs) ? full.coreqs : []
                };
            })
        }));

        const futureMandatory = [];
        futureWithPrereqs.forEach(s => (s.courses || []).forEach(c => {
            if (!doneCodes.has(c.code)) {
                futureMandatory.push({ code: c.code, name: c.name, credits: Number(c.credits) || 0, type: c.type || 'core', list: c.list || '', origSem: s.semester, prereqs: c.prereqs, coreqs: c.coreqs });
            }
        }));

        const electivePool = getElectivePoolSample(doneCodes, futureMandatory).map(c => {
            const full = lookupAuthoritativeCourse(c);
            return { ...c, prereqs: Array.isArray(full.prereqs) ? full.prereqs : [], coreqs: Array.isArray(full.coreqs) ? full.coreqs : [] };
        });
        const prefs = collectPlannerPreferences();

        const print = planPrint(futureExistingSems);
        document.getElementById('v340-ai-planner-preview').innerHTML = '';

        const modeInstruction = prefs.skeletonMode === 'skeleton_strict_courses'
            ? 'STRICT MANUAL SKELETON: Keep the exact courses the student placed in manualFutureSems; reorganize their semesters to satisfy preferences without dropping or replacing chosen courses unless impossible.'
            : (prefs.skeletonMode === 'fresh_mandatory_only'
                ? 'FRESH PLAN: Keep mandatory courses only and propose fresh electives/MALAG/sports from catalog matching interests.'
                : 'MANUAL SKELETON BASELINE: Treat manualFutureSems as the student hand-crafted starting skeleton. Preserve their chosen electives & mandatory courses, keep preferred placements unless prerequisites or student rules justify shifting them (explain every shift in rationale!), and fill remaining credit/list gaps.');

        const systemPrompt = 'You are an expert Technion Mechanical Engineering academic advisor. Strictly respect every prerequisite (prereqs MUST be completed in an EARLIER semester; coreqs in same or earlier semester) and Capstone 1 (>= 110 prior credits, semester >= 7) before Capstone 2. Respond ONLY with valid JSON (no markdown fences) matching the exact schema requested. Write all explanations in concise, clear Hebrew.';
        const userPrompt = `
Student completed/locked semesters: 1..${curSem} (DO NOT modify or reschedule any code in locked list!).
Locked/completed course codes: ${JSON.stringify([...doneCodes])}
Planning mode: ${modeInstruction}
EXACT remaining degree deficits to schedule across future semesters:
- MALAG (humanities): missing ${deficit.missingMalagCreditsTotal} credits (~${deficit.missingMalagCoursesTotal} courses of 2.0 cr each; already in manual skeleton: ${deficit.plannedFutureMalagCount}). Schedule strictly the exact missing amount — use real catalog MALAG courses or placeholder objects { "code": "MALAG-REC-1", "name": "מל״ג מומלץ (בחירה הומניסטית)", "credits": 2.0, "type": "humanities", "list": "MALAG" }.
- SPORTS (physical education): missing ${deficit.missingSportCoursesTotal} courses (out of ${deficit.requiredSportCourses}; already in manual skeleton: ${deficit.plannedFutureSportCourses}). Schedule strictly the exact missing amount — use real catalog SPORTS courses or placeholder objects { "code": "SPORT-REC-1", "name": "קורס ספורט מומלץ (חינוך גופני)", "credits": 1.0, "type": "sports", "list": "SPORTS" }.

Manual future plan skeleton (semester-by-semester WITH explicit prereqs & coreqs):
${JSON.stringify(futureWithPrereqs)}
Available elective/malag/sports sample from Semestero catalog (WITH explicit prereqs & coreqs):
${JSON.stringify(electivePool)}

Student preferences & questionnaire:
- Interests: ${prefs.selectedInterests.join(', ') || 'none selected'}
- Detailed notes: ${prefs.freeNotes || 'none'}
- Guided questionnaire answers (verbatim): ${JSON.stringify(prefs.questionnaire)}
- Additional clarifying Q&A: ${JSON.stringify(prefs.clarifyAnswers)}
- Sports/MALAG/Electives timing: ${prefs.timing}
- Target total semesters: ${prefs.totalSems} (plan ONLY semesters > ${curSem})
- Max credits per normal semester: ${prefs.maxCredits}
- Chill/low-load note: ${prefs.chillSem || 'none'}
- Allow summer semester: ${prefs.allowSummer}

Return JSON strictly in this schema:
{
  "summary": "הסבר קצר בעברית למה החלוקה הזו מאוזנת ונכונה (ואם הזזת קורסים מהשלד הידני — למה)",
  "malagSportAdvice": "הסבר קצר ומדויק באיזה סמסטרים מומלץ לקחת כל קורס מל״ג וספורט חסר ולמה",
  "semesters": [
    {
      "semester": ${curSem + 1},
      "isSummer": false,
      "title": "סמסטר ${curSem + 1}",
      "rationale": "נימוק קצר לסמסטר זה",
      "courses": [{ "code": "...", "name": "...", "credits": 3.0, "type": "core", "list": "" }]
    }
  ]
}`;

        startPlannerJob('plan', '⏳ מחשב תוכנית, בודק חוסרי מל״ג/ספורט ומוודא קדמים... אפשר לסגור את החלון בינתיים.', { systemPrompt, userPrompt }, (parsed, uid) => {
            const propSems = Array.isArray(parsed.semesters) ? parsed.semesters.filter(s => Number(s.semester) > curSem) : [];
            if (!propSems.length) throw new Error('לא הוחזרו סמסטרים עתידיים מה-AI.');

            // Sanitize: never duplicate completed/locked courses & deterministically verify/repair prerequisites
            propSems.forEach(s => {
                s.courses = (Array.isArray(s.courses) ? s.courses : []).filter(c => c && c.code && !doneCodes.has(c.code));
            });
            const repairRes = validateAndRepairDraftPrerequisites(lockedSems, propSems, true);

            setDraft({
                lockedSems,
                propSems,
                removedPool: [],
                electivePool,
                doneCodes: [...doneCodes],
                maxCredits: prefs.maxCredits,
                summary: parsed.summary || '',
                malagSportAdvice: parsed.malagSportAdvice || '',
                autoRepairs: repairRes.autoRepairs,
                planPrint: print
            }, uid);
            return repairRes.autoRepairs.length
                ? `✓ התוכנית מוכנה! (תוקנו אוטומטית ${repairRes.autoRepairs.length} סדרי קדמים)`
                : '✓ התוכנית מוכנה ועברה בדיקת קדמים!';
        });
    }

    function applyAiPlan() {
        const draft = global._v340LastAiPlan;
        if (!draft || !global.DegreePlanner || typeof global.DegreePlanner.adoptPlanFromState !== 'function') {
            notify('לא נמצאה תוכנית להחלה', 'warning');
            return;
        }
        refreshDraft(draft); // the locked semesters as they are now, not as they were when the plan was built
        const backupKey = AI_BACKUP_PREFIX + getUid();
        try {
            const curPlan = global.DegreePlanner.getCustomPlan() || [];
            const curUnassigned = (typeof global.DegreePlanner.getUnassignedCourses === 'function') ? (global.DegreePlanner.getUnassignedCourses() || []) : [];
            localStorage.setItem(backupKey, JSON.stringify({ plan: curPlan, unassigned: curUnassigned, ts: Date.now() }));
        } catch (_) {}

        const usedCodes = new Set();
        (draft.lockedSems || []).forEach(s => (s.courses || []).forEach(c => usedCodes.add(String(c.code))));
        (draft.propSems || []).forEach(s => (s.courses || []).forEach(c => usedCodes.add(String(c.code))));
        const catMalags = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ELECTIVE_CATALOG && Array.isArray(global.PLANNER_CATALOG.ELECTIVE_CATALOG.MALAG))
            ? global.PLANNER_CATALOG.ELECTIVE_CATALOG.MALAG.filter(m => m && !usedCodes.has(String(m.code)))
            : [];
        const catSports = (global.PLANNER_CATALOG && global.PLANNER_CATALOG.ELECTIVE_CATALOG && Array.isArray(global.PLANNER_CATALOG.ELECTIVE_CATALOG.SPORTS))
            ? global.PLANNER_CATALOG.ELECTIVE_CATALOG.SPORTS.filter(sp => sp && !usedCodes.has(String(sp.code)))
            : [];
        const mapPlaceholderCourse = (c) => {
            const rawCode = String(c.code || '');
            if (/^MALAG-REC/i.test(rawCode) && catMalags.length > 0) {
                const picked = catMalags.shift();
                usedCodes.add(String(picked.code));
                return { code: String(picked.code), name: String(picked.name || c.name), credits: Number(picked.credits || c.credits) || 2, type: 'humanities', list: 'MALAG' };
            }
            if (/^SPORT-REC/i.test(rawCode) && catSports.length > 0) {
                const picked = catSports.shift();
                usedCodes.add(String(picked.code));
                return { code: String(picked.code), name: String(picked.name || c.name), credits: Number(picked.credits || c.credits) || 1, type: 'sports', list: 'SPORTS' };
            }
            return {
                code: rawCode,
                name: String(c.name || rawCode),
                credits: Number(c.credits) || 2,
                type: c.type || 'elective',
                list: c.list || ''
            };
        };

        const merged = [
            ...JSON.parse(JSON.stringify(draft.lockedSems)),
            ...draft.propSems.map(s => ({
                semester: Number(s.semester),
                isSummer: Boolean(s.isSummer),
                type: s.isSummer ? 'summer' : 'regular',
                title: s.title || `סמסטר ${s.semester}`,
                targetCredits: 20.0,
                courses: s.courses.map(mapPlaceholderCourse)
            }))
        ];
        global.DegreePlanner.adoptPlanFromState(merged, []);
        draft.planPrint = planPrintNow();
        keepDraft(draft);
        closeModal('v340-ai-planner-modal');
        notify('✓ התוכנית הוחלה על הסמסטרים העתידיים (סמסטרים קיימים נשמרו נעולים + גיבוי נשמר)!', 'success');
    }

    function restoreBackupPlan() {
        const backupKey = AI_BACKUP_PREFIX + getUid();
        try {
            const raw = localStorage.getItem(backupKey);
            if (!raw) { notify('אין גיבוי קודם לשחזור', 'info'); return; }
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed.plan) && global.DegreePlanner && typeof global.DegreePlanner.adoptPlanFromState === 'function') {
                global.DegreePlanner.adoptPlanFromState(parsed.plan, parsed.unassigned || []);
                notify('↩️ התוכנית הקודמת שוחזרה במלואה!', 'success');
                closeModal('v340-ai-planner-modal');
            }
        } catch (_) {
            notify('שגיאה בשחזור הגיבוי', 'error');
        }
    }

    // ---------------- Tool 2: Pangea Reader Explainer / Quiz ----------------
    function openPangeaHelper() {
        if (global.SemesteroStudyPanel) global.SemesteroStudyPanel.toggle();
    }

    // ---------------- Tool 3: Exam Runway Study Plan ----------------
    async function openExamRunwayPlan() {
        const gs = global.gameState || {};
        const exams = [];
        Object.values(gs.courses || {}).forEach(c => {
            if (!c || c.status === 'mastered') return;
            (c.tasks || []).forEach(t => {
                if (t && (t.type === 'exam' || /מבחן|מועד/.test(t.title || '')) && t.dueDate) {
                    exams.push({ course: c.name, code: c.code, title: t.title, dueDate: t.dueDate });
                }
            });
        });
        openResultModal({
            id: 'v340-ai-runway-modal',
            title: '✨ לו״ז למידה למבחנים',
            subtitle: `מבוסס על ${exams.length} מועדי מבחן פתוחים`,
            bodyHtml: `<div id="v340-ai-runway-out" class="v340-ai-output">⏳ בונה תוכנית יומית לפי פערי הימים בין המבחנים...</div>`
        });
        try {
            const out = await askTool({
                systemPrompt: 'You are a Technion ME exam prep coach. Write a concise, realistic day-by-day study schedule in Hebrew.',
                userPrompt: `Upcoming exams: ${JSON.stringify(exams)}\nBuild a focused study schedule prioritizing tight gaps and heavy core courses.`
            });
            const el = document.getElementById('v340-ai-runway-out');
            if (el) showAiAnswer(el, out);
        } catch (e) {
            showAiError(document.getElementById('v340-ai-runway-out'), e, openExamRunwayPlan);
        }
    }

    // ---------------- Tool 4: Timetable Natural-Language Advisor ----------------
    function openTimetableAdvisor() {
        const gs = global.gameState || {};
        const active = Object.values(gs.courses || {}).filter(c => c && c.status === 'active').map(c => `${c.name} (${c.code})`);
        openResultModal({
            id: 'v340-ai-tt-modal',
            title: '✨ יועץ מערכת שעות (AI)',
            subtitle: 'כתוב העדפות בעברית חופשית וקבל אסטרטגיית שיבוץ אופטימלית',
            bodyHtml: `
                <textarea id="v340-ai-tt-pref" rows="2" placeholder="למשל: פנה לי את יום חמישי, בלי הרצאות ב-8:30, מעדיף חלונות קצרים..." style="width:100%; box-sizing:border-box; padding:8px 10px; border-radius:8px; border:1px solid rgba(238,240,245,0.16); background:#0a0d14; color:#eef0f5; font-family:inherit;"></textarea>
                <button type="button" class="btn btn-sm btn-primary" id="v340-ai-tt-run">✨ קבל המלצה למערכת</button>
                <div id="v340-ai-tt-out" class="v340-ai-output">הקורסים הפעילים שלך: ${esc(active.join(', ') || 'לא נמצאו')}</div>
            `
        });
    }

    // ---------------- Tool 5: Moed B & Magen ROI Advisor ----------------
    async function openMoedBAdvisor() {
        const gs = global.gameState || {};
        const graded = Object.values(gs.courses || {}).filter(c => c && c.grade && !isNaN(Number(c.grade))).map(c => ({ code: c.code, name: c.name, credits: c.credits, grade: Number(c.grade) }));
        const modalCode = document.getElementById('modal-course-code')?.textContent?.trim() || '';
        const modalName = document.getElementById('modal-course-name')?.textContent?.trim() || '';
        const examW = document.getElementById('calc-exam-weight')?.value || '70';
        const hwG = document.getElementById('calc-hw-grade')?.value || '';
        const exG = document.getElementById('calc-exam-grade')?.value || '';
        openResultModal({
            id: 'v340-ai-roi-modal',
            title: '✨ יועץ מועד ב׳ ומגן (ROI לממוצע)',
            subtitle: `${modalName} (${modalCode})`,
            bodyHtml: `<div id="v340-ai-roi-out" class="v340-ai-output">⏳ מחשב כדאיות מועד ב׳ והשפעה על הממוצע הכללי...</div>`
        });
        try {
            const out = await askTool({
                systemPrompt: 'You are a Technion GPA optimization advisor. Give crisp numerical advice in Hebrew with Moed B risk warning regarding Magen validity.',
                userPrompt: `Current course: ${modalName} (${modalCode}), examWeight=${examW}%, hw/magen=${hwG}, examGrade=${exG}.\nCurrent GPA=${gs.gpa || 'unknown'}, graded courses=${JSON.stringify(graded.slice(0, 20))}.\nExplain how much +10 points in Moed B raises degree GPA, whether homework effort or exam retake has higher ROI, and Magen risks.`
            });
            const el = document.getElementById('v340-ai-roi-out');
            if (el) showAiAnswer(el, out);
        } catch (e) {
            showAiError(document.getElementById('v340-ai-roi-out'), e, openMoedBAdvisor);
        }
    }

    // ---------------- Tool 6: Catch-Up & Reserve-Duty Triage ----------------
    async function openCatchupTriage() {
        const gs = global.gameState || {};
        const openTasks = [];
        Object.values(gs.courses || {}).forEach(c => {
            if (!c || c.status === 'mastered') return;
            (c.tasks || []).forEach(t => {
                if (t && !t.completed && t.status !== 'done' && t.status !== 'submitted') {
                    openTasks.push({ course: c.name, title: t.title, dueDate: t.dueDate || '' });
                }
            });
        });
        const pendingAtt = (global.AttendanceHub && global.AttendanceHub.state && Array.isArray(global.AttendanceHub.state.records))
            ? global.AttendanceHub.state.records.filter(r => r && r.status === 'missed').slice(0, 20)
            : [];
        openResultModal({
            id: 'v340-ai-triage-modal',
            title: '✨ סדר עדיפויות השלמה (כולל מילואים)',
            subtitle: `${openTasks.length} משימות פתוחות • ${pendingAtt.length} הרצאות להשלמה`,
            bodyHtml: `<div id="v340-ai-triage-out" class="v340-ai-output">⏳ מתעדף השלמות פנופטו, פנגייה ומטלות...</div>`
        });
        try {
            const out = await askTool({
                systemPrompt: 'You are a Technion academic triage coach helping a student catch up efficiently (including reserve duty). Respond in concise prioritized numbered steps in Hebrew.',
                userPrompt: `Open tasks: ${JSON.stringify(openTasks.slice(0, 25))}\nMissed lectures: ${JSON.stringify(pendingAtt)}\nGive a clear prioritized order: what to watch/read first to unlock upcoming homework fastest.`
            });
            const el = document.getElementById('v340-ai-triage-out');
            if (el) showAiAnswer(el, out);
        } catch (e) {
            showAiError(document.getElementById('v340-ai-triage-out'), e, openCatchupTriage);
        }
    }

    // ---------------- Tool 7: 1-Click Syllabus Formula & Tasks Importer ----------------
    async function runSyllabusAiParse() {
        const text = (document.getElementById('input-syllabus-text')?.value || '').trim();
        if (!text) {
            notify('הדבק קודם את טקסט הסילבוס בתיבה', 'warning');
            return;
        }
        const courseCode = (document.getElementById('modal-course-code')?.textContent || '').trim();
        openResultModal({
            id: 'v340-ai-syl-modal',
            title: '✨ פענוח סילבוס ב-AI',
            subtitle: `קורס ${courseCode}`,
            bodyHtml: `<div id="v340-ai-syl-out" class="v340-ai-output">⏳ מפענח משקלי ציון, חוק תקף/מגן ומשימות...</div>`
        });
        try {
            const raw = await askTool({
                systemPrompt: 'Extract Technion course grading formula and assignments as strict JSON (no markdown fences): { "examWeight": number|null, "magenNote": "string", "tasks": [{ "title": "string", "type": "hw|quiz|project|exam|lab", "dueDate": "YYYY-MM-DD or empty" }] }',
                userPrompt: text,
                jsonMode: true
            });
            const parsed = extractJson(raw);
            global._v340ParsedSyllabus = { courseCode, parsed };
            const el = document.getElementById('v340-ai-syl-out');
            if (el) {
                el.innerHTML = `
                    <div style="margin-bottom:8px;"><strong>משקל מבחן מזוהה:</strong> ${esc(parsed.examWeight != null ? parsed.examWeight + '%' : 'לא זוהה')}</div>
                    ${parsed.magenNote ? `<div style="margin-bottom:8px;"><strong>תקף / מגן:</strong> ${esc(parsed.magenNote)}</div>` : ''}
                    <div><strong>משימות שזוהו (${(parsed.tasks || []).length}):</strong></div>
                    <ul style="margin:4px 0 10px; padding-inline-start:18px;">
                        ${(parsed.tasks || []).map(t => `<li>${esc(t.title)} — <code>${esc(t.type)}</code> ${t.dueDate ? `(${esc(t.dueDate)})` : ''}</li>`).join('')}
                    </ul>
                    <button type="button" class="btn btn-sm btn-primary" id="v340-ai-apply-syllabus">✅ החל משקל והוסף משימות לקורס</button>
                `;
            }
        } catch (e) {
            showAiError(document.getElementById('v340-ai-syl-out'), e, runSyllabusAiParse);
        }
    }

    // ---------------- Mount Non-Intrusive UI Hooks ----------------
    function mountHooks() {
        syncConnectedClass();

        // #11 Settings AI setup card
        const settingsWs = document.getElementById('settings-workspace');
        if (settingsWs && !document.querySelector('[data-ai-setup-widget="ai-settings"]')) {
            const target = document.getElementById('settings-ai-setup') || settingsWs;
            const holder = document.createElement('div');
            holder.innerHTML = buildSetupWidgetHtml('ai-settings');
            target.prepend(holder);
        }

        // Tool 3: Exam Runway header
        const runwayHdr = document.querySelector('#exam-gap-runway-card .runway-header');
        if (runwayHdr && !document.getElementById('v340-ai-runway-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'v340-ai-runway-btn';
            btn.className = 'btn btn-xs btn-outline v340-ai-only-when-connected';
            btn.style.cssText = 'border-color:rgba(148,163,184,0.4); color:var(--text-light); margin-inline-start:8px;';
            btn.textContent = '✨ לו״ז למידה למבחנים';
            btn.addEventListener('click', (e) => { e.stopPropagation(); openExamRunwayPlan(); });
            runwayHdr.appendChild(btn);
        }

        // Tool 4: Timetable sync actions
        const ttMenu = document.getElementById('v331-tt-overflow-menu');
        if (ttMenu && !document.getElementById('v340-ai-tt-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'v340-ai-tt-btn';
            btn.className = 'v331-overflow-item v340-ai-only-when-connected';
            btn.setAttribute('role', 'menuitem');
            btn.innerHTML = '<span>✨ יועץ מערכת</span><small>המלצות AI לפי ההעדפות שלך</small>';
            btn.addEventListener('click', openTimetableAdvisor);
            ttMenu.prepend(btn);
        }

        // Tool 5: Course grade section
        const gradeSec = document.getElementById('modal-grade-section');
        if (gradeSec && !document.getElementById('v340-ai-roi-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'v340-ai-roi-btn';
            btn.className = 'btn btn-xs btn-outline v340-ai-only-when-connected';
            btn.style.cssText = 'border-color:rgba(148,163,184,0.4); color:var(--text-light); margin-top:8px;';
            btn.textContent = '✨ יועץ מועד ב׳ ומגן (ROI לממוצע)';
            btn.addEventListener('click', openMoedBAdvisor);
            gradeSec.appendChild(btn);
        }

        // Tool 6: Inline Attendance / Catch-up
        const attHost = document.getElementById('v331-attendance-inline-host');
        if (attHost && attHost.parentElement && !document.getElementById('v340-ai-triage-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'v340-ai-triage-btn';
            btn.className = 'btn btn-xs btn-outline v340-ai-only-when-connected';
            btn.style.cssText = 'border-color:rgba(148,163,184,0.4); color:var(--text-light); margin:4px 0 8px; align-self:flex-start;';
            btn.textContent = '✨ סדר עדיפויות השלמה (כולל מילואים)';
            btn.addEventListener('click', openCatchupTriage);
            attHost.parentElement.insertBefore(btn, attHost);
        }

        // Tool 7: Syllabus import box
        const sylArea = document.getElementById('syllabus-paste-area');
        if (sylArea && !document.getElementById('v340-ai-syl-parse-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'v340-ai-syl-parse-btn';
            btn.className = 'btn btn-sm btn-outline v340-ai-only-when-connected';
            btn.style.cssText = 'border-color:rgba(148,163,184,0.4); color:var(--text-light); align-self:flex-start;';
            btn.textContent = '✨ פענח סילבוס ומשקלי ציון ב-AI';
            btn.addEventListener('click', runSyllabusAiParse);
            sylArea.appendChild(btn);
        }
    }

    // ---------------- Saving a key ----------------
    // One key for the whole app, from whichever screen it was typed in. It is refused only when the provider says the key is wrong:
    // a busy provider, a missing model or no internet must not make the student type it again on the next screen.
    let connecting = '';
    async function connectTypedKey(prefix) {
        const val = (part) => (document.getElementById(`${prefix}-${part}`)?.value || '').trim();
        const say = (text, color) => {
            const el = document.getElementById(`${prefix}-msg`);
            if (el) { el.textContent = text; el.style.color = color || ''; }
        };
        const picked = val('model-select');
        const cfg = { provider: val('provider') || 'gemini', apiKey: cleanKey(val('key')), model: picked && picked !== '__custom__' ? picked : val('model') };
        if (!cfg.apiKey) { say('⚠️ הדבק מפתח API לפני הבדיקה.'); return; }
        const attempt = JSON.stringify(cfg);
        if (connecting === attempt) return; // pasting already started this check, and the button was pressed as well
        connecting = attempt;
        const save = (model, text, quiet = false) => {
            if (connecting !== attempt) return; // a newer key was typed meanwhile
            if (saveConfig({ ...cfg, model })) {
                say(text, '#34d399');
                if (!quiet) notify('✓ מפתח ה-AI נשמר ועובד בכל האפליקציה', 'success');
            } else {
                say('❌ המפתח לא נשמר: האחסון במכשיר מלא.', '#f87171');
                notify('מפתח ה-AI לא נשמר: האחסון במכשיר מלא', 'error');
            }
        };
        try {
            say('⏳ מאמת מפתח מול הספק...');
            let authCheck = { keyValid: false, models: [] };
            try {
                authCheck = await verifyProviderKeyAndModels(cfg.provider, cfg.apiKey);
            } catch (err) {
                if (!err.refused) { // no answer from the provider
                    save(cfg.model, '✓ המפתח נשמר, אבל עוד לא נבדק: הספק לא ענה.');
                } else if (connecting === attempt) {
                    say(`❌ ${err.message}`, '#f87171');
                    notify('מפתח ה-AI לא נשמר: הספק דחה אותו', 'error');
                }
                return;
            }
            const chosenModel = cfg.model || (authCheck.models[0] && authCheck.models[0].id) || DEFAULT_MODELS[cfg.provider];
            // The provider accepted the key, so it is saved now. A slow model must not hold it back.
            if (authCheck.keyValid) save(chosenModel, '✓ המפתח תקין ונשמר. בודק שהמודל עונה...');
            else say('⏳ בודק שהמודל עונה...');
            const stopper = new AbortController();
            // The student may choose another model, remove the key or get one from another device while the check runs
            const untouched = () => { const now = loadConfig(); return connecting === attempt && (!authCheck.keyValid || (now.apiKey === cfg.apiKey && now.provider === cfg.provider && now.model === chosenModel)); };
            const finish = (model, text) => {
                if (!untouched()) return;
                if (authCheck.keyValid && model === chosenModel) say(text, '#34d399');
                else save(model, text, authCheck.keyValid);
            };
            try {
                const { model } = await inTime(callAI({ userPrompt: 'Reply OK', configOverride: { ...cfg, model: chosenModel }, maxOutputTokens: 16, fastProbe: true, signal: stopper.signal })
                    .then(() => ({ model: callAI.lastUsedModel || chosenModel })), MODEL_CHECK_MS);
                finish(model, model !== chosenModel
                    ? `✓ המפתח נשמר. ${chosenModel} לא זמין כרגע, ולכן נבחר ${model}.`
                    : `✓ המפתח נשמר והמודל עונה (${model}).`);
            } catch (err) {
                if (!untouched()) return;
                if (err.refused || ([400, 401, 403].includes(err.status) && !authCheck.keyValid)) {
                    say(`❌ ${err.refused ? `${PROVIDER_NAMES[cfg.provider]} לא מקבל את המפתח הזה. ודא שהעתקת את כולו, או צור מפתח חדש.` : errorText(err)}`, '#f87171');
                    return;
                }
                if (err.late) {
                    stopper.abort();
                    finish(chosenModel, `✓ המפתח נשמר. המודל ${chosenModel} עונה לאט כרגע. אפשר להשתמש בו, או לבחור מודל אחר.`);
                    return;
                }
                const bestModel = (authCheck.models.find(m => /flash|helium/i.test(m.id)) || authCheck.models[0] || { id: chosenModel }).id;
                finish(bestModel, `✓ המפתח נשמר, אבל בדיקת המודל נכשלה: ${errorText(err)}`);
            }
        } finally {
            if (connecting === attempt) connecting = '';
        }
    }

    // ---------------- Global Click & Input Delegation ----------------
    document.addEventListener('click', async (e) => {
        const t = e.target;
        const closeBtn = t.closest('[data-ai-close-modal]');
        if (closeBtn) { closeWindowByUser(closeBtn.dataset.aiCloseModal); return; }

        const pwBtn = t.closest('[data-ai-toggle-pw]');
        if (pwBtn) {
            const inp = document.getElementById(pwBtn.dataset.aiTogglePw);
            if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
            return;
        }

        const gBtn = t.closest('[data-ai-toggle-guide]');
        if (gBtn) {
            const g = document.getElementById(`${gBtn.dataset.aiToggleGuide}-guide`);
            if (g) g.hidden = !g.hidden;
            return;
        }

        const saveBtn = t.closest('[data-ai-test-save]');
        if (saveBtn) { connectTypedKey(saveBtn.dataset.aiTestSave); return; }

        const refBtn = t.closest('[data-ai-refresh-models]');
        if (refBtn) {
            refreshModelDropdownForPrefix(refBtn.dataset.aiRefreshModels, true);
            return;
        }

        const snipBtn = t.closest('[data-ai-note-snippet]');
        if (snipBtn) {
            const ta = document.getElementById('v340-ai-planner-notes');
            const snippet = snipBtn.dataset.aiNoteSnippet || '';
            if (ta && snippet) {
                const cur = ta.value.trim();
                if (!cur.includes(snippet)) {
                    ta.value = cur ? `${cur}\n• ${snippet}` : `• ${snippet}`;
                }
                ta.focus();
                keepPlannerForm();
            }
            return;
        }

        const clrBtn = t.closest('[data-ai-clear]');
        if (clrBtn) {
            connecting = ''; // a check that is still running must not bring the key back
            saveConfig({ provider: 'gemini', apiKey: '', model: '' });
            notify('מפתח ה-AI הוסר מהדפדפן', 'info');
            return;
        }

        const chip = t.closest('[data-ai-interest]');
        if (chip) { chip.classList.toggle('active'); keepPlannerForm(); return; }

        if (t.closest('#v341-toggle-planner-setup')) {
            const box = document.getElementById('v341-planner-inline-setup');
            if (box) box.hidden = !box.hidden;
            return;
        }

        if (t.closest('#v343-ai-ask-clarify')) { askClarifyingQuestions(); return; }
        if (t.closest('#v343-ai-refine-btn')) { refineAiDraft(); return; }

        if (t.closest('#v344-load-manual-to-draft')) {
            const gs = global.gameState || {};
            const curSem = Number(gs.currentActiveSemester || 3);
            const skel = getManualFutureSkeleton(curSem);
            if (!skel.manualFutureSems.length) {
                notify('לא נמצאו סמסטרים עתידיים בתכנון הידני שלך', 'warning');
                return;
            }
            const doneCodes = new Set(Object.values(gs.courses || {}).filter(c => c && c.status === 'mastered').map(c => c.code));
            skel.lockedSems.forEach(s => (s.courses || []).forEach(c => doneCodes.add(c.code)));
            const futureFlat = [];
            skel.manualFutureSems.forEach(s => (s.courses || []).forEach(c => futureFlat.push(c)));
            const electivePool = getElectivePoolSample(doneCodes, futureFlat);
            const maxCredits = Number(document.getElementById('v340-ai-max-cr')?.value || 19.5);
            global._v340LastAiPlan = {
                lockedSems: JSON.parse(JSON.stringify(skel.lockedSems)),
                propSems: JSON.parse(JSON.stringify(skel.manualFutureSems)),
                removedPool: [],
                electivePool,
                doneCodes: [...doneCodes],
                maxCredits,
                planPrint: planPrint(skel.manualFutureSems),
                summary: `נטענו ${skel.courseCount} קורסים מ-${skel.manualFutureSems.length} סמסטרים עתידיים מהתכנון הידני שלך. תוכל להזיז, להסיר, להוסיף קורסים או לבקש שינויים ממוקדים מה-AI למטה.`
            };
            const statusEl = document.getElementById('v340-ai-planner-status');
            if (statusEl) statusEl.textContent = '✓ התכנון הידני נטען לטיוטה לעריכה מיידית!';
            renderPlannerDraftPreview();
            return;
        }

        if (t.closest('#v343-draft-add-sem')) {
            const draft = global._v340LastAiPlan;
            if (draft && Array.isArray(draft.propSems)) {
                const nextSem = draft.propSems.reduce((mx, s) => Math.max(mx, Number(s.semester) || 0), 3) + 1;
                draft.propSems.push({ semester: nextSem, isSummer: false, title: `סמסטר ${nextSem}`, rationale: 'סמסטר נוסף לעומס מאוזן', courses: [] });
                renderPlannerDraftPreview();
            }
            return;
        }

        const remBtn = t.closest('[data-v343-draft-remove]');
        if (remBtn) {
            const draft = global._v340LastAiPlan;
            const [semStr, ...codeParts] = String(remBtn.dataset.v343DraftRemove || '').split(':');
            const code = codeParts.join(':');
            const semNum = Number(semStr);
            if (draft && Array.isArray(draft.propSems)) {
                const semObj = draft.propSems.find(s => Number(s.semester) === semNum);
                if (semObj && Array.isArray(semObj.courses)) {
                    const idx = semObj.courses.findIndex(c => String(c.code) === code);
                    if (idx >= 0) {
                        const [removed] = semObj.courses.splice(idx, 1);
                        draft.removedPool = Array.isArray(draft.removedPool) ? draft.removedPool : [];
                        if (!draft.removedPool.some(x => String(x.code) === code)) draft.removedPool.push(removed);
                        renderPlannerDraftPreview();
                    }
                }
            }
            return;
        }

        const resChip = t.closest('[data-v343-draft-restore]');
        if (resChip) {
            const draft = global._v340LastAiPlan;
            const code = String(resChip.dataset.v343DraftRestore || '');
            if (draft && Array.isArray(draft.removedPool) && Array.isArray(draft.propSems) && draft.propSems.length) {
                const idx = draft.removedPool.findIndex(c => String(c.code) === code);
                if (idx >= 0) {
                    const [course] = draft.removedPool.splice(idx, 1);
                    draft.propSems[0].courses = Array.isArray(draft.propSems[0].courses) ? draft.propSems[0].courses : [];
                    draft.propSems[0].courses.push(course);
                    renderPlannerDraftPreview();
                }
            }
            return;
        }

        if (t.closest('#v340-ai-run-planner')) { if (plannerJob) plannerJob.stop(); else runPlannerBuilder(); return; }
        if (t.closest('#v340-ai-apply-plan')) { applyAiPlan(); return; }
        if (t.closest('#v340-ai-restore-plan')) { restoreBackupPlan(); return; }
        if (t.closest('#v340-ai-pangea-btn')) { openPangeaHelper(); return; }

        if (t.closest('#v340-ai-tt-run')) {
            const pref = (document.getElementById('v340-ai-tt-pref')?.value || '').trim();
            const out = document.getElementById('v340-ai-tt-out');
            const gs = global.gameState || {};
            const active = Object.values(gs.courses || {}).filter(c => c && c.status === 'active').map(c => `${c.name} (${c.code})`);
            if (out) out.textContent = '⏳ מנתח העדפות...';
            clearAiError(out);
            try {
                const ans = await askTool({
                    systemPrompt: 'You are a Technion timetable scheduling advisor. Answer concisely in Hebrew with practical group-selection rules.',
                    userPrompt: `Active courses: ${active.join(', ')}\nPreferences: ${pref || 'balanced schedule with few gaps'}`
                });
                if (out) showAiAnswer(out, ans);
            } catch (err) {
                showAiError(out, err);
            }
            return;
        }

        if (t.closest('#v340-ai-apply-syllabus')) {
            const pack = global._v340ParsedSyllabus;
            if (!pack || !pack.parsed) return;
            if (pack.parsed.examWeight != null) {
                const wInp = document.getElementById('calc-exam-weight');
                if (wInp) wInp.value = String(pack.parsed.examWeight);
            }
            const c = global.gameState && global.gameState.courses && global.gameState.courses[pack.courseCode];
            if (c && Array.isArray(pack.parsed.tasks)) {
                c.tasks = Array.isArray(c.tasks) ? c.tasks : [];
                pack.parsed.tasks.forEach((tk, idx) => {
                    if (!tk || !tk.title) return;
                    c.tasks.push({
                        id: `ai-syl-${Date.now()}-${idx}`,
                        title: String(tk.title),
                        type: ['hw', 'quiz', 'project', 'exam', 'lab'].includes(tk.type) ? tk.type : 'hw',
                        dueDate: tk.dueDate || '',
                        status: 'not_started',
                        completed: false
                    });
                });
                if (typeof global.saveState === 'function') global.saveState();
                if (typeof global.renderNotionTasksTable === 'function') global.renderNotionTasksTable();
                if (typeof global.openCourseDetails === 'function') global.openCourseDetails(pack.courseCode);
            }
            closeModal('v340-ai-syl-modal');
            notify('✓ משקל המבחן והמשימות נוספו לקורס!', 'success');
        }
    });

    document.addEventListener('change', (e) => {
        const t = e.target;
        if (!t) return;

        if (t.dataset && t.dataset.v344CustomTarget) {
            const customInp = document.getElementById(t.dataset.v344CustomTarget);
            if (customInp) {
                const isCustom = t.value === '__custom__';
                customInp.hidden = !isCustom;
                if (isCustom && typeof customInp.focus === 'function') customInp.focus();
            }
            return;
        }

        if (t.dataset && t.dataset.aiProviderSelect) {
            const prefix = t.dataset.aiProviderSelect;
            const customEl = document.getElementById(`${prefix}-model`);
            if (customEl) customEl.value = DEFAULT_MODELS[t.value] || '';
            const typed = cleanKey(document.getElementById(`${prefix}-key`)?.value);
            const isNew = typed.length >= 16 && typed !== loadConfig().apiKey;
            refreshModelDropdownForPrefix(prefix, Boolean(typed) && !isNew);
            if (isNew) connectTypedKey(prefix);
            return;
        }

        if (t.dataset && t.dataset.aiModelSelect) {
            const prefix = t.dataset.aiModelSelect;
            const customEl = document.getElementById(`${prefix}-model`);
            if (t.value === '__custom__') {
                if (customEl) { customEl.hidden = false; customEl.focus(); }
            } else {
                if (customEl) { customEl.hidden = true; customEl.value = t.value; }
            }
            return;
        }

        if (t.dataset && t.dataset.aiKeyInput) {
            // Leaving the field saves too: "save all changes" in Settings and leaving the screen used to drop the key silently
            const typed = cleanKey(t.value);
            if (typed.length >= 16 && typed !== loadConfig().apiKey) connectTypedKey(t.dataset.aiKeyInput);
            return;
        }

        if (t.id === 'v343-planner-quick-model') {
            const cfg = loadConfig();
            saveConfig({ ...cfg, model: t.value });
            notify(`✓ המודל הוחלף ל-${t.value}`, 'info');
            return;
        }

        if (t.classList && t.classList.contains('v343-draft-move-sem')) {
            const draft = global._v340LastAiPlan;
            const fromSem = Number(t.dataset.fromSem);
            const toSem = Number(t.value);
            const code = String(t.dataset.courseCode || '');
            if (draft && fromSem !== toSem && Array.isArray(draft.propSems)) {
                const src = draft.propSems.find(s => Number(s.semester) === fromSem);
                const dst = draft.propSems.find(s => Number(s.semester) === toSem);
                if (src && dst && Array.isArray(src.courses)) {
                    const idx = src.courses.findIndex(c => String(c.code) === code);
                    if (idx >= 0) {
                        const [course] = src.courses.splice(idx, 1);
                        dst.courses = Array.isArray(dst.courses) ? dst.courses : [];
                        dst.courses.push(course);
                        renderPlannerDraftPreview();
                    }
                }
            }
            return;
        }

        if (t.classList && t.classList.contains('v343-draft-add-course')) {
            const draft = global._v340LastAiPlan;
            const toSem = Number(t.dataset.targetSem);
            const code = String(t.value || '');
            if (!draft || !code) return;
            const dst = draft.propSems.find(s => Number(s.semester) === toSem);
            if (!dst) return;
            let picked = null;
            const remIdx = (draft.removedPool || []).findIndex(c => String(c.code) === code);
            if (remIdx >= 0) {
                picked = draft.removedPool.splice(remIdx, 1)[0];
            } else {
                const catPick = (draft.electivePool || []).find(c => String(c.code) === code);
                if (catPick) picked = { ...catPick, type: catPick.list === 'SPORTS' ? 'sports' : (catPick.list === 'MALAG' ? 'humanities' : 'elective') };
            }
            if (picked) {
                dst.courses = Array.isArray(dst.courses) ? dst.courses : [];
                dst.courses.push(picked);
                renderPlannerDraftPreview();
            }
        }
    });

    ['input', 'change'].forEach(type => document.addEventListener(type, (e) => {
        if (PLANNER_FIELDS.includes(e.target && e.target.id) || (e.target && e.target.classList && e.target.classList.contains('v343-ai-clarify-input'))) keepPlannerForm();
    }));

    document.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'v340-ai-max-cr') {
            const v = document.getElementById('v340-ai-max-cr-val');
            if (v) v.textContent = e.target.value;
            if (global._v340LastAiPlan && document.getElementById('v340-ai-planner-preview')?.children.length) {
                renderPlannerDraftPreview();
            }
        }
    });

    global.SemesteroAI = {
        hasKey,
        errorText,
        loadConfig,
        saveConfig,
        keyForDevices,
        takeKeyFromDevice,
        callAI,
        discoverGeminiModels,
        discoverProviderModels,
        computeMalagAndSportDeficit,
        validateAndRepairDraftPrerequisites,
        buildSetupWidgetHtml,
        openPlannerBuilder,
        renderPlannerDraftPreview,
        openPangeaHelper,
        openExamRunwayPlan,
        openTimetableAdvisor,
        openMoedBAdvisor,
        openCatchupTriage,
        mountHooks
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { mountHooks(); hydrateLiveModelsInDom(); });
    } else {
        mountHooks();
        hydrateLiveModelsInDom();
    }
    setTimeout(mountHooks, 600);
    setTimeout(mountHooks, 1800);
})(window);

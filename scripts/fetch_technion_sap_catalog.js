/**
 * Technion SAP SLcM Catalog Ingestor & Consolidator (Maintainer CLI)
 *
 * Supports two sources:
 *   --source=cdn   (default): Daily-refreshed static JSON from sap.cheesefork.cf -> gh-pages fallback
 *   --source=odata : Direct unauthenticated Portalex SAP OData $batch API (Option B)
 *
 * Guarded by `if (require.main === module)` so pure helpers can be unit-tested offline.
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const CHEESEFORK_DB_PATH = path.join(ROOT_DIR, 'cheesefork_database.js');

const SAP_BATCH_URL = 'https://portalex.technion.ac.il/sap/opu/odata/sap/Z_CM_EV_CDIR_DATA_SRV/$batch?sap-client=700';
const LAST_SEMESTERS_URL = 'https://sap.cheesefork.cf/last_semesters.json';
const PRIMARY_CDN_TPL = 'https://sap.cheesefork.cf/courses_{year}_{sem}.json';
const FALLBACK_GH_TPL = 'https://michael-maltsev.github.io/technion-sap-info-fetcher/courses_{year}_{sem}.json';

const BATCH_BOUNDARY = 'batch_1d12-afbf-e3c7';
const POOL_CONCURRENT_PROCESSES = 16;
const REQUEST_TIMEOUT_MS = 60000;
const EXCLUDED_GROUPS = new Set([77, 69, 86]);
const DUMMY_TIME_RX = /^0(\d):0\d\s*-\s*0\1:0\d$|^00:0[1-9]\s*-\s*01:00$/;
const HEBREW_WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

const REQUIRED_SAP_HEADERS = {
    'MaxDataServiceVersion': '2.0',
    'DataServiceVersion': '2.0',
    'Accept-Language': 'he',
    'Content-Type': `multipart/mixed;boundary=${BATCH_BOUNDARY}`,
    'Accept': 'multipart/mixed',
    'sap-contextid-accept': 'header',
    'sap-cancel-on-close': 'true',
    'X-Requested-With': 'X',
    'Origin': 'https://portalex.technion.ac.il',
    'Referer': 'https://portalex.technion.ac.il/ovv/'
};

function toCode6(rawNum) {
    if (!rawNum) return '';
    const str = String(rawNum).trim();
    if (str.length === 6) return str;
    const m97 = str.match(/^970300(\d\d)$/);
    if (m97) return '9730' + m97[1];
    const m = str.match(/^0(\d\d\d)0(\d\d\d)$/);
    if (m) return m[1] + m[2];
    return str;
}

function normalizeBuildingName(str) {
    return String(str || '')
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/^בניי?ן\s+(?:ע['"״׳]?ש\s+|עש\s+)?/i, '')
        .replace(/^ע['"״׳]?ש\s+/i, '')
        .trim();
}

function parseSapJsonDate(dateStr) {
    if (!dateStr) return null;
    const match = String(dateStr).match(/\/Date\((\d+)\)\//);
    if (!match) return null;
    const d = new Date(parseInt(match[1], 10));
    const day = String(d.getUTCDate()).padStart(2, '0');
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${day}-${month}-${d.getUTCFullYear()}`;
}

function parseSapPtTime(ptStr) {
    if (!ptStr) return '';
    const match = String(ptStr).match(/PT(\d{2})H(\d{2})M/);
    return match ? `${match[1]}:${match[2]}` : '';
}

function buildBatchBody(query) {
    const cleanQuery = String(query || '').replace(/^\/+/, '');
    return [
        `--${BATCH_BOUNDARY}`,
        'Content-Type: application/http',
        'Content-Transfer-Encoding: binary',
        '',
        `GET ${cleanQuery} HTTP/1.1`,
        'sap-cancel-on-close: true',
        'X-Requested-With: X',
        'sap-contextid-accept: header',
        'Accept: application/json',
        'Accept-Language: he',
        'DataServiceVersion: 2.0',
        'MaxDataServiceVersion: 2.0',
        '',
        '',
        `--${BATCH_BOUNDARY}--`,
        ''
    ].join('\r\n');
}

function parseBatch202Response(rawText, allowEmpty = false) {
    const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
    const chunks = normalized.split('\n\n');
    if (chunks.length < 3) {
        if (allowEmpty) return { d: { results: [] } };
        throw new Error(`Unexpected SAP $batch response chunk count: ${chunks.length}`);
    }
    const jsonLine = chunks[2].split('\n')[0].trim();
    if (!jsonLine) {
        if (allowEmpty) return { d: { results: [] } };
        throw new Error('Empty JSON line in SAP $batch chunk[2]');
    }
    return JSON.parse(jsonLine);
}

function requestHttp(url, { method = 'GET', headers = {}, body = null, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(url);
        const req = https.request({
            protocol: parsedUrl.protocol,
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || 443,
            path: parsedUrl.pathname + parsedUrl.search,
            method,
            headers: body ? Object.assign({ 'Content-Length': Buffer.byteLength(body, 'utf8') }, headers) : headers
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return requestHttp(res.headers.location, { method, headers, body, timeoutMs }).then(resolve).catch(reject);
            }
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve({ statusCode: res.statusCode, body: data }));
        });
        req.setTimeout(timeoutMs, () => {
            req.destroy(new Error(`Timeout after ${timeoutMs}ms for ${url}`));
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

async function querySapBatch(query, allowEmpty = false) {
    let delayMs = 5000;
    const maxDelayMs = 300000;
    for (let attempt = 1; attempt <= 6; attempt++) {
        try {
            const res = await requestHttp(SAP_BATCH_URL, {
                method: 'POST',
                headers: REQUIRED_SAP_HEADERS,
                body: buildBatchBody(query)
            });
            if (res.statusCode !== 202) {
                throw new Error(`Expected HTTP 202 from SAP $batch, got ${res.statusCode}`);
            }
            return parseBatch202Response(res.body, allowEmpty);
        } catch (err) {
            if (attempt >= 6) throw err;
            await new Promise(r => setTimeout(r, delayMs));
            delayMs = Math.min(maxDelayMs, delayMs * 2);
        }
    }
}

async function fetchODataSemesters() {
    const res = await querySapBatch('SemesterSet?sap-client=700&$select=PiqYear,PiqSession,Begda,Endda');
    const rows = (res && res.d && Array.isArray(res.d.results)) ? res.d.results : [];
    return rows
        .map(r => ({
            year: Number(r.PiqYear),
            semester: Number(r.PiqSession),
            start: parseSapJsonDate(r.Begda),
            end: parseSapJsonDate(r.Endda)
        }))
        .filter(s => [200, 201, 202].includes(s.semester))
        .sort((a, b) => (b.year * 1000 + b.semester) - (a.year * 1000 + a.semester));
}

function buildPrereqString(smPrereqRows) {
    if (!Array.isArray(smPrereqRows) || !smPrereqRows.length) return '';
    return smPrereqRows
        .map(r => {
            const mod = r.ModuleId && !/^0+$/.test(String(r.ModuleId).trim()) ? String(r.ModuleId).trim() : '';
            const op = r.Operator === 'AND' ? ' ו-' : (r.Operator === 'OR' ? ' או ' : '');
            return `${r.Bracket || ''}${mod}${op}`;
        })
        .join('')
        .trim();
}

function extractCoreqsFromNote(note) {
    const m = String(note || '').match(/מקצוע(?:ות)?\s+צמוד(?:ים)?:\s*([^\n]+)/);
    return m ? m[1].trim() : '';
}

function mapExamCategory(code) {
    const map = { FI: 'מועד א', FB: 'מועד ב', MI: 'בוחן מועד א', M2: 'בוחן מועד ב', M3: 'בוחן מועד ג' };
    return map[String(code || '').toUpperCase()] || '';
}

function postprocessSapCourses(coursesArr) {
    return (Array.isArray(coursesArr) ? coursesArr : []).map(c => {
        if (!c || !c.general) return null;
        const baseClean = (Array.isArray(c.schedule) ? c.schedule : []).filter(s => {
            if (!s) return false;
            const day = String(s['יום'] || '').trim();
            if (day === 'שבת') return false;
            const t = String(s['שעה'] || '').trim().replace(/\s*-\s*/, ' - ');
            if (t && DUMMY_TIME_RX.test(t)) return false;
            return true;
        }).map(s => Object.assign({}, s, {
            'בניין': normalizeBuildingName(s['בניין'] || '')
        }));

        const grpFiltered = baseClean.filter(s => {
            const gNum = Number(String(s['קבוצה'] ?? '').trim());
            return !EXCLUDED_GROUPS.has(gNum);
        });
        return {
            general: c.general,
            schedule: grpFiltered.length > 0 ? grpFiltered : baseClean
        };
    }).filter(Boolean);
}

function validateAntiRegression(nextCourses, prevScheduledCount = 0) {
    if (!Array.isArray(nextCourses) || nextCourses.length === 0) {
        return { ok: false, reason: 'next catalog is empty', scheduledCount: 0 };
    }
    const scheduledCount = nextCourses.filter(c => c && Array.isArray(c.schedule) && c.schedule.length > 0).length;
    if (scheduledCount === 0) {
        return { ok: false, reason: 'all courses have empty schedules', scheduledCount: 0 };
    }
    if (prevScheduledCount > 0) {
        const maxDrop = Math.max(5, Math.floor(prevScheduledCount * 0.02));
        if ((prevScheduledCount - scheduledCount) > maxDrop) {
            return { ok: false, reason: `scheduled drop ${prevScheduledCount - scheduledCount} > max ${maxDrop}`, scheduledCount };
        }
    }
    return { ok: true, scheduledCount };
}

async function mapWithConcurrency(items, limit, worker) {
    const out = new Array(items.length);
    let idx = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) {
            const cur = idx++;
            out[cur] = await worker(items[cur], cur);
        }
    });
    await Promise.all(runners);
    return out;
}

async function fetchSemesterViaOData(year, semester) {
    const buildingCache = new Map();
    const getBuilding = async (roomId) => {
        const key = `${year}_${semester}_${roomId}`;
        if (buildingCache.has(key)) return buildingCache.get(key);
        try {
            const q = `GObjectSet(Otjid='${encodeURIComponent(roomId)}',Peryr='${year}',Perid='${semester}')?sap-client=700&$select=Building`;
            const res = await querySapBatch(q, true);
            const bld = normalizeBuildingName((res && res.d && res.d.Building) || '');
            buildingCache.set(key, bld);
            return bld;
        } catch (_) {
            buildingCache.set(key, '');
            return '';
        }
    };

    const idRes = await querySapBatch(`SmObjectSet?sap-client=700&$skip=0&$top=10000&$filter=Peryr eq '${year}' and Perid eq '${semester}'&$select=Otjid`);
    const ids = ((idRes && idRes.d && idRes.d.results) || []).map(r => r.Otjid).filter(Boolean);

    const courses = await mapWithConcurrency(ids, POOL_CONCURRENT_PROCESSES, async (otjid) => {
        const courseNum = String(otjid).replace(/^SM/, '');
        const maxAttempts = (year === 2025 && semester === 201 && courseNum === '01040013') ? 20 : 2;
        let detail = null;
        for (let a = 1; a <= maxAttempts; a++) {
            const detQuery = `SmObjectSet?sap-client=700&$filter=Peryr eq '${year}' and Perid eq '${semester}' and Otjid eq '${otjid}'&$select=Otjid,Points,Name,StudyContentDescription,OrgText,ZzAcademicLevel,ZzAcademicLevelText,ZzSemesterNote,Responsible,Exams,SmRelations,SmPrereq&$expand=Responsible,Exams,SmRelations,SmPrereq`;
            const detRes = await querySapBatch(detQuery, true);
            detail = (detRes && detRes.d && detRes.d.results && detRes.d.results[0]) || null;
            if (detail) break;
        }
        if (!detail) return null;

        const general = {
            'מספר מקצוע': courseNum,
            'שם מקצוע': String(detail.Name || '').trim(),
            'סילבוס': String(detail.StudyContentDescription || '').trim(),
            'פקולטה': String(detail.OrgText || '').trim(),
            'מסגרת לימודים': String(detail.ZzAcademicLevelText || '').trim(),
            'נקודות': String(detail.Points || '').trim(),
            'הערות': String(detail.ZzSemesterNote || '').trim()
        };
        const prereqs = buildPrereqString(detail.SmPrereq && detail.SmPrereq.results);
        if (prereqs) general['מקצועות קדם'] = prereqs;
        const coreqs = extractCoreqsFromNote(detail.ZzSemesterNote);
        if (coreqs) general['מקצועות צמודים'] = coreqs;

        const respList = (detail.Responsible && detail.Responsible.results) || [];
        if (respList.length) {
            general['אחראים'] = respList.map(p => [p.Title, p.FirstName, p.LastName].filter(Boolean).join(' ').trim()).filter(Boolean).join(', ');
        }

        const rels = (detail.SmRelations && detail.SmRelations.results) || [];
        const relGroups = { eq: [], inc: [], subd: [] };
        rels.forEach(r => {
            const k = r.ZzRelationshipKey;
            const target = String(r.TargetOtjid || '').replace(/^SM/, '');
            if (!target) return;
            if (k === 'AZEC' || k === 'AZID') relGroups.eq.push(target);
            else if (k === 'AZCC') relGroups.inc.push(target);
            else if (k === 'BZCC') relGroups.subd.push(target);
        });
        if (relGroups.eq.length) general['מקצועות ללא זיכוי נוסף'] = relGroups.eq.join(' ');
        if (relGroups.inc.length) general['מקצועות ללא זיכוי נוסף (מכילים)'] = relGroups.inc.join(' ');
        if (relGroups.subd.length) general['מקצועות ללא זיכוי נוסף (מוכלים)'] = relGroups.subd.join(' ');

        const exams = (detail.Exams && detail.Exams.results) || [];
        exams.forEach(ex => {
            const label = mapExamCategory(ex.CategoryCode);
            const dateStr = parseSapJsonDate(ex.ExamDate);
            if (!label || !dateStr) return;
            const bt = parseSapPtTime(ex.ExamBegTime);
            const et = parseSapPtTime(ex.ExamEndTime);
            const hours = (bt && et && !(bt === '00:00' && et === '00:00')) ? ` ${bt} - ${et}` : '';
            general[label] = `${dateStr}${hours}`;
        });

        const schedQuery = `SmObjectSet(Otjid='SM${courseNum}',Peryr='${year}',Perid='${semester}',ZzCgOtjid='',ZzPoVersion='',ZzScOtjid='')/SeObjectSet?sap-client=700&$select=ZzSeSeqnr,Name,EObjectSet/Otjid,EObjectSet/CategoryText,EObjectSet/Name,EObjectSet/RoomText,EObjectSet/RoomId,EObjectSet/ScheduleSummary,EObjectSet/ScheduleText,EObjectSet/Persons/Title,EObjectSet/Persons/FirstName,EObjectSet/Persons/LastName&$expand=EObjectSet,EObjectSet/Persons`;
        const schedRes = await querySapBatch(schedQuery, true);
        const groups = (schedRes && schedRes.d && schedRes.d.results) || [];
        const schedule = [];

        for (const grp of groups) {
            const grpNum = Number(grp.ZzSeSeqnr || 0);
            const events = (grp.EObjectSet && grp.EObjectSet.results) || [];
            for (const ev of events) {
                const summary = String(ev.ScheduleSummary || '').trim();
                const roomText = String(ev.RoomText || '').trim();
                const persons = ((ev.Persons && ev.Persons.results) || [])
                    .map(p => [p.Title, p.FirstName, p.LastName].filter(Boolean).join(' ').trim())
                    .filter(Boolean)
                    .join(', ');
                const roomMatch = roomText.match(/(\d\d\d)-(\d\d\d\d)/);
                const roomNum = roomMatch ? parseInt(roomMatch[2], 10) : roomText;
                const building = ev.RoomId ? await getBuilding(ev.RoomId) : '';

                if (/לֹא סָדִיר|לא סדיר|מועדי מפגשים/.test(summary) || roomText === 'ראה פרטים') {
                    const evQuery = `EventScheduleSet?sap-client=700&$filter=Otjid eq '${ev.Otjid}' and Peryr eq '${year}' and Perid eq '${semester}'&$select=Evdat,Beguz,Enduz,Rooms/Otjid,Rooms/Name,Persons/Title,Persons/FirstName,Persons/LastName&$expand=Rooms,Persons`;
                    const evRes = await querySapBatch(evQuery, true);
                    const occs = (evRes && evRes.d && evRes.d.results) || [];
                    const buckets = new Map();
                    const threshold = (semester !== 202 ? 13 : 7) / 2;
                    occs.forEach(o => {
                        const dMatch = String(o.Evdat || '').match(/\/Date\((\d+)\)\//);
                        if (!dMatch) return;
                        const dayIdx = new Date(parseInt(dMatch[1], 10)).getUTCDay();
                        const bt = parseSapPtTime(o.Beguz);
                        const et = parseSapPtTime(o.Enduz);
                        if (!bt || !et || dayIdx === 6) return;
                        const key = `${dayIdx}|${bt} - ${et}`;
                        buckets.set(key, (buckets.get(key) || 0) + 1);
                    });
                    buckets.forEach((count, key) => {
                        if (count > threshold) {
                            const [dayIdxStr, hours] = key.split('|');
                            schedule.push({
                                'קבוצה': grpNum,
                                'סוג': String(ev.CategoryText || 'הרצאה').trim(),
                                'יום': HEBREW_WEEKDAYS[Number(dayIdxStr)],
                                'שעה': hours,
                                'בניין': building,
                                'חדר': roomNum,
                                'מרצה/מתרגל': persons,
                                'מס.': grpNum
                            });
                        }
                    });
                } else {
                    const dayMatch = summary.match(/(ראשון|שני|שלישי|רביעי|חמישי|שישי)/);
                    const timeMatch = summary.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
                    if (dayMatch && timeMatch) {
                        schedule.push({
                            'קבוצה': grpNum,
                            'סוג': String(ev.CategoryText || 'הרצאה').trim(),
                            'יום': dayMatch[1],
                            'שעה': `${timeMatch[1].padStart(5, '0')} - ${timeMatch[2].padStart(5, '0')}`,
                            'בניין': building,
                            'חדר': roomNum,
                            'מרצה/מתרגל': persons,
                            'מס.': grpNum
                        });
                    }
                }
            }
        }
        return { general, schedule };
    });

    return postprocessSapCourses(courses.filter(Boolean));
}

async function fetchSemesterViaCdn(year, semester) {
    const primaryUrl = PRIMARY_CDN_TPL.replace('{year}', year).replace('{sem}', semester);
    const fallbackUrl = FALLBACK_GH_TPL.replace('{year}', year).replace('{sem}', semester);
    let res = await requestHttp(primaryUrl);
    if (res.statusCode < 200 || res.statusCode >= 300) {
        res = await requestHttp(fallbackUrl);
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`CDN & GH fallback failed for ${year}_${semester} (HTTP ${res.statusCode})`);
    }
    return postprocessSapCourses(JSON.parse(res.body));
}

function loadExistingDbSafely() {
    if (!fs.existsSync(CHEESEFORK_DB_PATH)) return [];
    const raw = fs.readFileSync(CHEESEFORK_DB_PATH, 'utf8');
    const idx = raw.indexOf('[');
    const lastIdx = raw.lastIndexOf(']');
    if (idx < 0 || lastIdx <= idx) return [];
    return JSON.parse(raw.slice(idx, lastIdx + 1));
}

async function runCli() {
    const sourceArg = (process.argv.find(a => a.startsWith('--source=')) || '--source=cdn').split('=')[1];
    console.log(`=== Semestero Technion SAP Catalog Ingestion (--source=${sourceArg}) ===`);

    let targetSem = { year: 2026, semester: 200 };
    let courses = [];

    if (sourceArg === 'odata') {
        const sems = await fetchODataSemesters();
        if (sems.length < 3) throw new Error(`Anti-regression: SemesterSet returned only ${sems.length} semesters`);
        targetSem = sems[0];
        courses = await fetchSemesterViaOData(targetSem.year, targetSem.semester);
    } else {
        const semRes = await requestHttp(LAST_SEMESTERS_URL);
        if (semRes.statusCode >= 200 && semRes.statusCode < 300) {
            const list = JSON.parse(semRes.body);
            if (Array.isArray(list) && list.length >= 3) {
                targetSem = list[0];
            }
        }
        courses = await fetchSemesterViaCdn(targetSem.year, targetSem.semester);
    }

    const existingDb = loadExistingDbSafely();
    const prevScheduled = existingDb.filter(c => c && Array.isArray(c.schedule) && c.schedule.length > 0).length;
    const guard = validateAntiRegression(courses, 0);
    if (!guard.ok) throw new Error(`Anti-regression aborted write: ${guard.reason}`);

    const canonicalMap = new Map();
    existingDb.forEach(item => {
        const raw = String(item.rawNum || '').trim();
        const c6 = String(item.code6 || toCode6(raw)).trim();
        const key = c6 || raw;
        if (key) canonicalMap.set(key, Object.assign({}, item, { code6: c6, rawNum: raw }));
    });

    let updated = 0;
    let added = 0;
    courses.forEach(c => {
        const g = c.general || {};
        const rawNum = String(g['מספר מקצוע'] || '').trim();
        const code6 = toCode6(rawNum);
        const key = code6 || rawNum;
        if (!key) return;
        const existing = canonicalMap.get(key);
        if (existing) updated++; else added++;

        const schedule = (c.schedule || []).map(s => ({
            group: s['קבוצה'] || 0,
            type: s['סוג'] || '',
            day: s['יום'] || '',
            hours: s['שעה'] || '',
            building: normalizeBuildingName(s['בניין'] || ''),
            room: s['חדר'] || '',
            lecturer: s['מרצה/מתרגל'] || ''
        }));

        canonicalMap.set(key, Object.assign({}, existing || {}, {
            rawNum,
            code6,
            name: (g['שם מקצוע'] || '').trim() || (existing ? existing.name : ''),
            credits: parseFloat(g['נקודות'] || '3') || (existing ? existing.credits : 3),
            faculty: (g['פקולטה'] || '').trim() || (existing ? existing.faculty : ''),
            prereqs: (g['מקצועות קדם'] || '').trim() || (existing ? existing.prereqs : ''),
            coreqs: (g['מקצועות צמודים'] || '').trim() || (existing ? existing.coreqs : ''),
            antiRequisites: (g['מקצועות ללא זיכוי נוסף'] || '').trim() || (existing ? existing.antiRequisites : ''),
            responsible: (g['אחראים'] || '').trim() || (existing ? existing.responsible : ''),
            framework: (g['מסגרת לימודים'] || '').trim() || (existing ? existing.framework : ''),
            moedA: (g['מועד א'] || '').trim() || (existing ? existing.moedA : ''),
            moedB: (g['מועד ב'] || '').trim() || (existing ? existing.moedB : ''),
            midtermA: (g['בוחן מועד א'] || '').trim() || (existing ? existing.midtermA : ''),
            midtermB: (g['בוחן מועד ב'] || '').trim() || (existing ? existing.midtermB : ''),
            midtermC: (g['בוחן מועד ג'] || '').trim() || (existing ? existing.midtermC : ''),
            syllabus: (g['סילבוס'] || '').trim() || (existing ? existing.syllabus : ''),
            schedule: schedule.length > 0 ? schedule : (existing ? existing.schedule : []),
            dataSource: `Technion SAP SLcM ${targetSem.year}_${targetSem.semester} (${sourceArg})`
        }));
    });

    const finalCourses = Array.from(canonicalMap.values()).sort((a, b) => (a.code6 || a.rawNum).localeCompare(b.code6 || b.rawNum));
    const finalGuard = validateAntiRegression(finalCourses, prevScheduled);
    if (!finalGuard.ok) throw new Error(`Anti-regression aborted final merge: ${finalGuard.reason}`);

    const header = `/**\n * Semestero Consolidated Academic Course Catalog\n * Authoritative data sourced from Technion SAP SLcM (${sourceArg})\n * Term: ${targetSem.year}_${targetSem.semester}\n * Total Courses: ${finalCourses.length}\n * Generated: ${new Date().toISOString()}\n */\n(typeof window !== 'undefined' ? window : global).CHEESEFORK_DB = `;
    fs.writeFileSync(CHEESEFORK_DB_PATH, header + JSON.stringify(finalCourses, null, 2) + ';\n', 'utf8');
    console.log(`[SAP Ingest] Wrote ${finalCourses.length} courses (${updated} updated, ${added} added) from ${targetSem.year}_${targetSem.semester}.`);
}

module.exports = {
    BATCH_BOUNDARY,
    REQUIRED_SAP_HEADERS,
    toCode6,
    normalizeBuildingName,
    parseSapJsonDate,
    parseSapPtTime,
    buildBatchBody,
    parseBatch202Response,
    postprocessSapCourses,
    validateAntiRegression,
    buildPrereqString,
    extractCoreqsFromNote,
    mapExamCategory
};

if (require.main === module) {
    runCli().catch(err => {
        console.error('[SAP Ingest Fatal Error]', err);
        process.exit(1);
    });
}

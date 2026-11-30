// Firestore REST + xizmat hisobi (service account) orqali kirish — Edge Runtime uchun, qo'shimcha paketlarsiz.
// Faqat serverda ishlatiladi: qoidalarni aylanib o'tadi (admin huquqi), shuning uchun faqat tekshirilgan
// amallar uchun foydalaning. Vercel env: FIREBASE_SERVICE_ACCOUNT (xizmat hisobi JSON kaliti; JSON yoki base64).
const PROJECT_ID = 'ziyomap';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

// ---------- Qiymatlarni Firestore REST formatiga / formatidan o'girish ----------
export function toValue(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (v instanceof Date) return { timestampValue: v.toISOString() };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(toValue) } : {} };
    if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
    return { nullValue: null };
}
export function toFields(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) if (v !== undefined) out[k] = toValue(v);
    return out;
}
export function fromValue(v) {
    if (!v || 'nullValue' in v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('timestampValue' in v) return new Date(v.timestampValue);
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
    if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
    if ('referenceValue' in v) return v.referenceValue;
    return null;
}
export function fromFields(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields || {})) out[k] = fromValue(v);
    return out;
}

// ---------- OAuth kirish tokeni (JWT → access_token) ----------
let cache = { token: '', exp: 0 };

function b64url(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));

function loadServiceAccount() {
    let raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT sozlanmagan');
    if (!raw.startsWith('{')) { try { raw = atob(raw); } catch { /* JSON deb qabul qilamiz */ } }
    const sa = JSON.parse(raw);
    if (!sa.client_email || !sa.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT noto\u2018g\u2018ri (client_email/private_key yo\u2018q)');
    return sa;
}

let inflight = null; // bir vaqtda kelgan so'rovlar bitta tokenni kutadi (sovuq ishga tushishda ortiqcha chaqiruvlar bo'lmasin)

export function accessToken() {
    const now = Math.floor(Date.now() / 1000);
    if (cache.token && cache.exp > now + 60) return Promise.resolve(cache.token);
    if (!inflight) inflight = fetchAccessToken().finally(() => { inflight = null; });
    return inflight;
}

async function fetchAccessToken() {
    const now = Math.floor(Date.now() / 1000);
    const sa = loadServiceAccount();
    const pem = sa.private_key.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const head = enc({ alg: 'RS256', typ: 'JWT' });
    const claims = enc({
        iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    });
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head + '.' + claims)));
    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + claims + '.' + b64url(sig),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error('Google kirish tokeni olinmadi: ' + (data.error_description || res.status));
    cache = { token: data.access_token, exp: now + (data.expires_in || 3600) };
    return cache.token;
}

async function call(method, path, { query = '', body } = {}) {
    const res = await fetch(`${BASE}/${path}${query}`, {
        method,
        headers: { Authorization: 'Bearer ' + (await accessToken()), 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
    });
    return res;
}

// Hujjatni o'qiydi; yo'q bo'lsa null
export async function getDoc(path) {
    const res = await call('GET', path);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore o'qish xatosi (${res.status}): ${path}`);
    const d = await res.json();
    return fromFields(d.fields);
}

// Hujjatni TO'LIQ almashtiradi (yo'q bo'lsa yaratadi)
export async function setDoc(path, data) {
    const res = await call('PATCH', path, { body: { fields: toFields(data) } });
    if (!res.ok) throw new Error(`Firestore yozish xatosi (${res.status}): ${path}`);
}

// Faqat ko'rsatilgan maydonlarni yangilaydi; hujjat mavjud bo'lishi shart
export async function updateDoc(path, data) {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const query = '?currentDocument.exists=true&' + keys.map((k) => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&');
    const res = await call('PATCH', path, { query, body: { fields: toFields(data) } });
    if (!res.ok) throw new Error(`Firestore yangilash xatosi (${res.status}): ${path}`);
}

// Hisoblagich maydonlarini atomik oshiradi (hujjat yo'q bo'lsa yaratadi): incrementFields('usage-server/x', { lesson: 1 })
export async function incrementFields(path, fields) {
    const name = `projects/${PROJECT_ID}/databases/(default)/documents/${path}`;
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (await accessToken()), 'Content-Type': 'application/json' },
        body: JSON.stringify({
            writes: [{
                transform: {
                    document: name,
                    fieldTransforms: Object.entries(fields).map(([f, n]) => ({ fieldPath: f, increment: { integerValue: String(n) } })),
                },
            }],
        }),
    });
    if (!res.ok) throw new Error(`Firestore increment xatosi (${res.status}): ${path}`);
}

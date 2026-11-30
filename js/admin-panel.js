import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import { tgStatus, resolveTarget, sendPost, deletePost, sendMessage, getUpdates, buildNewsHtml } from './telegram-post.js';
import {
    getFirestore,
    collection,
    query,
    where,
    orderBy,
    limit,
    getDocs,
    getDoc,
    getCountFromServer,
    doc,
    setDoc,
    updateDoc,
    deleteDoc,
    serverTimestamp,
    writeBatch,
    increment,
    deleteField,
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js';

const firebaseConfig = {
    apiKey: 'AIzaSyA2LiNy7o7l6kn1FTvOcXqBs14M3PVsjbI',
    authDomain: 'ziyomap.firebaseapp.com',
    projectId: 'ziyomap',
    storageBucket: 'ziyomap.firebasestorage.app',
    messagingSenderId: '982123868162',
    appId: '1:982123868162:web:6845723988c030fcd1f71b',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(app);
const authInst = getAuth(app);

// Avvalgi sahifada (kirish.html) saqlangan Firebase sessiyasi to'liq
// yuklanguncha kutamiz — aks holda Firestore so'rovlari "kirmagan" deb hisoblanadi.
const authReady = new Promise((resolve) => {
    const unsub = onAuthStateChanged(authInst, () => {
        unsub();
        resolve();
    });
});

const gate = document.getElementById('gate');
const wrap = document.getElementById('wrap');
const statusMsg = document.getElementById('status-msg');

function setStatus(text, type) {
    if (!text) {
        statusMsg.className = '';
        statusMsg.textContent = '';
        return;
    }
    statusMsg.textContent = text;
    statusMsg.className = 'show ' + (type || 'info');
    setTimeout(() => setStatus(''), 4000);
}

function escapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = str == null ? '' : String(str);
    return d.innerHTML;
}

function formatDateTime(isoStr) {
    if (!isoStr) return '\u2014';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* ── KIRISHNI TEKSHIRISH ── */
async function boot(isAdmin) {
    if (!isAdmin) {
        gate.innerHTML =
            '<i class="fas fa-lock"></i><p>Bu sahifaga kirish huquqingiz yo\u2018q.<br>Faqat admin sifatida belgilangan Google hisob bilan kiring.</p>';
        return;
    }
    await authReady;
    gate.style.display = 'none';
    wrap.classList.add('show');

    if (!authInst.currentUser) {
        setStatus('Sessiyangiz eskirgan. Iltimos, chiqib, Google orqali qayta kiring — aks holda ma\u2018lumotlar yuklanmaydi.', 'error');
    }

    if (window.ZiyomapIsOwner) {
        document.getElementById('admins-tab-btn').style.display = '';
    }
    initTabs();
    loadStats();
    loadSubscriptionStats();
    loadActiveUsersChart();
    loadContests();
    loadNotifications();
    loadUsers();
    loadSiteContent();
    loadTests();
    loadMeetLinks();
    if (window.ZiyomapIsOwner) loadAdmins();
}

document.addEventListener('ziyomap-admin-checked', (e) => boot(e.detail));
// agar voqea allaqachon otib ketgan bo'lsa (juda tez yuklangan holat)
setTimeout(() => {
    if (window.ZiyomapIsAdmin !== undefined && wrap.classList.contains('show') === false && gate.querySelector('.fa-spin')) {
        boot(!!window.ZiyomapIsAdmin);
    }
}, 2500);

/* ── YANGI BO'LIMLAR UCHUN QO'SHIMCHA TABLAR ── */
function registerExtraTab({ name, icon, label, after, before, onShow }) {
    const existing = document.getElementById('panel-' + name);
    if (existing) return existing;
    const refName = after || before;
    const refBtn = document.querySelector(`.tab-btn[data-tab="${refName}"]`);
    const refPanel = document.getElementById('panel-' + refName);
    if (!refBtn || !refPanel) return null;
    const btn = document.createElement('button');
    btn.className = 'tab-btn';
    btn.dataset.tab = name;
    btn.innerHTML = `<i class="fas ${icon}"></i> ${label}`;
    refBtn.insertAdjacentElement(after ? 'afterend' : 'beforebegin', btn);
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.id = 'panel-' + name;
    refPanel.insertAdjacentElement(after ? 'afterend' : 'beforebegin', panel);
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.panel').forEach((pp) => pp.classList.remove('active'));
        btn.classList.add('active');
        panel.classList.add('active');
        if (onShow) onShow();
    });
    return panel;
}

/* ── BOSH SAHIFA YANGILIKLARI (admin) ── */
function initNewsAdmin() {
    const esc2 = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let loaded = false;
    let items = [];
    let editingId = null;
    let imageUrl = '';

    const panel = registerExtraTab({ name: 'news', icon: 'fa-newspaper', label: 'Yangiliklar', before: 'content', onShow: () => { if (!loaded) loadList(); refreshTgNote(); } });
    if (!panel) return;
    panel.innerHTML = `
        <div class="card">
            <h3><i class="fas fa-newspaper"></i> Bosh sahifa yangiliklari</h3>
            <p style="color:var(--muted);font-size:0.85rem;margin-bottom:14px">Bu yerda yozgan yangilik bosh sahifadagi \u201CYangiliklar\u201D bo\u2018limida kartochka bo\u2018lib chiqadi. Yangilik bo\u2018lmasa, bo\u2018lim sahifada ko\u2018rinmaydi.</p>
            <div class="field"><label>Sarlavha</label><input type="text" id="nw-title" maxlength="120" placeholder="Masalan: Fizika olimpiadasi g\u2018oliblari e\u2019lon qilindi"></div>
            <div class="field"><label>Matn</label><textarea id="nw-body" rows="5" maxlength="2000" placeholder="Yangilik matni..."></textarea></div>
            <div class="field"><label>Rasm (ixtiyoriy)</label>
                <input type="file" id="nw-image" accept="image/png,image/jpeg,image/webp">
                <img id="nw-preview" alt="" style="display:none;max-height:120px;margin-top:8px;border-radius:10px">
                <button type="button" class="contest-filter-btn" id="nw-image-clear" style="display:none;margin-top:8px"><i class="fas fa-xmark"></i> Rasmni olib tashlash</button>
            </div>
            <div class="field"><label>Havola (ixtiyoriy \u2014 \u201CBatafsil\u201D tugmasi uchun)</label><input type="text" id="nw-link" placeholder="https://..."></div>
            <div class="field"><label>Sana</label><input type="date" id="nw-date"></div>
            <div style="display:flex;gap:18px;flex-wrap:wrap;margin:8px 0 14px">
                <label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="nw-pinned"> Yuqorida mahkamlash</label>
                <label style="display:flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="nw-published" checked> E\u2019lon qilingan (bosh sahifada ko\u2018rinadi)</label>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn btn-primary" id="nw-save"><i class="fas fa-check"></i> Saqlash</button>
                <button class="btn" id="nw-save-tg" style="background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;border:none"><i class="fab fa-telegram"></i> Saqlash va Telegramga yuborish</button>
                <button class="btn" id="nw-reset" style="display:none">Bekor qilish</button>
            </div>
            <p id="nw-tg-note" style="font-size:0.8rem;margin-top:8px;color:var(--muted)"></p>
            <p id="nw-status" style="font-size:0.85rem;margin-top:10px;min-height:18px"></p>
        </div>
        <div class="card">
            <h3><i class="fas fa-list"></i> Yangiliklar ro\u2018yxati</h3>
            <div id="nw-list"><div class="empty">Yuklanmoqda...</div></div>
        </div>`;

    const $ = (id) => panel.querySelector('#' + id);
    const setSt = (msg, color) => { $('nw-status').textContent = msg || ''; $('nw-status').style.color = color || 'var(--muted)'; };
    const todayISO = () => new Date().toISOString().slice(0, 10);
    $('nw-date').value = todayISO();

    function showPreview() {
        const img = $('nw-preview');
        img.style.display = imageUrl ? 'block' : 'none';
        if (imageUrl) img.src = imageUrl;
        $('nw-image-clear').style.display = imageUrl ? '' : 'none';
    }

    // Rasmni kichraytiramiz (Firestore hujjati 1 MB dan oshmasin)
    function shrinkImage(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Fayl o\u2018qilmadi'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('Rasm ochilmadi'));
                img.onload = () => {
                    const k = Math.min(1, 900 / Math.max(img.width, img.height));
                    const w = Math.max(1, Math.round(img.width * k));
                    const h = Math.max(1, Math.round(img.height * k));
                    const c = document.createElement('canvas');
                    c.width = w;
                    c.height = h;
                    const ctx = c.getContext('2d');
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, w, h);
                    ctx.drawImage(img, 0, 0, w, h);
                    let q = 0.85, out = c.toDataURL('image/jpeg', q);
                    while (out.length > 380000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
                    if (out.length > 380000) reject(new Error('Rasm juda og\u2018ir \u2014 kichikroq rasm tanlang.'));
                    else resolve(out);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    $('nw-image').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setSt('Faqat PNG, JPG yoki WEBP rasm yuklang.', 'var(--red)'); return; }
        try {
            setSt('Rasm tayyorlanmoqda...');
            imageUrl = await shrinkImage(file);
            showPreview();
            setSt('');
        } catch (err) {
            console.error(err);
            setSt(err.message || 'Rasm yuklanmadi.', 'var(--red)');
        }
    });
    $('nw-image-clear').addEventListener('click', () => { imageUrl = ''; showPreview(); });

    function resetForm() {
        editingId = null;
        imageUrl = '';
        $('nw-title').value = '';
        $('nw-body').value = '';
        $('nw-link').value = '';
        $('nw-date').value = todayISO();
        $('nw-pinned').checked = false;
        $('nw-published').checked = true;
        $('nw-reset').style.display = 'none';
        $('nw-save').innerHTML = '<i class="fas fa-check"></i> Saqlash';
        showPreview();
    }
    $('nw-reset').addEventListener('click', () => { resetForm(); setSt(''); });

    function safeLink(v) {
        const t = String(v || '').trim();
        if (!t) return '';
        if (/^https?:\/\//i.test(t)) return t;
        if (/^[\w\-./]+\.html(\?[\w=&\-]*)?(#[\w\-]*)?$/.test(t)) return t;
        return null; // yaroqsiz
    }

    /* ── Telegram ── */
    let tgCfg = null;
    async function getTg(force) {
        if (tgCfg && !force) return tgCfg;
        let settings = {};
        try {
            const snap = await getDoc(doc(db, 'site-content', 'telegram-settings'));
            settings = snap.exists() ? snap.data() : {};
        } catch (e) {
            console.error('Telegram sozlamalari o\u2018qilmadi:', e);
        }
        tgCfg = await resolveTarget(settings);
        return tgCfg;
    }
    function tgProblem(t) {
        if (!t.configured) return 'Bot tokeni Vercel\u2019da sozlanmagan (TELEGRAM_BOT_TOKEN).';
        if (!t.ready) return 'Telegram kanal ko\u2018rsatilmagan: \u201CTelegram\u201D bo\u2018limida kanal username\u2019ni kiriting.';
        return '';
    }
    async function refreshTgNote() {
        const t = await getTg(true);
        const note = $('nw-tg-note');
        const problem = tgProblem(t);
        if (problem) {
            note.style.color = 'var(--red)';
            note.textContent = problem;
        } else {
            note.style.color = 'var(--muted)';
            note.textContent = t.fallback
                ? 'Kanal kiritilmagan \u2014 post admin chatiga (Chat ID) yuboriladi.'
                : 'Telegram: post ' + t.label + ' kanaliga yuboriladi (bot kanalda administrator bo\u2018lishi kerak).';
        }
    }
    async function sendNewsToTelegram(n) {
        const t = await getTg(true);
        const problem = tgProblem(t);
        if (problem) throw new Error(problem);
        const r = await sendPost({ html: buildNewsHtml(n, 'https://www.ziyomap.uz/#news'), photo: n.imageUrl, channel: t.chat });
        await setDoc(doc(db, 'site-content', n.id), { telegramMessageId: r.message_id, telegramChat: r.chat || t.chat || null, telegramPostedAt: serverTimestamp() }, { merge: true });
        return r;
    }

    async function saveNews(sendTg) {
        const title = $('nw-title').value.trim();
        const body = $('nw-body').value.trim();
        if (!title) { setSt('Sarlavhani yozing.', 'var(--red)'); return; }
        if (!body) { setSt('Matnni yozing.', 'var(--red)'); return; }
        const link = safeLink($('nw-link').value);
        if (link === null) { setSt('Havola https:// bilan boshlansin (yoki sayt ichidagi .html sahifa bo\u2018lsin).', 'var(--red)'); return; }
        if (sendTg && !$('nw-published').checked) { setSt('Telegramga yuborish uchun \u201CE\u2019lon qilingan\u201D belgisini yoqing.', 'var(--red)'); return; }
        const existing = editingId ? items.find((x) => x.id === editingId) : null;
        if (sendTg && existing && existing.telegramMessageId &&
            !confirm('Bu yangilik Telegramga allaqachon yuborilgan. Yana yuborilsinmi (takroriy post chiqadi)?')) {
            sendTg = false;
        }
        const id = editingId || ('news_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
        const btns = [$('nw-save'), $('nw-save-tg')];
        btns.forEach((x) => { x.disabled = true; });
        try {
            const payload = {
                type: 'news',
                title,
                body,
                link,
                imageUrl: imageUrl || '',
                date: $('nw-date').value || todayISO(),
                pinned: $('nw-pinned').checked,
                published: $('nw-published').checked,
                updatedAt: serverTimestamp(),
            };
            if (!editingId) payload.createdAt = serverTimestamp();
            await setDoc(doc(db, 'site-content', id), payload, { merge: true });

            let tgErr = '';
            if (sendTg) {
                setSt('Telegramga yuborilmoqda...');
                try { await sendNewsToTelegram({ id, title, body, link, imageUrl: imageUrl || '' }); }
                catch (e) { console.error(e); tgErr = e.message || 'noma\u2019lum xato'; }
            }
            resetForm();
            await loadList();
            if (tgErr) setSt('Saqlandi, lekin Telegramga yuborib bo\u2018lmadi: ' + tgErr, 'var(--red)');
            else setSt(sendTg ? 'Saqlandi va Telegramga yuborildi \u2713' : 'Saqlandi.', 'var(--green)');
        } catch (err) {
            console.error('Yangilikni saqlashda xatolik:', err);
            setSt('Saqlanmadi \u2014 internetni tekshirib, qayta urinib ko\u2018ring.', 'var(--red)');
        } finally {
            btns.forEach((x) => { x.disabled = false; });
        }
    }
    $('nw-save').addEventListener('click', () => saveNews(false));
    $('nw-save-tg').addEventListener('click', () => saveNews(true));

    function renderList() {
        const el = $('nw-list');
        if (!items.length) { el.innerHTML = '<div class="empty">Hali yangilik yo\u2018q.</div>'; return; }
        el.innerHTML = '';
        items.forEach((n) => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:12px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:12px;margin-bottom:8px;flex-wrap:wrap';
            const thumb = n.imageUrl && /^data:image\//.test(n.imageUrl)
                ? `<img src="${n.imageUrl}" alt="" style="width:64px;height:48px;object-fit:cover;border-radius:8px;flex-shrink:0">`
                : '<div style="width:64px;height:48px;border-radius:8px;background:rgba(148,163,184,0.15);display:flex;align-items:center;justify-content:center;flex-shrink:0"><i class="fas fa-newspaper" style="opacity:.5"></i></div>';
            const chips = [
                n.pinned ? '<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700">Mahkamlangan</span>' : '',
                n.published === false ? '<span style="background:#e2e8f0;color:#475569;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700">Yashirin</span>' : '<span style="background:#dcfce7;color:#166534;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700">E\u2019lon qilingan</span>',
                n.telegramMessageId ? '<span style="background:#e0f2fe;color:#0369a1;padding:2px 8px;border-radius:999px;font-size:0.7rem;font-weight:700">Telegramga yuborilgan</span>' : '',
            ].join(' ');
            row.innerHTML = `${thumb}
                <div style="flex:1;min-width:180px"><div style="font-weight:700">${esc2(n.title)}</div>
                <div style="font-size:0.78rem;color:var(--muted);margin:2px 0 4px">${esc2(n.date || '')}</div>${chips}</div>`;
            const tgb = document.createElement('button');
            tgb.type = 'button';
            tgb.className = 'btn';
            tgb.innerHTML = '<i class="fab fa-telegram"></i> Telegram';
            tgb.title = 'Telegramga yuborish';
            tgb.addEventListener('click', async () => {
                $('nw-status').scrollIntoView({ behavior: 'smooth', block: 'center' });
                if (n.published === false) { setSt('Yashirin yangilik Telegramga yuborilmaydi \u2014 avval \u201CE\u2019lon qilingan\u201D qiling.', 'var(--red)'); return; }
                if (n.telegramMessageId && !confirm('Bu yangilik Telegramga allaqachon yuborilgan. Yana yuborilsinmi (takroriy post chiqadi)?')) return;
                tgb.disabled = true;
                setSt('Telegramga yuborilmoqda...');
                try {
                    await sendNewsToTelegram(n);
                    setSt('Telegramga yuborildi \u2713', 'var(--green)');
                    await loadList();
                } catch (e) {
                    console.error(e);
                    setSt('Telegramga yuborib bo\u2018lmadi: ' + (e.message || 'noma\u2019lum xato'), 'var(--red)');
                    tgb.disabled = false;
                }
            });
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'btn';
            edit.innerHTML = '<i class="fas fa-pen"></i> Tahrirlash';
            edit.addEventListener('click', () => {
                editingId = n.id;
                imageUrl = n.imageUrl || '';
                $('nw-title').value = n.title || '';
                $('nw-body').value = n.body || '';
                $('nw-link').value = n.link || '';
                $('nw-date').value = n.date || todayISO();
                $('nw-pinned').checked = !!n.pinned;
                $('nw-published').checked = n.published !== false;
                $('nw-reset').style.display = '';
                $('nw-save').innerHTML = '<i class="fas fa-check"></i> Yangilash';
                showPreview();
                setSt('Tahrirlash rejimi.');
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn';
            del.style.color = 'var(--red)';
            del.innerHTML = '<i class="fas fa-trash"></i>';
            del.title = 'O\u2018chirish';
            del.addEventListener('click', async () => {
                if (!confirm(`\u201C${n.title}\u201D yangiligi o\u2018chirilsinmi?`)) return;
                const alsoTg = !!n.telegramMessageId && confirm('Telegram kanaldagi postni ham o\u2018chiraymi?');
                try {
                    await deleteDoc(doc(db, 'site-content', n.id));
                    if (alsoTg) {
                        try {
                            const t = await getTg(true);
                            await deletePost({ messageId: n.telegramMessageId, channel: n.telegramChat || t.chat });
                        } catch (e) { console.error(e); setSt('Yangilik o\u2018chirildi, lekin Telegram postini o\u2018chirib bo\u2018lmadi: ' + e.message, 'var(--red)'); }
                    }
                    if (editingId === n.id) resetForm();
                    await loadList();
                } catch (err) {
                    console.error(err);
                    setSt('O\u2018chirilmadi.', 'var(--red)');
                }
            });
            row.append(tgb, edit, del);
            el.appendChild(row);
        });
    }

    async function loadList() {
        try {
            const snap = await getDocs(query(collection(db, 'site-content'), where('type', '==', 'news')));
            items = [];
            snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
            items.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.date || '').localeCompare(String(a.date || '')));
            loaded = true;
            renderList();
        } catch (err) {
            console.error('Yangiliklarni yuklashda xatolik:', err);
            $('nw-list').innerHTML = '<div class="empty">Yuklanmadi. Sahifani yangilab ko\u2018ring.</div>';
        }
    }
}
initNewsAdmin();

/* ── TABLAR ── */
function initTabs() {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
            document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('panel-' + btn.dataset.tab).classList.add('active');
        });
    });
}

/* ── STATISTIKA ── */
async function loadStats() {
    try {
        const [regSnap, contC, openC, admC, usersC] = await Promise.all([
            getDocs(collection(db, 'registrations')),
            getCountFromServer(collection(db, 'contests')),
            getCountFromServer(query(collection(db, 'contests'), where('status', '==', 'open'))),
            getCountFromServer(collection(db, 'admins')),
            getCountFromServer(collection(db, 'users')),
        ]);
        document.getElementById('st-reg').textContent = regSnap.size;
        document.getElementById('st-contests').textContent = contC.data().count;
        document.getElementById('st-open').textContent = openC.data().count;
        document.getElementById('st-admins').textContent = admC.data().count + 1; // +1 = owner
        document.getElementById('st-users').textContent = usersC.data().count;
    } catch (err) {
        console.error(err);
    }

    const usageEl = document.getElementById('usageStatsList');
    try {
        const snap = await getDocs(collection(db, 'usage-stats'));
        if (snap.empty) {
            usageEl.innerHTML = '<div class="empty">Hali statistika yig\u2018ilmagan.</div>';
            return;
        }
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        rows.sort((a, b) => (b.count || 0) - (a.count || 0));
        usageEl.innerHTML = rows
            .slice(0, 15)
            .map(
                (r) => `<div class="admin-row"><span>${escapeHtml(r.label || r.id)}</span><b>${r.count || 0}</b></div>`
            )
            .join('');
    } catch (err) {
        console.error(err);
        usageEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── TANLOV BO'YICHA STATISTIKA ── */
function renderBarChart(items, maxItems = 8) {
    // items: [{label, value}], eng katta qiymatga nisbatan foiz bo'yicha chiziladi
    if (!items.length) return '<div class="empty">Ma\u2019lumot yo\u2018q.</div>';
    const sorted = [...items].sort((a, b) => b.value - a.value).slice(0, maxItems);
    const max = Math.max(...sorted.map((i) => i.value), 1);
    return sorted
        .map(
            (i) => `<div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:0.82rem;margin-bottom:3px">
                    <span>${escapeHtml(i.label)}</span><b>${i.value}</b>
                </div>
                <div style="background:var(--primary-light);border-radius:6px;height:10px;overflow:hidden">
                    <div style="width:${Math.round((i.value / max) * 100)}%;background:var(--primary);height:100%;border-radius:6px"></div>
                </div>
            </div>`
        )
        .join('');
}

// items: [{label, value}] — BERILGAN TARTIBDA chiziladi (qiymat bo'yicha saralanmaydi) —
// xronologik (kun-kunma-kun) grafiklar uchun, masalan faol foydalanuvchilar tendensiyasi.
function renderTrendChart(items) {
    if (!items.length) return '<div class="empty">Ma\u2019lumot yo\u2018q.</div>';
    const max = Math.max(...items.map((i) => i.value), 1);
    return `<div style="display:flex;align-items:flex-end;gap:6px;height:140px;padding-top:10px">
        ${items
            .map(
                (i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%">
                    <div style="font-size:0.7rem;font-weight:700;color:var(--primary);margin-bottom:4px">${i.value || ''}</div>
                    <div style="width:100%;max-width:26px;background:var(--primary);border-radius:5px 5px 0 0;height:${Math.max(Math.round((i.value / max) * 100), i.value > 0 ? 4 : 0)}%;transition:height .3s"></div>
                    <div style="font-size:0.66rem;color:var(--muted);margin-top:6px;white-space:nowrap">${escapeHtml(i.label)}</div>
                </div>`
            )
            .join('')}
    </div>`;
}

/* ── OBUNA STATISTIKASI ── */
async function loadSubscriptionStats() {
    const box = document.getElementById('obunaStatsBox');
    if (!box) return;
    try {
        const settingsSnap = await getDoc(doc(db, 'site-content', 'obuna-settings'));
        const plans = settingsSnap.exists() ? (settingsSnap.data().plans || []) : [];
        if (!plans.length) {
            box.innerHTML = '<div class="empty">Hali obuna rejalari sozlanmagan.</div>';
            return;
        }
        const counts = await Promise.all(
            plans.map((_, i) => getCountFromServer(query(collection(db, 'users'), where('planId', '==', i))))
        );
        let totalRevenue = 0;
        let totalPaidUsers = 0;
        const rows = plans
            .map((p, i) => {
                const count = counts[i].data().count;
                const priceNum = Number(String(p.price || '').replace(/[^0-9]/g, '')) || 0;
                const revenue = count * priceNum;
                if (i > 0) { totalRevenue += revenue; totalPaidUsers += count; }
                return { name: p.name || `${i + 1}-reja`, count, priceNum, revenue, isFree: i === 0 };
            });
        box.innerHTML = `
            <table style="width:100%;border-collapse:collapse;font-size:0.86rem">
                <thead><tr style="text-align:left;color:var(--muted);font-size:0.78rem">
                    <th style="padding:6px 8px 10px 0">Reja</th>
                    <th style="padding:6px 8px 10px">Foydalanuvchilar</th>
                    <th style="padding:6px 0 10px">Taxminiy oylik daromad</th>
                </tr></thead>
                <tbody>
                ${rows.map((r) => `<tr style="border-top:1px solid var(--border,#e2e8f0)">
                    <td style="padding:9px 8px 9px 0;font-weight:700">${escapeHtml(r.name)}</td>
                    <td style="padding:9px 8px">${r.count}</td>
                    <td style="padding:9px 0">${r.isFree ? '<span style="color:var(--muted)">—</span>' : r.revenue.toLocaleString('uz-UZ') + " so'm"}</td>
                </tr>`).join('')}
                </tbody>
            </table>
            <div style="display:flex;gap:28px;margin-top:18px;flex-wrap:wrap">
                <div><div style="font-size:1.5rem;font-weight:800;color:var(--primary)">${totalPaidUsers}</div><div style="font-size:0.78rem;color:var(--muted)">Jami pullik obunachi</div></div>
                <div><div style="font-size:1.5rem;font-weight:800;color:var(--green,#059669)">${totalRevenue.toLocaleString('uz-UZ')} so'm</div><div style="font-size:0.78rem;color:var(--muted)">Taxminiy jami oylik daromad</div></div>
            </div>
            <p style="color:var(--muted);font-size:0.72rem;margin-top:12px">* "Taxminiy" — chunki hozircha to'lov avtomatik emas; bu faqat admin tomonidan faollashtirilgan rejalar asosida hisoblangan.</p>
        `;
    } catch (err) {
        console.error('Obuna statistikasini yuklashda xatolik:', err);
        box.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── FAOL FOYDALANUVCHILAR GRAFIGI ── */
async function loadActiveUsersChart() {
    const chartBox = document.getElementById('activeUsersChartBox');
    const summaryBox = document.getElementById('activeUsersSummary');
    if (!chartBox) return;
    try {
        const days = [];
        for (let i = 13; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            days.push(d.toISOString().slice(0, 10));
        }
        const snaps = await Promise.all(days.map((day) => getDoc(doc(db, 'daily-active-users', day))));
        const items = days.map((day, i) => {
            const count = snaps[i].exists() ? (snaps[i].data().count || 0) : 0;
            const d = new Date(day);
            return { label: `${d.getDate()}/${d.getMonth() + 1}`, value: count };
        });
        chartBox.innerHTML = renderTrendChart(items);

        const todayCount = items[items.length - 1].value;
        const last7 = items.slice(-7).reduce((s, i) => s + i.value, 0);
        const prev7 = items.slice(-14, -7).reduce((s, i) => s + i.value, 0);
        const growthPct = prev7 > 0 ? Math.round(((last7 - prev7) / prev7) * 100) : (last7 > 0 ? 100 : 0);
        const growthColor = growthPct >= 0 ? 'var(--green,#059669)' : 'var(--red,#dc2626)';
        const growthSign = growthPct >= 0 ? '+' : '';
        if (summaryBox) {
            summaryBox.innerHTML = `
                <div><div style="font-size:1.4rem;font-weight:800;color:var(--primary)">${todayCount}</div><div style="font-size:0.78rem;color:var(--muted)">Bugungi faollar</div></div>
                <div><div style="font-size:1.4rem;font-weight:800">${last7}</div><div style="font-size:0.78rem;color:var(--muted)">Oxirgi 7 kun</div></div>
                <div><div style="font-size:1.4rem;font-weight:800;color:${growthColor}">${growthSign}${growthPct}%</div><div style="font-size:0.78rem;color:var(--muted)">O'tgan haftaga nisbatan</div></div>
            `;
        }
    } catch (err) {
        console.error('Faol foydalanuvchilar grafigini yuklashda xatolik:', err);
        chartBox.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

document.getElementById('stats-contest-select')?.addEventListener('change', async (e) => {
    const contestId = e.target.value;
    const box = document.getElementById('contestStatsBox');
    if (!contestId) {
        box.innerHTML = '';
        return;
    }
    box.innerHTML = '<div class="empty">Hisoblanmoqda...</div>';
    try {
        const snap = await getDocs(query(collection(db, 'registrations'), where('contestId', '==', contestId)));
        const list = [];
        snap.forEach((d) => list.push(d.data()));

        const total = list.length;
        const testedCount = list.filter((r) => r.score !== null && r.score !== undefined).length;
        const interviewedCount = list.filter((r) => r.interviewScore !== null && r.interviewScore !== undefined).length;
        const scores = list.map((r) => r.score).filter((s) => s !== null && s !== undefined);
        const interviewScores = list.map((r) => r.interviewScore).filter((s) => s !== null && s !== undefined);
        const avg = (arr) => (arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : '\u2014');

        const viloyatCounts = {};
        const maktabCounts = {};
        list.forEach((r) => {
            if (r.viloyat) viloyatCounts[r.viloyat] = (viloyatCounts[r.viloyat] || 0) + 1;
            if (r.maktab) maktabCounts[r.maktab] = (maktabCounts[r.maktab] || 0) + 1;
        });
        const viloyatItems = Object.entries(viloyatCounts).map(([label, value]) => ({ label, value }));
        const maktabItems = Object.entries(maktabCounts).map(([label, value]) => ({ label, value }));

        box.innerHTML = `
            <div class="stats-grid" style="margin-bottom:10px">
                <div class="stat-card"><div class="v">${total}</div><div class="k">Ro'yxatdan o'tganlar</div></div>
                <div class="stat-card"><div class="v">${testedCount}</div><div class="k">Test topshirganlar</div></div>
                <div class="stat-card"><div class="v">${interviewedCount}</div><div class="k">Suhbatdan o'tganlar</div></div>
                <div class="stat-card"><div class="v">${avg(scores)}</div><div class="k">O'rtacha test bali</div></div>
                <div class="stat-card"><div class="v">${avg(interviewScores)}</div><div class="k">O'rtacha suhbat bali</div></div>
            </div>
            <h4 style="margin:16px 0 8px">Viloyatlar bo'yicha taqsimot</h4>
            ${renderBarChart(viloyatItems)}
            <h4 style="margin:16px 0 8px">Eng ko'p ishtirokchi bergan maktablar (top 8)</h4>
            ${renderBarChart(maktabItems)}
        `;
    } catch (err) {
        console.error(err);
        box.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
});

// ── Hudud cheklovi (Viloyat/Tuman) tanlash ──
function setupContestHududSelects() {
    const viloyatSelect = document.getElementById('c-restrict-viloyat');
    const tumanSelect = document.getElementById('c-restrict-tuman');
    if (!viloyatSelect || !tumanSelect || !window.UZ_HUDUDLAR) return;
    Object.keys(window.UZ_HUDUDLAR).forEach((viloyat) => {
        const opt = document.createElement('option');
        opt.value = viloyat;
        opt.textContent = viloyat;
        viloyatSelect.appendChild(opt);
    });
    viloyatSelect.addEventListener('change', () => {
        const tumanlar = window.UZ_HUDUDLAR[viloyatSelect.value] || [];
        tumanSelect.innerHTML = '<option value="">— cheklovsiz (barcha tumanlar) —</option>';
        tumanlar.forEach((tuman) => {
            const opt = document.createElement('option');
            opt.value = tuman;
            opt.textContent = tuman;
            tumanSelect.appendChild(opt);
        });
    });
}
setupContestHududSelects();

document.getElementById('c-no-interview')?.addEventListener('change', (e) => {
    document.getElementById('c-interview-fields').style.display = e.target.checked ? 'none' : '';
});

// ── To'lov turi (bepul/pullik) maydonlarini ko'rsatish/yashirish ──
document.getElementById('c-payment-type')?.addEventListener('change', (e) => {
    const isPaid = e.target.value === 'paid';
    document.getElementById('c-payment-amount').disabled = !isPaid;
    document.getElementById('c-payment-details-row').style.display = isPaid ? '' : 'none';
});

/* ── TANLOVLAR ── */
let contestsCache = {};
let contestFilterMode = 'all';

document.querySelectorAll('[data-contest-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
        contestFilterMode = btn.dataset.contestFilter;
        document.querySelectorAll('[data-contest-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        loadContests();
    });
});

async function loadContests() {
    const listEl = document.getElementById('contestsList');
    const selectEl = document.getElementById('reg-contest-select');
    try {
        const snap = await getDocs(query(collection(db, 'contests'), orderBy('createdAt', 'desc')));
        if (snap.empty) {
            listEl.innerHTML = '<div class="empty">Hali tanlov yaratilmagan.</div>';
            return;
        }
        let listHtml = '';
        let selectHtml = '<option value="">— tanlov tanlang —</option>';
        contestsCache = {};
        snap.forEach((d) => {
            const c = d.data();
            contestsCache[d.id] = c;
            const isOpen = c.status === 'open';
            const restrictions = [];
            if (c.minAge || c.maxAge) restrictions.push(`Yosh: ${c.minAge || '0'}–${c.maxAge || '∞'}`);
            if (c.grades && c.grades.length) restrictions.push(`Sinf: ${c.grades.join(', ')}`);
            if (c.restrictViloyat) restrictions.push(`Hudud: ${c.restrictTuman || c.restrictViloyat}`);
            const dates = [];
            if (c.regStartDate || c.regEndDate) dates.push(`Ro'yxat: ${c.regStartDate || '\u2014'} \u2013 ${c.regEndDate || '\u2014'}`);
            if (c.testDateStart || c.testDateEnd) dates.push(`Test: ${c.testDateStart || '\u2014'} \u2013 ${c.testDateEnd || '\u2014'} (${c.testDailyStart || '?'}\u2013${c.testDailyEnd || '?'})`);
            if (c.interviewDateStart || c.interviewDateEnd) dates.push(`Suhbat: ${c.interviewDateStart || '\u2014'} \u2013 ${c.interviewDateEnd || '\u2014'} (${c.interviewDailyStart || '?'}\u2013${c.interviewDailyEnd || '?'})`);
            const paymentBadge = c.isPaid
                ? `<span class="badge" style="background:#fef3c7;color:#92400e;margin-left:6px"><i class="fas fa-money-bill-wave"></i> PULLIK: ${escapeHtml(c.paymentAmount || '?')} so\u2018m</span>`
                : `<span class="badge" style="background:#e0f2fe;color:#075985;margin-left:6px">BEPUL</span>`;
            selectHtml += `<option value="${d.id}">${escapeHtml(c.title)}</option>`;
            if (contestFilterMode === 'open' && !isOpen) return;
            if (contestFilterMode === 'closed' && isOpen) return;
            listHtml += `<div class="contest-item">
                <div>
                    <div class="t">${escapeHtml(c.title)} <span class="badge ${isOpen ? 'open' : 'closed'}">${isOpen ? 'FAOL' : 'YOPIQ'}</span>${paymentBadge}</div>
                    <div class="d">${escapeHtml(c.description || '')}</div>
                    ${restrictions.length ? `<div class="d" style="color:var(--orange);margin-top:2px"><i class="fas fa-filter"></i> ${escapeHtml(restrictions.join(' · '))}</div>` : ''}
                    ${dates.length ? `<div class="d" style="color:var(--primary);margin-top:2px"><i class="fas fa-calendar-days"></i> ${escapeHtml(dates.join(' · '))}</div>` : ''}
                </div>
                <div style="display:flex;gap:8px">
                    <button class="btn ${isOpen ? 'btn-red' : 'btn-green'}" data-toggle="${d.id}" data-next="${isOpen ? 'closed' : 'open'}">
                        <i class="fas ${isOpen ? 'fa-lock' : 'fa-unlock'}"></i> ${isOpen ? 'Yopish' : 'Ochish'}
                    </button>
                    <button class="btn btn-primary" data-edit-contest="${d.id}" title="Tahrirlash"><i class="fas fa-pen"></i></button>
                    <button class="btn btn-red" data-delete-contest="${d.id}" title="O'chirish"><i class="fas fa-trash"></i></button>
                </div>
            </div>`;
        });
        listEl.innerHTML = listHtml || '<div class="empty">Bu filtrga mos tanlov topilmadi.</div>';
        selectEl.innerHTML = selectHtml;
        const tSelect = document.getElementById('t-contest-select');
        const trSelect = document.getElementById('tr-contest-select');
        const meetSelect = document.getElementById('meet-contest-select');
        const statsSelect = document.getElementById('stats-contest-select');
        const ticketSelect = document.getElementById('ticket-contest-select');
        const partnerSelect = document.getElementById('partner-contest-select');
        if (tSelect) tSelect.innerHTML = selectHtml;
        if (trSelect) trSelect.innerHTML = selectHtml;
        if (meetSelect) meetSelect.innerHTML = selectHtml;
        if (statsSelect) statsSelect.innerHTML = selectHtml;
        if (ticketSelect) ticketSelect.innerHTML = selectHtml;
        if (partnerSelect) partnerSelect.innerHTML = selectHtml;

        listEl.querySelectorAll('[data-toggle]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                btn.disabled = true;
                try {
                    await updateDoc(doc(db, 'contests', btn.dataset.toggle), { status: btn.dataset.next });
                    loadContests();
                    loadStats();
                } catch (err) {
                    console.error(err);
                    setStatus('Xatolik yuz berdi.', 'error');
                    btn.disabled = false;
                }
            });
        });

        listEl.querySelectorAll('[data-edit-contest]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const c = contestsCache[btn.dataset.editContest];
                if (!c) return;
                document.getElementById('c-edit-id').value = btn.dataset.editContest;
                document.getElementById('c-title').value = c.title || '';
                document.getElementById('c-desc').value = c.description || '';
                document.getElementById('c-organizer').value = c.organizer || '';
                document.getElementById('c-responsible-name').value = c.responsibleName || '';
                { const stSel = document.getElementById('c-stamp-style'); if (stSel) stSel.value = [...stSel.options].some((o) => o.value === c.stampStyle) ? c.stampStyle : 'classic'; }
                document.getElementById('c-responsible-phone').value = c.responsiblePhone || '';
                document.getElementById('c-min-age').value = c.minAge ?? '';
                document.getElementById('c-max-age').value = c.maxAge ?? '';
                document.getElementById('c-grades').value = (c.grades && c.grades.length) ? c.grades.join(',') : '';
                document.getElementById('c-restrict-viloyat').value = c.restrictViloyat || '';
                document.getElementById('c-restrict-viloyat').dispatchEvent(new Event('change'));
                document.getElementById('c-restrict-tuman').value = c.restrictTuman || '';
                document.getElementById('c-payment-type').value = c.isPaid ? 'paid' : 'free';
                document.getElementById('c-payment-type').dispatchEvent(new Event('change'));
                document.getElementById('c-payment-amount').value = c.paymentAmount || '';
                document.getElementById('c-payment-account').value = c.paymentAccount || '';
                document.getElementById('c-payment-receiver').value = c.paymentReceiver || '';
                document.getElementById('c-reg-start').value = c.regStartDate || '';
                document.getElementById('c-reg-end').value = c.regEndDate || '';
                document.getElementById('c-test-date-start').value = c.testDateStart || '';
                document.getElementById('c-test-date-end').value = c.testDateEnd || '';
                document.getElementById('c-test-daily-start').value = c.testDailyStart || '08:00';
                document.getElementById('c-test-daily-end').value = c.testDailyEnd || '18:00';
                document.getElementById('c-test-break-start').value = c.testBreakStart || '';
                document.getElementById('c-test-break-end').value = c.testBreakEnd || '';
                document.getElementById('c-test-slot-minutes').value = c.testSlotMinutes || 30;
                document.getElementById('c-test-slot-capacity').value = c.testSlotCapacity || 15;
                document.getElementById('c-interview-date-start').value = c.interviewDateStart || '';
                document.getElementById('c-interview-date-end').value = c.interviewDateEnd || '';
                document.getElementById('c-interview-daily-start').value = c.interviewDailyStart || '09:00';
                document.getElementById('c-interview-daily-end').value = c.interviewDailyEnd || '17:00';
                document.getElementById('c-interview-break-start').value = c.interviewBreakStart || '';
                document.getElementById('c-interview-break-end').value = c.interviewBreakEnd || '';
                document.getElementById('c-interview-slot-minutes').value = c.interviewSlotMinutes || 15;
                document.getElementById('c-interview-slot-capacity').value = c.interviewSlotCapacity || 1;
                document.getElementById('c-min-score-advance').value = c.minScoreToAdvance ?? '';
                document.getElementById('c-no-interview').checked = c.interviewEnabled === false;
                document.getElementById('c-interview-fields').style.display = c.interviewEnabled === false ? 'none' : '';
                document.getElementById('c-create-btn').innerHTML = '<i class="fas fa-check"></i> O\u2018zgarishlarni saqlash';
                document.getElementById('c-cancel-edit-btn').style.display = '';

                editingNizomUrl = c.nizomUrl || null;
                editingNizomFileName = c.nizomFileName || null;
                pendingNizomData = null; pendingNizomFileName = null; nizomRemoved = false;
                document.getElementById('c-nizom-file').value = '';
                const nizomStatus = document.getElementById('c-nizom-status');
                if (nizomStatus) {
                    nizomStatus.innerHTML = c.nizomFileName
                        ? `Joriy hujjat: <b>${c.nizomFileName}</b> — <a href="#" data-remove-doc="nizom" style="color:var(--red)">olib tashlash</a>`
                        : '';
                }

                editingMaxfiylikUrl = c.maxfiylikUrl || null;
                editingMaxfiylikFileName = c.maxfiylikFileName || null;
                pendingMaxfiylikData = null; pendingMaxfiylikFileName = null; maxfiylikRemoved = false;
                document.getElementById('c-maxfiylik-file').value = '';
                const maxfiylikStatus = document.getElementById('c-maxfiylik-status');
                if (maxfiylikStatus) {
                    maxfiylikStatus.innerHTML = c.maxfiylikFileName
                        ? `Joriy hujjat: <b>${c.maxfiylikFileName}</b> — <a href="#" data-remove-doc="maxfiylik" style="color:var(--red)">olib tashlash</a>`
                        : '';
                }

                editingLogoUrl = c.contestLogoUrl || null;
                editingLogoFileName = c.contestLogoFileName || null;
                pendingLogoData = null; pendingLogoFileName = null; logoRemoved = false;
                document.getElementById('c-logo-file').value = '';
                const logoStatus = document.getElementById('c-logo-status');
                if (logoStatus) {
                    logoStatus.innerHTML = c.contestLogoFileName
                        ? `Joriy logotip: <b>${c.contestLogoFileName}</b> — <a href="#" data-remove-doc="logo" style="color:var(--red)">olib tashlash</a>`
                        : '';
                }

                document.getElementById('c-title').scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
        });

        listEl.querySelectorAll('[data-delete-contest]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('Bu tanlovni butunlay o\u2018chirmoqchimisiz? Ro\u2018yxatdan o\u2018tganlar ma\u2019lumoti saqlanib qoladi, lekin tanlov ro\u2018yxatdan yo\u2018qoladi.')) return;
                btn.disabled = true;
                try {
                    await deleteDoc(doc(db, 'contests', btn.dataset.deleteContest));
                    loadContests();
                    loadStats();
                } catch (err) {
                    console.error(err);
                    setStatus('Xatolik yuz berdi.', 'error');
                    btn.disabled = false;
                }
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── Tanlov uchun Nizom / Maxfiylik hujjatlari yuklash ── */
const DOC_MAX_BYTES = 250 * 1024; // 250 KB (nizom/maxfiylik hujjatlari uchun)
const LOGO_MAX_BYTES = 120 * 1024; // 120 KB (tanlov logotipi uchun — sertifikatda kichik hajmda chiqadi)
let editingNizomUrl = null, editingNizomFileName = null;
let editingMaxfiylikUrl = null, editingMaxfiylikFileName = null;
let pendingNizomData = null, pendingNizomFileName = null, nizomRemoved = false;
let pendingMaxfiylikData = null, pendingMaxfiylikFileName = null, maxfiylikRemoved = false;
let editingLogoUrl = null, editingLogoFileName = null;
let pendingLogoData = null, pendingLogoFileName = null, logoRemoved = false;

function setupContestDocUpload(inputId, statusId, maxBytes, maxLabel, onLoaded) {
    document.getElementById(inputId)?.addEventListener('change', (e) => {
        const file = e.target.files[0];
        const statusEl = document.getElementById(statusId);
        if (!file) return;
        if (file.size > maxBytes) {
            if (statusEl) {
                statusEl.textContent = `Fayl juda katta (${Math.round(file.size / 1024)} KB). ${maxLabel} dan kichik fayl tanlang.`;
                statusEl.style.color = 'var(--red)';
            }
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            onLoaded(reader.result, file.name);
            if (statusEl) {
                statusEl.textContent = `Tanlandi: ${file.name} (${Math.round(file.size / 1024)} KB) — saqlash uchun pastdagi tugmani bosing.`;
                statusEl.style.color = 'var(--muted)';
            }
        };
        reader.onerror = () => {
            if (statusEl) { statusEl.textContent = 'Faylni o\u2018qishda xatolik yuz berdi.'; statusEl.style.color = 'var(--red)'; }
        };
        reader.readAsDataURL(file);
    });
}
setupContestDocUpload('c-nizom-file', 'c-nizom-status', DOC_MAX_BYTES, '250 KB', (dataUrl, name) => {
    pendingNizomData = dataUrl;
    pendingNizomFileName = name;
    nizomRemoved = false;
});
setupContestDocUpload('c-maxfiylik-file', 'c-maxfiylik-status', DOC_MAX_BYTES, '250 KB', (dataUrl, name) => {
    pendingMaxfiylikData = dataUrl;
    pendingMaxfiylikFileName = name;
    maxfiylikRemoved = false;
});

/* ── Logotip qayta ishlash: bir xil orqa fon avtomatik shaffoflashtiriladi,
   so'ng rasm ko'rinadigan qismi (logotipning o'zi) chegarasi bo'yicha kesib olinadi —
   shunda logotip 46x46 doirachani bo'sh joy bilan emas, to'liq band qilib chiqadi. ── */
function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Rasmni yuklab bo\u2018lmadi.'));
            img.src = reader.result;
        };
        reader.onerror = () => reject(new Error('Faylni o\u2018qib bo\u2018lmadi.'));
        reader.readAsDataURL(file);
    });
}

function processLogoImage(img, maxDim) {
    // 1) Ishlov berish uchun oraliq (unumli) o'lchamda chizamiz
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const workDim = Math.min(Math.max(w, h), 800);
    if (Math.max(w, h) > workDim) {
        const scale = workDim / Math.max(w, h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
    }
    const workCanvas = document.createElement('canvas');
    workCanvas.width = w;
    workCanvas.height = h;
    const wctx = workCanvas.getContext('2d');
    wctx.drawImage(img, 0, 0, w, h);
    const imageData = wctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    // 2) Burchak piksellaridan fon rangini aniqlaymiz
    const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => {
        const i = (y * w + x) * 4;
        return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    });
    const avg = corners.reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2]], [0, 0, 0]).map((v) => v / corners.length);
    const cornersUniform = corners.every((c) => c[3] < 10 || (Math.abs(c[0] - avg[0]) < 22 && Math.abs(c[1] - avg[1]) < 22 && Math.abs(c[2] - avg[2]) < 22));
    const hasOpaqueCorner = corners.some((c) => c[3] >= 10);

    let bgRemoved = false;
    if (cornersUniform && hasOpaqueCorner) {
        bgRemoved = true;
        const threshold = 36;
        const softRange = 34;
        for (let i = 0; i < data.length; i += 4) {
            const dr = data[i] - avg[0], dg = data[i + 1] - avg[1], db = data[i + 2] - avg[2];
            const dist = Math.sqrt(dr * dr + dg * dg + db * db);
            if (dist < threshold) {
                data[i + 3] = 0;
            } else if (dist < threshold + softRange) {
                data[i + 3] = Math.round(data[i + 3] * ((dist - threshold) / softRange));
            }
        }
    }
    wctx.putImageData(imageData, 0, 0);

    // 3) Ko'rinadigan (shaffof bo'lmagan) piksellar chegarasini (bounding box) topamiz
    const finalData = wctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    const alphaThresh = 12;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const a = finalData[(y * w + x) * 4 + 3];
            if (a > alphaThresh) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    let cropCanvas = workCanvas;
    if (maxX >= minX && maxY >= minY) {
        const cw = maxX - minX + 1;
        const ch = maxY - minY + 1;
        // Chekkalar butunlay kesilib qolmasligi uchun atrofiga ozgina bo'shliq qoldiramiz
        const pad = Math.round(Math.max(cw, ch) * 0.06);
        const sx = Math.max(0, minX - pad);
        const sy = Math.max(0, minY - pad);
        const ex = Math.min(w, maxX + 1 + pad);
        const ey = Math.min(h, maxY + 1 + pad);
        const outW = ex - sx;
        const outH = ey - sy;
        // Faqat haqiqatan ham kesish kerak bo'lsa (atrofda bo'sh joy bo'lsa) yangi canvas yasaymiz
        if (outW < w || outH < h) {
            cropCanvas = document.createElement('canvas');
            cropCanvas.width = outW;
            cropCanvas.height = outH;
            cropCanvas.getContext('2d').drawImage(workCanvas, sx, sy, outW, outH, 0, 0, outW, outH);
        }
    }

    // 4) Yakuniy hajmni maxDim ga moslashtiramiz
    let outW = cropCanvas.width;
    let outH = cropCanvas.height;
    if (Math.max(outW, outH) > maxDim) {
        const scale = maxDim / Math.max(outW, outH);
        outW = Math.max(1, Math.round(outW * scale));
        outH = Math.max(1, Math.round(outH * scale));
    }
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = outW;
    finalCanvas.height = outH;
    finalCanvas.getContext('2d').drawImage(cropCanvas, 0, 0, outW, outH);

    return { canvas: finalCanvas, bgRemoved };
}

// Faylni o'qib, fonini tozalab, logotipni chegarasi bo'yicha kesib, hajm limitiga sig'dirib beradi.
async function processLogoFile(file, maxBytes) {
    const img = await loadImageFromFile(file);
    const attempts = [320, 220, 150];
    let lastDataUrl = null;
    let lastBgRemoved = false;
    for (const maxDim of attempts) {
        const { canvas, bgRemoved } = processLogoImage(img, maxDim);
        const dataUrl = canvas.toDataURL('image/png');
        const approxBytes = Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);
        lastDataUrl = dataUrl;
        lastBgRemoved = bgRemoved;
        if (approxBytes <= maxBytes) {
            return { dataUrl, bgRemoved, tooBig: false };
        }
    }
    return { dataUrl: lastDataUrl, bgRemoved: lastBgRemoved, tooBig: true };
}

document.getElementById('c-logo-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const statusEl = document.getElementById('c-logo-status');
    if (!file) return;
    if (statusEl) { statusEl.textContent = 'Rasm qayta ishlanmoqda, fon tekshirilmoqda...'; statusEl.style.color = 'var(--muted)'; }
    try {
        const { dataUrl, bgRemoved, tooBig } = await processLogoFile(file, LOGO_MAX_BYTES);
        if (tooBig) {
            if (statusEl) {
                statusEl.textContent = `Rasm juda murakkab/katta — ${Math.round(LOGO_MAX_BYTES / 1024)} KB chegarasiga sig\u2018dirib bo\u2018lmadi. Iltimos, soddaroq yoki kichikroq rasm tanlang.`;
                statusEl.style.color = 'var(--red)';
            }
            e.target.value = '';
            return;
        }
        pendingLogoData = dataUrl;
        pendingLogoFileName = file.name.replace(/\.[^.]+$/, '') + '.png';
        logoRemoved = false;
        if (statusEl) {
            statusEl.textContent = bgRemoved
                ? `Tanlandi: ${file.name} — orqa fon avtomatik tozalandi va logotip chegarasiga qarab kesildi. Saqlash uchun pastdagi tugmani bosing.`
                : `Tanlandi: ${file.name} — fon bir xil rangda emas (yoki allaqachon shaffof); logotip chegarasiga qarab kesildi. Saqlash uchun pastdagi tugmani bosing.`;
            statusEl.style.color = 'var(--muted)';
        }
    } catch (err) {
        console.error('Logotipni qayta ishlashda xatolik:', err);
        if (statusEl) { statusEl.textContent = 'Rasmni qayta ishlashda xatolik yuz berdi. Boshqa fayl bilan urinib ko\u2018ring.'; statusEl.style.color = 'var(--red)'; }
    } finally {
        e.target.value = '';
    }
});

/* ── Hamkorlar logotiplari (contests/{id}/partners subkolleksiyasida saqlanadi) ── */
const PARTNER_LOGO_MAX_BYTES = 150 * 1024; // 150 KB — alohida hujjat bo'lgani uchun biroz kattaroq
let pendingPartnerLogoData = null;
let pendingPartnerLogoFileName = null;

function renderPartnerLogoList(contestId, items) {
    const listEl = document.getElementById('partner-logo-list');
    if (!listEl) return;
    if (!contestId) {
        listEl.innerHTML = '';
        return;
    }
    if (!items.length) {
        listEl.innerHTML = '<div class="empty" style="width:100%">Bu tanlov uchun hali hamkor logotipi qo\u2018shilmagan.</div>';
        return;
    }
    listEl.innerHTML = items
        .map(
            (p) => `<div style="width:100px;text-align:center;background:#f8fafc;border:1px solid #e5e7eb;border-radius:12px;padding:10px">
                <img src="${p.logoUrl}" alt="" style="width:46px;height:46px;object-fit:contain;margin-bottom:6px">
                <div style="font-size:0.72rem;font-weight:700;color:var(--text);word-break:break-word;margin-bottom:2px">${escapeHtml(p.name || '(nomsiz)')}</div>
                <div style="font-size:0.66rem;color:var(--muted);word-break:break-word;margin-bottom:6px">${escapeHtml(p.fileName || 'logotip')}</div>
                <button type="button" class="btn btn-red" data-remove-partner-logo="${p.id}" style="padding:4px 8px;font-size:0.72rem"><i class="fas fa-trash"></i></button>
            </div>`
        )
        .join('');
}

async function loadPartnerLogos(contestId) {
    const listEl = document.getElementById('partner-logo-list');
    if (!contestId) {
        renderPartnerLogoList(null, []);
        return;
    }
    if (listEl) listEl.innerHTML = '<div class="empty" style="width:100%">Yuklanmoqda...</div>';
    try {
        const snap = await getDocs(collection(db, 'contests', contestId, 'partners'));
        const items = [];
        snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
        renderPartnerLogoList(contestId, items);
    } catch (err) {
        console.error('Hamkor logotiplarini yuklashda xatolik:', err);
        if (listEl) listEl.innerHTML = '<div class="empty" style="width:100%">Yuklashda xatolik yuz berdi.</div>';
    }
}

document.getElementById('partner-contest-select')?.addEventListener('change', (e) => {
    const contestId = e.target.value;
    const fileInput = document.getElementById('partner-logo-file');
    const nameInput = document.getElementById('partner-logo-name');
    const addBtn = document.getElementById('partner-logo-add-btn');
    const statusEl = document.getElementById('partner-logo-status');
    pendingPartnerLogoData = null;
    pendingPartnerLogoFileName = null;
    if (fileInput) { fileInput.disabled = !contestId; fileInput.value = ''; }
    if (nameInput) { nameInput.disabled = !contestId; nameInput.value = ''; }
    if (addBtn) addBtn.disabled = !contestId;
    if (statusEl) statusEl.textContent = '';
    loadPartnerLogos(contestId);
});

document.getElementById('partner-logo-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const statusEl = document.getElementById('partner-logo-status');
    if (!file) return;
    if (statusEl) { statusEl.textContent = 'Rasm qayta ishlanmoqda, fon tekshirilmoqda...'; statusEl.style.color = 'var(--muted)'; }
    try {
        const { dataUrl, bgRemoved, tooBig } = await processLogoFile(file, PARTNER_LOGO_MAX_BYTES);
        if (tooBig) {
            if (statusEl) {
                statusEl.textContent = `Rasm juda murakkab/katta — ${Math.round(PARTNER_LOGO_MAX_BYTES / 1024)} KB chegarasiga sig\u2018dirib bo\u2018lmadi. Iltimos, soddaroq yoki kichikroq rasm tanlang.`;
                statusEl.style.color = 'var(--red)';
            }
            e.target.value = '';
            return;
        }
        pendingPartnerLogoData = dataUrl;
        pendingPartnerLogoFileName = file.name.replace(/\.[^.]+$/, '') + '.png';
        if (statusEl) {
            statusEl.textContent = bgRemoved
                ? `Tayyor: ${file.name} — fon tozalandi va kesildi. "Qo\u2018shish" tugmasini bosing.`
                : `Tayyor: ${file.name} — logotip chegarasiga qarab kesildi. "Qo\u2018shish" tugmasini bosing.`;
            statusEl.style.color = 'var(--muted)';
        }
    } catch (err) {
        console.error('Hamkor logotipini qayta ishlashda xatolik:', err);
        if (statusEl) { statusEl.textContent = 'Rasmni qayta ishlashda xatolik yuz berdi.'; statusEl.style.color = 'var(--red)'; }
    }
});

document.getElementById('partner-logo-add-btn')?.addEventListener('click', async () => {
    const contestId = document.getElementById('partner-contest-select')?.value;
    const statusEl = document.getElementById('partner-logo-status');
    const btn = document.getElementById('partner-logo-add-btn');
    const nameInput = document.getElementById('partner-logo-name');
    const partnerName = (nameInput?.value || '').trim();
    if (!contestId) {
        if (statusEl) { statusEl.textContent = 'Avval tanlovni tanlang.'; statusEl.style.color = 'var(--red)'; }
        return;
    }
    if (!pendingPartnerLogoData) {
        if (statusEl) { statusEl.textContent = 'Avval logotip faylini tanlang.'; statusEl.style.color = 'var(--red)'; }
        return;
    }
    if (!partnerName) {
        if (statusEl) { statusEl.textContent = 'Hamkor nomini kiriting — u sertifikatda logotip ostida yoziladi.'; statusEl.style.color = 'var(--red)'; }
        return;
    }
    btn.disabled = true;
    try {
        const ref = doc(collection(db, 'contests', contestId, 'partners'));
        await setDoc(ref, {
            logoUrl: pendingPartnerLogoData,
            fileName: pendingPartnerLogoFileName,
            name: partnerName,
            createdAt: serverTimestamp(),
        });
        pendingPartnerLogoData = null;
        pendingPartnerLogoFileName = null;
        const fileInput = document.getElementById('partner-logo-file');
        if (fileInput) fileInput.value = '';
        if (nameInput) nameInput.value = '';
        if (statusEl) { statusEl.textContent = 'Hamkor logotipi qo\u2018shildi.'; statusEl.style.color = 'var(--green)'; }
        loadPartnerLogos(contestId);
    } catch (err) {
        console.error('Hamkor logotipini saqlashda xatolik:', err);
        if (statusEl) { statusEl.textContent = 'Saqlashda xatolik yuz berdi.'; statusEl.style.color = 'var(--red)'; }
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('partner-logo-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove-partner-logo]');
    if (!btn) return;
    const contestId = document.getElementById('partner-contest-select')?.value;
    if (!contestId) return;
    if (!confirm('Ushbu hamkor logotipini o\u2018chirishni tasdiqlaysizmi?')) return;
    btn.disabled = true;
    try {
        await deleteDoc(doc(db, 'contests', contestId, 'partners', btn.dataset.removePartnerLogo));
        loadPartnerLogos(contestId);
    } catch (err) {
        console.error('Hamkor logotipini o\u2018chirishda xatolik:', err);
        alert('O\u2018chirishda xatolik yuz berdi.');
        btn.disabled = false;
    }
});

document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-remove-doc]');
    if (!link) return;
    e.preventDefault();
    if (link.dataset.removeDoc === 'nizom') {
        pendingNizomData = null; pendingNizomFileName = null; nizomRemoved = true;
        editingNizomUrl = null; editingNizomFileName = null;
        const f = document.getElementById('c-nizom-file'); if (f) f.value = '';
        const s = document.getElementById('c-nizom-status');
        if (s) { s.textContent = 'Hujjat olib tashlanadi (saqlaganda).'; s.style.color = 'var(--red)'; }
    } else if (link.dataset.removeDoc === 'maxfiylik') {
        pendingMaxfiylikData = null; pendingMaxfiylikFileName = null; maxfiylikRemoved = true;
        editingMaxfiylikUrl = null; editingMaxfiylikFileName = null;
        const f = document.getElementById('c-maxfiylik-file'); if (f) f.value = '';
        const s = document.getElementById('c-maxfiylik-status');
        if (s) { s.textContent = 'Hujjat olib tashlanadi (saqlaganda).'; s.style.color = 'var(--red)'; }
    } else if (link.dataset.removeDoc === 'logo') {
        pendingLogoData = null; pendingLogoFileName = null; logoRemoved = true;
        editingLogoUrl = null; editingLogoFileName = null;
        const f = document.getElementById('c-logo-file'); if (f) f.value = '';
        const s = document.getElementById('c-logo-status');
        if (s) { s.textContent = 'Logotip olib tashlanadi (saqlaganda).'; s.style.color = 'var(--red)'; }
    }
});

/* ── Tanlov uchun pechat uslubi (shu tanlovning diplom/sertifikatlarida kabinetda chiqadi) ── */
(function () {
    const logoField = document.getElementById('c-logo-file')?.closest('.field');
    if (!logoField || document.getElementById('c-stamp-style')) return;
    const styles = (window.ZiyomapStamp && window.ZiyomapStamp.styles) || [{ id: 'classic', label: 'Klassik' }];
    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.innerHTML = '<label>Sertifikat pechati (shu tanlov ishtirokchilari kabinetida chiqadigan diplom va sertifikatlarga qo\u2018yiladi)</label><select id="c-stamp-style"></select>';
    const sel = wrap.querySelector('select');
    styles.forEach((st) => {
        const o = document.createElement('option');
        o.value = st.id;
        o.textContent = st.label;
        sel.appendChild(o);
    });
    logoField.parentNode.insertBefore(wrap, logoField);
})();

function resetContestForm() {
    document.getElementById('c-edit-id').value = '';
    document.getElementById('c-title').value = '';
    document.getElementById('c-desc').value = '';
    document.getElementById('c-organizer').value = '';
    document.getElementById('c-responsible-name').value = '';
    { const stSel = document.getElementById('c-stamp-style'); if (stSel) stSel.value = 'classic'; }
    document.getElementById('c-responsible-phone').value = '';
    document.getElementById('c-min-age').value = '';
    document.getElementById('c-max-age').value = '';
    document.getElementById('c-grades').value = '';
    document.getElementById('c-restrict-viloyat').value = '';
    document.getElementById('c-restrict-viloyat').dispatchEvent(new Event('change'));
    document.getElementById('c-restrict-tuman').value = '';
    document.getElementById('c-payment-type').value = 'free';
    document.getElementById('c-payment-type').dispatchEvent(new Event('change'));
    document.getElementById('c-payment-amount').value = '';
    document.getElementById('c-payment-account').value = '';
    document.getElementById('c-payment-receiver').value = '';
    document.getElementById('c-reg-start').value = '';
    document.getElementById('c-reg-end').value = '';
    document.getElementById('c-test-date-start').value = '';
    document.getElementById('c-test-date-end').value = '';
    document.getElementById('c-test-daily-start').value = '08:00';
    document.getElementById('c-test-daily-end').value = '18:00';
    document.getElementById('c-test-break-start').value = '';
    document.getElementById('c-test-break-end').value = '';
    document.getElementById('c-test-slot-minutes').value = '30';
    document.getElementById('c-test-slot-capacity').value = '15';
    document.getElementById('c-interview-date-start').value = '';
    document.getElementById('c-interview-date-end').value = '';
    document.getElementById('c-interview-daily-start').value = '09:00';
    document.getElementById('c-interview-daily-end').value = '17:00';
    document.getElementById('c-interview-break-start').value = '12:00';
    document.getElementById('c-interview-break-end').value = '13:00';
    document.getElementById('c-interview-slot-minutes').value = '15';
    document.getElementById('c-interview-slot-capacity').value = '1';
    document.getElementById('c-min-score-advance').value = '';
    document.getElementById('c-no-interview').checked = false;
    document.getElementById('c-interview-fields').style.display = '';
    document.getElementById('c-create-btn').innerHTML = '<i class="fas fa-check"></i> Yaratish va e\u2018lon qilish';
    document.getElementById('c-cancel-edit-btn').style.display = 'none';

    document.getElementById('c-nizom-file').value = '';
    document.getElementById('c-maxfiylik-file').value = '';
    document.getElementById('c-logo-file').value = '';
    const nizomStatus = document.getElementById('c-nizom-status'); if (nizomStatus) nizomStatus.textContent = '';
    const maxfiylikStatus = document.getElementById('c-maxfiylik-status'); if (maxfiylikStatus) maxfiylikStatus.textContent = '';
    const logoStatus = document.getElementById('c-logo-status'); if (logoStatus) logoStatus.textContent = '';
    editingNizomUrl = null; editingNizomFileName = null;
    pendingNizomData = null; pendingNizomFileName = null; nizomRemoved = false;
    editingMaxfiylikUrl = null; editingMaxfiylikFileName = null;
    pendingMaxfiylikData = null; pendingMaxfiylikFileName = null; maxfiylikRemoved = false;
    editingLogoUrl = null; editingLogoFileName = null;
    pendingLogoData = null; pendingLogoFileName = null; logoRemoved = false;
}

document.getElementById('c-cancel-edit-btn')?.addEventListener('click', resetContestForm);

document.getElementById('c-create-btn').addEventListener('click', async () => {
    const editId = document.getElementById('c-edit-id').value;
    const title = document.getElementById('c-title').value.trim();
    const desc = document.getElementById('c-desc').value.trim();
    const organizer = document.getElementById('c-organizer').value.trim() || null;
    const responsibleName = document.getElementById('c-responsible-name').value.trim() || null;
    const responsiblePhone = document.getElementById('c-responsible-phone').value.trim() || null;
    const minAgeRaw = document.getElementById('c-min-age').value.trim();
    const maxAgeRaw = document.getElementById('c-max-age').value.trim();
    const gradesRaw = document.getElementById('c-grades').value.trim();
    const regStartDate = document.getElementById('c-reg-start').value || null;
    const regEndDate = document.getElementById('c-reg-end').value || null;
    const testDateStart = document.getElementById('c-test-date-start').value || null;
    const testDateEnd = document.getElementById('c-test-date-end').value || null;
    const testDailyStart = document.getElementById('c-test-daily-start').value || '08:00';
    const testDailyEnd = document.getElementById('c-test-daily-end').value || '18:00';
    const testBreakStart = document.getElementById('c-test-break-start').value || null;
    const testBreakEnd = document.getElementById('c-test-break-end').value || null;
    const testSlotMinutes = parseInt(document.getElementById('c-test-slot-minutes').value, 10) || 30;
    const testSlotCapacity = parseInt(document.getElementById('c-test-slot-capacity').value, 10) || 15;
    const interviewDateStart = document.getElementById('c-interview-date-start').value || null;
    const interviewDateEnd = document.getElementById('c-interview-date-end').value || null;
    const interviewDailyStart = document.getElementById('c-interview-daily-start').value || '09:00';
    const interviewDailyEnd = document.getElementById('c-interview-daily-end').value || '17:00';
    const interviewBreakStart = document.getElementById('c-interview-break-start').value || null;
    const interviewBreakEnd = document.getElementById('c-interview-break-end').value || null;
    const interviewSlotMinutes = parseInt(document.getElementById('c-interview-slot-minutes').value, 10) || 15;
    const interviewSlotCapacity = parseInt(document.getElementById('c-interview-slot-capacity').value, 10) || 1;
    const minScoreAdvanceRaw = document.getElementById('c-min-score-advance').value.trim();
    const minScoreToAdvance = minScoreAdvanceRaw ? parseFloat(minScoreAdvanceRaw) : null;
    const interviewEnabled = !document.getElementById('c-no-interview').checked;
    const restrictViloyat = document.getElementById('c-restrict-viloyat').value || null;
    const restrictTuman = document.getElementById('c-restrict-tuman').value || null;
    const isPaid = document.getElementById('c-payment-type').value === 'paid';
    const paymentAmount = isPaid ? parseFloat(document.getElementById('c-payment-amount').value) || null : null;
    const paymentAccount = isPaid ? document.getElementById('c-payment-account').value.trim() || null : null;
    const paymentReceiver = isPaid ? document.getElementById('c-payment-receiver').value.trim() || null : null;
    if (!title) {
        setStatus('Tanlov nomini kiriting.', 'error');
        return;
    }

    // "5-9" yoki "5,6,7,8,9" ko'rinishini raqamlar ro'yxatiga aylantirish
    let grades = [];
    if (gradesRaw) {
        if (gradesRaw.includes('-')) {
            const [a, b] = gradesRaw.split('-').map((n) => parseInt(n.trim(), 10));
            if (!isNaN(a) && !isNaN(b)) {
                for (let i = Math.min(a, b); i <= Math.max(a, b); i++) grades.push(i);
            }
        } else {
            grades = gradesRaw
                .split(',')
                .map((n) => parseInt(n.trim(), 10))
                .filter((n) => !isNaN(n));
        }
    }

    const btn = document.getElementById('c-create-btn');
    btn.disabled = true;
    try {
        const payload = {
            title,
            description: desc,
            organizer,
            responsibleName,
            responsiblePhone,
            minAge: minAgeRaw ? parseInt(minAgeRaw, 10) : null,
            maxAge: maxAgeRaw ? parseInt(maxAgeRaw, 10) : null,
            grades,
            regStartDate,
            regEndDate,
            testDateStart,
            testDateEnd,
            testDailyStart,
            testDailyEnd,
            testBreakStart,
            testBreakEnd,
            testSlotMinutes,
            testSlotCapacity,
            interviewDateStart,
            interviewDateEnd,
            interviewDailyStart,
            interviewDailyEnd,
            interviewBreakStart,
            interviewBreakEnd,
            interviewSlotMinutes,
            interviewSlotCapacity,
            minScoreToAdvance,
            interviewEnabled,
            restrictViloyat,
            restrictTuman,
            isPaid,
            paymentAmount,
            paymentAccount,
            paymentReceiver,
            stampStyle: document.getElementById('c-stamp-style')?.value || 'classic',
        };

        // Nizom hujjati: yangi fayl tanlangan bo'lsa — shuni yozadi; "olib tashlash"
        // bosilgan bo'lsa — null qiladi; yangi tanlov bo'lsa — bo'sh qoldiradi;
        // tahrirlashda hech narsa o'zgarmagan bo'lsa — maydonga umuman tegilmaydi
        // (shu sababli mavjud hujjat saqlanib qoladi).
        if (pendingNizomData) {
            payload.nizomUrl = pendingNizomData;
            payload.nizomFileName = pendingNizomFileName;
        } else if (nizomRemoved || !editId) {
            payload.nizomUrl = null;
            payload.nizomFileName = null;
        }

        if (pendingMaxfiylikData) {
            payload.maxfiylikUrl = pendingMaxfiylikData;
            payload.maxfiylikFileName = pendingMaxfiylikFileName;
        } else if (maxfiylikRemoved || !editId) {
            payload.maxfiylikUrl = null;
            payload.maxfiylikFileName = null;
        }

        // Tanlov logotipi — sertifikat/diplom generatorida boshqa logolar qatorida ko'rsatiladi
        if (pendingLogoData) {
            payload.contestLogoUrl = pendingLogoData;
            payload.contestLogoFileName = pendingLogoFileName;
        } else if (logoRemoved || !editId) {
            payload.contestLogoUrl = null;
            payload.contestLogoFileName = null;
        }

        if (editId) {
            await updateDoc(doc(db, 'contests', editId), payload);
            setStatus('Tanlov ma\u2019lumotlari yangilandi!', 'success');
        } else {
            const ref = doc(collection(db, 'contests'));
            await setDoc(ref, {
                ...payload,
                status: 'open',
                createdAt: serverTimestamp(),
            });
            setStatus('Tanlov yaratildi va e\u2018lon qilindi!', 'success');
        }
        resetContestForm();
        loadContests();
        loadStats();
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

/* ── ISHTIROKCHILAR ── */
let currentRegistrants = [];
let currentContestTitle = '';
let currentContestId = '';
let currentContestMeta = {};

document.getElementById('reg-contest-select').addEventListener('change', async (e) => {
    const contestId = e.target.value;
    const contestTitle = e.target.options[e.target.selectedIndex]?.textContent || '';
    const tableEl = document.getElementById('registrantsTable');
    const exportBtn = document.getElementById('export-excel-btn');
    const photoRosterBtn = document.getElementById('photo-roster-btn');
    const publishBtn = document.getElementById('publish-leaderboard-btn');
    const autoScheduleBtn = document.getElementById('auto-schedule-btn');
    const autoScheduleStatus = document.getElementById('auto-schedule-status');
    currentContestId = contestId;
    if (!contestId) {
        tableEl.innerHTML = '<div class="empty">Yuqorida tanlov tanlang</div>';
        if (exportBtn) exportBtn.style.display = 'none';
        if (photoRosterBtn) photoRosterBtn.style.display = 'none';
        if (publishBtn) publishBtn.style.display = 'none';
        if (autoScheduleBtn) autoScheduleBtn.style.display = 'none';
        if (autoScheduleStatus) autoScheduleStatus.textContent = '';
        return;
    }
    tableEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
    if (exportBtn) exportBtn.style.display = 'none';
    if (photoRosterBtn) photoRosterBtn.style.display = 'none';
    if (publishBtn) publishBtn.style.display = 'none';
    if (autoScheduleBtn) autoScheduleBtn.style.display = 'none';
    if (autoScheduleStatus) autoScheduleStatus.textContent = '';
    try {
        const snap = await getDocs(
            query(collection(db, 'registrations'), where('contestId', '==', contestId))
        );
        if (snap.empty) {
            tableEl.innerHTML = '<div class="empty">Bu tanlovga hali hech kim ro\u2018yxatdan o\u2018tmagan.</div>';
            currentRegistrants = [];
            return;
        }

        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));

        currentRegistrants = list;
        currentContestTitle = contestTitle;
        if (exportBtn) exportBtn.style.display = '';
        if (photoRosterBtn) photoRosterBtn.style.display = '';
        if (publishBtn) publishBtn.style.display = '';
        if (autoScheduleBtn) autoScheduleBtn.style.display = '';
        const searchInput = document.getElementById('registrants-search');
        if (searchInput) searchInput.value = '';

        currentContestMeta = {};
        let contestData = null;
        try {
            const [contestSnap, testSnap, testPrivSnap] = await Promise.all([
                getDoc(doc(db, 'contests', contestId)),
                getDoc(doc(db, 'tests', contestId)),
                getDoc(doc(db, 'tests-private', contestId)).catch(() => null),
            ]);
            if (contestSnap.exists()) {
                const c = contestSnap.data();
                contestData = c;
                currentContestMeta.interviewMaxScore = c.interviewMaxScore || null;
                currentContestMeta.minScoreToAdvance = c.minScoreToAdvance ?? null;
            }
            if (testSnap.exists()) {
                const t = { ...testSnap.data(), ...(testPrivSnap && testPrivSnap.exists() ? { questions: testPrivSnap.data().questions } : {}) };
                const mcQuestions = (t.questions || []).filter((q) => q.type !== 'open');
                const mcCount = mcQuestions.length;
                const openCount = (t.questions || []).filter((q) => q.type === 'open').length;
                const servedMc = t.mcQuestionsPerAttempt ? Math.min(t.mcQuestionsPerAttempt, mcCount) : mcCount;
                const servedOpen = t.openQuestionsPerAttempt ? Math.min(t.openQuestionsPerAttempt, openCount) : openCount;
                let testMax = null;
                if (mcCount) {
                    const pbd = t.pointsByDifficulty;
                    if (pbd) {
                        // Har bir daraja ulushiga qarab taxminiy maksimal ball (buildBalancedSelection mantig'iga mos)
                        const tiers = ['oson', "o'rta", 'qiyin'];
                        let sum = 0;
                        tiers.forEach((tier) => {
                            const cnt = mcQuestions.filter((q) => (q.difficulty || "o'rta") === tier).length;
                            if (!cnt) return;
                            const servedInTier = Math.round((cnt / mcCount) * servedMc);
                            sum += servedInTier * (pbd[tier] ?? 1);
                        });
                        testMax = +sum.toFixed(2);
                    } else {
                        testMax = +(servedMc * (t.pointsPerCorrect || 1)).toFixed(2);
                    }
                }
                currentContestMeta.testMax = testMax;
                currentContestMeta.openMax = openCount ? +(servedOpen * (t.openMaxPointsPerQuestion || 5)).toFixed(2) : null;
            }
        } catch (err) {
            console.error('Ball chegaralarini yuklashda xatolik:', err);
        }

        // To'lov muddati o'tgan, hali to'lamagan ishtirokchilarni avtomatik "bekor qilindi" deb belgilaymiz
        // (bu panelni har safar ochganda tekshiriladi — chunki statik saytda fon rejimida ishlaydigan
        // haqiqiy avtomatik/rejalashtirilgan tekshiruv uchun alohida server (Cloud Functions) kerak bo'lardi).
        if (contestData?.isPaid && contestData.testDateStart) {
            const deadline = new Date(`${contestData.testDateStart}T${contestData.testDailyStart || '00:00'}`);
            deadline.setDate(deadline.getDate() - 1);
            if (new Date() > deadline) {
                const overdue = list.filter((r) => r.paymentStatus === 'kutilmoqda' || r.paymentStatus === 'tekshirilmoqda');
                if (overdue.length) {
                    try {
                        const chunks = [];
                        for (let i = 0; i < overdue.length; i += 400) chunks.push(overdue.slice(i, i + 400));
                        for (const chunk of chunks) {
                            const batch = writeBatch(db);
                            chunk.forEach((r) => batch.update(doc(db, 'registrations', r.id), { paymentStatus: 'bekor_qilindi' }));
                            await batch.commit();
                        }
                        overdue.forEach((r) => (r.paymentStatus = 'bekor_qilindi'));
                        setStatus(`To\u2018lov muddati o\u2018tganligi sababli ${overdue.length} ta ishtirokchi ro\u2018yxati avtomatik bekor qilindi.`, 'success');
                    } catch (err) {
                        console.error('Muddati o\u2018tganlarni bekor qilishda xatolik:', err);
                    }
                }
            }
        }

        renderRegistrantsTable(list);
    } catch (err) {
        console.error(err);
        tableEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
});

function renderRegistrantsTable(list) {
    const tableEl = document.getElementById('registrantsTable');
    if (!list.length) {
        tableEl.innerHTML = '<div class="empty">Mos ishtirokchi topilmadi.</div>';
        return;
    }
    const meta = currentContestMeta || {};
    const metaBits = [];
    if (meta.testMax) metaBits.push(`Test uchun maksimal: ${meta.testMax} ball`);
    if (meta.openMax) metaBits.push(`Ochiq savollar uchun maksimal: ${meta.openMax} ball`);
    if (meta.interviewMaxScore) metaBits.push(`Suhbat uchun maksimal: ${meta.interviewMaxScore} ball`);
    const metaLine = metaBits.length
        ? `<p style="color:var(--muted);font-size:0.78rem;margin:-4px 0 12px">${escapeHtml(metaBits.join(' \u00b7 '))}</p>`
        : '';

    const anyPayment = list.some((r) => r.paymentStatus !== null && r.paymentStatus !== undefined);
    const bulkPaymentBox = anyPayment
        ? `<div style="background:var(--primary-light);border-radius:12px;padding:14px;margin-bottom:14px">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap">
                <label style="display:flex;align-items:center;gap:6px;font-size:0.85rem"><input type="checkbox" id="payment-select-all" style="width:auto"> Hammasini tanlash</label>
                <button class="btn btn-green" id="bulk-mark-paid-btn" style="font-size:12px"><i class="fas fa-check-double"></i> Tanlanganlarni "To'landi" deb belgilash</button>
            </div>
            <details>
                <summary style="cursor:pointer;font-size:0.85rem;font-weight:700;color:var(--primary)">Bank ko'chirmasi bo'yicha avtomatik belgilash (ko'plab ishtirokchi uchun)</summary>
                <p style="color:var(--muted);font-size:0.78rem;margin:8px 0">Har bir ishtirokchining shaxsiy to'lov kodi kvitansiyasida ko'rsatilgan (masalan <code>TOLOV-${escapeHtml(list[0]?.customId || 'ID')}</code>). Bank ilovasidan barcha o'tkazmalar izohi/tarixi matnini nusxalab shu yerga joylashtiring — tizim kodlarni qidirib, mos kelganlarni avtomatik "to'landi" deb belgilaydi.</p>
                <textarea id="bank-statement-text" rows="5" placeholder="Bank ko'chirmasidan nusxalangan matn..." style="width:100%;padding:10px;border-radius:8px;border:1px solid var(--border);font-family:monospace;font-size:12px"></textarea>
                <button class="btn btn-primary" id="match-payments-btn" style="margin-top:8px;font-size:12px"><i class="fas fa-magnifying-glass"></i> Kodlarni qidirib belgilash</button>
                <p id="match-payments-status" style="font-size:0.78rem;margin-top:6px;color:var(--muted)"></p>
            </details>
        </div>`
        : '';

    let rows = '';
    list.forEach((r, i) => {
        const total = (r.score ?? 0) + (r.interviewScore ?? 0) + (r.openScore ?? 0);
        const retakeLabel = r.retakeUntil ? `Ruxsat: ${escapeHtml(formatDateTime(r.retakeUntil))}` : 'Yo\u2018q';
        const hasPayment = r.paymentStatus !== null && r.paymentStatus !== undefined;
        const paymentCode = hasPayment ? `TOLOV-${r.customId}` : '';
        let paymentBtnHtml = '\u2014';
        if (hasPayment) {
            if (r.paymentStatus === 'paid') {
                paymentBtnHtml = `<button class="btn btn-green" data-toggle-payment="${r.id}" data-next="kutilmoqda" style="font-size:11px;padding:6px 10px" title="Kod: ${paymentCode}">\u2705 To\u2018landi</button>`;
            } else if (r.paymentStatus === 'tekshirilmoqda') {
                paymentBtnHtml = `<button class="btn" data-view-receipt="${r.id}" style="font-size:11px;padding:6px 10px;background:#fef3c7;color:#92400e" title="Kod: ${paymentCode}">\u{1F4E4} Tekshirish</button>`;
            } else if (r.paymentStatus === 'bekor_qilindi') {
                paymentBtnHtml = `<button class="btn" data-toggle-payment="${r.id}" data-next="kutilmoqda" style="font-size:11px;padding:6px 10px;background:#e2e8f0;color:#334155" title="Kod: ${paymentCode}">\u274c Bekor qilingan</button>`;
            } else {
                paymentBtnHtml = `<button class="btn btn-red" data-toggle-payment="${r.id}" data-next="paid" style="font-size:11px;padding:6px 10px" title="Kod: ${paymentCode}">\u23f3 Kutilmoqda</button>`;
            }
            paymentBtnHtml += `<br><span style="font-size:10px;color:var(--muted)">${paymentCode}</span>`;
        }
        rows += `<tr data-row="${r.id}">
            <td>${hasPayment ? `<input type="checkbox" class="payment-row-check" data-id="${r.id}" style="width:auto">` : ''}</td>
            <td>${i + 1}</td>
            <td>${r.photoUrl ? `<img src="${r.photoUrl}" alt="" style="width:32px;height:32px;object-fit:cover;border-radius:8px;vertical-align:middle;margin-right:6px">` : ''}${escapeHtml(r.fullName)}${r.disqualified ? `<br><span class="badge closed" title="${escapeHtml(r.disqualifyReason || '')}">DISKVALIFIKATSIYA</span>` : ''}</td>
            <td><b>${escapeHtml(r.customId)}</b></td>
            <td>${escapeHtml(r.maktab)}${(r.viloyat || r.tuman) ? `<br><span style="color:var(--muted);font-size:0.75rem">${escapeHtml([r.tuman, r.viloyat].filter(Boolean).join(', '))}</span>` : ''}</td>
            <td>${escapeHtml(r.yosh)}</td>
            <td>${escapeHtml(r.telefon)}</td>
            <td><input type="number" step="0.1" data-score="${r.id}" value="${r.score ?? ''}" placeholder="—" title="${meta.testMax ? 'Maksimal: ' + meta.testMax : ''}" style="width:64px"></td>
            <td><input type="number" step="0.1" data-interview="${r.id}" value="${r.interviewScore ?? ''}" placeholder="—" title="${meta.interviewMaxScore ? 'Maksimal: ' + meta.interviewMaxScore : ''}" style="width:64px">${(meta.minScoreToAdvance != null && r.score != null && r.score < meta.minScoreToAdvance) ? `<br><span style="color:var(--red);font-size:10px;font-weight:700" title="Test balidan chegarani (${meta.minScoreToAdvance}) o'tolmagan">\u26a0\ufe0f chegaradan past</span>` : ''}</td>
            <td><input type="number" step="0.1" data-open="${r.id}" value="${r.openScore ?? ''}" placeholder="—" title="${meta.openMax ? 'Maksimal: ' + meta.openMax : ''}" style="width:64px"></td>
            <td><b data-total="${r.id}">${total || '\u2014'}</b></td>
            <td>${paymentBtnHtml}</td>
            <td style="white-space:nowrap">
                <button class="btn btn-primary" data-save="${r.id}" title="Saqlash"><i class="fas fa-save"></i></button>
                <button class="btn" data-view-open="${r.id}" title="Ochiq savollarga javoblarni ko'rish" style="background:var(--primary-light);color:var(--primary);box-shadow:none"><i class="fas fa-eye"></i></button>
                <button class="btn" data-retake="${r.id}" title="Testni qayta topshirishga ruxsat berish" style="background:var(--primary-light);color:var(--primary);box-shadow:none"><i class="fas fa-rotate"></i></button>
                <button class="btn ${r.disqualified ? 'btn-green' : 'btn-red'}" data-disqualify="${r.id}" data-next="${r.disqualified ? 'false' : 'true'}" title="${r.disqualified ? 'Diskvalifikatsiyani bekor qilish' : 'Aldov/soxta ma\u2019lumot sababli natijani bekor qilish (diskvalifikatsiya)'}"><i class="fas ${r.disqualified ? 'fa-rotate-left' : 'fa-user-slash'}"></i></button>
            </td>
        </tr>
        <tr data-retake-info="${r.id}"><td colspan="13" style="border-bottom:1px solid var(--border);font-size:0.75rem;color:var(--muted);padding-top:0">
            <i class="fas fa-rotate"></i> Qayta topshirish ruxsati: <span data-retake-label="${r.id}">${retakeLabel}</span>
        </td></tr>
        <tr data-receipt-row="${r.id}" style="display:none"><td colspan="13" style="border-bottom:1px solid var(--border);font-size:0.82rem;padding:10px 6px">
            <div data-receipt-content="${r.id}"></div>
        </td></tr>
        <tr data-open-answers-row="${r.id}" style="display:none"><td colspan="13" style="border-bottom:1px solid var(--border);font-size:0.82rem;padding:10px 6px">
            <div data-open-answers-content="${r.id}">Yuklanmoqda...</div>
        </td></tr>`;
    });
    tableEl.innerHTML = `${metaLine}${bulkPaymentBox}<table>
        <thead><tr><th></th><th>№</th><th>F.I.Sh</th><th>ID</th><th>Maktabi</th><th>Yoshi</th><th>Telefon raqami</th><th>Test</th><th>Suhbat</th><th>Ochiq</th><th>Jami</th><th>To'lov</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
    </table>`;

    document.getElementById('payment-select-all')?.addEventListener('change', (e) => {
        tableEl.querySelectorAll('.payment-row-check').forEach((cb) => (cb.checked = e.target.checked));
    });

    document.getElementById('bulk-mark-paid-btn')?.addEventListener('click', async () => {
        const ids = Array.from(tableEl.querySelectorAll('.payment-row-check:checked')).map((cb) => cb.dataset.id);
        if (!ids.length) {
            setStatus('Avval kamida bitta ishtirokchini tanlang.', 'error');
            return;
        }
        if (!confirm(`${ids.length} ta ishtirokchini "To'landi" deb belgilamoqchimisiz?`)) return;
        try {
            const chunks = [];
            for (let i = 0; i < ids.length; i += 400) chunks.push(ids.slice(i, i + 400));
            for (const chunk of chunks) {
                const batch = writeBatch(db);
                chunk.forEach((id) => batch.update(doc(db, 'registrations', id), { paymentStatus: 'paid' }));
                await batch.commit();
            }
            ids.forEach((id) => {
                const cached = currentRegistrants.find((x) => x.id === id);
                if (cached) cached.paymentStatus = 'paid';
            });
            setStatus(`${ids.length} ta ishtirokchi "To'landi" deb belgilandi.`, 'success');
            renderRegistrantsTable(currentRegistrants);
        } catch (err) {
            console.error(err);
            setStatus('Xatolik yuz berdi.', 'error');
        }
    });

    document.getElementById('match-payments-btn')?.addEventListener('click', async () => {
        const text = document.getElementById('bank-statement-text').value;
        const statusEl = document.getElementById('match-payments-status');
        if (!text.trim()) {
            statusEl.textContent = 'Avval bank ko\u2018chirmasi matnini joylashtiring.';
            statusEl.style.color = 'var(--red)';
            return;
        }
        const matchedIds = currentRegistrants
            .filter((r) => r.paymentStatus && r.paymentStatus !== 'paid')
            .filter((r) => text.toUpperCase().includes(`TOLOV-${r.customId}`.toUpperCase()));
        if (!matchedIds.length) {
            statusEl.textContent = 'Hech qanday mos kod topilmadi.';
            statusEl.style.color = 'var(--red)';
            return;
        }
        try {
            const chunks = [];
            for (let i = 0; i < matchedIds.length; i += 400) chunks.push(matchedIds.slice(i, i + 400));
            for (const chunk of chunks) {
                const batch = writeBatch(db);
                chunk.forEach((r) => batch.update(doc(db, 'registrations', r.id), { paymentStatus: 'paid' }));
                await batch.commit();
            }
            matchedIds.forEach((r) => (r.paymentStatus = 'paid'));
            statusEl.textContent = `${matchedIds.length} ta ishtirokchi kod bo\u2018yicha topilib, "to\u2018landi" deb belgilandi.`;
            statusEl.style.color = 'var(--green)';
            renderRegistrantsTable(currentRegistrants);
        } catch (err) {
            console.error(err);
            statusEl.textContent = 'Xatolik yuz berdi.';
            statusEl.style.color = 'var(--red)';
        }
    });

    tableEl.querySelectorAll('[data-save]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.dataset.save;
            const scoreInput = tableEl.querySelector(`[data-score="${id}"]`);
            const interviewInput = tableEl.querySelector(`[data-interview="${id}"]`);
            const openInput = tableEl.querySelector(`[data-open="${id}"]`);
            const score = scoreInput.value === '' ? null : parseFloat(scoreInput.value);
            const interviewScore = interviewInput.value === '' ? null : parseFloat(interviewInput.value);
            const openScore = openInput.value === '' ? null : parseFloat(openInput.value);
            btn.disabled = true;
            try {
                await updateDoc(doc(db, 'registrations', id), { score, interviewScore, openScore });
                // Jami ustunini sahifani qayta yuklamasdan darhol yangilaymiz
                const totalEl = tableEl.querySelector(`[data-total="${id}"]`);
                const newTotal = (score ?? 0) + (interviewScore ?? 0) + (openScore ?? 0);
                if (totalEl) totalEl.textContent = newTotal || '\u2014';
                const cached = currentRegistrants.find((x) => x.id === id);
                if (cached) {
                    cached.score = score;
                    cached.interviewScore = interviewScore;
                    cached.openScore = openScore;
                }
                setStatus('Ballar saqlandi.', 'success');
            } catch (err) {
                console.error(err);
                setStatus('Xatolik yuz berdi.', 'error');
            } finally {
                btn.disabled = false;
            }
        });
    });

    tableEl.querySelectorAll('[data-view-open]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.dataset.viewOpen;
            const row = tableEl.querySelector(`[data-open-answers-row="${id}"]`);
            const content = tableEl.querySelector(`[data-open-answers-content="${id}"]`);
            if (!row) return;
            const isHidden = row.style.display === 'none';
            row.style.display = isHidden ? '' : 'none';
            if (!isHidden || content.dataset.loaded) return;
            content.dataset.loaded = '1';
            try {
                const reg = currentRegistrants.find((x) => x.id === id);
                if (!reg) throw new Error('Ishtirokchi topilmadi');
                const [testSnap, attemptSnap, testPrivSnap] = await Promise.all([
                    getDoc(doc(db, 'tests', reg.contestId)),
                    getDoc(doc(db, 'test-attempts', id)),
                    getDoc(doc(db, 'tests-private', reg.contestId)).catch(() => null),
                ]);
                if (!attemptSnap.exists() || !attemptSnap.data().questionOrder) {
                    content.innerHTML = '<span style="color:var(--muted)">Bu ishtirokchi testni hali topshirmagan.</span>';
                    return;
                }
                const attempt = attemptSnap.data();
                const testDoc = { questions: [], ...(testSnap.exists() ? testSnap.data() : {}), ...(testPrivSnap && testPrivSnap.exists() ? { questions: testPrivSnap.data().questions } : {}) };
                const openPairs = [];
                (attempt.questionOrder || []).forEach((origIdx, qi) => {
                    const q = testDoc.questions?.[origIdx];
                    if (q && q.type === 'open') {
                        openPairs.push({ text: q.text, answer: attempt.answers?.[qi] || '', expectedAnswer: q.expectedAnswer || null });
                    }
                });
                if (!openPairs.length) {
                    content.innerHTML = '<span style="color:var(--muted)">Bu testda ochiq savol yo\u2018q edi.</span>';
                    return;
                }
                const autoNote = attempt.openScoreAuto !== null && attempt.openScoreAuto !== undefined
                    ? `<p style="color:var(--green);font-size:0.8rem;margin-bottom:8px"><i class="fas fa-robot"></i> Tizim ${attempt.openGradedCount || 0} ta savolni etalon javob bilan solishtirib, taxminan ${attempt.openScoreAuto} ball qo\u2018ydi (bu — taxminiy, so\u2018z mosligi asosida; iltimos pastdagi javoblarni ham ko\u2018zdan kechiring).</p>`
                    : '';
                content.innerHTML = autoNote + openPairs
                    .map(
                        (p, idx) => `<div style="margin-bottom:8px"><b>${idx + 1}. ${escapeHtml(p.text)}</b><br>
                            <span style="color:var(--text)"><b>Javob:</b> ${escapeHtml(p.answer) || '<i style="color:var(--muted)">(javob berilmagan)</i>'}</span>
                            ${p.expectedAnswer ? `<br><span style="color:var(--muted);font-size:0.8rem"><b>Etalon javob:</b> ${escapeHtml(p.expectedAnswer)}</span>` : ''}
                        </div>`
                    )
                    .join('');
            } catch (err) {
                console.error(err);
                content.innerHTML = '<span style="color:var(--red)">Yuklashda xatolik yuz berdi.</span>';
            }
        });
    });

    tableEl.querySelectorAll('[data-view-receipt]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.viewReceipt;
            const row = tableEl.querySelector(`[data-receipt-row="${id}"]`);
            const content = tableEl.querySelector(`[data-receipt-content="${id}"]`);
            if (!row) return;
            const isHidden = row.style.display === 'none';
            row.style.display = isHidden ? '' : 'none';
            if (!isHidden) return;
            const r = currentRegistrants.find((x) => x.id === id);
            content.innerHTML = `
                ${r?.paymentReceiptUrl ? `<img src="${r.paymentReceiptUrl}" style="max-width:220px;border-radius:10px;border:1px solid var(--border);display:block;margin-bottom:10px">` : '<p style="color:var(--muted)">Ishtirokchi chek rasmini yuklamagan.</p>'}
                <button class="btn btn-green" data-approve-payment="${id}" style="font-size:12px"><i class="fas fa-check"></i> Tasdiqlash</button>
                <button class="btn btn-red" data-reject-payment="${id}" style="font-size:12px;margin-left:6px"><i class="fas fa-xmark"></i> Rad etish</button>
            `;
            content.querySelector(`[data-approve-payment="${id}"]`)?.addEventListener('click', async () => {
                await updateDoc(doc(db, 'registrations', id), { paymentStatus: 'paid' });
                if (r) r.paymentStatus = 'paid';
                if (r) notifyParticipantTelegram(r.uid, `\u2705 "${r.contestTitle}" tanlovi uchun to\u2018lovingiz tasdiqlandi! Testni boshlashingiz mumkin.`);
                setStatus('To\u2018lov tasdiqlandi.', 'success');
                renderRegistrantsTable(currentRegistrants);
            });
            content.querySelector(`[data-reject-payment="${id}"]`)?.addEventListener('click', async () => {
                if (!confirm('To\u2018lovni rad etib, holatni "kutilmoqda"ga qaytarmoqchimisiz?')) return;
                await updateDoc(doc(db, 'registrations', id), { paymentStatus: 'kutilmoqda' });
                if (r) r.paymentStatus = 'kutilmoqda';
                setStatus('To\u2018lov rad etildi.', 'success');
                renderRegistrantsTable(currentRegistrants);
            });
        });
    });

    tableEl.querySelectorAll('[data-toggle-payment]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.dataset.togglePayment;
            const next = btn.dataset.next;
            btn.disabled = true;
            try {
                await updateDoc(doc(db, 'registrations', id), { paymentStatus: next });
                const cached = currentRegistrants.find((x) => x.id === id);
                if (cached) cached.paymentStatus = next;
                if (next === 'paid' && cached) {
                    notifyParticipantTelegram(cached.uid, `\u2705 "${cached.contestTitle}" tanlovi uchun to\u2018lovingiz tasdiqlandi! Testni boshlashingiz mumkin.`);
                }
                renderRegistrantsTable(currentRegistrants);
                setStatus(next === 'paid' ? 'To\u2018lov tasdiqlandi.' : 'To\u2018lov holati "kutilmoqda"ga qaytarildi.', 'success');
            } catch (err) {
                console.error(err);
                setStatus('Xatolik yuz berdi.', 'error');
                btn.disabled = false;
            }
        });
    });

    tableEl.querySelectorAll('[data-disqualify]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.dataset.disqualify;
            const goingToDisqualify = btn.dataset.next === 'true';
            const cached = currentRegistrants.find((x) => x.id === id);

            if (goingToDisqualify) {
                const wasWinner = cached && cached.rank != null;
                const confirmMsg = wasWinner
                    ? `Diqqat: bu ishtirokchi hozir g\u2018olib sifatida e\u2018lon qilingan (${cached.rank}-o\u2018rin). Diskvalifikatsiya qilinsa, uning natijasi va diplomi darhol bekor bo\u2018ladi. G\u2018oliblar reytingidan to\u2018liq olib tashlash uchun buni tasdiqlagandan keyin "G\u2018oliblarni e\u2018lon qilish" tugmasini qayta bosishni unutmang. Davom etilsinmi?`
                    : 'Bu ishtirokchining natijasi (aldov, soxta rasm yoki boshqa birov nomidan qatnashgan bo\u2018lsa) bekor qilinsinmi (diskvalifikatsiya)?';
                if (!confirm(confirmMsg)) return;
                const reason = prompt('Sababini kiriting (ixtiyoriy — masalan: "boshqa birovning rasmi/hujjati bilan qatnashgan"):', cached?.disqualifyReason || '') || '';
                btn.disabled = true;
                try {
                    // rank darhol tozalanadi — shaxsiy kabinetda diplom/g'olib belgisi bir zumda yo'qoladi,
                    // ommaviy g'oliblar sahifasi esa admin "G'oliblarni e'lon qilish"ni qayta bosganda yangilanadi.
                    await updateDoc(doc(db, 'registrations', id), { disqualified: true, disqualifyReason: reason, rank: null });
                    if (cached) {
                        cached.disqualified = true;
                        cached.disqualifyReason = reason;
                        cached.rank = null;
                    }
                    setStatus('Ishtirokchi diskvalifikatsiya qilindi. Ommaviy g\u2018oliblar sahifasini yangilash uchun "G\u2018oliblarni e\u2018lon qilish"ni qayta bosing.', 'success');
                    renderRegistrantsTable(currentRegistrants);
                } catch (err) {
                    console.error(err);
                    setStatus('Xatolik yuz berdi.', 'error');
                    btn.disabled = false;
                }
            } else {
                if (!confirm('Diskvalifikatsiya bekor qilinsinmi? Ishtirokchi qayta baholanadigan holatga qaytadi (g\u2018olib maqomini tiklash uchun reytingni qayta e\u2018lon qilish kerak bo\u2018ladi).')) return;
                btn.disabled = true;
                try {
                    await updateDoc(doc(db, 'registrations', id), { disqualified: false, disqualifyReason: null });
                    if (cached) {
                        cached.disqualified = false;
                        cached.disqualifyReason = null;
                    }
                    setStatus('Diskvalifikatsiya bekor qilindi.', 'success');
                    renderRegistrantsTable(currentRegistrants);
                } catch (err) {
                    console.error(err);
                    setStatus('Xatolik yuz berdi.', 'error');
                    btn.disabled = false;
                }
            }
        });
    });

    tableEl.querySelectorAll('[data-retake]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const id = btn.dataset.retake;
            const input = prompt('Ishtirokchi testni qaysi sanagacha qayta topshira olishi mumkin? (masalan: 2026-08-15 18:00). Bekor qilish uchun bo\u2018sh qoldirib OK bosing.');
            if (input === null) return;
            let retakeUntil = input.trim() || null;
            if (retakeUntil && !retakeUntil.includes('T')) {
                // "YYYY-MM-DD HH:mm" ko'rinishini test.js bilan bir xil formatga keltiramiz
                retakeUntil = retakeUntil.replace(' ', 'T');
                if (!/T\d{2}:\d{2}/.test(retakeUntil)) retakeUntil += 'T23:59';
            }
            btn.disabled = true;
            try {
                await updateDoc(doc(db, 'registrations', id), { retakeUntil });
                const labelEl = tableEl.querySelector(`[data-retake-label="${id}"]`);
                if (labelEl) labelEl.textContent = retakeUntil ? `Ruxsat: ${formatDateTime(retakeUntil)}` : 'Yo\u2018q';
                const cached = currentRegistrants.find((x) => x.id === id);
                if (cached) cached.retakeUntil = retakeUntil;
                setStatus(retakeUntil ? 'Qayta topshirish ruxsati berildi.' : 'Qayta topshirish ruxsati bekor qilindi.', 'success');
            } catch (err) {
                console.error(err);
                setStatus('Xatolik yuz berdi.', 'error');
            } finally {
                btn.disabled = false;
            }
        });
    });
}

document.getElementById('registrants-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!currentRegistrants.length) return;
    if (!q) {
        renderRegistrantsTable(currentRegistrants);
        return;
    }
    const filtered = currentRegistrants.filter((r) =>
        [r.fullName, r.customId, r.maktab, r.viloyat, r.tuman, r.telefon].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
    );
    renderRegistrantsTable(filtered);
});

function toLocalInputValue(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Berilgan sana oralig'ida (dateStart..dateEnd), har kuni faqat (dailyStart..dailyEnd) soatlari ichida,
// tanaffusni (breakStart..breakEnd) chetlab o'tib, "slotMinutes" davomiyligidagi barcha mumkin bo'lgan
// vaqt slotlarini generatsiya qiladi. Masalan: 25.07–30.07, har kuni 08:00–18:00, tanaffus 12:00–13:00.
function generateDailySlots(dateStartStr, dateEndStr, dailyStartStr, dailyEndStr, breakStartStr, breakEndStr, slotMinutes) {
    const slots = [];
    if (!dateStartStr || !dateEndStr || !dailyStartStr || !dailyEndStr) return slots;
    const slotMs = Math.max(5, slotMinutes) * 60000;
    const dayCursor = new Date(`${dateStartStr}T00:00`);
    const lastDay = new Date(`${dateEndStr}T00:00`);
    const pad = (n) => String(n).padStart(2, '0');

    while (dayCursor <= lastDay) {
        const dayStr = `${dayCursor.getFullYear()}-${pad(dayCursor.getMonth() + 1)}-${pad(dayCursor.getDate())}`;
        let slotStart = new Date(`${dayStr}T${dailyStartStr}`);
        const dayEnd = new Date(`${dayStr}T${dailyEndStr}`);
        const breakStart = breakStartStr ? new Date(`${dayStr}T${breakStartStr}`) : null;
        const breakEnd = breakEndStr ? new Date(`${dayStr}T${breakEndStr}`) : null;

        while (slotStart.getTime() + slotMs <= dayEnd.getTime()) {
            const slotEnd = new Date(slotStart.getTime() + slotMs);
            const overlapsBreak = breakStart && breakEnd && slotStart < breakEnd && slotEnd > breakStart;
            if (!overlapsBreak) {
                slots.push({ start: new Date(slotStart), end: new Date(slotEnd) });
            }
            slotStart = slotEnd;
        }
        dayCursor.setDate(dayCursor.getDate() + 1);
    }
    return slots;
}

// Slotlar ro'yxatidan ishtirokchilarga navbat bilan (bitta slotda "capacity" tagacha kishi) taqsimlaydi.
// Agar ishtirokchilar sig'imidan ko'p bo'lsa, oxirgi slotga zichlashtiriladi va ogohlantirish qaytariladi.
function assignFromSlots(slots, capacity, count) {
    const assignments = [];
    if (!slots.length || !count) return { assignments, overflowed: false, totalSlots: slots.length };
    let slotIdx = 0;
    let usedInSlot = 0;
    let overflowed = false;
    for (let i = 0; i < count; i++) {
        if (slotIdx >= slots.length) {
            overflowed = true;
            slotIdx = slots.length - 1;
        }
        const slot = slots[slotIdx];
        assignments.push({ start: toLocalInputValue(slot.start), end: toLocalInputValue(slot.end) });
        usedInSlot++;
        if (usedInSlot >= Math.max(1, capacity)) {
            usedInSlot = 0;
            slotIdx++;
        }
    }
    return { assignments, overflowed, totalSlots: slots.length };
}

function buildScheduleAssignments(dateStart, dateEnd, dailyStart, dailyEnd, breakStart, breakEnd, slotMinutes, capacity, count) {
    const slots = generateDailySlots(dateStart, dateEnd, dailyStart, dailyEnd, breakStart, breakEnd, slotMinutes);
    return assignFromSlots(slots, capacity, count);
}

document.getElementById('auto-schedule-btn')?.addEventListener('click', async () => {
    if (!currentContestId || !currentRegistrants.length) return;
    const statusEl = document.getElementById('auto-schedule-status');
    const btn = document.getElementById('auto-schedule-btn');
    btn.disabled = true;
    statusEl.textContent = 'Hisoblanmoqda...';
    try {
        const contestSnap = await getDoc(doc(db, 'contests', currentContestId));
        if (!contestSnap.exists()) throw new Error('Tanlov topilmadi');
        const c = contestSnap.data();
        if (!c.testDateStart && !c.interviewDateStart) {
            statusEl.textContent = 'Avval "Tanlovlar" bo\u2018limida test va/yoki suhbat vaqti jadvalini kiriting.';
            statusEl.style.color = 'var(--red)';
            btn.disabled = false;
            return;
        }

        const n = currentRegistrants.length;
        const testResult = buildScheduleAssignments(c.testDateStart, c.testDateEnd, c.testDailyStart || '08:00', c.testDailyEnd || '18:00', c.testBreakStart, c.testBreakEnd, c.testSlotMinutes || 30, c.testSlotCapacity || 15, n);
        const interviewResult = c.interviewEnabled === false
            ? { assignments: [], overflowed: false, totalSlots: 0 }
            : buildScheduleAssignments(c.interviewDateStart, c.interviewDateEnd, c.interviewDailyStart || '09:00', c.interviewDailyEnd || '17:00', c.interviewBreakStart, c.interviewBreakEnd, c.interviewSlotMinutes || 15, c.interviewSlotCapacity || 1, n);

        // Suhbat biletlari (agar yuklangan va yoqilgan bo'lsa) — navbat bilan (round-robin) taqsimlanadi
        let ticketNumbers = [];
        try {
            const ticketsSnap = await getDoc(doc(db, 'interview-tickets', currentContestId));
            if (ticketsSnap.exists() && ticketsSnap.data().tickets?.length) {
                ticketNumbers = ticketsSnap.data().tickets.filter((t) => t.enabled !== false).map((t) => t.number);
            }
        } catch (err) {
            console.error('Biletlarni yuklashda xatolik:', err);
        }

        // Ishtirokchilarni ro'yxatdan o'tgan tartibda (eng birinchi bo'lib o'tganlar birinchi slotlarga) taqsimlaymiz
        const chunks = [];
        for (let i = 0; i < n; i += 400) chunks.push(currentRegistrants.slice(i, i + 400));

        let written = 0;
        for (const chunk of chunks) {
            const batch = writeBatch(db);
            chunk.forEach((r, localIdx) => {
                const globalIdx = written + localIdx;
                const payload = {};
                if (testResult.assignments[globalIdx]) {
                    payload.assignedTestStart = testResult.assignments[globalIdx].start;
                    payload.assignedTestEnd = testResult.assignments[globalIdx].end;
                }
                if (interviewResult.assignments[globalIdx]) {
                    payload.assignedInterviewStart = interviewResult.assignments[globalIdx].start;
                    payload.assignedInterviewEnd = interviewResult.assignments[globalIdx].end;
                }
                if (ticketNumbers.length) {
                    payload.assignedTicketNumber = ticketNumbers[globalIdx % ticketNumbers.length];
                }
                if (Object.keys(payload).length) batch.update(doc(db, 'registrations', r.id), payload);
                Object.assign(r, payload); // mahalliy keshni ham yangilaymiz
            });
            await batch.commit();
            written += chunk.length;
        }

        let msg = `${n} ta ishtirokchiga vaqt biriktirildi.`;
        if (testResult.assignments.length) msg += ` Test uchun ${testResult.totalSlots} ta mavjud slotdan foydalanildi.`;
        if (interviewResult.assignments.length) msg += ` Suhbat uchun ${interviewResult.totalSlots} ta mavjud slotdan foydalanildi.`;
        if (ticketNumbers.length) msg += ` Suhbat biletlari ham ${ticketNumbers.length} tadan navbat bilan biriktirildi.`;

        // Telegram'ga ulangan ishtirokchilarga shaxsiy eslatma yuboramiz
        try {
            const tgSt = await tgStatus();
            if (tgSt.configured) {
                let notified = 0;
                for (const r of currentRegistrants) {
                    if (!r.uid) continue;
                    try {
                        const userSnap = await getDoc(doc(db, 'users', r.uid));
                        const chatId = userSnap.exists() ? userSnap.data().telegramChatId : null;
                        if (!chatId) continue;
                        const lines = [`\u{1F4C5} "${c.title}" tanlovi bo\u2018yicha sizga vaqt biriktirildi:`];
                        if (r.assignedTestStart) lines.push(`\u{1F4DD} Test vaqtingiz: ${formatDateTime(r.assignedTestStart)}${r.assignedTestEnd ? ' \u2013 ' + formatDateTime(r.assignedTestEnd) : ''}`);
                        if (r.assignedInterviewStart) lines.push(`\u{1F3A4} Suhbat vaqtingiz: ${formatDateTime(r.assignedInterviewStart)}${r.assignedInterviewEnd ? ' \u2013 ' + formatDateTime(r.assignedInterviewEnd) : ''}`);
                        if (r.assignedTicketNumber) lines.push(`\u{1F3AB} Suhbat biletingiz: №${r.assignedTicketNumber}`);
                        lines.push('Batafsil: shaxsiy kabinetingizda (dashboard.html)');
                        await sendMessage(chatId, lines.join('\n'));
                        notified++;
                    } catch (err) {
                        console.error('Foydalanuvchiga xabar yuborishda xatolik:', r.uid, err);
                    }
                }
                if (notified) msg += ` ${notified} ta ishtirokchiga Telegram orqali ham shaxsiy xabar yuborildi.`;
            }
        } catch (err) {
            console.error('Telegram sozlamalarini yuklashda xatolik:', err);
        }
        if (testResult.overflowed || interviewResult.overflowed) {
            msg += ' Diqqat: ishtirokchilar soni belgilangan kun/soatlar doirasidagi barcha slotlardan ko\u2018p \u2014 ba\u2018zi ishtirokchilar oxirgi slotga zichlashtirildi. Kunlar oralig\u2018ini kengaytiring yoki slot sig\u2018imini oshiring.';
            statusEl.style.color = 'var(--orange)';
        } else {
            statusEl.style.color = 'var(--green)';
        }
        statusEl.textContent = msg;
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Xatolik yuz berdi.';
        statusEl.style.color = 'var(--red)';
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('publish-leaderboard-btn')?.addEventListener('click', async () => {
    if (!currentRegistrants.length || !currentContestId) return;

    const withTotal = currentRegistrants
        .filter((r) => !r.disqualified)
        .map((r) => ({ ...r, total: (r.score ?? null) === null && (r.interviewScore ?? null) === null && (r.openScore ?? null) === null ? null : (r.score ?? 0) + (r.interviewScore ?? 0) + (r.openScore ?? 0) }))
        .filter((r) => r.total !== null);
    if (!withTotal.length) {
        setStatus('Hech kimga ball qo\u2018yilmagan. Avval test yoki suhbat ballini kiriting.', 'error');
        return;
    }
    if (!confirm(`"${currentContestTitle}" uchun g\u2018oliblar reytingi e\u2018lon qilinsinmi? Bu barcha foydalanuvchilarga ochiq bo\u2018ladi.`)) return;

    const btn = document.getElementById('publish-leaderboard-btn');
    btn.disabled = true;
    try {
        const sorted = [...withTotal].sort((a, b) => b.total - a.total);

        // "1223" turdagi zich reyting: teng ball bo'lsa bir xil o'rin beriladi,
        // lekin keyingi o'rin BIR pog'ona ko'tariladi (2-o'rin tashlab ketilmaydi).
        let rank = 0;
        let prevTotal = null;
        const ranked = sorted.map((r) => {
            if (prevTotal === null || r.total < prevTotal) rank++;
            prevTotal = r.total;
            return { ...r, rank };
        });

        // Ommaviy g'oliblar sahifasida faqat TOP-5 o'rin ko'rsatiladi (agar tenglik bo'lsa, 5-o'rinda
        // bir nechta kishi bo'lishi mumkin — bu holda ularning barchasi ko'rinadi).
        const entries = ranked
            .filter((r) => r.rank <= 5)
            .map((r) => ({
                rank: r.rank,
                fullName: r.fullName,
                maktab: r.maktab,
                customId: r.customId,
                score: r.total,
                testScore: r.score ?? null,
                interviewScore: r.interviewScore ?? null,
            }));

        await setDoc(doc(db, 'leaderboards', currentContestId), {
            contestTitle: currentContestTitle,
            publishedAt: serverTimestamp(),
            entries,
        });

        const batch = writeBatch(db);
        ranked.forEach((r) => {
            batch.update(doc(db, 'registrations', r.id), { rank: r.rank });
        });
        await batch.commit();

        // Telegram'ga ulangan barcha ishtirokchilarga natijalari haqida shaxsiy xabar
        (async () => {
            for (const r of ranked) {
                if (!r.uid) continue;
                const medal = r.rank === 1 ? '\u{1F947}' : r.rank === 2 ? '\u{1F948}' : r.rank === 3 ? '\u{1F949}' : '\u{1F3C6}';
                await notifyParticipantTelegram(
                    r.uid,
                    `${medal} "${currentContestTitle}" tanlovi natijalari e\u2018lon qilindi!\nSizning natijangiz: ${r.total} ball, ${r.rank}-o\u2018rin.\nBatafsil: shaxsiy kabinetingizda (dashboard.html) diplomingizni yuklab olishingiz mumkin.`
                );
            }
        })();

        setStatus('G\u2018oliblar reytingi e\u2018lon qilindi!', 'success');
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('photo-roster-btn')?.addEventListener('click', () => {
    // Eslatma: bepul Excel kutubxonasi (SheetJS community) rasmlarni katakka joylashtirishni
    // qo'llab-quvvatlamaydi, shuning uchun rasmlar bilan chop etish uchun alohida sahifa ochamiz.
    const rowsHtml = currentRegistrants
        .map(
            (r) => `<div style="display:flex;align-items:center;gap:14px;padding:10px;border-bottom:1px solid #e2e8f0;break-inside:avoid">
                ${r.photoUrl ? `<img src="${r.photoUrl}" style="width:64px;height:64px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1">` : '<div style="width:64px;height:64px;border-radius:10px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:11px">rasm yo\u2018q</div>'}
                <div>
                    <div style="font-weight:800;font-size:15px">${escapeHtml(r.fullName)}</div>
                    <div style="font-size:12.5px;color:#64748b">ID: <b>${escapeHtml(r.customId)}</b> \u00b7 ${escapeHtml(r.maktab || '')}</div>
                </div>
            </div>`
        )
        .join('');
    const html = `<!DOCTYPE html><html lang="uz"><head><meta charset="UTF-8"><title>${escapeHtml(currentContestTitle)} — rasmli ro'yxat</title>
        <style>body{font-family:Arial,Helvetica,sans-serif;margin:24px;color:#1e293b} h1{font-size:20px;margin-bottom:16px}</style>
        </head><body>
        <h1>${escapeHtml(currentContestTitle)} — Ishtirokchilar ro'yxati (${currentRegistrants.length} kishi)</h1>
        ${rowsHtml}
        <script>window.onload = () => setTimeout(() => window.print(), 300);</script>
        </body></html>`;
    const w = window.open('', '_blank');
    if (!w) {
        setStatus('Yangi oyna ochilmadi — brauzeringizda popup blokerini o\u2018chiring.', 'error');
        return;
    }
    w.document.write(html);
    w.document.close();
});

document.getElementById('export-excel-btn')?.addEventListener('click', () => {
    if (!currentRegistrants.length || !window.XLSX) return;
    const rows = currentRegistrants.map((r, i) => ({
        '№': i + 1,
        'F.I.Sh': r.fullName,
        ID: r.customId,
        Viloyat: r.viloyat || '',
        'Tuman/shahar': r.tuman || '',
        Maktabi: r.maktab,
        Yoshi: r.yosh,
        'Telefon raqami': r.telefon,
        Test: r.score ?? '',
        Suhbat: r.interviewScore ?? '',
        'Ochiq savollar': r.openScore ?? '',
        Jami: (r.score ?? 0) + (r.interviewScore ?? 0) + (r.openScore ?? 0),
        'To\'lov holati': { paid: 'To\'landi', kutilmoqda: 'Kutilmoqda', tekshirilmoqda: 'Tekshirilmoqda', bekor_qilindi: 'Bekor qilingan' }[r.paymentStatus] || '',
    }));
    const ws = window.XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 5 }, { wch: 28 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 28 }, { wch: 8 }, { wch: 16 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 12 }];
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, 'Ishtirokchilar');
    const safeTitle = (currentContestTitle || 'tanlov').replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40);
    window.XLSX.writeFile(wb, `${safeTitle}_ishtirokchilar.xlsx`);
});

/* ── BILDIRISHNOMA ── */
/* ── BILDIRISHNOMA ── */
document.getElementById('n-template-select')?.addEventListener('change', (e) => {
    const textarea = document.getElementById('n-text');
    const title = currentContestTitle || '[tanlov nomi]';
    if (e.target.value === 'winners') {
        textarea.value = `🏆 "${title}" tanlovi natijalari e'lon qilindi! G'oliblarni "G'oliblar" bo'limida ko'rishingiz mumkin. Barcha ishtirokchilarga rahmat!`;
    } else if (e.target.value === 'new-contest') {
        textarea.value = `📢 Yangi tanlov boshlandi: "${title}"! Ro'yxatdan o'tish uchun "Tanlov" bo'limiga o'ting.`;
    }
});

document.getElementById('n-send-btn').addEventListener('click', async () => {
    const text = document.getElementById('n-text').value.trim();
    if (!text) {
        setStatus('Xabar matnini kiriting.', 'error');
        return;
    }
    const btn = document.getElementById('n-send-btn');
    btn.disabled = true;
    try {
        const ref = doc(collection(db, 'notifications'));
        await setDoc(ref, { text, createdAt: serverTimestamp() });
        document.getElementById('n-text').value = '';
        setStatus('Bildirishnoma yuborildi!', 'success');
        loadNotifications();
        if (window.ZiyomapFirestoreNotify) ZiyomapFirestoreNotify.sync();
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

async function loadNotifications() {
    const listEl = document.getElementById('notifyList');
    try {
        const snap = await getDocs(query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(20)));
        if (snap.empty) {
            listEl.innerHTML = '<div class="empty">Hali xabar yuborilmagan.</div>';
            return;
        }
        let html = '';
        snap.forEach((d) => {
            html += `<div class="admin-row"><span>${escapeHtml(d.data().text)}</span>
                <button class="btn btn-red" data-del-notif="${d.id}"><i class="fas fa-trash"></i></button></div>`;
        });
        listEl.innerHTML = html;
        listEl.querySelectorAll('[data-del-notif]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('O\u2018chirilsinmi?')) return;
                await deleteDoc(doc(db, 'notifications', btn.dataset.delNotif));
                loadNotifications();
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── FOYDALANUVCHILAR ── */
async function loadUsers() {
    const tableEl = document.getElementById('usersTable');
    try {
        let planNames = ['Bepul'];
        try {
            const obunaSnap = await getDoc(doc(db, 'site-content', 'obuna-settings'));
            if (obunaSnap.exists()) {
                const plans = obunaSnap.data().plans || [];
                if (plans.length) planNames = plans.map((p, i) => p.name || `${i + 1}-reja`);
            }
        } catch (e) { /* reja nomlarini olishda xatolik bo'lsa, standart "Bepul" ishlatiladi */ }

        const snap = await getDocs(query(collection(db, 'users'), orderBy('lastSeen', 'desc'), limit(200)));
        if (snap.empty) {
            tableEl.innerHTML = '<div class="empty">Hali hech kim qayd etilmagan.</div>';
            return;
        }
        let rows = '';
        snap.forEach((d) => {
            const u = d.data();
            const blocked = !!u.blocked;
            const planId = typeof u.planId === 'number' ? u.planId : 0;
            const expiresVal = u.planExpiresAt
                ? (u.planExpiresAt.toDate ? u.planExpiresAt.toDate() : new Date(u.planExpiresAt)).toISOString().slice(0, 10)
                : '';
            const planOptions = planNames.map((name, i) => `<option value="${i}" ${i === planId ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
            rows += `<tr>
                <td>${escapeHtml(u.displayName || '—')}</td>
                <td>${escapeHtml(u.email || '—')}</td>
                <td>${blocked ? '<span class="badge closed">BLOKLANGAN</span>' : '<span class="badge open">FAOL</span>'}</td>
                <td>
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                        <select data-plan-select="${d.id}" style="padding:6px 8px;border-radius:8px;border:1px solid var(--border);font-size:0.8rem">${planOptions}</select>
                        <input type="date" data-plan-expiry="${d.id}" value="${expiresVal}" title="Muddati (bo'sh = cheksiz)" style="padding:6px 8px;border-radius:8px;border:1px solid var(--border);font-size:0.78rem">
                        <button class="btn btn-primary" data-plan-save="${d.id}" style="padding:6px 10px;font-size:0.78rem"><i class="fas fa-check"></i></button>
                    </div>
                </td>
                <td><button class="btn ${blocked ? 'btn-green' : 'btn-red'}" data-block="${d.id}" data-next="${blocked ? 'false' : 'true'}">
                    <i class="fas ${blocked ? 'fa-unlock' : 'fa-ban'}"></i> ${blocked ? 'Blokdan chiqarish' : 'Bloklash'}
                </button></td>
            </tr>`;
        });
        tableEl.innerHTML = `<table>
            <thead><tr><th>Ism</th><th>Email</th><th>Holati</th><th>Obuna rejasi</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
        </table>`;

        tableEl.querySelectorAll('[data-block]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                btn.disabled = true;
                try {
                    await updateDoc(doc(db, 'users', btn.dataset.block), { blocked: btn.dataset.next === 'true' });
                    loadUsers();
                } catch (err) {
                    console.error(err);
                    setStatus('Xatolik yuz berdi.', 'error');
                    btn.disabled = false;
                }
            });
        });

        tableEl.querySelectorAll('[data-plan-save]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const uid = btn.dataset.planSave;
                const selectEl = tableEl.querySelector(`[data-plan-select="${uid}"]`);
                const expiryEl = tableEl.querySelector(`[data-plan-expiry="${uid}"]`);
                const planId = Number(selectEl.value);
                const expiryStr = expiryEl.value;
                btn.disabled = true;
                try {
                    await updateDoc(doc(db, 'users', uid), {
                        planId,
                        planExpiresAt: expiryStr ? new Date(expiryStr + 'T23:59:59') : null,
                    });
                    btn.innerHTML = '<i class="fas fa-check" style="color:#fff"></i>';
                    setTimeout(() => { btn.innerHTML = '<i class="fas fa-check"></i>'; }, 1500);
                } catch (err) {
                    console.error('Reja tayinlashda xatolik:', err);
                    setStatus('Reja tayinlashda xatolik yuz berdi.', 'error');
                } finally {
                    btn.disabled = false;
                }
            });
        });
    } catch (err) {
        console.error(err);
        tableEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── SAYT KONTENTI ── */
async function loadSiteContent() {
    try {
        const snap = await getDoc(doc(db, 'site-content', 'homepage'));
        if (snap.exists()) {
            const data = snap.data();
            document.getElementById('content-photo-url').value = data.heroPhotoUrl || '';
            document.getElementById('content-bio-text').value = data.heroBio || '';
        }
    } catch (err) {
        console.error(err);
    }
    try {
        const sigSnap = await getDoc(doc(db, 'site-content', 'diploma-signature'));
        if (sigSnap.exists()) {
            const data = sigSnap.data();
            document.getElementById('signer-full-name').value = data.signerName || '';
            const preview = document.getElementById('signature-preview');
            if (data.signatureImageUrl && preview) {
                preview.src = data.signatureImageUrl;
                preview.style.background = "repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 14px 14px";
                preview.style.display = 'block';
            }
        }
    } catch (err) {
        console.error(err);
    }
}

document.getElementById('content-save-btn')?.addEventListener('click', async () => {
    const heroPhotoUrl = document.getElementById('content-photo-url').value.trim();
    const heroBio = document.getElementById('content-bio-text').value.trim();
    const btn = document.getElementById('content-save-btn');
    btn.disabled = true;
    try {
        await setDoc(doc(db, 'site-content', 'homepage'), { heroPhotoUrl, heroBio }, { merge: true });
        setStatus('Saqlandi! Bosh sahifada bir necha soniyada yangilanadi.', 'success');
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

/* ── DIPLOM IMZOSI ── */
let signatureDataUrl = null;
document.getElementById('signature-image-upload')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const statusEl = document.getElementById('signature-upload-status');
    const preview = document.getElementById('signature-preview');
    if (!file) return;
    statusEl.textContent = 'Yuklanmoqda va fon olib tashlanmoqda...';
    statusEl.style.color = 'var(--muted)';
    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => {
        img.onload = () => {
            const maxW = 500;
            const scale = Math.min(1, maxW / img.width);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            // Fonni (oq/och rangli qog'oz) shaffof qilib, faqat qora/to'q chiziqlarni (imzoning o'zini) qoldiramiz.
            // Yorug' piksellar butunlay shaffoflanadi, o'ta ochiq-to'q oraliqdagilar yumshoq o'tish bilan.
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = imgData.data;
            const LIGHT = 215; // shundan yorug'roq — to'liq shaffof (qog'oz doni ham shu ichiga kiradi)
            const DARK = 95; // shundan to'qroq — to'liq ko'rinadigan (faqat siyoh chizig'i)
            for (let i = 0; i < d.length; i += 4) {
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                let alpha;
                if (lum >= LIGHT) alpha = 0;
                else if (lum <= DARK) alpha = 255;
                else alpha = Math.round(((LIGHT - lum) / (LIGHT - DARK)) * 255);
                d[i + 3] = Math.min(d[i + 3], alpha);
                // Chiziqni sof qora-jigarrang rangda ko'rsatamiz (qog'ozning sarg'ish/kulrang tusi aralashmasin)
                d[i] = 30;
                d[i + 1] = 27;
                d[i + 2] = 24;
            }
            ctx.putImageData(imgData, 0, 0);

            signatureDataUrl = canvas.toDataURL('image/png');
            preview.src = signatureDataUrl;
            preview.style.display = 'block';
            preview.style.background = "repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 14px 14px";
            statusEl.textContent = 'Fon olib tashlandi. Pastda ko\u2018ring (shaxmat fon shaffofligini ko\u2018rsatadi uchun) \u2014 mos bo\u2018lsa "Saqlash" tugmasini bosing.';
            statusEl.style.color = 'var(--green)';
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
});

document.getElementById('signature-save-btn')?.addEventListener('click', async () => {
    const signerName = document.getElementById('signer-full-name').value.trim() || null;
    const btn = document.getElementById('signature-save-btn');
    btn.disabled = true;
    try {
        const payload = { signerName };
        if (signatureDataUrl) payload.signatureImageUrl = signatureDataUrl;
        await setDoc(doc(db, 'site-content', 'diploma-signature'), payload, { merge: true });
        setStatus('Imzo ma\u2019lumotlari saqlandi!', 'success');
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

/* ── TELEGRAM BILDIRISHNOMALARI ── */
// Bot tokeni Firestore'da ham, kodda ham saqlanmaydi — u Vercel'dagi TELEGRAM_BOT_TOKEN o'zgaruvchisida.
async function refreshTokenStatus(legacyToken) {
    const el = document.getElementById('telegram-token-status');
    if (!el) return;
    try {
        const st = await tgStatus();
        if (st.configured) {
            el.style.background = '#dcfce7'; el.style.color = '#166534';
            el.innerHTML = '\u2705 Bot tokeni Vercel\u2019da sozlangan (<code>TELEGRAM_BOT_TOKEN</code>).' +
                (st.envChannel ? ' Kanal: <b>' + st.envChannel + '</b> (<code>TELEGRAM_CHANNEL</code>).' : '');
            if (legacyToken) {
                // Eski token Firestore'da qolgan bo'lsa — endi kerak emas, o'chiramiz
                try {
                    await setDoc(doc(db, 'site-content', 'telegram-settings'), { botToken: null }, { merge: true });
                    el.innerHTML += '<br>\u{1F9F9} Eski token Firestore\u2019dan o\u2018chirildi.';
                } catch (e) { console.error(e); }
            }
        } else {
            el.style.background = '#fee2e2'; el.style.color = '#991b1b';
            el.innerHTML = '\u274c Bot tokeni hali Vercel\u2019da sozlanmagan. Vercel \u2192 Settings \u2192 Environment Variables \u2192 <code>TELEGRAM_BOT_TOKEN</code> qo\u2018shing va qayta deploy qiling.' +
                (legacyToken ? '<br>\u26A0\uFE0F Eski token hali Firestore\u2019da turibdi \u2014 Vercel\u2019ga ko\u2018chirgach u avtomatik o\u2018chiriladi.' : '');
        }
    } catch (e) {
        el.style.background = '#fef3c7'; el.style.color = '#92400e';
        el.textContent = 'Telegram holatini tekshirib bo\u2018lmadi: ' + e.message;
    }
}

async function loadTelegramSettings() {
    let legacyToken = null;
    try {
        const snap = await getDoc(doc(db, 'site-content', 'telegram-settings'));
        if (snap.exists()) {
            const data = snap.data();
            legacyToken = data.botToken || null;
            document.getElementById('telegram-chat-id').value = data.chatId || '';
            document.getElementById('telegram-bot-username').value = data.botUsername || '';
            document.getElementById('telegram-channel-username').value = data.channelUsername || '';
            // Ommaviy hujjatga (token YO'Q) bot/kanal username'larini ko'chirib qo'yamiz
            setDoc(doc(db, 'site-content', 'telegram-public'), { botUsername: data.botUsername || null, channelUsername: data.channelUsername || null }, { merge: true }).catch(() => {});
        }
    } catch (err) {
        console.error(err);
    }
    refreshTokenStatus(legacyToken);
}
loadTelegramSettings();

document.getElementById('telegram-save-btn')?.addEventListener('click', async () => {
    const chatId = document.getElementById('telegram-chat-id').value.trim() || null;
    const botUsername = document.getElementById('telegram-bot-username').value.trim().replace(/^@/, '') || null;
    const channelUsername = document.getElementById('telegram-channel-username').value.trim().replace(/^@/, '') || null;
    const btn = document.getElementById('telegram-save-btn');
    const statusEl = document.getElementById('telegram-status');
    btn.disabled = true;
    try {
        await setDoc(doc(db, 'site-content', 'telegram-settings'), { chatId, botUsername, channelUsername }, { merge: true });
        // Ommaviy hujjat: bot/kanal username'lari hammaga ko'rinadi
        await setDoc(doc(db, 'site-content', 'telegram-public'), { botUsername, channelUsername }, { merge: true });
        statusEl.textContent = 'Saqlandi!';
        statusEl.style.color = 'var(--green)';
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Xatolik yuz berdi.';
        statusEl.style.color = 'var(--red)';
    } finally {
        btn.disabled = false;
    }
});

async function notifyParticipantTelegram(uid, text) {
    if (!uid) return;
    try {
        const userSnap = await getDoc(doc(db, 'users', uid));
        const chatId = userSnap.exists() ? userSnap.data().telegramChatId : null;
        if (!chatId) return;
        await sendMessage(chatId, text);
    } catch (err) {
        console.error('Ishtirokchiga Telegram xabar yuborishda xatolik:', err);
    }
}

document.getElementById('telegram-sync-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('telegram-sync-btn');
    const statusEl = document.getElementById('telegram-sync-status');
    btn.disabled = true;
    statusEl.textContent = 'Tekshirilmoqda...';
    statusEl.style.color = 'var(--muted)';
    try {
        const settingsSnap = await getDoc(doc(db, 'site-content', 'telegram-settings'));
        const settings = settingsSnap.exists() ? settingsSnap.data() : {};
        const lastUpdateId = settings.lastUpdateId || 0;
        let updates;
        try {
            updates = await getUpdates(lastUpdateId + 1);
        } catch (e) {
            statusEl.textContent = /webhook/i.test(e.message)
                ? '\u274c Bu botda webhook yoqilgan (boshqa loyiha ishlatyapti), shu sabab yangi ulanishlarni tekshirib bo\u2018lmaydi. Ziyomap uchun alohida bot ishlating.'
                : 'Xatolik: ' + (e.message || 'noma\u2019lum xato');
            statusEl.style.color = 'var(--red)';
            return;
        }
        let linked = 0;
        let maxUpdateId = lastUpdateId;
        for (const upd of updates) {
            if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
            if (!upd.text || upd.chat_id == null) continue;
            const match = upd.text.match(/^\/start\s+(\S+)/);
            if (!match) continue;
            const uid = match[1];
            try {
                await updateDoc(doc(db, 'users', uid), { telegramChatId: upd.chat_id });
                linked++;
                // Foydalanuvchiga ulanish muvaffaqiyatli bo'lgani haqida darhol tasdiq xabari
                sendMessage(upd.chat_id, '\u2705 Ziyomap bildirishnomalari yoqildi! Endi test/suhbat vaqti, to\u2018lov holati va natijalar haqida shu yerga xabar keladi.').catch(() => {});
            } catch (err) {
                console.error('Foydalanuvchini ulashda xatolik:', uid, err);
            }
        }
        await setDoc(doc(db, 'site-content', 'telegram-settings'), { lastUpdateId: maxUpdateId }, { merge: true });
        statusEl.textContent = linked
            ? `${linked} ta yangi ishtirokchi Telegram\u2018ga ulandi!`
            : 'Yangi ulanish topilmadi.';
        statusEl.style.color = linked ? 'var(--green)' : 'var(--muted)';
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Xatolik yuz berdi.';
        statusEl.style.color = 'var(--red)';
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('telegram-test-btn')?.addEventListener('click', async () => {
    const chatId = document.getElementById('telegram-chat-id').value.trim();
    const statusEl = document.getElementById('telegram-status');
    if (!chatId) {
        statusEl.textContent = 'Avval Chat ID kiritib, saqlang.';
        statusEl.style.color = 'var(--red)';
        return;
    }
    statusEl.textContent = 'Yuborilmoqda...';
    statusEl.style.color = 'var(--muted)';
    try {
        await sendMessage(chatId, '\u2705 Ziyomap: test xabari muvaffaqiyatli yetib bordi!');
        statusEl.textContent = 'Test xabari yuborildi! Telegram\u2018ni tekshiring.';
        statusEl.style.color = 'var(--green)';
    } catch (err) {
        const desc = err.message || '';
        let friendly = 'Xatolik: ' + (desc || 'noma\u2019lum xato');
        if (desc === 'CHAT_ID_IS_BOT') {
            friendly = '\u274c Chat ID bot tokenidagi raqam bilan bir xil chiqdi \u2014 bu botning o\u2018z ID\u2018si, sizniki emas. Yuqoridagi ko\u2018rsatmaga qarab @userinfobot orqali o\u2018zingizning shaxsiy Chat ID\u2018ingizni oling.';
        } else if (/TELEGRAM_BOT_TOKEN/.test(desc)) {
            friendly = '\u274c ' + desc;
        } else if (/forbidden|chat not found|bot was blocked/i.test(desc)) {
            friendly = '\u274c Chat ID noto\u2018g\u2018ri yoki bot hali sizdan xabar olmagan. Avval botga o\u2018zingiz Telegram\u2018da "salom" deb yozing, so\u2018ng @userinfobot orqali olingan (bot tokenidagi raqamdan FARQLI) Chat ID\u2018ni qayta tekshirib kiriting.';
        } else if (/unauthorized|not found/i.test(desc)) {
            friendly = '\u274c Bot tokeni noto\u2018g\u2018ri ko\u2018rinadi \u2014 Vercel\u2019dagi TELEGRAM_BOT_TOKEN ni @BotFather bergan tokenga to\u2018liq, xatosiz moslang va qayta deploy qiling.';
        }
        statusEl.textContent = friendly;
        statusEl.style.color = 'var(--red)';
    }
});

/* ── TESTLAR ── */
function parseQuestions(raw) {
    const blocks = raw
        .split(/^---$/m)
        .map((b) => b.trim())
        .filter(Boolean);
    const questions = [];
    blocks.forEach((block, idx) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        if (lines.length < 2) return;
        const text = lines[0];
        let imageUrl = null;
        let difficulty = "o'rta";
        let isOpen = false;
        const options = [];
        let answerLineRaw = null;
        lines.slice(1).forEach((line) => {
            const imgMatch = line.match(/^Rasm:\s*(\S+)/i);
            if (imgMatch) {
                imageUrl = imgMatch[1].trim();
                return;
            }
            const typeMatch = line.match(/^Turi:\s*(ochiq|yopiq)/i);
            if (typeMatch) {
                isOpen = typeMatch[1].toLowerCase() === 'ochiq';
                return;
            }
            const diffMatch = line.match(/^Daraja:\s*(oson|o'rta|o\u2018rta|orta|qiyin)/i);
            if (diffMatch) {
                let d = diffMatch[1].toLowerCase().replace('o\u2018rta', "o'rta").replace('orta', "o'rta");
                difficulty = d;
                return;
            }
            const optMatch = line.match(/^([A-D])\)\s*(.+)$/i);
            if (optMatch) {
                options.push(optMatch[2].trim());
                return;
            }
            const ansMatch = line.match(/^Javob:\s*(.+)$/i);
            if (ansMatch) {
                answerLineRaw = ansMatch[1].trim();
            }
        });

        if (!text) return;
        if (isOpen) {
            const q = { id: 'q' + idx, text, type: 'open', difficulty };
            if (imageUrl) q.imageUrl = imageUrl;
            if (answerLineRaw) q.expectedAnswer = answerLineRaw;
            questions.push(q);
        } else if (options.length === 4 && answerLineRaw && /^[A-D]\b/i.test(answerLineRaw)) {
            const correctIndex = 'ABCD'.indexOf(answerLineRaw[0].toUpperCase());
            const q = { id: 'q' + idx, text, type: 'mc', options, correctIndex, difficulty };
            if (imageUrl) q.imageUrl = imageUrl;
            questions.push(q);
        }
    });
    return questions;
}

// Saqlangan savollar tuzilmasidan tahrirlash uchun matn qayta tiklanadi
function questionsToRaw(questions) {
    return questions
        .map((q) => {
            const lines = [q.text];
            if (q.imageUrl) lines.push(`Rasm: ${q.imageUrl}`);
            if (q.difficulty && q.difficulty !== "o'rta") lines.push(`Daraja: ${q.difficulty}`);
            if (q.type === 'open') {
                lines.push('Turi: ochiq');
                if (q.expectedAnswer) lines.push(`Javob: ${q.expectedAnswer}`);
            } else {
                q.options.forEach((opt, i) => lines.push(`${'ABCD'[i]}) ${opt}`));
                lines.push(`Javob: ${'ABCD'[q.correctIndex] || 'A'}`);
            }
            return lines.join('\n');
        })
        .join('\n---\n');
}

// Formadagi 3 ta qiyinlik darajasi input'idan { oson, o'rta, qiyin } ballar ob'ektini o'qiydi
function readPointsByDifficulty() {
    return {
        oson: parseFloat(document.getElementById('t-points-easy')?.value) || 1,
        "o'rta": parseFloat(document.getElementById('t-points-medium')?.value) || 1,
        qiyin: parseFloat(document.getElementById('t-points-hard')?.value) || 1,
    };
}

function updatePointsPreview() {
    const previewEl = document.getElementById('t-points-preview');
    if (!previewEl) return;
    const raw = document.getElementById('t-questions').value;
    const pointsByDifficulty = readPointsByDifficulty();
    const openMax = parseFloat(document.getElementById('t-open-max-points').value) || 5;
    const mcPerAttemptRaw = document.getElementById('t-mc-per-attempt').value.trim();
    const openPerAttemptRaw = document.getElementById('t-open-per-attempt').value.trim();
    const questions = parseQuestions(raw);
    if (!questions.length) {
        previewEl.textContent = '';
        return;
    }
    const mcQuestions = questions.filter((q) => q.type !== 'open');
    const openTotal = questions.filter((q) => q.type === 'open').length;
    const mcTotal = mcQuestions.length;
    const mcServed = mcPerAttemptRaw ? Math.min(parseInt(mcPerAttemptRaw, 10), mcTotal) : mcTotal;
    const openServed = openPerAttemptRaw ? Math.min(parseInt(openPerAttemptRaw, 10), openTotal) : openTotal;
    const bits = [];
    if (mcTotal) {
        // Har bir daraja bo'yicha savollar soni va shu darajadagi savol ulushi asosida
        // xizmat qilinadigan (served) savollar taxminiy taqsimlanadi — buildBalancedSelection bilan bir xil mantiq.
        const tiers = ['oson', "o'rta", 'qiyin'];
        const counts = {};
        tiers.forEach((t) => { counts[t] = mcQuestions.filter((q) => (q.difficulty || "o'rta") === t).length; });
        const tierBits = [];
        let maxTotal = 0;
        tiers.forEach((t) => {
            if (!counts[t]) return;
            const servedInTier = mcTotal ? Math.round((counts[t] / mcTotal) * mcServed) : 0;
            maxTotal += servedInTier * pointsByDifficulty[t];
            tierBits.push(`${t}: ${counts[t]} ta \u00d7 ${pointsByDifficulty[t]} ball`);
        });
        bits.push(`${mcServed} ta yopiq savol beriladi (bazada ${mcTotal} ta: ${tierBits.join(', ')}) \u2248 maksimal ${maxTotal.toFixed(1).replace(/\.0$/, '')} ball`);
    }
    if (openTotal) bits.push(`${openServed} ta ochiq savol beriladi (bazada ${openTotal} ta) \u00d7 max ${openMax} ball = maksimal ${(openServed * openMax).toFixed(1).replace(/\.0$/, '')} ball`);
    previewEl.textContent = bits.join(' \u00b7 ');
}
document.getElementById('t-questions')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-points-easy')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-points-medium')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-points-hard')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-open-max-points')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-mc-per-attempt')?.addEventListener('input', updatePointsPreview);
document.getElementById('t-open-per-attempt')?.addEventListener('input', updatePointsPreview);

function resetTestForm() {
    document.getElementById('t-edit-id').value = '';
    document.getElementById('t-title').value = '';
    document.getElementById('t-questions').value = '';
    document.getElementById('t-time-limit').value = '20';
    document.getElementById('t-mc-per-attempt').value = '';
    document.getElementById('t-open-per-attempt').value = '';
    document.getElementById('t-points-easy').value = '1';
    document.getElementById('t-points-medium').value = '1';
    document.getElementById('t-points-hard').value = '1';
    document.getElementById('t-open-max-points').value = '5';
    document.getElementById('t-max-tab-switches').value = '1';
    document.getElementById('t-points-preview').textContent = '';
    document.getElementById('t-create-btn').innerHTML = '<i class="fas fa-check"></i> Testni yaratish va e\u2018lon qilish';
    document.getElementById('t-cancel-edit-btn').style.display = 'none';
}

document.getElementById('t-cancel-edit-btn')?.addEventListener('click', resetTestForm);

/* ── SUHBAT BILETLARI ── */
function parseTickets(raw) {
    const blocks = raw
        .split(/^---$/m)
        .map((b) => b.trim())
        .filter(Boolean);
    return blocks
        .map((block, idx) => {
            const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
            if (!lines.length) return null;
            let number = idx + 1;
            let startIdx = 0;
            const headerMatch = lines[0].match(/^Bilet\s*(\d+)/i);
            if (headerMatch) {
                number = parseInt(headerMatch[1], 10);
                startIdx = 1;
            }
            const questions = lines
                .slice(startIdx)
                .map((l) => l.replace(/^\d+[.)]\s*/, '').trim())
                .filter(Boolean);
            return questions.length ? { number, questions, enabled: true } : null;
        })
        .filter(Boolean);
}

// Saqlangan biletlar tuzilmasidan tahrirlash uchun matn qayta tiklanadi
function ticketsToRaw(tickets) {
    return tickets
        .map((t) => [`Bilet ${t.number}`, ...t.questions].join('\n'))
        .join('\n---\n');
}

document.getElementById('ticket-save-btn')?.addEventListener('click', async () => {
    const contestId = document.getElementById('ticket-contest-select').value;
    const raw = document.getElementById('ticket-questions').value;
    const statusEl = document.getElementById('ticket-save-status');
    if (!contestId) {
        setStatus('Tanlovni tanlang.', 'error');
        return;
    }
    const tickets = parseTickets(raw);
    if (!tickets.length) {
        statusEl.textContent = 'Biletlar formatida xatolik bor. Namunani tekshiring.';
        statusEl.style.color = 'var(--red)';
        return;
    }
    const btn = document.getElementById('ticket-save-btn');
    btn.disabled = true;
    try {
        await setDoc(doc(db, 'interview-tickets', contestId), { tickets, updatedAt: serverTimestamp() });
        statusEl.textContent = `${tickets.length} ta bilet saqlandi.`;
        statusEl.style.color = 'var(--green)';
        document.getElementById('ticket-questions').value = '';
        loadTickets(contestId);
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Xatolik yuz berdi.';
        statusEl.style.color = 'var(--red)';
    } finally {
        btn.disabled = false;
    }
});

async function loadTickets(contestId) {
    const listEl = document.getElementById('ticketsList');
    if (!listEl) return;
    if (!contestId) {
        listEl.innerHTML = '<div class="empty">Tanlov tanlanmagan.</div>';
        return;
    }
    listEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
    try {
        const snap = await getDoc(doc(db, 'interview-tickets', contestId));
        if (!snap.exists() || !snap.data().tickets?.length) {
            listEl.innerHTML = '<div class="empty">Bu tanlov uchun hali bilet yuklanmagan.</div>';
            return;
        }
        const tickets = snap.data().tickets;
        listEl.innerHTML = tickets
            .map((t) => {
                const enabled = t.enabled !== false;
                return `<div class="admin-row"><span><b>Bilet ${escapeHtml(t.number)}</b> — ${t.questions.length} ta savol
                    <span class="badge ${enabled ? 'open' : 'closed'}" style="margin-left:6px">${enabled ? 'YOQILGAN' : 'YOPIQ'}</span></span>
                    <span style="display:flex;gap:8px">
                        <button class="btn ${enabled ? 'btn-red' : 'btn-green'}" data-toggle-ticket="${t.number}" title="${enabled ? 'Yopish' : 'Yoqish'}"><i class="fas ${enabled ? 'fa-lock' : 'fa-unlock'}"></i></button>
                        <button class="btn btn-primary" data-edit-ticket="${t.number}" title="Tahrirlash"><i class="fas fa-pen"></i></button>
                        <button class="btn btn-red" data-del-ticket="${t.number}" title="O'chirish"><i class="fas fa-trash"></i></button>
                    </span></div>`;
            })
            .join('');

        listEl.querySelectorAll('[data-toggle-ticket]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const updated = tickets.map((t) =>
                    String(t.number) === btn.dataset.toggleTicket ? { ...t, enabled: t.enabled === false } : t
                );
                await setDoc(doc(db, 'interview-tickets', contestId), { tickets: updated, updatedAt: serverTimestamp() });
                loadTickets(contestId);
            });
        });
        listEl.querySelectorAll('[data-edit-ticket]').forEach((btn) => {
            btn.addEventListener('click', () => {
                // Tahrirlash uchun BARCHA biletlarni matn maydoniga yuklaymiz — kerakli o'zgarishni
                // kiritib, "Biletlarni saqlash" tugmasi bilan qayta saqlash butun to'plamni yangilaydi.
                document.getElementById('ticket-questions').value = ticketsToRaw(tickets);
                document.getElementById('ticket-questions').scrollIntoView({ behavior: 'smooth', block: 'center' });
                document.getElementById('ticket-save-status').textContent = 'Kerakli biletni tahrirlab, "Biletlarni saqlash" tugmasini bosing (butun to\u2018plam qayta saqlanadi).';
                document.getElementById('ticket-save-status').style.color = 'var(--primary)';
            });
        });
        listEl.querySelectorAll('[data-del-ticket]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('Bu biletni o\u2018chirmoqchimisiz?')) return;
                const remaining = tickets.filter((t) => String(t.number) !== btn.dataset.delTicket);
                await setDoc(doc(db, 'interview-tickets', contestId), { tickets: remaining, updatedAt: serverTimestamp() });
                loadTickets(contestId);
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

document.getElementById('ticket-contest-select')?.addEventListener('change', (e) => {
    document.getElementById('ticket-questions').value = '';
    document.getElementById('ticket-save-status').textContent = '';
    loadTickets(e.target.value);
});

/* ── TAYYOR FAYLDAN BILETLARNI YUKLASH (.txt / .docx) ── */
document.getElementById('ticket-questions-file')?.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    const statusEl = document.getElementById('ticket-questions-file-status');
    const textarea = document.getElementById('ticket-questions');
    if (!file) return;
    statusEl.textContent = 'O\u2018qilmoqda...';
    statusEl.style.color = 'var(--muted)';
    try {
        let text = '';
        if (file.name.toLowerCase().endsWith('.docx')) {
            if (!window.mammoth) throw new Error('Fayl o\u2018qish kutubxonasi yuklanmadi. Internetga ulanishni tekshiring.');
            const arrayBuffer = await file.arrayBuffer();
            const result = await window.mammoth.extractRawText({ arrayBuffer });
            text = result.value;
        } else {
            text = await file.text();
        }
        const existing = textarea.value.trim();
        textarea.value = existing ? `${existing}\n---\n${text.trim()}` : text.trim();
        const parsed = parseTickets(textarea.value);
        statusEl.textContent = `Fayldan o\u2018qildi. Hozircha jami ${parsed.length} ta to\u2018g\u2018ri formatdagi bilet aniqlandi \u2014 pastdagi matnni tekshirib chiqing.`;
        statusEl.style.color = parsed.length ? 'var(--green)' : 'var(--red)';
        document.getElementById('ticket-questions-file').value = '';
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Faylni o\u2018qishda xatolik: ' + err.message;
        statusEl.style.color = 'var(--red)';
    }
});
document.getElementById('t-questions-file')?.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    const statusEl = document.getElementById('t-questions-file-status');
    const textarea = document.getElementById('t-questions');
    if (!file) return;
    statusEl.textContent = 'O\u2018qilmoqda...';
    statusEl.style.color = 'var(--muted)';
    try {
        let text = '';
        if (file.name.toLowerCase().endsWith('.docx')) {
            if (!window.mammoth) throw new Error('Fayl o\u2018qish kutubxonasi yuklanmadi. Internetga ulanishni tekshiring.');
            const arrayBuffer = await file.arrayBuffer();
            const result = await window.mammoth.extractRawText({ arrayBuffer });
            text = result.value;
        } else {
            text = await file.text();
        }
        const existing = textarea.value.trim();
        textarea.value = existing ? `${existing}\n---\n${text.trim()}` : text.trim();
        const parsed = parseQuestions(textarea.value);
        updatePointsPreview();
        statusEl.textContent = `Fayldan o\u2018qildi. Hozircha jami ${parsed.length} ta to\u2018g\u2018ri formatdagi savol aniqlandi \u2014 pastdagi matnni tekshirib chiqing.`;
        statusEl.style.color = parsed.length ? 'var(--green)' : 'var(--red)';
        document.getElementById('t-questions-file').value = '';
    } catch (err) {
        console.error(err);
        statusEl.textContent = 'Faylni o\u2018qishda xatolik: ' + err.message;
        statusEl.style.color = 'var(--red)';
    }
});

document.getElementById('t-download-questions-btn')?.addEventListener('click', () => {
    const text = document.getElementById('t-questions').value;
    if (!text.trim()) {
        setStatus('Yuklab olish uchun avval savollar kiriting yoki mavjud testni tahrirlashni oching.', 'error');
        return;
    }
    const titleRaw = document.getElementById('t-title').value.trim() || 'savollar';
    const safeTitle = titleRaw.replace(/[^a-zA-Z0-9\u0400-\u04FF\u0080-\u024F\-_ ]/g, '').trim() || 'savollar';
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
});

/* ── SAVOL RASMINI FAYLDAN YUKLASH ── */
document.getElementById('t-image-upload')?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const statusEl = document.getElementById('t-image-upload-status');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        statusEl.textContent = 'Faqat rasm fayllarini yuklash mumkin.';
        statusEl.style.color = 'var(--red)';
        return;
    }
    statusEl.textContent = 'Yuklanmoqda va siqilmoqda...';
    statusEl.style.color = 'var(--muted)';

    const img = new Image();
    const reader = new FileReader();
    reader.onload = () => {
        img.onload = () => {
            // Firestore hujjat hajmi cheklangani uchun rasmni kichraytirib, siqib olamiz
            const maxWidth = 700;
            const scale = Math.min(1, maxWidth / img.width);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
            const sizeKb = Math.round((dataUrl.length * 0.75) / 1024);

            const textarea = document.getElementById('t-questions');
            const start = textarea.selectionStart ?? textarea.value.length;
            const end = textarea.selectionEnd ?? textarea.value.length;
            const line = `Rasm: ${dataUrl}\n`;
            textarea.value = textarea.value.slice(0, start) + line + textarea.value.slice(end);
            textarea.selectionStart = textarea.selectionEnd = start + line.length;

            statusEl.textContent = `Rasm qo\u2018shildi (\u2248${sizeKb} KB). Kursor qo\u2018yilgan joyga "Rasm:" qatori yozildi \u2014 uni savol matnidan keyin, variantlardan oldin joylashganiga ishonch hosil qiling.`;
            statusEl.style.color = 'var(--green)';
            if (sizeKb > 250) {
                statusEl.textContent += ' Diqqat: rasm biroz katta, juda ko\u2018p rasmli savol bir testda hujjat hajmi chegarasiga tegishi mumkin \u2014 iloji boricha kichikroq/aniqroq rasm tanlang.';
                statusEl.style.color = 'var(--orange)';
            }
            document.getElementById('t-image-upload').value = '';
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
});

document.getElementById('t-create-btn')?.addEventListener('click', async () => {
    const editId = document.getElementById('t-edit-id').value;
    const contestId = document.getElementById('t-contest-select').value;
    const title = document.getElementById('t-title').value.trim();
    const timeLimitMinutes = parseInt(document.getElementById('t-time-limit').value, 10) || 20;
    const mcPerAttemptRaw = document.getElementById('t-mc-per-attempt').value.trim();
    const openPerAttemptRaw = document.getElementById('t-open-per-attempt').value.trim();
    const pointsByDifficulty = readPointsByDifficulty();
    const openMaxPointsPerQuestion = parseFloat(document.getElementById('t-open-max-points').value) || 5;
    const maxTabSwitches = parseInt(document.getElementById('t-max-tab-switches').value, 10) || 1;
    const rawQuestions = document.getElementById('t-questions').value;

    if (!contestId) {
        setStatus('Tanlovni tanlang.', 'error');
        return;
    }
    if (!title) {
        setStatus('Test nomini kiriting.', 'error');
        return;
    }
    const questions = parseQuestions(rawQuestions);
    if (!questions.length) {
        setStatus('Savollar formatida xatolik bor. Namunani tekshiring.', 'error');
        return;
    }
    const mcQuestionsPerAttempt = mcPerAttemptRaw ? Math.max(1, parseInt(mcPerAttemptRaw, 10)) : null;
    const openQuestionsPerAttempt = openPerAttemptRaw ? Math.max(1, parseInt(openPerAttemptRaw, 10)) : null;

    const btn = document.getElementById('t-create-btn');
    btn.disabled = true;
    try {
        // Testlar tanlov ID'si bo'yicha saqlanadi (bir tanlov — bitta savollar bazasi),
        // lekin har bir ishtirokchiga shu bazadan tasodifiy tanlangan savollar beriladi.
        const testDocId = editId || contestId;
        const mcN = questions.filter((q) => q.type !== 'open').length;
        const openN = questions.length - mcN;
        // 1) Savollar va TO'G'RI JAVOBLAR — himoyalangan hujjatga (faqat admin va server o'qiydi)
        await setDoc(doc(db, 'tests-private', testDocId), { questions, updatedAt: serverTimestamp() });
        // 2) Ommaviy meta — savollarsiz
        await setDoc(doc(db, 'tests', testDocId), {
            contestId,
            title,
            timeLimitMinutes,
            mcQuestionsPerAttempt,
            openQuestionsPerAttempt,
            pointsByDifficulty,
            pointsPerCorrect: pointsByDifficulty["o'rta"], // eski kod/hisobotlar uchun orqaga moslik
            openMaxPointsPerQuestion,
            maxTabSwitches,
            questions: deleteField(), // eski (ochiq) nusxa qolgan bo'lsa — o'chiriladi
            questionCount: questions.length,
            mcCount: mcN,
            openCount: openN,
            secure: true,
            published: true,
            createdAt: serverTimestamp(),
        }, { merge: true });
        setStatus(editId ? 'Test yangilandi!' : `Test yaratildi! ${questions.length} ta savol qo\u2018shildi.`, 'success');
        resetTestForm();
        loadTests();
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

let testsCache = {};

async function loadTests() {
    const listEl = document.getElementById('testsList');
    try {
        const snap = await getDocs(collection(db, 'tests'));
        if (snap.empty) {
            listEl.innerHTML = '<div class="empty">Hali test yaratilmagan.</div>';
            testsCache = {};
            return;
        }
        testsCache = {};
        const legacyIds = [];
        let html = '';
        snap.forEach((d) => {
            const t = d.data();
            testsCache[d.id] = t;
            const legacy = Array.isArray(t.questions); // javoblar hali ochiq (eski format)
            if (legacy) legacyIds.push(d.id);
            const mcCount = t.mcCount ?? (t.questions || []).filter((q) => q.type !== 'open').length;
            const openCount = t.openCount ?? (t.questions || []).filter((q) => q.type === 'open').length;
            const totalQ = t.questionCount ?? (t.questions || []).length;
            const perAttemptBits = [];
            if (mcCount) perAttemptBits.push(t.mcQuestionsPerAttempt ? `${t.mcQuestionsPerAttempt} ta yopiq beriladi` : 'barcha yopiq beriladi');
            if (openCount) perAttemptBits.push(t.openQuestionsPerAttempt ? `${t.openQuestionsPerAttempt} ta ochiq beriladi` : 'barcha ochiq beriladi');
            const pointsInfo = [];
            if (mcCount) {
                const pbd = t.pointsByDifficulty;
                pointsInfo.push(pbd
                    ? `yopiq: oson ${pbd.oson ?? 1} / o'rta ${pbd["o'rta"] ?? 1} / qiyin ${pbd.qiyin ?? 1} ball`
                    : `yopiq: ${t.pointsPerCorrect || 1} ball/savol`);
            }
            if (openCount) pointsInfo.push(`ochiq: max ${t.openMaxPointsPerQuestion || 5} ball/savol`);
            html += `<div class="admin-row"><span><b>${escapeHtml(t.title)}</b> — ${totalQ} ta savol${legacy ? ' \u26A0\uFE0F javoblar ochiq' : ' \u{1F512}'} (${escapeHtml(perAttemptBits.join(', '))}), ${t.timeLimitMinutes} daqiqa${pointsInfo.length ? ', ' + escapeHtml(pointsInfo.join(', ')) : ''}</span>
                <span style="display:flex;gap:8px">
                    <button class="btn btn-primary" data-edit-test="${d.id}" title="Tahrirlash"><i class="fas fa-pen"></i></button>
                    <button class="btn btn-red" data-del-test="${d.id}" title="O'chirish"><i class="fas fa-trash"></i></button>
                </span></div>`;
        });
        listEl.innerHTML = html;
        if (legacyIds.length) {
            const warn = document.createElement('div');
            warn.style.cssText = 'background:#fef3c7;color:#92400e;padding:12px 14px;border-radius:10px;margin-bottom:12px;font-size:0.85rem';
            warn.innerHTML = `\u26A0\uFE0F <b>${legacyIds.length} ta testda savollar va to\u2018g\u2018ri javoblar hali hammaga ochiq</b> (har kim ularni o\u2018qiy oladi). <button class="btn btn-primary" id="migrate-tests-btn" style="margin-left:8px;padding:6px 12px">Javoblarni himoyalash</button> <span id="migrate-tests-status"></span>`;
            listEl.prepend(warn);
            document.getElementById('migrate-tests-btn').addEventListener('click', async (ev) => {
                const btn = ev.currentTarget; const st = document.getElementById('migrate-tests-status');
                btn.disabled = true; st.textContent = 'Ko\u2018chirilmoqda...';
                try {
                    for (const id of legacyIds) {
                        const t = testsCache[id];
                        const qs = t.questions || [];
                        const mcN = qs.filter((q) => q.type !== 'open').length;
                        await setDoc(doc(db, 'tests-private', id), { questions: qs, updatedAt: serverTimestamp(), migratedAt: serverTimestamp() });
                        await updateDoc(doc(db, 'tests', id), { questions: deleteField(), questionCount: qs.length, mcCount: mcN, openCount: qs.length - mcN, secure: true });
                    }
                    st.textContent = `\u2705 ${legacyIds.length} ta test himoyalandi.`;
                    loadTests();
                } catch (err) {
                    console.error(err);
                    st.textContent = 'Xatolik: ' + (err.message || 'ko\u2018chirib bo\u2018lmadi');
                    btn.disabled = false;
                }
            });
        }
        listEl.querySelectorAll('[data-edit-test]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const t = testsCache[btn.dataset.editTest];
                if (!t) return;
                let questions = t.questions;
                if (!Array.isArray(questions)) {
                    try {
                        const ps = await getDoc(doc(db, 'tests-private', btn.dataset.editTest));
                        questions = ps.exists() ? ps.data().questions || [] : [];
                    } catch (err) {
                        console.error(err);
                        setStatus('Savollarni yuklab bo\u2018lmadi.', 'error');
                        return;
                    }
                }
                document.getElementById('t-edit-id').value = btn.dataset.editTest;
                document.getElementById('t-contest-select').value = t.contestId || btn.dataset.editTest;
                document.getElementById('t-title').value = t.title || '';
                document.getElementById('t-time-limit').value = t.timeLimitMinutes || 20;
                document.getElementById('t-mc-per-attempt').value = t.mcQuestionsPerAttempt || '';
                document.getElementById('t-open-per-attempt').value = t.openQuestionsPerAttempt || '';
                const pbd = t.pointsByDifficulty || {};
                const fallback = t.pointsPerCorrect || 1;
                document.getElementById('t-points-easy').value = pbd.oson ?? fallback;
                document.getElementById('t-points-medium').value = pbd["o'rta"] ?? fallback;
                document.getElementById('t-points-hard').value = pbd.qiyin ?? fallback;
                document.getElementById('t-open-max-points').value = t.openMaxPointsPerQuestion || 5;
                document.getElementById('t-max-tab-switches').value = t.maxTabSwitches || 1;
                document.getElementById('t-questions').value = questionsToRaw(questions || []);
                document.getElementById('t-create-btn').innerHTML = '<i class="fas fa-check"></i> O\u2018zgarishlarni saqlash';
                document.getElementById('t-cancel-edit-btn').style.display = '';
                document.getElementById('t-title').scrollIntoView({ behavior: 'smooth', block: 'center' });
                updatePointsPreview();
            });
        });
        listEl.querySelectorAll('[data-del-test]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('Bu testni o\u2018chirmoqchimisiz?')) return;
                await deleteDoc(doc(db, 'tests', btn.dataset.delTest));
                await deleteDoc(doc(db, 'tests-private', btn.dataset.delTest)).catch(() => {});
                loadTests();
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

let currentTestContestId = '';
let currentTestAttempts = [];

document.getElementById('tr-contest-select')?.addEventListener('change', async (e) => {
    const contestId = e.target.value;
    currentTestContestId = contestId;
    const tableEl = document.getElementById('testResultsTable');
    const syncBtn = document.getElementById('t-sync-scores-btn');
    if (!contestId) {
        tableEl.innerHTML = '<div class="empty">Yuqorida tanlov tanlang</div>';
        syncBtn.style.display = 'none';
        return;
    }
    tableEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
    syncBtn.style.display = 'none';
    try {
        const snap = await getDocs(query(collection(db, 'test-attempts'), where('contestId', '==', contestId)));
        if (snap.empty) {
            tableEl.innerHTML = '<div class="empty">Hali hech kim test topshirmagan.</div>';
            currentTestAttempts = [];
            return;
        }
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => (b.score || 0) - (a.score || 0));
        currentTestAttempts = list;
        syncBtn.style.display = '';

        let rows = '';
        list.forEach((a) => {
            const statusTxt = a.status === 'submitted' ? `${a.score}/${a.totalQuestions}` : 'Jarayonda...';
            rows += `<tr>
                <td>${escapeHtml(a.uid.slice(0, 8))}...</td>
                <td>${statusTxt}</td>
                <td>${a.tabSwitchCount || 0}</td>
                <td>${a.submittedAt ? new Date(a.submittedAt.toMillis()).toLocaleString('uz-UZ') : '\u2014'}</td>
            </tr>`;
        });
        tableEl.innerHTML = `<table>
            <thead><tr><th>Foydalanuvchi (UID)</th><th>Natija</th><th>Chetga chiqishlar</th><th>Topshirilgan vaqt</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>`;
    } catch (err) {
        console.error(err);
        tableEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
});

document.getElementById('t-sync-scores-btn')?.addEventListener('click', async () => {
    if (!currentTestAttempts.length || !currentTestContestId) return;
    if (!confirm('Test ballarini shu tanlovdagi ishtirokchilar ro\u2018yxatiga (Ball ustuniga) ko\u2018chirasizmi?')) return;

    const btn = document.getElementById('t-sync-scores-btn');
    btn.disabled = true;
    try {
        const batch = writeBatch(db);
        let count = 0;
        currentTestAttempts.forEach((a) => {
            if (a.status !== 'submitted') return;
            const regId = `${currentTestContestId}_${a.uid}`;
            const payload = { score: a.score };
            if (a.openScoreAuto !== null && a.openScoreAuto !== undefined) payload.openScore = a.openScoreAuto;
            batch.update(doc(db, 'registrations', regId), payload);
            count++;
        });
        await batch.commit();
        setStatus(`${count} ta ishtirokchining balli ko\u2018chirildi!`, 'success');
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi (ba\u2018zi ishtirokchilar ro\u2018yxatda topilmagan bo\u2018lishi mumkin).', 'error');
    } finally {
        btn.disabled = false;
    }
});

document.getElementById('meet-contest-select')?.addEventListener('change', async (e) => {
    const contestId = e.target.value;
    const input = document.getElementById('meet-link-input');
    const enabledInput = document.getElementById('meet-enabled-input');
    const questionsInput = document.getElementById('meet-questions-count');
    const maxScoreInput = document.getElementById('meet-max-score');
    const emailInput = document.getElementById('meet-responsible-email');
    input.value = '';
    enabledInput.checked = true;
    questionsInput.value = '';
    maxScoreInput.value = '';
    emailInput.value = '';
    if (!contestId) return;
    try {
        const snap = await getDoc(doc(db, 'contests', contestId));
        if (snap.exists()) {
            const c = snap.data();
            input.value = c.meetLink || '';
            enabledInput.checked = c.meetLinkEnabled !== false;
            questionsInput.value = c.interviewQuestionsCount || '';
            maxScoreInput.value = c.interviewMaxScore || '';
            emailInput.value = c.interviewResponsibleEmail || '';
        }
    } catch (err) {
        console.error(err);
    }
});

document.getElementById('meet-save-btn')?.addEventListener('click', async () => {
    const contestId = document.getElementById('meet-contest-select').value;
    const meetLink = document.getElementById('meet-link-input').value.trim();
    const meetLinkEnabled = document.getElementById('meet-enabled-input').checked;
    const interviewQuestionsCount = parseInt(document.getElementById('meet-questions-count').value, 10) || null;
    const interviewMaxScore = parseFloat(document.getElementById('meet-max-score').value) || null;
    const interviewResponsibleEmail = document.getElementById('meet-responsible-email').value.trim() || null;
    if (!contestId) {
        setStatus('Tanlovni tanlang.', 'error');
        return;
    }
    const btn = document.getElementById('meet-save-btn');
    btn.disabled = true;
    try {
        await updateDoc(doc(db, 'contests', contestId), { meetLink: meetLink || null, meetLinkEnabled, interviewQuestionsCount, interviewMaxScore, interviewResponsibleEmail });
        setStatus('Suhbat havolasi saqlandi!', 'success');
        loadMeetLinks();
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

async function loadMeetLinks() {
    const listEl = document.getElementById('meetLinksList');
    if (!listEl) return;
    listEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
    try {
        const snap = await getDocs(collection(db, 'contests'));
        let html = '';
        snap.forEach((d) => {
            const c = d.data();
            if (!c.meetLink) return;
            const enabled = c.meetLinkEnabled !== false;
            const meta = [];
            if (c.interviewQuestionsCount) meta.push(`${c.interviewQuestionsCount} ta savol`);
            if (c.interviewMaxScore) meta.push(`umumiy ${c.interviewMaxScore} ball`);
            html += `<div class="admin-row">
                <span><b>${escapeHtml(c.title)}</b><br><a href="${escapeHtml(c.meetLink)}" target="_blank" rel="noopener" style="font-size:0.8rem">${escapeHtml(c.meetLink)}</a>
                    <span class="badge ${enabled ? 'open' : 'closed'}" style="margin-left:6px">${enabled ? 'OCHIQ' : 'YOPIQ'}</span>
                    ${meta.length ? `<div style="color:var(--muted);font-size:0.75rem;margin-top:2px">${escapeHtml(meta.join(' \u00b7 '))}</div>` : ''}</span>
                <span style="display:flex;gap:8px">
                    <button class="btn ${enabled ? 'btn-red' : 'btn-green'}" data-toggle-meet="${d.id}" data-next="${!enabled}" title="${enabled ? 'Yopish' : 'Ochish'}"><i class="fas ${enabled ? 'fa-lock' : 'fa-unlock'}"></i></button>
                    <button class="btn btn-primary" data-edit-meet="${d.id}" title="Tahrirlash"><i class="fas fa-pen"></i></button>
                    <button class="btn btn-red" data-delete-meet="${d.id}" title="O'chirish"><i class="fas fa-trash"></i></button>
                </span>
            </div>`;
        });
        listEl.innerHTML = html || '<div class="empty">Hali birorta suhbat havolasi qo\u2018shilmagan.</div>';

        listEl.querySelectorAll('[data-toggle-meet]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const next = btn.dataset.next === 'true';
                await updateDoc(doc(db, 'contests', btn.dataset.toggleMeet), { meetLinkEnabled: next });
                loadMeetLinks();
            });
        });
        listEl.querySelectorAll('[data-edit-meet]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const select = document.getElementById('meet-contest-select');
                select.value = btn.dataset.editMeet;
                select.dispatchEvent(new Event('change'));
                select.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
        });
        listEl.querySelectorAll('[data-delete-meet]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('Bu suhbat havolasini o\u2018chirmoqchimisiz?')) return;
                await updateDoc(doc(db, 'contests', btn.dataset.deleteMeet), { meetLink: null, meetLinkEnabled: null });
                loadMeetLinks();
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ── ADMINLAR (faqat owner) ── */
document.getElementById('a-add-btn')?.addEventListener('click', async () => {
    const email = document.getElementById('a-email').value.trim().toLowerCase();
    if (!email || !email.includes('@')) {
        setStatus('To\u2018g\u2018ri email kiriting.', 'error');
        return;
    }
    const currentUser = window.ZiyomapUsage && ZiyomapUsage.getUser();
    const btn = document.getElementById('a-add-btn');
    btn.disabled = true;
    try {
        // Email orqali foydalanuvchining UID'ini topamiz (u avval saytga
        // kamida bir marta Google orqali kirgan bo'lishi kerak)
        const userSnap = await getDocs(query(collection(db, 'users'), where('email', '==', email)));
        if (userSnap.empty) {
            setStatus('Bu email bilan hech kim saytga kirmagan. Avval o\u2018sha odam saytga Google orqali kirsin, keyin qo\u2018shing.', 'error');
            btn.disabled = false;
            return;
        }
        const targetUid = userSnap.docs[0].id;

        await setDoc(doc(db, 'admins', targetUid), {
            email,
            addedAt: serverTimestamp(),
            addedBy: currentUser?.email || 'owner',
        });
        document.getElementById('a-email').value = '';
        setStatus('Admin qo\u2018shildi!', 'success');
        loadAdmins();
        loadStats();
    } catch (err) {
        console.error(err);
        setStatus('Xatolik yuz berdi.', 'error');
    } finally {
        btn.disabled = false;
    }
});

async function loadAdmins() {
    const listEl = document.getElementById('adminsList');
    try {
        const snap = await getDocs(collection(db, 'admins'));
        const currentUser = window.ZiyomapUsage && ZiyomapUsage.getUser();
        let html = `<div class="admin-row"><span><i class="fas fa-crown" style="color:#d97706"></i> ${escapeHtml(currentUser?.email || 'Siz')} (asosiy admin)</span></div>`;
        snap.forEach((d) => {
            const a = d.data();
            html += `<div class="admin-row"><span>${escapeHtml(a.email || d.id)}</span>
                <button class="btn btn-red" data-del-admin="${d.id}"><i class="fas fa-trash"></i></button></div>`;
        });
        listEl.innerHTML = html;
        listEl.querySelectorAll('[data-del-admin]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (!confirm('Bu admin olib tashlansinmi?')) return;
                await deleteDoc(doc(db, 'admins', btn.dataset.delAdmin));
                loadAdmins();
                loadStats();
            });
        });
    } catch (err) {
        console.error(err);
        listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
    }
}

/* ══════════════════════════════════════════════════════════════
   SERTIFIKAT KONSTRUKTORI
   Qo'lda diplom/sertifikat to'ldirish -> saytdagi haqiqiy dizaynda
   ko'rish -> saqlash (haqiqiy tekshirish QR'i faollashadi) ->
   chop etish/PDF yoki PPTX qilib yuklab olish.
   ══════════════════════════════════════════════════════════════ */
(function () {
    const CB_THEMES = {
        1: { label: 'I DARAJALI DIPLOM', bg: 'linear-gradient(160deg,#fffdf3 0%,#fdf3d0 55%,#faedb0 100%)', border: '#c99a1e', ring: '#f2c94c', text: '#7a5b0a', deep: '#8a6512', medal: '\u{1F947}', isWinner: true, rank: 1, kind: 'rank' },
        2: { label: 'II DARAJALI DIPLOM', bg: 'linear-gradient(160deg,#fbfcfe 0%,#e9edf3 55%,#dbe1ea 100%)', border: '#8b96a3', ring: '#c3cdd8', text: '#3f4a56', deep: '#526071', medal: '\u{1F948}', isWinner: true, rank: 2, kind: 'rank' },
        3: { label: 'III DARAJALI DIPLOM', bg: 'linear-gradient(160deg,#fdf5ec 0%,#f3ddc2 55%,#e8c69e 100%)', border: '#a5622a', ring: '#cb8a4f', text: '#6b3d17', deep: '#87491c', medal: '\u{1F949}', isWinner: true, rank: 3, kind: 'rank' },
        0: { label: 'SERTIFIKAT', bg: 'linear-gradient(160deg,#f0f7ff 0%,#dbeafe 55%,#c3ddfb 100%)', border: '#2563eb', ring: '#60a5fa', text: '#1e3a8a', deep: '#1e40af', medal: '\u{1F393}', isWinner: false, rank: null, kind: 'participation' },
        4: { label: "RAG'BATLANTIRISH DIPLOMI", bg: 'linear-gradient(160deg,#f0fdf4 0%,#dcfce7 55%,#bbf7d0 100%)', border: '#16a34a', ring: '#4ade80', text: '#14532d', deep: '#166534', medal: '\u{1F396}\u{FE0F}', kind: 'encourage' },
        5: { label: 'TASHAKURNOMA', bg: 'linear-gradient(160deg,#f5f3ff 0%,#ede9fe 55%,#ddd6fe 100%)', border: '#7c3aed', ring: '#a78bfa', text: '#4c1d95', deep: '#5b21b6', medal: '💜', kind: 'thanks' },
    };
    const CB_RANK_WORD = { 1: "1-o'rin", 2: "2-o'rin", 3: "3-o'rin" };

    function cbEsc(str) {
        const d = document.createElement('div');
        d.textContent = str == null ? '' : String(str);
        return d.innerHTML;
    }

    function cbFmtDate(dateStr) {
        if (!dateStr) return '';
        const parts = dateStr.split('-');
        if (parts.length !== 3) return dateStr;
        const [y, m, d] = parts;
        const months = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
        const mi = parseInt(m, 10) - 1;
        return `${parseInt(d, 10)}-${months[mi] || m}, ${y}-yil`;
    }

    function cbGenCertNumber() {
        const rnd = Math.random().toString(36).slice(2, 10).toUpperCase();
        return `ZM-M${rnd}-${new Date().getFullYear()}`;
    }

    function cbCollectData() {
        const type = document.querySelector('#cb-type-btns .active')?.dataset.cbType || '1';
        return {
            type,
            fullName: document.getElementById('cb-fullname').value.trim(),
            contestTitle: document.getElementById('cb-contest').value.trim(),
            score: document.getElementById('cb-score').value.trim(),
            reason: document.getElementById('cb-reason').value.trim(),
            parentName: document.getElementById('cb-parent-name').value.trim(),
            childName: document.getElementById('cb-child-name').value.trim(),
            thanksText: document.getElementById('cb-thanks-text').value.trim(),
            dateStr: document.getElementById('cb-date').value,
            signer: document.getElementById('cb-signer').value.trim(),
            certNumber: document.getElementById('cb-certnum').value.trim(),
            stampStyle: cbStampStyle,
        };
    }

    function cbDefaultThanksText(parentName, childName) {
        const child = childName || '[ Farzand ismi ]';
        return `Hurmatli ${parentName || '[ Ota-ona F.I.Sh. ]'}!

Farzandingiz ${child}ning ta'lim jarayonidagi faolligi, mas'uliyatliligi va ko'rsatgan yuqori natijalari uchun Sizga chin qalbdan minnatdorchilik bildiramiz. Farzandingizga bo'lgan e'tibor, g'amxo'rlik va qo'llab-quvvatlashingiz uning har bir muvaffaqiyatida muhim o'rin tutadi.

Kelajakda ham hamkorligimiz davom etishiga umid qilamiz. Hamkorligingiz uchun tashakkur!`;
    }

    // Saytdagi haqiqiy sertifikat dizayniga to'liq mos HTML hujjat quradi.
    function cbBuildCertHtml(data, autoprint) {
        const theme = CB_THEMES[data.type];
        const origin = window.location.origin;
        const logoUrl = `${origin}/images/nav-icon.png`;
        const rightLogoUrl = `${origin}/images/cert-icon-right.png`;
        const svgLogoUrl = `${origin}/images/logo-full.png`;
        const ziyomapMarkUrl = `${origin}/images/cert-logo-ziyomap-mark.png`;
        const verifyUrl = `${origin}/tasdiqlash.html?id=${encodeURIComponent(data.certNumber || '')}`;
        const fullName = data.fullName || '[ Ishtirokchining F.I.Sh. ]';
        const contestTitle = data.contestTitle || '[ Tanlov nomi ]';
        const dateText = data.dateText || cbFmtDate(data.dateStr) || '[ Sana ]';
        const signerName = data.signer || 'Ziyomap';
        // Universal pechat (js/cert-stamp.js) — rangi hujjat mavzusiga moslashadi
        const stampOk = !!window.ZiyomapStamp;
        const stampHtml = stampOk ? window.ZiyomapStamp.html({ color: theme.deep, year: window.ZiyomapStamp.yearFrom(data.dateText || data.dateStr), style: data.stampStyle }) : '';
        const stampCss = stampOk ? window.ZiyomapStamp.css : '';
        // Qo'shimcha logotiplar (4 ta asosiy logo yoniga)
        const extraLogos = (cbExtraLogos || []).filter((l) => l && l.enabled !== false && l.dataUrl).slice(0, 2);
        const extraLogosHtml = extraLogos.map((l) => `
                    <div class="cert-logo-block-wide">
                        <img src="${l.dataUrl}" class="cert-extra-logo" alt="">
                        ${l.caption ? `<span class="cert-logo-caption">${cbEsc(l.caption)}</span>` : ''}
                    </div>`).join('');
        const extraLogosCss = extraLogos.length
            ? '.cert-extra-logo{height:50px;width:auto;max-width:80px;object-fit:contain;display:block}'
            : '';

        let displayName, mainText, scoreLine;
        if (theme.kind === 'thanks') {
            displayName = data.parentName || '[ Ota-ona F.I.Sh. ]';
            const thanksBody = data.thanksText || cbDefaultThanksText(data.parentName, data.childName);
            mainText = cbEsc(thanksBody).replace(/\n/g, '<br>');
            scoreLine = '';
        } else if (theme.kind === 'encourage') {
            displayName = fullName;
            const reasonText = data.reason ? cbEsc(data.reason) : "faol ishtiroki va yuqori natijalari";
            mainText = data.contestTitle
                ? `<b>${cbEsc(contestTitle)}</b> doirasida ${reasonText}<br>uchun taqdirlanadi`
                : `${reasonText}<br>uchun taqdirlanadi`;
            scoreLine = data.score
                ? `<div class="cert-score">Umumiy natija: <b>${cbEsc(data.score)} ball</b></div>`
                : '';
        } else if (theme.kind === 'rank') {
            displayName = fullName;
            mainText = `<b>${cbEsc(contestTitle)}</b> tanlovida<br><span class="cert-rank">${cbEsc(CB_RANK_WORD[theme.rank])}</span>ni egallagani uchun taqdim etiladi`;
            scoreLine = data.score
                ? `<div class="cert-score">Umumiy natija: <b>${cbEsc(data.score)} ball</b></div>`
                : '';
        } else {
            displayName = fullName;
            mainText = `<b>${cbEsc(contestTitle)}</b> tanlovida faol ishtirok etganligi uchun taqdim etiladi`;
            scoreLine = data.score
                ? `<div class="cert-score">Umumiy natija: <b>${cbEsc(data.score)} ball</b></div>`
                : '';
        }

        return `<!DOCTYPE html><html lang="uz"><head><meta charset="UTF-8"><title>${cbEsc(theme.label)}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700;800&family=Montserrat:wght@400;500;600;700&display=swap" rel="stylesheet">
        <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"><\/script>
        <style>
            @page { size: A4 landscape; margin: 0; }
            *{box-sizing:border-box}
            @media print{html,body{height:auto}.cert-outer{break-inside:avoid;page-break-inside:avoid}}
            body{font-family:'Montserrat',sans-serif;margin:0;padding:36px;background:#e7e2d8;color:${theme.text}}
            .cert-outer{position:relative;overflow:hidden;border:3px solid ${theme.border};border-radius:10px;background:${theme.bg};min-height:560px;padding:6px}
            .cert-inner{position:relative;height:100%;border:2px solid ${theme.ring};border-radius:6px;padding:40px 60px 30px;text-align:center;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:540px}
            .cert-watermark{position:absolute;top:50%;left:50%;width:340px;height:340px;transform:translate(-50%,-50%);opacity:0.14;pointer-events:none;background-image:url('${logoUrl}');background-size:contain;background-repeat:no-repeat;background-position:center}
            .cert-corner{position:absolute;width:40px;height:40px;border:3px solid ${theme.border};opacity:0.65}
            .cc-tl{top:14px;left:14px;border-right:none;border-bottom:none;border-top-left-radius:6px}
            .cc-tr{top:14px;right:14px;border-left:none;border-bottom:none;border-top-right-radius:6px}
            .cc-bl{bottom:14px;left:14px;border-right:none;border-top:none;border-bottom-left-radius:6px}
            .cc-br{bottom:14px;right:14px;border-left:none;border-top:none;border-bottom-right-radius:6px}
            .cert-logo-outer{position:absolute;top:20px;left:24px;max-width:46%;display:flex;flex-direction:column;gap:10px}
            .cert-logo-row{display:flex;flex-wrap:nowrap;align-items:flex-start;gap:14px 16px}
            .cert-logo-pair{display:flex;align-items:flex-start;gap:6px;flex-shrink:0}
            .cert-logo-block{display:flex;flex-direction:column;align-items:center;gap:5px;width:56px;flex-shrink:0}
            .cert-logo-block-wide{display:flex;flex-direction:column;align-items:center;gap:5px;width:auto;flex-shrink:0}
            .cert-corner-logo{width:50px;height:50px;object-fit:contain;border-radius:11px}
            .cert-logo-svg{height:50px;width:auto;object-fit:contain;display:block}
            ${extraLogosCss}
            .cert-logo-caption{font-family:'Playfair Display',serif;font-weight:700;font-size:11px;letter-spacing:0.5px;color:${theme.deep};text-transform:uppercase;text-align:center;line-height:1.15}
            .cert-medal{font-size:52px;margin-bottom:2px;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.15))}
            .cert-brand{font-family:'Playfair Display',serif;font-weight:700;font-size:15px;letter-spacing:5px;color:${theme.deep};margin-bottom:20px;text-transform:uppercase;display:flex;align-items:center;gap:10px}
            .cert-brand::before,.cert-brand::after{content:'';width:36px;height:1px;background:${theme.border}}
            .cert-title{font-family:'Playfair Display',serif;font-weight:800;font-size:42px;letter-spacing:3px;color:${theme.deep};margin-bottom:24px;text-transform:uppercase;text-shadow:0 1px 0 rgba(255,255,255,0.5)}
            .cert-given-to{font-size:13px;letter-spacing:3px;text-transform:uppercase;color:${theme.text};opacity:0.65;margin-bottom:10px}
            .cert-name{font-family:'Playfair Display',serif;font-size:36px;font-weight:700;color:${theme.deep};padding:2px 36px 14px;margin-bottom:22px;position:relative}
            .cert-name::after{content:'';position:absolute;bottom:0;left:15%;right:15%;height:2px;background:${theme.border}}
            .cert-text{font-size:16px;line-height:1.8;max-width:640px;margin-bottom:14px;color:${theme.text}}
            .cert-rank{font-family:'Playfair Display',serif;font-weight:700;font-size:20px;color:${theme.deep}}
            .cert-score{font-size:14px;color:${theme.deep};margin-bottom:20px;font-weight:600;letter-spacing:0.5px}
            .cert-footer{display:flex;justify-content:space-between;align-items:flex-start;width:100%;max-width:660px;margin-top:16px;gap:14px}
            .cert-footer-block{font-size:12px;color:${theme.text};opacity:0.85;text-align:center;flex:1}
            .cert-sig-block{display:flex;flex-direction:column;align-items:center}
            .cert-sig-slot{height:56px;width:190px;display:flex;align-items:flex-end;justify-content:center;margin-bottom:0}
            .cert-signature-img{max-height:52px;max-width:180px;object-fit:contain}
            .cert-sig-line{width:190px;height:0;border-top:2px solid ${theme.deep};margin-bottom:6px}
            .cert-sig-name{font-weight:700;font-size:13px;margin-bottom:4px}
            .cert-sig-org{font-size:10px;letter-spacing:2px;text-transform:uppercase;opacity:0.7;margin-top:2px;font-weight:600}
            .cert-qr-block{display:flex;flex-direction:column;align-items:center;font-size:10px;color:${theme.text};opacity:0.85}
            #cert-qr{margin-bottom:4px}
            .cert-num{position:absolute;bottom:16px;left:50%;transform:translateX(-50%);font-size:10px;letter-spacing:1px;color:${theme.text};opacity:0.5}
            ${stampCss}
        </style>
        </head><body>
        <div class="cert-outer">
            <div class="cert-inner">
                <div class="cert-watermark"></div>
                <div class="cert-corner cc-tl"></div>
                <div class="cert-corner cc-tr"></div>
                <div class="cert-corner cc-bl"></div>
                <div class="cert-corner cc-br"></div>
                <div class="cert-logo-outer"><div class="cert-logo-row">
                    <div class="cert-logo-block">
                        <img src="${logoUrl}" class="cert-corner-logo" alt="">
                        <span class="cert-logo-caption">Ziyomap</span>
                    </div>
                    <div class="cert-logo-block">
                        <img src="${rightLogoUrl}" class="cert-corner-logo" alt="">
                        <span class="cert-logo-caption">Reja</span>
                    </div>
                    <div class="cert-logo-pair">
                        <div class="cert-logo-block-wide"><img src="${svgLogoUrl}" class="cert-logo-svg" alt=""></div>
                        <div class="cert-logo-block">
                            <img src="${ziyomapMarkUrl}" class="cert-corner-logo" alt="">
                            <span class="cert-logo-caption">Ziyomarket</span>
                        </div>
                    </div>
                </div>
                ${extraLogosHtml ? `<div class="cert-logo-row">${extraLogosHtml}
                </div>` : ''}
                </div>
                <div class="cert-medal">${theme.medal}</div>
                <div class="cert-brand">ZIYOMAP</div>
                <div class="cert-title">${cbEsc(theme.label)}</div>
                <div class="cert-given-to">Ushbu hujjat quyidagi shaxsga taqdim etiladi</div>
                <div class="cert-name">${cbEsc(displayName)}</div>
                <div class="cert-text">${mainText}</div>
                ${scoreLine}
                <div class="cert-footer">
                    <div class="cert-footer-block cert-sig-block">
                        ${stampHtml}
                        <div class="cert-sig-slot">${cbSignatureUrl ? `<img src="${cbSignatureUrl}" class="cert-signature-img" alt="">` : ''}</div>
                        <div class="cert-sig-line"></div>
                        <div class="cert-sig-name">${cbEsc(dateText)}</div>
                        Berilgan sana
                    </div>
                    <div class="cert-qr-block"><div id="cert-qr"></div>Haqiqiyligini tekshirish</div>
                    <div class="cert-footer-block">
                        <div class="cert-sig-slot"><span class="cert-sig-name" style="margin-bottom:0">${cbEsc(signerName)}</span></div>
                        <div class="cert-sig-line"></div>
                        <div class="cert-sig-org">Ziyomap</div>
                    </div>
                </div>
                <div class="cert-num">${cbEsc(data.certNumber || 'saqlanmagan \u2014 QR faol emas')}</div>
            </div>
        </div>
        <script>
            // Chop etishdan oldin hujjatni bitta A4 gorizontal sahifaga sig'diramiz (uzun matnli hujjat 2 sahifaga bo'linmasin)
            (function () {
                var PAGE_W = 1120, PAGE_H = 786, PAD = 16;
                function fit() {
                    var o = document.querySelector('.cert-outer');
                    if (!o) return;
                    var availW = PAGE_W - 2 * PAD, availH = PAGE_H - 2 * PAD;
                    document.body.style.padding = PAD + 'px';
                    o.style.zoom = '';
                    o.style.width = availW + 'px';
                    var z = 1;
                    for (var i = 0; i < 5; i++) {
                        o.style.width = (availW / z) + 'px';
                        var h = o.offsetHeight;
                        var next = Math.min(1, availH / h);
                        if (Math.abs(next - z) < 0.002) { z = next; break; }
                        z = next;
                    }
                    z = z * 0.99;
                    o.style.width = (availW / z) + 'px';
                    o.style.zoom = z;
                }
                function reset() {
                    var o = document.querySelector('.cert-outer');
                    if (!o) return;
                    o.style.zoom = '';
                    o.style.width = '';
                    document.body.style.padding = '';
                }
                window.addEventListener('beforeprint', fit);
                window.addEventListener('afterprint', reset);
            })();
            window.onload = () => {
                try { new QRCode(document.getElementById('cert-qr'), { text: ${JSON.stringify(verifyUrl)}, width: 64, height: 64 }); } catch (e) {}
                ${autoprint ? 'setTimeout(() => window.print(), 500);' : ''}
            };
        <\/script>
        </body></html>`;
    }

    function cbLoadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
            const s = document.createElement('script');
            s.src = src;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error('Skript yuklanmadi: ' + src));
            document.head.appendChild(s);
        });
    }

    let cbSaved = false;
    let cbStampStyle = 'classic'; // pechat uslubi: classic | star8 | laurel | none (js/cert-stamp.js)
    let cbSignatureUrl = null;
    let cbExtraLogos = []; // admin yuklagan qo'shimcha logotiplar (site-content/diploma-logos)
    let cbSignerDefaultName = '';

    function cbSetStatus(text, kind) {
        const el = document.getElementById('cb-status');
        if (!el) return;
        el.textContent = text || '';
        el.style.color = kind === 'error' ? 'var(--red)' : kind === 'success' ? 'var(--green)' : 'var(--muted)';
    }

    function cbMarkDirty() {
        cbSaved = false;
        document.getElementById('cb-print-btn').disabled = true;
        document.getElementById('cb-pptx-btn').disabled = true;
        document.getElementById('cb-print-btn').title = 'Avval saqlang';
        document.getElementById('cb-pptx-btn').title = 'Avval saqlang';
    }

    function cbRenderPreview() {
        const data = cbCollectData();
        const frame = document.getElementById('cb-preview-frame');
        if (frame) frame.srcdoc = cbBuildCertHtml(data);
    }

    function cbUpdateFieldVisibility() {
        const type = document.querySelector('#cb-type-btns .active')?.dataset.cbType || '1';
        const kind = (CB_THEMES[type] || {}).kind || 'rank';

        const showFullname = kind === 'rank' || kind === 'participation' || kind === 'encourage';
        const showContest = kind === 'rank' || kind === 'participation';
        const showScore = kind === 'rank' || kind === 'participation' || kind === 'encourage';
        const showReason = kind === 'encourage';
        const showParent = kind === 'thanks';

        document.getElementById('cb-field-fullname').style.display = showFullname ? '' : 'none';
        document.getElementById('cb-field-contest').style.display = showContest ? '' : 'none';
        document.getElementById('cb-field-score').style.display = showScore ? '' : 'none';
        document.getElementById('cb-field-reason').style.display = showReason ? '' : 'none';
        document.getElementById('cb-field-parent').style.display = showParent ? '' : 'none';

        // Tanlov nomi maydoni rag'batlantirish uchun ixtiyoriy label bilan
        const contestLabel = document.querySelector('#cb-field-contest label');
        if (contestLabel) contestLabel.textContent = 'Tanlov nomi';

        if (kind === 'thanks') {
            const thanksEl = document.getElementById('cb-thanks-text');
            if (thanksEl && !thanksEl.value.trim()) {
                thanksEl.value = cbDefaultThanksText(
                    document.getElementById('cb-parent-name').value.trim(),
                    document.getElementById('cb-child-name').value.trim()
                );
            }
        }
    }

    // ── QO'SHIMCHA LOGOTIPLAR: 4 ta asosiy logo yoniga logo yuklash (hammasi bir joyda saqlanadi) ──
    function cbInitLogos() {
        const dateField = document.getElementById('cb-date')?.closest('.field');
        if (!dateField || document.getElementById('cb-logos-field')) return;
        const MAX_LOGOS = 2;
        const wrap = document.createElement('div');
        wrap.className = 'field';
        wrap.id = 'cb-logos-field';
        wrap.innerHTML = `
            <label>Qo\u2018shimcha logotip <span style="font-weight:400;color:var(--muted)">(4 ta asosiy logo yoniga, ko\u2018pi bilan ${MAX_LOGOS} ta)</span></label>
            <div id="cb-logos-list" style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px"></div>
            <button type="button" id="cb-logo-add" class="contest-filter-btn"><i class="fas fa-plus"></i> Logo yuklash</button>
            <input type="file" id="cb-logo-file" accept="image/png,image/jpeg,image/webp" style="display:none">
            <p id="cb-logos-status" style="font-size:0.78rem;margin-top:6px;min-height:16px"></p>`;
        dateField.parentNode.insertBefore(wrap, dateField);

        const listEl = wrap.querySelector('#cb-logos-list');
        const addBtn = wrap.querySelector('#cb-logo-add');
        const fileInp = wrap.querySelector('#cb-logo-file');
        const statusEl = wrap.querySelector('#cb-logos-status');
        const setSt = (msg, color) => { statusEl.textContent = msg || ''; statusEl.style.color = color || 'var(--muted)'; };

        async function persist(okMsg) {
            try {
                await setDoc(doc(db, 'site-content', 'diploma-logos'), { logos: cbExtraLogos, updatedAt: serverTimestamp() });
                setSt(okMsg || 'Saqlandi.', 'var(--green)');
            } catch (err) {
                console.error('Logotiplarni saqlashda xatolik:', err);
                setSt('Saqlanmadi \u2014 internetni tekshirib, qayta urinib ko\u2018ring.', 'var(--red)');
            }
        }

        let captionTimer = null;
        function renderList() {
            listEl.innerHTML = '';
            cbExtraLogos.forEach((l, idx) => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px;border:1px solid var(--border);border-radius:10px';

                const thumb = document.createElement('img');
                thumb.src = l.dataUrl;
                thumb.alt = '';
                thumb.style.cssText = 'height:40px;max-width:70px;object-fit:contain;border-radius:6px;background:repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 50% / 12px 12px;flex-shrink:0';

                const cap = document.createElement('input');
                cap.type = 'text';
                cap.value = l.caption || '';
                cap.placeholder = 'Yozuv (ixtiyoriy)';
                cap.maxLength = 24;
                cap.style.cssText = 'flex:1;min-width:0';
                cap.addEventListener('input', () => {
                    l.caption = cap.value.trim();
                    cbRenderPreview();
                    clearTimeout(captionTimer);
                    captionTimer = setTimeout(() => persist('Saqlandi.'), 700);
                });

                const lab = document.createElement('label');
                lab.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:0.75rem;white-space:nowrap;margin:0';
                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = l.enabled !== false;
                chk.addEventListener('change', () => {
                    l.enabled = chk.checked;
                    cbRenderPreview();
                    persist(chk.checked ? 'Hujjatda ko\u2018rsatiladi.' : 'Hujjatda yashirildi (o\u2018chirilmadi).');
                });
                lab.appendChild(chk);
                lab.appendChild(document.createTextNode('Ko\u2018rsatish'));

                const del = document.createElement('button');
                del.type = 'button';
                del.title = 'O\u2018chirish';
                del.innerHTML = '<i class="fas fa-trash"></i>';
                del.style.cssText = 'border:none;background:transparent;color:var(--red);cursor:pointer;padding:6px';
                del.addEventListener('click', () => {
                    cbExtraLogos.splice(idx, 1);
                    renderList();
                    cbRenderPreview();
                    persist('Logo o\u2018chirildi.');
                });

                row.append(thumb, cap, lab, del);
                listEl.appendChild(row);
            });
            addBtn.disabled = cbExtraLogos.length >= MAX_LOGOS;
            addBtn.style.opacity = addBtn.disabled ? '0.5' : '1';
        }

        // Rasmni kichraytirib (shaffoflikni saqlab) PNG data URL qiladi — Firestore hujjati og'irlashmasin
        function shrink(file) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = () => reject(new Error('Fayl o\u2018qilmadi'));
                reader.onload = () => {
                    const img = new Image();
                    img.onerror = () => reject(new Error('Rasm ochilmadi'));
                    img.onload = () => {
                        const encode = (maxSide) => {
                            const k = Math.min(1, maxSide / Math.max(img.width, img.height));
                            const w = Math.max(1, Math.round(img.width * k));
                            const h = Math.max(1, Math.round(img.height * k));
                            const c = document.createElement('canvas');
                            c.width = w;
                            c.height = h;
                            c.getContext('2d').drawImage(img, 0, 0, w, h);
                            return { dataUrl: c.toDataURL('image/png'), w, h };
                        };
                        let out = encode(256);
                        if (out.dataUrl.length > 160000) out = encode(160);
                        if (out.dataUrl.length > 160000) { reject(new Error('Rasm juda murakkab \u2014 soddaroq logo tanlang.')); return; }
                        resolve(out);
                    };
                    img.src = reader.result;
                };
                reader.readAsDataURL(file);
            });
        }

        addBtn.addEventListener('click', () => { if (cbExtraLogos.length < MAX_LOGOS) fileInp.click(); });
        fileInp.addEventListener('change', async () => {
            const file = fileInp.files && fileInp.files[0];
            fileInp.value = '';
            if (!file) return;
            if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setSt('Faqat PNG, JPG yoki WEBP rasm yuklang.', 'var(--red)'); return; }
            if (file.size > 5 * 1024 * 1024) { setSt('Rasm 5 MB dan oshmasin.', 'var(--red)'); return; }
            setSt('Rasm tayyorlanmoqda...');
            try {
                const out = await shrink(file);
                cbExtraLogos.push({ id: 'l' + Date.now().toString(36), dataUrl: out.dataUrl, w: out.w, h: out.h, caption: '', enabled: true });
                renderList();
                cbRenderPreview();
                await persist('Logo qo\u2018shildi va saqlandi.');
            } catch (err) {
                console.error(err);
                setSt(err.message || 'Logo yuklanmadi.', 'var(--red)');
            }
        });

        renderList();

        // Oldin saqlangan logotiplarni yuklaymiz
        (async () => {
            try {
                const snap = await getDoc(doc(db, 'site-content', 'diploma-logos'));
                if (snap.exists() && Array.isArray(snap.data().logos)) {
                    cbExtraLogos = snap.data().logos.filter((l) => l && typeof l.dataUrl === 'string').slice(0, MAX_LOGOS);
                    renderList();
                    cbRenderPreview();
                }
            } catch (err) {
                console.error('Logotiplarni yuklashda xatolik:', err);
            }
        })();
    }

    // ── OMMAVIY CHIQARISH: butun tanlov uchun diplom/sertifikatlarni ZIP yoki bitta PDF qilib olish ──
    function cbInitBulk() {
        const anchor = document.getElementById('cb-pptx-btn')?.parentElement;
        if (!anchor || document.getElementById('cbb-panel')) return;
        const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
        const panel = document.createElement('div');
        panel.id = 'cbb-panel';
        panel.style.cssText = 'margin-top:18px;padding:14px;border:1px dashed var(--border);border-radius:14px';
        panel.innerHTML = `
            <p style="font-weight:800;margin:0 0 4px"><i class="fas fa-layer-group"></i> Ommaviy chiqarish</p>
            <p style="color:var(--muted);font-size:0.78rem;margin:0 0 10px">Tanlangan tanlov bo\u2018yicha hamma diplom va sertifikatlarni bir tugma bilan yuklab oladi. Hujjat raqami ishtirokchi kabinetidagi bilan bir xil, QR esa shu raqamga ishora qiladi. Pechat \u2014 tanlov sozlamasidagi uslubda chiqadi.</p>
            <div class="field"><label>Tanlov</label><select id="cbb-contest"></select></div>
            <div class="field"><label>Kimlarga</label><select id="cbb-scope">
                <option value="all">Hammasiga (1\u20133-o\u2018rin diplomlari + qolganlarga ishtirok sertifikati)</option>
                <option value="winners">Faqat g\u2018oliblarga (1\u20133-o\u2018rin diplomlari)</option>
                <option value="participants">Faqat ishtirok sertifikatlari</option>
            </select></div>
            <div class="field"><label>Format</label><select id="cbb-format">
                <option value="zip">ZIP (har bir ishtirokchi uchun alohida PDF)</option>
                <option value="pdf">Bitta PDF (har sahifada bitta hujjat \u2014 chop etish uchun qulay)</option>
            </select></div>
            <div style="display:flex;gap:8px">
                <button type="button" class="btn btn-primary" id="cbb-start" style="flex:1"><i class="fas fa-download"></i> Ommaviy yuklab olish</button>
                <button type="button" class="btn" id="cbb-cancel" style="display:none">To\u2018xtatish</button>
            </div>
            <p id="cbb-status" style="font-size:0.82rem;margin-top:8px;min-height:18px"></p>`;
        anchor.insertAdjacentElement('afterend', panel);

        const contestSel = panel.querySelector('#cbb-contest');
        const statusEl = panel.querySelector('#cbb-status');
        const startBtn = panel.querySelector('#cbb-start');
        const cancelBtn = panel.querySelector('#cbb-cancel');
        const setSt = (msg, color) => { statusEl.textContent = msg; statusEl.style.color = color || 'var(--muted)'; };

        function fillContests() {
            const keep = contestSel.value;
            const entries = Object.entries(contestsCache || {}).sort((a, b) => String(a[1].title || '').localeCompare(String(b[1].title || '')));
            contestSel.innerHTML = '<option value="">\u2014 Tanlovni tanlang \u2014</option>' +
                entries.map(([id, c]) => `<option value="${cbEsc(id)}">${cbEsc(c.title || id)}</option>`).join('');
            if (keep) contestSel.value = keep;
        }
        fillContests();
        contestSel.addEventListener('focus', fillContests);
        setTimeout(fillContests, 2500);

        let cancelFlag = false;
        cancelBtn.addEventListener('click', () => { cancelFlag = true; setSt('To\u2018xtatilmoqda...'); });

        startBtn.addEventListener('click', async () => {
            const contestId = contestSel.value;
            if (!contestId) { setSt('Avval tanlovni tanlang.', 'var(--red)'); return; }
            const scope = panel.querySelector('#cbb-scope').value;
            const format = panel.querySelector('#cbb-format').value;
            const contest = (contestsCache || {})[contestId] || {};
            startBtn.disabled = true;
            cancelBtn.style.display = '';
            cancelFlag = false;
            try {
                setSt('Ishtirokchilar yuklanmoqda...');
                const snap = await getDocs(query(collection(db, 'registrations'), where('contestId', '==', contestId)));
                const regs = [];
                snap.forEach((d) => regs.push({ id: d.id, ...d.data() }));
                const eligible = regs.filter((r) => !r.disqualified && ((r.score ?? null) !== null || (r.interviewScore ?? null) !== null));
                const isWin = (r) => r.rank === 1 || r.rank === 2 || r.rank === 3;
                let list = eligible;
                if (scope === 'winners') list = eligible.filter(isWin);
                else if (scope === 'participants') list = eligible.filter((r) => !isWin(r));
                list.sort((a, b) => (isWin(b) ? 1 : 0) - (isWin(a) ? 1 : 0) || (a.rank ?? 9999) - (b.rank ?? 9999) || String(a.fullName || '').localeCompare(String(b.fullName || '')));
                if (!list.length) {
                    setSt(scope === 'winners'
                        ? 'G\u2018oliblar topilmadi. Natijalar bo\u2018limida \u201CG\u2018oliblarni e\u2019lon qilish\u201D tugmasi bosilganini tekshiring.'
                        : 'Bu tanlovda ball qo\u2018yilgan (diskvalifikatsiya qilinmagan) ishtirokchi topilmadi.', 'var(--red)');
                    return;
                }
                if (list.length > 60 && !confirm(`${list.length} ta hujjat tayyorlanadi \u2014 bu bir necha daqiqa olishi mumkin. Sahifani yopmang. Davom etilsinmi?`)) { setSt(''); return; }

                await cbLoadScript('js/cert-export.js');
                const now = new Date();
                const todayText = `${now.getFullYear()}-yil ${now.getDate()}-${MONTHS[now.getMonth()]}`;
                const signer = document.getElementById('cb-signer')?.value.trim() || '';
                const stampStyle = contest.stampStyle || 'classic';
                const items = [];
                let writeFailed = 0;

                for (let i = 0; i < list.length; i++) {
                    if (cancelFlag) { setSt('To\u2018xtatildi.'); return; }
                    const r = list[i];
                    setSt(`Hujjatlar tayyorlanmoqda: ${i + 1}/${list.length}`);
                    const win = isWin(r);
                    const total = (r.score ?? 0) + (r.interviewScore ?? 0) + (r.openScore ?? 0);
                    const certNumber = `ZM-${String(r.customId || r.id).replace(/[^0-9A-Za-z]/g, '')}-${now.getFullYear()}`;
                    const title = r.contestTitle || contest.title || '';

                    // Tasdiqlash yozuvi: "Berilgan sana" faqat birinchi marta belgilanadi;
                    // mavjud yozuvning turi/o'rniga tegilmaydi (ishtirokchi kabinetidan olingan bo'lishi mumkin)
                    let issuedDateText = todayText;
                    try {
                        const ref = doc(db, 'certificates', certNumber);
                        const ex = await getDoc(ref);
                        if (ex.exists()) {
                            if (ex.data().issuedDateText) issuedDateText = ex.data().issuedDateText;
                            await setDoc(ref, { contestId, stampStyle }, { merge: true });
                        } else {
                            await setDoc(ref, {
                                fullName: r.fullName || '',
                                contestTitle: title,
                                isWinner: win,
                                rank: win ? r.rank : null,
                                score: total,
                                issuedDateText,
                                issuedAt: serverTimestamp(),
                                contestId,
                                stampStyle,
                            });
                        }
                    } catch (err) {
                        console.error('Sertifikat yozuvi saqlanmadi:', certNumber, err);
                        writeFailed++;
                    }

                    const data = {
                        type: win ? String(r.rank) : '0',
                        fullName: r.fullName || '',
                        contestTitle: title,
                        score: total ? String(total) : '',
                        reason: '', parentName: '', childName: '', thanksText: '',
                        dateStr: '', dateText: issuedDateText,
                        signer, certNumber, stampStyle,
                    };
                    items.push({
                        html: cbBuildCertHtml(data, false),
                        filename: `${win ? r.rank + '-orin_Diplom' : 'Sertifikat'}_${r.fullName || certNumber}`,
                    });
                }

                setSt(`PDF tayyorlanmoqda: 0/${items.length}`);
                const res = await window.ZiyomapCertExport.downloadBulk(items, {
                    format,
                    name: `${contest.title || 'Tanlov'} \u2014 sertifikatlar`,
                    onProgress: (i, n, fn) => setSt(`PDF tayyorlanmoqda: ${Math.min(i + 1, n)}/${n}${fn ? ' \u2014 ' + fn : ''}`),
                    shouldCancel: () => cancelFlag,
                });
                if (res.cancelled) { setSt('To\u2018xtatildi.'); return; }
                if (!res.done) { setSt('PDF yaratib bo\u2018lmadi. Internet aloqasini tekshirib, qayta urinib ko\u2018ring.', 'var(--red)'); return; }
                let msg = `Tayyor: ${res.done} ta hujjat yuklab olindi.`;
                if (res.failed.length) msg += ` ${res.failed.length} tasi chiqmadi: ${res.failed.slice(0, 3).join(', ')}${res.failed.length > 3 ? '...' : ''}.`;
                if (writeFailed) msg += ` Diqqat: ${writeFailed} ta hujjatning tasdiqlash yozuvi saqlanmadi (QR ishlamasligi mumkin).`;
                setSt(msg, res.failed.length || writeFailed ? 'var(--orange)' : 'var(--green)');
            } catch (err) {
                console.error('Ommaviy chiqarish xatosi:', err);
                setSt('Xatolik yuz berdi. Qayta urinib ko\u2018ring.', 'var(--red)');
            } finally {
                startBtn.disabled = false;
                cancelBtn.style.display = 'none';
            }
        });
    }

    // ── OFLAYN / O'TGAN TANLOVLAR: ishtirokchilar ro'yxatidan (Excel yoki CSV) ommaviy diplom va sertifikat ──
    function cbHash8(str) {
        // Bir xil kirish -> har doim bir xil raqam (qayta chiqarilganda dublikat yaratilmasin)
        let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
        for (let i = 0; i < str.length; i++) {
            const ch = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
        return n.toString(36).toUpperCase().padStart(8, '0').slice(-8);
    }

    // CSV matnini qatorlarga ajratadi (vergul, nuqta-vergul yoki Tab; qo'shtirnoqlar qo'llab-quvvatlanadi)
    function cbParseCsv(text) {
        const clean = String(text).replace(/^\uFEFF/, '');
        const first = clean.split(/\r?\n/)[0] || '';
        const counts = { ',': (first.match(/,/g) || []).length, ';': (first.match(/;/g) || []).length, '\t': (first.match(/\t/g) || []).length };
        const delim = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ',';
        const rows = [];
        let row = [], cur = '', q = false;
        for (let i = 0; i < clean.length; i++) {
            const c = clean[i];
            if (q) {
                if (c === '"' && clean[i + 1] === '"') { cur += '"'; i++; }
                else if (c === '"') q = false;
                else cur += c;
            } else if (c === '"') q = true;
            else if (c === delim) { row.push(cur); cur = ''; }
            else if (c === '\n' || c === '\r') {
                if (c === '\r' && clean[i + 1] === '\n') i++;
                row.push(cur); cur = '';
                rows.push(row); row = [];
            } else cur += c;
        }
        if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
        return rows;
    }

    const cbNorm = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9\u0400-\u04ff]/g, '');

    function cbParseRank(v) {
        const t = String(v == null ? '' : v).trim().toLowerCase();
        if (!t) return null;
        const num = t.match(/\d+/);
        if (num) { const n = parseInt(num[0], 10); return n >= 1 ? n : null; }
        const flat = t.replace(/[^a-z\u0400-\u04ff]/g, '');
        // Rim raqamlari faqat o'zi yoki "-o'rin"/"daraja" bilan (masalan, "Ishtirokchi" 1-o'rin deb o'qilmasin)
        const roman = flat.match(/^(iii|ii|i)(orin|orni|darajali|daraja)?$/);
        if (roman) return { i: 1, ii: 2, iii: 3 }[roman[1]];
        if (/^(birinchi|\u0431\u0438\u0440\u0438\u043d\u0447\u0438)/.test(flat)) return 1;
        if (/^(ikkinchi|\u0438\u043a\u043a\u0438\u043d\u0447\u0438)/.test(flat)) return 2;
        if (/^(uchinchi|\u0443\u0447\u0438\u043d\u0447\u0438)/.test(flat)) return 3;
        return null;
    }

    // Jadval qatorlaridan [{ name, rank, score, reason }] ro'yxatini quradi
    function cbExtractParticipants(table) {
        const nameKeys = ['fish', 'fio', 'ism', 'familiya', 'oquvchi', 'ishtirokchi', 'name', 'talaba', '\u0444\u0438\u0448', '\u0438\u0441\u043c', '\u045e\u049b\u0443\u0432\u0447\u0438'];
        const rankKeys = ['orin', 'orni', 'rank', 'place', 'joy', '\u045e\u0440\u0438\u043d'];
        const scoreKeys = ['ball', 'score', 'natija', 'bal', '\u0431\u0430\u043b', '\u043d\u0430\u0442\u0438\u0436\u0430'];
        const reasonKeys = ['sabab', 'izoh', 'reason'];
        const find = (cells, keys) => cells.findIndex((c) => c && keys.some((k) => c.includes(k)));
        let headerAt = -1, idx = { name: -1, rank: -1, score: -1, reason: -1 };
        for (let i = 0; i < Math.min(table.length, 8); i++) {
            const cells = (table[i] || []).map(cbNorm);
            const n = find(cells, nameKeys);
            if (n >= 0) {
                headerAt = i;
                idx = { name: n, rank: find(cells, rankKeys), score: find(cells, scoreKeys), reason: find(cells, reasonKeys) };
                break;
            }
        }
        let start = headerAt + 1;
        if (headerAt < 0) {
            // Sarlavha topilmadi: A = F.I.Sh., B = o'rin, C = ball deb olamiz
            idx = { name: 0, rank: 1, score: 2, reason: -1 };
            const r0 = table[0] || [];
            const textual = (c) => { const t = String(c == null ? '' : c).trim(); return t !== '' && isNaN(Number(t.replace(',', '.'))); };
            start = table.length > 1 && textual(r0[1]) && textual(r0[2]) ? 1 : 0;
        }
        const out = [];
        let skipped = 0;
        for (let i = start; i < table.length; i++) {
            const r = table[i] || [];
            const name = String(r[idx.name] == null ? '' : r[idx.name]).replace(/\s+/g, ' ').trim();
            if (!name || /^\d+[.)]?$/.test(name)) {
                if (r.some((c) => String(c).trim())) skipped++;
                continue;
            }
            const rank = idx.rank >= 0 ? cbParseRank(r[idx.rank]) : null;
            const rawScore = idx.score >= 0 ? String(r[idx.score] == null ? '' : r[idx.score]).trim().replace(',', '.') : '';
            out.push({
                name,
                rank: rank && rank <= 3 ? rank : null,
                score: rawScore && !isNaN(Number(rawScore)) ? rawScore : '',
                reason: idx.reason >= 0 ? String(r[idx.reason] == null ? '' : r[idx.reason]).trim() : '',
            });
        }
        return { rows: out, skipped, headerFound: headerAt >= 0 };
    }

    function cbInitOffline() {
        const anchor = document.getElementById('cbb-panel') || document.getElementById('cb-pptx-btn')?.parentElement;
        if (!anchor || document.getElementById('cbo-panel')) return;
        const todayISO = new Date().toISOString().slice(0, 10);
        const panel = document.createElement('div');
        panel.id = 'cbo-panel';
        panel.style.cssText = 'margin-top:18px;padding:14px;border:1px dashed var(--border);border-radius:14px';
        panel.innerHTML = `
            <p style="font-weight:800;margin:0 0 4px"><i class="fas fa-file-excel"></i> O\u2018tgan va oflayn tanlovlar (ro\u2018yxatdan)</p>
            <p style="color:var(--muted);font-size:0.78rem;margin:0 0 10px">Tizimda yo\u2018q tanlov ishtirokchilari ro\u2018yxatini (Excel yoki CSV) yuklang \u2014 hammasi uchun diplom va sertifikatlar bir yo\u2018la tayyorlanadi, QR kodlar ham ishlaydi. Ustunlar: <b>F.I.Sh.</b>, <b>O\u2018rin</b> (1, 2, 3 \u2014 diplom; bo\u2018sh qolsa \u2014 boshqa hujjat), <b>Ball</b>, <b>Sabab</b> (ixtiyoriy, rag\u2018batlantirish uchun; \u201Cuchun\u201D so\u2018zisiz yozing, masalan: darslarga faol qatnashgani).</p>
            <button type="button" class="contest-filter-btn" id="cbo-sample" style="margin-bottom:10px"><i class="fas fa-download"></i> Namuna ro\u2018yxatni yuklab olish</button>
            <div class="field"><label>Tanlov nomi</label><input type="text" id="cbo-title" placeholder="Masalan: Fizika olimpiadasi (maktab bosqichi)"></div>
            <div class="field"><label>Berilgan sana</label><input type="date" id="cbo-date" value="${todayISO}"></div>
            <div class="field"><label>O\u2018rin berilmaganlarga</label><select id="cbo-other">
                <option value="0">Ishtirok sertifikati</option>
                <option value="4">Rag\u2018batlantirish sertifikati</option>
            </select></div>
            <div class="field"><label>Format</label><select id="cbo-format">
                <option value="zip">ZIP (har bir o\u2018quvchi uchun alohida PDF)</option>
                <option value="pdf">Bitta PDF (har sahifada bitta hujjat)</option>
            </select></div>
            <div class="field"><label>Ro\u2018yxat fayli (.xlsx, .xls, .csv)</label><input type="file" id="cbo-file" accept=".xlsx,.xls,.csv,.txt"></div>
            <p id="cbo-info" style="font-size:0.8rem;margin:4px 0 10px;min-height:16px"></p>
            <div style="display:flex;gap:8px">
                <button type="button" class="btn btn-primary" id="cbo-start" style="flex:1"><i class="fas fa-download"></i> Tayyorlash va yuklab olish</button>
                <button type="button" class="btn" id="cbo-cancel" style="display:none">To\u2018xtatish</button>
            </div>
            <p id="cbo-status" style="font-size:0.82rem;margin-top:8px;min-height:18px"></p>`;
        anchor.insertAdjacentElement('afterend', panel);

        const infoEl = panel.querySelector('#cbo-info');
        const statusEl = panel.querySelector('#cbo-status');
        const startBtn = panel.querySelector('#cbo-start');
        const cancelBtn = panel.querySelector('#cbo-cancel');
        const setInfo = (msg, color) => { infoEl.textContent = msg; infoEl.style.color = color || 'var(--muted)'; };
        const setSt = (msg, color) => { statusEl.textContent = msg; statusEl.style.color = color || 'var(--muted)'; };
        let parsed = null;

        // Namuna ro'yxat
        panel.querySelector('#cbo-sample').addEventListener('click', async () => {
            try {
                if (!window.XLSX) { setSt('Excel kutubxonasi yuklanmagan. Sahifani yangilab ko\u2018ring.', 'var(--red)'); return; }
                const aoa = [
                    ['\u2116', 'F.I.Sh.', 'O\u2018rin', 'Ball', 'Sabab (ixtiyoriy)'],
                    [1, 'Aliyev Vali Karimovich', 1, 95, ''],
                    [2, 'Karimova Dilnoza Rustamovna', 2, 90, ''],
                    [3, 'Rahimov Jasur Anvarovich', 3, 86, ''],
                    [4, 'Soliyeva Malika Botirovna', '', 70, ''],
                    [5, 'Toshmatov Sardor Akmalovich', '', '', 'darslarga faol qatnashgani'],
                ];
                const ws = window.XLSX.utils.aoa_to_sheet(aoa);
                ws['!cols'] = [{ wch: 5 }, { wch: 36 }, { wch: 8 }, { wch: 8 }, { wch: 34 }];
                const wb = window.XLSX.utils.book_new();
                window.XLSX.utils.book_append_sheet(wb, ws, 'Royxat');
                window.XLSX.writeFile(wb, 'sertifikat-royxati-namuna.xlsx');
            } catch (err) {
                console.error(err);
                setSt('Namuna yaratilmadi.', 'var(--red)');
            }
        });

        // Faylni o'qish
        panel.querySelector('#cbo-file').addEventListener('change', async (e) => {
            parsed = null;
            setSt('');
            const file = e.target.files && e.target.files[0];
            if (!file) { setInfo(''); return; }
            try {
                setInfo('Fayl o\u2018qilmoqda...');
                const ext = (file.name.split('.').pop() || '').toLowerCase();
                let table;
                if (ext === 'csv' || ext === 'txt') {
                    table = cbParseCsv(await file.text());
                } else {
                    if (!window.XLSX) throw new Error('Excel kutubxonasi yuklanmagan. Sahifani yangilab ko\u2018ring.');
                    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
                    const ws = wb.Sheets[wb.SheetNames[0]];
                    table = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
                }
                const res = cbExtractParticipants(table);
                if (!res.rows.length) { setInfo('Ro\u2018yxatda ism topilmadi. Namuna faylga qarang: birinchi qatorda "F.I.Sh." ustuni bo\u2018lsin.', 'var(--red)'); return; }
                parsed = res;
                const winners = res.rows.filter((r) => r.rank).sort((a, b) => a.rank - b.rank);
                let msg = `Topildi: ${res.rows.length} ta o\u2018quvchi, shundan ${winners.length} ta g\u2018olib.`;
                if (winners.length) msg += ' ' + winners.slice(0, 4).map((w) => `${w.rank}-o\u2018rin: ${w.name}`).join('; ') + (winners.length > 4 ? '...' : '') + '.';
                if (res.skipped) msg += ` O\u2018tkazib yuborilgan qator: ${res.skipped}.`;
                if (!res.headerFound) msg += ' (Sarlavha topilmadi \u2014 1-ustun ism, 2-ustun o\u2018rin, 3-ustun ball deb olindi.)';
                setInfo(msg, 'var(--green)');
            } catch (err) {
                console.error('Ro\u2018yxat o\u2018qilmadi:', err);
                setInfo(err.message || 'Faylni o\u2018qib bo\u2018lmadi.', 'var(--red)');
            }
        });

        let cancelFlag = false;
        cancelBtn.addEventListener('click', () => { cancelFlag = true; setSt('To\u2018xtatilmoqda...'); });

        startBtn.addEventListener('click', async () => {
            const title = panel.querySelector('#cbo-title').value.trim();
            const dateISO = panel.querySelector('#cbo-date').value;
            const otherType = panel.querySelector('#cbo-other').value;
            const format = panel.querySelector('#cbo-format').value;
            if (!parsed || !parsed.rows.length) { setSt('Avval ro\u2018yxat faylini tanlang.', 'var(--red)'); return; }
            if (!title) { setSt('Tanlov nomini yozing.', 'var(--red)'); return; }
            if (!dateISO) { setSt('Berilgan sanani tanlang.', 'var(--red)'); return; }
            const list = parsed.rows;
            if (list.length > 60 && !confirm(`${list.length} ta hujjat tayyorlanadi \u2014 bu bir necha daqiqa olishi mumkin. Sahifani yopmang. Davom etilsinmi?`)) return;

            startBtn.disabled = true;
            cancelBtn.style.display = '';
            cancelFlag = false;
            try {
                await cbLoadScript('js/cert-export.js');
                const year = dateISO.slice(0, 4);
                const dateText = cbFmtDate(dateISO);
                const signer = document.getElementById('cb-signer')?.value.trim() || '';
                const stampStyle = cbStampStyle || 'classic';
                const seen = {};
                const prepared = list.map((r) => {
                    const key = cbNorm(r.name);
                    seen[key] = (seen[key] || 0) + 1;
                    const certNumber = `ZM-O${cbHash8(`${title}|${dateISO}|${key}|${seen[key]}`)}-${year}`;
                    const type = r.rank ? String(r.rank) : otherType;
                    return { r, type, certNumber };
                });

                // Tasdiqlash yozuvlari (QR shu orqali ishlaydi) — 400 tadan paketlarda
                setSt('Tasdiqlash yozuvlari saqlanmoqda...');
                let writeFailed = 0;
                for (let i = 0; i < prepared.length; i += 400) {
                    const chunk = prepared.slice(i, i + 400);
                    try {
                        const batch = writeBatch(db);
                        chunk.forEach(({ r, type, certNumber }) => {
                            const kind = CB_THEMES[type].kind;
                            batch.set(doc(db, 'certificates', certNumber), {
                                certType: type,
                                isWinner: kind === 'rank',
                                rank: kind === 'rank' ? CB_THEMES[type].rank : null,
                                issuedDateText: dateText,
                                issuedAt: serverTimestamp(),
                                manual: true,
                                stampStyle,
                                fullName: r.name,
                                contestTitle: title,
                                score: r.score ? Number(r.score) : null,
                                reason: kind === 'encourage' ? (r.reason || null) : null,
                            }, { merge: true });
                        });
                        await batch.commit();
                    } catch (err) {
                        console.error('Sertifikat yozuvlari saqlanmadi:', err);
                        writeFailed += chunk.length;
                    }
                }

                const items = prepared.map(({ r, type, certNumber }) => {
                    const data = {
                        type, fullName: r.name, contestTitle: title, score: r.score || '',
                        reason: type === '4' ? r.reason : '', parentName: '', childName: '', thanksText: '',
                        dateStr: dateISO, dateText: '', signer, certNumber, stampStyle,
                    };
                    const win = ['1', '2', '3'].includes(type);
                    return { html: cbBuildCertHtml(data, false), filename: `${win ? type + '-orin_Diplom' : 'Sertifikat'}_${r.name}` };
                });

                setSt(`PDF tayyorlanmoqda: 0/${items.length}`);
                const res = await window.ZiyomapCertExport.downloadBulk(items, {
                    format,
                    name: `${title} \u2014 sertifikatlar`,
                    onProgress: (i, n, fn) => setSt(`PDF tayyorlanmoqda: ${Math.min(i + 1, n)}/${n}${fn ? ' \u2014 ' + fn : ''}`),
                    shouldCancel: () => cancelFlag,
                });
                if (res.cancelled) { setSt('To\u2018xtatildi.'); return; }
                if (!res.done) { setSt('PDF yaratib bo\u2018lmadi. Internet aloqasini tekshirib, qayta urinib ko\u2018ring.', 'var(--red)'); return; }
                let msg = `Tayyor: ${res.done} ta hujjat yuklab olindi.`;
                if (res.failed.length) msg += ` ${res.failed.length} tasi chiqmadi: ${res.failed.slice(0, 3).join(', ')}${res.failed.length > 3 ? '...' : ''}.`;
                if (writeFailed) msg += ` Diqqat: ${writeFailed} ta hujjatning tasdiqlash yozuvi saqlanmadi (QR ishlamasligi mumkin).`;
                setSt(msg, res.failed.length || writeFailed ? 'var(--orange)' : 'var(--green)');
            } catch (err) {
                console.error('Oflayn ommaviy chiqarish xatosi:', err);
                setSt('Xatolik yuz berdi. Qayta urinib ko\u2018ring.', 'var(--red)');
            } finally {
                startBtn.disabled = false;
                cancelBtn.style.display = 'none';
            }
        });
    }

    // ── HUJJATLAR ARXIVI: chiqarilgan barcha diplom/sertifikatlar, qayta yuklab olish va bekor qilish ──
    function cbInitArchive() {
        let loaded = false;
        let all = [];
        let shown = 100;
        const panel = registerExtraTab({ name: 'certarchive', icon: 'fa-box-archive', label: 'Hujjatlar arxivi', after: 'certbuilder', onShow: () => { if (!loaded) load(); } });
        if (!panel) return;
        panel.innerHTML = `
            <div class="card">
                <h3><i class="fas fa-box-archive"></i> Chiqarilgan hujjatlar arxivi</h3>
                <p style="color:var(--muted);font-size:0.85rem;margin-bottom:14px">Barcha chiqarilgan diplom va sertifikatlar (so\u2018nggi 500 tasi). Xato berilgan hujjatni <b>bekor qilsangiz</b>, QR kod skanerlanganda \u201CHaqiqiy\u201D o\u2018rniga \u201CBekor qilingan\u201D deb ko\u2018rsatiladi.</p>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
                    <input type="text" id="ca-search" placeholder="Ism, tanlov yoki hujjat raqami bo\u2018yicha qidirish" style="flex:1;min-width:220px">
                    <select id="ca-filter"><option value="all">Hammasi</option><option value="active">Faqat faol</option><option value="revoked">Bekor qilinganlar</option></select>
                    <button type="button" class="btn" id="ca-refresh"><i class="fas fa-rotate"></i> Yangilash</button>
                </div>
                <p id="ca-count" style="color:var(--muted);font-size:0.8rem;margin:0 0 8px;min-height:16px"></p>
                <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:0.82rem">
                    <thead><tr style="text-align:left;color:var(--muted)">
                        <th style="padding:8px">Hujjat raqami</th><th style="padding:8px">Ism</th><th style="padding:8px">Turi</th><th style="padding:8px">Tanlov</th><th style="padding:8px">Sana</th><th style="padding:8px">Holat</th><th style="padding:8px">Amallar</th>
                    </tr></thead>
                    <tbody id="ca-body"></tbody>
                </table></div>
                <button type="button" class="btn" id="ca-more" style="display:none;margin-top:10px">Yana ko\u2018rsatish</button>
                <p id="ca-status" style="font-size:0.82rem;margin-top:10px;min-height:16px"></p>
            </div>`;
        const $ = (id) => panel.querySelector('#' + id);
        const setSt = (msg, color) => { $('ca-status').textContent = msg || ''; $('ca-status').style.color = color || 'var(--muted)'; };

        const typeOf = (d) => d.certType != null ? String(d.certType) : (d.isWinner && [1, 2, 3].includes(d.rank) ? String(d.rank) : '0');
        const typeLabel = (d) => {
            if (d.certType == null && d.isWinner && d.rank && ![1, 2, 3].includes(d.rank)) return `${d.rank}-o\u2018rin diplomi`;
            const t = CB_THEMES[typeOf(d)];
            return t ? t.label.charAt(0) + t.label.slice(1).toLowerCase() : 'Hujjat';
        };

        function filtered() {
            const q = $('ca-search').value.trim().toLowerCase();
            const f = $('ca-filter').value;
            return all.filter((d) => {
                if (f === 'active' && d.revoked) return false;
                if (f === 'revoked' && !d.revoked) return false;
                if (!q) return true;
                return [d.id, d.fullName, d.contestTitle, d.childName].some((v) => String(v || '').toLowerCase().includes(q));
            });
        }

        function render() {
            const list = filtered();
            const body = $('ca-body');
            body.innerHTML = '';
            $('ca-count').textContent = `${list.length} ta hujjat${all.length !== list.length ? ` (jami ${all.length} tadan)` : ''}`;
            if (!list.length) {
                body.innerHTML = '<tr><td colspan="7" style="padding:18px;text-align:center;color:var(--muted)">Hujjat topilmadi.</td></tr>';
                $('ca-more').style.display = 'none';
                return;
            }
            list.slice(0, shown).forEach((d) => {
                const tr = document.createElement('tr');
                tr.style.borderTop = '1px solid var(--border)';
                const status = d.revoked
                    ? `<span style="background:#fee2e2;color:#991b1b;padding:2px 8px;border-radius:999px;font-weight:700;font-size:0.7rem">Bekor qilingan</span>`
                    : `<span style="background:#dcfce7;color:#166534;padding:2px 8px;border-radius:999px;font-weight:700;font-size:0.7rem">Faol</span>`;
                tr.innerHTML = `
                    <td style="padding:8px;white-space:nowrap;font-family:monospace">${cbEsc(d.id)}</td>
                    <td style="padding:8px">${cbEsc(d.fullName || '')}${d.childName ? `<div style="color:var(--muted);font-size:0.75rem">farzandi: ${cbEsc(d.childName)}</div>` : ''}</td>
                    <td style="padding:8px">${cbEsc(typeLabel(d))}</td>
                    <td style="padding:8px">${cbEsc(d.contestTitle || '\u2014')}</td>
                    <td style="padding:8px;white-space:nowrap">${cbEsc(d.issuedDateText || '')}</td>
                    <td style="padding:8px">${status}${d.revoked && d.revokedReason ? `<div style="color:var(--muted);font-size:0.72rem;margin-top:3px">${cbEsc(d.revokedReason)}</div>` : ''}</td>
                    <td style="padding:8px;white-space:nowrap"></td>`;
                const cell = tr.lastElementChild;

                const mk = (html, title, onClick, danger) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'btn';
                    b.style.cssText = 'padding:5px 9px;margin-right:4px;font-size:0.78rem' + (danger ? ';color:var(--red)' : '');
                    b.innerHTML = html;
                    b.title = title;
                    b.addEventListener('click', onClick);
                    return b;
                };
                if (!d.revoked) {
                    cell.appendChild(mk('<i class="fas fa-file-pdf"></i>', 'PDF yuklab olish', async (e) => {
                        const btn = e.currentTarget;
                        btn.disabled = true;
                        try {
                            await cbLoadScript('js/cert-export.js');
                            const type = typeOf(d);
                            const isThanks = CB_THEMES[type].kind === 'thanks';
                            const data = {
                                type,
                                fullName: isThanks ? '' : (d.fullName || ''),
                                contestTitle: d.contestTitle || '',
                                score: d.score != null ? String(d.score) : '',
                                reason: d.reason || '',
                                parentName: d.parentName || (isThanks ? d.fullName || '' : ''),
                                childName: d.childName || '',
                                thanksText: d.thanksText || '',
                                dateStr: '', dateText: d.issuedDateText || '',
                                signer: document.getElementById('cb-signer')?.value.trim() || '',
                                certNumber: d.id,
                                stampStyle: d.stampStyle || 'classic',
                            };
                            await window.ZiyomapCertExport.downloadPdf(cbBuildCertHtml(data, false), `${isThanks ? 'Tashakkurnoma' : 'Hujjat'}_${d.fullName || d.id}`);
                            setSt('');
                        } catch (err) {
                            console.error(err);
                            setSt('PDF yaratib bo\u2018lmadi. Internetni tekshirib, qayta urinib ko\u2018ring.', 'var(--red)');
                        } finally {
                            btn.disabled = false;
                        }
                    }));
                }
                cell.appendChild(mk('<i class="fas fa-qrcode"></i>', 'Tekshirish sahifasini ochish', () => {
                    window.open('tasdiqlash.html?id=' + encodeURIComponent(d.id), '_blank', 'noopener');
                }));
                if (d.revoked) {
                    cell.appendChild(mk('<i class="fas fa-rotate-left"></i> Tiklash', 'Hujjatni qayta faollashtirish', async () => {
                        if (!confirm('Hujjat qayta faollashtirilsinmi?')) return;
                        try {
                            await updateDoc(doc(db, 'certificates', d.id), { revoked: false, revokedReason: null });
                            d.revoked = false;
                            d.revokedReason = null;
                            render();
                        } catch (err) {
                            console.error(err);
                            setSt('Tiklanmadi.', 'var(--red)');
                        }
                    }));
                } else {
                    cell.appendChild(mk('<i class="fas fa-ban"></i> Bekor qilish', 'Hujjatni yaroqsiz qilish', async () => {
                        const reason = prompt(`\u201C${d.fullName || d.id}\u201D hujjati bekor qilinadi.\n\nSababi (ixtiyoriy, tekshirish sahifasida ko\u2018rinadi):`, '');
                        if (reason === null) return;
                        try {
                            await updateDoc(doc(db, 'certificates', d.id), { revoked: true, revokedAt: serverTimestamp(), revokedReason: reason.trim() || null });
                            d.revoked = true;
                            d.revokedReason = reason.trim() || null;
                            render();
                        } catch (err) {
                            console.error(err);
                            setSt('Bekor qilinmadi.', 'var(--red)');
                        }
                    }, true));
                }
                body.appendChild(tr);
            });
            $('ca-more').style.display = list.length > shown ? '' : 'none';
        }

        async function load() {
            setSt('Yuklanmoqda...');
            try {
                let snap;
                try {
                    snap = await getDocs(query(collection(db, 'certificates'), orderBy('issuedAt', 'desc'), limit(500)));
                } catch (err) {
                    console.warn('issuedAt bo\u2018yicha saralab bo\u2018lmadi, oddiy so\u2018rov ishlatiladi:', err);
                    snap = await getDocs(query(collection(db, 'certificates'), limit(500)));
                }
                all = [];
                snap.forEach((d) => all.push({ id: d.id, ...d.data() }));
                loaded = true;
                shown = 100;
                setSt('');
                render();
            } catch (err) {
                console.error('Arxivni yuklashda xatolik:', err);
                setSt('Yuklanmadi. Internetni tekshiring yoki sahifani yangilang.', 'var(--red)');
            }
        }

        $('ca-search').addEventListener('input', () => { shown = 100; render(); });
        $('ca-filter').addEventListener('change', () => { shown = 100; render(); });
        $('ca-refresh').addEventListener('click', load);
        $('ca-more').addEventListener('click', () => { shown += 100; render(); });
    }

    function cbInit() {
        const dateInput = document.getElementById('cb-date');
        if (dateInput && !dateInput.value) {
            dateInput.value = new Date().toISOString().slice(0, 10);
        }
        if (!document.getElementById('cb-certnum').value) {
            document.getElementById('cb-certnum').value = cbGenCertNumber();
        }

        // Admin "Diplom imzosi" bo'limida yuklagan imzo va F.I.Sh.ni olib, shu yerda ham qo'llaymiz
        (async () => {
            try {
                const sigSnap = await getDoc(doc(db, 'site-content', 'diploma-signature'));
                if (sigSnap.exists()) {
                    const d = sigSnap.data();
                    cbSignatureUrl = d.signatureImageUrl || null;
                    cbSignerDefaultName = d.signerName || '';
                    const signerInput = document.getElementById('cb-signer');
                    if (signerInput && !signerInput.value.trim() && cbSignerDefaultName) {
                        signerInput.value = cbSignerDefaultName;
                    }
                    cbRenderPreview();
                }
            } catch (err) {
                console.error('Imzo sozlamalarini yuklashda xatolik:', err);
            }
        })();

        document.querySelectorAll('#cb-type-btns [data-cb-type]').forEach((btn) => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#cb-type-btns [data-cb-type]').forEach((b) => b.classList.remove('active'));
                btn.classList.add('active');
                cbUpdateFieldVisibility();
                cbMarkDirty();
                cbRenderPreview();
            });
        });
        // Pechat tanlash tugmalari (uslublar js/cert-stamp.js dan olinadi; tanlov eslab qolinadi)
        try { cbStampStyle = localStorage.getItem('cb-stamp-style') || 'classic'; } catch (e) { /* ignore */ }
        if (window.ZiyomapStamp && Array.isArray(window.ZiyomapStamp.styles)) {
            const stampStyles = window.ZiyomapStamp.styles;
            if (!stampStyles.some((st) => st.id === cbStampStyle)) cbStampStyle = 'classic';
            const dateField = document.getElementById('cb-date')?.closest('.field');
            if (dateField && !document.getElementById('cb-stamp-btns')) {
                const wrap = document.createElement('div');
                wrap.className = 'field';
                wrap.innerHTML = '<label>Pechat</label><div id="cb-stamp-btns" style="display:flex;gap:8px;flex-wrap:wrap"></div>';
                dateField.parentNode.insertBefore(wrap, dateField);
                const box = wrap.querySelector('#cb-stamp-btns');
                stampStyles.forEach((st) => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'contest-filter-btn' + (st.id === cbStampStyle ? ' active' : '');
                    b.dataset.cbStamp = st.id;
                    b.textContent = st.label;
                    b.addEventListener('click', () => {
                        cbStampStyle = st.id;
                        try { localStorage.setItem('cb-stamp-style', st.id); } catch (e) { /* ignore */ }
                        box.querySelectorAll('[data-cb-stamp]').forEach((x) => x.classList.toggle('active', x === b));
                        cbRenderPreview();
                    });
                    box.appendChild(b);
                });
            }
        }

        cbInitLogos();
        cbInitBulk();
        cbInitOffline();
        cbInitArchive();

        cbUpdateFieldVisibility();

        ['cb-fullname', 'cb-contest', 'cb-score', 'cb-reason', 'cb-parent-name', 'cb-child-name', 'cb-thanks-text', 'cb-date', 'cb-signer'].forEach((id) => {
            document.getElementById(id)?.addEventListener('input', () => {
                cbMarkDirty();
                cbRenderPreview();
            });
        });

        document.getElementById('cb-thanks-template-btn')?.addEventListener('click', () => {
            document.getElementById('cb-thanks-text').value = cbDefaultThanksText(
                document.getElementById('cb-parent-name').value.trim(),
                document.getElementById('cb-child-name').value.trim()
            );
            cbMarkDirty();
            cbRenderPreview();
        });

        document.getElementById('cb-gen-num-btn')?.addEventListener('click', () => {
            document.getElementById('cb-certnum').value = cbGenCertNumber();
            cbMarkDirty();
            cbRenderPreview();
        });

        document.getElementById('cb-save-btn')?.addEventListener('click', async () => {
            const data = cbCollectData();
            const theme = CB_THEMES[data.type];
            const kind = theme.kind || 'rank';

            if (kind === 'thanks') {
                if (!data.parentName || !data.childName) {
                    cbSetStatus('Ota-ona F.I.Sh. va farzand ismini to\u2018ldiring.', 'error');
                    return;
                }
            } else if (kind === 'encourage') {
                if (!data.fullName || !data.reason) {
                    cbSetStatus('Ismi va sababni to\u2018ldiring.', 'error');
                    return;
                }
            } else if (!data.fullName || !data.contestTitle) {
                cbSetStatus('Ismi va tanlov nomini to\u2018ldiring.', 'error');
                return;
            }
            if (!data.certNumber) {
                data.certNumber = cbGenCertNumber();
                document.getElementById('cb-certnum').value = data.certNumber;
            }
            const btn = document.getElementById('cb-save-btn');
            btn.disabled = true;
            try {
                const payload = {
                    certType: data.type,
                    isWinner: kind === 'rank',
                    rank: kind === 'rank' ? theme.rank : null,
                    issuedDateText: cbFmtDate(data.dateStr),
                    issuedAt: serverTimestamp(),
                    manual: true,
                    stampStyle: data.stampStyle || 'classic',
                };
                if (kind === 'thanks') {
                    payload.fullName = data.parentName;
                    payload.parentName = data.parentName;
                    payload.childName = data.childName;
                    payload.thanksText = data.thanksText || cbDefaultThanksText(data.parentName, data.childName);
                    payload.contestTitle = null;
                    payload.score = null;
                } else {
                    payload.fullName = data.fullName;
                    payload.contestTitle = data.contestTitle || null;
                    payload.score = data.score ? Number(data.score) : null;
                    payload.reason = kind === 'encourage' ? (data.reason || null) : null;
                }
                await setDoc(doc(db, 'certificates', data.certNumber), payload, { merge: true });
                cbSaved = true;
                document.getElementById('cb-print-btn').disabled = false;
                document.getElementById('cb-pptx-btn').disabled = false;
                document.getElementById('cb-print-btn').title = '';
                document.getElementById('cb-pptx-btn').title = '';
                cbSetStatus('Saqlandi \u2014 QR kod endi haqiqiy va tekshiriladi.', 'success');
                cbRenderPreview();
            } catch (err) {
                console.error('Sertifikatni saqlashda xatolik:', err);
                cbSetStatus('Saqlashda xatolik yuz berdi.', 'error');
            } finally {
                btn.disabled = false;
            }
        });

        document.getElementById('cb-print-btn')?.addEventListener('click', () => {
            if (!cbSaved) return;
            const data = cbCollectData();
            const w = window.open('', '_blank');
            if (!w) return;
            w.document.write(cbBuildCertHtml(data, true));
            w.document.close();
        });

        document.getElementById('cb-pptx-btn')?.addEventListener('click', async () => {
            if (!cbSaved) return;
            const pbtn = document.getElementById('cb-pptx-btn');
            pbtn.disabled = true;
            try {
                cbSetStatus('PPTX tayyorlanmoqda...', 'info');
                await cbLoadScript('https://cdn.jsdelivr.net/gh/gitbrent/pptxgenjs@3.12.0/dist/pptxgen.bundle.js');
                await cbLoadScript('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js');

                const data = cbCollectData();
                const theme = CB_THEMES[data.type];
                const origin = window.location.origin;
                const verifyUrl = `${origin}/tasdiqlash.html?id=${encodeURIComponent(data.certNumber)}`;

                // Haqiqiy QR'ni vaqtinchalik yashirin konteynerda render qilib, rasmga aylantiramiz
                const qrHost = document.createElement('div');
                qrHost.style.cssText = 'position:fixed;left:-9999px;top:-9999px';
                document.body.appendChild(qrHost);
                // eslint-disable-next-line no-undef
                new QRCode(qrHost, { text: verifyUrl, width: 240, height: 240 });
                await new Promise((r) => setTimeout(r, 150));
                const qrCanvas = qrHost.querySelector('canvas');
                const qrDataUrl = qrCanvas ? qrCanvas.toDataURL('image/png') : null;
                document.body.removeChild(qrHost);

                // Pechat (PNG) — imzo ostida, yarim shaffof va biroz qiyshiq joylashadi
                let stampPng = null;
                try {
                    if (window.ZiyomapStamp) {
                        stampPng = await window.ZiyomapStamp.png({ color: CB_THEMES[cbCollectData().type].deep, year: window.ZiyomapStamp.yearFrom(cbCollectData().dateStr), style: cbCollectData().stampStyle });
                    }
                } catch (e) { console.error('Pechat yaratilmadi:', e); }

                // eslint-disable-next-line no-undef
                const pres = new PptxGenJS();
                pres.defineLayout({ name: 'CERT_A4L', width: 11.69, height: 8.27 });
                pres.layout = 'CERT_A4L';
                const W = 11.69, H = 8.27, CX = W / 2;

                function lighten(hex, amt) {
                    const r = parseInt(hex.substr(1, 2), 16), g = parseInt(hex.substr(3, 2), 16), b = parseInt(hex.substr(5, 2), 16);
                    const mix = (c) => Math.round(c + (255 - c) * amt);
                    const toHex = (c) => c.toString(16).padStart(2, '0').toUpperCase();
                    return toHex(mix(r)) + toHex(mix(g)) + toHex(mix(b));
                }
                const border = theme.border.replace('#', '');
                const ring = theme.ring.replace('#', '');
                const deep = theme.deep.replace('#', '');
                const textC = theme.text.replace('#', '');

                const slide = pres.addSlide();
                slide.background = { color: 'FFFCF0' };
                slide.addShape('roundRect', { x: 0.28, y: 0.28, w: W - 0.56, h: H - 0.56, rectRadius: 0.07, fill: { type: 'none' }, line: { color: border, width: 2.25 } });
                slide.addShape('roundRect', { x: 0.42, y: 0.42, w: W - 0.84, h: H - 0.84, rectRadius: 0.05, fill: { type: 'none' }, line: { color: ring, width: 1.5 } });

                slide.addImage({ path: `${origin}/images/nav-icon.png`, x: CX - 1.9, y: H / 2 - 1.9, w: 3.8, h: 3.8, transparency: 88 });

                const logoY = 0.62;
                let lx = 0.68;
                slide.addImage({ path: `${origin}/images/nav-icon.png`, x: lx, y: logoY, w: 0.5, h: 0.5 });
                slide.addText('ZIYOMAP', { x: lx - 0.25, y: logoY + 0.52, w: 1.0, h: 0.22, align: 'center', fontFace: 'Cambria', fontSize: 7, bold: true, color: deep, charSpacing: 1, isTextBox: true, margin: 0 });
                lx += 0.72;
                slide.addImage({ path: `${origin}/images/cert-icon-right.png`, x: lx, y: logoY, w: 0.5, h: 0.5 });
                slide.addText('REJA', { x: lx - 0.25, y: logoY + 0.52, w: 1.0, h: 0.22, align: 'center', fontFace: 'Cambria', fontSize: 7, bold: true, color: deep, charSpacing: 1, isTextBox: true, margin: 0 });
                lx += 0.8;
                slide.addImage({ path: `${origin}/images/logo-full.png`, x: lx, y: logoY + 0.03, w: 1.55, h: 0.45 });
                lx += 1.77;
                slide.addImage({ path: `${origin}/images/cert-logo-ziyomap-mark.png`, x: lx, y: logoY, w: 0.5, h: 0.5 });
                slide.addText('ZIYOMARKET', { x: lx - 0.5, y: logoY + 0.52, w: 1.5, h: 0.22, align: 'center', fontFace: 'Cambria', fontSize: 7, bold: true, color: deep, charSpacing: 1, isTextBox: true, margin: 0 });
                // Qo'shimcha logotiplar (admin yuklagan) — 4 ta asosiy logo ostidagi alohida qatorda (HTML dagi kabi)
                let row2x = 0.68;
                (cbExtraLogos || []).filter((l) => l && l.enabled !== false && l.dataUrl).slice(0, 2).forEach((l) => {
                    const ratio = l.w && l.h ? l.w / l.h : 1;
                    const lw = Math.max(0.3, Math.min(0.5 * ratio, 0.9));
                    const y2 = logoY + 0.85;
                    slide.addImage({ data: l.dataUrl, x: row2x, y: y2, w: lw, h: 0.5 });
                    if (l.caption) {
                        slide.addText(String(l.caption).toUpperCase(), { x: row2x - 0.2, y: y2 + 0.52, w: lw + 0.4, h: 0.22, align: 'center', fontFace: 'Cambria', fontSize: 7, bold: true, color: deep, charSpacing: 1, isTextBox: true, margin: 0 });
                    }
                    row2x += lw + 0.25;
                });

                const medalD = 0.85, medalX = CX - medalD / 2, medalY = 0.62;
                slide.addShape('ellipse', { x: medalX, y: medalY, w: medalD, h: medalD, fill: { color: ring }, line: { color: border, width: 2.5 } });
                if (theme.rank) {
                    slide.addText(String(theme.rank), { x: medalX, y: medalY, w: medalD, h: medalD, align: 'center', valign: 'middle', fontFace: 'Cambria', fontSize: 30, bold: true, color: deep, isTextBox: true, margin: 0 });
                } else {
                    slide.addShape('star5', { x: medalX + medalD * 0.22, y: medalY + medalD * 0.22, w: medalD * 0.56, h: medalD * 0.56, fill: { color: deep }, line: { type: 'none' } });
                }
                slide.addShape('triangle', { x: CX - 0.32, y: medalY + medalD - 0.06, w: 0.22, h: 0.42, fill: { color: border }, line: { type: 'none' }, rotate: 180 });
                slide.addShape('triangle', { x: CX + 0.10, y: medalY + medalD - 0.06, w: 0.22, h: 0.42, fill: { color: deep }, line: { type: 'none' }, rotate: 180 });

                const brandY = medalY + medalD + 0.14;
                slide.addShape('line', { x: CX - 1.05, y: brandY + 0.12, w: 0.45, h: 0, line: { color: border, width: 1 } });
                slide.addText('ZIYOMAP', { x: CX - 1.6, y: brandY, w: 3.2, h: 0.26, align: 'center', fontFace: 'Cambria', fontSize: 13, bold: true, color: deep, charSpacing: 5, isTextBox: true, margin: 0 });
                slide.addShape('line', { x: CX + 0.60, y: brandY + 0.12, w: 0.45, h: 0, line: { color: border, width: 1 } });

                slide.addText(theme.label, { x: 0.8, y: brandY + 0.32, w: W - 1.6, h: 0.62, align: 'center', fontFace: 'Cambria', fontSize: 34, bold: true, color: deep, charSpacing: 3, isTextBox: true, margin: 0 });

                const givenY = brandY + 1.02;
                slide.addText('USHBU HUJJAT QUYIDAGI SHAXSGA TAQDIM ETILADI', { x: 1.0, y: givenY, w: W - 2.0, h: 0.24, align: 'center', fontFace: 'Calibri', fontSize: 10.5, color: lighten('#' + textC, 0.35), charSpacing: 2, isTextBox: true, margin: 0 });

                const nameY = givenY + 0.36;
                const pptxDisplayName = theme.kind === 'thanks' ? (data.parentName || '[ Ota-ona F.I.Sh. ]') : (data.fullName || '[ Ishtirokchining F.I.Sh. ]');
                slide.addText(pptxDisplayName, { x: 1.2, y: nameY, w: W - 2.4, h: 0.52, align: 'center', fontFace: 'Cambria', fontSize: 26, bold: true, color: deep, isTextBox: true, margin: 0 });
                slide.addShape('line', { x: CX - 2.2, y: nameY + 0.56, w: 4.4, h: 0, line: { color: border, width: 1.5 } });

                const bodyY = nameY + 0.72;
                let mainRuns;
                if (theme.kind === 'thanks') {
                    const thanksBody = data.thanksText || cbDefaultThanksText(data.parentName, data.childName);
                    mainRuns = [{ text: thanksBody, options: {} }];
                } else if (theme.kind === 'encourage') {
                    const reasonText = data.reason || "faol ishtiroki va yuqori natijalari";
                    mainRuns = data.contestTitle
                        ? [{ text: data.contestTitle, options: { bold: true } }, { text: ` doirasida ${reasonText}\n`, options: {} }, { text: 'uchun taqdirlanadi', options: {} }]
                        : [{ text: `${reasonText}\n`, options: {} }, { text: 'uchun taqdirlanadi', options: {} }];
                } else if (theme.kind === 'rank') {
                    mainRuns = [{ text: data.contestTitle || '[ Tanlov nomi ]', options: { bold: true } }, { text: ' tanlovida\n', options: {} }, { text: CB_RANK_WORD[theme.rank], options: { bold: true, color: deep } }, { text: 'ni egallagani uchun taqdim etiladi', options: {} }];
                } else {
                    mainRuns = [{ text: data.contestTitle || '[ Tanlov nomi ]', options: { bold: true } }, { text: ' tanlovida faol ishtirok etganligi uchun taqdim etiladi', options: {} }];
                }
                slide.addText(mainRuns, { x: CX - 3.6, y: bodyY, w: 7.2, h: theme.kind === 'thanks' ? 1.6 : 0.62, align: 'center', fontFace: 'Calibri', fontSize: theme.kind === 'thanks' ? 11.5 : 13, color: textC, lineSpacing: theme.kind === 'thanks' ? 17 : 20, isTextBox: true, margin: 0 });

                if (data.score && theme.kind !== 'thanks') {
                    slide.addText(`Umumiy natija: ${data.score} ball`, { x: CX - 2, y: bodyY + 0.66, w: 4, h: 0.26, align: 'center', fontFace: 'Calibri', fontSize: 11, bold: true, color: deep, charSpacing: 0.5, isTextBox: true, margin: 0 });
                }

                const footY = H - 2.05, colW = 2.6, gap = 0.35, footX0 = CX - (colW * 3 + gap * 2) / 2;
                const c1x = footX0;
                if (stampPng) {
                    const stSize = 0.9;
                    slide.addImage({ data: stampPng, x: c1x + colW / 2 - stSize / 2 + 0.15, y: footY - 0.5, w: stSize, h: stSize, rotate: 348, transparency: 8 });
                }
                if (cbSignatureUrl) {
                    const sigW = 1.3, sigH = 0.36;
                    slide.addImage({ data: cbSignatureUrl, x: c1x + colW / 2 - sigW / 2, y: footY + 0.02, w: sigW, h: sigH, sizing: { type: 'contain', w: sigW, h: sigH } });
                }
                slide.addShape('line', { x: c1x + 0.3, y: footY + 0.42, w: colW - 0.6, h: 0, line: { color: deep, width: 1.5 } });
                slide.addText(cbFmtDate(data.dateStr) || '[ Sana ]', { x: c1x, y: footY + 0.46, w: colW, h: 0.24, align: 'center', fontFace: 'Calibri', fontSize: 11, bold: true, color: textC, isTextBox: true, margin: 0 });
                slide.addText('Berilgan sana', { x: c1x, y: footY + 0.70, w: colW, h: 0.22, align: 'center', fontFace: 'Calibri', fontSize: 9, color: lighten('#' + textC, 0.3), isTextBox: true, margin: 0 });

                const c2x = footX0 + colW + gap, qrSize = 0.62;
                if (qrDataUrl) {
                    slide.addImage({ data: qrDataUrl, x: c2x + colW / 2 - qrSize / 2, y: footY + 0.06, w: qrSize, h: qrSize });
                }
                slide.addText('Haqiqiyligini tekshirish', { x: c2x, y: footY + 0.72, w: colW, h: 0.22, align: 'center', fontFace: 'Calibri', fontSize: 9, color: lighten('#' + textC, 0.3), isTextBox: true, margin: 0 });

                const c3x = footX0 + (colW + gap) * 2;
                slide.addText(data.signer || 'Ziyomap', { x: c3x, y: footY + 0.16, w: colW, h: 0.24, align: 'center', fontFace: 'Calibri', fontSize: 11, bold: true, color: textC, isTextBox: true, margin: 0 });
                slide.addShape('line', { x: c3x + 0.3, y: footY + 0.42, w: colW - 0.6, h: 0, line: { color: deep, width: 1.5 } });
                slide.addText('ZIYOMAP', { x: c3x, y: footY + 0.46, w: colW, h: 0.22, align: 'center', fontFace: 'Calibri', fontSize: 9, bold: true, color: lighten('#' + textC, 0.3), charSpacing: 2, isTextBox: true, margin: 0 });

                slide.addText(data.certNumber, { x: CX - 2, y: H - 0.55, w: 4, h: 0.22, align: 'center', fontFace: 'Calibri', fontSize: 9, color: lighten('#' + textC, 0.45), charSpacing: 1, isTextBox: true, margin: 0 });

                await pres.writeFile({ fileName: `${data.certNumber}.pptx` });
                cbSetStatus('PPTX yuklandi.', 'success');
            } catch (err) {
                console.error('PPTX yaratishda xatolik:', err);
                cbSetStatus('PPTX yaratishda xatolik yuz berdi.', 'error');
            } finally {
                document.getElementById('cb-pptx-btn').disabled = false;
            }
        });

        cbRenderPreview();
    }

    if (document.getElementById('panel-certbuilder')) {
        cbInit();
    }
})();

/* ══════════════════════════════════════════════════════════════
   OBUNA BO'LIMI BOSHQARUVI (site-content/obuna-settings)
   ══════════════════════════════════════════════════════════════ */
(function () {
    const wrap = document.getElementById('obuna-plans-wrap');
    if (!wrap) return;

    const PLAN_COUNT = 4;
    for (let i = 0; i < PLAN_COUNT; i++) {
        const div = document.createElement('div');
        div.style.cssText = 'border:1px solid var(--border);border-radius:14px;padding:14px 16px';
        div.innerHTML = `
            <label style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:10px;cursor:pointer">
                <input type="checkbox" id="obuna-p${i}-active" style="width:auto"> ${i + 1}-reja faol
            </label>
            <div class="field"><label>Reja nomi</label><input type="text" id="obuna-p${i}-name" placeholder="Masalan: Premium"></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <div class="field"><label>Narxi (hozirgi, chegirma bilan)</label><input type="text" id="obuna-p${i}-price" placeholder="Masalan: 49 000 so'm yoki Bepul"></div>
                <div class="field"><label>Davri</label><input type="text" id="obuna-p${i}-period" placeholder="Masalan: oyiga"></div>
            </div>
            <div class="field">
                <label>Asl narx (chegirmagacha, ixtiyoriy)</label>
                <input type="text" id="obuna-p${i}-oldprice" placeholder="Masalan: 79 000 so'm — chegirma bo'lmasa bo'sh qoldiring">
                <p style="color:var(--muted);font-size:0.78rem;margin-top:6px">To'ldirilsa, sahifada bu narx <s>chizib qo'yiladi</s> va chegirma foizi avtomatik hisoblab ko'rsatiladi.</p>
            </div>
            <div class="field"><label>Xususiyatlari (har birini alohida qatorga yozing)</label><textarea id="obuna-p${i}-features" placeholder="Barcha laboratoriya darslariga kirish&#10;Tanlovlarda ustuvor ro'yxatdan o'tish&#10;Reklamasiz interfeys"></textarea></div>
            <div style="background:#f8fafc;border-radius:10px;padding:10px 12px;margin-bottom:12px">
                <p style="font-size:0.78rem;font-weight:700;color:var(--muted);margin:0 0 8px">AI va tanlov cheklovlari (ixtiyoriy — bo'sh qoldirsangiz "cheklovsiz" deb hisoblanadi)</p>
                <table style="width:100%;border-collapse:collapse;font-size:0.78rem">
                    <tr style="color:var(--muted)">
                        <td style="padding:4px 6px 6px 0"></td>
                        <td style="padding:4px 6px 6px;text-align:center">Kuniga</td>
                        <td style="padding:4px 0 6px;text-align:center">Oyiga</td>
                    </tr>
                    <tr>
                        <td style="padding:4px 6px 4px 0;white-space:nowrap">📄 Dars ishlanmasi</td>
                        <td style="padding:4px 3px"><input type="number" min="0" id="obuna-p${i}-lesson-daily" placeholder="—" style="text-align:center"></td>
                        <td style="padding:4px 0 4px 3px"><input type="number" min="0" id="obuna-p${i}-lesson-monthly" placeholder="—" style="text-align:center"></td>
                    </tr>
                    <tr>
                        <td style="padding:4px 6px 4px 0;white-space:nowrap">📝 AI test generator</td>
                        <td style="padding:4px 3px"><input type="number" min="0" id="obuna-p${i}-quiz-daily" placeholder="—" style="text-align:center"></td>
                        <td style="padding:4px 0 4px 3px"><input type="number" min="0" id="obuna-p${i}-quiz-monthly" placeholder="—" style="text-align:center"></td>
                    </tr>
                    <tr>
                        <td style="padding:4px 6px 4px 0;white-space:nowrap">🔎 Ma'lumot topish</td>
                        <td style="padding:4px 3px"><input type="number" min="0" id="obuna-p${i}-info-daily" placeholder="—" style="text-align:center"></td>
                        <td style="padding:4px 0 4px 3px"><input type="number" min="0" id="obuna-p${i}-info-monthly" placeholder="—" style="text-align:center"></td>
                    </tr>
                    <tr>
                        <td style="padding:4px 6px 4px 0;white-space:nowrap">💬 AI Chat — foto</td>
                        <td style="padding:4px 3px"><input type="number" min="0" id="obuna-p${i}-chatphoto-daily" placeholder="—" style="text-align:center"></td>
                        <td style="padding:4px 0 4px 3px;color:var(--muted);text-align:center">—</td>
                    </tr>
                </table>
                <div class="field" style="margin-top:10px;margin-bottom:0"><label>Nechta pullik tanlovda bepul ishtirok etish mumkin (oyiga)</label><input type="number" min="0" id="obuna-p${i}-freecontests" placeholder="Masalan: 1"></div>
            </div>
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.85rem">
                <input type="checkbox" id="obuna-p${i}-popular" style="width:auto"> "Tavsiya etiladi" belgisi bilan ajratib ko'rsatilsin
            </label>
        `;
        wrap.appendChild(div);
    }

    async function loadObunaSettings() {
        try {
            const snap = await getDoc(doc(db, 'site-content', 'obuna-settings'));
            if (!snap.exists()) return;
            const data = snap.data();
            document.getElementById('obuna-intro').value = data.intro || '';
            document.getElementById('obuna-contact-note').value = data.contactNote || '';
            document.getElementById('obuna-contact-link').value = data.contactLink || '';
            (data.plans || []).forEach((p, i) => {
                if (i >= PLAN_COUNT) return;
                const activeEl = document.getElementById(`obuna-p${i}-active`);
                if (activeEl) activeEl.checked = !!p.active;
                const nameEl = document.getElementById(`obuna-p${i}-name`); if (nameEl) nameEl.value = p.name || '';
                const priceEl = document.getElementById(`obuna-p${i}-price`); if (priceEl) priceEl.value = p.price || '';
                const oldPriceEl = document.getElementById(`obuna-p${i}-oldprice`); if (oldPriceEl) oldPriceEl.value = p.oldPrice || '';
                const periodEl = document.getElementById(`obuna-p${i}-period`); if (periodEl) periodEl.value = p.period || '';
                const featEl = document.getElementById(`obuna-p${i}-features`); if (featEl) featEl.value = (p.features || []).join('\n');
                const limits = p.limits || {};
                const setNum = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
                setNum(`obuna-p${i}-lesson-daily`, limits.lessonDaily);
                setNum(`obuna-p${i}-lesson-monthly`, limits.lessonMonthly);
                setNum(`obuna-p${i}-quiz-daily`, limits.quizDaily);
                setNum(`obuna-p${i}-quiz-monthly`, limits.quizMonthly);
                setNum(`obuna-p${i}-info-daily`, limits.infoDaily);
                setNum(`obuna-p${i}-info-monthly`, limits.infoMonthly);
                setNum(`obuna-p${i}-chatphoto-daily`, limits.chatphotoDaily);
                const freeEl = document.getElementById(`obuna-p${i}-freecontests`); if (freeEl) freeEl.value = p.freeContestsPerMonth ?? '';
                const popEl = document.getElementById(`obuna-p${i}-popular`); if (popEl) popEl.checked = !!p.popular;
            });
        } catch (err) {
            console.error('Obuna sozlamalarini yuklashda xatolik:', err);
        }
    }
    loadObunaSettings();

    document.getElementById('obuna-save-btn')?.addEventListener('click', async () => {
        const statusEl = document.getElementById('obuna-status');
        const btn = document.getElementById('obuna-save-btn');
        btn.disabled = true;
        try {
            const plans = [];
            for (let i = 0; i < PLAN_COUNT; i++) {
                const name = document.getElementById(`obuna-p${i}-name`)?.value.trim();
                if (!name) continue;
                const numOrNull = (id) => {
                    const el = document.getElementById(id);
                    return el && el.value !== '' ? Number(el.value) : null;
                };
                plans.push({
                    active: !!document.getElementById(`obuna-p${i}-active`)?.checked,
                    name,
                    price: document.getElementById(`obuna-p${i}-price`)?.value.trim() || '',
                    oldPrice: document.getElementById(`obuna-p${i}-oldprice`)?.value.trim() || '',
                    period: document.getElementById(`obuna-p${i}-period`)?.value.trim() || '',
                    features: (document.getElementById(`obuna-p${i}-features`)?.value || '')
                        .split('\n').map((s) => s.trim()).filter(Boolean),
                    limits: {
                        lessonDaily: numOrNull(`obuna-p${i}-lesson-daily`),
                        lessonMonthly: numOrNull(`obuna-p${i}-lesson-monthly`),
                        quizDaily: numOrNull(`obuna-p${i}-quiz-daily`),
                        quizMonthly: numOrNull(`obuna-p${i}-quiz-monthly`),
                        infoDaily: numOrNull(`obuna-p${i}-info-daily`),
                        infoMonthly: numOrNull(`obuna-p${i}-info-monthly`),
                        chatphotoDaily: numOrNull(`obuna-p${i}-chatphoto-daily`),
                    },
                    freeContestsPerMonth: numOrNull(`obuna-p${i}-freecontests`),
                    popular: !!document.getElementById(`obuna-p${i}-popular`)?.checked,
                });
            }
            await setDoc(doc(db, 'site-content', 'obuna-settings'), {
                intro: document.getElementById('obuna-intro').value.trim(),
                contactNote: document.getElementById('obuna-contact-note').value.trim(),
                contactLink: document.getElementById('obuna-contact-link').value.trim(),
                plans,
            }, { merge: true });
            if (statusEl) { statusEl.textContent = 'Saqlandi.'; statusEl.style.color = 'var(--green)'; }
        } catch (err) {
            console.error('Obuna sozlamalarini saqlashda xatolik:', err);
            if (statusEl) { statusEl.textContent = 'Saqlashda xatolik yuz berdi.'; statusEl.style.color = 'var(--red)'; }
        } finally {
            btn.disabled = false;
        }
    });
})();

/* ══════════════════════════════════════════════════════════════
   OBUNA SO'ROVLARI (obuna-requests kolleksiyasi)
   ══════════════════════════════════════════════════════════════ */
(function () {
    const tableEl = document.getElementById('obunaRequestsTable');
    if (!tableEl) return;

    function fmtReqDate(ts) {
        if (!ts) return '—';
        const d = ts.toDate ? ts.toDate() : new Date(ts);
        return d.toLocaleDateString('uz-UZ') + ' ' + d.toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
    }

    const STATUS_LABELS = {
        kutilmoqda: '<span class="badge open">KUTILMOQDA</span>',
        faollashtirildi: '<span class="badge closed" style="background:#dcfce7;color:#166534">FAOLLASHTIRILDI</span>',
        'bekor qilindi': '<span class="badge closed">BEKOR QILINDI</span>',
    };

    async function loadObunaRequests() {
        try {
            const snap = await getDocs(query(collection(db, 'obuna-requests'), orderBy('requestedAt', 'desc'), limit(200)));
            if (snap.empty) {
                tableEl.innerHTML = '<div class="empty">Hozircha obuna so\u2018rovlari yo\u2018q.</div>';
                return;
            }
            let rows = '';
            snap.forEach((d) => {
                const r = d.data();
                const statusHtml = STATUS_LABELS[r.status] || escapeHtml(r.status || 'kutilmoqda');
                const actionBtns = r.status === 'kutilmoqda'
                    ? `<div style="display:flex;gap:6px">
                        <button class="btn btn-green" data-activate-req="${d.id}" style="padding:6px 10px;font-size:0.78rem"><i class="fas fa-check"></i> Faollashtirish</button>
                        <button class="btn btn-red" data-reject-req="${d.id}" style="padding:6px 10px;font-size:0.78rem"><i class="fas fa-xmark"></i></button>
                       </div>`
                    : '';
                const tg = r.telegramContact || '';
                const tgHref = tg.startsWith('@') ? `https://t.me/${tg.slice(1)}` : (tg.startsWith('+') || /^\d+$/.test(tg) ? null : (tg.startsWith('http') ? tg : null));
                const tgHtml = tg
                    ? (tgHref ? `<a href="${escapeHtml(tgHref)}" target="_blank" style="color:#0088cc;font-weight:700"><i class="fab fa-telegram"></i> ${escapeHtml(tg)}</a>` : `<span style="font-weight:700">${escapeHtml(tg)}</span>`)
                    : '<span style="color:var(--muted)">—</span>';
                rows += `<tr>
                    <td>${escapeHtml(r.userName || '—')}</td>
                    <td>${escapeHtml(r.userEmail || '—')}</td>
                    <td>${tgHtml}</td>
                    <td><b>${escapeHtml(r.planName || '—')}</b></td>
                    <td>${escapeHtml(r.price || '—')}</td>
                    <td style="white-space:nowrap;font-size:0.8rem;color:var(--muted)">${fmtReqDate(r.requestedAt)}</td>
                    <td>${statusHtml}</td>
                    <td>${actionBtns}</td>
                </tr>`;
            });
            tableEl.innerHTML = `<table>
                <thead><tr><th>Ism</th><th>Email</th><th>Telegram</th><th>Reja</th><th>Narx</th><th>Sana</th><th>Holati</th><th></th></tr></thead>
                <tbody>${rows}</tbody>
            </table>`;

            tableEl.querySelectorAll('[data-activate-req]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const reqId = btn.dataset.activateReq;
                    const reqSnap = await getDoc(doc(db, 'obuna-requests', reqId));
                    if (!reqSnap.exists()) return;
                    const r = reqSnap.data();
                    const defaultExpiry = new Date();
                    defaultExpiry.setMonth(defaultExpiry.getMonth() + 1);
                    const expiryStr = prompt(
                        `"${r.planName}" rejasi ${r.userName || r.userEmail} uchun qachongacha faol bo\u2018lsin?\n(YYYY-MM-DD formatida, bo\u2018sh qoldirsangiz cheksiz)`,
                        defaultExpiry.toISOString().slice(0, 10)
                    );
                    if (expiryStr === null) return; // bekor qilindi
                    btn.disabled = true;
                    try {
                        await updateDoc(doc(db, 'users', r.uid), {
                            planId: r.planIndex,
                            planExpiresAt: expiryStr ? new Date(expiryStr + 'T23:59:59') : null,
                        });
                        await updateDoc(doc(db, 'obuna-requests', reqId), {
                            status: 'faollashtirildi',
                            activatedAt: serverTimestamp(),
                        });
                        loadObunaRequests();
                    } catch (err) {
                        console.error('Obunani faollashtirishda xatolik:', err);
                        alert('Xatolik yuz berdi.');
                        btn.disabled = false;
                    }
                });
            });

            tableEl.querySelectorAll('[data-reject-req]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!confirm('Bu so\u2018rovni bekor qilishni tasdiqlaysizmi?')) return;
                    btn.disabled = true;
                    try {
                        await updateDoc(doc(db, 'obuna-requests', btn.dataset.rejectReq), { status: 'bekor qilindi' });
                        loadObunaRequests();
                    } catch (err) {
                        console.error('So\u2018rovni bekor qilishda xatolik:', err);
                        alert('Xatolik yuz berdi.');
                        btn.disabled = false;
                    }
                });
            });
        } catch (err) {
            console.error('Obuna so\u2018rovlarini yuklashda xatolik:', err);
            tableEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
        }
    }

    loadObunaRequests();
})();

/* ══════════════════════════════════════════════════════════════
   METODLAR BOSHQARUVI (metodlar kolleksiyasi)
   ══════════════════════════════════════════════════════════════ */
(function () {
    const listEl = document.getElementById('metodlarAdminList');
    if (!listEl) return;

    const METOD_FILE_MAX_BYTES = 700 * 1024; // 700 KB
    const CATEGORY_LABELS = {
        'yangi-mavzu': 'Yangi mavzu uchun',
        'mustahkamlash': 'Mavzuni mustahkamlash',
        'refleksiya': 'Dars oxirida (Refleksiya)',
    };

    let pendingFileData = null;
    let pendingFileName = null;

    function metodSetStatus(text, kind) {
        const el = document.getElementById('metod-status');
        if (!el) return;
        el.textContent = text || '';
        el.style.color = kind === 'error' ? 'var(--red)' : kind === 'success' ? 'var(--green)' : 'var(--muted)';
    }

    document.getElementById('metod-file')?.addEventListener('change', (e) => {
        const file = e.target.files[0];
        const statusEl = document.getElementById('metod-file-status');
        if (!file) return;
        if (file.size > METOD_FILE_MAX_BYTES) {
            if (statusEl) { statusEl.textContent = `Fayl juda katta (${Math.round(file.size / 1024)} KB). 700 KB dan kichik fayl tanlang.`; statusEl.style.color = 'var(--red)'; }
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            pendingFileData = reader.result;
            pendingFileName = file.name;
            if (statusEl) { statusEl.textContent = `Tanlandi: ${file.name} (${Math.round(file.size / 1024)} KB)`; statusEl.style.color = 'var(--muted)'; }
        };
        reader.readAsDataURL(file);
    });

    function resetMetodForm() {
        document.getElementById('metod-title').value = '';
        document.getElementById('metod-category').value = 'yangi-mavzu';
        document.getElementById('metod-difficulty').value = 'Oddiy';
        document.getElementById('metod-duration').value = '';
        document.getElementById('metod-description').value = '';
        document.getElementById('metod-equipment').value = '';
        document.getElementById('metod-steps').value = '';
        document.getElementById('metod-file').value = '';
        document.getElementById('metod-file-status').textContent = '';
        document.getElementById('metod-edit-id').value = '';
        document.getElementById('metod-save-btn').innerHTML = '<i class="fas fa-check"></i> Qo\u2018shish';
        document.getElementById('metod-cancel-edit-btn').style.display = 'none';
        pendingFileData = null;
        pendingFileName = null;
    }

    document.getElementById('metod-cancel-edit-btn')?.addEventListener('click', resetMetodForm);

    async function loadMetodlarAdminList() {
        listEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
        try {
            const snap = await getDocs(query(collection(db, 'metodlar'), orderBy('createdAt', 'desc')));
            if (snap.empty) {
                listEl.innerHTML = '<div class="empty">Hali admin panel orqali metod qo\u2018shilmagan. (Saytdagi asosiy metodlar ro\u2018yxati alohida saqlanadi va bu yerda ko\u2018rinmaydi.)</div>';
                return;
            }
            let html = '';
            snap.forEach((d) => {
                const m = d.data();
                html += `<div style="border:1px solid var(--border);border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px">
                    <div style="min-width:0">
                        <div style="font-weight:700;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(m.title || '(nomsiz)')}</div>
                        <div style="font-size:0.76rem;color:var(--muted)">${escapeHtml(CATEGORY_LABELS[m.category] || m.category || '')}${m.fileName ? ' \u2022 \uD83D\uDCCE ' + escapeHtml(m.fileName) : ''}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-shrink:0">
                        <button class="btn btn-primary" data-metod-edit="${d.id}" style="padding:6px 10px;font-size:0.76rem"><i class="fas fa-pen"></i></button>
                        <button class="btn btn-red" data-metod-delete="${d.id}" style="padding:6px 10px;font-size:0.76rem"><i class="fas fa-trash"></i></button>
                    </div>
                </div>`;
            });
            listEl.innerHTML = html;

            listEl.querySelectorAll('[data-metod-edit]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const id = btn.dataset.metodEdit;
                    const mSnap = await getDoc(doc(db, 'metodlar', id));
                    if (!mSnap.exists()) return;
                    const m = mSnap.data();
                    document.getElementById('metod-title').value = m.title || '';
                    document.getElementById('metod-category').value = m.category || 'yangi-mavzu';
                    document.getElementById('metod-difficulty').value = m.difficulty || 'Oddiy';
                    document.getElementById('metod-duration').value = m.duration || '';
                    document.getElementById('metod-description').value = m.description || '';
                    document.getElementById('metod-equipment').value = (m.equipment || []).join(', ');
                    document.getElementById('metod-steps').value = (m.steps || []).join('\n');
                    document.getElementById('metod-edit-id').value = id;
                    pendingFileData = null;
                    pendingFileName = m.fileName || null;
                    document.getElementById('metod-file').value = '';
                    document.getElementById('metod-file-status').textContent = m.fileName ? `Joriy fayl: ${m.fileName} (yangi fayl tanlasangiz almashadi)` : '';
                    document.getElementById('metod-save-btn').innerHTML = '<i class="fas fa-check"></i> O\u2018zgarishlarni saqlash';
                    document.getElementById('metod-cancel-edit-btn').style.display = '';
                    document.getElementById('metod-title').scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
            });

            listEl.querySelectorAll('[data-metod-delete]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!confirm('Ushbu metodni o\u2018chirishni tasdiqlaysizmi?')) return;
                    btn.disabled = true;
                    try {
                        await deleteDoc(doc(db, 'metodlar', btn.dataset.metodDelete));
                        loadMetodlarAdminList();
                    } catch (err) {
                        console.error('Metodni o\u2018chirishda xatolik:', err);
                        alert('O\u2018chirishda xatolik yuz berdi.');
                        btn.disabled = false;
                    }
                });
            });
        } catch (err) {
            console.error('Metodlarni yuklashda xatolik:', err);
            listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
        }
    }
    loadMetodlarAdminList();

    document.getElementById('metod-save-btn')?.addEventListener('click', async () => {
        const title = document.getElementById('metod-title').value.trim();
        const description = document.getElementById('metod-description').value.trim();
        if (!title || !description) {
            metodSetStatus('Metod nomi va tavsifini to\u2018ldiring.', 'error');
            return;
        }
        const category = document.getElementById('metod-category').value;
        const editId = document.getElementById('metod-edit-id').value;
        const btn = document.getElementById('metod-save-btn');
        btn.disabled = true;
        try {
            const payload = {
                title,
                category,
                categoryLabel: CATEGORY_LABELS[category] || category,
                difficulty: document.getElementById('metod-difficulty').value,
                duration: document.getElementById('metod-duration').value.trim(),
                description,
                equipment: document.getElementById('metod-equipment').value.split(',').map((s) => s.trim()).filter(Boolean),
                steps: document.getElementById('metod-steps').value.split('\n').map((s) => s.trim()).filter(Boolean),
            };
            if (pendingFileData) {
                payload.fileUrl = pendingFileData;
                payload.fileName = pendingFileName;
            } else if (!editId) {
                payload.fileUrl = null;
                payload.fileName = null;
            }
            if (editId) {
                await updateDoc(doc(db, 'metodlar', editId), payload);
            } else {
                payload.createdAt = serverTimestamp();
                await setDoc(doc(collection(db, 'metodlar')), payload);
            }
            metodSetStatus(editId ? 'O\u2018zgarishlar saqlandi.' : 'Metod qo\u2018shildi.', 'success');
            resetMetodForm();
            loadMetodlarAdminList();
        } catch (err) {
            console.error('Metodni saqlashda xatolik:', err);
            metodSetStatus('Saqlashda xatolik yuz berdi.', 'error');
        } finally {
            btn.disabled = false;
        }
    });
})();

/* ══════════════════════════════════════════════════════════════
   O'YINLAR UCHUN SAVOLLAR YUKLASH (oyin-savollar kolleksiyasi)
   ══════════════════════════════════════════════════════════════ */
(function () {
    const listEl = document.getElementById('oyinSavollarList');
    if (!listEl) return;

    const GAME_LABELS = {
        quiz: 'Test (Viktorina)',
        flashcard: 'Flashcard',
        tezkor: 'Tezkor savol-javob',
        puzzle: "So'z topish",
        memory: 'Xotira (juftlik)',
    };

    const FORMAT_HINTS = {
        quiz: '[\n  { "q": "Savol matni?", "a": 0, "o": ["To\'g\'ri javob","2-variant","3-variant","4-variant"],\n    "e": "Izoh (ixtiyoriy)", "d": "easy" }\n]\n("a" — to\'g\'ri javobning "o" massividagi indeksi, 0 dan boshlanadi)',
        flashcard: '[\n  { "q": "Old tomon matni", "a": "Orqa tomon (javob) matni" }\n]',
        tezkor: '[\n  { "q": "Qisqa savol", "a": "Qisqa javob" }\n]',
        puzzle: '[\n  { "word": "PROTON", "hint": "Ta\'rif yoki maslahat matni" }\n]',
        memory: '[\n  { "term": "F = ma", "definition": "Nyuton II qonuni" }\n]',
    };

    function updateFormatHint() {
        const type = document.getElementById('oyin-game-type').value;
        document.getElementById('oyin-format-hint').textContent = 'Namuna format:\n' + (FORMAT_HINTS[type] || '');
    }
    document.getElementById('oyin-game-type')?.addEventListener('change', updateFormatHint);
    updateFormatHint();

    let pendingItems = null;

    document.getElementById('oyin-json-file')?.addEventListener('change', (e) => {
        const file = e.target.files[0];
        const statusEl = document.getElementById('oyin-file-status');
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(reader.result);
                if (!Array.isArray(parsed) || !parsed.length) {
                    throw new Error("JSON fayl bo'sh bo'lmagan massiv (array) bo'lishi kerak.");
                }
                pendingItems = parsed;
                statusEl.textContent = `Tayyor: ${file.name} — ${parsed.length} ta element topildi.`;
                statusEl.style.color = 'var(--green)';
            } catch (err) {
                pendingItems = null;
                statusEl.textContent = "Fayl JSON formatida emas yoki noto'g'ri tuzilgan: " + err.message;
                statusEl.style.color = 'var(--red)';
            }
        };
        reader.readAsText(file);
    });

    async function loadOyinSavollarList() {
        listEl.innerHTML = '<div class="empty">Yuklanmoqda...</div>';
        try {
            const snap = await getDocs(collection(db, 'oyin-savollar'));
            if (snap.empty) {
                listEl.innerHTML = '<div class="empty">Hali hech narsa yuklanmagan.</div>';
                return;
            }
            let html = '';
            snap.forEach((d) => {
                const data = d.data();
                html += `<div style="border:1px solid var(--border);border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px">
                    <div>
                        <div style="font-weight:700;font-size:0.88rem">${escapeHtml(GAME_LABELS[data.gameType] || data.gameType)} \u2014 ${escapeHtml(data.subject)}</div>
                        <div style="font-size:0.76rem;color:var(--muted)">${(data.items || []).length} ta element</div>
                    </div>
                    <button class="btn btn-red" data-oyin-delete="${d.id}" style="padding:6px 10px;font-size:0.76rem"><i class="fas fa-trash"></i></button>
                </div>`;
            });
            listEl.innerHTML = html;
            listEl.querySelectorAll('[data-oyin-delete]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    if (!confirm("Ushbu savollar to'plamini o'chirishni tasdiqlaysizmi?")) return;
                    btn.disabled = true;
                    try {
                        await deleteDoc(doc(db, 'oyin-savollar', btn.dataset.oyinDelete));
                        loadOyinSavollarList();
                    } catch (err) {
                        console.error("O'yin savollarini o'chirishda xatolik:", err);
                        alert("O'chirishda xatolik yuz berdi.");
                        btn.disabled = false;
                    }
                });
            });
        } catch (err) {
            console.error("O'yin savollarini yuklashda xatolik:", err);
            listEl.innerHTML = '<div class="empty">Yuklashda xatolik.</div>';
        }
    }
    loadOyinSavollarList();

    document.getElementById('oyin-upload-btn')?.addEventListener('click', async () => {
        const gameType = document.getElementById('oyin-game-type').value;
        const subject = document.getElementById('oyin-subject').value.trim().toLowerCase();
        const statusEl = document.getElementById('oyin-status');
        if (!subject) {
            statusEl.textContent = "Fan nomini kiriting.";
            statusEl.style.color = 'var(--red)';
            return;
        }
        if (!pendingItems) {
            statusEl.textContent = "Avval to'g'ri JSON fayl tanlang.";
            statusEl.style.color = 'var(--red)';
            return;
        }
        const btn = document.getElementById('oyin-upload-btn');
        btn.disabled = true;
        const docId = `${gameType}_${subject}`;
        try {
            const existingSnap = await getDoc(doc(db, 'oyin-savollar', docId));
            let finalItems = pendingItems;
            if (existingSnap.exists()) {
                finalItems = [...(existingSnap.data().items || []), ...pendingItems];
            }
            await setDoc(doc(db, 'oyin-savollar', docId), {
                gameType,
                subject,
                items: finalItems,
                updatedAt: serverTimestamp(),
            }, { merge: true });
            statusEl.textContent = `Saqlandi! Endi "${subject}" fanida jami ${finalItems.length} ta element bor.`;
            statusEl.style.color = 'var(--green)';
            pendingItems = null;
            document.getElementById('oyin-json-file').value = '';
            document.getElementById('oyin-file-status').textContent = '';
            loadOyinSavollarList();
        } catch (err) {
            console.error("O'yin savollarini saqlashda xatolik:", err);
            statusEl.textContent = 'Saqlashda xatolik yuz berdi.';
            statusEl.style.color = 'var(--red)';
        } finally {
            btn.disabled = false;
        }
    });
})();

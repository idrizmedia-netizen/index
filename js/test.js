import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import {
    getFirestore,
    doc,
    updateDoc,
    increment,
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
const authReady = new Promise((resolve) => {
    const unsub = onAuthStateChanged(authInst, () => {
        unsub();
        resolve();
    });
});

const gate = document.getElementById('gate');
const appEl = document.getElementById('app');
const topBar = document.getElementById('topBar');
const testTitleBar = document.getElementById('testTitleBar');
const timerBadge = document.getElementById('timerBadge');
const introCard = document.getElementById('introCard');
const questionsCard = document.getElementById('questionsCard');
const resultCard = document.getElementById('resultCard');
const msgCard = document.getElementById('msgCard');

const params = new URLSearchParams(window.location.search);
const contestId = params.get('contest');

let currentUser = null;
let testMeta = null;      // { title, timeLimitMinutes } — server beradi
let questionsList = [];    // shu urinish savollari (to'g'ri javobsiz), tartib bilan
let attemptRef = null;
let answers = [];
let timerInterval = null;
let submitted = false;

function showMsg(title, desc) {
    gate.style.display = 'none';
    appEl.style.display = 'block';
    msgCard.style.display = 'block';
    document.getElementById('msgTitle').textContent = title;
    document.getElementById('msgDesc').textContent = desc;
}

function esc(str) {
    const d = document.createElement('div');
    d.textContent = str == null ? '' : String(str);
    return d.innerHTML;
}

// Barcha test amallari serverda: /api/test (kirish tekshiruvi, savollar, baholash)
async function callApi(action, extra) {
    if (!window.ZiyomapApiFetch) {
        const e = new Error('Sahifa to\u2018liq yuklanmadi. Yangilab, qayta urinib ko\u2018ring.');
        e.title = 'Xatolik';
        throw e;
    }
    const res = await window.ZiyomapApiFetch('/api/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ action, contestId }, extra || {})),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
        const e = new Error(data.error || 'Xatolik yuz berdi. Qayta urinib ko\u2018ring.');
        e.title = data.title || 'Xatolik';
        e.code = data.code;
        e.status = res.status;
        throw e;
    }
    return data;
}

function applyAttempt(a) {
    testMeta = { title: a.title, timeLimitMinutes: a.timeLimitMinutes };
    questionsList = a.questions || [];
    answers = Array.isArray(a.answers) && a.answers.length === questionsList.length ? a.answers : new Array(questionsList.length).fill(null);
}

async function init() {
    await authReady;

    if (!contestId) {
        showMsg('Xatolik', 'Tanlov ko\u2018rsatilmagan. Iltimos, ro\u2018yxatdan o\u2018tish sahifasidan qayta o\u2018ting.');
        return;
    }

    currentUser = window.ZiyomapUsage && ZiyomapUsage.getUser();
    const liveUser = authInst.currentUser;
    if (liveUser && (!currentUser || currentUser.uid !== liveUser.uid)) {
        currentUser = { uid: liveUser.uid, displayName: liveUser.displayName, email: liveUser.email };
    }

    if (!currentUser || !currentUser.uid) {
        showMsg('Kirish kerak', 'Testni boshlash uchun avval saytga kiring.');
        return;
    }

    // Progress (javoblar, tab almashtirish) shu hujjatga yoziladi; natijani esa faqat server yozadi
    attemptRef = doc(db, 'test-attempts', `${contestId}_${currentUser.uid}`);

    let st;
    try {
        st = await callApi('state');
    } catch (err) {
        console.error(err);
        showMsg(err.title || 'Xatolik', err.message);
        return;
    }

    gate.style.display = 'none';
    appEl.style.display = 'block';

    if (st.state === 'submitted') {
        resultCard.style.display = 'block';
        document.getElementById('resultScoreText').textContent = `${st.result.score}/${st.result.totalQuestions}`;
        return;
    }
    if (st.state === 'in-progress') {
        applyAttempt(st.attempt);
        startTest(st.attempt.startedAtMillis);
        return;
    }

    // Hali boshlanmagan — kirish oynasi
    const intro = st.intro;
    introCard.style.display = 'block';
    document.getElementById('introTitle').textContent = intro.title;
    document.getElementById('introDesc').textContent =
        `${intro.isRetake ? '\u{1F504} Sizga qayta topshirish uchun ruxsat berilgan. ' : ''}${intro.totalToShow} ta savol \u2014 ${intro.timeLimitMinutes} daqiqa vaqt beriladi. Test boshlangandan so\u2018ng sahifadan chiqib ketmang \u2014 tizim buni kuzatib boradi.`;
    document.getElementById('startBtn').addEventListener('click', startNewAttempt);
}

async function startNewAttempt() {
    const btn = document.getElementById('startBtn');
    btn.disabled = true;
    try {
        // Savollar tartibini va boshlanish vaqtini server belgilaydi
        const r = await callApi('begin');
        applyAttempt(r.attempt);
        startTest(r.attempt.startedAtMillis);
    } catch (err) {
        console.error(err);
        btn.disabled = false;
        alert(err.message || 'Xatolik yuz berdi. Qayta urinib ko\u2018ring.');
    }
}

function startTest(startedAtMillis) {
    introCard.style.display = 'none';
    topBar.style.display = 'flex';
    questionsCard.style.display = 'block';
    testTitleBar.textContent = testMeta.title;

    renderQuestions();
    startTimer(startedAtMillis);
    setupAntiCheat();
}

function renderQuestions() {
    let html = '';
    questionsList.forEach((q, qi) => {
        const isOpen = q.type === 'open';
        html += `<div class="card q-block">
            <div class="q-num">${qi + 1}-savol / ${questionsList.length}${isOpen ? ' \u2014 ochiq savol' : ''}</div>
            <div class="q-text">${esc(q.text)}</div>
            ${q.imageUrl ? `<img src="${esc(q.imageUrl)}" alt="Savol rasmi" style="max-width:100%;border-radius:12px;margin:10px 0">` : ''}
            ${
                isOpen
                    ? `<textarea class="open-answer" data-qi="${qi}" rows="4" placeholder="Javobingizni shu yerga yozing..." style="width:100%;padding:12px;border-radius:10px;border:1px solid var(--border);font-family:inherit;font-size:14px;resize:vertical">${esc(answers[qi] || '')}</textarea>`
                    : `<div class="opts" data-qi="${qi}">
                ${q.options
                    .map(
                        (opt, oi) => `<label class="opt ${answers[qi] === oi ? 'selected' : ''}" data-oi="${oi}">
                        <input type="radio" name="q${qi}" value="${oi}" ${answers[qi] === oi ? 'checked' : ''}>
                        <span>${esc(opt)}</span>
                    </label>`
                    )
                    .join('')}
            </div>`
            }
        </div>`;
    });
    html += `<div class="card center-card">
        <button class="btn" id="submitBtn"><i class="fas fa-flag-checkered"></i> Testni yakunlash</button>
    </div>`;
    questionsCard.innerHTML = html;

    questionsCard.querySelectorAll('.opts').forEach((optsEl) => {
        const qi = parseInt(optsEl.dataset.qi, 10);
        optsEl.querySelectorAll('.opt').forEach((optEl) => {
            optEl.addEventListener('click', () => {
                const oi = parseInt(optEl.dataset.oi, 10);
                answers[qi] = oi;
                optsEl.querySelectorAll('.opt').forEach((o) => o.classList.remove('selected'));
                optEl.classList.add('selected');
                optEl.querySelector('input').checked = true;
                saveProgress();
            });
        });
    });

    let openSaveTimeout = null;
    questionsCard.querySelectorAll('.open-answer').forEach((textareaEl) => {
        const qi = parseInt(textareaEl.dataset.qi, 10);
        textareaEl.addEventListener('input', () => {
            answers[qi] = textareaEl.value;
            clearTimeout(openSaveTimeout);
            openSaveTimeout = setTimeout(saveProgress, 800);
        });
    });

    document.getElementById('submitBtn').addEventListener('click', () => {
        const answered = answers.filter((a) => a !== null && a !== '').length;
        const total = questionsList.length;
        const msg =
            answered < total
                ? `Siz ${total} tadan faqat ${answered} ta savolga javob berdingiz. Baribir yakunlaysizmi?`
                : 'Testni yakunlamoqchimisiz? Bu amalni orqaga qaytarib bo\u2018lmaydi.';
        if (confirm(msg)) submitTest();
    });
}

let saveTimeout = null;
function saveProgress() {
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        updateDoc(attemptRef, { answers }).catch((err) => console.error('Saqlashda xatolik:', err));
    }, 500);
}

function startTimer(startedAtMillis) {
    const totalSeconds = testMeta.timeLimitMinutes * 60;
    function tick() {
        const elapsed = Math.floor((Date.now() - startedAtMillis) / 1000);
        const remaining = totalSeconds - elapsed;
        if (remaining <= 0) {
            timerBadge.textContent = '00:00';
            clearInterval(timerInterval);
            submitTest();
            return;
        }
        const m = Math.floor(remaining / 60);
        const s = remaining % 60;
        timerBadge.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        timerBadge.classList.toggle('warn', remaining <= 60);
    }
    tick();
    timerInterval = setInterval(tick, 1000);
}

function setupAntiCheat() {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
}

function handleVisibilityChange() {
    if (submitted) return;
    if (document.hidden) {
        updateDoc(attemptRef, { tabSwitchCount: increment(1) }).catch(() => {});
        const banner = document.createElement('div');
        banner.className = 'warn-banner';
        banner.innerHTML =
            '<i class="fas fa-triangle-exclamation"></i> Diqqat: sahifadan chiqib ketishingiz qayd etildi. Bir necha marta takrorlansa, test avtomatik yakunlanadi.';
        questionsCard.prepend(banner);
    }
}

function handleBeforeUnload(e) {
    if (submitted) return;
    e.preventDefault();
    e.returnValue = '';
}

// Natijani server hisoblaydi (to'g'ri javoblar brauzerda yo'q): bu yerda faqat javoblar yuboriladi
function showSubmitError(err) {
    submitted = false;
    const banner = document.createElement('div');
    banner.className = 'warn-banner';
    const icon = document.createElement('i');
    icon.className = 'fas fa-triangle-exclamation';
    const text = document.createElement('span');
    text.textContent = ' Natijani yuborib bo\u2018lmadi: ' + ((err && err.message) || 'internet bilan muammo') + ' Javoblaringiz saqlangan. ';
    const retry = document.createElement('button');
    retry.className = 'btn';
    retry.style.cssText = 'margin-left:10px;padding:6px 14px';
    retry.textContent = 'Qayta yuborish';
    retry.addEventListener('click', () => { banner.remove(); submitTest(); });
    banner.append(icon, text, retry);
    questionsCard.prepend(banner);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function submitTest() {
    if (submitted) return;
    submitted = true;
    clearInterval(timerInterval);
    clearTimeout(saveTimeout);
    window.removeEventListener('beforeunload', handleBeforeUnload);
    document.removeEventListener('visibilitychange', handleVisibilityChange);

    let data = null;
    let lastErr = null;
    for (let i = 1; i <= 3 && !data; i++) {
        try {
            data = await callApi('submit', { answers });
        } catch (err) {
            lastErr = err;
            console.error('Natijani yuborishda xatolik:', err);
            if (err.status && err.status < 500 && err.status !== 429) break; // qayta urinish befoyda
            await new Promise((r) => setTimeout(r, 1500 * i));
        }
    }
    if (!data) {
        showSubmitError(lastErr);
        return;
    }

    const res = data.result;
    const score = res.score;
    const maxScore = res.maxScore;
    const correctCount = res.correctCount;
    const mcCount = res.totalQuestions;
    const openCount = res.openQuestionsCount;
    const openGradedCount = res.openGradedCount;
    const openScoreAuto = res.openScoreAuto;

    if (window.ZiyomapUsage) {
        ZiyomapUsage.logUsage('test-topshirish', 'Test topshirildi: ' + (testMeta.title || ''));
    }

    topBar.style.display = 'none';
    questionsCard.style.display = 'none';
    resultCard.style.display = 'block';
    document.getElementById('resultScoreText').textContent = mcCount ? `${score}/${maxScore} ball (${correctCount}/${mcCount} to\u2018g\u2018ri)` : '\u2014';
    if (openCount) {
        const noteEl = document.createElement('p');
        noteEl.style.cssText = 'color:var(--muted);font-size:0.85rem;margin-top:10px';
        const ungraded = openCount - openGradedCount;
        let noteText = `Bundan tashqari, ${openCount} ta ochiq savolga bergan javobingiz qabul qilindi.`;
        if (openGradedCount) noteText += ` ${openGradedCount} tasi avtomatik baholandi (~${openScoreAuto} ball).`;
        if (ungraded) noteText += ` ${ungraded} tasi administrator tomonidan alohida ko\u2018rib chiqiladi.`;
        noteEl.textContent = noteText;
        document.getElementById('resultScoreText').insertAdjacentElement('afterend', noteEl);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 150));
} else {
    setTimeout(init, 150);
}

// Test mantig'i (toza funksiyalar): kirish tekshiruvi, savollarni tanlash, baholash.
// js/test.js dagi eski brauzer mantig'idan ko'chirilgan; endi FAQAT serverda ishlaydi.

const TZ_OFFSET_MS = 5 * 3600 * 1000; // O'zbekiston (UTC+5, yozgi vaqt yo'q). Admin kiritgan vaqtlar shu mintaqada

// "2026-11-20T10:00" kabi mahalliy satrlarni Toshkent vaqti deb o'qiydi; "Z"/"+05:00" bo'lsa o'z holicha
export function parseLocal(v) {
    if (!v) return null;
    if (v instanceof Date) return v;
    const s = String(v).trim().replace(' ', 'T');
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const d = new Date(s); return isNaN(d) ? null : d; }
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) { const d = new Date(s); return isNaN(d) ? null : d; }
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - TZ_OFFSET_MS);
}

export function fmtLocal(d) {
    const t = new Date(d.getTime() + TZ_OFFSET_MS), p = (n) => String(n).padStart(2, '0');
    return `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)}.${t.getUTCFullYear()}, ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`;
}

export function retakeActive(reg, now = new Date()) {
    const until = reg && reg.retakeUntil ? parseLocal(reg.retakeUntil) : null;
    return !!(until && now <= until);
}

// Kirish mumkinmi? null — mumkin; aks holda { code, title, message }
export function checkAccess({ reg, contest, attempt, now = new Date() }) {
    if (!reg) {
        return { code: 'NOT_REGISTERED', title: 'Ro\u2018yxatdan o\u2018tmagansiz', message: 'Testni boshlash uchun avval shu tanlovga ro\u2018yxatdan o\u2018ting.' };
    }
    if (!contest) return null;

    const fallbackStart = contest.testDateStart ? `${contest.testDateStart}T${contest.testDailyStart || '00:00'}` : null;
    const fallbackEnd = contest.testDateEnd ? `${contest.testDateEnd}T${contest.testDailyEnd || '23:59'}` : null;

    // To'lov: pullik tanlovda admin "to'landi" deb tasdiqlamaguncha test yo'q
    if (contest.isPaid && reg.paymentStatus !== 'paid') {
        if (reg.paymentStatus === 'bekor_qilindi') {
            return { code: 'CANCELLED', title: 'Ro\u2018yxat bekor qilingan', message: 'To\u2018lov muddati o\u2018tganligi sababli ro\u2018yxatingiz bekor qilingan. Savollar bo\u2018lsa admin bilan bog\u2018laning.' };
        }
        let deadlineText = '';
        const st = fallbackStart ? parseLocal(fallbackStart) : null;
        if (st) deadlineText = ` To\u2018lov muddati: ${fmtLocal(new Date(st.getTime() - 24 * 3600 * 1000))}.`;
        const statusNote = reg.paymentStatus === 'tekshirilmoqda' ? ' To\u2018lovingiz haqidagi ma\u2019lumot qabul qilingan, admin tekshirmoqda.' : '';
        return {
            code: 'UNPAID', title: 'To\u2018lov amalga oshirilmagan',
            message: `Bu tanlov pullik. Testga kirish uchun to\u2018lovni amalga oshiring va admin tasdiqlashini kuting.${statusNote}${deadlineText} Kvitansiyani ro\u2018yxatdan o\u2018tish sahifasidan ko\u2018rishingiz mumkin.`,
        };
    }

    // Vaqt oynasi: shaxsiy biriktirilgan vaqt > tanlovning umumiy oralig'i; ikkalasi ham yo'q bo'lsa — cheklov yo'q
    const effStart = reg.assignedTestStart || fallbackStart;
    const effEnd = reg.assignedTestEnd || fallbackEnd;
    if (effStart || effEnd) {
        const start = effStart ? parseLocal(effStart) : null;
        const end = effEnd ? parseLocal(effEnd) : null;
        const withinRetake = retakeActive(reg, now);
        const alreadySubmitted = !!(attempt && attempt.status === 'submitted');
        if (!alreadySubmitted) {
            if (start && now < start && !withinRetake) {
                return { code: 'TOO_EARLY', title: 'Test hali boshlanmagan', message: `Sizning test vaqtingiz: ${fmtLocal(start)}. Shu vaqtda qayta kiring.` };
            }
            if (end && now > end && !withinRetake) {
                return { code: 'TOO_LATE', title: 'Test vaqti tugagan', message: 'Sizga belgilangan test vaqti o\u2018tib ketgan. Agar test topshira olmagan bo\u2018lsangiz, admin bilan bog\u2018lanib qayta topshirish uchun ruxsat so\u2018rang.' };
            }
        }
    }
    return null;
}

// ---------- Savollarni tanlash ----------
const defaultRng = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;

export function shuffle(arr, rng = defaultRng) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// Berilgan indekslardan "desiredN" tasini qiyinlik darajasi bo'yicha muvozanatlab tanlaydi
function balanced(questions, indices, desiredN, rng) {
    const total = indices.length;
    const n = desiredN && desiredN > 0 ? Math.min(desiredN, total) : total;
    if (n >= total) return shuffle([...indices], rng);
    const groups = { oson: [], "o'rta": [], qiyin: [] };
    indices.forEach((i) => {
        const d = groups[questions[i].difficulty] ? questions[i].difficulty : "o'rta";
        groups[d].push(i);
    });
    Object.values(groups).forEach((g) => shuffle(g, rng));
    const tiers = Object.keys(groups).filter((k) => groups[k].length);
    let selected = [];
    let remaining = n;
    tiers.forEach((tier, idx) => {
        const isLast = idx === tiers.length - 1;
        const share = isLast ? remaining : Math.round((groups[tier].length / total) * n);
        const take = Math.min(share, groups[tier].length, remaining);
        selected = selected.concat(groups[tier].slice(0, take));
        remaining -= take;
    });
    if (remaining > 0) {
        const used = new Set(selected);
        selected = selected.concat(shuffle(indices.filter((i) => !used.has(i)), rng).slice(0, remaining));
    }
    return shuffle(selected, rng);
}

export function buildQuestionOrder(test, questions, rng = defaultRng) {
    const all = questions.map((_, i) => i);
    const mc = all.filter((i) => questions[i].type !== 'open');
    const open = all.filter((i) => questions[i].type === 'open');
    // Eski testlar (mc/open sozlamalarisiz): "questionsPerAttempt" bo'yicha aralash tanlov
    if (test.mcQuestionsPerAttempt == null && test.openQuestionsPerAttempt == null && test.questionsPerAttempt) {
        return balanced(questions, all, test.questionsPerAttempt, rng);
    }
    const mcSel = test.mcQuestionsPerAttempt ? balanced(questions, mc, test.mcQuestionsPerAttempt, rng) : shuffle([...mc], rng);
    const openSel = test.openQuestionsPerAttempt
        ? shuffle([...open], rng).slice(0, Math.min(test.openQuestionsPerAttempt, open.length))
        : shuffle([...open], rng);
    return shuffle(mcSel.concat(openSel), rng);
}

export function introInfo(test, questions) {
    const mcTotal = questions.filter((q) => q.type !== 'open').length;
    const openTotal = questions.filter((q) => q.type === 'open').length;
    if (test.mcQuestionsPerAttempt == null && test.openQuestionsPerAttempt == null && test.questionsPerAttempt) {
        return Math.min(test.questionsPerAttempt, questions.length);
    }
    const mcShow = test.mcQuestionsPerAttempt ? Math.min(test.mcQuestionsPerAttempt, mcTotal) : mcTotal;
    const openShow = test.openQuestionsPerAttempt ? Math.min(test.openQuestionsPerAttempt, openTotal) : openTotal;
    return mcShow + openShow;
}

// Brauzerga beriladigan savol: to'g'ri javob, etalon javob va qiyinlik OLIB TASHLANGAN
export function publicQuestion(q) {
    const out = { text: String(q.text || ''), type: q.type === 'open' ? 'open' : 'mc' };
    if (q.imageUrl) out.imageUrl = q.imageUrl;
    if (out.type === 'mc') out.options = (q.options || []).map(String);
    return out;
}

// ---------- Baholash ----------
function normalizeWords(s) {
    return (s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
}
export function textSimilarity(a, b) {
    const A = new Set(normalizeWords(a)), B = new Set(normalizeWords(b));
    if (!A.size || !B.size) return 0;
    let common = 0;
    A.forEach((w) => { if (B.has(w)) common++; });
    const union = new Set([...A, ...B]).size;
    return union ? common / union : 0;
}

// Mijoz yuborgan javoblarni tozalaydi: yopiq — butun son (variantlar oralig'ida) yoki null; ochiq — matn (≤5000) yoki null
export function normalizeAnswers(order, questions, raw) {
    const arr = Array.isArray(raw) ? raw : [];
    return order.map((origIdx, qi) => {
        const q = questions[origIdx], a = arr[qi];
        if (q && q.type === 'open') return typeof a === 'string' && a ? a.slice(0, 5000) : null;
        const n = (q && q.options ? q.options.length : 0);
        return Number.isInteger(a) && a >= 0 && a < n ? a : null;
    });
}

export function grade(test, questions, order, answers) {
    const pbd = test.pointsByDifficulty || null;
    const flat = test.pointsPerCorrect || 1;
    const pointsFor = (q) => {
        if (pbd) {
            const d = q.difficulty && pbd[q.difficulty] != null ? q.difficulty : "o'rta";
            return pbd[d] != null ? pbd[d] : flat;
        }
        return flat;
    };
    let correctCount = 0, mcCount = 0, openCount = 0, openScoreAuto = 0, openGradedCount = 0, score = 0, maxScore = 0;
    order.forEach((origIdx, qi) => {
        const q = questions[origIdx];
        if (!q) return;
        if (q.type === 'open') {
            openCount++;
            if (q.expectedAnswer) {
                openScoreAuto += textSimilarity(answers[qi], q.expectedAnswer) * (test.openMaxPointsPerQuestion || 5);
                openGradedCount++;
            }
            return; // etalon javobsiz ochiq savollar admin tomonidan qo'lda baholanadi
        }
        mcCount++;
        const p = pointsFor(q);
        maxScore += p;
        if (answers[qi] === q.correctIndex) { correctCount++; score += p; }
    });
    return {
        score: +score.toFixed(2), maxScore: +maxScore.toFixed(2), correctCount, mcCount, openCount, openGradedCount,
        openScoreAuto: openGradedCount ? +openScoreAuto.toFixed(2) : null,
    };
}

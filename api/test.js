// Test topshirish — FAQAT server tomonida: kirish tekshiruvi (to'lov, vaqt oynasi), savollarni berish,
// vaqtni nazorat qilish va baholash. To'g'ri javoblar brauzerga HECH QACHON yuborilmaydi.
//
// Ma'lumotlar:  tests/{id}          — ommaviy meta (sarlavha, vaqt, ball sozlamalari)
//               tests-private/{id}  — savollar va to'g'ri javoblar (faqat admin va shu server o'qiydi)
//               test-attempts/{contestId}_{uid} — urinish (natijani faqat shu server yozadi)
// Vercel env: FIREBASE_SERVICE_ACCOUNT (Firebase → Project settings → Service accounts → Generate new private key)
import { json, originAllowed, verifyFirebaseToken, rateLimit } from './_lib/auth.js';
import { getDoc, setDoc, updateDoc } from './_lib/firestore.js';
import {
    checkAccess, retakeActive, buildQuestionOrder, introInfo, publicQuestion, normalizeAnswers, grade,
} from './_lib/testlogic.js';

export const config = { runtime: 'edge' };

const GRACE_SECONDS = 120; // tarmoq kechikishi uchun zaxira vaqt
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const LIMITS = { state: [40, 600], begin: [10, 100], submit: [12, 100] };

const fail = (status, title, message, code) => json({ error: message, title, code }, status);

async function loadQuestions(contestId, meta) {
    const priv = await getDoc(`tests-private/${contestId}`);
    if (priv && Array.isArray(priv.questions) && priv.questions.length) return priv.questions;
    return Array.isArray(meta.questions) ? meta.questions : []; // eski (hali himoyalanmagan) testlar
}

function attemptPayload(attempt, questions, meta) {
    const order = attempt.questionOrder || [];
    return {
        title: meta.title, timeLimitMinutes: meta.timeLimitMinutes || 20,
        startedAtMillis: attempt.startedAt instanceof Date ? attempt.startedAt.getTime() : Date.now(),
        questions: order.map((i) => publicQuestion(questions[i] || {})),
        answers: Array.isArray(attempt.answers) ? attempt.answers : order.map(() => null),
    };
}

const resultOf = (a) => ({
    score: a.score, totalQuestions: a.totalQuestions, correctCount: a.correctCount,
    openQuestionsCount: a.openQuestionsCount || 0, openGradedCount: a.openGradedCount || 0, openScoreAuto: a.openScoreAuto ?? null,
    maxScore: a.maxScore ?? null,
});

export default async function handler(req) {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!originAllowed(req)) return json({ error: 'Ruxsat etilmagan manba.' }, 403);
    const user = await verifyFirebaseToken(req);
    if (!user) return fail(401, 'Kirish kerak', 'Testni boshlash uchun avval saytga kiring.', 'AUTH');

    let body;
    try { body = await req.json(); } catch { body = {}; }
    const action = String(body.action || '');
    const contestId = String(body.contestId || '');
    if (!LIMITS[action]) return json({ error: 'Noma\u2019lum amal.' }, 400);
    if (!ID_RE.test(contestId)) return fail(400, 'Xatolik', 'Tanlov ko\u2018rsatilmagan. Iltimos, ro\u2018yxatdan o\u2018tish sahifasidan qayta o\u2018ting.', 'BAD_CONTEST');
    if (!(await rateLimit(user.uid, 'test-' + action, LIMITS[action][0], LIMITS[action][1]))) {
        return fail(429, 'Kuting', 'So\u2018rovlar juda tez-tez. Birozdan so\u2018ng qayta urinib ko\u2018ring.', 'RATE');
    }

    try {
        const attemptPath = `test-attempts/${contestId}_${user.uid}`;
        const [reg, contest, meta, attempt] = await Promise.all([
            getDoc(`registrations/${contestId}_${user.uid}`),
            getDoc(`contests/${contestId}`),
            getDoc(`tests/${contestId}`),
            getDoc(attemptPath),
        ]);
        const now = new Date();

        // ---------- topshirish: vaqt oynasi tugagan bo'lsa ham mavjud urinish baholanadi ----------
        if (action === 'submit') {
            if (!attempt) return fail(404, 'Urinish topilmadi', 'Faol test urinishi topilmadi.', 'NO_ATTEMPT');
            if (attempt.status === 'submitted') return json({ ok: true, result: resultOf(attempt) }); // takroriy so'rov
            if (!meta) return fail(404, 'Xatolik', 'Test topilmadi.', 'NO_TEST');
            const questions = await loadQuestions(contestId, meta);
            const order = attempt.questionOrder || [];
            const started = attempt.startedAt instanceof Date ? attempt.startedAt : now;
            const elapsed = (now.getTime() - started.getTime()) / 1000;
            const late = elapsed > (meta.timeLimitMinutes || 20) * 60 + GRACE_SECONDS;
            // Kechikkan bo'lsa — faqat vaqtida saqlangan javoblar hisobga olinadi
            const answers = normalizeAnswers(order, questions, late ? attempt.answers : (Array.isArray(body.answers) ? body.answers : attempt.answers));
            const g = grade(meta, questions, order, answers);
            await updateDoc(attemptPath, {
                answers, score: g.score, maxScore: g.maxScore, correctCount: g.correctCount, totalQuestions: g.mcCount,
                openQuestionsCount: g.openCount, openScoreAuto: g.openScoreAuto, openGradedCount: g.openGradedCount,
                status: 'submitted', submittedAt: now, late,
            });
            return json({ ok: true, late, result: { score: g.score, maxScore: g.maxScore, totalQuestions: g.mcCount, correctCount: g.correctCount, openQuestionsCount: g.openCount, openGradedCount: g.openGradedCount, openScoreAuto: g.openScoreAuto } });
        }

        // ---------- state / begin: kirish shartlari ----------
        const denied = checkAccess({ reg, contest, attempt, now });
        if (denied) return fail(403, denied.title, denied.message, denied.code);
        if (!meta || !meta.published) return fail(404, 'Test hali tayyor emas', 'Bu tanlov uchun test hali e\u2018lon qilinmagan. Keyinroq qayta tekshiring.', 'NOT_PUBLISHED');

        const retake = retakeActive(reg, now);
        if (attempt && attempt.status === 'submitted' && !retake) {
            if (action === 'begin') return fail(403, 'Test topshirilgan', 'Siz bu testni allaqachon topshirgansiz.', 'ALREADY');
            return json({ ok: true, state: 'submitted', result: resultOf(attempt) });
        }
        if (attempt && attempt.status === 'in-progress') {
            const questions = await loadQuestions(contestId, meta);
            return json({ ok: true, state: 'in-progress', attempt: attemptPayload(attempt, questions, meta) });
        }

        const questions = await loadQuestions(contestId, meta);
        if (!questions.length) return fail(404, 'Test hali tayyor emas', 'Testda savollar topilmadi.', 'EMPTY');

        if (action === 'state') {
            return json({
                ok: true, state: 'ready',
                intro: { title: meta.title, totalToShow: introInfo(meta, questions), timeLimitMinutes: meta.timeLimitMinutes || 20, isRetake: !!(attempt && attempt.status === 'submitted') },
            });
        }

        // begin: yangi urinish — savollar tartibini server tanlaydi (mijoz "oson" savollarni tanlay olmaydi)
        const order = buildQuestionOrder(meta, questions);
        const fresh = {
            uid: user.uid, contestId, questionOrder: order, answers: order.map(() => null),
            status: 'in-progress', tabSwitchCount: 0, startedAt: now,
        };
        await setDoc(attemptPath, fresh);
        return json({ ok: true, state: 'in-progress', attempt: attemptPayload(fresh, questions, meta) });
    } catch (err) {
        console.error('test api xatosi:', err && err.message);
        const cfg = /FIREBASE_SERVICE_ACCOUNT/.test((err && err.message) || '');
        return fail(500, 'Xatolik', cfg ? 'Server sozlanmagan (FIREBASE_SERVICE_ACCOUNT). Admin bilan bog\u2018laning.' : 'Xatolik yuz berdi. Birozdan so\u2018ng qayta urinib ko\u2018ring.', cfg ? 'CONFIG' : 'SERVER');
    }
}

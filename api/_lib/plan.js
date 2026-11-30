// Obuna rejasi limitlarini SERVERDA tekshirish va hisoblash.
// Reja: users/{uid}.planId (+ planExpiresAt) → site-content/obuna-settings.plans[planId].limits (masalan lessonDaily, quizMonthly).
// Hisoblagichlar "usage-server" kolleksiyasida (brauzer yoza olmaydi, faqat server) — brauzerdagi
// hisoblagichni nolga tushirish yoki /api/chat ga to'g'ridan-to'g'ri murojaat qilish limitni aylanib o'tishga yordam bermaydi.
import { getDoc, incrementFields } from './firestore.js';

const LABELS = { lesson: 'Dars ishlanmasi', quiz: 'AI test generator', info: "Ma'lumot topish", chatphoto: "AI Chat'ga rasm yuborish" };
export const FEATURES = Object.keys(LABELS);

const TZ_MS = 5 * 3600 * 1000; // kun/oy chegarasi O'zbekiston vaqti bilan
let plansCache = { plans: [], exp: 0 };

async function loadPlans() {
    if (plansCache.exp > Date.now()) return plansCache.plans;
    const s = await getDoc('site-content/obuna-settings');
    plansCache = { plans: s && Array.isArray(s.plans) ? s.plans : [], exp: Date.now() + 5 * 60 * 1000 };
    return plansCache.plans;
}

// features: ['lesson'] kabi; ruxsat bo'lsa hisoblagichni oshiradi. { ok:true } yoki { ok:false, message }
export async function enforceLimits(uid, features, now = new Date()) {
    const wanted = [...new Set(features)].filter((f) => LABELS[f]);
    if (!wanted.length) return { ok: true };

    const [user, plans] = await Promise.all([getDoc(`users/${uid}`), loadPlans()]);
    let planId = user && typeof user.planId === 'number' ? user.planId : 0;
    const exp = user && user.planExpiresAt ? new Date(user.planExpiresAt).getTime() : 0;
    if (exp && exp < now.getTime()) planId = 0; // muddati o'tgan reja — Bepul
    const plan = plans[planId] || plans[0] || null;
    const limits = (plan && plan.limits) || {};

    const needs = wanted.filter((f) => limits[`${f}Daily`] != null || limits[`${f}Monthly`] != null);
    if (!needs.length) return { ok: true }; // bu reja uchun cheklov yo'q

    const iso = new Date(now.getTime() + TZ_MS).toISOString();
    const dayKey = `${uid}_${iso.slice(0, 10)}`, monthKey = `${uid}_${iso.slice(0, 7)}`;
    const [day, month] = await Promise.all([getDoc(`usage-server/${dayKey}`), getDoc(`usage-server/${monthKey}`)]);
    const planName = plan && plan.name ? plan.name : 'Bepul';

    for (const f of needs) {
        const dl = limits[`${f}Daily`], ml = limits[`${f}Monthly`];
        if (dl != null && ((day && day[f]) || 0) >= dl) {
            return { ok: false, message: `"${planName}" rejangizda "${LABELS[f]}" uchun kunlik limit (${dl} ta) tugadi. Ertaga qayta urinib ko\u2018ring yoki rejangizni yangilang.` };
        }
        if (ml != null && ((month && month[f]) || 0) >= ml) {
            return { ok: false, message: `"${planName}" rejangizda "${LABELS[f]}" uchun oylik limit (${ml} ta) tugadi. Keyingi oyda qayta urinib ko\u2018ring yoki rejangizni yangilang.` };
        }
    }

    const inc = Object.fromEntries(needs.map((f) => [f, 1]));
    await Promise.all([incrementFields(`usage-server/${dayKey}`, inc), incrementFields(`usage-server/${monthKey}`, inc)]);
    return { ok: true };
}

// Aloqa formasi: xabarni adminga yetkazadi (Telegram va/yoki email). Hamma uchun ochiq endpoint,
// shuning uchun: IP bo'yicha rate limit, honeypot maydon, uzunlik cheklovlari va origin tekshiruvi bor.
//
// Vercel env (hech biri majburiy emas, lekin kamida bittasi kerak):
//   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID  — xabar adminning Telegramiga tushadi
//   RESEND_API_KEY [+ CONTACT_EMAIL, CONTACT_FROM] — xabar emailga ham yuboriladi (resend.com, bepul tarif bor)
// Hech biri sozlanmagan bo'lsa, sayt foydalanuvchining pochta dasturini (mailto) ochadi.
import { json, originAllowed, rateLimit } from './_lib/auth.js';

export const config = { runtime: 'edge' };

const DEFAULT_TO = 'idrizmedia@gmail.com';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

function clientIp(req) {
    const xf = req.headers.get('x-forwarded-for') || '';
    return (xf.split(',')[0] || req.headers.get('x-real-ip') || 'unknown').trim().slice(0, 64);
}

export default async function handler(req) {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (!originAllowed(req) || !req.headers.get('origin')) return json({ error: 'Ruxsat etilmagan manba.' }, 403);

    if (!(await rateLimit(clientIp(req), 'contact', 3, 15))) {
        return json({ error: 'Juda ko\u2018p urinish. Birozdan so\u2018ng qayta yuboring.' }, 429);
    }

    let b;
    try { b = await req.json(); } catch { b = {}; }
    // Honeypot: odam ko'rmaydigan maydon to'ldirilgan bo'lsa — bot; "muvaffaqiyatli" deb jim o'tkazamiz
    if (b.website) return json({ ok: true });

    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim();
    const message = String(b.message || '').trim();
    if (name.length < 2 || name.length > 80) return json({ error: 'Ismingizni to\u2018g\u2018ri kiriting.' }, 400);
    if (!EMAIL_RE.test(email) || email.length > 120) return json({ error: 'Email manzilni to\u2018g\u2018ri kiriting.' }, 400);
    if (message.length < 5 || message.length > 2000) return json({ error: 'Xabar 5 dan 2000 belgigacha bo\u2018lsin.' }, 400);

    const delivered = { telegram: false, email: false };

    const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
    if (tgToken && tgChat) {
        try {
            // parse_mode berilmaydi: foydalanuvchi matni oddiy matn sifatida yuboriladi
            const r = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: tgChat, text: `\u{1F4E9} Ziyomap: yangi xabar\n\nIsm: ${name}\nEmail: ${email}\n\n${message}`.slice(0, 4000) }),
            });
            delivered.telegram = r.ok;
        } catch { /* keyingi usulga o'tamiz */ }
    }

    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    if (resendKey) {
        try {
            const r = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    from: process.env.CONTACT_FROM || 'Ziyomap <onboarding@resend.dev>',
                    to: [process.env.CONTACT_EMAIL || DEFAULT_TO],
                    reply_to: email,
                    subject: `Ziyomap: ${name} dan xabar`,
                    text: `Ism: ${name}\nEmail: ${email}\n\n${message}`,
                }),
            });
            delivered.email = r.ok;
        } catch { /* e'tiborsiz */ }
    }

    if (!delivered.telegram && !delivered.email) {
        return json({ error: 'Xabarni yuborib bo\u2018lmadi.', fallback: true }, 503);
    }
    return json({ ok: true, delivered });
}

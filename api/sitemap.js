// Avtomatik sitemap: statik sahifalar + Firestore'dagi nashr etilgan maqolalar (articles).
// /sitemap.xml shu funksiyaga yo'naltiriladi (vercel.json). Qidiruv tizimlari uchun 1 soat keshlanadi.
export const config = { runtime: 'edge' };

const SITE = 'https://www.ziyomap.uz';
const PROJECT_ID = 'ziyomap';
// Firebase web API kaliti ommaviy (kodda ham ochiq turadi); "articles" o'qishi qoidalarda hamma uchun ruxsat etilgan
const API_KEY = 'AIzaSyA2LiNy7o7l6kn1FTvOcXqBs14M3PVsjbI';

// [yo'l, o'zgarish chastotasi, muhimlik]
const STATIC_PAGES = [
    ['/', 'weekly', '1.0'],
    ['/labs/index.html', 'weekly', '0.9'],
    ['/metodlar/index.html', 'weekly', '0.8'],
    ['/tanlov-royxat.html', 'weekly', '0.8'],
    ['/gyoliblar.html', 'weekly', '0.7'],
    ['/obuna.html', 'monthly', '0.6'],
    ['/kirish.html', 'yearly', '0.3'],
    ['/maxfiylik-kirish.html', 'yearly', '0.2'],
    ['/maxfiylik-tanlov.html', 'yearly', '0.2'],
    ['/labs/lab-3d-geometriya.html', 'monthly', '0.7'],
    ['/labs/lab-biologiya-dna.html', 'monthly', '0.7'],
    ['/labs/lab-biologiya-ekosistema.html', 'monthly', '0.7'],
    ['/labs/lab-biologiya-hujaira.html', 'monthly', '0.7'],
    ['/labs/lab-davriy-jadval.html', 'monthly', '0.7'],
    ['/labs/lab-doppler-effekti.html', 'monthly', '0.7'],
    ['/labs/lab-ehtimollar.html', 'monthly', '0.7'],
    ['/labs/lab-elektr-kondensator.html', 'monthly', '0.7'],
    ['/labs/lab-elektr-maydon.html', 'monthly', '0.7'],
    ['/labs/lab-elektr-zanjir.html', 'monthly', '0.7'],
    ['/labs/lab-elektroliz.html', 'monthly', '0.7'],
    ['/labs/lab-erkin-tushish.html', 'monthly', '0.7'],
    ['/labs/lab-fotosintez.html', 'monthly', '0.7'],
    ['/labs/lab-fraktallar.html', 'monthly', '0.7'],
    ['/labs/lab-genetika-punnett.html', 'monthly', '0.7'],
    ['/labs/lab-gravitatsiya.html', 'monthly', '0.7'],
    ['/labs/lab-kimyo-molekulalar.html', 'monthly', '0.7'],
    ['/labs/lab-kimyo-reaksiya.html', 'monthly', '0.7'],
    ['/labs/lab-kimyo-tenglashtirish.html', 'monthly', '0.7'],
    ['/labs/lab-kimyo-titrimetria.html', 'monthly', '0.7'],
    ['/labs/lab-kristall-panjara.html', 'monthly', '0.7'],
    ['/labs/lab-magnit-maydon.html', 'monthly', '0.7'],
    ['/labs/lab-matematika-grafik.html', 'monthly', '0.7'],
    ['/labs/lab-matematika-vektor.html', 'monthly', '0.7'],
    ['/labs/lab-matritsa-amallar.html', 'monthly', '0.7'],
    ['/labs/lab-mayatnik.html', 'monthly', '0.7'],
    ['/labs/lab-neyron-impuls.html', 'monthly', '0.7'],
    ['/labs/lab-optika.html', 'monthly', '0.7'],
    ['/labs/lab-ph-bufer.html', 'monthly', '0.7'],
    ['/labs/lab-prujina-tebranishi.html', 'monthly', '0.7'],
    ['/labs/lab-quyosh-sistemasi.html', 'monthly', '0.7'],
    ['/labs/lab-snaryad-harakati.html', 'monthly', '0.7'],
    ['/labs/lab-taylor-fourier.html', 'monthly', '0.7'],
    ['/labs/lab-termodinamika.html', 'monthly', '0.7'],
    ['/labs/lab-tolqin-interferensiya.html', 'monthly', '0.7'],
    ['/labs/lab-yadro-yemirilish.html', 'monthly', '0.7'],
    ['/labs/lab-yurak-qon.html', 'monthly', '0.7'],
    ['/maqolalar.html', 'daily', '0.8']
];

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function fetchArticles() {
    const out = [];
    let pageToken = '';
    for (let page = 0; page < 5; page++) { // eng ko'pi bilan 5 x 300 = 1500 ta maqola
        const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/articles` +
            `?pageSize=300&key=${API_KEY}` + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const res = await fetch(url);
        if (!res.ok) break;
        const data = await res.json();
        for (const d of data.documents || []) {
            const f = d.fields || {};
            const body = f.body && f.body.stringValue ? f.body.stringValue.trim() : '';
            if (!body) continue; // faqat tashqi havolali kartochka — alohida sahifasi yo'q
            out.push({ id: d.name.split('/').pop(), lastmod: (d.updateTime || '').slice(0, 10) });
        }
        pageToken = data.nextPageToken || '';
        if (!pageToken) break;
    }
    return out;
}

export default async function handler() {
    let articles = [];
    try { articles = await fetchArticles(); } catch { /* Firestore ishlamasa ham statik sahifalar qaytariladi */ }

    const urls = STATIC_PAGES.map(([path, freq, prio]) =>
        `  <url>\n    <loc>${xmlEsc(SITE + path)}</loc>\n    <changefreq>${freq}</changefreq>\n    <priority>${prio}</priority>\n  </url>`);
    for (const a of articles) {
        urls.push(`  <url>\n    <loc>${xmlEsc(`${SITE}/maqola.html?id=${encodeURIComponent(a.id)}`)}</loc>` +
            (a.lastmod ? `\n    <lastmod>${a.lastmod}</lastmod>` : '') +
            `\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>`);
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
    return new Response(xml, {
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
    });
}

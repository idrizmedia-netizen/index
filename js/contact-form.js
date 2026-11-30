/* ZIYOMAP — aloqa formasi. Xabar /api/contact orqali adminga boradi; server sozlanmagan yoki xato bo'lsa,
   foydalanuvchining pochta dasturi (mailto) idrizmedia@gmail.com manziliga tayyor xat bilan ochiladi. */
(function () {
    'use strict';
    var TO = 'idrizmedia@gmail.com';
    var form = document.getElementById('contact-form');
    if (!form) return;
    var statusEl = document.getElementById('contact-status');
    var btn = form.querySelector('button[type="submit"]');

    function say(text, ok) {
        statusEl.textContent = text;
        statusEl.style.color = ok ? '#16a34a' : '#dc2626';
    }
    function openMail(v) {
        var url = 'mailto:' + TO + '?subject=' + encodeURIComponent('Ziyomap: ' + v.name + ' dan xabar') +
            '&body=' + encodeURIComponent(v.message + '\n\n\u2014 ' + v.name + ' (' + v.email + ')');
        window.location.href = url;
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        var v = {
            name: form.elements.name.value.trim(),
            email: form.elements.email.value.trim(),
            message: form.elements.message.value.trim(),
            website: form.elements.website ? form.elements.website.value : '',
        };
        btn.disabled = true;
        say('Yuborilmoqda...', true);
        fetch('/api/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(v),
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
        }).then(function (r) {
            if (r.res.ok && r.data.ok) {
                say('Xabaringiz yuborildi. Tez orada javob beramiz!', true);
                form.reset();
            } else if (r.data.fallback || r.res.status >= 500) {
                say('Xabarni to\u2018g\u2018ridan-to\u2018g\u2018ri yuborib bo\u2018lmadi \u2014 pochta dasturingiz ochilmoqda (' + TO + ').', false);
                openMail(v);
            } else {
                say(r.data.error || 'Xatolik yuz berdi. Qayta urinib ko\u2018ring.', false);
            }
        }).catch(function () {
            say('Internet bilan muammo. Pochta dasturingiz ochilmoqda (' + TO + ').', false);
            openMail(v);
        }).then(function () { btn.disabled = false; });
    });
})();

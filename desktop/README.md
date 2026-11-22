# RentIT Desktop

هذا المجلد يحتوي نسخة سطح المكتب من المشروع باستخدام Electron.
المسار المعتمد الآن هو:

- تطبيق سطح مكتب لـ Linux Mint و Windows 11
- دخول الجوال عبر المتصفح على `trkeebpro.app` (النطاق `kumeelalnahab.com` متقاعد منذ 2026-11-12)
- لا يوجد مسار APK/Android داخل المستودع بعد الآن

## التشغيل المحلي

```bash
cd desktop
npm install
npm run start
```

## بناء نسخة لينكس مينت

```bash
cd desktop
npm install
npm run dist:linux
```

سيتم حفظ الملف داخل:

`desktop/release/`

## بناء نسخة ويندوز

```bash
cd desktop
npm install
npm run dist:win
```

سيتم إنشاء ملف ZIP داخل `desktop/release/` يحتوي تطبيق Windows الجاهز للتشغيل بعد فك الضغط. تم اعتماد ZIP بدل Portable EXE لأن بناء Portable من لينكس قد يتوقف داخل أدوات `wine` أثناء التغليف.

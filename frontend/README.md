# Frontend

واجهة React الحالية هي واجهة الإنتاج لنطاق `kumeelalnahab.com`، وتشمل مسارات خدمة العملاء ومدير العمليات والفنيين.

## التشغيل

```bash
cd frontend
npm install
npm start
```

## البناء

```bash
npm run build
```

أثناء `prestart` و `prebuild` يتم توليد ملف المعاينة من:

- `../data/data.xlsx`

وينتج عنه:

- `public/excel-import/orders.json`

## النشر

```bash
npm run cf:deploy
```

قبل النشر الإنتاجي:

- اضبط `API_ORIGIN` الصحيح في [frontend/wrangler.toml](/run/media/kumeel/backup/rentit/frontend/wrangler.toml)
- النطاقات الإنتاجية مضبوطة في Wrangler على `kumeelalnahab.com` و `www.kumeelalnahab.com`
- البناء الإنتاجي يعطل source maps

## الصفحات الأساسية

- `src/pages/Home.jsx`
- `src/pages/Login.jsx`
- `src/pages/Dashboard.jsx`
- `src/pages/InternalDailyTasks.jsx`
- `src/pages/InternalWeeklyTasks.jsx`
- `src/pages/OperationsDatePage.jsx`

## الدخول

لا تحفظ أو توثق كلمات مرور فعلية داخل المستودع.

استخدم حسابات التطوير أو الإنتاج التي يتم إنشاؤها عبر قاعدة البيانات/لوحة الإدارة، واحفظ القيم الفعلية خارج Git.

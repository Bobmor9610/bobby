# Edge API

واجهة الـ API الحالية تعمل محليًا أثناء التطوير على جهازك، مع بقاء الكود متوافقًا مع `Cloudflare Workers + D1` عند الحاجة.

## المسار المدعوم

- `POST /api/auth/browser/login` للمتصفح باستخدام HttpOnly cookies فقط
- `POST /api/mobile/auth/login` لتطبيق Android ويعيد جلسة Supabase دون cookies
- `POST /api/mobile/auth/refresh` لتدوير access/refresh tokens
- `POST /api/mobile/auth/logout` لإلغاء جلسة Supabase وتسجيل الخروج محليًا
- `POST /api/auth/login` عقد توافق قديم لا يستخدمه تطبيق Android الحالي
- `GET /api/operations/dashboard`
- `GET /api/operations/summary`
- `POST /api/operations/orders`
- `PUT /api/operations/orders/:id`
- `PUT /api/operations/orders/:id/status`
- `POST /api/operations/excel-import/preview-upload`
- `POST /api/operations/excel-import/upload`
- `GET /api/notifications`
- `PUT /api/notifications/read-all`
- `PUT /api/notifications/:id/read`

## Bindings

- `DB` ربط `D1`
- `JWT_SECRET` سر JWT
- `CORS_ALLOWED_ORIGINS` قائمة Origins المحلية
- `WEB_PUSH_PUBLIC_KEY` المفتاح العام للإشعارات
- `WEB_PUSH_CONTACT_EMAIL` بريد الجهة المرسلة للإشعارات

## التشغيل المحلي

```bash
cd edge-api
npm install
npm run dev
```

المسار المحلي الافتراضي:

- `http://127.0.0.1:8787/api`

للتطوير المحلي:

- ملف `.env` الحالي يكفي لتشغيل `JWT_SECRET` المحلي.
- `npm run dev` يشغّل `scripts/start-local-backend.mjs`.
- إذا احتجت تشغيل Wrangler مباشرة ما زال متاحًا عبر `npm run dev:wrangler`.

إذا أردت استقبال رفع Excel من الموقع العام على هذا الخادم المحلي:

- استخدم `JWT_SECRET` محليًا خاصًا وعشوائيًا في ملف `.dev.vars` غير متتبع. لا تنسخ أي سر من Production أو Staging إلى جهاز تطوير، ولا تعتمد على توكنات مستخدمين حقيقيين محليًا (راجع `AGENTS.md`). النطاق `kumeelalnahab.com` متقاعد منذ 2026-11-12.
- انشر هذا الخادم بعنوان عام ثابت، ثم استخدم هذا العنوان في `EXCEL_UPLOAD_ORIGIN` داخل [frontend/wrangler.toml](/home/bobby/Desktop/rentit/frontend/wrangler.toml:1).

## المايغريشن

```bash
npm run db:migrate:local
npm run db:migrate:remote
```

مايغريشن الحساب المشترك والأدوار:

- `migrations/0024_shared_internal_workspace_roles.sql`

## ملاحظات

- `D1` هي القاعدة الوحيدة المعتمدة.
- الواجهة ترسل الدور الفعال عبر `X-Workspace-Role`.
- الوصول المباشر الإنتاجي إلى الـ API يعتمد على تسجيل الدخول الداخلي وصلاحيات الدور.
- الواجهة التطويرية مربوطة مباشرة بهذا الخادم عبر [frontend/.env.development](/home/bobby/Desktop/rentit/frontend/.env.development:1).
- البريد الإنتاجي يستخدم Google Workspace، لذلك يجب تعطيل Cloudflare Email Routing وحذف سجلات MX الخاصة به من DNS.
- سجل MX المطلوب في Cloudflare DNS هو: `@ MX 1 smtp.google.com`.

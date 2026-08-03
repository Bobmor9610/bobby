# دليل النشر | Deployment Guide

## المعمارية الحالية

- `frontend`: React app منشور عبر Cloudflare Workers Static Assets
- `edge-api`: Cloudflare Worker يحتوي المصادقة والطلبات والإشعارات
- `D1`: قاعدة البيانات الوحيدة المعتمدة للحسابات والطلبات داخل Cloudflare
- `Service Binding`: الواجهة تستدعي `EDGE_API` داخليًا عبر `/api`

ملاحظة:

- للتطوير المحلي لم يعد مطلوبًا نشر الـ backend على Cloudflare.
- شغّل [edge-api/package.json](/home/bobby/Desktop/rentit/edge-api/package.json:1) عبر `npm run dev` ليعمل محليًا على `http://127.0.0.1:8787/api`.

## الحسابات المعتمدة فقط

لا يوجد بعد الآن:
- حساب إدارة عام
- حساب فني مستقل
- صفحة إدارة قديمة
- صفحة فني قديمة

الحسابات المعتمدة هي فقط:
- 4 حسابات مناطق بدور `regional_dispatcher`
- حساب `customer_service`
- حساب `operations_manager`

## 1. المتطلبات

- حساب Cloudflare مفعل
- تسجيل دخول Wrangler:
  - `npx wrangler login`
- Node.js و npm

## 2. إعداد D1

إذا لم تكن قاعدة `tarkeeb_pro_db` موجودة:

```bash
cd edge-api
npx wrangler d1 create tarkeeb_pro_db
```

ثم حدّث `database_id` داخل [edge-api/wrangler.toml](/home/bobby/Desktop/rentit/edge-api/wrangler.toml).

## 3. تنفيذ المخطط وتهيئة الحسابات

نفّذ المخطط الأساسي:

```bash
cd edge-api
npm install
npx wrangler d1 execute tarkeeb_pro_db --remote --file=./migrations/schema.sql
```

ثم امسح الطلبات القديمة والحسابات القديمة وابقِ فقط الحسابات المعتمدة:

```bash
cd edge-api
npx wrangler d1 execute tarkeeb_pro_db --remote --file=./migrations/0017_clear_legacy_service_orders.sql
npx wrangler d1 execute tarkeeb_pro_db --remote --file=./migrations/0018_reset_internal_accounts.sql
```

## 4. Secrets و Vars

### داخل `edge-api`

Secret مطلوب:
- `JWT_SECRET`

Secret مستحسن للإشعارات:
- `WEB_PUSH_PRIVATE_KEY`

Vars موجودة أو مطلوبة:
- `CORS_ALLOWED_ORIGINS`
- `WEB_PUSH_PUBLIC_KEY`
- `WEB_PUSH_CONTACT_EMAIL`

أوامر الإعداد:

```bash
cd edge-api
npx wrangler secret put JWT_SECRET
npx wrangler secret put WEB_PUSH_PRIVATE_KEY
```

للبريد عبر Google Workspace:

- عطّل `Cloudflare Email Routing` حتى لا يضيف Cloudflare سجلات MX خاصة به.
- احذف أي سجلات `MX` قديمة من Cloudflare DNS قبل تفعيل Gmail.
- أضف سجل Google Workspace:
  - Type: `MX`
  - Name: `@`
  - Mail server: `smtp.google.com`
  - Priority: `1`
  - TTL: `Auto`
- أضف سجل التحقق الذي أعطاك Google إذا لم يتم التحقق بعد:
  - Type: `TXT`
  - Name: `@`
  - Content: `google-site-verification=kVPCzzhIkgJd8AddH8pr-0LR2-sqb-xsqQbD_3Y1kog`
- ويمكنك استخدام CNAME التحقق بدل TXT إذا طلب Google ذلك:
  - Type: `CNAME`
  - Name: `m7iaef5qmftu`
  - Target: `gv-4hjcm2evqguzcx.dv.googlehosted.com`
  - Proxy status: `DNS only`

### داخل `frontend`

Vars:
- `API_ORIGIN` ويكون داخليًا مثل `https://edge-api.internal`
- `EXCEL_UPLOAD_ORIGIN`
- `EDGE_API` كـ Service Binding

إذا أردت أن يبقى الموقع عامًا على `kumeelalnahab.com` لكن تمر طلبات رفع Excel عبر جهازك:

- اترك `EDGE_API` كـ Service Binding، واجعل `API_ORIGIN` داخليًا وليس دومين API عام.
- اضبط `EXCEL_UPLOAD_ORIGIN` على عنوان عام يصل إلى جهازك مثل `https://excel-upload.kumeelalnahab.com`.
- هذا العنوان يجب أن يوجّه إلى `edge-api` العامل على جهازك محليًا.
- المسارات التي ستنتقل إلى جهازك فقط هي:
  - `/api/operations/excel-import/preview-upload`
  - `/api/operations/excel-import/upload`
- بقية الطلبات ستبقى على Cloudflare كالمعتاد.

## 5. إعداد الدومين `kumeelalnahab.com`

ملفات التهيئة أصبحت مهيأة على النطاقات التالية:

- `https://kumeelalnahab.com` للواجهة
- `https://www.kumeelalnahab.com` كاسم إضافي للواجهة
- `https://kumeelalnahab.com/api` لمسارات المتصفح عبر الواجهة و`EDGE_API`

بعد ذلك داخل Cloudflare:

- اربط الدومين أو الـ zone الخاصة بـ `kumeelalnahab.com`
- تأكد أن Worker الواجهة مربوط على الدومينين:
  - `kumeelalnahab.com`
  - `www.kumeelalnahab.com`
- تأكد أن Worker الـ API مربوط على:
  - `api.kumeelalnahab.com`
- لا تستخدم سياسات Zero Trust/Access أمام `kumeelalnahab.com` أو `api.kumeelalnahab.com`؛ الحماية تكون من Worker والجلسات الداخلية حتى لا تتعطل طلبات المتصفح ورفع الملفات.

## 6. PWA والإشعارات

الواجهة تدعم الآن:
- `Add to Home Screen`
- `manifest.webmanifest`
- `service worker`
- Push notifications عبر `/api/notifications/subscribe`

لكي تعمل الإشعارات على Cloudflare بشكل كامل:
- تأكد من وجود `WEB_PUSH_PRIVATE_KEY`
- تأكد من بقاء `WEB_PUSH_PUBLIC_KEY` مطابقًا له
- اسمح بالإشعارات من الجوال بعد تسجيل الدخول

## 7. التشغيل المحلي

### Edge API

```bash
cd edge-api
npm run dev
```

إذا كان هذا الخادم سيستقبل رفع Excel من المستخدمين عبر الموقع العام:

- اجعل `JWT_SECRET` في [edge-api/.env](/home/bobby/Desktop/rentit/edge-api/.env:1) مطابقًا لسر الإنتاج حتى تُقبل توكنات تسجيل الدخول القادمة من `kumeelalnahab.com`.
- انشره بعنوان عام عبر Tunnel أو reverse proxy ثم ضع هذا العنوان في `EXCEL_UPLOAD_ORIGIN` داخل [frontend/wrangler.toml](/home/bobby/Desktop/rentit/frontend/wrangler.toml:1) قبل نشر الواجهة.

### Frontend

```bash
cd frontend
npm install
npm run cf:dev
```

### Backend

```bash
cd backend
npm install
npm run dev
```

## 8. النشر

### Edge API

```bash
cd edge-api
npm run deploy
```

### Frontend

```bash
cd frontend
npm run cf:deploy
```

## 9. التحقق بعد النشر

- افتح `/login`
- افتح `https://kumeelalnahab.com/api/health` وتأكد أن الرد `ok`
- سجّل الدخول بحساب منطقة أو خدمة العملاء أو مدير العمليات
- فعّل `Add to Home Screen` من الجوال
- فعّل الإشعارات من الشريط العلوي داخل التطبيق
- غيّر حالة طلب وتأكد من وصول التنبيه
- تأكد أن حسابات المناطق تدخل إلى `/regions`
- تأكد أن خدمة العملاء تدخل إلى `/customer-service`
- تأكد أن مدير العمليات يدخل إلى `/operations-manager`

## 10. ملاحظات مهمة

- ملف [frontend/wrangler.toml](/home/bobby/Desktop/rentit/frontend/wrangler.toml) يربط الواجهة مباشرة مع `EDGE_API`
- ملف [frontend/wrangler.toml](/home/bobby/Desktop/rentit/frontend/wrangler.toml) يدعم الآن `EXCEL_UPLOAD_ORIGIN` لتوجيه رفع Excel فقط إلى خادم عام على جهازك
- ملف [frontend/cloudflare/worker.js](/home/bobby/Desktop/rentit/frontend/cloudflare/worker.js) لا يستخدم fallback إلى دومين API عام؛ يمرر `/api` عبر `EDGE_API`
- ملف [frontend/cloudflare/worker.js](/home/bobby/Desktop/rentit/frontend/cloudflare/worker.js) يوجّه مسارات رفع Excel فقط إلى `EXCEL_UPLOAD_ORIGIN` عندما يكون مضبوطًا
- ملف [frontend/cloudflare/worker.js](/home/bobby/Desktop/rentit/frontend/cloudflare/worker.js) يمرر طلبات الواجهة والـ API ويضيف رؤوس أمان صارمة
- ملف [edge-api/migrations/0018_reset_internal_accounts.sql](/home/bobby/Desktop/rentit/edge-api/migrations/0018_reset_internal_accounts.sql) هو إعادة الضبط المعتمدة للحسابات الداخلية
- ملف [edge-api/src/index.js](/home/bobby/Desktop/rentit/edge-api/src/index.js) أصبح يرسل إشعارات push مباشرة للمستخدم المستهدف عند إنشاء notification
- النشر الإنتاجي المعتمد في هذا المستودع أصبح مبنيًا على `Cloudflare Workers + D1` فقط
- أي تكاملات قديمة مع قواعد أخرى تعتبر خارج المسار التشغيلي الحالي وليست جزءًا من الإعداد المعتمد

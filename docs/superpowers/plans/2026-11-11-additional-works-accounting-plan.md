# Additional Works and Accounting Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** إضافة قسم «الأعمال الإضافية» في الموقع: الفني أو مدير الفنيين يرفع طلب أعمال إضافية مرتبطًا بطلب خدمة، ثم ينتقل الطلب إلى تبويب جديد «المحاسبة» مخصص لمراجعة الأعمال الإضافية واعتمادها نهائيًا، مع شهادة PDF تُصدر من البيانات المعتمدة فقط.

**Architecture:** تقسيم المسؤولية (قرار المالك 2026-11-11): الفني يحدد العمل ويقترح السعر، والمحاسب يملك السعر النهائي. لكل سطر ثلاثة أسعار: مرجعي من كتالوج يديره المحاسب، ومقترح من الفني، ومعتمد من المحاسب. كل طلب يحفظ لقطة ثابتة من الوصف والوحدة والأسعار، والإجماليات والضريبة تُحسب في قاعدة البيانات فقط. دورة الحالة تديرها RPCs من نوع `service_role` بأقفال صفوف وإصدار تفاؤلي ومفتاح idempotency وسجل أحداث append-only. الـ Worker هو حد التفويض الوحيد، والواجهة تعرض فقط.

**Tech Stack:** React (frontend)، Cloudflare Worker (`edge-api/`)، Supabase Postgres، R2 الخاص للمرفقات، الاختبارات القائمة بالمستودع.

**Reference:** المنطق الحالي في `/home/bob/WorkOrdersAndroidApp` (`AdditionalInstallServiceFactory`, `AdditionalInvoiceLineBuilder`, `AdditionalInvoiceExportValidator`, `AdditionalWorksWarrantyPdfExporter`, `AccountingFragment`).

## Global Constraints

- لا نشر ولا ترحيل ولا seed على الإنتاج `ebpdlfweiojtqwrragzc` دون موافقة صريحة من المالك على الإجراء المحدد.
- التطوير والتحقق على Staging `vujcasxqmzltfmstijwu` فقط، وتشغيل `npm run ops:staging-gate:remote` قبل نشر Staging.
- المسار الحالي يحتوي تعديلات غير ملتزم بها؛ لا تُلمس ولا تُعاد صياغتها.
- لا تجاوز لـ `securityGateway`، ولا مفاتيح خلفية في المتصفح، ولا حالة عامة متغيرة في الـ Worker.
- كل الجداول الجديدة: RLS مفعّل، ولا صلاحيات لـ `anon`/`authenticated`، وصلاحيات ضيقة لـ `service_role` فقط.
- المبالغ تُخزن `numeric(12,2)` وتُحسب في Postgres فقط. الإجماليات القادمة من العميل تُتجاهل.
- الميزة تعمل خلف مفتاحين `ADDITIONAL_WORKS_HTTP_ENABLED` و `ADDITIONAL_WORKS_WRITES_ENABLED` (افتراضيًا `false`) على غرار مفاتيح `ASSIGNMENT_POLICY_*`.

## تقييم الفكرة (لماذا الفكرة مناسبة وما الذي يجب تحسينه عن Android)

الفكرة مناسبة لأنها تفصل بين من ينفّذ العمل ومن يعتمده ماليًا، وهذا الضبط المالي الصحيح. لكن نقل تطبيق Android كما هو يحمل عيوبًا يجب ألا تنتقل إلى الموقع:

| المشكلة في Android | الحل في الموقع |
|---|---|
| الفني يعدل الأسعار محليًا (`warrantyServicePrices`) | كتالوج مركزي بإصدارات، والفني يدخل الكمية فقط |
| لا اعتماد ولا سجل؛ الشهادة تصدر فورًا | دورة حالة + تبويب محاسبة + أحداث append-only |
| رقم الشهادة `ASI-yyyyMMdd-HHmm` قد يتكرر | رقم تسلسلي من sequence: `AW-2026-000123` |
| `parseDouble` يعيد قيمة بديلة بصمت عند الإدخال الخاطئ | رفض صريح لأي كمية غير صالحة مع رسالة خطأ |
| البحث بجزء من رقم الجوال قد يطابق طلبًا خاطئًا | الطلب يُفتح من صفحة طلب خدمة محدد مُسند للفني |
| لا مرفقات تثبت العمل | صور قبل/بعد في R2 الخاص (اختيارية أو إلزامية حسب البند) |
| مصدران للحقيقة إذا استمر Android بإصدار شهادات | Android يتحول لاحقًا إلى قراءة/رفع عبر نفس الـ API (Phase 7) |

## Decisions Required From Owner (before Task 1)

القيم الموصى بها مكتوبة أولًا؛ التنفيذ يبدأ بها ما لم يحدد المالك غيرها.

- [x] **D1 – من يملك تبويب المحاسبة؟** قرار المالك 2026-11-11: دور مساحة عمل جديد `accountant`. نُفذت الواجهة (`/accountant`) والدور ومنع الجمع مع `technician` في الترحيل `20261111120000_accountant_workspace_role.sql`. ربط `admin` بالطابور يتم مع مسارات الاعتماد.
- [x] **D2 – من يحدد السعر؟** قرار المالك 2026-11-11: الفني يقترح السعر (المرجعي يظهر تلقائيًا، والتغيير يتطلب سببًا، ويمكن إضافة بند مخصص غير موجود في الكتالوج). المحاسب يدير الكتالوج ويعتمد أو يعدل سعر كل سطر مع سبب إلزامي عند الاختلاف. المحاسب لا يغير الكمية ولا نوع العمل؛ يعيد الطلب للتصحيح. لا يوجد خصم على مستوى الطلب.
- [x] **D3 – الضريبة:** قرار المالك 2026-11-11: كل الأسعار **غير شاملة** ضريبة القيمة المضافة. الضريبة 15% تُضاف على المجموع، و `vat_rate` تُحفظ في لقطة الطلب حتى لا تتغير الطلبات القديمة إذا تغيرت النسبة.
- [ ] **D4 – مراجعة مدير الفنيين:** موصى به: إذا رفع الفني، يذهب الطلب مباشرة إلى المحاسبة ويظهر للمدير للمتابعة. خطوة «اعتماد المدير» تُضاف لاحقًا كحالة اختيارية إذا احتاجها التشغيل.
- [x] **D5 – التحصيل:** الفني يُدخل `collected_amount` (المبلغ المستلم فعلًا شاملًا الضريبة) عند الرفع، والمحاسب يرى الفرق بينه وبين الإجمالي المعتمد. التسوية المالية الكاملة مرحلة لاحقة.
- [x] **D7 – ورقة العميل في الموقع:** الفني يصدر **إيصالًا مبدئيًا** مكتوبًا عليه «غير معتمد» بالمبلغ المستلم، والشهادة النهائية تصدر بعد الاعتماد بالسعر المعتمد ورقم تسلسلي.
- [ ] **D6 – تأكيد الأسعار:** مراجعة البنود الـ15 وأسعارها الافتراضية (غير شاملة الضريبة) المنقولة من `AdditionalInstallServiceFactory` قبل seed الكتالوج. الـ seed منفصل عن ترحيل الجداول، ويمكن للمحاسب إدخال الكتالوج من واجهته بدلًا منه.

## State Machine

```
(المسودة في نموذج المتصفح فقط ولا تُحفظ)
submit ──► submitted ──approve──► approved (نهائي، غير قابل للتعديل)
                     │  ▲
           return    │  │ resubmit
                     ▼  │
              returned_for_correction
                     │
submitted ──reject──► rejected (نهائي)
approved  ──void (admin فقط، سبب إلزامي)──► voided
```

قواعد ثابتة:
- `approved` و `rejected` و `voided` حالات نهائية. trigger يمنع أي `UPDATE` على أسطر طلب في حالة نهائية.
- فصل المهام: من رفع الطلب لا يعتمده حتى لو كان `admin`.
- طلب مفتوح واحد فقط لكل طلب خدمة (`submitted` أو `returned_for_correction`) عبر partial unique index.
- كل انتقال يتحقق من `expected_version` ويرجع `409 ADDITIONAL_WORK_VERSION_CONFLICT` عند التعارض، فلا يعتمد محاسبان الطلب نفسه مرتين.

## File Structure

| Area | Files |
|---|---|
| Migration | `supabase/migrations/2026111xxxxxxx_additional_works_foundation.sql` |
| Contract (pure) | `edge-api/src/services/additionalWorksContract.js` |
| Service | `edge-api/src/services/additionalWorksService.js` |
| Routes | `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js` |
| Adapter | `edge-api/src/db/supabaseAdapter.js` (named `additionalWorks` boundary) |
| PDF | `edge-api/src/services/additionalWorksCertificate.js` |
| Frontend API | `frontend/src/repositories/additionalWorksRepository.js` |
| Technician UI | `frontend/src/pages/TechnicianAdditionalWorks.jsx`, `frontend/src/components/AdditionalWorkForm.jsx` |
| Accounting UI | `frontend/src/pages/AccountingAdditionalWorks.jsx`, `frontend/src/components/AdditionalWorkReviewDrawer.jsx` |
| Navigation | `frontend/src/utils/workspaceNavigation.js`, `WorkspaceGuide.jsx` |
| Docs | `API.md`, `DATABASE.md`, `ARCHITECTURE.md` |

---

## Task 1: Database foundation

- [x] دور `accountant` (ترحيل `20261111120000_accountant_workspace_role.sql`).
- [x] ترحيل `20261111130000_additional_works_foundation.sql` (جداول وقيود وحراس فقط، بلا RPCs وبلا seed). تم التحقق منه محليًا داخل معاملة متراجعة عبر `supabase/tests/additional_works_foundation.sql`؛ لم يُطبق على Staging أو الإنتاج:
  - `additional_work_catalog_state`: صف واحد (`id = true`) يحمل `catalog_version` للتحكم التفاؤلي.
  - `additional_work_catalog_items`: `code` فريد بصيغة `^[a-z][a-z0-9_]{1,63}$`، عناوين ووحدات ثنائية اللغة، `reference_unit_price numeric(12,2) >= 0` **غير شامل الضريبة**، `quantity_kind in ('integer','decimal')`، `max_quantity > 0`، `requires_photo`، `status in ('active','inactive')`، `sort_order`. لا حذف (لا `DELETE` لـ `service_role`).
  - `additional_work_catalog_events` (append-only): سجل كل إنشاء أو تغيير سعر أو حالة، بالقيم السابقة واللاحقة.
  - `additional_work_requests`: `request_number` فريد بصيغة `AW-YYYY-NNNNNN` من `additional_work_request_number_seq`، `service_order_id` و `technician_id` و `submitted_by_user_id` بمفاتيح أجنبية `on delete restrict`، `status`، `version >= 1`، `catalog_version`، `vat_rate between 0 and 1`، `proposed_subtotal/vat/total` دائمًا، و `approved_subtotal/vat/total` إلزامية في `approved/voided` وفارغة في غيرها، و `collected_amount >= 0`، وحقول القرار والإلغاء مع أسبابها، و idempotency (`unique (submitted_by_user_id, idempotency_key)` + بصمة 64-hex).
    - قيود: `vat = round(subtotal * vat_rate, 2)` و `total = subtotal + vat` لكلا الجانبين، وسبب إلزامي في `rejected`/`returned_for_correction`/`voided`، ومُقرر مختلف عن الرافع.
    - partial unique: طلب مفتوح واحد لكل `service_order_id` في `submitted`/`returned_for_correction`.
  - `additional_work_request_lines`: `price_source in ('catalog','override','custom')`؛ `catalog` يعني المقترح = المرجعي، و `override` يعني مختلف مع `override_reason` إلزامي، و `custom` بلا بند كتالوج وبلا سعر مرجعي. `approved_unit_price` اختياري حتى الاعتماد، وأي اختلاف عن المقترح يتطلب `price_adjustment_reason`. الإجماليات `generated always ... stored`. بند كتالوج لا يتكرر في نفس الطلب.
  - `additional_work_request_files`: بيانات كائن R2 خاص فقط (`image/jpeg|png|webp`، ≤ 5 MiB، SHA-256).
  - `additional_work_request_events` (append-only).
  - حراس (triggers): الأحداث append-only؛ الطلبات في الحالات النهائية لا تتغير إلا `approved -> voided`؛ الأسطر والملفات لا تتغير ولا تُحذف بعد أن يصبح الطلب نهائيًا، والأسطر تُعدل فقط في `submitted` (أسعار المحاسب) أو `returned_for_correction` (تصحيح الفني)، والملفات تُضاف فقط في الحالتين المفتوحتين.
  - RLS على كل الجداول، و `revoke all ... from public, anon, authenticated, service_role`، ثم grants ضيقة لـ `service_role`.
  - Indexes: `(status, submitted_at desc, id desc)` لطابور المحاسبة، و `(technician_id, created_at desc, id desc)` لقائمة الفني، والمفاتيح الأجنبية.
- [ ] Seed الكتالوج بالبنود الـ15 بعد تأكيد D6 (ترحيل منفصل أو إدخال المحاسب من الواجهة).

## Task 2: Transactional RPCs

كلها `security invoker`، `set search_path = ''`، وتنفيذها مسحوب من `PUBLIC/anon/authenticated` ومتاح لـ `service_role` فقط. كل دالة تعيد التحقق من نشاط المستخدم ودوره، وتكتب الحدث والتدقيق في نفس المعاملة.

**الحالة:** نُفذت في `20261111140000_additional_works_commands.sql` مع `attach_additional_work_request_file` و `read_additional_work_catalog` و `read_additional_work_request`، وتم التحقق منها محليًا عبر `supabase/tests/additional_works_commands.sql` داخل معاملة متراجعة (بما فيها التنفيذ كـ `service_role`). لم تُطبق على Staging. المتبقي للتحقق على Staging: التزامن الفعلي بين جلستين (قراران متزامنان، رفعان متزامنان لنفس الطلب)، وصلاحيات `service_role` على جداول الهوية، و Supabase advisors. الطلبات المؤهلة: `in_transit` و `completed` فقط.

- [x] `submit_additional_work_request(p_service_order_id, p_lines jsonb, p_note, p_idempotency_key, p_fingerprint, p_actor_user_id, p_actor_role, p_worker_request_id)`:
  - قفل `service_orders` للصف، والتحقق من أن الطلب مُسند للفني، أو لعضو في فريق المدير في حالة مدير الفنيين.
  - رفض حالة الطلب الملغى (القائمة المسموحة تُحدد من حالات `service_orders` الفعلية).
  - التحقق من كل سطر: البند نشط، الكمية > 0 و ≤ `max_quantity`، وعدد صحيح إذا كان `quantity_kind='integer'`، وعدم تكرار البند.
  - لكل سطر كتالوج: نسخ السعر المرجعي؛ إذا اختلف السعر المقترح يصبح `override` مع سبب إلزامي. للبند المخصص: وصف ووحدة وسعر مقترح إلزامية. حساب `proposed_subtotal/vat/total` بنسبة `vat_rate` الحالية (0.15)، وحفظ `collected_amount`، وتوليد `request_number`.
  - Idempotency: نفس المفتاح + نفس البصمة يعيد النتيجة السابقة. نفس المفتاح + بصمة مختلفة يرفع `ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED`.
- [x] `resubmit_additional_work_request(p_request_id, p_expected_version, p_lines, ...)`: فقط من `returned_for_correction` وبواسطة الرافع الأصلي أو مديره. يعيد بناء الأسطر بأسعار الكتالوج المرجعية الحالية ويسجلها في الحدث.
- [x] `decide_additional_work_request(p_request_id, p_expected_version, p_action in ('approve','reject','return'), p_note, p_line_prices jsonb, ...)`: `accountant` أو `admin` فقط، ويمنع أن يكون المقرر هو `submitted_by_user_id`. عند الاعتماد يجب أن يحدد `approved_unit_price` لكل سطر (الافتراضي = المقترح) مع سبب لكل اختلاف، ثم تُحسب `approved_subtotal/vat/total`. السبب إلزامي في reject/return.
- [x] `void_additional_work_request(...)`: `admin` فقط، سبب إلزامي، من `approved` فقط.
- [x] `save_additional_work_catalog(p_expected_catalog_version, p_items jsonb, ...)`: `accountant` أو `admin`، ويكتب `additional_work_catalog_events`. لا حذف، بل `inactive`. تغيير السعر لا يمس الطلبات السابقة بفضل اللقطة.
- [x] `read_additional_work_requests(...)`: قراءة مقيدة بـ cursor (حد أقصى 100) وفلاتر الحالة والتاريخ والفني والمدينة.

## Task 3: Worker contract and service

- [x] (ضمن `additionalWorksService.js` بدل ملف منفصل) دوال نقية مُصدّرة: تطبيع الأسطر، ورفض الأرقام غير المنتهية أو السالبة أو النصوص، وتحويل الأرقام العربية `٠-٩` إلى لاتينية بشكل صريح (لا fallback صامت)، وحساب البصمة SHA-256 على الشكل المطبّع، وحدود الحجم (≤ 20 سطرًا، ملاحظة ≤ 1000 حرف).
- [x] `additionalWorksService.js`: يستدعي RPCs عبر adapter مسمى، ويحوّل أخطاء Postgres إلى أكواد HTTP ثابتة (`400/403/404/409/422`)، ويعيد DTO مختصرًا بلا حقول داخلية.
- [x] مصفوفة التفويض في الـ service مع إعادة تحقق كاملة في RPC:

| Action | technician | technician manager | accountant | admin | operations_manager |
|---|---|---|---|---|---|
| Submit/resubmit | طلباته المسندة فقط | طلبات فريقه | ✗ | ✗ | ✗ |
| View | طلباته | فريقه | الكل | الكل | قراءة فقط |
| Approve/reject/return | ✗ | ✗ | ✓ (ليس طلبه) | ✓ (ليس طلبه) | ✗ |
| Void | ✗ | ✗ | ✗ | ✓ | ✗ |
| Catalog edit | ✗ | ✗ | ✓ | ✓ | ✗ |
| Propose price / custom item | ✓ (مع سبب) | ✓ (مع سبب) | ✗ | ✗ | ✗ |
| Final line price | ✗ | ✗ | ✓ (مع سبب عند الاختلاف) | ✓ | ✗ |

## Task 4: Routes

**الحالة:** نُفذت كل المسارات أدناه عدا التصدير والشهادة (Task 5)، خلف `ADDITIONAL_WORKS_HTTP_ENABLED` و `ADDITIONAL_WORKS_WRITES_ENABLED` (كلاهما `false`). مسار عرض الصور أُضيف: `GET /api/additional-works/:id/files/:fileId`. الأرقام العربية تُحوّل في الواجهة؛ الـ API يقبل أرقام JSON فقط بمنزلتين عشريتين كحد أقصى.

أضف المسارات في `routeMatcher.js`، مع rate limiting، وحدود حجم الطلب، و request ID، والتحقق من مفاتيح الميزة:

| Method | Path | Notes |
|---|---|---|
| GET | `/api/additional-works/catalog` | البنود النشطة + `catalog_version` |
| GET | `/api/technician/additional-works` | الفني أو الفريق، cursor |
| POST | `/api/technician/orders/:orderId/additional-works` | `Idempotency-Key` header إلزامي |
| POST | `/api/technician/additional-works/:id/resubmit` | `expected_version` |
| POST | `/api/technician/additional-works/:id/files` | R2 خاص، أنواع الصور فقط، حد حجم |
| GET | `/api/accounting/additional-works` | طابور + فلاتر |
| GET | `/api/accounting/additional-works/:id` | تفاصيل + أحداث + روابط صور موقعة |
| POST | `/api/accounting/additional-works/:id/decision` | approve/reject/return |
| POST | `/api/accounting/additional-works/:id/void` | admin |
| GET | `/api/accounting/additional-works/export` | XLSX (مكتبة `xlsx` موجودة في edge-api) |
| GET | `/api/additional-works/:id/certificate` | PDF، للحالة `approved` فقط |
| PUT | `/api/accounting/additional-works/catalog` | `expected_catalog_version`، للمحاسب والإدارة |

## Task 5: Certificate PDF

- [ ] تُبنى الشهادة من صف الطلب المعتمد وأسطره المحفوظة فقط، لا من الكتالوج الحالي.
- [ ] نقل تخطيط `AdditionalWorksWarrantyPdfExporter` (ثنائي اللغة، الإجمالي، إقرار الفني، رقم الشهادة، الرقم الضريبي) مع اختيار مكتبة توليد PDF متوافقة مع Workers في بداية المهمة (تحقق Context7 قبل الاختيار).
- [ ] الرقم المعروض هو `request_number`، وتاريخ الاعتماد ومن اعتمده يظهران في الشهادة.

## Task 6: Frontend

- [ ] **الفني / مدير الفنيين:**
  - زر «أعمال إضافية» في صفحة الطلب (`/technician/orders/:id`) يفتح `AdditionalWorkForm`: البنود من الكتالوج مع السعر المرجعي معبأً مسبقًا، وإدخال الكمية، وتعديل السعر مع سبب إلزامي، وزر «بند غير مدرج»، وحقل المبلغ المستلم، ومعاينة المجموع + ضريبة 15% مع تنبيه أن الإجمالي النهائي يحسبه الخادم ويعتمده المحاسب.
  - توليد `Idempotency-Key` مرة واحدة لكل فتح نموذج، وتعطيل الزر أثناء الإرسال، وإعادة نفس المفتاح عند إعادة المحاولة بعد خطأ شبكة.
  - صفحة `/technician/additional-works` بحالات ملوّنة، وسبب الإرجاع، وزر «تعديل وإعادة إرسال».
  - إضافة عنصر «الأعمال الإضافية» في قسم المهام داخل `workspaceNavigation.js`.
- [ ] **المحاسبة:**
  - مساحة عمل `accountant` في `workspaceNavigation.js` تحتوي تبويب «المحاسبة» ← «الأعمال الإضافية»، وتظهر أيضًا للـ admin.
  - `AccountingAdditionalWorks.jsx`: تبويبات (بانتظار الاعتماد / مُعاد للتصحيح / معتمد / مرفوض)، وفلاتر التاريخ والفني والمدينة، وملخص المبالغ.
  - `AdditionalWorkReviewDrawer`: بيانات العميل والطلب، الأسطر، الصور، سجل الأحداث، وأزرار اعتماد/إرجاع/رفض مع حوار تأكيد وسبب إلزامي. رسالة 409 تعيد تحميل الطلب بدل الكتابة فوق قرار آخر.
  - تصدير Excel، وتحميل الشهادة للمعتمد.
  - تبويب «قائمة الأسعار»: المحاسب يضيف البنود ويعدل السعر المرجعي (غير شامل الضريبة) أو يوقف البند، مع سجل التغييرات.
  - في المراجعة: لكل سطر الأسعار الثلاثة بلون حسب المصدر (أخضر مطابق، برتقالي معدّل بسبب، أحمر مخصص أو أقل من المرجعي)، وحقل السعر المعتمد مع سبب عند الاختلاف، ومقارنة `collected_amount` بالإجمالي المعتمد.
- [ ] **الإيصال المبدئي (D7):** الفني يحمّل إيصالًا مبدئيًا «غير معتمد» بعد الرفع مباشرة بالمبلغ المستلم والإجمالي المقترح شاملًا الضريبة.
- [ ] تحديث `WorkspaceGuide` لكل صفحة جديدة، والنصوص بالعربية والإنجليزية.

## Task 7: Android alignment (later phase)

- [ ] إيقاف تعديل الأسعار محليًا وقراءة الكتالوج من `/api/additional-works/catalog`.
- [ ] الرفع عبر نفس endpoint، والشهادة تُحمّل من الخادم بعد الاعتماد. حتى ذلك الحين يُوثق أن شهادات Android غير معتمدة محاسبيًا.

## Task 8: Tests

- [ ] **Contract unit tests:** كميات `0`، `-1`، `1.5` لبند integer، `"abc"`، أرقام عربية، تجاوز `max_quantity`، بند مكرر، أكثر من 20 سطرًا.
- [ ] **Service/authorization tests:** كل خلية في المصفوفة أعلاه، وفني يرفع على طلب غير مسند له (403)، ومحاسب يعتمد طلبه (403).
- [ ] **Idempotency:** إعادة نفس الطلب تعيد نفس `request_number`، والمفتاح نفسه بمحتوى مختلف يعيد 409.
- [ ] **Concurrency on Staging:** قراران متزامنان على نفس الطلب ينتج عنهما نجاح واحد و 409 واحد. رفعان متزامنان لنفس طلب الخدمة ينتج عنهما طلب مفتوح واحد.
- [ ] **Immutability:** محاولة تعديل أسطر طلب معتمد عبر `service_role` تفشل بالـ trigger.
- [ ] **Money:** تقريب `quantity * price` بدقة منزلتين، وتطابق مجموع الأسطر مع `subtotal`، وتغيير سعر الكتالوج لا يغير طلبًا قديمًا.
- [ ] **Frontend tests:** النموذج، الطابور، حوار القرار، وإخفاء التبويب عن الأدوار غير المصرح لها.
- [ ] **Playwright E2E:** فني يرفع، محاسب يرجع، فني يعدل، محاسب يعتمد، تحميل الشهادة.

## Task 9: Verification and rollout

- [ ] Worker: `npm --prefix edge-api test`, `run lint`, `run staging:gate`, `run staging:dry-run`.
- [ ] Frontend: `test:ci`, `worker:test`, `lint`, `build`, `staging:gate`, `staging:build:verify`.
- [ ] تطبيق الترحيل على Staging، ثم التحقق من migration parity، وتشغيل Supabase security و performance advisors.
- [ ] تفعيل `ADDITIONAL_WORKS_HTTP_ENABLED` ثم `ADDITIONAL_WORKS_WRITES_ENABLED` على Staging، واختبار smoke بحسابات فني ومدير ومحاسب.
- [ ] تحديث `API.md` و `DATABASE.md` و `ARCHITECTURE.md`.
- [ ] الإنتاج: طلب موافقة صريحة للترحيل، ثم نسخة احتياطية موثقة، ثم ترحيل، ثم seed الكتالوج، ثم تفعيل المفاتيح على مراحل.

## Operational Risks

- **مصدران للحقيقة** طالما Android يصدر شهادات محلية (Task 7).
- **تغيير الأسعار:** يحميه نظام اللقطة. يجب إبلاغ الفنيين أن الطلبات المعادة للتصحيح تُسعّر بالكتالوج الحالي.
- **الضريبة:** خطأ في D3 يعني شهادات خاطئة قانونيًا. يُحسم قبل الإنتاج.
- **صلاحيات المحاسب:** دور جديد يحتاج مراجعة `securityGateway` وكل قوائم الأدوار في الواجهة حتى لا يحصل على صلاحيات غير مقصودة.

# الخطة التقنية لمحاسبة الأعمال الإضافية: التسعير والفوترة والتحصيل

التاريخ: 2026-12-08. الحالة: خطة للمراجعة فقط. لم يُغيَّر أي كود، ولم تُنشأ أي ترحيلات، ولم يُلمس أي قاعدة بيانات (Staging أو Production)، ولم يُنشر شيء.

المرجع الملزم: `docs/superpowers/plans/2026-12-03-additional-works-pricing.md` (مواصفة المالك، غير مُتتبَّعة في git) وملحقها `docs/superpowers/plans/2026-12-04-zatca-field-matrix.xlsx` (ورقة واحدة «مطابقة الحقول»، 150 صفًا تقابل صفوف قاموس الهيئة 4-153، بأعمدة: الحقل، المعرّف، مسار UBL، المصدر في التصميم، حالة الحقل في ستة أنواع مستندات، قواعد EN وKSA، الصيغة، العرض، اختبار القبول). السياق: `2026-11-11-additional-works-accounting-plan.md` و`2026-11-11-additional-works-codex-handoff.md`. نمط البنية: `2026-12-08-quality-workspace-technical-plan.md`.

المصدر المقروء: `origin/main` عند الالتزام `7e37421d` عبر شجرة عمل للقراءة فقط (`/home/bob/rentit-accounting-read`، حُذفت بعد القراءة). كل مسار ملف نسبي إلى جذر المستودع، وأرقام الأسطر تخص هذا الالتزام. ما يعتمد على قواعد الهيئة خارج المواصفة مُستشهد بمصدر رسمي، وما لم يُتحقق منه مكتوب صراحةً «يحتاج تحقق».

المحتويات:

1. ملخص المتطلبات
2. الموجود والناقص
3. نموذج البيانات وملفات الترحيل
4. آلات الحالة
5. الفوترة الإلكترونية السعودية
6. أوامر Worker ومساراته
7. الشاشات حسب الدور
8. المستندات والتسليم
9. المطابقة والتقارير
10. اختبارات القبول
11. ترتيب التنفيذ والمخاطر والتراجع
12. قرارات مطلوبة من المالك قبل البرمجة
13. خريطة المصادر

---

## 1. ملخص المتطلبات

البائع هو المنشأة دائمًا، والفاتورة باسمها. المقاول (الفني أو فريقه) ينفّذ ويقبض نيابةً عنها ولا يصدر فاتورة.

**التسعير والخصم**

- ثلاث حالات للبند: بند مدرج بسعر القائمة يُحصَّل فورًا دون موافقة؛ خصم يطلبه الفني بالريال قبل الضريبة لكل بند (عدة بنود في طلب واحد) يعلّق التحصيل حتى قرار المحاسب؛ بند غير مدرج يرفعه الفني بالوصف والكمية ويسعّره المحاسب، ثم يؤكد الفني موافقة العميل على السعر.
- سعر البند المدرج من نسخة قائمة الأسعار المثبتة على الطلب، لا من الفني. يُمنع تجاوز موافقة الخصم بتعديل سعر الوحدة. المراجعة تعرض: السعر الأصلي، الخصم، الصافي، الضريبة، الإجمالي.
- يُقفل السعر والخصم لحظة دفع العميل، بصرف النظر عن موعد التوريد للمنشأة.
- مثال: 100 ريال، 15%: المستحق 115. خصم 10 معتمد: صافي 90، ضريبة 13.50، مستحق 103.50. رفض الخصم: المستحق 115.
- دفعة واحدة بكامل المستحق النهائي. الخادم يرفض أي مبلغ لا يطابق بالهللة (100.00 و115.01 مرفوضان، 115.00 يُقبل مرة واحدة)، ولا ينشئ حركة مالية عند الاختلاف.

**المشتري**

- حساب عميل لكل كيان قانوني، وفروع الكيان على طلباتها، وكشف حسب الفرع ورصيد موحّد افتراضيًا. الكيانات المستقلة في مجموعة ضريبية واحدة لها حسابات مستقلة. عند الغموض لا تُدمج الأرصدة قبل تحقق المحاسب.
- المشتري الفعلي قد يختلف عن الحاضر في الموقع. للشركة أو المؤسسة يدخل المحاسب بيانات الفوترة قبل الإصدار. الفاتورة تحفظ لقطة اسم المشتري وعنوانه وتسجيله الضريبي، والطلب يحفظ موقع التنفيذ.

**الشركة (آجل)**

- قبل البدء يسجّل المحاسب ممثل الشركة الموافق، والمبلغ الموافق عليه شامل الضريبة، ومرجع الموافقة (أمر شراء أو رسالة). بعد تأكيده يظهر الطلب للفني جاهزًا للتنفيذ.
- بعد التنفيذ يرفع الفني الكمية المنفذة لكل بند وسبب أي نقص. يراجع المحاسب ويصدر فاتورة ضريبية قياسية مستقلة لكل طلب عن المنفّذ فعلًا، بأسعاره المعتمدة وحصته من الخصم. تُحفظ الكمية المطلوبة والمنفذة كلٌّ على حدة. يحدد المحاسب تاريخ الاستحقاق، وتُتابع مهلة الإصدار النظامية بصورة مستقلة (أقصاها اليوم 15 من الشهر التالي لشهر التوريد حسب المواصفة) مع تنبيه قبل انتهائها.
- لا عهدة ولا توريد على الفني لطلب الشركة. يُتاح مستحق المقاول بعد التحقق من وصول كامل دفعة الشركة.
- مطابقة البنك: تحويل واحد يُسجَّل مرة واحدة بقيمته وتاريخه، ويُخصَّص لفاتورة أو عدة فواتير للشركة نفسها. الفاتورة لا تُعدّ مسددة إلا بتغطية كاملة. المتبقي رصيد دائن غير مخصص. يجوز جمع رصيد دائن سابق وتحويل جديد لتسوية فاتورة واحدة. عند الغموض يبقى المبلغ دون تخصيص.
- الإشعار الدائن بعد الإصدار: سبب، ورقم الأصل، والبنود، والفرق بعد الخصم وضريبته. يخفض مستحق الفاتورة المفتوحة، أو يُضاف إلى رصيد الشركة الدائن إذا كانت مسددة، ثم يُخصَّص لفاتورة لاحقة أو يُرد بتحويل، مع منع الاستخدام مرتين.
- التسليم: جهة استلام وقناة افتراضيتان في حساب الشركة، ومستلم خاص لفاتورة واحدة عند الطلب دون تغيير الافتراضي.

**الفرد (مقدّم قبل التنفيذ)**

- يدفع كامل المستحق قبل البدء، للمقاول أو بتحويل مباشر لحساب المنشأة. يبدأ التنفيذ بعد تسجيل قبض المقاول كاملًا أو تأكيد المحاسب للتحويل. توريد المقاول لاحقًا خطوة مستقلة عن إذن البدء.
- التسليم: يختار العميل واتساب (يُعرض أولًا) أو البريد، ويؤكد الرقم أو العنوان. إعادة الإرسال تستخدم المستند نفسه برقمه وتاريخه.

**الإلغاء وتغيير الكمية**

- إلغاء كامل بعد الدفع وقبل التنفيذ: رد كامل الدفعة شاملة الضريبة بعد الخصم المعتمد. إن كان المبلغ في عهدة المقاول يرده للعميل ويسجّل إثباته، وتُقفل العهدة بحركة رد مستقلة بعد تحقق المحاسب. إن وصل للمنشأة يرده المحاسب. الرد مرتبط بالدفعة الأصلية ولا يتكرر.
- إذا صُرف مستحق المقاول قبل الإلغاء: يُرد للعميل فورًا، ويُسجَّل على المقاول ذمة بالمبلغ المصروف، تُخصم من مستحقات الأعمال الإضافية أو التركيب للمقاول نفسه، وكل خصم مرتبط بالطلب الملغى ودفعة الصرف. في الصرف المجمّع يقتصر الاسترداد على نصيب الطلب.
- إلغاء بند غير منفذ من طلب مدفوع: رد المدفوع عن البند فقط، وتسوية المقاول بقيمته (ذمة إن صُرف، أو استبعاد من المعلق).
- إلغاء جزء من الكمية: الفني يرفع الكمية المنفذة وسبب النقص، والمحاسب يعتمد مبلغ الرد قبل صرفه، والتنفيذ يُسجّل منفصلًا عن الاعتماد. الرد = المدفوع فعلًا عن البند × الكمية الملغاة ÷ الكمية الأصلية، والمحتفظ به + المردود = المدفوع بالهللة. مثال: 103.50 عن 10 أمتار، نُفذ 7: رد 31.05، تنفيذ 72.45.
- زيادة الكمية بعد السداد: طلب جديد مرتبط بالأصل للزيادة فقط، بقواعد التسعير نفسها. الفرد يوافق ويدفع قبل التنفيذ، والشركة وفق شروطها الآجلة. الأصل لا يتغير.

**المقاول**

- المستحق جاهز للصرف بمجرد التحقق من وصول كامل المبلغ لحساب المنشأة ومطابقته بالطلب، دون اشتراط بدء العمل أو إتمامه. الصرف بقرار المحاسب.
- مستحقات التركيب تُصرف بتحويل منفصل عن مستحقات الأعمال الإضافية. عدة مستحقات أعمال إضافية للمقاول نفسه تُجمع في تحويل واحد يساوي مجموعها، وتُستبعد من الدفعات اللاحقة.
- توريد المقاول: تحويل مستقل لكل طلب. يُسجَّل مرجع التحويل عند مطابقته مع طلب واحد فقط. التحويل المجمّع من المقاول لا يعلّم الطلبات «مورّدة». عند تعدد الطلبات المحتملة بالمبلغ نفسه يبقى بانتظار المطابقة.
- ثلاثة سجلات مستقلة لكل طلب: تحصيل العميل، توريد المقاول، دفعة المنشأة للمقاول. لا خصم ضريبة مدخلات تلقائي، وإثبات التحويل يُربط بسند الصرف.

**الفوترة السعودية**

- فرد مقدّم: مبسطة دفعة مقدمة (386، KSA-2 يبدأ بـ 02) عند القبض بتاريخ القبض الفعلي، ثم مبسطة 388 عند التنفيذ تسوّي المقدّم (BT-113، مرجع 386، صافي صفر). شركة آجلة: قياسية 388 (KSA-2 يبدأ بـ 01) تمر بالاعتماد قبل التسليم. تصحيح: 381 دائن و383 مدين على مسار الأصل.
- XML وفق UBL 2.1، عداد المستندات وبصمة المستند السابق في سلسلة واحدة، ختم وQR حسب النوع، حفظ الأصل المعتمد، إبلاغ المبسطة خلال 24 ساعة، تمييز الرفض من الانقطاع من المهلة، عدم ازدواج فاتورة البيع، تنبيه المحاسب، إجراءات إخطار الأعطال، شهادات الامتثال والإنتاج، حماية المفتاح، منع حذف المستندات أو تعديلها أو إعادة العداد أو ضبط الساعة، الأرشيف والاسترجاع والتصدير والاستعادة.
- قبل الربط: جدول انطباق كامل، وعينات صحيحة ومرفوضة، وتحقق محلي، ثم بيئة الهيئة التجريبية. بوابة الإنتاج تتطلب بيانات المكلف ومرحلة إلزامه ووحدة الإصدار وموافقة المالك.

**ترتيب التنفيذ الذي حددته المواصفة** (السطر 188): نموذج الأحداث والمعاملات ومنع التكرار، ثم مسار الفرد من القبض إلى التسوية، ثم الشركة والتصحيح، ثم XML والحماية والأرشيف والتسليم واختبارات الواجهات.

---

## 2. الموجود والناقص

| المجال | الموجود في `origin/main` (مع المصدر) | الناقص للمواصفة |
|---|---|---|
| الدور | `accountant` في `edge-api/src/constants/userRoles.js:7`، ومنع جمعه مع `technician` في `supabase/migrations/20261111120000_accountant_workspace_role.sql` | لا شيء للدور. لا يوجد دور مقاول أو مفهوم «جهة صرف» للمقاول (لا كلمة contractor أو IBAN في الترحيلات أو Worker) |
| كتالوج الأسعار | `additional_work_catalog_items` بسعر مرجعي غير شامل الضريبة (`supabase/migrations/20261111130000_additional_works_foundation.sql:42-60`)، و`catalog_version` و`vat_rate` في `additional_work_catalog_state` (السطور 31-40)، وأحداث الكتالوج (62-77) | معنى السعر يتغير من «مرجعي» إلى «سعر قائمة ملزم». لا فئة ضريبية للبند (S/Z/E/O) ولا رمز وحدة UN/ECE. البنود الـ15 لم تُزرع بعد (قرار D6 مفتوح في خطة نوفمبر، السطر 47) |
| تسعير السطر | ثلاثة أسعار: مرجعي، مقترح من الفني، معتمد من المحاسب؛ `price_source in ('catalog','override','custom')` مع سبب للتجاوز (`20261111130000_additional_works_foundation.sql:194-237`) | **يتعارض مع المواصفة**: الفني يغيّر سعر البند المدرج (`override`) بدل طلب خصم، وهذا ما تمنعه المواصفة صراحةً (السطر 11). لا حقل خصم ولا قرار خصم مستقل |
| الضريبة | `vat = round(subtotal * vat_rate, 2)` على مستوى الطلب (`20261111130000_additional_works_foundation.sql:125-128`، والحساب في `supabase/migrations/20261111140000_additional_works_commands.sql:522`) و`round(quantity * price, 2)` للسطر (`foundation.sql:212-213`) | ضريبة لكل سطر (KSA-11) ولكل فئة (BT-117) وقواعد تقريب الهيئة. المواصفة تطلب مراجعة التقريب حسب الحقل والفئة واختبار فروق الهللة |
| دورة الطلب | `submitted → approved/rejected/returned_for_correction`, `approved → voided` (`foundation.sql:92-94`، الحارس 351-417)، اعتماد المحاسب لكل طلب (`commands.sql:655-843`)، والإلغاء للإدارة فقط (`commands.sql:845-905`) | المواصفة لا تتطلب موافقة على البنود المدرجة بسعرها الكامل. تحتاج حالات: انتظار قرار التسعير، انتظار تأكيد العميل، انتظار الدفع، انتظار موافقة الشركة، جاهز للتنفيذ، تقرير التنفيذ، الإلغاء قبل الدفع وبعده |
| أهلية الطلب | قبول الرفع في `scheduled, assigned, in_transit, delayed, completed` (`supabase/migrations/20261122130000_additional_works_before_installation.sql:11-12`) | لا شيء |
| طلب واحد مفتوح | فهرس فريد جزئي لكل أمر خدمة (`foundation.sql:174-176`) | طلب زيادة مرتبط بالأصل (`parent_request_id`) يجب ألا يصطدم بهذا القيد |
| المبلغ المستلم | `collected_amount` يُدخله الفني مع الرفع (`foundation.sql:107-108`، `commands.sql:512`)، والحقل في النموذج (`frontend/src/components/additionalWorks/AdditionalWorkForm.jsx:16,134`) | **يتعارض مع المواصفة** (السطر 90: «يرسل نموذج الفني الحالي السعر المقترح والمبلغ المستلم ضمن عملية واحدة»). المطلوب فصل تحديد المستحق عن تسجيل الدفع، وتسجيل لحظة القبض والجهة القابضة ووقت التسجيل، والمطابقة بالهللة |
| الترقيم | `request_number` بصيغة `AW-YYYY-NNNNNN` من sequence عامة (`foundation.sql:83,87`، `commands.sql:529-530`) | sequence يترك فجوات عند التراجع. أرقام المستندات الضريبية (IRN) وعداد ICV وسلسلة PIH غير موجودة |
| الإيصال والشهادة | PDF بـ `jsPDF` وخط مضمّن (`edge-api/src/services/additionalWorksCertificate.js:1-2,35-162`): إيصال مبدئي «غير معتمد» وشهادة اعتماد، بمبالغ تُقرأ بالهللة بـ `BigInt` (السطور 11-24) | ليس فاتورة ضريبية: لا رقم ضريبي للمورد، لا مشتري، لا UUID، لا QR، لا XML. المواصفة تسميه «إيصال تشغيلي» (السطر 139) |
| تصدير الطابور | XLSX (`edge-api/src/services/additionalWorksExport.js:5-28`) وسياسة `excel` (`edge-api/src/modules/securityGateway.js:16-19`) | تقارير كشف العميل والمقاول والمطابقة |
| المسارات | 15 مسارًا (`edge-api/src/routeMatcher.js:26-40`، الربط في `edge-api/src/routeHandlers.js:304-318`)، الخدمة `edge-api/src/services/additionalWorksService.js` (الأدوار 24-31، المفاتيح 349-351)، المحوّل `edge-api/src/db/supabaseAdapter.js:2468-2560`، الإنشاء `edge-api/src/services/applicationService.js:81,476,911` | كل مسارات المالية والمستندات |
| المفاتيح | `ADDITIONAL_WORKS_HTTP_ENABLED` و`ADDITIONAL_WORKS_WRITES_ENABLED` = `"true"` في الإنتاج (`edge-api/wrangler.toml:75-76`) وStaging (215-216). فعّلها المالك في الإنتاج 2026-11-22 | مفاتيح جديدة للمسار الجديد، وخطة إيقاف كتابة المسار القديم |
| واجهة الفني | `frontend/src/pages/TechnicianAdditionalWorks.jsx`، زر من صفحة الطلب (`frontend/src/pages/TechnicianWorkspace.jsx:1692`)، والمسارات (`frontend/src/App.js:307-308`) | عرض الإجراء المتاح حسب الحالة: تحصيل بالسعر الكامل، انتظار القرار، تحصيل بعد القرار، تقرير التنفيذ، إثبات الرد |
| واجهة المحاسب | `frontend/src/pages/AccountantWorkspace.jsx` (طابور بخمس حالات، 12-18؛ مراجعة وكتالوج)، `AdditionalWorkReview.jsx`، `AdditionalWorkCatalog.jsx`، المسارات `App.js:232-233`، الملاحة `frontend/src/utils/workspaceNavigation.js:316-328` | الحسابات، قرارات التسعير، البنك والتخصيص، الردود، الإشعارات، المستندات، المقاولون، التقارير. ملاحظة: `AccountantWorkspace.jsx:78` يبني `/admin/accounting` للمدير لكن لا مسار بهذا الاسم في `App.js` |
| الأدلة والملفات | `additional_work_request_files` (صور فقط، ≤5 ميغابايت، `foundation.sql:252-263`)، R2 الخاص `FILES_BUCKET` (`edge-api/wrangler.toml:120-122,274-276`) | ملفات إثبات (تحويل، رد، موافقة الشركة) بأنواع تشمل PDF، وتخزين XML/PDF الصادر غير قابل للتغيير |
| التدقيق | جدول الأحداث append-only (`foundation.sql:272-317`)، وكل حدث يكتب `audit_logs` (`commands.sql:385-433`)، و`service_role` له `select, insert` فقط على `audit_logs` (`supabase/migrations/20260809062305_assignment_integrity_outbox.sql:37`) | النمط صالح ويُعاد استخدامه |
| التعارضات | رموز `ADDITIONAL_WORK_*` تُرفع بـ `raise exception` (SQLSTATE P0001) وتُترجم في `additionalWorksService.js:35-60`. نمط `PT409` (`supabase/migrations/20261116093000_project_business_conflicts_nonretryable.sql:1-11`) | الأوامر الجديدة تستخدم `PT409` للتعارض الحتمي |
| الإشعارات | `create_operational_notification` بقائمة أدوار مغلقة لا تشمل `accountant` (`supabase/migrations/20261022165650_operational_notification_outbox.sql:31`)، ونمط المطالبة مرة واحدة (`DATABASE.md:774-778`، `supabase/migrations/20261201100000_day_close_notifications.sql`) | إشعار المحاسب (قرار تسعير، مستند متعثر، مهلة إبلاغ أو إصدار، تحويل غير مطابق) |
| الجدولة والطوابير | `scheduled` (`edge-api/src/services/applicationService.js:371-401`) يعمل على كل تعبير كرون؛ الإنتاج `*/5` و`2-59/10` (`wrangler.toml:38`)، Staging `2-59/10` (198). طابور واحد يوجّه حسب `body.type` (`applicationService.js:272-280`، `wrangler.toml:168-175`) | مهمة إصدار/إبلاغ/تسليم مستأنفة، وكنس المهل |
| واتساب والبريد | `sendWhatsAppTextMessage` و`sendWhatsAppTemplateMessage` فقط (`edge-api/src/services/whatsappService.js:224,246`)؛ البريد عبر `env.SEND_EMAIL` لتنبيهات داخلية (`applicationService.js:257,740`) ولا ربط `send_email` في `edge-api/wrangler.toml` | إرسال مستند PDF عبر واتساب (رسالة مستند أو رابط)، وقناة بريد لعملاء خارجيين |
| الفوترة الإلكترونية | **لا شيء**: بحث `zatca|fatoora|invoice|credit_note|vat_number|refund|payout|custody` في الترحيلات وWorker والواجهة بلا نتائج ذات صلة (الوحيدة: تسمية «شهادة الرقم الضريبي» في `frontend/src/components/Footer.jsx:30`) | النظام كاملًا |
| العملاء | لا جدول عملاء؛ `service_orders.customer_name, phone, address` نصوص (`supabase/migrations/20260527000000_core_schema_from_d1.sql:155-165`). حقلا `extras_total` و`copper_meters` قديمان على الطلب (السطور 206-208، يكتبهما `edge-api/src/services/ordersService.js:915-922`) | حسابات العملاء والفروع وبيانات الفوترة |
| مالك النظام | `system_owner` (`edge-api/src/services/systemAuthorityService.js:3`، الجدول `supabase/migrations/20260829090512_system_owner_authority.sql`) | يُستخدم لإعدادات المورد ووحدة الإصدار (قرار 4) |
| النظام البصري | `--sec-finance` (`frontend/src/styles/tokens.css:58,141,178,218`، القاعدة 234)، `sectionForPath` يعيد `finance` لـ `/accountant` و`/additional-works` (`frontend/src/utils/sectionAccent.js:8`)، الحارس `frontend/src/styles/tokens.test.js:70,78` و`visualGuard.test.js` | لا لون جديد؛ تُضاف مسارات جديدة إلى `sectionForPath` |

**الخلاصة**: الموجود أساس سليم من حيث الأمان (RLS، `service_role` فقط، أحداث append-only، idempotency، إصدار تفاؤلي، تدقيق مركزي)، لكن نموذج التسعير والتحصيل (السعر المعدّل من الفني، والمبلغ المستلم مع الرفع، واعتماد كل طلب) يخالف المواصفة، ولا يوجد أي شيء من الفوترة الضريبية أو المطابقة أو التسويات.

---

## 3. نموذج البيانات وملفات الترحيل

### 3.1 مبادئ عامة

- كل جدول: RLS مفعّل بلا سياسات، و`revoke all ... from public, anon, authenticated, service_role`، ثم منح صريح لـ `service_role` (نمط `foundation.sql:599-636`). لا تدفق مباشر من المتصفح.
- جداول الأحداث والحركات والمحاولات والمستندات الصادرة: `SELECT, INSERT` فقط، ومشغّل `before update or delete` يرفع خطأ (نمط `guard_additional_work_append_only`، `foundation.sql:299-321`). جداول الحالة: `SELECT, INSERT, UPDATE` بلا `DELETE`، ومشغّل يسمح بالانتقالات المعرّفة فقط (نمط `foundation.sql:351-417`).
- كل أمر كتابة دالة `SECURITY INVOKER` بـ `search_path=''` و`lock_timeout='3s'`، تعيد فحص الفاعل ودوره، وتكتب الحدث و`audit_logs` في المعاملة نفسها (نمط `commands.sql:385-433`). التعارض الحتمي يُرفع بـ `PT409` لا `40001`. رموز الأخطاء بادئتها `AW_` و`FIN_` و`TAXDOC_`.
- idempotency: `(actor_user_id, idempotency_key uuid)` فريد مع بصمة SHA-256 للأمر المطبّع (نمط `foundation.sql:118-124`). المفتاح نفسه بمحتوى مختلف = 409.
- `timestamptz` للحظات (القبض، التسجيل، الإصدار، الإرسال)، و`date` لتاريخ التوريد والاستحقاق وقيمة الحركة البنكية. حدود الأيام والأشهر بتوقيت `Asia/Riyadh` داخل الدوال.
- المفاتيح الأجنبية `on delete restrict`.

### 3.2 تمثيل المال

**القرار المقترح**: `numeric(12,2)` في Postgres، وأعداد صحيحة بالهللة (`BigInt`) داخل Worker عند بناء XML وPDF والتحقق.

- `numeric(12,2)` هو النمط القائم في كل جداول الأعمال الإضافية (`foundation.sql:100-108,207-213`) والحسابات تتم في SQL حيث الدقة عشرية ولا أخطاء فاصلة عائمة. التحويل إلى `integer` بالهللة يكسر التوافق مع البيانات المنتجة منذ 2026-11-22 ويضاعف كود التحويل دون مكسب.
- قيود CHECK على كل مبلغ: `>= 0` و`= round(x, 2)`، وكل مجموع محسوب في SQL ومُتحقق منه بمشغّل مؤجل (نمط `foundation.sql:518-586`).
- Worker لا يحسب مبلغًا ماليًا أبدًا، لكنه يقرأ المبالغ المحفوظة نصًا ويحوّلها إلى هللات بـ `BigInt` (الدالة `minor` في `additionalWorksCertificate.js:11-18`)، ثم يُخرجها في XML بالضبط كما حُفظت.
- قاعدة الحصص (الرد الجزئي، حصة الخصم): `share = round(total * part / whole, 2)` و`remainder = total - share`، فيتساوى المجموع بالهللة دائمًا (مثال المواصفة: `round(103.50 * 3 / 10, 2) = 31.05`، والباقي 72.45).
- قواعد تقريب الضريبة لكل سطر ولكل فئة ومستوى المستند، والتسامح المسموح بين مجموع ضرائب الأسطر وضريبة الفئة: **يحتاج تحقق** من قواعد BR-KSA وBR-CO في معيار XML قبل تثبيت الصيغة. يُكتب الاختبار من أمثلة الهيئة الرسمية.

### 3.3 الترقيم والسلسلة دون فجوات

- `nextval` لا يصلح لأرقام المستندات: يترك فجوات عند التراجع. يُستخدم جدول عدّاد بصف لكل سلسلة يُقفل بـ `select ... for update` داخل معاملة الإصدار نفسها، فإما يُصدر المستند ويتقدم العداد، وإما يتراجعان معًا.
- لكل وحدة إصدار (EGS) عداد ICV واحد وسلسلة PIH واحدة تمر عبر كل أنواع المستندات (فواتير وإشعارات)، كما تشترط الهيئة: «The E-Invoice Solution unit must not generate more than one sequence so that all invoices generated by an E-Invoice Solution Unit are linked using "Previous Invoice Hash" value into a single chain» ([الدليل التفصيلي، v2، ص. 27](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-Invoicing_Detailed__Guideline.pdf)).
- المستند المرفوض من الاعتماد يحتفظ بعداده وبصمته، والتصحيح مستند جديد بعداد جديد: «every document shall have its own hash and counter value. Rejected document's hash and counter value should not be changed or updated» (المصدر نفسه، الأسئلة الشائعة، ص. 61).
- رقم الفاتورة (IRN، BT-1) سلسلة مستقلة مقروءة لكل نوع، مثل `INV-2026-000001` و`CRN-2026-000001` (الصيغة قرار 9). لا تُعاد الأرقام إلى الصفر.
- الإصدار متسلسل لكل وحدة بسبب القفل. حجم الأعمال الإضافية صغير فلا مشكلة أداء، ويُختبر بعشرين إصدارًا متزامنًا.
- لا توجد دالة ولا صلاحية لتعديل العداد أو البصمة: لا `UPDATE` لـ `service_role` إلا عبر أمر الإصدار، والمشغّل يرفض أي تقدم غير `+1`.

### 3.4 ثبات المستندات الصادرة

- `tax_documents` و`tax_document_lines`: لا `UPDATE` على الحقول الصادرة ولا `DELETE`. الحالة القابلة للتغيير (الاعتماد، الإبلاغ، التسليم) في جداول محاولات منفصلة append-only، وعمود حالة ملخص يتحرك عبر مشغّل يسمح بالانتقالات فقط.
- لقطة المورد والمشتري والأسطر والإجماليات تُحفظ `jsonb` وأعمدة صريحة عند الإصدار. تغيير عنوان الشركة لاحقًا لا يغيّرها (جدول المطابقة الثاني، المواصفة السطر 168).
- XML الصادر والمعتمد من الهيئة وPDF في R2 تحت مفتاح يتضمن SHA-256، مع حفظ البصمة في الصف. تحقق دوري يقارن البصمة (اختبار سلامة الأرشيف).
- حظر تغيير الساعة: وقت الإصدار يأتي من `now()` في Postgres فقط، لا من الجهاز ولا من Worker.

### 3.5 ملفات الترحيل المرتبة

آخر ترحيل في `origin/main` هو `20261201110000_daily_report_skip_archived_orders.sql`. خطة الجودة حجزت الأسماء من `20261208090000` إلى `20261208102000` (`2026-12-08-quality-workspace-technical-plan.md`، القسم 3.2). المحاسبة تُنفَّذ أولًا، فتأخذ الأسماء التالية بعد المحجوز حتى لا يتصادم اسم، وعلى خطة الجودة إعادة ترقيم ملفاتها بعد آخر ترحيل محاسبي قبل أن تبدأ (لأن Supabase يرفض تطبيق ترحيل أقدم من آخر ترحيل مطبّق دون `--include-all`). يُحدَّث الطابع الزمني الفعلي عند فتح كل PR.

| # | الملف (اسم مقترح) | المحتوى |
|---|---|---|
| 1 | `20261209090000_finance_supplier_and_customer_accounts.sql` | ملف المورد بإصدارات، حسابات العملاء، الفروع، جهات التسليم، أحداثها |
| 2 | `20261209091000_aw_v2_requests.sql` | طلبات الأعمال الإضافية بالنموذج الجديد وأسطرها وقرارات التسعير وموافقة الشركة وتقارير التنفيذ وتغييرات الكمية |
| 3 | `20261209092000_finance_receipts_bank_allocations.sql` | تحصيلات العملاء، الحركات البنكية، التخصيصات، أرصدة العملاء الدائنة |
| 4 | `20261209093000_finance_refunds_and_contractor_ledger.sql` | الردود، عهدة المقاول، توريداته، مستحقاته، دفعات الصرف، ذمم الاسترداد ومقاصّتها |
| 5 | `20261209094000_tax_documents.sql` | وحدات الإصدار، العدادات، المستندات وأسطرها، المحاولات، المهام، التسليمات |
| 6 | `20261209095000_aw_v2_commands.sql` | أوامر الطلب والتسعير والتنفيذ والإلغاء |
| 7 | `20261209100000_finance_commands.sql` | أوامر التحصيل والمطابقة والتخصيص والرد والصرف |
| 8 | `20261209101000_tax_document_commands.sql` | أوامر الإصدار وتسجيل نتيجة الهيئة والتسليم والإشعارات |
| 9 | `20261209102000_finance_read_models.sql` | القراءة والطوابير والكشوف والمطابقة |
| 10 | `20261209103000_accountant_notifications.sql` | إضافة `accountant` إلى أدوار الإشعار، ومطالبات التنبيه مرة واحدة |

**قرار هيكلي (القرار 1)**: جداول جديدة للنموذج الجديد (`aw_*`) بدل تعديل جداول نوفمبر. السبب: حراس `additional_work_*` تقارن `to_jsonb` بقوائم حقول ثابتة (`foundation.sql:386-412,471-477`)، ودورة حالتها وقيود مبالغها (`approved_presence`، `decision_presence`) مبنية على «اعتماد كل طلب»، وفي الإنتاج بيانات حقيقية منذ 2026-11-22. التعديل في مكانه يعني إعادة كتابة كل الحراس والقيود على بيانات حية. الجداول القديمة تبقى للقراءة، ويُعاد استخدام الكتالوج نفسه (مع أعمدة إضافية) لأن البند والسعر هما نفسهما.

### 3.6 ملخص SQL لكل ملف

**الملف 1 — المورد والعملاء**

```sql
create table public.finance_supplier_profiles (      -- إصدارات؛ لا تعديل بعد أول استخدام
  id bigint generated always as identity primary key,
  version integer not null unique check (version >= 1),
  legal_name_ar text not null, legal_name_en text not null default '',
  vat_number text not null check (vat_number ~ '^3[0-9]{13}3$'),   -- الصيغة يحتاج تحقق (BR-KSA-39)
  other_id_scheme text not null check (other_id_scheme in ('CRN','MOM','MLS','700','SAG','OTH')), -- القائمة يحتاج تحقق
  other_id text not null,
  street text not null, building_number text not null check (building_number ~ '^[0-9]{4}$'), -- يحتاج تحقق
  additional_number text not null default '', district text not null, city text not null,
  postal_code text not null check (postal_code ~ '^[0-9]{5}$'), country_code text not null default 'SA',
  effective_from timestamptz not null, created_by_user_id bigint not null references public.users(id),
  created_at timestamptz not null default now()
);  -- مشغّل: يُمنع UPDATE/DELETE؛ التغيير = إصدار جديد

create table public.customer_accounts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('individual','company')),
  legal_name text not null, legal_name_en text not null default '',
  vat_status text not null check (vat_status in ('registered','not_registered','unknown')),
  vat_number text check (vat_number ~ '^3[0-9]{13}3$'),
  tax_group_vat_number text,                         -- مجموعة ضريبية: معلومة فقط، الرصيد لكل كيان
  other_id_scheme text, other_id text,
  address jsonb not null default '{}'::jsonb,         -- نفس حقول عنوان المورد
  payment_terms_days integer check (payment_terms_days between 0 and 365),
  status text not null default 'active' check (status in ('active','inactive','needs_review')),
  version integer not null default 1,
  created_by_user_id bigint not null references public.users(id),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint company_has_billing check (kind = 'individual' or (length(btrim(legal_name)) > 0 and address <> '{}'::jsonb)),
  constraint registered_has_vat check (vat_status <> 'registered' or vat_number is not null)
);
create unique index customer_accounts_vat_once on public.customer_accounts (vat_number, other_id)
  where vat_number is not null;  -- كيانات المجموعة الضريبية الواحدة تختلف في other_id؛ يحتاج قرار 6

create table public.customer_account_branches (id ..., customer_account_id ... references customer_accounts,
  name text not null, address jsonb not null, status text ..., unique (customer_account_id, name));

create table public.customer_account_delivery_contacts (id ..., customer_account_id ...,
  channel text not null check (channel in ('email','whatsapp')), recipient text not null,
  is_default boolean not null default false, ...);
create unique index ... on customer_account_delivery_contacts (customer_account_id) where is_default;

create table public.customer_account_events (...);   -- append-only: إنشاء، تعديل بيانات فوترة، دمج مرفوض...
```

عميل فرد لكل طلب: يُنشأ حساب `individual` بالاسم والهاتف من الطلب عند الحاجة، ولا يتطلب عنوانًا ولا رقمًا ضريبيًا (المبسطة لا تتطلب بيانات المشتري إلا في حالات خاصة: **يحتاج تحقق** من عمود «مبسطة» في المصفوفة لصفوف المشتري).

**الملف 2 — طلبات النموذج الجديد**

```sql
alter table public.additional_work_catalog_items
  add column vat_category text not null default 'S' check (vat_category in ('S','Z','E','O')),
  add column unit_code text not null default '' check (length(unit_code) <= 20); -- رمز UN/ECE: يحتاج تحقق
-- معنى reference_unit_price يصبح «سعر القائمة الملزم». لا تغيير على الأعمدة القائمة.

create sequence public.aw_request_number_seq;   -- رقم داخلي للطلب؛ الفجوات مقبولة لأنه ليس مستندًا ضريبيًا
create table public.aw_requests (
  id bigint generated always as identity primary key,
  request_number text not null unique,            -- AWR-YYYY-NNNNNN
  service_order_id bigint not null references public.service_orders(id),
  technician_id bigint not null references public.technicians(id),
  contractor_technician_id bigint not null references public.technicians(id), -- المدير الأعلى: قرار 7
  parent_request_id bigint references public.aw_requests(id),   -- زيادة كمية بعد الدفع
  buyer_kind text not null check (buyer_kind in ('individual','company')),
  customer_account_id bigint references public.customer_accounts(id),
  branch_id bigint references public.customer_account_branches(id),
  execution_site jsonb not null,                  -- لقطة عنوان التنفيذ من الطلب
  status text not null check (status in (
    'pricing_pending','awaiting_customer_confirmation','awaiting_payment','awaiting_company_approval',
    'ready_to_execute','execution_reported','completed',
    'canceled_before_payment','cancellation_pending_refund','canceled_refunded')),
  version integer not null default 1,
  catalog_version integer not null, vat_rate numeric(5,4) not null,
  net_total numeric(12,2) not null, vat_total numeric(12,2) not null, gross_total numeric(12,2) not null,
  price_locked_at timestamptz,                     -- لحظة الدفع؛ بعدها لا تغيير سعر ولا خصم
  invoice_due_date date,                           -- للشركة
  supply_date date,                                -- تاريخ التوريد الفعلي
  idempotency_key uuid not null, command_fingerprint text not null, created_by_user_id bigint not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (created_by_user_id, idempotency_key),
  check (vat_total >= 0 and gross_total = net_total + vat_total)
);
create unique index aw_requests_one_open_root_per_order on public.aw_requests (service_order_id)
  where parent_request_id is null and status in ('pricing_pending','awaiting_customer_confirmation','awaiting_payment','awaiting_company_approval');

create table public.aw_request_lines (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id),
  line_no smallint not null, catalog_item_id bigint references public.additional_work_catalog_items(id),
  label_ar text not null, label_en text not null default '', unit_ar text not null, unit_code text not null default '',
  vat_category text not null default 'S', vat_rate numeric(5,4) not null,
  ordered_quantity numeric(10,2) not null check (ordered_quantity > 0),
  executed_quantity numeric(10,2) check (executed_quantity >= 0 and executed_quantity <= ordered_quantity),
  canceled_quantity numeric(10,2) not null default 0,
  shortfall_reason text not null default '',
  list_unit_price numeric(12,2),                   -- لقطة سعر القائمة؛ null للبند غير المدرج قبل تسعيره
  pricing_kind text not null check (pricing_kind in ('list','custom')),
  custom_unit_price numeric(12,2),                 -- يحدده المحاسب فقط
  discount_requested numeric(12,2) not null default 0 check (discount_requested >= 0),
  discount_approved numeric(12,2) not null default 0 check (discount_approved >= 0),
  discount_status text not null default 'none' check (discount_status in ('none','pending','approved','rejected')),
  discount_reason text not null default '',
  line_net numeric(12,2) not null, line_vat numeric(12,2) not null, line_gross numeric(12,2) not null,
  unique (request_id, line_no),
  check (pricing_kind = 'list' and catalog_item_id is not null and list_unit_price is not null and custom_unit_price is null
      or pricing_kind = 'custom' and catalog_item_id is null and list_unit_price is null),
  check (discount_approved <= round(ordered_quantity * coalesce(list_unit_price, custom_unit_price, 0), 2)),
  check (discount_status = 'approved' or discount_approved = 0),
  check (line_gross = line_net + line_vat)
);
-- حارس: لا تغيير على السعر أو الخصم بعد price_locked_at؛ الكمية المنفذة والملغاة فقط عبر الأوامر.
-- قاعدة لا يمكن تجاوزها: الفني لا يملك أي أمر يكتب list_unit_price أو custom_unit_price أو discount_approved.

create table public.aw_pricing_decisions (...);   -- append-only: لكل سطر قرار خصم أو سعر، صاحبه ووقته وسببه
create table public.aw_company_approvals (        -- موافقة ممثل الشركة قبل البدء
  id ..., request_id ... unique, representative_name text not null,
  approved_gross numeric(12,2) not null, reference text not null, evidence_file_id bigint,
  recorded_by_user_id bigint not null, confirmed_at timestamptz not null);
create table public.aw_execution_reports (...);   -- الكميات المنفذة وأسباب النقص لكل سطر، ومراجعة المحاسب
create table public.aw_request_events (...);      -- append-only، مع audit_logs
create table public.finance_files (...);          -- إثباتات: تحويل، رد، موافقة؛ image/* و application/pdf، R2 خاص، SHA-256
```

المستحق يُحسب في SQL فقط: `line_net = round(qty * unit_price, 2) - discount_approved`، و`line_vat = round(line_net * vat_rate, 2)` (قاعدة التقريب يحتاج تحقق، القسم 3.2)، و`net_total` مجموع الصافي.

**الملف 3 — التحصيل والبنك والتخصيص**

```sql
create table public.finance_bank_transactions (    -- قيد كشف البنك كما ورد؛ لا يُعدَّل
  id ..., direction text check (direction in ('in','out')),
  value_date date not null, amount numeric(12,2) not null check (amount > 0),
  bank_reference text not null, counterparty text not null default '',
  purpose text not null check (purpose in ('customer_receipt','contractor_remittance','contractor_payout','customer_refund','unknown')),
  customer_account_id bigint references customer_accounts(id),
  contractor_technician_id bigint references technicians(id),
  recorded_by_user_id bigint not null, recorded_at timestamptz not null default now(),
  unique (bank_reference, value_date, amount, direction)   -- منع تسجيل الحركة نفسها مرتين: قرار 11
);

create table public.finance_customer_receipts (     -- تحصيل العميل (السجل الأول من الثلاثة)
  id ..., request_id bigint references aw_requests(id),       -- للفرد؛ null لتحويل شركة يخصَّص لاحقًا
  customer_account_id bigint not null,
  method text check (method in ('contractor_collected','direct_transfer')),
  amount numeric(12,2) not null check (amount > 0),
  received_at timestamptz not null,                -- لحظة القبض من العميل
  recorded_at timestamptz not null default now(), -- لحظة التسجيل
  verified_at timestamptz,                         -- لحظة تحقق المحاسب (للتحويل المباشر)
  bank_transaction_id bigint references finance_bank_transactions(id),
  received_by_technician_id bigint references technicians(id),
  status text check (status in ('recorded','verified','reversed_entry')),
  idempotency_key uuid not null, ...);
create unique index one_verified_receipt_per_individual_request
  on finance_customer_receipts (request_id) where status in ('recorded','verified') and request_id is not null;

create table public.finance_allocations (            -- مصدر → فاتورة
  id ..., source_kind text check (source_kind in ('bank_transaction','credit_note_balance','receipt')),
  source_id bigint not null, tax_document_id uuid not null references tax_documents(id),
  amount numeric(12,2) not null check (amount > 0), allocated_by_user_id bigint not null,
  allocation_group uuid not null,                    -- عملية مطابقة واحدة قد تنشئ عدة تخصيصات
  created_at timestamptz not null default now());
-- قيود يتحقق منها الأمر تحت قفل المصدر والفواتير:
--   مجموع التخصيص من مصدر ≤ قيمته؛ مجموع التخصيص لفاتورة ≤ مستحقها؛ المصدر والفاتورة لنفس الحساب.
-- لا عمود رصيد مخزَّن يمكن أن ينحرف: الرصيد المتاح = قيمة المصدر − مجموع تخصيصاته، يُحسب تحت القفل.
```

**الملف 4 — الردود ودفتر المقاول**

```sql
create table public.finance_refunds (
  id ..., request_id bigint not null, receipt_id bigint not null references finance_customer_receipts(id),
  credit_note_id uuid references tax_documents(id),
  scope text check (scope in ('full','line','partial_quantity','credit_balance')),
  scope_detail jsonb not null,                      -- الأسطر والكميات الملغاة
  amount numeric(12,2) not null check (amount > 0),
  payer text check (payer in ('contractor','company')),
  status text check (status in ('approved','executed_pending_verification','executed','canceled')),
  approved_by_user_id bigint not null, approved_at timestamptz not null,
  executed_at timestamptz, executed_by_user_id bigint, proof_file_id bigint, bank_transaction_id bigint);
-- مجموع الردود غير الملغاة على دفعة ≤ قيمتها، وعلى كمية سطر ≤ كميته المدفوعة (فحص تحت قفل السطر).

create table public.contractor_custody_entries (   -- عهدة الفرد عند المقاول: قبض (+)، توريد (−)، رد للعميل (−)
  id ..., contractor_technician_id ..., request_id ..., kind text check (kind in ('collected','remitted','refunded_to_customer')),
  amount numeric(12,2) not null, source_id bigint not null, created_at ...);  -- append-only
create table public.contractor_remittances (        -- السجل الثاني: توريد المقاول، تحويل واحد ↔ طلب واحد
  id ..., request_id bigint not null unique, bank_transaction_id bigint not null unique, amount ..., matched_by_user_id ...);
create table public.contractor_payables (           -- مستحق المقاول لكل طلب
  id ..., request_id bigint not null unique, contractor_technician_id ...,
  amount numeric(12,2) not null,                     -- قاعدة المبلغ: قرار 8
  status text check (status in ('awaiting_funds','ready','in_batch','paid','reduced','canceled')), ...);
create table public.contractor_payout_batches (     -- السجل الثالث: دفعة المنشأة للمقاول، نوع additional_works فقط
  id ..., contractor_technician_id ..., kind text not null check (kind = 'additional_works'),
  total numeric(12,2) not null, bank_transaction_id bigint unique, status text check (status in ('draft','transferred','canceled')), ...);
create table public.contractor_payout_batch_items (id ..., batch_id ..., payable_id bigint not null unique, amount ...);
create table public.contractor_receivables (        -- ذمة على المقاول بعد إلغاء طلب صُرف مستحقه
  id ..., contractor_technician_id ..., request_id ..., payout_batch_item_id ..., amount ..., status ...);
create table public.contractor_receivable_offsets (id ..., receivable_id ..., offset_batch_id bigint, amount ..., ...);
```

**الملف 5 — المستندات الضريبية**

```sql
create table public.einvoice_units (                -- وحدة إصدار EGS
  id smallint primary key, environment text check (environment in ('local','sandbox','simulation','production')),
  serial text not null,                              -- معرّف الوحدة في CSR: يحتاج تحقق من دليل الربط
  last_icv bigint not null default 0 check (last_icv >= 0),
  last_invoice_hash text not null,                   -- قيمة البداية للمستند الأول: يحتاج تحقق
  csid_fingerprint text, csid_expires_at timestamptz,  -- بيانات وصفية فقط؛ المفتاح والسر ليسا هنا
  status text check (status in ('onboarding','active','suspended','revoked')));
create table public.tax_document_series (series text primary key, last_number bigint not null default 0);

create table public.tax_documents (
  id uuid primary key,                               -- KSA-1 UUID
  unit_id smallint not null references einvoice_units(id),
  icv bigint not null, previous_hash text not null, invoice_hash text not null,
  series text not null, number bigint not null, irn text not null unique,   -- BT-1
  type_code text not null check (type_code in ('388','386','381','383')),   -- BT-3
  subtype text not null check (subtype ~ '^0[12][01]{5}$'),                 -- KSA-2، الخانات بعد الأوليين: يحتاج تحقق
  issued_at timestamptz not null default now(), supply_date date, supply_end_date date,
  request_id bigint not null references aw_requests(id),
  customer_account_id bigint not null,
  billing_reference_id uuid references tax_documents(id),   -- للإشعار: الأصل؛ للـ388: الـ386 المسوّاة
  correction_reason text,
  supplier_snapshot jsonb not null, buyer_snapshot jsonb not null,
  net_total numeric(12,2) not null, vat_total numeric(12,2) not null, gross_total numeric(12,2) not null,
  prepaid_amount numeric(12,2) not null default 0, payable_amount numeric(12,2) not null,
  xml_object_key text not null, xml_sha256 text not null, qr_payload text not null,
  clearance_status text not null check (clearance_status in ('not_required','pending','cleared','rejected')),
  reporting_status text not null check (reporting_status in ('not_required','pending','reported','rejected')),
  cleared_xml_object_key text, cleared_xml_sha256 text,
  unique (unit_id, icv), unique (series, number),
  check (payable_amount = gross_total - prepaid_amount)
);
-- مشغّل: لا DELETE؛ UPDATE يسمح فقط بحقول الحالة والنسخة المعتمدة مرة واحدة (null → قيمة).
create unique index one_sale_invoice_per_request on tax_documents (request_id) where type_code = '388';
create unique index one_advance_per_receipt on tax_documents ((buyer_snapshot->>'receiptId')) where type_code = '386'; -- أو عمود receipt_id صريح

create table public.tax_document_lines (...);       -- لقطة الأسطر: كمية، وحدة، سعر، خصم وسببه، فئة، نسبة، صافي، ضريبة
create table public.tax_document_jobs (              -- مهمة مستأنفة: إصدار → اعتماد/إبلاغ → تسليم
  id ..., kind text check (kind in ('issue','clear','report','deliver')), tax_document_id uuid, source jsonb,
  status text check (status in ('pending','leased','done','blocked')), attempts integer, lease_until timestamptz,
  next_attempt_at timestamptz, deadline_at timestamptz,   -- الإبلاغ: issued_at + 24 ساعة
  unique (kind, tax_document_id));
create table public.tax_document_submissions (...); -- append-only: كل محاولة، رمز HTTP، تحذيرات، أخطاء، نوع الفشل
create table public.tax_document_deliveries (...);  -- القناة، المستلم المؤكد، الحالة، المحاولات
```

**الملف 6 إلى 8 — الأوامر** (كلها `service_role` فقط، تفصيل المدخلات في القسم 6):

- `aw_submit_request`, `aw_confirm_customer_price`, `aw_decide_pricing`, `aw_assign_buyer`, `aw_record_company_approval`, `aw_report_execution`, `aw_review_execution`, `aw_cancel` (نطاق كامل/سطر/كمية؛ قبل الدفع أو بعده)، `aw_create_increase_request`.
- `fin_record_contractor_collection` (الفني: مبلغ مطابق بالهللة، `received_at`؛ ينشئ في معاملة واحدة القبض والعهدة وقفل السعر ومهمة إصدار 386 بقيد فريد)، `fin_record_bank_transaction`, `fin_verify_direct_transfer`, `fin_match_contractor_remittance`, `fin_allocate` (عدة فواتير من مصدر أو مصدرين، عملية واحدة)، `fin_approve_refund`, `fin_record_refund_execution`, `fin_verify_contractor_refund`, `fin_create_payout_batch`, `fin_confirm_payout_transfer`, `fin_offset_receivable`.
- `taxdoc_issue` (يقفل الوحدة والسلسلة، يتحقق من الحقول الواجبة ويرفض بقائمة الحقول الناقصة، يحفظ اللقطة ويعطي الرقم وICV وPIH)، `taxdoc_attach_xml` (البصمة والمفتاح بعد أن يبني Worker الـ XML)، `taxdoc_record_submission`، `taxdoc_record_delivery`، `taxdoc_issue_credit_note`، `taxdoc_issue_debit_note`، `taxdoc_lease_jobs`.

ملاحظة تصميم: بناء XML وحساب البصمة والتوقيع تتم في Worker (لا يوجد في Postgres أدوات C14N أو ECDSA مناسبة)، لذلك الإصدار خطوتان: (أ) `taxdoc_issue` يحجز العداد والرقم ويحفظ اللقطة في معاملة، (ب) Worker يبني XML من اللقطة، ويحسب البصمة، ويستدعي `taxdoc_attach_xml` الذي يربط البصمة ويحدّث `last_invoice_hash` للوحدة. بين الخطوتين لا يُسمح بإصدار مستند آخر من الوحدة (قفل استشاري على الوحدة أو حالة `issuing`)، وإلا تنكسر السلسلة. إذا فشلت (ب)، تُستأنف المهمة من اللقطة نفسها فتنتج XML مطابقًا بايتًا ببايت (اختبار حتمية).

**الملف 9 — القراءة**: طوابير المحاسب، كشف العميل حسب الفرع والموحّد، كشف المقاول (عهدة، مستحق، مدفوع، ذمم)، تقرير المطابقة، المستندات المعلقة ومهلها. كل قراءة بحد 100 صف ومؤشر keyset.

**الملف 10 — الإشعارات**: `create or replace` لـ `create_operational_notification` بإضافة `'accountant'` إلى القائمة في السطر 31 فقط، مع حارس بصمة الجسم (نمط `20261116093000_project_business_conflicts_nonretryable.sql:13-25`). **تعارض مع خطة الجودة**: ملفها الأول يعيد تعريف الدالة نفسها ويضيف `quality_officer` ومعامل `p_url`. من يأتي ثانيًا (الجودة) يبني على جسم المحاسبة ويحدّث بصمة الحارس. جدول `finance_alert_claims (kind, subject_id, due_at)` فريد لتنبيه مرة واحدة (نمط `day_close_notifications`).

---

## 4. آلات الحالة

الأدوار: TECH = فني مسند أو عضو فريق، TM = مدير فريق أعلى، ACC = `accountant`، AD = `admin`، OM = `operations_manager` (قراءة فقط)، SYS = مالك النظام.

### 4.1 طلب الأعمال الإضافية (`aw_requests.status`)

| من | إلى | الشرط | من ينفّذ |
|---|---|---|---|
| (جديد) | `awaiting_payment` | فرد، كل البنود مدرجة بلا خصم مطلوب | TECH, TM |
| (جديد) | `pricing_pending` | بند غير مدرج أو خصم مطلوب | TECH, TM |
| (جديد) | `awaiting_company_approval` | شركة، كل البنود مسعّرة | TECH, TM (المشتري يحدده ACC) |
| `pricing_pending` | `awaiting_customer_confirmation` | سعّر ACC كل البنود غير المدرجة | ACC |
| `pricing_pending` | `awaiting_payment` / `awaiting_company_approval` | قرارات خصم فقط (موافقة أو رفض)، لا بنود مخصصة | ACC |
| `awaiting_customer_confirmation` | `awaiting_payment` / `awaiting_company_approval` | الفني يؤكد موافقة العميل على السعر | TECH, TM |
| `awaiting_payment` | `ready_to_execute` | قبض مقاول مطابق بالهللة (قفل السعر، مهمة 386) أو تحقق ACC من تحويل مباشر | TECH (قبض)، ACC (تحويل) |
| `awaiting_company_approval` | `ready_to_execute` | ACC يسجل الممثل والمبلغ الموافق والمرجع؛ المبلغ ≥ المستحق | ACC |
| `ready_to_execute` | `execution_reported` | الفني يرفع الكميات المنفذة وأسباب النقص | TECH, TM |
| `execution_reported` | `completed` | ACC يعتمد الكميات: الفرد → 388 مسوّية (+ 381 للجزء الملغى إن وُجد)؛ الشركة → 388 قياسية | ACC |
| `pricing_pending`، `awaiting_*` (قبل الدفع) | `canceled_before_payment` | سبب إلزامي، بلا أثر مالي | TECH, TM, ACC |
| `ready_to_execute` (فرد مدفوع) | `cancellation_pending_refund` | إلغاء كامل قبل التنفيذ؛ ينشئ ردًا معتمدًا وإشعارًا 381 على 386 | ACC يعتمد (الفني يطلب) |
| `cancellation_pending_refund` | `canceled_refunded` | تنفيذ الرد وإثباته والتحقق منه | ACC (أو TECH يسجل إثبات رد المقاول ثم ACC يتحقق) |

قواعد ثابتة: لا انتقال إلى `awaiting_payment` مع أي خصم `pending`. لا تحصيل في `pricing_pending` (`AW_COLLECTION_BLOCKED_PENDING_DECISION`). بعد `price_locked_at` تُرفض أي كتابة على السعر أو الخصم (`AW_PRICE_LOCKED`). الزيادة بعد الدفع طلب جديد بـ `parent_request_id` يمر بالآلة نفسها. فصل المهام: من رفع الطلب لا يقرر خصمه (نمط `foundation.sql:158-170`).

### 4.2 قرار الخصم والسعر لكل سطر

| من | إلى | من |
|---|---|---|
| `none` | `pending` | TECH عند الرفع (مبلغ ≤ إجمالي السطر قبل الضريبة) |
| `pending` | `approved` (المبلغ المطلوب كاملًا، أو أقل: قرار 3) / `rejected` | ACC |
| أي | — | مقفل بعد الدفع |

### 4.3 المستند الضريبي

| من | إلى | الشرط |
|---|---|---|
| (مهمة `issue`) | `issued` | `taxdoc_issue` + `taxdoc_attach_xml` |
| `issued` قياسي | `clearance: pending → cleared` | 200/202 من الهيئة، حفظ XML المعتمد |
| `issued` قياسي | `clearance: rejected` | 400؛ نهائي. التصحيح مستند جديد بعداد جديد، ولا تسليم للعميل |
| `issued` مبسط | `reporting: pending → reported` | خلال 24 ساعة من الإصدار |
| `issued` مبسط | `reporting: rejected` | يُصحَّح بمستند جديد مرتبط؛ الإجراء الدقيق للمبسطة المرفوضة بعد مشاركتها مع العميل **يحتاج تحقق** |
| أي فشل اتصال أو مهلة | يبقى `pending` | إعادة المحاولة بالـ XML نفسه (القسم 5.4) |

### 4.4 تحصيل العميل

| من | إلى | من |
|---|---|---|
| — | `recorded` | TECH (قبض المقاول) أو ACC (تحويل مباشر) |
| `recorded` | `verified` | ACC بمطابقة حركة بنكية (للمقاول: عند التوريد) |
| `recorded` | `reversed_entry` | ACC، خطأ إدخال قبل التحقق وقبل أي مستند؛ بعد إصدار 386 يصبح التصحيح إشعارًا لا عكس قيد |

### 4.5 الرد

| من | إلى | من |
|---|---|---|
| — | `approved` (المبلغ محسوب في SQL) | ACC |
| `approved` | `executed_pending_verification` | TECH يسجل رد المقاول للعميل مع إثبات |
| `approved` / `executed_pending_verification` | `executed` | ACC (رد المنشأة بحركة بنكية، أو تحقق من إثبات المقاول) |
| `approved` | `canceled` | ACC، قبل التنفيذ، بسبب |

### 4.6 الإشعار الدائن والرصيد

إشعار 381 يُصدر بنفس آلة 4.3. أثره: يخفض مستحق الفاتورة المفتوحة عبر تخصيص من مصدر `credit_note_balance`، أو يصبح رصيدًا دائنًا متاحًا يُخصَّص لفاتورة لاحقة أو يُرد. الرصيد المتاح = قيمة الإشعار − تخصيصاته − ردوده، تحت قفل الإشعار.

### 4.7 المقاول

| الكيان | الانتقالات | من |
|---|---|---|
| المستحق | `awaiting_funds → ready` (تحقق وصول كامل المبلغ ومطابقته) → `in_batch → paid`؛ `ready → reduced/canceled` (إلغاء قبل الصرف) | النظام عند التحقق، ACC للدفعات |
| دفعة الصرف | `draft → transferred` (حركة بنكية مساوية للمجموع بالهللة) / `draft → canceled` | ACC (ثانٍ يؤكد التحويل: قرار 12) |
| التوريد | `unmatched → matched` (حركة ↔ طلب واحد فقط) | ACC |
| الذمة | `open → partially_offset → settled` | ACC بالمقاصّة من دفعة لاحقة |

---

## 5. الفوترة الإلكترونية السعودية

### 5.1 ما تؤكده المصادر الرسمية

من [الدليل التفصيلي للفوترة الإلكترونية، الإصدار 2](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-Invoicing_Detailed__Guideline.pdf) (قُرئ نصه في 2026-12-08):

- القياسية في مرحلة الربط تُرسل XML (لا PDF/A-3) للاعتماد، وتعيد المنصة XML معتمدًا بختم وQR، وتُشارك مع المشتري XML أو PDF/A-3 يحتوي XML (ص. 17).
- المبسطة تُختم محليًا بـ CSID وتحمل QR «9 tags in TLV base64 format»، وتُشارك فورًا، وتُبلَّغ «within 24 hours of generation» (ص. 18).
- الإشعار الدائن والمدين يشير إلى الفاتورة الأصلية، ونوعه يتبع نوع الفاتورة (ص. 19، القسم 4.3).
- الدفعة المقدمة: `BT-3 = 386` عند القبض، والفاتورة اللاحقة `388` مع IRN وتاريخ ووقت المقدّمة و`KSA-30 = 386` و`BT-113 PrepaidAmount` شاملًا الضريبة (ص. 40، القسم 8).
- منع إعادة ضبط العداد والتاريخ، ومنع حذف المستندات أو تعديلها، وصلاحيات بحسب الدور، وسلسلة واحدة لكل وحدة (ص. 25، 27). التخزين السحابي يجب أن يكون متاحًا للهيئة برابط مباشر (ص. 27).
- رموز الاستجابة: 202 نجاح مع تحذيرات، 303 «Clearance switched off — Please submit via reporting»، 400 رفض، 401 مصادقة، 413، 429 (ص. 58 تقريبًا، جدول الأخطاء).
- الإخطار عند الأعطال التي تمنع الإصدار، والإخطار بالتعافي واستئناف الاعتماد والإبلاغ (القسم 7.4، والقسم 10 سيناريوهات الأعطال).
- «The taxpayer is not required to implement Phase 2 requirements until notified by ZATCA» (الأسئلة الشائعة). لذلك موعد الربط يحدده إشعار الموجة للمنشأة (القرار 2).

**يحتاج تحقق** (لم يُقرأ مصدره الرسمي في هذه الجولة): قائمة وسوم QR التسعة بالترتيب وأيها للمبسطة فقط؛ منحنى ECDSA المستخدم (المعروف أنه secp256k1)؛ خوارزمية بصمة الفاتورة (SHA-256 على XML بعد إزالة عناصر محددة وC14N 1.1)؛ قيمة PIH الابتدائية للمستند الأول؛ خطوات CSR وشهادة الامتثال وفحوصها وشهادة الإنتاج ومدتها؛ إمكانية الاستعلام عن حالة مستند أُرسل ولم يصل رده؛ إجراء المبسطة المرفوضة بعد مشاركتها؛ مدة الاحتفاظ وفق المادة 66 من اللائحة؛ قواعد التقريب. المصادر: [معيار XML](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vTrack.pdf)، [متطلبات الأمن](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Pages/Security-Requirements.aspx)، [قاموس البيانات](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_EInvoice_Data_Dictionary%20vF.xlsx)، ودليل الربط الفني الخاص بالـ API.

### 5.2 النطاق: ثلاثة مسارات

| المسار | ما يعنيه | مزايا | مخاطر |
|---|---|---|---|
| أ. البناء الآن داخل RentIT | نموذج المستندات، الترقيم، اللقطات، ICV/PIH، بناء XML وحساب البصمة، QR، PDF، تحقق محلي بأداة الهيئة في CI، كل ذلك دون إرسال | لازم في كل الأحوال: المستند ومصدر بياناته في RentIT | لا يكفي وحده بعد إشعار موجة الربط |
| ب. مزود فوترة إلكترونية معتمد | RentIT يرسل بيانات المستند (JSON أو XML غير موقّع) إلى مزود يتولى التوقيع والاعتماد والإبلاغ وحفظ المفتاح | المفتاح خارج Worker، المزود يتحمل تغييرات الهيئة، أسرع للإنتاج | تكلفة شهرية، اعتماد على طرف ثالث، عقد معالجة بيانات، وقد يفرض المزود ترقيمه أو سلسلته |
| ج. ربط مباشر مع فاتورة | Worker يوقّع (XAdES، ECDSA) ويرسل لـ API الهيئة | لا وسيط | WebCrypto في Workers لا يدعم secp256k1 (يحتاج تحقق من توثيق Cloudflare، والمعروف أن WebCrypto القياسي يدعم P-256/P-384/P-521 فقط) فيلزم مكتبة توقيع بالـ JS؛ C14N في Workers؛ المفتاح سر قابل للقراءة من الكود، وهذا يتعارض مع «حماية مفتاح التوقيع من التصدير غير المصرح» في المواصفة (السطر 126) |

**التوصية**: المسار أ الآن بالكامل لأنه شرط لأي من الطريقين، مع واجهة `EinvoiceSubmitter` لها تطبيقان (`providerSubmitter` و`fatooraSubmitter`)، وقرار ب أو ج قبل PR الربط (القرار 2). الميل: ب، لأن المواصفة تشترط حماية مفتاح لا يوفرها Worker secret، ولأن المنشأة صغيرة ولا فريق يتابع تحديثات المعيار.

### 5.3 الأسرار

- لا يُخزن أي مفتاح خاص أو سر CSID في Postgres أو R2 أو الكود. Staging وProduction بأسرار مختلفة في `wrangler secret` (`EINVOICE_PROVIDER_TOKEN` أو `ZATCA_CSID_*`)، ولا تُمرر في وسائط الأوامر، ولا تُطبع. Staging يتصل ببيئة الهيئة التجريبية أو بيئة المزود الاختبارية فقط، وأي إعداد يشير لبيئة الإنتاج في Staging يوقف الإرسال (فحص في `staging:gate`).
- `einvoice_units` يحفظ بصمة الشهادة وتاريخ انتهائها فقط، وتنبيه قبل الانتهاء.
- الدخول لإعداد الوحدة والشهادة لمالك النظام فقط (القرار 4).

### 5.4 الفشل وإعادة المحاولة والعمل دون اتصال

- مصدر الحقيقة صف `tax_document_jobs`. معاملة القبض تنشئ المهمة (المواصفة السطر 162). المستهلك: رسالة `taxDocumentJob` على الطابور القائم (`applicationService.js:272-280`) بعد الالتزام، مع كنس على كل تعبير كرون (نمط فحص الإغلاق اليومي `applicationService.js:371-380`) لالتقاط ما فات. الإيجار بـ `lease_until` يمنع معالجتين متزامنتين.
- التصنيف لكل محاولة في `tax_document_submissions`: `accepted`، `accepted_with_warnings` (202)، `rejected` (400؛ لا إعادة)، `auth_failed` (401؛ توقف وتنبيه)، `clearance_off` (303؛ مسار الإبلاغ وفق تعليمات الهيئة)، `throttled` (429؛ تأخير)، `server_error` (5xx)، `timeout`، `network_error`.
- الإرسال بعد انقطاع أو مهلة يعيد **نفس XML بنفس UUID والبصمة**، لا مستندًا جديدًا. المنصة يُفترض أن ترفض أو تعيد النتيجة السابقة للـ UUID المكرر (**يحتاج تحقق**). لا ينتج تكرار الطلب فاتورة بيع ثانية بفضل القيود الفريدة `one_sale_invoice_per_request` و`one_advance_per_receipt` و`unique (kind, tax_document_id)` للمهام.
- مهلة الإبلاغ: `deadline_at = issued_at + 24h`، تنبيه للمحاسب عند 12 ساعة متبقية ثم عند 2، مرة واحدة لكل عتبة (`finance_alert_claims`). مهلة الإصدار للشركة: تنبيه قبل اليوم 15 من الشهر التالي لشهر التوريد بخمسة أيام ثم بيوم.
- انقطاع طويل: شاشة تعرض المستندات المعلقة ووقت الحدث والمهلة، ومرجع إخطار الهيئة يُسجَّل يدويًا (رابط بوابة الإخطار في المواصفة السطر 122) مع تاريخ الإخطار والتعافي.
- الفني دون اتصال: القبض يُسجَّل حين يعود الاتصال بـ `received_at` الذي يدخله الفني و`recorded_at` من الخادم. وقت إصدار 386 هو وقت التسجيل الفعلي (لا يُختلق وقت سابق، المواصفة السطر 107)، وكل فرق يتجاوز حدًا (قرار 10) يظهر للمحاسب كقبض متأخر التسجيل.

### 5.5 الاختبارات الخاصة بالفوترة

- وحدات نقية: بناء XML لكل نوع من الستة (قياسية/مبسطة × فاتورة/مدين/دائن) إضافة إلى 386 ومسوّية 388، من لقطات ثابتة، ومقارنة بملفات مرجعية في `edge-api/test/fixtures/einvoice/`.
- حتمية: نفس اللقطة تعطي نفس البايتات ونفس البصمة.
- مصفوفة الحقول: اختبار مولَّد من `2026-12-04-zatca-field-matrix.xlsx` (يُحوَّل إلى JSON مُتتبَّع في المستودع) لكل صف: إزالة حقل إلزامي تُوقف الإصدار برسالة تذكر الحقل، والحقل الشرطي يظهر فقط عند شرطه.
- QR: فك TLV والتحقق من كل وسم مقابل المستند.
- تحقق خارجي: أداة التحقق الرسمية من الهيئة (SDK) تعمل في CI على المستندات المولدة (**يحتاج تحقق** من إمكانية تشغيلها في CI وترخيصها)، ثم بيئة الهيئة التجريبية يدويًا.
- أعطال: رفض صريح، انقطاع بعد الإرسال وقبل الرد، شهادة منتهية، فشل قناة التسليم بعد الاعتماد (المواصفة السطر 186).

---

## 6. أوامر Worker ومساراته

### 6.1 مبادئ

- المسارات في `edge-api/src/routeMatcher.js` بجوار مسارات الأعمال الإضافية (26-40)، والربط في `edge-api/src/routeHandlers.js` بجوار 304-318، والخدمات تُنشأ في `applicationService.js` بجوار 911 وتُضاف إلى التبعيات بجوار 476. حدود المحوّل: `getDatabase(env).awSales`، `.finance`، `.taxDocuments` في `edge-api/src/db/supabaseAdapter.js` بعد 2560.
- خدمات جديدة صغيرة: `edge-api/src/services/awSalesService.js`، `financeService.js`، `taxDocumentsService.js`، `einvoice/xmlBuilder.js`، `einvoice/qr.js`، `einvoice/submitter.js`، `einvoice/jobRunner.js`، `financeDocumentsPdf.js`، `financeDelivery.js`.
- التفويض: `requireRoles` (`edge-api/src/middleware/authRequest.js:133-146`) ثم مطابقة الدور حرفيًا لأن `admin` يمر على مسارات `operations_manager` تلقائيًا (نمط `additionalWorksService.js:352-355`)، ثم إعادة الفحص داخل الدالة.
- مفاتيح جديدة، كلها `"false"` في الإنتاج وStaging حتى الموافقة: `AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED`, `FINANCE_HTTP_ENABLED`, `FINANCE_WRITES_ENABLED`, `TAX_DOCUMENTS_ISSUE_ENABLED`, `EINVOICE_SUBMISSION_MODE` (`off|sandbox|simulation|production`؛ Staging لا يقبل `production`). الرد عند الإيقاف `503 AW_V2_DISABLED` إلخ (نمط `additionalWorksService.js:349-351`).
- كل كتابة: `Idempotency-Key` UUID إلزامي، و`expectedVersion` لتغيير الحالة، و409 يعيد الصف الحالي. JSON ≤ 16 كيلوبايت (الأسطر ≤ 20). رفع الإثبات ≤ 10 ميغابايت، `image/jpeg|png|webp|application/pdf`، فحص التوقيع السحري للبايتات (نمط `photoBytesMatchMimeType`، `additionalWorksService.js:256`).
- المبالغ في JSON نصوص بمنزلتين (`"103.50"`) لا أرقام، لتجنب تحويل الفاصلة العائمة في المتصفح والـ Worker؛ الحالي يقبل أرقام JSON (`additionalWorksService.js:18,85`).
- تحديد المعدل: `/api/technician/` تحت سياسة الفنيين (`securityGateway.js:28,50`)؛ رفع الإثبات تحت `customerUpload`-like؛ تصدير الكشوف تحت `excel` بإضافتها إلى `EXCEL_RATE_LIMIT_PATHS` (`securityGateway.js:16-19`).

### 6.2 المسارات

| # | الطريقة والمسار | الدور | الطلب → الاستجابة | أخطاء رئيسية | عدم التكرار |
|---|---|---|---|---|---|
| 1 | `GET /api/technician/orders/:orderId/aw-quote-context` | TECH, TM | الكتالوج النشط بنسخته ونسبة الضريبة، نوع المشتري المعروف، الطلبات السابقة على الأمر | 404 | قراءة |
| 2 | `POST /api/technician/orders/:orderId/aw-requests` | TECH, TM | `{buyerKind, lines:[{catalogItemId, quantity, discountRequested?, discountReason?} \| {labelAr, unitAr, quantity}], parentRequestId?}` → الطلب بالمستحق المحسوب والإجراء التالي | 409 `AW_OPEN_REQUEST_EXISTS`، 409 `AW_ORDER_NOT_ELIGIBLE`، 422 `AW_DISCOUNT_EXCEEDS_LINE`، 409 `AW_PARENT_NOT_PAID` | مفتاح |
| 3 | `GET /api/technician/aw-requests[/:id]` | TECH, TM | قائمة/تفاصيل بنطاق الفريق، مع `nextAction` (`collect_full`, `await_decision`, `collect_after_decision`, `confirm_customer_price`, `start`, `report_execution`, `record_refund_proof`) | 404 | قراءة |
| 4 | `POST /api/technician/aw-requests/:id/customer-confirmation` | TECH, TM | `{expectedVersion}` | 409 حالة/إصدار | مفتاح |
| 5 | `POST /api/technician/aw-requests/:id/collections` | TECH, TM | `{expectedVersion, amount:"115.00", receivedAt}` → القبض، حالة `ready_to_execute`، رقم 386 بعد إصداره | 409 `AW_COLLECTION_BLOCKED_PENDING_DECISION`، 422 `AW_AMOUNT_MISMATCH` (لا حركة)، 409 `AW_ALREADY_PAID` (إعادة المفتاح نفسه تعيد القبض نفسه) | مفتاح + قيد فريد لكل طلب |
| 6 | `POST /api/technician/aw-requests/:id/delivery-preference` | TECH, TM | `{channel:'whatsapp'\|'email', recipient, confirmed:true}` | 422 | مفتاح |
| 7 | `POST /api/technician/aw-requests/:id/execution-report` | TECH, TM | `{expectedVersion, lines:[{lineId, executedQuantity, shortfallReason?}]}` | 422 `AW_SHORTFALL_REASON_REQUIRED` | مفتاح |
| 8 | `POST /api/technician/aw-requests/:id/cancellation-request` | TECH, TM | `{expectedVersion, scope, lines?, reason}` | 409 | مفتاح |
| 9 | `POST /api/technician/refunds/:id/proof` | TECH, TM | multipart إثبات رد المقاول للعميل | 413، 415 | مفتاح |
| 10 | `GET /api/accounting/aw-requests?queue=pricing\|company_approval\|execution_review\|refunds\|issuance_deadline&cursor` | ACC, AD, OM(قراءة) | طوابير | 400 | قراءة |
| 11 | `GET /api/accounting/aw-requests/:id` | ACC, AD, OM | التفاصيل: الأسعار الأصلية والخصم والصافي والضريبة والإجمالي، الأحداث، المستندات، الحركات | 404 | قراءة |
| 12 | `POST /api/accounting/aw-requests/:id/pricing-decision` | ACC, AD | `{expectedVersion, lines:[{lineId, discount:'approve'\|'reject', customUnitPrice?:"..."}], note}` | 403 `AW_SELF_DECISION_FORBIDDEN`، 409 `AW_PRICE_LOCKED` | مفتاح |
| 13 | `POST /api/accounting/aw-requests/:id/buyer` | ACC | `{expectedVersion, customerAccountId, branchId?}` | 409 بعد الإصدار | مفتاح |
| 14 | `POST /api/accounting/aw-requests/:id/company-approval` | ACC | `{expectedVersion, representativeName, approvedGross:"...", reference, evidenceFileId?}` | 422 `AW_APPROVAL_BELOW_DUE` | مفتاح |
| 15 | `POST /api/accounting/aw-requests/:id/execution-review` | ACC | `{expectedVersion, supplyDate, dueDate?}` → يُنشئ مهمة 388 (و381 إن لزم) | 409 | مفتاح |
| 16 | `POST /api/accounting/aw-requests/:id/cancel` | ACC, AD | `{expectedVersion, scope:'full'\|'line'\|'partial_quantity', lines?, reason}` → الرد المحسوب وأثر المقاول | 409 `AW_EXECUTED_CANNOT_CANCEL` | مفتاح |
| 17 | `GET/POST /api/accounting/customer-accounts`، `PUT /api/accounting/customer-accounts/:id`، فروعه وجهات تسليمه | ACC, AD | إنشاء/تعديل بإصدار تفاؤلي | 409 `FIN_ACCOUNT_DUPLICATE` | مفتاح |
| 18 | `GET/POST /api/accounting/bank-transactions` | ACC | قيد كشف البنك | 409 `FIN_BANK_TRANSACTION_EXISTS` | مفتاح + قيد فريد |
| 19 | `POST /api/accounting/receipts/:id/verify` | ACC | مطابقة تحويل مباشر لطلب فرد | 422 `FIN_AMOUNT_MISMATCH` | مفتاح |
| 20 | `POST /api/accounting/allocations` | ACC | `{sources:[{kind,id,amount}], invoices:[{taxDocumentId, amount}]}` | 422 `FIN_ALLOCATION_EXCEEDS_SOURCE`/`_EXCEEDS_DUE`، 409 `FIN_ACCOUNT_MISMATCH` | مفتاح؛ التكرار يعيد الأرصدة نفسها |
| 21 | `POST /api/accounting/contractor-remittances` | ACC | `{bankTransactionId, requestId}` | 409 `FIN_REMITTANCE_AMBIGUOUS`، 409 `FIN_REMITTANCE_AGGREGATED` | مفتاح |
| 22 | `POST /api/accounting/refunds/:id/approve`، `/execute`، `/verify` | ACC | اعتماد منفصل عن التنفيذ | 409 `FIN_REFUND_EXCEEDS_PAID` | مفتاح |
| 23 | `POST /api/accounting/tax-documents/:id/credit-notes` و`/debit-notes` | ACC | `{reason, lines:[{lineId, quantity}]}` → إشعار | 409 `TAXDOC_QUANTITY_ALREADY_CORRECTED` | مفتاح |
| 24 | `GET /api/accounting/tax-documents?status&cursor`، `GET /:id`، `/:id/pdf`، `/:id/xml` | ACC, AD, OM | المستند ومحاولاته وتسليماته | 404 | قراءة |
| 25 | `POST /api/accounting/tax-documents/:id/retry` | ACC | إعادة الإرسال أو التسليم للمستند نفسه | 409 `TAXDOC_NOT_RETRYABLE` (مرفوض) | مفتاح |
| 26 | `POST /api/accounting/tax-documents/:id/deliveries` | ACC | `{recipient?}` مستلم خاص لمرة واحدة | 409 `TAXDOC_NOT_CLEARED` | مفتاح |
| 27 | `GET /api/accounting/contractor-payables?contractor&status`؛ `POST /api/accounting/payout-batches`؛ `POST /api/accounting/payout-batches/:id/transfer` | ACC | دفعة = مجموع المختار بالهللة | 409 `FIN_PAYABLE_NOT_READY`، 422 `FIN_BATCH_TOTAL_MISMATCH` | مفتاح |
| 28 | `POST /api/accounting/contractor-receivables/:id/offsets` | ACC | مقاصة من دفعة | 422 | مفتاح |
| 29 | `GET /api/accounting/reports/{customer-statement,contractor-statement,reconciliation,pending-einvoice}`، و`.xlsx` | ACC, AD, OM | كشوف | 400 | قراءة، سياسة `excel` |
| 30 | `GET/POST /api/admin/finance/supplier-profile`، `GET/POST /api/admin/finance/einvoice-units` | SYS | إصدار جديد لملف المورد، حالة الوحدة | 403 | مفتاح |
| 31 | `GET /api/public/documents/:token` | عام برمز | PDF المستند لمستلم الواتساب (القسم 8) | 404 دائمًا عند الخطأ | قراءة |

المسارات القديمة (`routeMatcher.js:26-40`) تبقى للقراءة. الكتابة القديمة تُطفأ بـ `ADDITIONAL_WORKS_WRITES_ENABLED=false` بعد التحول (موافقة المالك).

### 6.3 الملفات المعدّلة

| الملف | التعديل |
|---|---|
| `edge-api/src/routeMatcher.js` (26-40) | مسارات الجدول |
| `edge-api/src/routeHandlers.js` (25، 304-318) | الربط |
| `edge-api/src/services/applicationService.js` (81، 476، 911، 272-280، 371-380) | إنشاء الخدمات، رسالة الطابور `taxDocumentJob`، الكنس المجدول |
| `edge-api/src/db/supabaseAdapter.js` (2468-2560) | حدود `awSales`, `finance`, `taxDocuments` |
| `edge-api/src/modules/securityGateway.js` (16-19، 229-240) | سياسات المعدل |
| `edge-api/wrangler.toml` (75-76، 215-216) | المفاتيح الجديدة `"false"` |
| `edge-api/src/services/whatsappService.js` (246) | قالب مستند معتمد من Meta يحمل رابط المستند (القرار 13) |
| `edge-api/src/services/additionalWorksService.js` | لا تغيير منطقي؛ رسالة توجيه للمسار الجديد عند إطفاء الكتابة |
| `scripts/` أو `edge-api/scripts/` (`staging:gate`) | رفض `EINVOICE_SUBMISSION_MODE=production` في Staging |
| `API.md` (586-606)، `DATABASE.md` (199-201)، `ARCHITECTURE.md` | توثيق |

---

## 7. الشاشات حسب الدور

### 7.1 التوجيه

| الملف | التعديل |
|---|---|
| `frontend/src/App.js` (232-233، 307-308) | `/accountant/requests`، `/accountant/requests/:id`، `/accountant/customers`، `/accountant/bank`، `/accountant/documents`، `/accountant/contractors`، `/accountant/reports`؛ و`/admin/accounting/*` للمدير (غير موجود حاليًا رغم `AccountantWorkspace.jsx:78`)؛ و`/admin/finance-settings` لمالك النظام |
| `frontend/src/utils/workspaceNavigation.js` (316-328، 262-269) | عناصر المحاسب الجديدة؛ عنصر الفني يبقى «الأعمال الإضافية» |
| `frontend/src/utils/sectionAccent.js` (8) | `finance` يشمل `/admin/accounting` و`/admin/finance-settings` |
| `frontend/src/data/workspaceGuides.js` (933-960، 1029، 1096) | أدلة الصفحات |
| `frontend/src/repositories/awSalesRepository.js`، `financeRepository.js` | عملاء API على نمط `additionalWorksRepository.js` |
| `frontend/src/utils/additionalWorks.js` | رسائل الرموز الجديدة بالعربية والإنجليزية؛ المبالغ نصية |

### 7.2 الشاشات

| الدور | الشاشة | المحتوى |
|---|---|---|
| الفني / مدير الفريق | نموذج الطلب (يستبدل `AdditionalWorkForm.jsx`) | اختيار البند والكمية، سعر القائمة للقراءة فقط، «طلب خصم» لكل بند بالريال وسببه، «بند غير مدرج» بالوصف والكمية دون سعر، نوع المشتري (فرد/شركة) |
| | بطاقة الإجراء التالي في تفاصيل الطلب | واحدة فقط حسب `nextAction`: «حصّل 115.00 ر.س» بزر تأكيد يعرض المبلغ بخط كبير؛ «بانتظار قرار المحاسب»؛ «أكّد موافقة العميل على السعر»؛ «ابدأ التنفيذ»؛ «سجّل الكميات المنفذة»؛ «سجّل إثبات الرد». حقل المبلغ يُملأ تلقائيًا ويُرسل كما هو؛ لا تعديل حر |
| | قناة الفاتورة للفرد | واتساب أولًا ثم البريد، وتأكيد الرقم أو العنوان |
| | العهدة | ما في عهدته من مبالغ الأفراد غير المورّدة، وما يُنتظر منه توريده لكل طلب بتحويل مستقل |
| المحاسب | الطوابير (`/accountant/requests`) | تبويبات: قرارات التسعير، موافقات الشركات، مراجعة التنفيذ، الردود، مهلة الإصدار، المستندات المتعثرة، مع عدادات |
| | ملف الطلب | لكل سطر: السعر الأصلي، الخصم المطلوب والمعتمد، الصافي، الضريبة، الإجمالي، المطلوب/المنفذ/الملغى؛ ثم المستندات والتحصيل والعهدة والتوريد والمستحق في خط زمني |
| | العملاء | حساب الكيان، الفروع، الرقم الضريبي، العنوان، جهة التسليم، كشف حسب الفرع والموحّد، الرصيد الدائن غير المخصص |
| | البنك والمطابقة | إدخال الحركة، اقتراح المطابقة (فواتير مفتوحة للحساب نفسه مجموعها يساوي المبلغ بالهللة)، التخصيص اليدوي، ما ينتظر المطابقة |
| | المستندات | القائمة بحالة الاعتماد/الإبلاغ والتسليم، المحاولات وأخطاء الهيئة، إعادة المحاولة، الإشعارات، تنزيل PDF وXML |
| | المقاولون | المستحقات الجاهزة، إنشاء دفعة صرف أعمال إضافية، تأكيد التحويل، الذمم والمقاصة، التوريدات غير المطابقة |
| | التقارير | القسم 9 |
| مدير العمليات | قراءة فقط داخل ملف الطلب | الحالة المالية المختصرة (مدفوع/بانتظار/ملغى) دون الأرقام البنكية |
| الإدارة | `/admin/accounting/*` | نفس شاشات المحاسب. هل تكتب الإدارة؟ القرار 5 |
| مالك النظام | `/admin/finance-settings` | ملف المورد بإصداراته، وحدات الإصدار وحالة الشهادة وتاريخ انتهائها، وضع الإرسال (للعرض؛ التغيير عبر wrangler) |
| خدمة العملاء | لا شاشة جديدة | عرض «فاتورة صدرت/أُرسلت» داخل ملف العميل لاحقًا (خارج النطاق) |

### 7.3 النظام البصري

- كل الشاشات تحت `data-section="finance"` فتأخذ `--sec-finance` (`tokens.css:58,141,178,218,234`). لا لون جديد.
- لا ألوان حرفية ولا خط أصغر من 13px؛ الحارس `frontend/src/styles/visualGuard.test.js` و`visualLiteralScan.js` يجب أن يمر دون استثناءات جديدة.
- حالات المال برموز الحالة القائمة (`--ok-*` مدفوع/معتمد، `--warn-*` بانتظار/مهلة قريبة، `--bad-*` مرفوض/متأخر، `--info-*` قيد الإرسال) مع نص صريح دائمًا.
- المبالغ بأرقام لاتينية ومحاذاة جدولية (`font-variant-numeric: tabular-nums`) وعملة «ر.س»، والسالب للإشعار بعلامة صريحة لا لون فقط.
- حالات جديدة في `frontend/src/utils/sectionAccent.test.js` للمسارات الجديدة.

---

## 8. المستندات والتسليم

- **المستند الرسمي**: XML (والمعتمد من الهيئة للقياسية). PDF للعرض يُشتق من بيانات المستند الصادر نفسه، لا من الطلب الحالي (المواصفة السطر 121). للقياسية المرسلة إلكترونيًا: PDF/A-3 يتضمن XML المعتمد أو XML نفسه. `jsPDF` الحالي (`additionalWorksCertificate.js:1`) لا ينتج PDF/A-3 ولا يضمّن ملفات (**يحتاج تحقق** عبر Context7 عند التنفيذ)؛ إن تعذّر يُرسل للشركة XML المعتمد مع PDF عرض منفصل، وهو مقبول عند اتفاق المشتري (الأسئلة الشائعة في الدليل: «If the buyer is able to process XML and agrees to receive file in XML format, then it is valid compliance to send XML»).
- **محتوى PDF**: بيانات المورد من لقطته، المشتري، نوع المستند بالعربية، الرقم، UUID، تاريخ ووقت الإصدار، تاريخ التوريد، الأسطر بالكمية والوحدة والسعر والخصم والصافي والفئة والضريبة، الإجماليات، المدفوع مقدمًا والمستحق، مرجع الأصل والسبب للإشعار، QR. ثنائي اللغة على نمط الحقول الثلاثية القائم (`additionalWorksCertificate.js:76-94`).
- **QR**: من المستند نفسه (TLV Base64). يُعاد استخدام توليد QR من مكتبة صغيرة متوافقة مع Workers؛ لا توجد مكتبة QR في `edge-api` حاليًا (**يحتاج تحقق** واختيار عبر Context7).
- **الإيصال المبدئي القديم**: يتوقف للمسار الجديد. لا مستند «غير معتمد» يُسلَّم للعميل بعد اليوم لأن القبض نفسه يوجب مستندًا ضريبيًا (المواصفة السطر 107؛ الدليل ص. 40).
- **قنوات التسليم**:
  - فرد/واتساب: قالب رسالة معتمد من Meta يحمل رابطًا قصير العمر إلى `GET /api/public/documents/:token` (رمز عشوائي 32 بايت، مخزن بصمته فقط، صلاحية 7 أيام، مستند واحد). الدالة الحالية ترسل نصًا وقوالب فقط (`whatsappService.js:224,246`)، والرسالة خارج نافذة 24 ساعة تتطلب قالبًا معتمدًا. بديل: رسالة مستند عبر رفع وسائط Meta (**يحتاج تحقق**).
  - البريد (فرد أو شركة): لا ربط بريد للعملاء في `edge-api/wrangler.toml`، و`SEND_EMAIL` مستخدم لتنبيهات داخلية فقط (`applicationService.js:257,740`). خدمة البريد في Cloudflare وقيود المستلمين **يحتاج تحقق**؛ وإلا مزود بريد معاملات (القرار 13).
  - الشركة: الجهة الافتراضية من `customer_account_delivery_contacts`، ومستلم خاص لمرة واحدة يُحفظ على صف التسليم فقط.
- **إعادة الإرسال**: صف تسليم جديد لنفس المستند، نفس الرقم والتاريخ والملف. فشل التسليم بعد الاعتماد يعيد محاولة التسليم فقط.
- **الحفظ**: XML وPDF في R2 الخاص تحت `finance/tax-documents/<yyyy>/<uuid>/<sha256>.xml`. لا حذف من `service_role` للمسار (فحص في الكود، ويوصى بقفل الاحتفاظ في R2 Bucket Lock: **يحتاج تحقق**). نسخة احتياطية يومية للبيانات الوصفية ضمن نسخ Postgres القائمة، وتصدير دوري لكائنات R2 إلى موقع ثانٍ، واختبار استعادة يتحقق من البصمات.
- **موقع التخزين ومدته**: المواصفة تطلب مراجعة منطقة التخزين وشروط الاحتفاظ السعودية قبل اختيار التخزين الفعلي (السطر 186). R2 الحالي لا يعلن منطقة سعودية، والدليل يسمح بالسحابة بشرط رابط مباشر للهيئة (ص. 27). المدة وفق المادة 66: **يحتاج تحقق**. القرار 14.

---

## 9. المطابقة والتقارير

كل صف من جداول المواصفة يصبح fixture قبول (ملف `edge-api/test/fixtures/aw-finance-scenarios.json` يقرأه اختبار Worker واختبار قاعدة البيانات معًا):

### 9.1 الجدول الأول — دفع الفرد قبل التنفيذ

| # | السيناريو | النتيجة المتوقعة |
|---|---|---|
| R1-1 | بند 100 قبل الضريبة، 15%، بلا خصم | المستحق 115.00، التحصيل متاح فورًا |
| R1-2 | قبض المقاول 23:50 بتوقيت الرياض، توريده صباح الغد | مستند 386 واحد بتاريخ القبض؛ التوريد لا ينشئ مستندًا |
| R1-3 | 386 عن 115 | XML مبسط للدفعة يجتاز التحقق، وPDF يطابق قيمه |
| R1-4 | انقطاع عند الإبلاغ | إعادة محاولة للمستند ذاته، والمهلة 24 ساعة من الإصدار، والنتيجة محفوظة |
| R1-5 | تنفيذ كامل بعد قبض 115 | 388 بقيمة توريد 115، مدفوع مقدمًا 115، مستحق صفر، مرجع 386 مطابق؛ إعادة تشغيل التسوية تعيد المستند القائم |
| R1-6 | قبض مسجل متأخرًا عن `received_at` | المستند بوقت التسجيل الفعلي، ويظهر للمحاسب «تسجيل متأخر» |

### 9.2 الجدول الثاني — الشركة الآجلة

| # | السيناريو | النتيجة |
|---|---|---|
| R2-1 | تغيير عنوان الشركة بعد الإصدار | الفاتورة الصادرة تحتفظ بالعنوان الأصلي |
| R2-2 | موافقة على 10 أمتار، تنفيذ 7، إلغاء 3 قبل الإصدار | فاتورة عن 7 وحصتها من الخصم |
| R2-3 | رفض الاعتماد | التسليم متوقف وظاهر للمحاسب |
| R2-4 | فشل البريد بعد الاعتماد | إعادة تسليم الفاتورة المعتمدة نفسها |
| R2-5 | تحويل 345 لفاتورتين 115 و230 | حركة بنك واحدة وتخصيصان؛ التكرار يحفظ الأرصدة |
| R2-6 | فاتورة 500، رصيد سابق 200، تحويل جديد 300 | مسددة بالكامل، الرصيدان مستهلكان، الحركتان بقيمتيهما وتاريخيهما، مستحق المقاول جاهز |
| R2-7 | تحويل يغطي فاتورة من ثلاث | الأولى مسددة ومستحقها جاهز، والباقي مفتوح، والفائض رصيد دائن |
| R2-8 | تأخر مراجعة المحاسب | تنبيه قبل نهاية مهلة الإصدار؛ السداد أو صرف المقاول لا يولّد فاتورة جديدة |

### 9.3 الجدول الثالث — التصحيح والاسترداد

| # | السيناريو | النتيجة |
|---|---|---|
| R3-1 | رد 3 أمتار من 10 مدفوعة 103.50 | فرق 31.05 (صافي 27.00 + ضريبة 4.05)، والمحتفظ به 72.45 |
| R3-2 | طلبا تصحيح متزامنان للكمية نفسها | واحد ينجح، والثاني 409 `TAXDOC_QUANTITY_ALREADY_CORRECTED` |
| R3-3 | إعادة إرسال إشعار بعد انقطاع | أثر واحد على الرصيد |
| R3-4 | تخصيص رصيد شركة لفاتورة لاحقة | لا يمكن رده مرة ثانية |
| R3-5 | رد فرد بانتظار التنفيذ | يبقى معلقًا حتى إثباته |
| R3-6 | صرف عدة طلبات في تحويل واحد ثم إلغاء بند من أحدها | التسوية بقيمة البند فقط، والبقية مصروفة |
| R3-7 | إلغاء كامل بعد صرف المستحق | رد كامل للعميل، ذمة على المقاول بالمبلغ المصروف، مقاصة لاحقة مربوطة بالطلب والدفعة |

### 9.4 أمثلة التحصيل

- مستحق 115.00: رفض 100.00 و115.01، قبول 115.00 مرة واحدة. بعد خصم معتمد: 103.50 هو المقبول.
- تحصيل أثناء انتظار القرار: مرفوض. رفض الخصم ثم التحصيل: 115.00. تعديل بند بعد الدفع: مرفوض. تكرار الإرسال: نفس القبض.
- توريد مقاول مجمّع لطلبين: لا يعلّم أيًا منهما مورّدًا.
- تحويل مقاول بمبلغ يطابق طلبين محتملين: يبقى بانتظار المطابقة.

### 9.5 التقارير

- كشف العميل: لكل حساب وفرع، الفواتير والإشعارات والتخصيصات والرصيد، موحّد وحسب الفرع.
- كشف المقاول: العهدة (قبض − توريد − رد)، المستحقات حسب الحالة، دفعات الصرف، الذمم.
- تقرير المطابقة اليومي: تحصيلات غير مطابقة، توريدات معلقة، حركات بنك غير مخصصة، ردود معتمدة غير منفذة.
- المستندات المعلقة: الإبلاغ والاعتماد والتسليم بالمهلة المتبقية.
- ملخص الضريبة الشهري (المخرجات حسب الفئة) للمراجعة فقط، لا إقرار ضريبي.
- قيود ثابتة يتحقق منها اختبار ليلي: مجموع العهدة لكل مقاول ≥ 0، مجموع التخصيصات ≤ المصادر، مجموع الردود ≤ المدفوع، كل 388 مسوّية لها 386، كل ICV متصل بلا فجوة، وكل `previous_hash` يساوي `invoice_hash` للسابق.

---

## 10. اختبارات القبول

### 10.1 Worker (`npm --prefix edge-api test`، `node --test`)

- عقد الطلب: مفاتيح غير معروفة، مبالغ نصية بصيغة خاطئة، أرقام JSON مرفوضة للمال، خصم أكبر من السطر، بند مخصص بسعر من الفني (مرفوض)، أكثر من 20 سطرًا.
- مصفوفة التفويض لكل مسار وكل دور، و`admin` لا يمر على مسارات المحاسب الحرفية إلا بقرار 5، والفني خارج نطاق الفريق 404.
- ترجمة كل رمز `AW_*/FIN_*/TAXDOC_*` إلى HTTP، والمجهول 503 مع إعادة المحاولة بالمفتاح نفسه.
- بناء XML والـ QR والبصمة والحتمية (القسم 5.5)، والمصفوفة صفًا صفًا.
- `jobRunner`: تصنيف كل رمز استجابة، الإيجار، عدم الإرسال مرتين، توقف عند 401، والمهل.
- PDF: يُبنى من لقطة المستند فقط؛ تغيير الكتالوج أو الحساب بعد الإصدار لا يغير البايتات.
- `staging:gate`: يرفض وضع `production` في Staging.

### 10.2 قاعدة البيانات (المكدس المحلي فقط، نمط `supabase/tests/run_additional_works_checks.sh`)

- ملفات فحص سلوكي داخل معاملة متراجعة لكل ترحيل: الحراس، القيود، الانتقالات، الإلحاق فقط، منع الحذف، الحسابات.
- التزامن (جلستان فعليتان، سكربت `psql` متوازٍ على الحاوية المحلية):
  - 20 إصدارًا متزامنًا من وحدة واحدة: ICV من 1 إلى 20 بلا فجوة ولا تكرار، وسلسلة PIH متصلة، والأرقام متصلة.
  - إصدار فاشل في منتصف المعاملة: لا يستهلك رقمًا.
  - قبضان متزامنان لطلب واحد: واحد ينجح، والآخر يعيد القائم أو 409.
  - تخصيصان متزامنان من حركة واحدة يتجاوز مجموعهما قيمتها: واحد ينجح.
  - ردان متزامنان على كمية واحدة: واحد ينجح.
  - قرار خصم وتحصيل متزامنان: لا تحصيل بسعر قديم.
  - دفعتا صرف متزامنتان لنفس المستحق: واحدة.
- `service_role` لا يستطيع `UPDATE/DELETE` على المستندات الصادرة والأحداث، ولا تغيير `last_icv` إلا عبر الأمر.
- بعد التطبيق على Staging: فحص تكافؤ الترحيلات وSupabase security/performance advisors.

### 10.3 الواجهة (`npm --prefix frontend run test:ci`، Jest)

- بطاقة الإجراء التالي لكل `nextAction`، وإخفاء زر التحصيل أثناء انتظار القرار، والمبلغ المعروض نصًا كما ورد من الخادم.
- نموذج الطلب: لا حقل سعر للبند المدرج، وطلب الخصم بسبب، والبند المخصص دون سعر.
- شاشات المحاسب: قرار التسعير، المطابقة (اقتراح مجموع مطابق بالهللة)، الدفعة، الإشعار، 409 يعيد التحميل.
- رؤية العناصر حسب الدور، و`sectionAccent` و`tokens.test.js` و`visualGuard.test.js`.

### 10.4 Staging Playwright (`tests/*.spec.js`)

- `staging-aw-individual.spec.js`: فني يرفع بندًا مدرجًا → يحصّل 115.00 → يبدأ → يرفع التنفيذ → محاسب يعتمد → 386 و388 بصفر، تسليم واتساب (رابط).
- `staging-aw-discount.spec.js`: خصم 10 → محاولة تحصيل مرفوضة → موافقة → 103.50 → إلغاء 3 من 10 → رد 31.05 وإشعار.
- `staging-aw-company.spec.js`: حساب شركة وفرع → موافقة ممثل → تنفيذ 7 من 10 → 388 قياسية (بيئة الهيئة التجريبية أو المزود) → تحويل 345 لفاتورتين → مستحق المقاول جاهز → دفعة صرف.
- `staging-aw-cancel-after-payout.spec.js`: إلغاء بعد الصرف → ذمة → مقاصة.
- كل الحسابات من `seed-staging-e2e` على `staging.trkeebpro.app`، ولا بيانات إنتاج.

### 10.5 أوامر التحقق الإلزامية (AGENTS.md)

Worker: `test`، `lint`، `staging:gate`، `staging:dry-run`. الواجهة: `test:ci`، `worker:test`، `lint`، `build`، `staging:gate`، `staging:build:verify`. قاعدة البيانات على Staging: تكافؤ الترحيلات والمستشاران.

---

## 11. ترتيب التنفيذ والمخاطر والتراجع

### 11.1 PR بعد PR

| PR | المحتوى | الشرط قبل الدمج |
|---|---|---|
| 0 | قرارات المالك (القسم 12) وجدول انطباق قواعد الهيئة (المواصفة السطر 130) وتحويل مصفوفة الحقول إلى JSON مُتتبَّع | موافقة المالك |
| 1 | ترحيلات 1-2 + فحوصها المحلية | لا Worker بعد |
| 2 | ترحيلات 3-4 + فحوص التزامن | |
| 3 | ترحيل 5 + فحوص الترقيم والسلسلة | |
| 4 | ترحيلات 6-7 (أوامر الطلب والمال) | |
| 5 | Worker: مسار الفرد (الطلب، التسعير، التحصيل المطابق بالهللة، التنفيذ، الإلغاء) خلف `AW_V2_*` و`FINANCE_*` = false | اختبارات 10.1 |
| 6 | ترحيل 8 + Worker: إصدار المستندات محليًا (XML، بصمة، QR، PDF) خلف `TAX_DOCUMENTS_ISSUE_ENABLED`، `EINVOICE_SUBMISSION_MODE=off` | تحقق المستندات بأداة الهيئة |
| 7 | واجهة الفني والمحاسب لمسار الفرد | Jest + الحارس البصري |
| 8 | الشركة: الحسابات، الموافقة، 388 القياسية، البنك، التخصيص، الإشعارات | |
| 9 | المقاول: العهدة، التوريد، المستحق، الدفعات، الذمم | |
| 10 | ترحيلات 9-10: التقارير والتنبيهات | |
| 11 | الإرسال: المزود أو فاتورة (القرار 2) بوضع `sandbox/simulation` على Staging | نتائج البيئة التجريبية محفوظة |
| 12 | التسليم (واتساب، بريد، الرابط العام) | |
| 13 | Staging: تطبيق الترحيلات، المستشاران، تفعيل المفاتيح على Staging، Playwright | موافقة المالك على كل خطوة بعيدة |
| 14 | الإنتاج: نسخة احتياطية موثقة، الترحيلات، المفاتيح مطفأة، ثم تفعيل تدريجي؛ إطفاء كتابة المسار القديم | موافقة صريحة لكل إجراء |

الترحيلات قبل Worker دائمًا. Worker لا يُنشر إلى الإنتاج قبل وجود ترحيلاته هناك، والمفاتيح مطفأة حتى الموافقة.

### 11.2 المخاطر

- **المسار القديم في الإنتاج يحصّل الآن دون مستند ضريبي**: منذ 2026-11-22 يسجّل الفني `collected_amount` ويُعطى العميل إيصالًا مبدئيًا «غير معتمد» (`additionalWorksCertificate.js:95-100`). إن كانت المنشأة مسجلة في الضريبة، فالقبض يوجب فاتورة (الدليل ص. 40). كيف تُصدر الفواتير اليوم خارج النظام غير معروف (القرار 15).
- **قاعدة مستحق المقاول**: نص المواصفة (السطر 87) «تحوّل المنشأة له المبلغ نفسه كاملًا» يعني أن المنشأة تدفع للمقاول كامل ما قبضه شاملًا الضريبة التي عليها توريدها للهيئة. خطأ هنا خسارة مالية مباشرة (القرار 8).
- **مقاصة التركيب**: المواصفة تجيز الخصم من مستحقات التركيب، لكن مستحقات التركيب ليست في النظام أصلًا (لا جداول payout). المقاصة من التركيب تبقى قيدًا يدويًا يُسجَّل مرجعه (القرار 7).
- **سلسلة PIH بين خطوتي الإصدار**: أي إصدار متداخل يكسر السلسلة. يُمنع بقفل الوحدة، ويُختبر.
- **تعارض الترحيلات مع الجودة**: `create_operational_notification` يُعاد تعريفه في الخطتين، والطوابع الزمنية المحجوزة. يُنسق كما في 3.5 و3.6.
- **مستندان لكل عمل فرد** (386 ثم 388) يضاعفان حجم الإبلاغ ومهل 24 ساعة. قرار المواصفة نافذ، والخطر تشغيلي.
- **فرق التقريب** بين الحساب الحالي على مستوى الطلب والحساب الجديد لكل سطر: الطلبات القديمة تُعرض بقيمها التاريخية ولا يُعاد حسابها.
- **تخزين خارج المملكة**: حتى يُحسم القرار 14.

### 11.3 التراجع

- كل ميزة خلف مفتاحها. إطفاء `AW_V2_WRITES_ENABLED` يوقف الإنشاء والتحصيل الجديد دون فقد بيانات، ويعيد الفنيين للمسار القديم إن أعيد تفعيله (قرار المالك).
- الترحيلات إضافية فقط (جداول جديدة وأعمدة بقيم افتراضية على الكتالوج)، فلا تراجع مدمر. لا `drop` لجدول فيه مستند صادر أبدًا.
- المستند الصادر لا يُلغى بالتراجع بل بإشعار. وضع الإرسال يمكن إعادته إلى `off` لإيقاف الإرسال، والمستندات تبقى `pending` مع مهلها ظاهرة للمحاسب.

---

## 12. قرارات مطلوبة من المالك قبل البرمجة

1. **جداول جديدة أم تعديل جداول نوفمبر؟** التوصية: جداول `aw_*` جديدة مع إعادة استخدام الكتالوج، والمسار القديم للقراءة فقط بعد التحول، وتصفية الطلبات القديمة المفتوحة يدويًا (القسم 3.5).
2. **مسار الربط مع الهيئة وموعده**: هل وصل المنشأة إشعار موجة الربط، وما تاريخ الإلزام؟ التوصية: بناء المسار أ الآن، واختيار مزود معتمد (ب) للتوقيع والإرسال بسبب حماية المفتاح، وإبقاء الربط المباشر (ج) خيارًا لاحقًا.
3. **قرار الخصم**: هل يوافق المحاسب على المبلغ المطلوب كما هو أو يجوز له اعتماد مبلغ أقل؟ التوصية: موافقة أو رفض فقط كما في المواصفة (السطر 8)، والفني يرفع طلبًا جديدًا بمبلغ مختلف.
4. **من يدير ملف المورد ووحدة الإصدار؟** التوصية: مالك النظام فقط، والمحاسب يقرأ.
5. **هل تكتب الإدارة (`admin`) في المحاسبة؟** التوصية: قراءة فقط، والكتابة للمحاسب وحده، مع استثناء الإلغاء الكامل الذي يجيزه الحالي للإدارة (`commands.sql:845-862`).
6. **هوية الكيان**: هل يكفي الرقم الضريبي مع السجل التجاري لتمييز كيانات المجموعة الضريبية الواحدة؟ التوصية: نعم، مع منع الدمج الآلي وحالة `needs_review` عند الغموض.
7. **من هو «المقاول» في السجلات؟** الفني المنفذ أم مدير الفريق الأعلى؟ وهل مقاصة الذمم من مستحقات التركيب تُسجّل في RentIT؟ التوصية: مدير الفريق الأعلى (نمط `coalesce(manager_technician_id, id)`)، والمقاصة من التركيب قيد يدوي بمرجع خارجي لأن مستحقات التركيب خارج النظام.
8. **مبلغ مستحق المقاول**: نص المواصفة «المبلغ نفسه كاملًا». هل هو الإجمالي شاملًا الضريبة، أم الصافي، أم نسبة؟ التوصية: لا تُفعَّل الدفعات قبل تحديد صيغة صريحة لكل طلب (`contractor_payables.amount` بقاعدة مسماة ومحفوظة)، مع إبراز أن الضريبة مستحقة على المنشأة.
9. **صيغة أرقام المستندات**: التوصية: `INV-YYYY-NNNNNN` للفواتير و`ADV-` للمقدّمة و`CRN-`/`DBN-` للإشعارات، دون إعادة سنوية.
10. **حد «تسجيل متأخر للقبض»**: التوصية: 30 دقيقة بين `received_at` و`recorded_at` تُظهر علامة للمحاسب.
11. **تسجيل حركات البنك**: إدخال يدوي أم استيراد كشف؟ التوصية: إدخال يدوي في البداية مع قيد فريد على (المرجع، التاريخ، المبلغ، الاتجاه)، واستيراد CSV لاحقًا.
12. **فصل المهام في الصرف**: هل يؤكد تحويل دفعة الصرف محاسب ثانٍ أو المالك؟ التوصية: نعم إذا وُجد أكثر من محاسب؛ وإلا تأكيد المالك للدفعات فوق حد مبلغ يحدده.
13. **قنوات التسليم**: التوصية: واتساب بقالب معتمد يحمل رابطًا قصير العمر، وبريد عبر مزود معاملات بعد تحقق خدمة Cloudflare، وموافقة على نص القالب.
14. **موقع تخزين الأصول ومدته**: التوصية: R2 الخاص مع قفل احتفاظ ونسخة ثانية، بعد تأكيد المحاسب القانوني لمدة المادة 66 وقبول التخزين خارج المملكة برابط متاح للهيئة؛ وإلا مزود محلي أو أرشيف المزود (ب).
15. **الوضع الحالي في الإنتاج**: كيف تصدر فواتير الأعمال الإضافية اليوم؟ وهل تُستكمل الطلبات القديمة المعتمدة بفواتير؟ التوصية: حصر الطلبات منذ 2026-11-22 (قراءة فقط بموافقة)، وتحديد معالجتها مع المحاسب القانوني قبل التحول.
16. **بيانات المورد**: تقديم الاسم النظامي والرقم الضريبي والسجل والعنوان الوطني وشهادة التسجيل وتصنيف التوريدات (المواصفة السطر 103). لم تُفترض أي قيمة في هذه الخطة.
17. **البنود الـ15 وأسعارها** (D6 المفتوح منذ نوفمبر) والفئة الضريبية لكل بند ورمز الوحدة. التوصية: إدخالها من شاشة الكتالوج بعد تأكيد المحاسب، لا بـ seed.
18. **ترتيب الترحيلات مع الجودة**: التوصية: المحاسبة تأخذ الطوابع بعد `20261208102000`، والجودة تعيد ترقيم ملفاتها قبل التنفيذ وتبني `create_operational_notification` على جسم المحاسبة.

---

## 12أ. قرارات المالك المعتمدة (2026-12-08)

أجاب المالك عن قرار واحد مباشرة، وفوّض بقية القرارات «بما هو منطقي». هذه القرارات تُلزم ما يلي وتغلب على ما يخالفها في الأقسام السابقة.

### القرار 15: الفوترة اليوم من نظام آخر (جواب المالك)
- فواتير الأعمال الإضافية تصدر حاليًا من نظام فوترة خارجي. لذلك لا يوجد نقص امتثال قائم بسبب RentIT، ولا يصدر RentIT في المرحلة الأولى أي مستند ضريبي.
- **المرحلة الأولى (تُنفذ):** المسار الجديد للأعمال الإضافية حسب مواصفة 3 ديسمبر (تسعير الكتالوج دون تعديل الفني، طلب الخصم، القبض بعد الاعتماد، الإلغاء والاسترداد وتعديل الكميات، المقاول والتسوية، المطابقة)، مع حقول **مرجع الفاتورة الخارجية** لكل طلب أو دفعة: رقمها، تاريخها، مبلغها شاملًا الضريبة، نوعها (فاتورة/إشعار دائن)، ومن سجلها. يمنع النظام إغلاق الطلب ماليًا قبل تسجيل المرجع، ويعرض للمحاسب قائمة «بانتظار فاتورة خارجية».
- **مؤجل (لا يُنفذ إلا بقرار منفصل):** القسم 5 كاملًا، ومستندات الضريبة وعداداتها وسلسلة ICV/PIH ورمز QR والربط مع الهيئة أو مزود معتمد، وما يخصها من ترحيلات ومسارات وشاشات. يبقى تصميمها مرجعًا إذا قرر المالك نقل الفوترة إلى RentIT.
- الإيصال المؤقت الحالي يبقى «إيصال استلام» وليس فاتورة، ويُضاف إليه سطر «الفاتورة الضريبية تصدر من نظام الفوترة المعتمد».
- الطلبات منذ 2026-11-22: حصر للقراءة فقط (بموافقة منفصلة عند تنفيذه) ومطابقتها بمراجع الفواتير الخارجية بواسطة المحاسب، دون تعديل بياناتها.

### القرار 16: بيانات المنشأة (من موقعَي الشركة)
المصدران: موقع الشركة العام `https://trkeebpro.com/` (صفحتا `commercial-record.html` و`business-verification.html` وبيانات schema.org في الصفحة الرئيسية)، والشهادتان المنشورتان على `https://trkeebpro.app/documents/CR-HASHIM.pdf` و`https://trkeebpro.app/documents/VAT-HASHIM.PDF` (في المستودع `frontend/public/documents/`).

| الحقل | القيمة | المصدر |
|---|---|---|
| الاسم النظامي (عربي) | شركة التركيب المحترف السريع | trkeebpro.com |
| الاسم النظامي (إنجليزي) | Altarkib Almuharif Alsarie Company | trkeebpro.com |
| العلامة التجارية | تركيب برو / Trkeebpro | trkeebpro.com |
| نوع الكيان | شركة ذات مسؤولية محدودة (شخص واحد)، سجل تجاري رئيسي | trkeebpro.com وشهادة السجل |
| الرقم الوطني الموحد | 7050108765 (إصدار 19/05/2025، تأكيد السجل 18/05/2027) | الموقعان |
| رقم التسجيل الضريبي | 313011062100003 (نفاذ 2025/06/01، فترة ربع سنوية) | شهادة الضريبة |
| العنوان | سيهات/القطيف، حي الغدير، اللؤلؤ، 32451، المنطقة الشرقية | الموقعان والشهادة |
| الهاتف المسجل | +966 50 611 2224 | trkeebpro.com |
| هاتف خدمة العملاء | +966 55 115 3304 | trkeebpro.com |
| البريد | customer.service@trkeebpro.com | trkeebpro.com |

- **الاسم المعتمد (تأكيد المالك 2026-12-08):** الاسم الصحيح هو المنشور في trkeebpro.com: «شركة التركيب المحترف السريع / Altarkib Almuharif Alsarie Company». شهادتا السجل والضريبة المنشورتان على trkeebpro.app باسم «شركة هاشم محسن آل درويش» قديمتان ويجب استبدالهما بالنسختين الحاليتين، والتأكد أن اسم المكلف في سجل هيئة الزكاة محدّث.
- تُدخل البيانات في جدول إعدادات المورد من شاشة مالك النظام (لا تُزرع في ترحيل)، ويؤكدها المالك أو المحاسب القانوني. العنوان الوطني المفصل (رقم المبنى، الرمز الإضافي) غير منشور ويُستكمل عند التجهيز.
- ملاحظة: تذييل trkeebpro.app يعرض «© 2026 Kumeel Al Nahab» ورقم دعم 0558232644، ويختلفان عن بيانات trkeebpro.com.

### القرار 8: مستحق المقاول (قرار منطقي، يحتاج اطلاع المالك)
- مستحق المقاول = **المبلغ المحصّل من العميل بعد استبعاد ضريبة القيمة المضافة** (الصافي)، لأن الضريبة التزام على المنشأة المسجلة تجاه الهيئة، ودفع الإجمالي للمقاول يجعل المنشأة تدفع الضريبة من مالها.
- تُحفظ القاعدة باسمها مع كل مستحق (`rule = 'net_of_vat_v1'`) والمبلغ المحسوب، فلا يتغير مستحق قديم إذا تغيرت القاعدة. لا يُصرف أي مبلغ إلا بتأكيد المحاسب، والصرف فوق حد يحدده المالك يحتاج تأكيده (القرار 12).
- إذا كان المقصود في المواصفة «الإجمالي شاملًا الضريبة» يغيّر المالك اسم القاعدة فقط قبل تفعيل الدفعات.

### القرار 2: الربط مع الهيئة
مؤجل مع القرار 15. لا مسار ربط ولا مزود في المرحلة الأولى.

### القرار 17: البنود الـ15 وأسعارها
غير منشورة في الموقع. تُدخل من شاشة الكتالوج بعد تأكيد المحاسب (لا seed). هذا لا يمنع البرمجة لكنه يمنع التفعيل في الإنتاج حتى تُدخل.

### بقية القرارات: تُعتمد التوصيات كما هي
1 (جداول `aw_*` جديدة، ونوفمبر للقراءة فقط)، 3 (موافقة أو رفض فقط على الخصم)، 4 (مالك النظام يدير ملف المورد)، 5 (الإدارة قراءة فقط مع استثناء الإلغاء الكامل)، 6 (الرقم الضريبي مع السجل لتمييز الكيان، و`needs_review` عند الغموض)، 7 (المقاول = مدير الفريق الأعلى، والمقاصة من التركيب قيد يدوي بمرجع خارجي)، 9 (صيغ الأرقام كما هي، وتُستخدم فقط إذا فُعلت الفوترة لاحقًا)، 10 (30 دقيقة لعلامة التسجيل المتأخر)، 11 (إدخال يدوي لحركات البنك مع قيد فريد، واستيراد CSV لاحقًا)، 12 (تأكيد محاسب ثانٍ إن وجد، وإلا تأكيد المالك فوق حد مبلغ)، 13 (واتساب بقالب معتمد يحمل رابطًا قصير العمر للإيصال)، 14 (R2 الخاص مع قفل احتفاظ، والمدة النظامية تُؤكد مع المحاسب القانوني)، 18 (المحاسبة تُنفذ أولًا بطوابع بعد `20261208102000`، وخطة الجودة تعيد ترقيم ترحيلاتها بعدها وتبني `create_operational_notification` على نسخة المحاسبة).

### أثر ذلك على ترتيب التنفيذ (القسم 11)
تُنفذ PRs المرحلة الأولى فقط: نموذج البيانات للمسار الجديد ومراجع الفواتير الخارجية، أوامر الـ Worker للطلب والخصم والقبض والإلغاء والاسترداد والكميات والمقاول والتسوية، شاشات المحاسب والفني ومدير الفريق والعمليات، المطابقة واختبارات القبول، إصلاح رابط `/admin/accounting` المعطل. تُستبعد PRs المستندات الضريبية والربط. يبقى كل شيء خلف أعلام مطفأة في الإنتاج حتى موافقة منفصلة.

---

## 13. خريطة المصادر

**المواصفات والسياق**

- `docs/superpowers/plans/2026-12-03-additional-works-pricing.md` (المواصفة، السطور 1-188)
- `docs/superpowers/plans/2026-12-04-zatca-field-matrix.xlsx` (150 صفًا)
- `docs/superpowers/plans/2026-11-11-additional-works-accounting-plan.md`، `2026-11-11-additional-works-codex-handoff.md`
- `docs/superpowers/plans/2026-12-08-quality-workspace-technical-plan.md` (الطوابع المحجوزة، القسم 3.2)
- `AGENTS.md`، `ARCHITECTURE.md`، `API.md:586-606`، `DATABASE.md:199-201,774-778`

**قاعدة البيانات**

- `supabase/migrations/20261111120000_accountant_workspace_role.sql`
- `supabase/migrations/20261111130000_additional_works_foundation.sql` (الكتالوج 31-77، الطلبات 83-188، الأسطر 194-246، الملفات 252-266، الأحداث 272-293، الحراس 299-514، الإجماليات 518-586، الصلاحيات 599-636)
- `supabase/migrations/20261111140000_additional_works_commands.sql` (الرموز 12-43، التدقيق 385-433، الرفع 440-556، القرار 655-843، الإلغاء 845-905، القراءة 1244-1495)
- `supabase/migrations/20261122130000_additional_works_before_installation.sql`
- `supabase/migrations/20260527000000_core_schema_from_d1.sql:153-212`
- `supabase/migrations/20260612000000_audit_logs.sql:3-20`، `20260809062305_assignment_integrity_outbox.sql:37-39`
- `supabase/migrations/20261022165650_operational_notification_outbox.sql:31`
- `supabase/migrations/20261116093000_project_business_conflicts_nonretryable.sql:1-25`
- `supabase/migrations/20261201100000_day_close_notifications.sql`
- `supabase/migrations/20260829090512_system_owner_authority.sql`
- `supabase/tests/run_additional_works_checks.sh`، `additional_works_foundation.sql`، `additional_works_commands.sql`

**Worker**

- `edge-api/src/services/additionalWorksService.js` (الأدوار 24-31، الأخطاء 35-60، المبالغ 18,85، المفاتيح 349-355، المستندات 384-399)
- `edge-api/src/services/additionalWorksCertificate.js` (1-162)، `additionalWorksExport.js` (1-28)
- `edge-api/src/routeMatcher.js:26-40`، `edge-api/src/routeHandlers.js:304-318`
- `edge-api/src/db/supabaseAdapter.js:2468-2560`
- `edge-api/src/services/applicationService.js:81,272-280,371-401,476,911,257,740`
- `edge-api/src/middleware/authRequest.js:133-146`
- `edge-api/src/modules/securityGateway.js:16-28,50,229-240`
- `edge-api/src/services/whatsappService.js:224,246`
- `edge-api/src/constants/userRoles.js:1-10`، `edge-api/src/services/systemAuthorityService.js:3`
- `edge-api/wrangler.toml:38,75-76,120-122,168-175,198,215-216,274-276`
- الاختبارات: `edge-api/test/additionalWorks*.test.js`، `accountantWorkspaceRoleMigration.test.js`

**الواجهة**

- `frontend/src/pages/AccountantWorkspace.jsx` (12-18، 78)، `TechnicianAdditionalWorks.jsx`، `TechnicianWorkspace.jsx:1692`
- `frontend/src/components/additionalWorks/AdditionalWorkForm.jsx` (16، 134)، `AdditionalWorkReview.jsx`، `AdditionalWorkCatalog.jsx`
- `frontend/src/repositories/additionalWorksRepository.js`، `frontend/src/utils/additionalWorks.js`
- `frontend/src/App.js:21-22,192,232-233,307-308`، `frontend/src/utils/workspaceNavigation.js:262-269,316-328`، `frontend/src/utils/workspaceRoles.js:20`
- `frontend/src/styles/tokens.css:54-60,137-142,174-179,214-219,230-234`، `tokens.test.js:66-79`، `visualGuard.test.js`، `frontend/src/utils/sectionAccent.js:8`
- `frontend/src/data/workspaceGuides.js:933-960,1029,1096`
- `playwright.config.js:24-25`

**المصادر الرسمية**

- [الدليل التفصيلي للفوترة الإلكترونية v2](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-Invoicing_Detailed__Guideline.pdf) (مقروء: ص. 17-19، 25، 27، 40، جدول الأخطاء، الأسئلة الشائعة)
- [معيار XML](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vTrack.pdf)، [قاموس البيانات](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_EInvoice_Data_Dictionary%20vF.xlsx)، [متطلبات الأمن](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Pages/Security-Requirements.aspx)، [اللائحة التنفيذية، المادة 53](https://zatca.gov.sa/ar/RulesRegulations/Taxes/Documents/VAT%20Implementing%20Regulations_AR_6.pdf#page=48)، [قرار الفوترة الإلكترونية](https://zatca.gov.sa/ar/E-Invoicing/Introduction/LawsAndRegulations/Documents/20230519_E-Invoicing%20Resolution.pdf): مذكورة في المواصفة، ولم تُقرأ في هذه الجولة، وكل ما يعتمد عليها موسوم «يحتاج تحقق».

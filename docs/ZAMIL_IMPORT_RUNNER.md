# Zamil Import Runner

يعالج هذا runner مهام استيراد زامل من Supabase مباشرة عبر `DATABASE_URL`.
لا يعتمد على Cloudflare Worker لمعالجة الصفوف الثقيلة.

تشغّل الخدمة نفسها التعيين الذكي عند اختيار `تلقائي عبر VPS` من إعدادات الإدارة. يقرأ المشغل الحالة والفاصل الزمني من `assignment_settings` ثم يستدعي منفذ API داخلياً محمياً. تبقى خوارزمية القرار داخل الـAPI حتى تتطابق نتائج المعاينة والتنفيذ اليدوي والتشغيل التلقائي.

## تشغيل دفعة واحدة

```bash
npm run zamil:import-worker -- --once --limit=100
```

## تشغيل مستمر

```bash
npm run zamil:import-worker -- --loop --limit=100 --poll-ms=30000
```

يعالج المشغل حتى `10` أجزاء متتالية في كل دورة تشغيل افتراضياً. يمكن تعديل ذلك عبر:

```bash
ZAMIL_IMPORT_RUNNER_MAX_CHUNKS_PER_CYCLE=10
ZAMIL_IMPORT_RUNNER_ROW_LIMIT=100
ZAMIL_IMPORT_RUNNER_POLL_MS=30000
```

## سياسة المزامنة

المشغل يدعم نمطين:

- `full`: تدقيق كامل لكل طلبات زامل. لا يبدأ من زر التحديث العادي؛ يتطلب اختياراً إدارياً صريحاً، ويعمل دورياً حسب `ZAMIL_FULL_SYNC_INTERVAL_HOURS` كشبكة أمان.
- `smart`: نمط التشغيل العادي يدوياً وتلقائياً. يفحص الطلبات المنشأة حديثاً والحالات غير النهائية، ثم يجلب تفاصيل WO IDs المخزنة لطلبات أمس وحتى نافذة المهام القادمة. هذه المصالحة المحدودة تلتقط انتقال طلب اليوم إلى `Completed` أو `Cancelled` دون تنزيل كامل السجل.

الإعدادات الافتراضية:

```bash
ZAMIL_FULL_SYNC_INTERVAL_HOURS=24
ZAMIL_SMART_CREATED_LOOKBACK_DAYS=2
ZAMIL_SMART_TASK_WINDOW_DAYS=14
ZAMIL_SMART_RECONCILE_PAST_DAYS=1
ZAMIL_SMART_RECONCILE_LIMIT=500
ZAMIL_SMART_RECONCILE_CONCURRENCY=5
ZAMIL_SYNC_TIME_ZONE=Asia/Riyadh
TARKEEB_API_ORIGIN=https://api.trkeebpro.app
VPS_AUTOMATION_TOKEN=...
```

يمكن متابعة عمل المزامنة الذكية من `sync_runs.metadata_json`:

قبل تحديث الطلب، يقارن المشغل الحقول المملوكة للمصدر بالقيمة المخزنة. الحمولة المطابقة تسجل ضمن `unchanged_count` ولا تعيد كتابة الطلب أو إضافة حدث تدقيق زائف.

```sql
select id, status, fetched_count, valid_count,
       metadata_json->>'syncMode' as mode,
       metadata_json->'scopeStats' as scope_stats,
       metadata_json->'distribution' as distribution
from sync_runs
where source_id = 'zamil'
order by started_at desc
limit 5;
```

## حدود الكتابة والأقفال

كل كتابة على `service_orders` تأخذ قفلًا على مستوى الجدول بنمط `NOWAIT`، فأي كتابة طويلة تُرجع 409 للإسناد اليدوي وتعديلات الطلبات. لذلك:

- الصف الذي لا يحتاج كتابة يُقرأ بلا قفل، وتُجمع هذه الصفوف في معاملة واحدة. والصف الذي يكتب يلتزم منفردًا مع موضع التقدم.
- لا يعد تغيّر `syncedAt` وحده تغييرًا في سجل الزامل.
- الطلب المغلق منذ أكثر من 30 يومًا لا يُكتب إلا عند تغير `zamil_status`. ويُملأ سجله مرة واحدة ليلًا من 01:00 إلى 05:00 بتوقيت الرياض؛ والمقاطَع يكمل في الليلة التالية.
- المزامنة الكاملة التلقائية تبدأ في النافذة الليلية نفسها لأنها تمنع المزامنة الذكية أثناء عملها. إذا فاتت مدة ضعف `ZAMIL_FULL_SYNC_INTERVAL_HOURS` تعمل نهارًا. يبقى طلب `full` الصريح متاحًا.
- يجب اختبار أي تغيير في الكاتب بحجم مزامنة كاملة؛ دفعة صغيرة لا تكشف أثر القفل.

## مطابقة ملف التصدير

من صفحة تعيين الطلبات يرفع مدير العمليات ملف CSV المصدّر من الزامل. يقرأ المتصفح عمودي `WO ID` و`Status` فقط ويرسلهما إلى `POST /api/operations/orders/zamil-export/reconcile`، فلا تغادر بيانات العملاء الجهاز. التقرير للقراءة فقط، لأن الملف لقطة قديمة قد تخالف بيانات أحدث، وعمود المحادثة فيه بلا معرّف أو وقت فلا يصلح لسجل الزامل.

## مراقبة التقدم

```bash
psql "$DATABASE_URL" -c "
select processed_rows, total_rows, status, last_error
from import_jobs
where file_name like 'zamil-source-sync-%'
order by created_at desc
limit 1;"
```

## تشغيل كخدمة systemd للمستخدم

احفظ هذا الملف في:

```text
~/.config/systemd/user/zamil-import-runner.service
```

```ini
[Unit]
Description=Tarkeeb Zamil Import Runner

[Service]
WorkingDirectory=/run/media/kumeel/backup/rentit
ExecStart=/usr/bin/npm run zamil:import-worker -- --loop --limit=100 --poll-ms=30000
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
```

ثم شغله:

```bash
systemctl --user daemon-reload
systemctl --user enable --now zamil-import-runner.service
systemctl --user status zamil-import-runner.service
```

## التشغيل الإنتاجي الحالي

تم نقل المشغل إلى VPS مستقل:

```text
host: srv1835504.hstgr.cloud
ip: 187.127.225.41
app dir: /opt/tarkeeb-pro
env file: /etc/tarkeeb-zamil-runner.env
service: tarkeeb-zamil-runner.service
```

أوامر المراقبة:

```bash
ssh root@187.127.225.41 'systemctl status tarkeeb-zamil-runner.service --no-pager'
ssh root@187.127.225.41 'journalctl -u tarkeeb-zamil-runner.service -n 80 --no-pager'
```

لا تشغل نسخة أخرى من المشغل على جهاز التطوير في نفس الوقت.

## متغيرات زامل المطلوبة على VPS

المشغل الإنتاجي هو المسؤول عن جلب مصدر زامل وإنشاء مهمة الاستيراد. لذلك يجب أن يحتوي ملف:

```text
/etc/tarkeeb-zamil-runner.env
```

على إعدادات قاعدة البيانات ومفاتيح زامل. يدعم المشغل أحد الخيارين:

```bash
ZAMIL_AUTH_PUBLIC=...
ZAMIL_LOGIN_EMAIL=...
ZAMIL_LOGIN_PASSWORD=...
```

أو:

```bash
ZAMIL_AUTH_PUBLIC=...
ZAMIL_BEARER_TOKEN=...
```

بعد تعديل الملف:

```bash
ssh root@187.127.225.41 'systemctl restart tarkeeb-zamil-runner.service'
ssh root@187.127.225.41 'journalctl -u tarkeeb-zamil-runner.service -n 80 --no-pager'
```

## مشغل Staging المعزول

Staging لا يستخدم خدمة Production ولا بيانات اعتماد مزود زامل الحقيقية. مكوناته:

```text
app: /opt/tarkeeb-pro-staging
env: /etc/tarkeeb-zamil-runner-staging/runner.env
runner: tarkeeb-zamil-runner-staging.service
fixture: tarkeeb-zamil-fixture-staging.service
fixture endpoint: http://127.0.0.1:4317
Supabase ref: vujcasxqmzltfmstijwu
```

Confirm the deployed runner environment uses this ref before operating the
remote service; changing this documentation does not update the VPS.

بوابة `Staging Release Gate` تتجاوز اختبار Smart refresh عندما لا تكون قيمة
متغير GitHub Environment `STAGING_ZAMIL_RUNNER_ENABLED` هي `true`، وتعلن ذلك
في ملخص التشغيل. التجاوز يعني أن قبول مسار المشغّل لم يُتحقق منه، حتى لو نجحت
بقية البوابة. بعد تشغيل خدمة Staging والتحقق من عزلها، اضبط المتغير إلى `true`
وشغّل البوابة مجددًا؛ تشغيل الخدمة وحده لا يغير قيمة المتغير.

المزود الاصطناعي يستمع على localhost فقط ويُنتج طلبًا وهميًا مميزًا. تبقى
`auto_sync_enabled=false` في Staging حتى لا تتولد مهام دورية؛ زر التحديث اليدوي
يختبر نفس Queue/Runner/Import lifecycle دون نسخ بيانات عملاء حقيقية.

اعتماد قاعدة Staging ينتقل من GitHub Environment Secret مشفرًا بمفتاح عام، ولا
يظهر كنص صريح أو في artifacts. المفتاح الخاص يبقى في
`/etc/tarkeeb-zamil-runner-staging/credential-private.pem`. لتدوير الاعتماد، شغل
`Staging Release Gate` مع `provision_staging_runner_credential=true` ثم نزّل
الـartifact المشفر قصير العمر وفكّه داخل VPS فقط.

اختبار المصالحة التركيبي:

```bash
ssh root@187.127.225.41
set -a; . /etc/tarkeeb-zamil-runner-staging/runner.env; set +a
cd /opt/tarkeeb-pro-staging
node scripts/test-zamil-staging-reconciliation.mjs --confirm-staging
```

الاختبار يثبت: `Scheduled` ثم `Completed` عبر جلب WO المفرد، ثم replay مطابق
يُسجل `unchanged` دون كتابة الطلب أو إضافة حدث تدقيق جديد.

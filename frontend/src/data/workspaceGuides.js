// In-app operating guide shown from the workspace "guide" button.
// Each page guide covers only its own screen: title, purpose, steps, warnings,
// tips, navigation, mobile.
// Keep the copy aligned with the real screens; update it when a workflow changes.

export const PAGE_GUIDES = {
  'admin-home': {
    ar: {
      title: 'مركز قيادة الإدارة',
      purpose: 'نقطة البداية للإدارة: بطاقات تفتح كل أداة إدارية مباشرة مرتبة حسب التشغيل والحسابات والمحتوى والنظام.',
      steps: ['اقرأ ملخص اللوحة الشاملة لمعرفة حالة اليوم.', 'اختر البطاقة المناسبة واضغط "فتح الأداة".', 'للعمل اليومي على الطلبات انتقل إلى "لوحة التشغيل".'],
      warnings: ['رمز الإدارة يمنح صلاحيات حساسة؛ لا تحفظه على جهاز مشترك.'],
      tips: ['ثبّت الصفحات التي تستخدمها يوميًا في مفضلة المتصفح لتصل لها بنقرة.'],
      navigation: ['كل بطاقة تفتح أداتها مباشرة؛ ارجع هنا من "مركز القيادة" في القائمة.', 'مزامنة الإكسل وتاريخ التشغيل لهما بطاقات اختصار هنا بدل البحث في القائمة.'],
      mobile: ['البطاقات تظهر بعمود واحد؛ مرّر للأسفل لرؤية كل الأدوات.'],
    },
    en: {
      title: 'Admin command center',
      purpose: 'The admin starting point: cards that open each admin tool directly, grouped by operations, accounts, content and system.',
      steps: ['Read the global summary to see today\'s state.', 'Pick the right card and press "Open tool".', 'For daily order work, go to the "Operations board".'],
      warnings: ['The admin code grants sensitive access; do not store it on a shared device.'],
      tips: ['Bookmark the pages you use daily so they are one click away.'],
      navigation: ['Each card opens its tool; return here from "Command center" in the menu.', 'Excel sync and operational date have shortcut cards here instead of searching the menu.'],
      mobile: ['Cards stack in one column; scroll down to see every tool.'],
    },
  },
  'admin-accounts': {
    ar: {
      title: 'الحسابات والصلاحيات',
      purpose: 'إنشاء الحسابات وربط كل حساب بدوره (إدارة، مدير عمليات، خدمة عملاء، رافع إكسل، محاسب، مدير فنيين، عميل) ومراجعة ملفات الفنيين.',
      steps: ['ابحث عن المستخدم أولًا لتجنب إنشاء حساب مكرر.', 'أنشئ الحساب وحدد الدور الصحيح.', 'لحساب فني: اربطه بسجل الفني وبمدير الفنيين في منطقته.', 'لحساب عميل: اربطه بالمشروع حتى تظهر له البوابة.'],
      warnings: ['الدور يحدد كل ما يراه المستخدم؛ اختيار دور خاطئ يكشف بيانات لا تخصه.', 'حذف المستخدم إجراء نهائي ويُسجَّل في سجل التدقيق؛ فضّل التعطيل.'],
      tips: ['حساب الفني غير المرتبط بسجل فني يظهر له تنبيه "الحساب غير مرتبط" ولن يرى أي طلب.'],
      navigation: ['استخدم البحث أعلى القائمة للوصول لمستخدم قبل التمرير.', 'من حساب الفني انتقل لملفه لمراجعة الربط والمنطقة.'],
      mobile: ['النماذج تعمل على الجوال؛ تأكد من البريد ورقم الجوال قبل الحفظ لأن لوحة المفاتيح قد تصحح النص تلقائيًا.'],
    },
    en: {
      title: 'Accounts and permissions',
      purpose: 'Create accounts, link each to its role (admin, operations manager, customer service, Excel uploader, accountant, technician manager, customer) and review technician files.',
      steps: ['Search for the user first to avoid duplicates.', 'Create the account and pick the correct role.', 'For a technician: link it to a technician record and the regional manager.', 'For a customer: link it to the project so the portal shows it.'],
      warnings: ['The role controls everything a user sees; a wrong role exposes data that is not theirs.', 'Deleting a user is final and audited; prefer disabling.'],
      tips: ['A technician account without a technician record sees "account not linked" and no orders.'],
      navigation: ['Use the search above the list before scrolling.', 'From a technician account, jump to the technician file to check linking and area.'],
      mobile: ['Forms work on mobile; double-check email and phone because the keyboard may autocorrect them.'],
    },
  },
  'admin-programs': {
    ar: {
      title: 'البرامج والأجهزة',
      purpose: 'إدارة البرامج المربوطة بالنظام والأجهزة المسموح لها وكلمات مرور التطبيقات.',
      steps: ['أضف البرنامج بمعرّفه.', 'استخدم "سماح" أو "حظر" لكل جهاز.', 'فعّل كلمة مرور التطبيق أو ألغها حسب الحاجة.'],
      warnings: ['إيقاف برنامج أو حظر جهاز يقطع الوصول فورًا عن مستخدميه.', 'ترك حقل كلمة المرور فارغًا ثم الحفظ يلغي كلمة المرور.'],
      tips: ['راجع قائمة الأجهزة دوريًا واحظر أي جهاز غير معروف.'],
      navigation: ['قائمة البرامج في الأعلى والأجهزة أسفلها؛ اختر البرنامج أولًا لتظهر أجهزته.', 'اضغط "تحديث" بعد أي تغيير للتأكد من الحالة الفعلية.'],
      mobile: ['استخدم الوضع الأفقي لرؤية جدول الأجهزة كاملًا.'],
    },
    en: {
      title: 'Programs and devices',
      purpose: 'Manage programs linked to the system, allowed devices and app passwords.',
      steps: ['Add the program by its ID.', 'Use "Allow" or "Block" per device.', 'Enable or remove the app password as needed.'],
      warnings: ['Stopping a program or blocking a device cuts access immediately.', 'Saving an empty password field removes the password.'],
      tips: ['Review the device list regularly and block unknown devices.'],
      navigation: ['Programs are on top and devices below; pick a program first to see its devices.', 'Press "Refresh" after any change to confirm the real state.'],
      mobile: ['Use landscape to see the full device table.'],
    },
  },
  'admin-system': {
    ar: {
      title: 'أدوات النظام',
      purpose: 'الإعدادات العامة، سجل التدقيق، تحكم تطبيقات الفنيين، ومحرر الصفحة الرئيسية.',
      steps: ['الإعدادات: راجع حالة API وقاعدة البيانات والإشعارات قبل أي تعديل.', 'سجل التدقيق: ابحث بالاسم أو SO ID أو البريد وصفِّ حسب نوع الحدث.', 'تحكم التطبيق: شغّل أو أوقف التطبيق وحدد أقل إصدار مسموح.', 'الصفحة الرئيسية: عدّل المحتوى الظاهر للزوار ثم احفظ.'],
      warnings: ['إيقاف التطبيق أو رفع أقل إصدار مسموح يمنع الفنيين أصحاب النسخ القديمة من العمل فورًا.', 'تعديلات الصفحة الرئيسية والفوتر عامة وتظهر لكل الزوار مباشرة.'],
      tips: ['عند أي شكوى من مستخدم ابدأ بسجل التدقيق لمعرفة ما حدث ومتى.'],
      navigation: ['كل أداة نظام لها رابط مستقل في قسم "النظام" بالقائمة.', 'من سجل التدقيق انسخ SO ID وابحث به في "جميع الطلبات" لمتابعة الطلب.'],
      mobile: ['سجل التدقيق يظهر كبطاقات؛ استخدم البحث بدل التمرير الطويل.'],
    },
    en: {
      title: 'System tools',
      purpose: 'General settings, audit logs, technician app control and the homepage editor.',
      steps: ['Settings: check API, database and notification health before editing.', 'Audit logs: search by name, SO ID or email and filter by event type.', 'App control: start or stop the app and set the minimum allowed version.', 'Homepage: edit visitor-facing content, then save.'],
      warnings: ['Stopping the app or raising the minimum version blocks technicians on old versions immediately.', 'Homepage and footer edits are public and visible to every visitor at once.'],
      tips: ['When a user reports a problem, start with the audit log to see what happened and when.'],
      navigation: ['Each system tool has its own link under "System" in the menu.', 'From the audit log, copy the SO ID and search it in "All orders".'],
      mobile: ['Audit logs show as cards; use search instead of long scrolling.'],
    },
  },
  'system-control': {
    ar: {
      title: 'مراقبة النظام العليا',
      purpose: 'قراءة مباشرة لصحة مزامنة الزامل وجودة تواريخ الطلبات وحوادث اليوم. الشاشة للقراءة فقط ولا تنفذ حذفًا أو تعديلًا.',
      steps: ['راجع "آخر مزامنة" و"دورية المزامنة" للتأكد أن الطلبات محدثة.', 'افحص جودة التواريخ: طلبات بلا تاريخ، اختلاف التاريخين، طلبات مفتوحة بتاريخ ماضٍ.', 'اضغط "تحديث الآن" قبل اتخاذ قرار.'],
      warnings: ['وجود طلبات مفتوحة بتاريخ ماضٍ يعني أعمالًا متأخرة؛ عالجها من "جميع الطلبات" وليس من هذه الشاشة.'],
      tips: ['افتح هذه الشاشة أول اليوم وبعد كل استيراد كبير.'],
      navigation: ['كل بطاقة تمثل مؤشرًا؛ عالج المشكلة من الصفحة المختصة ثم ارجع هنا للتأكد.', '"تحديث الآن" يعيد القراءة دون مغادرة الصفحة.'],
      mobile: ['البطاقات مناسبة للمتابعة السريعة من الجوال.'],
    },
    en: {
      title: 'System owner control',
      purpose: 'A live read of Zamil sync health, order date quality and today\'s incidents. Read-only; it never deletes or edits.',
      steps: ['Check "last sync" and "sync cadence" to confirm orders are current.', 'Review date quality: missing dates, mismatched dates, open orders with past dates.', 'Press "Refresh now" before acting.'],
      warnings: ['Open orders with past dates are overdue work; fix them from "All orders", not here.'],
      tips: ['Open this at the start of the day and after every large import.'],
      navigation: ['Each card is one indicator; fix issues on the relevant page, then come back to confirm.', '"Refresh now" reloads data without leaving the page.'],
      mobile: ['The cards suit quick checks on mobile.'],
    },
  },
  'operations-board': {
    ar: {
      title: 'لوحة العمليات',
      purpose: 'متابعة لحظية لمهام اليوم والغد: نسبة التقدم، المؤشرات، أداء إغلاق الفنيين، والطلبات التي تحتاج تدخلًا.',
      steps: ['تحقق من شارة المزامنة أعلى الصفحة ("متزامن").', 'ابدأ بالطلبات التي تحتاج متابعة والمعرضة للتأخير (مخاطر SLA).', 'اضغط على أي طلب لفتح تفاصيله وتعديل حالته أو إسناده.', 'صدّر "تقرير متابعة اليوم" PDF أو Excel عند الحاجة.'],
      warnings: ['تقرير متابعة اليوم ليس تقرير إقفال؛ للإقفال استخدم "تقرير نهاية اليوم".', 'الفلاتر قد تخفي الطلبات الملغية أو المستقبلية؛ امسح الفلاتر إذا لم تجد طلبًا.'],
      tips: ['اللوحة تتحدث تلقائيًا كل دقيقة وبعد كل استيراد ناجح.', 'استخدم البحث الشامل برقم SO أو WO أو الجوال للوصول لطلب بسرعة.'],
      navigation: ['الأقسام السريعة أعلى اللوحة تنقلك مباشرة لمهام اليوم والغد والتقرير.', 'فتح طلب يعرض تفاصيله في لوحة جانبية دون فقد مكانك في القائمة.'],
      mobile: ['مرّر لرؤية البطاقات بالترتيب؛ تفاصيل الطلب تفتح كلوحة من أسفل الشاشة وتغلق بزر الإغلاق.'],
    },
    en: {
      title: 'Operations dashboard',
      purpose: 'Live follow-up of today and tomorrow: progress, KPIs, technician closure performance and orders needing action.',
      steps: ['Check the sync badge at the top ("Synced").', 'Start with orders needing follow-up and SLA-risk orders.', 'Click any order to open details and change status or assignment.', 'Export the daily monitoring report as PDF or Excel when needed.'],
      warnings: ['The daily monitoring report is not an end-of-day close; use the end-of-day report for that.', 'Filters may hide canceled or future orders; clear filters if an order is missing.'],
      tips: ['The board refreshes every minute and after each successful import.', 'Use global search by SO, WO or phone to reach an order quickly.'],
      navigation: ['Quick-section links at the top jump to today, tomorrow and the report.', 'Opening an order shows it in a side panel without losing your place.'],
      mobile: ['Scroll through the cards; order details open as a bottom sheet and close with the close button.'],
    },
  },
  'operations-orders': {
    ar: {
      title: 'جميع الطلبات',
      purpose: 'قائمة كاملة بكل المصادر والتواريخ مع فلاتر مركبة: الحالة، الفني، المدينة، المصدر، الإسناد، نوع المكيف، واستلام المستودع.',
      steps: ['اكتب رقم SO أو WO أو الجوال في البحث، أو اختر الفلاتر.', 'حدد "من تاريخ" و"إلى تاريخ" ثم اضغط "تطبيق الفلاتر".', 'غيّر الترتيب حسب تاريخ المهمة أو آخر تحديث أو مخاطر SLA.', 'افتح الطلب لعرض التفاصيل الكاملة، أو صدّر النتائج.'],
      warnings: ['الفلاتر لا تُطبق قبل الضغط على "تطبيق الفلاتر".', 'التصدير يشمل الطلبات المطابقة للفلاتر الحالية فقط.'],
      tips: ['فلتر "غير مسند" + تاريخ اليوم يعطيك قائمة العمل التي تحتاج إسنادًا فورًا.'],
      navigation: ['أزرار "السابق" و"التالي" أسفل القائمة للتنقل بين الصفحات.', 'الفلاتر تبقى محفوظة عند فتح طلب والرجوع بزر الرجوع.'],
      mobile: ['الفلاتر قابلة للطي أعلى القائمة؛ أغلقها بعد التطبيق لتوفير مساحة. التنقل بين الصفحات بأزرار السابق والتالي.'],
    },
    en: {
      title: 'All orders',
      purpose: 'A full list across sources and dates with combined filters: status, technician, city, source, assignment, AC type and warehouse pickup.',
      steps: ['Type an SO, WO or phone in search, or pick filters.', 'Set "From" and "To" dates and press "Apply filters".', 'Sort by task date, last update or SLA risk.', 'Open an order for full details, or export the results.'],
      warnings: ['Filters do not apply until you press "Apply filters".', 'Exports include only the orders matching the current filters.'],
      tips: ['"Unassigned" + today\'s date gives you the list that needs assignment now.'],
      navigation: ['Use "Previous" and "Next" at the bottom to page.', 'Filters stay when you open an order and come back with the back button.'],
      mobile: ['Filters collapse at the top; close them after applying to save space. Use Previous/Next to page.'],
    },
  },
  'operations-order': {
    ar: {
      title: 'صفحة الطلب',
      purpose: 'كل بيانات الطلب في صفحة واحدة: العميل، العنوان، الأجهزة، الحالة، الإسناد، الإثباتات، والمحادثة الداخلية.',
      steps: ['راجع بيانات العميل والموعد والأجهزة.', 'غيّر الحالة أو الإسناد من لوحة الإجراءات.', 'استخدم المحادثة الداخلية لتوثيق أي تواصل مع الفريق.'],
      warnings: ['كل تغيير حالة أو إسناد يُسجّل في سجل التدقيق باسمك.', 'إذا ظهرت رسالة أن الطلب تغيّر، حدّث الصفحة وراجع الحالة الحالية قبل إعادة المحاولة.'],
      tips: ['انسخ SO ID بالزر المخصص بدل التحديد اليدوي.'],
      navigation: ['استخدم زر الرجوع في المتصفح للعودة للقائمة، ثم تحقق من الفلاتر المعروضة.', 'الأقسام مرتبة: العميل، الأجهزة، الإسناد، الإثبات، المحادثة؛ مرّر للقسم المطلوب.'],
      mobile: ['الأقسام تظهر متتابعة؛ استخدم زر العودة في المتصفح للرجوع للقائمة.'],
    },
    en: {
      title: 'Order page',
      purpose: 'Everything about an order on one page: customer, address, devices, status, assignment, evidence and internal chat.',
      steps: ['Review customer, appointment and devices.', 'Change status or assignment from the actions panel.', 'Use internal chat to document any team communication.'],
      warnings: ['Every status or assignment change is audited under your name.', 'If the order changed meanwhile, refresh and check its current status before retrying.'],
      tips: ['Copy the SO ID with its copy button instead of selecting text.'],
      navigation: ['Use the browser back button to return to the list, then check the displayed filters.', 'Sections are ordered: customer, devices, assignment, evidence, chat; scroll to what you need.'],
      mobile: ['Sections stack vertically; use the browser back button to return to the list.'],
    },
  },
  'operations-assignments': {
    ar: {
      title: 'تعيين الطلبات',
      purpose: 'مراجعة الطلبات بانتظار التعيين وإسنادها لمدير الفنيين المناسب حسب التغطية والتوفر والحمل.',
      steps: ['راجع الطلب وسبب احتياجه للمراجعة قبل قبول المطابقة أو الإسناد اليدوي.', 'استخدم معاينة التعيين لمراجعة المقترحات قبل التنفيذ.', 'افتح إعدادات التعيين عند الحاجة؛ مطابقة كود الإكسل خيار ضمن طرق التعيين.', 'راجع التغطية لكل مدير فنيين؛ قد يشترك أكثر من مدير في تغطية المدينة نفسها.', 'بعد حفظ الإعدادات ارجع للمراجعة؛ نفّذ التعيين بزر التشغيل عند الحاجة ثم راجع النتيجة.'],
      warnings: ['حفظ الإعدادات ليس تنفيذًا للتعيين؛ راجع حالة التفعيل وطريقة التشغيل قبل الحفظ.', 'راجع حدود السعة والتوفر قبل التنفيذ؛ لا تفترض أن جميع طرق الإسناد تمنع تجاوز السعة.', 'لا تغادر صفحة الإعدادات بتغييرات غير محفوظة.'],
      tips: ['راجع نتائج المعاينة والطلبات التي بقيت للمراجعة؛ الاقتراح لا يعني نجاح الإسناد.'],
      navigation: ['أزرار المعاينة والتشغيل وقبول مطابقات الإكسل أعلى قائمة المراجعة، والإعدادات عبر رابطها.', 'بعد نجاح الإسناد راجع القائمة واختر الطلب التالي.'],
      mobile: ['الإسناد الفردي ممكن من الجوال؛ ضبط الإعدادات ومقارنة النتائج أوضح على الكمبيوتر.'],
    },
    en: {
      title: 'Team assignments',
      purpose: 'Review orders waiting for assignment and assign them to a suitable technician manager by coverage, availability and load.',
      steps: ['Review the order and its review reason before accepting a match or assigning manually.', 'Preview assignment proposals before running assignment.', 'Open assignment settings when needed; Excel-code matching is one assignment option.', 'Review coverage for each technician manager; more than one manager may cover the same city.', 'After saving settings, return to review; run assignment with the run button when needed and check the result.'],
      warnings: ['Saving settings does not run assignment; check the enabled state and execution mode before saving.', 'Review capacity and availability limits before running; do not assume every assignment path prevents exceeding capacity.', 'Do not leave settings with unsaved changes.'],
      tips: ['Review preview results and orders still needing review; a proposal does not prove successful assignment.'],
      navigation: ['Preview, run and Excel-match acceptance controls are above the review list; settings open through their link.', 'After a successful assignment, review the list and choose the next order.'],
      mobile: ['Single assignments work on mobile; settings and result comparisons are clearer on a desktop.'],
    },
  },
  'operations-returns': {
    ar: {
      title: 'المسترجعات',
      purpose: 'معالجة طلبات الاسترجاع في مكان واحد حتى تبقى تغييرات الحالة موثقة.',
      steps: ['ابحث بـ SO ID أو WO ID أو العميل أو الجوال أو المدينة.', 'صفِّ حسب حالة المسترجع (المفتوحة أولًا).', 'بعد المعالجة اضغط "إغلاق الاسترجاع"، أو "إلغاء الاسترجاع" إذا لم يعد مطلوبًا.'],
      warnings: ['الإغلاق والإلغاء يُسجّلان ولا يمكن التراجع عنهما من هذه الشاشة.', 'حالتا الزامل Return Request وReturn Request Accepted لا تثبتان الاستلام من العميل أو الوصول للمستودع؛ تحقق من التنفيذ الفعلي قبل الإغلاق.', 'مهلة الاسترجاع 3 أيام؛ عالج الأقدم أولًا.'],
      tips: ['خدمة العملاء ترى المسترجعات المرتبطة بالعميل لكنها تُعالج هنا.'],
      navigation: ['البحث والفلتر في الأعلى؛ ابدأ دائمًا بـ "المفتوحة".', 'افتح الطلب المرتبط من بطاقة المسترجع لمراجعة تفاصيله.'],
      mobile: ['كل مسترجع يظهر كبطاقة بأزرار الإجراء أسفلها.'],
    },
    en: {
      title: 'Returns',
      purpose: 'Handle returns in one place so status changes stay documented.',
      steps: ['Search by SO ID, WO ID, customer, phone or city.', 'Filter by return status (open first).', 'After handling press "Close return", or "Cancel return" if no longer needed.'],
      warnings: ['Closing and canceling are audited and cannot be undone here.', 'Zamil Return Request and Return Request Accepted do not prove customer pickup or warehouse receipt; verify physical handling before closing.', 'Returns have a 3-day window; handle the oldest first.'],
      tips: ['Customer service sees a customer\'s returns but they are processed here.'],
      navigation: ['Search and filter sit at the top; always start with "Open".', 'Open the linked order from the return card to review details.'],
      mobile: ['Each return is a card with its action buttons underneath.'],
    },
  },
  'operations-teams': {
    ar: {
      title: 'فرق التركيب',
      purpose: 'إدارة فرق التركيب ومديري الفنيين ومناطق التغطية ومتابعة حمل كل فريق.',
      steps: ['افتح الفريق لعرض أعضائه وحمله اليومي.', 'أضف أو عدّل فنيًا وحدد مناطق تغطيته.', 'افتح ملف الفني لمراجعة سجله وطلباته.'],
      warnings: ['تغيير منطقة تغطية فني يغيّر الطلبات التي يمكن إسنادها له.'],
      tips: ['وزّع الحمل قبل نهاية اليوم بناءً على مهام الغد.'],
      navigation: ['المس الفريق لتوسيعه وعرض أعضائه.', 'من بطاقة الفني افتح "ملف الفني" لعرض سجله كاملًا.'],
      mobile: ['بطاقات الفرق قابلة للتوسيع؛ المس الفريق لعرض الأعضاء.'],
    },
    en: {
      title: 'Installation teams',
      purpose: 'Manage installation teams, technician managers and coverage areas, and follow each team\'s load.',
      steps: ['Open a team to see members and daily load.', 'Add or edit a technician and set coverage areas.', 'Open a technician file to review history and orders.'],
      warnings: ['Changing a technician\'s coverage changes which orders can be assigned to them.'],
      tips: ['Balance load before the end of the day based on tomorrow\'s tasks.'],
      navigation: ['Tap a team to expand its members.', 'From a technician card open the technician file for full history.'],
      mobile: ['Team cards expand; tap a team to see its members.'],
    },
  },
  'operations-follow-up': {
    ar: {
      title: 'متابعة الطلبات',
      purpose: 'الطلبات غير المنتهية التي فات تاريخها أو تحتاج دعمًا أو تنتظر إغلاق الزامل.',
      steps: ['ابدأ بالأقدم تاريخًا.', 'اقرأ "سبب المتابعة" لكل طلب.', 'تواصل مع مدير الفنيين، ثم حدّث الحالة أو أعد الجدولة.'],
      warnings: ['الطلب يبقى هنا حتى يُغلق أو يُعاد جدولته؛ تجاهله يرفع مخاطر SLA.'],
      tips: ['الطلبات بانتظار رمز OTP تُتابع أيضًا من "مراقبة الإغلاق".'],
      navigation: ['القائمة مرتبة حسب الإلحاح؛ اعمل من الأعلى للأسفل.', 'افتح الطلب، عالجه، ثم ارجع للقائمة لتجده اختفى.'],
      mobile: ['البطاقات مرتبة حسب الإلحاح؛ المس الطلب لفتح تفاصيله.'],
    },
    en: {
      title: 'Follow-up jobs',
      purpose: 'Unfinished orders that are past their date, need support, or wait for Zamil closure.',
      steps: ['Start with the oldest date.', 'Read the "follow-up reason" of each order.', 'Contact the regional manager, then update status or reschedule.'],
      warnings: ['An order stays here until closed or rescheduled; ignoring it raises SLA risk.'],
      tips: ['Orders waiting for OTP are also tracked in the closure monitor.'],
      navigation: ['The list is sorted by urgency; work top to bottom.', 'Open the order, handle it, then go back; it disappears from the list.'],
      mobile: ['Cards are sorted by urgency; tap an order to open it.'],
    },
  },
  'field-guide': {
    ar: {
      title: 'دليل الفني',
      purpose: 'نشر لائحة الخصومات ودليل استخدام التطبيق والتعامل مع العملاء، ومتابعة موافقة كل فني على النسخة الحالية.',
      steps: ['اضغط "نسخة جديدة" لتبدأ من النسخة الحالية، أو "استيراد ملف JSON" لتحميل دليل جاهز.', 'عدّل العنوان والأقسام؛ العربي مطلوب والإنجليزي والأردو اختياريان.', 'اكتب ملاحظة التغيير ليعرف الفني ما الذي تغيّر.', 'اضغط "نشر النسخة" وأكّد.', 'افتح "الموافقات" في سجل النسخ لترى من وافق ومن لم يوافق بعد.'],
      warnings: ['النسخة المنشورة لا تُعدّل ولا تُحذف؛ أي تصحيح يكون بنسخة جديدة.', 'إذا نشر شخص آخر نسخة أثناء تحريرك يُرفض النشر؛ حدّث الصفحة وراجع ثم انشر.'],
      tips: ['الفنيون الذين لم يوافقوا يظهرون أولًا في قائمة الموافقات.'],
      navigation: ['النسخة الحالية في الأعلى، ثم سجل النسخ من الأحدث للأقدم.'],
      mobile: ['الفني يقرأ الدليل ويوافق عليه من قسم "شروط التركيب" في تطبيق الفني.'],
    },
    en: {
      title: 'Technician field guide',
      purpose: 'Publish the deduction rules, the app guide and customer conduct, and track each technician\'s acceptance of the current version.',
      steps: ['Press "New version" to start from the current version, or "Import JSON file" to load a prepared guide.', 'Edit the title and sections; Arabic is required, English and Urdu are optional.', 'Write a change note so technicians know what changed.', 'Press "Publish version" and confirm.', 'Open "Acceptances" in the version history to see who has and has not accepted.'],
      warnings: ['A published version cannot be edited or deleted; corrections need a new version.', 'If someone else publishes while you edit, your publish is rejected; refresh, review and publish again.'],
      tips: ['Technicians who have not accepted are listed first.'],
      navigation: ['The current version is at the top, then the history from newest to oldest.'],
      mobile: ['Technicians read and accept the guide under "Installation terms" in the technician app.'],
    },
  },
  'closure-monitor': {
    ar: {
      title: 'مراقبة الإغلاق',
      purpose: 'الطلبات التي تنتظر رمز OTP من العميل. "المطابقة" تقرأ حالة الزامل الحية وتصحح RentIT دون إرسال أي شيء للزامل.',
      steps: ['راجع الطلبات المعلّمة "ينتظر أكثر من" المدة المحددة أولًا.', 'اضغط "مطابقة مع الزامل" للطلب.', 'اقرأ النتيجة: أُغلق محليًا، أو أُعيد للفني، أو أُلغي طلب الرمز.', 'إذا كان الطلب ملغى لدى الزامل، ألغه في RentIT عبر مسار الإلغاء.'],
      warnings: ['المطابقة لا تغلق الطلب في الزامل؛ الإغلاق الفعلي يحتاج رمز العميل من الفني.'],
      tips: ['إذا بقي الطلب "مطابق للزامل" تابع مباشرة مع الفني والعميل.'],
      navigation: ['الطلبات المتأخرة تظهر أولًا بعلامة واضحة.', '"تحديث" يعيد قراءة القائمة بعد المطابقة.'],
      mobile: ['كل طلب يظهر كبطاقة مع زر المطابقة؛ انتظر رسالة النتيجة قبل الانتقال.'],
    },
    en: {
      title: 'Closure monitor',
      purpose: 'Orders waiting for the customer OTP. "Reconcile" reads live Zamil status and corrects RentIT without sending anything to Zamil.',
      steps: ['Review orders flagged as waiting longer than the threshold first.', 'Press "Reconcile with Zamil" on the order.', 'Read the result: closed locally, reopened for the technician, or OTP request canceled.', 'If Zamil canceled the order, cancel it in RentIT via the cancellation flow.'],
      warnings: ['Reconcile never closes the order in Zamil; actual closure needs the customer code from the technician.'],
      tips: ['If the order is still "in sync with Zamil", follow up directly with the technician and customer.'],
      navigation: ['Stale orders appear first with a clear mark.', '"Refresh" reloads the list after reconciling.'],
      mobile: ['Each order is a card with its reconcile button; wait for the result before moving on.'],
    },
  },
  'excel-sync': {
    ar: {
      title: 'مزامنة الإكسل',
      purpose: 'رفع ملف الطلبات، مراجعة جودة البيانات في المعاينة، ثم استيراد الصفوف الصالحة فقط.',
      steps: ['اختر مصدر الطلب (الزامل، يدوي، أو شركة أخرى مع اسمها).', 'ارفع ملف .xlsx أو .xlsm.', 'راجع المعاينة: الصفوف الصالحة، التي تحتاج مراجعة، والتعيينات.', 'اضغط "استيراد المعاينة" وانتظر حتى تنتهي كل الدفعات.'],
      warnings: ['اختيار مصدر خاطئ يُحفظ على كل طلب مستورد.', 'الصفوف التي تحتاج مراجعة تُتجاوز ولا تُستورد؛ صحّحها في الملف وأعد الرفع.', 'لا تغلق الصفحة أثناء الاستيراد على دفعات.'],
      tips: ['ارفع آخر نسخة من ملف الزامل دائمًا؛ إعادة رفع نفس الطلبات تحدّثها ولا تكررها.'],
      navigation: ['المراحل ظاهرة بالترتيب: الرفع ← المراجعة ← المزامنة؛ لا تنتقل للتالية قبل اكتمال السابقة.', '"اختيار ملف آخر" يعيدك لمرحلة الرفع دون إعادة تحميل الصفحة.'],
      mobile: ['يمكن اختيار الملف من تطبيق الملفات في الجوال، لكن راجع المعاينة على الكمبيوتر إن كانت كبيرة.'],
    },
    en: {
      title: 'Excel sync',
      purpose: 'Upload the orders file, review data quality in the preview, then import only valid rows.',
      steps: ['Pick the order source (Zamil, manual, or another company with its name).', 'Upload an .xlsx or .xlsm file.', 'Review the preview: valid rows, rows needing review, and assignments.', 'Press "Import preview" and wait until every batch finishes.'],
      warnings: ['A wrong source is saved on every imported order.', 'Rows needing review are skipped; fix them in the file and upload again.', 'Do not close the page during a batched import.'],
      tips: ['Always upload the latest Zamil file; re-uploading the same orders updates them without duplicates.'],
      navigation: ['Stages show in order: upload → review → sync; finish each before the next.', '"Choose another file" returns to upload without reloading.'],
      mobile: ['You can pick the file from your phone\'s Files app, but review large previews on a desktop.'],
    },
  },
  'end-of-day': {
    ar: {
      title: 'تقرير نهاية اليوم',
      purpose: 'مراجعة يوم التشغيل والمخاطر ثم تصدير تقرير PDF أو Excel، وحفظ لقطة أرشيف ثابتة.',
      steps: ['اختر تاريخ التشغيل واضغط "تحميل التاريخ".', 'راجع "نقاط يجب مراجعتها قبل الإقفال".', 'راجع إغلاق الفنيين وحمل المدن وتوزيع الحالات.', 'صدّر التقرير، ثم اضغط "حفظ لقطة تقرير نهاية اليوم".'],
      warnings: ['حفظ اللقطة لا يغيّر حالات الطلبات ولا ينقل تاريخ التشغيل.', 'عالج الطلبات غير المسندة والمسترجعات المفتوحة قبل الإقفال لتكون الأرقام صحيحة.'],
      tips: ['يمكنك اختيار أي تاريخ سابق لإعادة بناء تقريره.'],
      navigation: ['"العودة إلى اللوحة" يرجعك للوحة العمليات.', 'اللقطات المحفوظة أسفل الصفحة؛ اختر تاريخًا لعرض لقطاته.'],
      mobile: ['الجداول عريضة؛ استخدم الوضع الأفقي أو صدّر PDF واعرضه.'],
    },
    en: {
      title: 'End-of-day report',
      purpose: 'Review the operational day and its risks, export PDF or Excel, and save a fixed archive snapshot.',
      steps: ['Choose the operational date and press "Load date".', 'Review "Points to check before closing".', 'Review technician closure, city load and status distribution.', 'Export the report, then press "Save end-of-day snapshot".'],
      warnings: ['Saving a snapshot does not change order statuses or move the operational date.', 'Handle unassigned orders and open returns before closing so numbers are correct.'],
      tips: ['You can pick any past date to rebuild its report.'],
      navigation: ['"Back to board" returns to the operations dashboard.', 'Saved snapshots are at the bottom; pick a date to see them.'],
      mobile: ['Tables are wide; use landscape or export to PDF and view it.'],
    },
  },
  'internal-tasks': {
    ar: {
      title: 'مهام اليوم والأسبوع',
      purpose: 'قائمة مهام محدودة بمرشحات تُنفذ على الخادم حسب التاريخ والمدينة والعميل.',
      steps: ['حدد تاريخ المهام أو النطاق من/إلى.', 'صفِّ حسب المدينة أو العميل.', 'صدّر القائمة إكسل أو PDF عند الحاجة.'],
      warnings: ['القائمة مقسمة على صفحات؛ استخدم "التالي" لرؤية الباقي قبل الحكم على العدد.'],
      tips: ['استخدمها للتحضير لمهام الغد قبل نهاية اليوم.'],
      navigation: ['المرشحات أعلى القائمة، والتصدير بجانبها.', '"التالي" و"السابق" للتنقل بين صفحات النتائج.'],
      mobile: ['المرشحات أعلى الشاشة؛ مرّر للأسفل للقائمة.'],
    },
    en: {
      title: 'Daily and weekly tasks',
      purpose: 'A bounded task list with server-side filters by date, city and customer.',
      steps: ['Set a task date or a from/to range.', 'Filter by city or customer.', 'Export to Excel or PDF when needed.'],
      warnings: ['The list is paged; use "Next" before judging the total.'],
      tips: ['Use it to prepare tomorrow\'s tasks before the day ends.'],
      navigation: ['Filters sit above the list with export beside them.', '"Next" and "Previous" page through results.'],
      mobile: ['Filters sit at the top; scroll down for the list.'],
    },
  },
  'customer-file-page': {
    ar: {
      title: 'ملف العميل',
      purpose: 'كل طلبات العميل وشكاواه وسجل التواصل معه في صفحة واحدة.',
      steps: ['راجع الطلبات السابقة وحالاتها.', 'راجع الشكاوى المرتبطة والمتابعات المفتوحة.', 'ابدأ تواصلًا أو شكوى جديدة من الإجراءات السريعة.'],
      warnings: ['بيانات العميل سرية؛ لا تصوّر الشاشة أو تشاركها خارج العمل.'],
      tips: ['الرابط مبني على رقم الجوال؛ تأكد من الرقم قبل مشاركة الرابط مع زميل.'],
      navigation: ['ابدأ من ملخص العميل أعلى الصفحة ثم مرّر للطلبات والشكاوى.', 'افتح أي طلب من القائمة ثم ارجع بزر الرجوع.'],
      mobile: ['الأقسام تظهر بالترتيب؛ أزرار الاتصال تعمل مباشرة من الجوال.'],
    },
    en: {
      title: 'Customer file',
      purpose: 'Every order, complaint and contact for a customer on one page.',
      steps: ['Review past orders and their statuses.', 'Review linked complaints and open follow-ups.', 'Start a contact or a new complaint from quick actions.'],
      warnings: ['Customer data is confidential; do not screenshot or share it outside work.'],
      tips: ['The link is built from the phone number; confirm it before sharing with a colleague.'],
      navigation: ['Start at the customer summary, then scroll to orders and complaints.', 'Open any order from the list and come back with the back button.'],
      mobile: ['Sections stack in order; call buttons work directly from your phone.'],
    },
  },
  'technician-file-page': {
    ar: {
      title: 'ملف الفني',
      purpose: 'بيانات الفني ومناطق تغطيته وطلباته وأداؤه.',
      steps: ['راجع مناطق التغطية والتوفر.', 'راجع الطلبات المفتوحة والمكتملة.', 'استخدم الملف قبل قرارات الإسناد أو إعادة التوزيع.'],
      warnings: ['بيانات الأداء للمتابعة التشغيلية وليست تقييمًا نهائيًا.'],
      tips: ['قارن الحمل الحالي بالسعة اليومية قبل إسناد طلبات إضافية.'],
      navigation: ['التغطية والتوفر في الأعلى، والطلبات أسفلها.', 'افتح أي طلب ثم ارجع للملف بزر الرجوع.'],
      mobile: ['الصفحة مناسبة للعرض السريع على الجوال.'],
    },
    en: {
      title: 'Technician file',
      purpose: 'A technician\'s details, coverage, orders and performance.',
      steps: ['Review coverage and availability.', 'Review open and completed orders.', 'Use the file before assignment or redistribution decisions.'],
      warnings: ['Performance data is for operational follow-up, not a final evaluation.'],
      tips: ['Compare current load with daily capacity before assigning more.'],
      navigation: ['Coverage and availability are on top, orders below.', 'Open an order and return with the back button.'],
      mobile: ['The page suits quick checks on mobile.'],
    },
  },
  'cs-follow-up': {
    ar: {
      title: 'متابعة اليوم',
      purpose: 'قائمة عمل حقيقية مبنية على المواعيد ونتائج التواصل المسجلة، مرتبة حسب أقرب موعد.',
      steps: ['اختر "متابعاتي" أو "فريق خدمة العملاء".', 'ابدأ بالمتأخرة ثم اليوم ثم الغد.', 'اضغط "بدء التواصل"، اتصل أو افتح واتساب.', 'سجّل النتيجة (تم الرد، لم يرد، تم التأكيد...) وأنشئ متابعة تالية إن لزم، ثم احفظ.'],
      warnings: ['فتح الاتصال أو واتساب ليس نتيجة مسجلة؛ المتابعة لا تُغلق إلا بحفظ النتيجة.', 'إذا ظهرت رسالة "تم تعديل المتابعة من مستخدم آخر" أغلق النافذة وحدّث القائمة.'],
      tips: ['المتابعة التالية تحتاج موعدًا مستقبليًا وسببًا واضحًا.', 'المؤشرات أعلى الصفحة توزيع للمتابعات المفتوحة وليست تقييمًا لرضا العملاء.'],
      navigation: ['بدّل بين "متابعاتي" و"فريق خدمة العملاء" من أعلى القائمة.', 'بطاقات المؤشرات (متأخرة، اليوم، غدًا) تعمل كفلاتر سريعة.'],
      mobile: ['بعد المكالمة ارجع للمتصفح مباشرة واحفظ النتيجة قبل الانتقال لعميل آخر.'],
    },
    en: {
      title: 'Today follow-up',
      purpose: 'A real work queue built from appointments and recorded outcomes, sorted by the nearest due time.',
      steps: ['Choose "My follow-ups" or "Team".', 'Handle overdue, then today, then tomorrow.', 'Press "Start contact", call or open WhatsApp.', 'Record the outcome (answered, no answer, confirmed…), add a next follow-up if needed, then save.'],
      warnings: ['Opening a call or WhatsApp is not a recorded outcome; the follow-up closes only when you save.', 'If you see "updated by another user", close the dialog and refresh the list.'],
      tips: ['A next follow-up needs a future time and a clear reason.', 'The indicators show distribution of open follow-ups, not customer satisfaction.'],
      navigation: ['Switch between "Mine" and "Team" at the top.', 'Indicator cards (overdue, today, tomorrow) work as quick filters.'],
      mobile: ['After the call, return to the browser and save the outcome before moving to another customer.'],
    },
  },
  'cs-zamil': {
    ar: {
      title: 'متابعة عملاء زامل',
      purpose: 'طلبات زامل التي تحتاج تواصلًا أو تأكيد موعد أو متابعة نتيجة.',
      steps: ['ابحث بـ SO ID أو الجوال أو اسم العميل.', 'أكّد الموعد مع العميل وسجّل النتيجة.', 'عند طلب إعادة جدولة سجّلها كنتيجة ليصل الطلب للتشغيل.'],
      warnings: ['لا تعد العميل بموعد قبل التأكد من توفر الفريق في منطقته.'],
      tips: ['تأكيد الموعد مسبقًا يقلل الزيارات الفاشلة وطلبات OTP المعلّقة.'],
      navigation: ['البحث يصفّي القائمة فورًا؛ "مسح البحث" يعيدها كاملة.', 'من البطاقة افتح ملف العميل لرؤية سجله قبل الاتصال.'],
      mobile: ['البحث أعلى القائمة؛ المس البطاقة لبدء التواصل.'],
    },
    en: {
      title: 'Zamil follow-up',
      purpose: 'Zamil orders needing contact, appointment confirmation or outcome follow-up.',
      steps: ['Search by SO ID, phone or customer name.', 'Confirm the appointment and record the outcome.', 'For a reschedule request, record it as the outcome so operations sees it.'],
      warnings: ['Do not promise a time before checking team availability in the area.'],
      tips: ['Confirming ahead reduces failed visits and stuck OTP requests.'],
      navigation: ['Search filters instantly; "Clear search" restores the list.', 'From a card, open the customer file to check history before calling.'],
      mobile: ['Search sits at the top; tap a card to start contact.'],
    },
  },
  'cs-schools': {
    ar: {
      title: 'تنسيق المدارس',
      purpose: 'متابعات المدارس ومواعيد التنسيق المرتبطة بمشروع المدارس، وصور وشكاوى المدارس.',
      steps: ['ابحث باسم المدرسة أو جهة الاتصال.', 'نسّق الموعد مع المدرسة وسجّل النتيجة.', 'راجع شكاوى وصور المدرسة وتابع حالتها (قيد المتابعة، مسندة للفني، مغلقة).'],
      warnings: ['جهات الاتصال (المهندس، المشرف، الحارس) تختلف؛ تأكد من الشخص المسؤول عن فتح الموقع.'],
      tips: ['سجّل اسم الشخص الذي تم التواصل معه في كل نتيجة.'],
      navigation: ['ابحث باسم المدرسة للوصول السريع.', 'من بطاقة المدرسة افتح الشكاوى والصور المرتبطة بها.'],
      mobile: ['يمكن فتح موقع المدرسة على الخريطة والاتصال مباشرة من الجوال.'],
    },
    en: {
      title: 'School coordination',
      purpose: 'School follow-ups and coordination appointments for the school project, plus school photos and complaints.',
      steps: ['Search by school name or contact.', 'Coordinate the visit with the school and record the outcome.', 'Review school complaints and photos and follow their status (in progress, assigned, closed).'],
      warnings: ['Contacts (engineer, supervisor, guard) differ; confirm who opens the site.'],
      tips: ['Record the name of the person you spoke to in every outcome.'],
      navigation: ['Search by school name for quick access.', 'From a school card, open its complaints and photos.'],
      mobile: ['Open the school location on the map and call directly from your phone.'],
    },
  },
  'cs-customer-file': {
    ar: {
      title: 'البحث عن العميل',
      purpose: 'ابدأ برقم الجوال: ملف العميل وطلباته السابقة يصبحان سياق العمل لأي شكوى أو طلب جديد.',
      steps: ['أدخل رقم الجوال.', 'إذا وُجد ملف: راجع الطلبات واختر الإجراء التالي (شكوى، طلب يدوي، متابعة).', 'إذا لم يوجد: سيتم إنشاء ملف جديد من البيانات التي تدخلها.'],
      warnings: ['تأكد من رقم الجوال؛ رقم خاطئ ينشئ ملفًا مكررًا لعميل موجود.'],
      tips: ['اضغط "فتح ملف العميل الكامل" لرؤية كل السجل.'],
      navigation: ['الخطوات مرقمة أعلى الصفحة: البحث ← الشكوى ← الطلب اليدوي ← المتابعة.', 'بعد البحث اختر الإجراء التالي من الأزرار دون الرجوع للقائمة.'],
      mobile: ['لوحة المفاتيح الرقمية تظهر تلقائيًا في حقل الجوال.'],
    },
    en: {
      title: 'Customer lookup',
      purpose: 'Start with the phone number: the customer file and past orders become the context for any complaint or new order.',
      steps: ['Enter the phone number.', 'If a file exists: review orders and choose the next action (complaint, manual order, follow-up).', 'If not: a new file is created from what you enter.'],
      warnings: ['Check the number; a wrong one creates a duplicate file for an existing customer.'],
      tips: ['Press "Open full customer file" to see the full history.'],
      navigation: ['Steps are numbered at the top: search → complaint → manual order → follow-up.', 'After searching, pick the next action from the buttons without going back to the menu.'],
      mobile: ['The numeric keypad appears automatically in the phone field.'],
    },
  },
  'cs-complaints': {
    ar: {
      title: 'صندوق الشكاوى',
      purpose: 'كل الشكاوى بأولوية للمتأخرة والحرجة، مع إدارة مسار كل شكوى.',
      steps: ['صفِّ حسب المرحلة ودرجة الاستعجال وموعد المتابعة.', 'افتح الشكوى وراجع العميل والطلب المرتبط والمسؤول الحالي.', 'اكتب "ملاحظة الإجراء" ثم نفّذ الإجراء (إحالة، إسناد لمدير إقليمي، إغلاق).'],
      warnings: ['الملاحظة إلزامية لحفظ سبب التغيير في سجل التدقيق.', 'إغلاق الشكوى دون توضيح للعميل يعيدها غالبًا كشكوى جديدة.'],
      tips: ['ابدأ بفلتر "متأخرة" ثم "عاجلة وحرجة".'],
      navigation: ['الفلاتر في الأعلى و"مسح الفلاتر" يعيد القائمة كاملة.', '"تسجيل شكوى جديدة" يفتح نموذج الشكوى مباشرة.'],
      mobile: ['الفلاتر في الأعلى؛ افتح الشكوى لإدارة مسارها من أسفل البطاقة.'],
    },
    en: {
      title: 'Complaints queue',
      purpose: 'All complaints with priority to overdue and critical ones, plus routing for each.',
      steps: ['Filter by stage, urgency and follow-up date.', 'Open a complaint and review customer, linked order and current owner.', 'Write the "action note", then run the action (route, assign to regional manager, close).'],
      warnings: ['The note is required to keep the reason in the audit log.', 'Closing without clarifying with the customer usually brings it back as a new complaint.'],
      tips: ['Start with "Overdue", then "Urgent and critical".'],
      navigation: ['Filters are on top; "Clear filters" restores the full list.', '"New complaint" opens the complaint form directly.'],
      mobile: ['Filters sit at the top; open a complaint to route it from the bottom of its card.'],
    },
  },
  'cs-new-complaint': {
    ar: {
      title: 'تسجيل شكوى جديدة',
      purpose: 'تسجيل شكوى مرتبطة بعميل وطلب واضح.',
      steps: ['ابحث عن العميل بالجوال.', 'اختر الطلب المرتبط بالشكوى.', 'حدد النوع والقناة ودرجة الاستعجال والإجراء المطلوب.', 'اكتب التفاصيل بوضوح ثم "إنشاء شكوى مرتبطة".'],
      warnings: ['إذا كان للعميل طلبات سابقة يجب ربط الشكوى بطلب محدد.', 'استخدم "حرج" فقط للحالات التي تحتاج تدخلًا فوريًا.'],
      tips: ['اكتب ما قاله العميل وما تم الاتفاق عليه، وليس رأيك الشخصي.'],
      navigation: ['النموذج يسير من الأعلى للأسفل: العميل ← الطلب ← التفاصيل.', 'بعد الإنشاء تجد الشكوى في "الشكاوى" بالقائمة.'],
      mobile: ['القوائم المنسدلة تفتح بأسلوب الجوال؛ راجع الملخص قبل الإنشاء.'],
    },
    en: {
      title: 'New complaint',
      purpose: 'Record a complaint linked to a customer and a specific order.',
      steps: ['Find the customer by phone.', 'Choose the linked order.', 'Set type, channel, urgency and requested action.', 'Write clear details, then "Create linked complaint".'],
      warnings: ['If the customer has past orders, link the complaint to a specific one.', 'Use "Critical" only for cases needing immediate action.'],
      tips: ['Write what the customer said and what was agreed, not personal opinion.'],
      navigation: ['The form runs top to bottom: customer → order → details.', 'After creating, find it under "Complaints" in the menu.'],
      mobile: ['Dropdowns open in mobile style; review the summary before creating.'],
    },
  },
  'cs-new-order': {
    ar: {
      title: 'طلب يدوي جديد',
      purpose: 'إنشاء طلب تركيب أو توصيل جديد من خدمة العملاء.',
      steps: ['ابحث عن العميل بالجوال أو أنشئ ملفًا جديدًا.', 'حدد نوع الطلب والقناة والمصدر والمدينة والعنوان.', 'أضف الأجهزة والكميات من القائمة المعتمدة.', 'اختر التاريخ المقترح واكتب ملاحظات الدخول والوقت المتفق عليه، ثم "إنشاء طلب".'],
      warnings: ['لا تنشئ طلبًا يدويًا لطلب موجود في ملف الزامل؛ سيظهر مكررًا.', 'إذا ظهر "لا يوجد فني يغطي هذه المدينة" أبلغ مدير العمليات قبل وعد العميل.'],
      tips: ['الطلبات الداخلية تُغلق مباشرة في RentIT دون رمز OTP.'],
      navigation: ['النموذج يسير من الأعلى للأسفل: العميل ← الطلب ← الأجهزة ← الموعد.', 'بعد الإنشاء تجد الطلب في "طلبات خدمة العملاء".'],
      mobile: ['أضف كل جهاز بزر "إضافة جهاز"؛ مرّر للتأكد من القائمة كاملة قبل الإنشاء.'],
    },
    en: {
      title: 'New manual order',
      purpose: 'Create a new installation or delivery order from customer service.',
      steps: ['Find the customer by phone or create a new file.', 'Set order type, channel, source, city and address.', 'Add devices and quantities from the approved list.', 'Pick the proposed date, write access notes and agreed time, then "Create order".'],
      warnings: ['Do not create a manual order for one already in the Zamil file; it will duplicate.', 'If "no technician covers this city" appears, tell operations before promising the customer.'],
      tips: ['Internal orders close directly in RentIT without an OTP.'],
      navigation: ['The form runs top to bottom: customer → order → devices → date.', 'After creating, find it under "Customer service orders".'],
      mobile: ['Add each device with "Add device"; scroll to check the full list before creating.'],
    },
  },
  'cs-orders': {
    ar: {
      title: 'طلبات خدمة العملاء',
      purpose: 'قائمة الطلبات التي أُنشئت يدويًا من خدمة العملاء ومتابعة حالتها.',
      steps: ['ابحث برقم الطلب أو الجوال.', 'صفِّ حسب الحالة والتاريخ.', 'افتح الطلب لمتابعة الإسناد والتنفيذ.'],
      warnings: ['تغيير حالة الطلب التشغيلية مسؤولية التشغيل؛ تواصل معهم بدل التعديل المباشر.'],
      tips: ['صدّر القائمة لمشاركتها في الاجتماعات اليومية.'],
      navigation: ['البحث والفلاتر أعلى القائمة، والصفحات أسفلها.', 'افتح الطلب ثم ارجع بزر الرجوع وراجع موضع القائمة والفلاتر.'],
      mobile: ['الطلبات تظهر كبطاقات؛ المس البطاقة لفتح التفاصيل.'],
    },
    en: {
      title: 'Customer service orders',
      purpose: 'Orders created manually by customer service and their status.',
      steps: ['Search by order number or phone.', 'Filter by status and date.', 'Open an order to follow assignment and execution.'],
      warnings: ['Operational status changes belong to operations; contact them instead of editing directly.'],
      tips: ['Export the list to share in daily meetings.'],
      navigation: ['Search and filters are on top, paging at the bottom.', 'Open an order, then go back and check the list position and filters.'],
      mobile: ['Orders show as cards; tap one to open details.'],
    },
  },
  'cs-returns': {
    ar: {
      title: 'مسترجعات العميل',
      purpose: 'عرض المسترجعات المرتبطة بالعميل. المعالجة نفسها تتم من منضدة المسترجعات في التشغيل.',
      steps: ['ابحث عن العميل بالجوال.', 'راجع المسترجع المفتوح والطلب المرتبط.', 'اضغط "فتح منضدة المسترجعات" أو أبلغ التشغيل لمعالجته.'],
      warnings: ['لا تعد العميل بموعد استرجاع قبل تأكيده من التشغيل.'],
      tips: ['سجّل نتيجة تواصلك مع العميل حول الاسترجاع في المتابعة.'],
      navigation: ['ابحث بالجوال أولًا لعرض مسترجعات العميل.', '"فتح منضدة المسترجعات" ينقلك لصفحة المعالجة في التشغيل (إن كانت لديك صلاحية).'],
      mobile: ['يمكن الاتصال بالعميل من الملف مباشرة.'],
    },
    en: {
      title: 'Customer returns',
      purpose: 'See returns linked to a customer. Processing happens in the operations returns desk.',
      steps: ['Find the customer by phone.', 'Review the open return and linked order.', 'Press "Open returns desk" or notify operations.'],
      warnings: ['Do not promise a pickup time before operations confirms it.'],
      tips: ['Record your return-related contact outcome in follow-up.'],
      navigation: ['Search by phone first to show the customer\'s returns.', '"Open returns desk" takes you to processing in operations (if you have access).'],
      mobile: ['Call the customer directly from the file.'],
    },
  },
  'cs-interactions': {
    ar: {
      title: 'سجل التواصل',
      purpose: 'سجل غير قابل للتعديل لكل نتائج التواصل المحفوظة فعليًا.',
      steps: ['مرّر لعرض أحدث النتائج.', 'اضغط "تحميل المزيد" للسجلات الأقدم.', 'استخدم "تحديث" لرؤية نتائج زملائك الجديدة.'],
      warnings: ['لا يمكن تعديل أو حذف نتيجة بعد حفظها؛ راجعها قبل الحفظ.'],
      tips: ['ارجع لهذا السجل قبل الاتصال بعميل تواصل معه زميلك اليوم.'],
      navigation: ['الأحدث في الأعلى؛ "تحميل المزيد" في آخر القائمة.', '"تحديث" في الأعلى لجلب النتائج الجديدة.'],
      mobile: ['السجل بعمود واحد مناسب للقراءة على الجوال.'],
    },
    en: {
      title: 'Communication log',
      purpose: 'An immutable log of every saved contact outcome.',
      steps: ['Scroll for the latest outcomes.', 'Press "Load more" for older records.', 'Press "Refresh" for colleagues\' new outcomes.'],
      warnings: ['An outcome cannot be edited or deleted after saving; review before saving.'],
      tips: ['Check the log before calling a customer a colleague already contacted today.'],
      navigation: ['Newest on top; "Load more" at the end.', '"Refresh" at the top fetches new outcomes.'],
      mobile: ['A single column, easy to read on mobile.'],
    },
  },
  'tech-home': {
    ar: {
      title: 'لوحة التشغيل والمهام',
      purpose: 'الطلبات المسندة لك أو لفريقك فقط، مع فصل واضح بين مهام اليوم والغد والأسبوع.',
      steps: ['حدّث حالة توفرك (متاح / مشغول).', 'انتقل إلى مهام اليوم أو الغد أو الأسبوع من القائمة؛ وفي مهام اليوم يمكنك اختيار تاريخ محدد.', 'اضغط بطاقة الطلب لفتح التفاصيل: الخريطة، الاتصال، واتساب.', 'أكّد "استلام الطلب من المستودع" قبل التحرك، ثم "في الطريق".', 'مدير الفنيين: من "توزيع على الفني الميداني" أبقِ الطلب عندك أو أسنده لفني من فريقك.'],
      warnings: ['تغيير إسناد طلب لفني آخر يحتاج تأكيدًا ويظهر فورًا عنده.', '"طلب إعادة جدولة" يصل للتشغيل؛ لا تتفق مع العميل على موعد جديد دون تسجيله.'],
      tips: ['البحث الشامل يشمل الطلبات المكتملة ولا يفتح الطلب تلقائيًا.', 'صدّر جدول المهام أو "إكسل المستودع" لتجهيز البضاعة.'],
      navigation: ['انتقل بين لوحة التشغيل ومهام اليوم والغد والأسبوع من القائمة الجانبية أو الشريط السفلي.', 'البحث الشامل أعلى الصفحة يصل لأي طلب مسند حتى المكتمل.'],
      mobile: ['الشريط السفلي ينقلك بين الأقسام بلمسة.', 'تفاصيل الطلب تفتح فوق القائمة؛ "العودة للمهام" يغلقها.'],
    },
    en: {
      title: 'Operations board and tasks',
      purpose: 'Only orders assigned to you or your team, clearly split into today, tomorrow and week.',
      steps: ['Update your availability (available / busy).', 'Open Today, Tomorrow or Week from navigation; select a specific date at the top of Today.', 'Tap an order card to open details: map, call, WhatsApp.', 'Confirm "warehouse pickup" before leaving, then "On the way".', 'Team managers: under "Assign to field technician", keep the order or give it to a team technician.'],
      warnings: ['Reassigning to another technician needs confirmation and shows on their side immediately.', '"Request reschedule" goes to operations; do not agree a new time with the customer without recording it.'],
      tips: ['Global search includes completed orders and does not open the order automatically.', 'Export the task table or the "warehouse Excel" to prepare stock.'],
      navigation: ['Switch between the operations board, Today, Tomorrow and Week using the sidebar or bottom navigation.', 'Global search at the top reaches any assigned order, even completed.'],
      mobile: ['The bottom bar switches sections with one tap.', 'Order details open over the list; "Back to tasks" closes them.'],
    },
  },
  'tech-order': {
    ar: {
      title: 'تفاصيل الطلب',
      purpose: 'كل تفاصيل الطلب المسند: العميل، العنوان والرمز الوصفي، الأجهزة، الموعد، الإثبات، وطريقة الإغلاق.',
      steps: ['راجع العنوان وافتح الخريطة.', 'اتصل بالعميل قبل الوصول لتأكيد الموعد.', 'نفّذ العمل وارفع صور الإثبات عند الحاجة.', 'أغلق الطلب من مركز الإغلاق.'],
      warnings: ['إذا ظهرت رسالة "الطلب غير متاح" فقد أعيد إسناده؛ ارجع للقائمة.'],
      tips: ['شارك ملخص الطلب عبر واتساب مع فني فريقك بدل تصوير الشاشة.'],
      navigation: ['"العودة للمهام" يرجعك للقائمة.', '"كافة التفاصيل" يفتح الطلب في صفحة كاملة.'],
      mobile: ['أزرار الخريطة والاتصال وواتساب تفتح تطبيقات الجوال؛ ارجع للتطبيق بعدها لإكمال العمل.'],
    },
    en: {
      title: 'Order details',
      purpose: 'Everything about the assigned order: customer, address and short code, devices, appointment, evidence and closure method.',
      steps: ['Check the address and open the map.', 'Call the customer before arriving to confirm.', 'Do the work and upload evidence photos when needed.', 'Close the order from the closure center.'],
      warnings: ['"Order not available" means it was reassigned; return to the list.'],
      tips: ['Share the order summary on WhatsApp with your team technician instead of screenshots.'],
      navigation: ['"Back to tasks" returns to the list.', '"All details" opens the order on a full page.'],
      mobile: ['Map, call and WhatsApp open phone apps; come back afterwards to finish the job.'],
    },
  },
  'tech-closure': {
    ar: {
      title: 'مركز الإغلاق',
      purpose: 'كل طلبات اليوم الجاهزة للإغلاق وكل طلب ينتظر رمز العميل في مكان واحد.',
      steps: ['طلب الزامل: بعد انتهاء التركيب اضغط "طلب OTP"، فيتحول أمر العمل في الزامل إلى "تم التركيب" ويُرسل رمز للعميل.', 'اطلب الرمز من العميل (4 إلى 8 أرقام) وأدخله ثم "تحقق وأغلق المهمة".', 'الطلب الداخلي: اضغط "إغلاق مباشر" وأكّد؛ لا يحتاج رمزًا.', 'صور الإثبات اختيارية ويمكن رفعها من كاميرا الجوال.'],
      warnings: ['لا تطلب OTP قبل انتهاء العمل فعليًا؛ الطلب يتحول في الزامل إلى "تم التركيب" فورًا.', 'إذا ظهرت رسالة "تم تحديث الطلب" تحقق من حالته قبل إعادة المحاولة؛ لا تكرر الطلب.'],
      tips: ['الطلبات "بانتظار رمز العميل" تبقى ظاهرة هنا حتى تُدخل الرمز.', 'الأرقام العربية في الرمز تُقبل وتتحول تلقائيًا.'],
      navigation: ['الطلبات "بانتظار رمز العميل" في الأعلى، ثم الجاهزة للإغلاق، ثم المغلقة اليوم.', '"التفاصيل" يفتح الطلب دون مغادرة المركز.'],
      mobile: ['حقل الرمز يفتح لوحة الأرقام مباشرة؛ أدخل الرمز أثناء وجودك مع العميل.'],
    },
    en: {
      title: 'Closure center',
      purpose: 'Every order ready to close today and every order waiting for the customer code, in one place.',
      steps: ['Zamil order: after installing press "Request OTP"; Zamil moves the work order to "Installed" and texts the customer a code.', 'Ask the customer for the code (4–8 digits), enter it, then "Verify and close".', 'Internal order: press "Direct close" and confirm; no code needed.', 'Evidence photos are optional and can be taken with the phone camera.'],
      warnings: ['Do not request an OTP before the work is truly finished; Zamil marks it "Installed" immediately.', 'If "order was updated" appears, check its status before retrying; do not repeat the request.'],
      tips: ['Orders "waiting for customer code" stay visible here until you enter the code.', 'Arabic digits in the code are accepted and converted automatically.'],
      navigation: ['"Waiting for customer code" is on top, then ready to close, then closed today.', '"Details" opens the order without leaving the center.'],
      mobile: ['The code field opens the number pad; enter the code while you are with the customer.'],
    },
  },
  'tech-follow-up': {
    ar: {
      title: 'متابعة الطلبات',
      purpose: 'طلباتك غير المنتهية التي فات تاريخها أو تحتاج دعمًا أو تنتظر إغلاق الزامل.',
      steps: ['اقرأ "سبب المتابعة" لكل طلب.', 'أكمل الإغلاق أو اطلب إعادة جدولة أو دعمًا.'],
      warnings: ['الطلب المتأخر يظهر لمدير العمليات كمخاطرة SLA.'],
      tips: ['عالج "الإغلاق بانتظار الإكمال" أولًا لأنه غالبًا ينقصه الرمز فقط.'],
      navigation: ['المس الطلب لفتحه ثم ارجع للقائمة.', 'القائمة مرتبة حسب سبب المتابعة.'],
      mobile: ['المس البطاقة لفتح الطلب ومعالجته.'],
    },
    en: {
      title: 'Follow-up jobs',
      purpose: 'Your unfinished orders that are past date, need support or wait for Zamil closure.',
      steps: ['Read the "follow-up reason" of each order.', 'Finish closure, request a reschedule or ask for support.'],
      warnings: ['Late orders appear to operations as SLA risk.'],
      tips: ['Handle "closure awaiting completion" first; it usually only needs the code.'],
      navigation: ['Tap an order to open it, then come back.', 'The list is grouped by follow-up reason.'],
      mobile: ['Tap a card to open and handle the order.'],
    },
  },
  'tech-returns': {
    ar: {
      title: 'طلبات الاسترجاع',
      purpose: 'طلبات الاسترجاع المسندة لك ضمن مهلة 3 أيام، مرتبة حسب الإلحاح.',
      steps: ['ابدأ بالأقرب لنهاية المهلة.', 'تواصل مع العميل وحدد موعد الاستلام.', 'وثّق الاستلام الفعلي وأبلغ التشغيل بحالة التسليم للمستودع قبل طلب الإغلاق.'],
      warnings: ['تجاوز مهلة 3 أيام يظهر كتأخير على حسابك.'],
      tips: ['اجمع الاسترجاعات القريبة جغرافيًا في مشوار واحد.'],
      navigation: ['الأكثر إلحاحًا في الأعلى.', 'افتح الطلب لرؤية العنوان والخريطة.'],
      mobile: ['استخدم زر الخريطة لترتيب المشاوير.'],
    },
    en: {
      title: 'Returns',
      purpose: 'Returns assigned to you within the 3-day window, sorted by urgency.',
      steps: ['Start with the one closest to its deadline.', 'Contact the customer and agree a pickup time.', 'Document physical pickup and tell operations the warehouse handover status before requesting closure.'],
      warnings: ['Missing the 3-day window shows as a delay on your account.'],
      tips: ['Group nearby returns into one trip.'],
      navigation: ['Most urgent on top.', 'Open the order for address and map.'],
      mobile: ['Use the map button to plan trips.'],
    },
  },
  'tech-completed': {
    ar: {
      title: 'الطلبات المكتملة',
      purpose: 'سجل مستقل لآخر الطلبات المسندة التي تم إنجازها مع وقت الإنجاز.',
      steps: ['راجع الطلبات المكتملة اليوم.', 'استخدم البحث الشامل للوصول لطلب قديم.'],
      warnings: ['لا يمكن إعادة فتح طلب مكتمل من هنا؛ تواصل مع التشغيل عند وجود خطأ.'],
      tips: ['صدّر القائمة كإثبات لعملك اليومي.'],
      navigation: ['الأحدث في الأعلى.', 'للطلبات الأقدم استخدم البحث الشامل.'],
      mobile: ['القائمة بعمود واحد مع وقت الإنجاز لكل طلب.'],
    },
    en: {
      title: 'Completed orders',
      purpose: 'A separate record of recently completed assigned orders with completion time.',
      steps: ['Review today\'s completed orders.', 'Use global search to reach older orders.'],
      warnings: ['A completed order cannot be reopened here; contact operations if there is an error.'],
      tips: ['Export the list as a record of your daily work.'],
      navigation: ['Newest on top.', 'Use global search for older orders.'],
      mobile: ['A single column with completion time per order.'],
    },
  },
  'tech-announcements': {
    ar: {
      title: 'التعاميم',
      purpose: 'تعاميم مدير العمليات والتعليمات المهمة للفنيين.',
      steps: ['اقرأ التعاميم الجديدة أول كل يوم.', 'طبّق التعليمات قبل بدء المشاوير.'],
      warnings: ['التعاميم ملزمة؛ الاستفسار يكون مع مدير العمليات مباشرة.'],
      tips: ['ارجع لهذه الصفحة عند أي تغيير في إجراءات الإغلاق أو المستودع.'],
      navigation: ['الأحدث في الأعلى.', 'ارجع للمهام من "لوحة الفني".'],
      mobile: ['افتحها من الشريط السفلي.'],
    },
    en: {
      title: 'Announcements',
      purpose: 'Operations manager announcements and important instructions for technicians.',
      steps: ['Read new announcements at the start of every day.', 'Apply the instructions before starting trips.'],
      warnings: ['Announcements are binding; ask the operations manager directly if unclear.'],
      tips: ['Come back here whenever closure or warehouse procedures change.'],
      navigation: ['Newest on top.', 'Return to tasks via "Technician workspace".'],
      mobile: ['Open it from the bottom bar.'],
    },
  },
  'tech-complaints': {
    ar: {
      title: 'الشكاوى المسندة',
      purpose: 'الشكاوى التي أسندها مدير العمليات أو خدمة العملاء إلى حسابك الإقليمي.',
      steps: ['افتح الشكوى واقرأ التفاصيل والطلب المرتبط.', 'عالجها ميدانيًا أو وزعها على فني.', 'وثّق نتيجة المعالجة ليتم إغلاقها.'],
      warnings: ['الشكوى تبقى مفتوحة على حسابك حتى توثيق النتيجة.'],
      tips: ['تواصل مع العميل قبل الزيارة لتوضيح المشكلة.'],
      navigation: ['المس الشكوى لفتح تفاصيلها.', 'افتح الطلب المرتبط من داخل الشكوى.'],
      mobile: ['الاتصال بالعميل متاح من تفاصيل الشكوى.'],
    },
    en: {
      title: 'Assigned complaints',
      purpose: 'Complaints that operations or customer service assigned to your regional account.',
      steps: ['Open a complaint and read details and the linked order.', 'Handle it on site or hand it to a technician.', 'Document the outcome so it can be closed.'],
      warnings: ['The complaint stays open on your account until the outcome is documented.'],
      tips: ['Call the customer before the visit to clarify the issue.'],
      navigation: ['Tap a complaint to open it.', 'Open the linked order from inside the complaint.'],
      mobile: ['Calling the customer is available from the complaint details.'],
    },
  },
  'tech-projects': {
    ar: {
      title: 'طلبات المشاريع',
      purpose: 'توزيع مدارس المشروع على فريقك ومتابعة التنفيذ بعيدًا عن الطلبات التشغيلية اليومية.',
      steps: ['راجع المدارس المسندة لمنطقتك.', 'وزّع كل مدرسة على فني من فريقك.', 'تابع المراحل: التسليم، التركيب، الفحص، الإغلاق.'],
      warnings: ['قرارات المراحل تُسجّل للتدقيق؛ لا تنقل مدرسة لمرحلة قبل وجود الأدلة.'],
      tips: ['افتح صفحة المدرسة لرؤية جهات الاتصال والعنوان والإجراء التالي المسموح.'],
      navigation: ['ابحث باسم أو كود المدرسة.', 'افتح صفحة المدرسة ثم "العودة إلى المشروع" للرجوع.'],
      mobile: ['يمكن رفع صور المدرسة مباشرة من الكاميرا.'],
    },
    en: {
      title: 'Project orders',
      purpose: 'Distribute project schools to your team and follow execution, separate from daily operations.',
      steps: ['Review schools assigned to your region.', 'Assign each school to a team technician.', 'Follow stages: delivery, installation, inspection, closure.'],
      warnings: ['Stage decisions are audited; do not move a school forward without evidence.'],
      tips: ['Open a school page for contacts, address and the next allowed action.'],
      navigation: ['Search by school name or code.', 'Open a school page, then "Back to project".'],
      mobile: ['Upload school photos directly from the camera.'],
    },
  },
  'tech-team': {
    ar: {
      title: 'إدارة فريق الفنيين',
      purpose: 'أضف فنيي فريقك وعدّل بياناتهم وتابع حملهم التشغيلي من مكان واحد.',
      steps: ['أضف فنيًا جديدًا ببياناته ومنطقته.', 'عدّل بيانات فني موجود عند الحاجة.', 'راقب حمل كل فني قبل توزيع طلبات جديدة.'],
      warnings: ['الفني الجديد يحتاج حسابًا مرتبطًا حتى يرى طلباته.'],
      tips: ['وزّع الطلبات بالتساوي وحسب قرب المنطقة.'],
      navigation: ['قائمة الفريق في الأعلى ونموذج الإضافة بجانبها.', 'المس الفني لتعديل بياناته.'],
      mobile: ['قائمة الفريق بطاقات قابلة للتعديل.'],
    },
    en: {
      title: 'Technician team',
      purpose: 'Add your team technicians, edit their details and follow their load in one place.',
      steps: ['Add a technician with details and area.', 'Edit an existing technician when needed.', 'Check each technician\'s load before assigning more.'],
      warnings: ['A new technician needs a linked account to see orders.'],
      tips: ['Distribute evenly and by area proximity.'],
      navigation: ['The team list is on top with the add form beside it.', 'Tap a technician to edit.'],
      mobile: ['The team list is editable cards.'],
    },
  },
  'tech-project-tasks': {
    ar: {
      title: 'مهام المشروع',
      purpose: 'تنفيذ المدارس المسندة لك دون إظهار بيانات إدارة الفريق.',
      steps: ['افتح المدرسة المسندة.', 'نفّذ الإجراء التالي المسموح.', 'ارفع صور السريال نمبر والتركيب في القسم الصحيح.'],
      warnings: ['اختر قسم الصور قبل الرفع؛ الصور الظاهرة للعميل تُنشر في بوابته.'],
      tips: ['حتى 20 ملفًا في المرة الواحدة (صور أو PDF).'],
      navigation: ['المس المدرسة لفتح صفحتها.', '"العودة إلى المشروع" يرجعك لقائمة المدارس.'],
      mobile: ['التقط الصور مباشرة من الكاميرا في الموقع.'],
    },
    en: {
      title: 'Project tasks',
      purpose: 'Execute the schools assigned to you, without team management data.',
      steps: ['Open the assigned school.', 'Perform the next allowed action.', 'Upload serial-number and installation photos to the correct section.'],
      warnings: ['Choose the photo section before uploading; customer-visible photos are published to the portal.'],
      tips: ['Up to 20 files per upload (images or PDF).'],
      navigation: ['Tap a school to open it.', '"Back to project" returns to the school list.'],
      mobile: ['Take photos directly with the camera on site.'],
    },
  },
  'tech-account': {
    ar: {
      title: 'حسابي',
      purpose: 'بياناتك ومناطق تغطيتك وتوفرك في كل منطقة.',
      steps: ['حدد هل أنت متاح في كل منطقة تغطيها.', 'اضغط "حفظ توفر المناطق".'],
      warnings: ['السعة اليومية يحددها مدير العمليات؛ التوفر الخاطئ يسبب إسنادًا خاطئًا.'],
      tips: ['حدّث التوفر قبل الإجازات أو الأعطال.'],
      navigation: ['كل منطقة لها مفتاح مستقل.', 'احفظ قبل مغادرة الصفحة.'],
      mobile: ['مفاتيح التوفر مناسبة للمس.'],
    },
    en: {
      title: 'My account',
      purpose: 'Your details, coverage areas and availability per area.',
      steps: ['Set whether you are available in each area you cover.', 'Press "Save area availability".'],
      warnings: ['Daily capacity is set by operations; wrong availability causes wrong assignments.'],
      tips: ['Update availability before leave or breakdowns.'],
      navigation: ['Each area has its own toggle.', 'Save before leaving the page.'],
      mobile: ['Availability toggles are touch-friendly.'],
    },
  },
  'projects-list': {
    ar: {
      title: 'المشاريع',
      purpose: 'نقطة الدخول لمشاريع المدارس: خطط النقل والتركيب وتوزيع المناطق والفرق.',
      steps: ['اختر مشروعًا لفتح مساحة المشروع.', 'لمشروع جديد استخدم "إعداد مشروع مدارس".'],
      warnings: ['النسب لا تظهر قبل وجود سجل تنفيذي حقيقي؛ هذا متعمد.'],
      tips: ['كل مشروع له أقسامه في القائمة الجانبية بعد فتحه.'],
      navigation: ['المس المشروع لفتحه؛ تظهر أقسامه فورًا في القائمة الجانبية.', '"إعداد مشروع مدارس" في القائمة لإنشاء مشروع.'],
      mobile: ['بطاقات المشاريع بعمود واحد؛ المس المشروع لفتحه.'],
    },
    en: {
      title: 'Projects',
      purpose: 'The entry point for school projects: delivery and installation plans, regions and teams.',
      steps: ['Pick a project to open its workspace.', 'For a new project use "Set up school project".'],
      warnings: ['Percentages do not show before real execution records exist; this is intentional.'],
      tips: ['Once open, each project lists its sections in the sidebar.'],
      navigation: ['Tap a project to open it; its sections appear in the sidebar.', '"Set up school project" in the menu creates one.'],
      mobile: ['Project cards stack in one column; tap one to open it.'],
    },
  },
  'project-setup': {
    ar: {
      title: 'إعداد مشروع مدارس',
      purpose: 'مراجعة الكميات المعتمدة وإدخال الجدول التنفيذي والفرق ومجموعات العمل المتوازي.',
      steps: ['أدخل اسم المشروع والوصف والنطاق.', 'راجع الكميات المعتمدة.', 'أدخل الجدول والفرق.', 'اضغط "إنشاء مساحة المشروع".'],
      warnings: ['بعد الإنشاء أي تغيير على خط الأساس يمر عبر "طلبات التغيير".'],
      tips: ['جهّز ملف المدارس مسبقًا لاستيراده في "سجل المدارس".'],
      navigation: ['النموذج يسير من الأعلى للأسفل.', '"إلغاء" يرجعك لقائمة المشاريع دون حفظ.'],
      mobile: ['الإعداد طويل؛ يُفضّل إكماله على الكمبيوتر.'],
    },
    en: {
      title: 'Set up school project',
      purpose: 'Review approved quantities and enter the schedule, teams and parallel work groups.',
      steps: ['Enter project name, description and scope.', 'Review approved quantities.', 'Enter the schedule and teams.', 'Press "Create project workspace".'],
      warnings: ['After creation, baseline changes go through "Change requests".'],
      tips: ['Prepare the schools file in advance to import into the school registry.'],
      navigation: ['The form runs top to bottom.', '"Cancel" returns to projects without saving.'],
      mobile: ['Setup is long; prefer finishing it on a desktop.'],
    },
  },
  'project-workspace': {
    ar: {
      title: 'مساحة المشروع',
      purpose: 'كل ما يخص المشروع مقسم إلى أقسام في القائمة الجانبية.',
      steps: ['اختر القسم من القائمة الجانبية تحت "مشروع المدارس".', 'اتبع الترتيب: الإعدادات ← سجل المدارس ← التنفيذ ← الفحص والإغلاق ← التقارير.'],
      warnings: ['قرارات المراحل وطلبات التغيير تُسجّل للتدقيق ولا تُحذف.'],
      tips: ['الرابط يحفظ القسم المفتوح؛ يمكنك مشاركته مع زميل.'],
      navigation: ['أقسام المشروع في القائمة الجانبية وفي شريط الأقسام أعلى الصفحة.', 'الرابط يحفظ القسم؛ زر الرجوع يعيدك للقسم السابق.'],
      mobile: ['افتح القائمة لتبديل القسم؛ الجداول تُعرض أفقيًا بالسحب.'],
    },
    en: {
      title: 'Project workspace',
      purpose: 'Everything about the project, split into sections in the sidebar.',
      steps: ['Pick a section in the sidebar under "School project".', 'Follow the order: configuration → registry → execution → inspection → reports.'],
      warnings: ['Stage decisions and change requests are audited and never deleted.'],
      tips: ['The URL keeps the open section; you can share it with a colleague.'],
      navigation: ['Project sections are in the sidebar and in the section bar on top.', 'The URL keeps the section; back returns to the previous one.'],
      mobile: ['Open the menu to switch sections; swipe tables sideways.'],
    },
    sections: {
      overview: { ar: 'نظرة عامة: ملخص تنفيذي للبيانات المحفوظة فقط، دون احتساب تقدم غير مسجل.', en: 'Overview: an executive summary of saved data only, without unrecorded progress.' },
      configuration: { ar: 'الإعدادات والإصدارات: نسخ خطة المشروع؛ اعتماد إصدار جديد يغيّر الأساس الذي تُقاس عليه التقارير.', en: 'Configuration: project plan versions; approving a new version changes the baseline for reports.' },
      registry: { ar: 'سجل المدارس: ارفع ملف XLSX، راجع الفروقات والملاحظات، ثم اعتمد النسخة. إذا ظهر "المعاينة لم تعد صالحة" أنشئ معاينة جديدة.', en: 'School registry: upload an XLSX, review differences and notes, then approve. If "preview no longer valid" appears, create a new preview.' },
      execution: { ar: 'التنفيذ والإغلاق: أنشئ فرق المشروع ووزّع المدارس؛ ابحث باسم أو كود المدرسة.', en: 'Execution: create project teams and assign schools; search by school name or code.' },
      inspection: { ar: 'الفحص والإغلاق: قرارات المراحل تُتخذ هنا وتُسجّل للتدقيق؛ تأكد من الأدلة قبل الاعتماد.', en: 'Inspection: stage decisions happen here and are audited; check evidence before approving.' },
      changes: { ar: 'طلبات التغيير: مسودة ← اقتراح ← اعتماد أو رفض ← تطبيق. راجع "قبل" و"بعد" والأثر المتوقع قبل الاعتماد.', en: 'Change requests: draft → propose → approve or reject → apply. Review before/after and expected impact first.' },
      reports: { ar: 'التقارير: صدّر تقارير التنفيذ والأدلة للتواريخ المحددة.', en: 'Reports: export execution and evidence reports for chosen dates.' },
      'customers-audit': { ar: 'العملاء والتدقيق: ربط حسابات العملاء بالمشروع ومراجعة سجل الوصول.', en: 'Customers and audit: link customer accounts to the project and review access logs.' },
    },
  },
  'project-school': {
    ar: {
      title: 'صفحة المدرسة',
      purpose: 'سجل تنفيذ المدرسة: الأجهزة (الأساس، المسلّم، المركّب، المعتمد)، الإسناد، المرحلة، العائق، الأدلة، وجهات الاتصال.',
      steps: ['راجع المرحلة الحالية و"الإجراء التالي المسموح".', 'تواصل مع جهة الاتصال (المهندس، المشرف، الحارس) قبل الزيارة.', 'ارفع الصور في القسم الصحيح عبر "إضافة صور".', 'صدّر PDF للمدرسة عند الحاجة.'],
      warnings: ['الصور المعلّمة "ظاهر لعميل المشروع" تُنشر في بوابة العميل.', 'سجّل أي عائق حتى لا تُحسب المدرسة متأخرة دون سبب.'],
      tips: ['زر "فتح الموقع" يفتح موقع المدرسة على الخريطة.'],
      navigation: ['"العودة إلى المشروع" يرجعك لقائمة المدارس.', 'الأقسام: الأجهزة ← الإسناد ← السجل ← الأدلة ← جهات الاتصال.'],
      mobile: ['التقط الصور من الكاميرا مباشرة؛ حتى 20 ملفًا في كل رفع.'],
    },
    en: {
      title: 'School page',
      purpose: 'The school execution record: devices (baseline, delivered, installed, approved), assignment, stage, blocker, evidence and contacts.',
      steps: ['Check the current stage and the "next allowed action".', 'Contact the engineer, supervisor or guard before the visit.', 'Upload photos to the right section via "Add photos".', 'Export the school PDF when needed.'],
      warnings: ['Photos marked "visible to project customer" are published to the customer portal.', 'Record any blocker so the school is not counted late without reason.'],
      tips: ['"Open location" opens the school on the map.'],
      navigation: ['"Back to project" returns to the school list.', 'Sections: devices → assignment → log → evidence → contacts.'],
      mobile: ['Take photos straight from the camera; up to 20 files per upload.'],
    },
  },
  'accounting-home': {
    ar: {
      title: 'المحاسبة',
      purpose: 'مساحة المحاسب: نقطة الدخول لمراجعة الأعمال الإضافية واعتمادها نهائيًا.',
      steps: ['افتح "الأعمال الإضافية" من القائمة أو من البطاقة.', 'راجع الطلبات بانتظار الاعتماد أولًا.'],
      warnings: ['الاعتماد نهائي ولا يمكن تعديله بعد ذلك؛ راجع البنود والكميات قبل الاعتماد.'],
      tips: ['لا يمكن أن يجمع حساب واحد دور المحاسب ودور الفني.'],
      navigation: ['قسم "المحاسبة" في القائمة يحتوي الملخص وطابور الأعمال الإضافية.'],
      mobile: ['البطاقات تظهر بعمود واحد على الجوال.'],
    },
    en: {
      title: 'Accounting',
      purpose: 'The accountant workspace: the entry point for reviewing and finally approving additional works.',
      steps: ['Open "Additional works" from the menu or the card.', 'Review requests awaiting approval first.'],
      warnings: ['Approval is final and cannot be edited afterwards; check items and quantities before approving.'],
      tips: ['One account cannot hold both the accountant and technician roles.'],
      navigation: ['The "Accounting" menu section holds the summary and the additional-works queue.'],
      mobile: ['Cards stack in one column on mobile.'],
    },
  },
  'accounting-additional-works': {
    ar: {
      title: 'الأعمال الإضافية',
      purpose: 'طابور طلبات الأعمال الإضافية التي رفعها الفنيون ومديروهم، مقسم حسب الحالة.',
      steps: ['اختر الحالة من التبويبات.', 'افتح الطلب وراجع البنود والصور.', 'اعتمد أو أعد للتصحيح أو ارفض مع كتابة السبب.'],
      warnings: ['الرفض والإعادة للتصحيح يتطلبان سببًا واضحًا يراه الفني.', 'لا يمكنك اعتماد طلب رفعته بنفسك.'],
      tips: ['لكل بند ثلاثة أسعار: المرجعي من القائمة، والمقترح من الفني، والمعتمد منك. أي سعر مقترح يخالف المرجعي يأتي مع سبب الفني.', 'الأسعار لا تشمل الضريبة؛ تضاف 15% على المجموع.'],
      navigation: ['التبويبات: بانتظار الاعتماد، مُعاد للتصحيح، معتمد، مرفوض.'],
      mobile: ['مرّر التبويبات أفقيًا إذا لم تظهر كلها.'],
    },
    en: {
      title: 'Additional works',
      purpose: 'The queue of additional-works requests submitted by technicians and their managers, split by state.',
      steps: ['Pick a state from the tabs.', 'Open a request and review its items and photos.', 'Approve, return for correction, or reject with a reason.'],
      warnings: ['Rejecting or returning requires a clear reason the technician can see.', 'You cannot approve a request you submitted.'],
      tips: ['Each line has three prices: the catalog reference, the technician proposal, and your approved price. Any proposal that differs from the reference carries the technician reason.', 'Prices exclude VAT; 15% is added on the subtotal.'],
      navigation: ['Tabs: awaiting approval, returned for correction, approved, rejected.'],
      mobile: ['Scroll the tabs sideways if they do not all fit.'],
    },
  },
  'finance-requests': {
    ar: {
      title: 'طلبات الأعمال الإضافية (المحاسبة)',
      purpose: 'عند تفعيل هذه الشاشة: طوابير قرارات المحاسب لطلبات الأعمال الإضافية، من التسعير حتى الإغلاق.',
      steps: ['اختر الطابور من التبويبات (التسعير، المشتري، موافقة الشركة، مراجعة التنفيذ، الإلغاءات).', 'افتح الطلب وراجع البنود والخصم المطلوب.', 'سجّل مرجع الفاتورة الخارجية قبل الإغلاق.'],
      warnings: ['إن ظهرت عبارة "هذه الشاشة غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك؛ لا إجراء مطلوب.', 'السعر والخصم يُقفلان عند تسجيل الدفعة.'],
      tips: ['الخصم يُقبل أو يُرفض فقط، ولا يُعدَّل.', 'الدفع كامل ويطابق المبلغ المستحق بالهللة.'],
      navigation: ['من هذه الصفحة تصل إلى العملاء والبنك والمقاولين والتقارير عبر أقسام المحاسبة.'],
      mobile: ['مرّر التبويبات أفقيًا إذا لم تظهر كلها.'],
    },
    en: {
      title: 'Additional works requests (accounting)',
      purpose: 'When this screen is enabled: the accountant decision queues for additional-works requests, from pricing to closure.',
      steps: ['Pick a queue from the tabs (pricing, buyer, company approval, execution review, cancellations).', 'Open a request and review its lines and the requested discount.', 'Record the external invoice reference before closing.'],
      warnings: ['If you see "This screen is not enabled yet", the feature is not on for your account; nothing is required.', 'Price and discount are locked once the payment is recorded.'],
      tips: ['A discount is approved or rejected only, never edited.', 'Payment is one full payment equal to the amount due, to the halala.'],
      navigation: ['From here you reach customers, bank, contractors and reports through the accounting sections.'],
      mobile: ['Scroll the tabs sideways if they do not all fit.'],
    },
  },
  'finance-customers': {
    ar: {
      title: 'حسابات العملاء',
      purpose: 'عند تفعيل هذه الشاشة: حسابات العملاء وفروعهم وكشف الحساب الموحّد أو لكل فرع.',
      steps: ['ابحث عن الحساب أو أنشئ حسابًا جديدًا.', 'أضف الفروع وراجع كشف الحساب.', 'عالج الحسابات المعلّمة "تحتاج مراجعة".'],
      warnings: ['كل كيان قانوني حساب مستقل، حتى لو كانت الشركات ضمن مجموعة ضريبية واحدة.', 'إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['مستلم الفاتورة الافتراضي للشركة يمكن تغييره لكل فاتورة.'],
      navigation: ['حدّد الفرع لعرض كشفه، أو اتركه للكشف الموحّد.'],
      mobile: ['الجداول قابلة للتمرير أفقيًا.'],
    },
    en: {
      title: 'Customer accounts',
      purpose: 'When this screen is enabled: customer accounts, their branches and the consolidated or per-branch statement.',
      steps: ['Search for the account or create a new one.', 'Add branches and review the statement.', 'Resolve accounts flagged "needs review".'],
      warnings: ['Each legal entity is a separate account, even inside one VAT group.', 'If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['The default invoice recipient of a company can be changed per invoice.'],
      navigation: ['Select a branch to see its statement, or leave it for the consolidated one.'],
      mobile: ['Tables scroll sideways.'],
    },
  },
  'finance-bank': {
    ar: {
      title: 'حركات البنك',
      purpose: 'عند تفعيل هذه الشاشة: تسجيل حركات البنك ومطابقتها مع التحويلات المستلمة وتوزيعها على الفواتير.',
      steps: ['سجّل حركة البنك بمرجعها الفريد.', 'طابقها مع تحويل المقاول أو العميل.', 'وزّع التحويل الواحد على عدة فواتير عند الحاجة.'],
      warnings: ['المرجع فريد؛ لا تسجّل الحركة مرتين.', 'إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['حركة بلا مطابقة واضحة تنتظر ولا تُعلَّم تلقائيًا.'],
      navigation: ['من حركة البنك تصل إلى الطلب المرتبط بها.'],
      mobile: ['استخدم الجوال للعرض؛ التسجيل أسهل من الشاشات الكبيرة.'],
    },
    en: {
      title: 'Bank lines',
      purpose: 'When this screen is enabled: record bank lines, match them to received transfers and allocate them to invoices.',
      steps: ['Record the bank line with its unique reference.', 'Match it to the contractor or customer transfer.', 'Allocate one transfer across several invoices when needed.'],
      warnings: ['The reference is unique; do not record a line twice.', 'If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['A line with no clear match waits and is never marked automatically.'],
      navigation: ['From a bank line you can reach the linked request.'],
      mobile: ['Use mobile for viewing; recording is easier on larger screens.'],
    },
  },
  'finance-contractors': {
    ar: {
      title: 'تسوية المقاولين',
      purpose: 'عند تفعيل هذه الشاشة: مستحقات المقاولين الجاهزة، ودفعات الصرف، والذمم المستردة، والاستردادات.',
      steps: ['راجع المستحقات الجاهزة.', 'أنشئ دفعة صرف؛ مبلغ التحويل = مجموع المستحقات الجاهزة صافيًا من الضريبة.', 'أكّد التحويل وارفع الإثبات.'],
      warnings: ['التحويل يحتاج تأكيدًا ثانيًا أو موافقة المالك عند تجاوز الحد.', 'إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['المستحقات المدفوعة تُستبعد من الدفعات التالية.'],
      navigation: ['التبويبات: الجاهز، الدفعات، الذمم، الاستردادات.'],
      mobile: ['مرّر التبويبات أفقيًا إذا لم تظهر كلها.'],
    },
    en: {
      title: 'Contractor settlement',
      purpose: 'When this screen is enabled: ready contractor payables, payout batches, receivables and refunds.',
      steps: ['Review the ready payables.', 'Create a payout batch; the transfer amount equals the sum of ready payables net of VAT.', 'Confirm the transfer and upload the proof.'],
      warnings: ['A transfer needs a second confirmation or the owner above the threshold.', 'If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['Paid payables are excluded from later batches.'],
      navigation: ['Tabs: ready, batches, receivables, refunds.'],
      mobile: ['Scroll the tabs sideways if they do not all fit.'],
    },
  },
  'finance-installations': {
    ar: {
      title: 'محاسبة التركيب',
      purpose: 'عند تفعيل هذه الشاشة: متابعة استثناءات التركيب، وقواعد الأسعار، والمطالبات، والتحصيلات، وتسويات المقاولين.',
      steps: ['ابدأ بتبويب الاستثناءات وعالج كل بند.', 'راجع القواعد ثم المطالبات.', 'سجّل التحصيلات ثم راجع التسويات.'],
      warnings: ['إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['الأقسام: الاستثناءات، القواعد، المطالبات، التحصيلات، التسويات.'],
      navigation: ['التبويبات تفتح الأقسام الخمسة من الشاشة نفسها.'],
      mobile: ['مرّر التبويبات أفقيًا إذا لم تظهر كلها.'],
    },
    en: {
      title: 'Installation accounting',
      purpose: 'When this screen is enabled: installation exceptions, pricing rules, claims, collections and contractor settlements.',
      steps: ['Start with the exceptions tab and resolve each item.', 'Review the rules, then the claims.', 'Record collections, then review the settlements.'],
      warnings: ['If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['Sections: exceptions, rules, claims, collections, settlements.'],
      navigation: ['The tabs open the five sections from the same screen.'],
      mobile: ['Scroll the tabs sideways if they do not all fit.'],
    },
  },
  'finance-reports': {
    ar: {
      title: 'تقارير المحاسبة',
      purpose: 'عند تفعيل هذه الشاشة: تقارير الأعمال الإضافية المالية وتصديرها إلى Excel.',
      steps: ['اختر التقرير والفترة.', 'راجع الأرقام ثم صدّرها عند الحاجة.'],
      warnings: ['الأرقام نصوص مالية بدقة الهللة؛ لا تُجمع يدويًا من لقطات الشاشة.', 'إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['التقارير للعرض ولا تغيّر أي سجل.'],
      navigation: ['الفترات تحدد بتوقيت الرياض.'],
      mobile: ['التصدير يعمل من الجوال، والعرض أوضح على الشاشات الكبيرة.'],
    },
    en: {
      title: 'Accounting reports',
      purpose: 'When this screen is enabled: additional-works finance reports and their Excel export.',
      steps: ['Pick the report and the period.', 'Review the figures, then export when needed.'],
      warnings: ['Amounts are exact-to-the-halala text; do not add them up from screenshots.', 'If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['Reports are read-only and change no record.'],
      navigation: ['Periods follow Asia/Riyadh time.'],
      mobile: ['Export works on mobile; viewing is clearer on larger screens.'],
    },
  },
  'finance-settings': {
    ar: {
      title: 'بيانات المنشأة المالية',
      purpose: 'عند تفعيل هذه الشاشة: يُدخل مالك النظام بيانات المنشأة المالية وإعدادات المحاسبة.',
      steps: ['أدخل بيانات المنشأة (الاسم والرقم الضريبي والعنوان) واحفظ نسخة جديدة.', 'راجع إعدادات المحاسبة (الحدود) واحفظها.'],
      warnings: ['الحفظ لمالك النظام وحده.', 'إيصالات الدفع لا تصدر قبل إدخال بيانات المنشأة.', 'إن ظهرت عبارة "غير مفعّلة بعد" فالميزة لم تُفعَّل لحسابك.'],
      tips: ['كل حفظ ينشئ نسخة جديدة ولا يستبدل القديمة.'],
      navigation: ['الصفحة في قسم الإدارة، وتظهر في القائمة عند التفعيل فقط.'],
      mobile: ['النماذج بعمود واحد على الجوال.'],
    },
    en: {
      title: 'Company finance settings',
      purpose: 'When this screen is enabled: the system owner enters the company finance profile and the accounting settings.',
      steps: ['Enter the company profile (name, tax number, address) and save a new version.', 'Review the accounting settings (thresholds) and save them.'],
      warnings: ['Only the system owner can save.', 'Payment receipts cannot be issued until the company profile is entered.', 'If you see "not enabled yet", the feature is not on for your account.'],
      tips: ['Every save creates a new version and does not overwrite the old one.'],
      navigation: ['The page sits under Admin and appears in the menu only when enabled.'],
      mobile: ['Forms use one column on mobile.'],
    },
  },
  'tech-additional-works': {
    ar: {
      title: 'الأعمال الإضافية',
      purpose: 'طلبات الأعمال الإضافية التي رفعتها أنت أو فريقك وحالة اعتمادها من المحاسبة.',
      steps: ['اختر الحالة لتصفية القائمة.', 'افتح الطلب لرؤية البنود والصور وملاحظة المحاسبة.', 'إذا أُعيد الطلب للتصحيح، اضغط "تصحيح وإعادة إرسال".'],
      warnings: ['الإيصال المبدئي غير معتمد ولا يعتبر شهادة نهائية.', 'الشهادة المعتمدة تظهر فقط بعد اعتماد المحاسبة.'],
      tips: ['ترفع الطلب الجديد من صفحة أمر الخدمة نفسه عبر "رفع أعمال إضافية".'],
      navigation: ['"العودة للمهام" يرجعك لمساحة الفني.'],
      mobile: ['الطلبات تظهر كبطاقات بعمود واحد.'],
    },
    en: {
      title: 'Additional works',
      purpose: 'Additional-works requests you or your team submitted and their accounting approval state.',
      steps: ['Pick a state to filter the list.', 'Open a request to see its lines, photos and the accounting note.', 'If it was returned for correction, press "Correct and resubmit".'],
      warnings: ['The provisional receipt is not approved and is not a final certificate.', 'The approved certificate appears only after accounting approves.'],
      tips: ['Submit a new request from the service order page via "Submit additional works".'],
      navigation: ['"Back to tasks" returns to the technician workspace.'],
      mobile: ['Requests stack as single-column cards.'],
    },
  },
  'tech-additional-work-new': {
    ar: {
      title: 'رفع أعمال إضافية',
      purpose: 'تسجيل الأعمال الإضافية المنفذة على أمر خدمة في الطريق أو مكتمل لإرسالها للمحاسبة.',
      steps: ['اختر البنود من القائمة وحدد الكمية.', 'إذا اختلف السعر عن المرجعي اكتب السبب، أو أضف "بند غير مدرج".', 'أدخل المبلغ المستلم شاملًا الضريبة وأرفق الصور ثم أرسل.'],
      warnings: ['الأسعار لا تشمل الضريبة؛ المجموع المعروض تقديري حتى تعتمده المحاسبة.', 'لا ترسل الطلب مرتين؛ إعادة المحاولة بعد خطأ شبكة تستخدم نفس الطلب.'],
      tips: ['يمكنك تحميل إيصال مبدئي بعد الإرسال مباشرة.'],
      navigation: ['"قائمة الأعمال الإضافية" تعرض كل طلباتك.'],
      mobile: ['التقط صور الأعمال من الجوال مباشرة عند الإرفاق.'],
    },
    en: {
      title: 'Submit additional works',
      purpose: 'Record extra work on an in-transit or completed service order and send it to accounting.',
      steps: ['Pick catalog items and set quantities.', 'If a price differs from the reference, give a reason, or add a custom line.', 'Enter the collected amount including VAT, attach photos and submit.'],
      warnings: ['Prices exclude VAT; the total shown is an estimate until accounting approves it.', 'Do not submit twice; retrying after a network error reuses the same request.'],
      tips: ['A provisional receipt is available right after submission.'],
      navigation: ['"Additional works list" shows all your requests.'],
      mobile: ['Take work photos directly from the phone when attaching.'],
    },
  },
  'customer-portal': {
    ar: {
      title: 'بوابة متابعة المشروع',
      purpose: 'متابعة مشروعك: نسبة الإغلاق، حالة كل مدرسة، سجل التنفيذ، والصور المنشورة.',
      steps: ['اختر المشروع ثم "فتح المتابعة".', 'راجع المراحل: غير موزع، موزع، تم التسليم، تم التركيب، تم الفحص، مغلق.', 'افتح مدرسة لرؤية تنفيذ المعدات والسجل الزمني والصور.', 'صدّر تقريرًا للتواريخ المحددة.'],
      warnings: ['النسب محسوبة من التنفيذ المسجل فعليًا فقط.', 'إذا لم يظهر مشروع، تواصل مع مدير المشروع لربط حسابك.'],
      tips: ['"تغطية الأدلة" توضح عدد المدارس التي لها صور سريال نمبر وصور تركيب.', 'يمكنك رفع شكوى أو صور للمدرسة من صفحتها.'],
      navigation: ['المشروع ← المدرسة؛ "العودة للمشاريع" و"العودة لقائمة المدارس" للرجوع.', '"عرض تفاصيل المدرسة" يفتح سجلها الكامل.'],
      mobile: ['المس بطاقة المدرسة لفتحها و"العودة لقائمة المدارس" للرجوع.'],
    },
    en: {
      title: 'Project follow-up portal',
      purpose: 'Follow your project: closure rate, status of each school, execution log and published photos.',
      steps: ['Choose the project, then "Open follow-up".', 'Review stages: unassigned, assigned, delivered, installed, inspected, closed.', 'Open a school for equipment execution, timeline and photos.', 'Export a report for chosen dates.'],
      warnings: ['Percentages come only from recorded execution.', 'If no project appears, ask the project manager to link your account.'],
      tips: ['"Evidence coverage" shows how many schools have serial-number and installation photos.', 'You can raise a complaint or add photos from the school page.'],
      navigation: ['Project → school; "Back to projects" and "Back to schools" to return.', '"View school details" opens its full record.'],
      mobile: ['Tap a school card to open it and "Back to schools" to return.'],
    },
  },
};

const TECHNICIAN_VIEWS = {
  closure: 'tech-closure',
  'follow-up': 'tech-follow-up',
  returns: 'tech-returns',
  completed: 'tech-completed',
  announcements: 'tech-announcements',
  complaints: 'tech-complaints',
  projects: 'tech-projects',
  team: 'tech-team',
  'project-tasks': 'tech-project-tasks',
  'additional-works': 'tech-additional-works',
  account: 'tech-account',
};

const OPERATIONS_VIEWS = {
  '': 'operations-board',
  orders: 'operations-orders',
  'customer-service-orders': 'cs-orders',
  assignments: 'operations-assignments',
  returns: 'operations-returns',
  teams: 'operations-teams',
  'follow-up': 'operations-follow-up',
};

const CUSTOMER_SERVICE_VIEWS = {
  '': 'cs-follow-up',
  'follow-ups': 'cs-follow-up',
  zamil: 'cs-zamil',
  schools: 'cs-schools',
  'customer-file': 'cs-customer-file',
  complaints: 'cs-complaints',
  'complaints/new': 'cs-new-complaint',
  'new-order': 'cs-new-order',
  orders: 'cs-orders',
  returns: 'cs-returns',
  interactions: 'cs-interactions',
};

const SHARED_VIEWS = {
  'closure-monitor': 'closure-monitor',
  'field-guide': 'field-guide',
  'operations-date': 'end-of-day',
  'system-control': 'system-control',
  'excel-import': 'excel-sync',
  daily: 'internal-tasks',
  weekly: 'internal-tasks',
  complaints: 'cs-complaints',
  'complaints/new': 'cs-new-complaint',
  'new-order': 'cs-new-order',
};

const ADMIN_VIEWS = {
  '': 'admin-home',
  accounts: 'admin-accounts',
  programs: 'admin-programs',
  settings: 'admin-system',
  'audit-logs': 'admin-system',
  'app-control': 'admin-system',
  'finance-settings': 'finance-settings',
  'tarkib-pro-control': 'admin-system',
  homepage: 'admin-system',
};

const trimSlashes = (value) => String(value || '').replace(/^\/+|\/+$/g, '');

export function resolveWorkspaceGuideKey(pathname) {
  const path = `/${trimSlashes(pathname)}`;

  if (/\/projects\/[^/]+\/schools\/[^/]+$/.test(path)) return 'project-school';
  if (/\/projects\/new$/.test(path)) return 'project-setup';
  if (/\/projects\/[^/]+$/.test(path) && !path.startsWith('/technician')) return 'project-workspace';
  if (/\/projects$/.test(path) && !path.startsWith('/technician')) return 'projects-list';
  if (/\/customer-file\/[^/]+$/.test(path)) return 'customer-file-page';
  if (/\/technician-file\/[^/]+$/.test(path)) return 'technician-file-page';

  if (path === '/customer') return 'customer-portal';
  if (path === '/excel-uploader') return 'excel-sync';
  if (path === '/accountant') return 'accounting-home';
  if (path === '/accountant/additional-works') return 'accounting-additional-works';
  if (/^\/accountant\/requests(\/[^/]+)?$/.test(path)) return 'finance-requests';
  if (path === '/accountant/customers') return 'finance-customers';
  if (path === '/accountant/bank') return 'finance-bank';
  if (path === '/accountant/contractors') return 'finance-contractors';
  if (/^\/accountant\/installations(\/[^/]+)?$/.test(path)) return 'finance-installations';
  if (path === '/accountant/reports') return 'finance-reports';

  if (path.startsWith('/technician')) {
    if (/^\/technician\/orders\/[^/]+$/.test(path)) return 'tech-order';
    if (/^\/technician\/orders\/[^/]+\/additional-works$/.test(path)) return 'tech-additional-work-new';
    const view = trimSlashes(path.slice('/technician'.length));
    return TECHNICIAN_VIEWS[view] || 'tech-home';
  }

  const operationsBase = ['/admin/operations', '/operations-manager'].find((base) => path === base || path.startsWith(`${base}/`));
  if (operationsBase) {
    const view = trimSlashes(path.slice(operationsBase.length));
    if (/^orders\/[^/]+$/.test(view)) return 'operations-order';
    if (OPERATIONS_VIEWS[view] !== undefined) return OPERATIONS_VIEWS[view];
    if (SHARED_VIEWS[view]) return SHARED_VIEWS[view];
    return 'operations-board';
  }

  const customerServiceBase = ['/admin/customer-service', '/customer-service'].find((base) => path === base || path.startsWith(`${base}/`));
  if (customerServiceBase) {
    const view = trimSlashes(path.slice(customerServiceBase.length));
    return CUSTOMER_SERVICE_VIEWS[view] || 'cs-follow-up';
  }

  if (path === '/admin' || path.startsWith('/admin/')) {
    const view = trimSlashes(path.slice('/admin'.length));
    if (SHARED_VIEWS[view]) return SHARED_VIEWS[view];
    if (ADMIN_VIEWS[view] !== undefined) return ADMIN_VIEWS[view];
    if (view === 'follow-up') return 'cs-follow-up';
    return 'admin-home';
  }

  return '';
}

export function getWorkspaceGuide({ pathname, search = '', lang = 'ar' }) {
  const language = lang === 'en' ? 'en' : 'ar';
  const pageKey = resolveWorkspaceGuideKey(pathname);
  const pageEntry = PAGE_GUIDES[pageKey];
  const section = new URLSearchParams(search).get('section') || (pageKey === 'project-workspace' ? 'overview' : '');

  return {
    pageKey,
    page: pageEntry ? pageEntry[language] : null,
    sectionNote: pageEntry?.sections?.[section]?.[language] || '',
  };
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useLocation } from 'react-router-dom';
import { FiActivity, FiBell, FiCalendar, FiDatabase, FiEdit3, FiEye, FiGlobe, FiLink, FiPower, FiRefreshCw, FiSave, FiSettings, FiShield, FiSliders, FiUpload, FiUsers } from 'react-icons/fi';
import apiClient, { footerService, homeService, notificationsService, orderSourceService } from '../services/api';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { assignmentDecisionOptionKeys, defaultAssignmentSettings, normalizeAssignmentSettings } from '../utils/assignmentSettings';

const linesToLinks = (value, keyName = 'label') =>
  String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, ...urlParts] = line.split('|');
      return {
        [keyName]: String(name || '').trim(),
        url: String(urlParts.join('|') || '').trim(),
      };
    })
    .filter((item) => item[keyName] && item.url);

const linksToLines = (items = [], keyName = 'label') =>
  (Array.isArray(items) ? items : [])
    .map((item) => `${item?.[keyName] || ''} | ${item?.url || ''}`.trim())
    .filter(Boolean)
    .join('\n');

const settingsSectionByHash = {
  '#admin-settings-access': 'access',
  '#admin-settings-assignment': 'assignment',
  '#admin-settings-connections': 'connections',
  '#admin-settings-system': 'system',
  '#admin-settings-content': 'content',
  '#admin-settings-catalog': 'catalog',
  '#admin-settings-tools': 'tools',
  '#admin-settings-infra': 'infra',
};

const copyMap = {
  ar: {
    eyebrow: 'إعدادات النظام',
    title: 'مركز إعدادات الإدارة',
    subtitle: 'مكان واحد لمراجعة صحة النظام وتعديل المحتوى العام والوصول السريع لأدوات الإدارة.',
    refresh: 'تحديث الحالة',
    refreshing: 'جارٍ التحديث...',
    saveFooter: 'حفظ الفوتر',
    saving: 'جارٍ الحفظ...',
    saved: 'تم حفظ إعدادات الفوتر.',
    saveError: 'تعذر حفظ إعدادات الفوتر.',
    apiHealth: 'حالة API',
    database: 'قاعدة البيانات',
    notifications: 'الإشعارات',
    content: 'المحتوى',
    accounts: 'الحسابات',
    operations: 'العمليات',
    accessSection: 'الصلاحيات والمشاريع',
    accessHint: 'مرجع واضح لمسارات مشروع المدارس وحدود المدير الإقليمي والفني بعد تحديث دورة التعيين.',
    schoolProjectAccess: 'صلاحية مشروع المدارس',
    schoolProjectRole: 'الإدارة ومدير العمليات',
    schoolProjectAccessHint: 'إنشاء المشروع والتخطيط واستيراد المدارس وإنشاء فرق التنفيذ والتوزيع وربط حسابات العميل متاح للإدارة ومدير العمليات.',
    regionalManagerAccess: 'المدير الفني الإقليمي',
    regionalManagerScope: 'الفريق الإقليمي المرتبط فقط',
    regionalManagerAccessHint: 'يعمل بحساب فني قائد؛ يستلم الطلب من العمليات ثم ينفذه أو يفوضه لعضو مرتبط بفريقه فقط.',
    technicianMemberAccess: 'الفني العضو',
    technicianMemberScope: 'الطلبات المسندة إليه فقط',
    technicianMemberAccessHint: 'ينقل المدارس المسندة لفريقه فقط بين مراحل التنفيذ مع الدليل، ولا يملك إنشاء الفرق أو التوزيع أو إعدادات الإدارة.',
    projectCustomerAccess: 'عميل المشروع',
    projectCustomerScope: 'المشاريع المرتبطة صراحة فقط',
    projectCustomerAccessHint: 'متابعة للقراءة فقط للنسب والمدارس والملاحظات العامة والأدلة المعلّمة للعميل؛ دون الملاحظات الداخلية أو بيانات الفرق.',
    manageSchoolProject: 'فتح مشروع المدارس',
    manageRoleAccounts: 'إدارة الحسابات والربط',
    systemSection: 'صحة النظام',
    contentSection: 'محتوى الموقع',
    catalogSection: 'كتالوج المكيفات',
    toolsSection: 'أدوات الإدارة',
    connectionsSection: 'الاتصالات',
    assignmentSection: 'التعيين الذكي',
    infraSection: 'البنية الحالية',
    systemHint: 'قراءة سريعة لأهم الخدمات قبل تعديل الإعدادات.',
    contentHint: 'الإعدادات العامة التي تظهر للزوار في الموقع.',
    catalogHint: 'إدارة أنواع المكيفات المركزية المستخدمة في الطلبات والفلاتر.',
    toolsHint: 'اختصارات لأكثر مسارات الإدارة استخدامًا.',
    connectionsHint: 'مصادر الطلبات الخارجية التي تغذي لوحة العمليات وتطبيق الفنيين.',
    assignmentHint: 'تحكم مركزي في قرار التعيين التلقائي قبل تشغيل زر التعيين الذكي.',
    infraHint: 'ملخص القرار التشغيلي الحالي حتى لا تتداخل مسارات D1 و Supabase.',
    webPushEnabled: 'Web Push مفعل',
    webPushDisabled: 'Web Push غير مفعل',
    providerD1: 'D1 لم يعد مسار الإنتاج الأساسي، ويستخدم فقط كمرجع توافق قديم.',
    providerSupabase: 'الإنتاج يعمل على Supabase عبر Worker وطبقة REST/Repository.',
    apiOnline: 'متصل',
    apiOffline: 'يحتاج مراجعة',
    totalOrders: 'إجمالي الطلبات',
    activeOrders: 'طلبات نشطة',
    technicians: 'الفنيون',
    homepage: 'محرر الصفحة الرئيسية',
    homepageHint: 'تحكم في الهيرو والخدمات والمعرض وبيانات التواصل.',
    operationsDate: 'تاريخ التشغيل والتقارير',
    operationsDateHint: 'إدارة يوم التشغيل وتصدير تقارير نهاية اليوم.',
    accountControl: 'إدارة الحسابات والبرامج',
    accountHint: 'إنشاء الحسابات وربط صلاحيات مساحات العمل والأجهزة.',
    operationsWorkspace: 'واجهة مدير العمليات',
    operationsHint: 'متابعة الطلبات والفنيين والتعيينات اليومية.',
    todayWorkspace: 'مركز مهام اليوم',
    auditLogs: 'Audit Logs',
    auditLogsHint: 'مراجعة الدخول وتعديل الطلبات وتعيين الفنيين.',
    todayHint: 'ترتيب الأولويات اليومية ومعالجة الطلبات المفتوحة.',
    excelImport: 'مزامنة الإكسل',
    excelImportHint: 'رفع ملف الطلبات والتحقق منه قبل التسليم للتشغيل.',
    orderSources: 'مصادر الطلبات',
    orderSourcesHint: 'إدارة اتصال زامل والمزامنة اليدوية أو التلقائية.',
    smartAssignmentTool: 'إعدادات التعيين الذكي',
    smartAssignmentToolHint: 'تشغيل أو إيقاف التعيين التلقائي وضبط قواعد القرار.',
    assignmentSettingsTitle: 'إعدادات التعيين التلقائي الذكي',
    assignmentSettingsHint: 'هذه الإعدادات هي المصدر الهندسي الذي يقرأه زر التعيين الذكي قبل تنفيذ /auto-assign.',
    assignmentSettingsEnabled: 'حالة التعيين التلقائي',
    assignmentStatusOn: 'مفعل',
    assignmentStatusOff: 'متوقف',
    assignmentTurnOn: 'تشغيل التعيين',
    assignmentTurnOff: 'إيقاف التعيين',
    assignmentExecutionMode: 'طريقة التشغيل',
    assignmentExecutionManual: 'يدوي من لوحة تعيين الطلبات',
    assignmentExecutionVps: 'تلقائي عبر VPS',
    assignmentAutomationInterval: 'الفاصل بين دورات VPS',
    assignmentAutomationMinutes: 'دقيقة',
    assignmentRunOnNewOrders: 'التشغيل فور وصول طلبات جديدة',
    assignmentLastAutomaticRun: 'آخر دورة تلقائية',
    assignmentRunNever: 'لم تعمل بعد',
    assignmentRunRunning: 'قيد التشغيل',
    assignmentRunSuccess: 'نجحت',
    assignmentRunPartial: 'نجاح جزئي',
    assignmentRunFailed: 'فشلت',
    assignmentRunSkipped: 'تم تخطيها',
    assignmentRunAssigned: 'تم تعيينها',
    assignmentRunScanned: 'تم فحصها',
    assignmentSettingsMode: 'طريقة التعيين',
    assignmentDateRange: 'نطاق التاريخ',
    assignmentDateToday: 'اليوم فقط',
    assignmentDateTodayTomorrow: 'اليوم والغد',
    assignmentModeExcelCode: 'كود الإكسل فقط',
    assignmentModeExcelThenCoverage: 'كود الإكسل ثم مدن فرق التركيب',
    assignmentModeCoverageOnly: 'مدن فرق التركيب فقط',
    assignmentSmartCoverage: 'تحسين الاختيار بالتغطية الذكية للأحياء',
    assignmentRespectAvailability: 'احترام توفر المنطقة',
    assignmentRespectTeamAvailability: 'احترام حالة توفر الفريق',
    assignmentRespectCapacity: 'احترام السعة اليومية للمكيفات',
    assignmentAllowOverCapacity: 'السماح بتجاوز السعة عند عدم وجود بديل',
    assignmentReviewUncertain: 'تحويل الحالات غير المؤكدة للمراجعة',
    assignmentOptionLabels: {
      smartCoverageEnabled: 'تحسين الاختيار بالتغطية الذكية للأحياء',
      respectAreaAvailability: 'احترام توفر المنطقة',
      respectTeamAvailability: 'احترام حالة توفر الفريق',
      respectDailyCapacity: 'احترام السعة اليومية للمكيفات',
      allowOverCapacityFallback: 'السماح بتجاوز السعة عند عدم وجود بديل',
      reviewUncertainMatches: 'تحويل الحالات غير المؤكدة للمراجعة',
      runOnNewOrders: 'التشغيل فور وصول طلبات جديدة',
    },
    assignmentStrictness: 'درجة الصرامة',
    assignmentStrictConservative: 'محافظ',
    assignmentStrictBalanced: 'متوازن',
    assignmentStrictAggressive: 'هجومي',
    assignmentSettingsSaved: 'تم حفظ إعدادات التعيين.',
    assignmentSettingsSave: 'حفظ إعدادات التعيين',
    assignmentSettingsSaveError: 'تعذر حفظ إعدادات التعيين.',
    assignmentUpdatedAt: 'آخر تحديث',
    zamilSource: 'مصدر طلبات الزامل',
    zamilSourceHint: 'يجلب ملف طلبات زامل، ينشئ مهمة استيراد، ثم يعالجها في الخلفية بدون تحميل قائمة داخل المتصفح.',
    technicianQueue: 'طابور تطبيق الفنيين',
    technicianQueueHint: 'يعالج أوامر الإغلاق أو التحديث التي أرسلها تطبيق الفنيين ولم تُزامن بعد.',
    processQueue: 'معالجة الطابور',
    processingQueue: 'جارٍ معالجة الطابور...',
    queuePending: 'معلقة',
    queueProcessing: 'قيد المعالجة',
    queueCompleted: 'مكتملة',
    queueFailed: 'فاشلة',
    queueLastUpdated: 'آخر تحديث للطابور',
    queueProcessed: 'تمت معالجة الطابور.',
    queueProcessError: 'تعذرت معالجة الطابور.',
    manualSync: 'تحديث ذكي الآن',
    fullSync: 'مزامنة كاملة',
    fullSyncConfirm: 'المزامنة الكاملة تفحص جميع طلبات زامل وقد تستغرق عدة دقائق. هل تريد المتابعة؟',
    smartSyncHint: 'التحديث الذكي يجلب الجديد والحالات النشطة ويصالح طلبات اليوم والقريبة دون إعادة معالجة كامل السجل.',
    syncing: 'جارٍ المزامنة...',
    autoSync: 'المزامنة التلقائية كل 30 دقيقة',
    autoSyncOn: 'مفعلة',
    autoSyncOff: 'غير مفعلة',
    enableAutoSync: 'تفعيل',
    disableAutoSync: 'إيقاف',
    lastSync: 'آخر مزامنة',
    neverSynced: 'لم تتم بعد',
    sourceReady: 'جاهز',
    sourceError: 'يحتاج مراجعة',
    sourceSyncSaved: 'تم تحديث إعداد المزامنة.',
    sourceSyncDone: 'تم تنفيذ مزامنة الزامل.',
    sourceSyncError: 'تعذر تنفيذ مزامنة الزامل.',
    importProgress: 'تقدم الاستيراد',
    importRows: 'الصفوف',
    importRemaining: 'المتبقي',
    importChunks: 'الدفعات',
    importAttempts: 'أعلى عدد محاولات',
    importRunning: 'قيد المعالجة',
    importFailed: 'فشل الاستيراد',
    importAutoResume: 'تُعالج المهمة النشطة عبر معالج زامل المستقل خارج Worker.',
    syncHealth: 'صحة المزامنة',
    syncHealthy: 'تعمل',
    syncRunning: 'قيد التشغيل',
    syncStale: 'متأخرة',
    syncFailed: 'فشلت',
    syncIdle: 'بانتظار التشغيل',
    syncUnknown: 'غير معروفة',
    lastSuccessfulSync: 'آخر نجاح',
    lastFailedSync: 'آخر فشل',
    recentSyncRuns: 'آخر التشغيلات',
    syncMode: 'النمط',
    syncFull: 'كاملة',
    syncSmart: 'ذكية',
    syncQueued: 'في الطابور',
    retrySync: 'إعادة المحاولة',
    currentProvider: 'مزود الإنتاج الحالي',
    targetProvider: 'المسار المستهدف',
    writeSafety: 'حماية الكتابة',
    writeSafetyHint: 'كل مسار كتابة حساس يجب أن يمر عبر Worker وRepository قبل Supabase.',
    open: 'فتح',
    footerTitle: 'إعدادات الفوتر',
    aboutText: 'نص التعريف',
    copyrightText: 'حقوق النشر',
    usefulLinks: 'روابط مفيدة',
    customerServiceLinks: 'روابط خدمة العملاء',
    socialLinks: 'روابط التواصل',
    linkHelp: 'كل سطر بصيغة: النص | الرابط',
    socialHelp: 'كل سطر بصيغة: المنصة | الرابط',
    deviceCatalogTitle: 'قائمة الأجهزة المتاحة',
    deviceCatalogHint: 'تُستخدم هذه القائمة في نموذج إضافة الطلبات وتُحدَّث من قبل الإدارة.',
    deviceCatalogPlaceholder: 'أدخل كل جهاز في سطر جديد',
    deviceCatalogSave: 'حفظ قائمة الأجهزة',
    deviceCatalogSaved: 'تم حفظ قائمة الأجهزة.',
    deviceCatalogError: 'تعذر حفظ قائمة الأجهزة.',
  },
  en: {
    eyebrow: 'System settings',
    title: 'Admin settings center',
    subtitle: 'One place to review system health, edit public content, and jump to admin tools.',
    refresh: 'Refresh status',
    refreshing: 'Refreshing...',
    saveFooter: 'Save footer',
    saving: 'Saving...',
    saved: 'Footer settings saved.',
    saveError: 'Unable to save footer settings.',
    apiHealth: 'API health',
    database: 'Database',
    notifications: 'Notifications',
    content: 'Content',
    accounts: 'Accounts',
    operations: 'Operations',
    accessSection: 'Access and roles',
    accessHint: 'A clear reference for school project routes and the current regional manager and technician boundaries.',
    schoolProjectAccess: 'School project access',
    schoolProjectRole: 'Administration and operations manager',
    schoolProjectAccessHint: 'Project setup, planning, school import, execution teams, assignment, and customer account links are limited to administration and operations managers.',
    regionalManagerAccess: 'Regional technician manager',
    regionalManagerScope: 'Linked regional team only',
    regionalManagerAccessHint: 'Uses a lead technician account; receives work from operations and may execute it or delegate only to a linked team member.',
    technicianMemberAccess: 'Technician member',
    technicianMemberScope: 'Assigned orders only',
    technicianMemberAccessHint: 'Can move only schools assigned to an active project team through evidence-backed stages, without team creation, bulk assignment, or admin settings.',
    projectCustomerAccess: 'Project customer',
    projectCustomerScope: 'Explicitly linked projects only',
    projectCustomerAccessHint: 'Read-only progress, schools, public notes, and client-visible evidence; internal notes and team identities remain hidden.',
    manageSchoolProject: 'Open school project',
    manageRoleAccounts: 'Manage accounts and links',
    systemSection: 'System health',
    contentSection: 'Site content',
    catalogSection: 'AC catalog',
    toolsSection: 'Admin tools',
    connectionsSection: 'Connections',
    assignmentSection: 'Smart assignment',
    infraSection: 'Current infrastructure',
    systemHint: 'Quick service checks before changing settings.',
    contentHint: 'Public settings shown to visitors across the site.',
    catalogHint: 'Manage the centralized AC types used by order forms and filters.',
    toolsHint: 'Shortcuts to the most used admin workflows.',
    connectionsHint: 'External order sources feeding operations and the technician app.',
    assignmentHint: 'Central control for automatic assignment before running smart assignment.',
    infraHint: 'Current operating decision so D1 and Supabase paths do not overlap.',
    webPushEnabled: 'Web Push enabled',
    webPushDisabled: 'Web Push disabled',
    providerD1: 'D1 is no longer the primary production path and remains only as a legacy compatibility reference.',
    providerSupabase: 'Production runs on Supabase through the Worker and REST/Repository layer.',
    apiOnline: 'Online',
    apiOffline: 'Needs review',
    totalOrders: 'Total orders',
    activeOrders: 'Active orders',
    technicians: 'Technicians',
    homepage: 'Homepage editor',
    homepageHint: 'Manage hero, services, gallery, and contact content.',
    operationsDate: 'Operational date and reports',
    operationsDateHint: 'Manage the operating day and end-of-day reports.',
    accountControl: 'Accounts and programs',
    accountHint: 'Create accounts and manage workspace/device access.',
    operationsWorkspace: 'Operations workspace',
    operationsHint: 'Review orders, technicians, and daily assignments.',
    todayWorkspace: 'Today command center',
    todayHint: 'Prioritize daily execution and handle open service orders.',
    auditLogs: 'Audit Logs',
    auditLogsHint: 'Review logins, order changes, and technician assignments.',
    excelImport: 'Excel sync',
    excelImportHint: 'Upload and validate order files before operations handoff.',
    orderSources: 'Order sources',
    orderSourcesHint: 'Manage Zamil connection and manual or automatic sync.',
    smartAssignmentTool: 'Smart assignment settings',
    smartAssignmentToolHint: 'Turn automatic assignment on or off and tune decision rules.',
    assignmentSettingsTitle: 'Smart automatic assignment settings',
    assignmentSettingsHint: 'These settings are the operational source read by /auto-assign before it runs.',
    assignmentSettingsEnabled: 'Automatic assignment state',
    assignmentStatusOn: 'Enabled',
    assignmentStatusOff: 'Disabled',
    assignmentTurnOn: 'Turn on assignment',
    assignmentTurnOff: 'Turn off assignment',
    assignmentExecutionMode: 'Execution mode',
    assignmentExecutionManual: 'Manual from the assignments board',
    assignmentExecutionVps: 'Automatic on VPS',
    assignmentAutomationInterval: 'VPS run interval',
    assignmentAutomationMinutes: 'minutes',
    assignmentRunOnNewOrders: 'Run when new orders arrive',
    assignmentLastAutomaticRun: 'Last automatic run',
    assignmentRunNever: 'Not run yet',
    assignmentRunRunning: 'Running',
    assignmentRunSuccess: 'Succeeded',
    assignmentRunPartial: 'Partially succeeded',
    assignmentRunFailed: 'Failed',
    assignmentRunSkipped: 'Skipped',
    assignmentRunAssigned: 'Assigned',
    assignmentRunScanned: 'Scanned',
    assignmentSettingsMode: 'Assignment mode',
    assignmentDateRange: 'Date range',
    assignmentDateToday: 'Today only',
    assignmentDateTodayTomorrow: 'Today and tomorrow',
    assignmentModeExcelCode: 'Excel code only',
    assignmentModeExcelThenCoverage: 'Excel code, then installation team cities',
    assignmentModeCoverageOnly: 'Installation team cities only',
    assignmentSmartCoverage: 'Improve ranking with smart district coverage',
    assignmentRespectAvailability: 'Respect area availability',
    assignmentRespectTeamAvailability: 'Respect team availability status',
    assignmentRespectCapacity: 'Respect daily AC capacity',
    assignmentAllowOverCapacity: 'Allow over-capacity fallback',
    assignmentReviewUncertain: 'Review uncertain matches',
    assignmentOptionLabels: {
      smartCoverageEnabled: 'Improve ranking with smart district coverage',
      respectAreaAvailability: 'Respect area availability',
      respectTeamAvailability: 'Respect team availability status',
      respectDailyCapacity: 'Respect daily AC capacity',
      allowOverCapacityFallback: 'Allow over-capacity fallback',
      reviewUncertainMatches: 'Review uncertain matches',
      runOnNewOrders: 'Run when new orders arrive',
    },
    assignmentStrictness: 'Strictness',
    assignmentStrictConservative: 'Conservative',
    assignmentStrictBalanced: 'Balanced',
    assignmentStrictAggressive: 'Aggressive',
    assignmentSettingsSaved: 'Assignment settings saved.',
    assignmentSettingsSave: 'Save assignment settings',
    assignmentSettingsSaveError: 'Unable to save assignment settings.',
    assignmentUpdatedAt: 'Last updated',
    zamilSource: 'Zamil order source',
    zamilSourceHint: 'Fetches the Zamil orders export, creates an import job, then processes it in the background without loading a list in the browser.',
    technicianQueue: 'Technician app queue',
    technicianQueueHint: 'Processes pending close/update actions sent by the technician app before they reached Zamil.',
    processQueue: 'Process queue',
    processingQueue: 'Processing queue...',
    queuePending: 'Pending',
    queueProcessing: 'Processing',
    queueCompleted: 'Completed',
    queueFailed: 'Failed',
    queueLastUpdated: 'Queue last updated',
    queueProcessed: 'Queue processed.',
    queueProcessError: 'Unable to process queue.',
    manualSync: 'Smart refresh now',
    fullSync: 'Full sync',
    fullSyncConfirm: 'A full sync scans every Zamil order and may take several minutes. Continue?',
    smartSyncHint: 'Smart refresh fetches recent and active orders, then reconciles today and nearby tasks without reprocessing the full history.',
    syncing: 'Syncing...',
    autoSync: 'Auto sync every 30 minutes',
    autoSyncOn: 'Enabled',
    autoSyncOff: 'Disabled',
    enableAutoSync: 'Enable',
    disableAutoSync: 'Disable',
    lastSync: 'Last sync',
    neverSynced: 'Never',
    sourceReady: 'Ready',
    sourceError: 'Needs review',
    sourceSyncSaved: 'Sync setting updated.',
    sourceSyncDone: 'Zamil sync completed.',
    sourceSyncError: 'Unable to sync Zamil.',
    importProgress: 'Import progress',
    importRows: 'Rows',
    importRemaining: 'Remaining',
    importChunks: 'Chunks',
    importAttempts: 'Max attempts',
    importRunning: 'Processing',
    importFailed: 'Import failed',
    importAutoResume: 'Active jobs are processed by the independent Zamil runner outside the Worker.',
    syncHealth: 'Sync health',
    syncHealthy: 'Healthy',
    syncRunning: 'Running',
    syncStale: 'Stale',
    syncFailed: 'Failed',
    syncIdle: 'Idle',
    syncUnknown: 'Unknown',
    lastSuccessfulSync: 'Last success',
    lastFailedSync: 'Last failure',
    recentSyncRuns: 'Recent runs',
    syncMode: 'Mode',
    syncFull: 'Full',
    syncSmart: 'Smart',
    syncQueued: 'Queued',
    retrySync: 'Retry',
    currentProvider: 'Current production provider',
    targetProvider: 'Target path',
    writeSafety: 'Write safety',
    writeSafetyHint: 'Every sensitive write path must go through the Worker and Repository layer before Supabase.',
    open: 'Open',
    footerTitle: 'Footer settings',
    aboutText: 'About text',
    copyrightText: 'Copyright text',
    usefulLinks: 'Useful links',
    customerServiceLinks: 'Customer service links',
    socialLinks: 'Social links',
    linkHelp: 'Use one line per item: label | url',
    socialHelp: 'Use one line per item: platform | url',
    deviceCatalogTitle: 'Available device catalog',
    deviceCatalogHint: 'This list powers the order intake form and is managed by administration.',
    deviceCatalogPlaceholder: 'Enter each device on a new line',
    deviceCatalogSave: 'Save device list',
    deviceCatalogSaved: 'Device list saved.',
    deviceCatalogError: 'Unable to save device list.',
  },
};

const initialStatus = {
  health: null,
  notifications: null,
  summary: null,
  homeSettings: null,
  orderSources: [],
  orderSourceQueues: {},
};

export default function AdminSettings() {
  const { lang } = useLang();
  const location = useLocation();
  const ui = copyMap[lang] || copyMap.ar;
  const [status, setStatus] = useState(initialStatus);
  const [assignmentSettings, setAssignmentSettings] = useState(defaultAssignmentSettings);
  const [footerForm, setFooterForm] = useState({
    aboutText: '',
    copyrightText: '',
    usefulLinks: '',
    customerServiceLinks: '',
    socialLinks: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deviceCatalog, setDeviceCatalog] = useState({ revision: 1, deviceTypes: [], auditEvents: [] });
  const [savingDeviceCatalog, setSavingDeviceCatalog] = useState(false);
  const [syncingSourceId, setSyncingSourceId] = useState('');
  const [processingQueueSourceId, setProcessingQueueSourceId] = useState('');
  const [updatingSourceId, setUpdatingSourceId] = useState('');
  const [savingAssignmentSettings, setSavingAssignmentSettings] = useState(false);
  const [activeSettingsSection, setActiveSettingsSection] = useState('assignment');

  const loadSettings = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
    }
    try {
      const [healthResult, notificationResult, summaryResult, homeResult, footerResult, orderSourcesResult, assignmentSettingsResult, deviceCatalogResult] = await Promise.allSettled([
        apiClient.get('/health'),
        notificationsService.getConfig(),
        coreRepository.operations.getSummary(),
        homeService.adminGet(),
        footerService.adminGet(),
        orderSourceService.list(),
        coreRepository.operations.getAssignmentSettings(),
        coreRepository.orderIntake?.getAdminDeviceCatalog?.() || Promise.resolve(null),
      ]);

      const footer = footerResult.status === 'fulfilled' ? footerResult.value.data?.footer || {} : {};
      const nextAssignmentSettings = assignmentSettingsResult.status === 'fulfilled'
        ? assignmentSettingsResult.value?.assignmentSettings || defaultAssignmentSettings
        : defaultAssignmentSettings;
      setAssignmentSettings(normalizeAssignmentSettings(nextAssignmentSettings));
      if (deviceCatalogResult.status === 'fulfilled') {
        setDeviceCatalog(deviceCatalogResult.value);
      }
      setFooterForm({
        aboutText: footer.aboutText || '',
        copyrightText: footer.copyrightText || '',
        usefulLinks: linksToLines(footer.usefulLinks, 'label'),
        customerServiceLinks: linksToLines(footer.customerServiceLinks, 'label'),
        socialLinks: linksToLines(footer.socialLinks, 'platform'),
      });

      setStatus({
        health: healthResult.status === 'fulfilled' ? healthResult.value.data : null,
        notifications: notificationResult.status === 'fulfilled' ? notificationResult.value.data : null,
        summary: summaryResult.status === 'fulfilled' ? summaryResult.value.data?.summary : null,
        homeSettings: homeResult.status === 'fulfilled' ? homeResult.value.data?.homeSettings : null,
        orderSources: orderSourcesResult.status === 'fulfilled' ? orderSourcesResult.value.data?.sources || [] : [],
        orderSourceQueues: orderSourcesResult.status === 'fulfilled' ? orderSourcesResult.value.data?.queues || {} : {},
      });
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    const nextSection = settingsSectionByHash[location.hash];
    if (nextSection) {
      setActiveSettingsSection(nextSection);
    }
  }, [location.hash]);

  const systemCards = useMemo(
    () => [
      {
        icon: FiShield,
        label: ui.apiHealth,
        value: status.health?.message === 'ok' ? ui.apiOnline : ui.apiOffline,
        tone: status.health?.message === 'ok' ? 'good' : 'warn',
      },
      {
        icon: FiDatabase,
        label: ui.database,
        value: 'Supabase',
        hint: ui.providerSupabase,
        tone: 'good',
      },
      {
        icon: FiBell,
        label: ui.notifications,
        value: status.notifications?.enabled ? ui.webPushEnabled : ui.webPushDisabled,
        tone: status.notifications?.enabled ? 'good' : 'warn',
      },
      {
        icon: FiGlobe,
        label: ui.operations,
        value: String(status.summary?.totalOrders ?? '-'),
        hint: `${ui.activeOrders}: ${status.summary?.activeOrders ?? '-'}`,
        tone: 'neutral',
      },
    ],
    [status, ui]
  );

  const quickLinks = [
    {
      icon: FiActivity,
      title: ui.operationsWorkspace,
      hint: ui.operationsHint,
      to: '/admin/operations',
    },
    {
      icon: FiCalendar,
      title: ui.todayWorkspace,
      hint: ui.todayHint,
      to: '/admin/daily',
    },
    {
      icon: FiUpload,
      title: ui.excelImport,
      hint: ui.excelImportHint,
      to: '/admin/excel-import',
    },
    {
      icon: FiLink,
      title: ui.orderSources,
      hint: ui.orderSourcesHint,
      to: '/admin/settings#admin-settings-connections',
    },
    {
      icon: FiSliders,
      title: ui.smartAssignmentTool,
      hint: ui.smartAssignmentToolHint,
      to: '/admin/settings#admin-settings-assignment',
    },
    {
      icon: FiEdit3,
      title: ui.homepage,
      hint: ui.homepageHint,
      to: '/admin/homepage',
    },
    {
      icon: FiUsers,
      title: ui.accountControl,
      hint: ui.accountHint,
      to: '/admin/accounts',
    },
    {
      icon: FiShield,
      title: ui.auditLogs,
      hint: ui.auditLogsHint,
      to: '/admin/audit-logs',
    },
    {
      icon: FiSettings,
      title: ui.operationsDate,
      hint: ui.operationsDateHint,
      to: '/admin/operations-date',
    },
  ];

  const infrastructureCards = [
    {
      label: ui.currentProvider,
      value: 'Supabase Postgres',
      hint: ui.providerSupabase,
    },
    {
      label: ui.targetProvider,
      value: 'Cloudflare Worker',
      hint: ui.writeSafetyHint,
    },
    {
      label: ui.writeSafety,
      value: 'Worker + Supabase',
      hint: ui.writeSafetyHint,
    },
  ];

  const accessCards = [
    {
      icon: FiDatabase,
      label: ui.schoolProjectAccess,
      value: ui.schoolProjectRole,
      hint: ui.schoolProjectAccessHint,
    },
    {
      icon: FiUsers,
      label: ui.regionalManagerAccess,
      value: ui.regionalManagerScope,
      hint: ui.regionalManagerAccessHint,
    },
    {
      icon: FiShield,
      label: ui.technicianMemberAccess,
      value: ui.technicianMemberScope,
      hint: ui.technicianMemberAccessHint,
    },
    {
      icon: FiEye,
      label: ui.projectCustomerAccess,
      value: ui.projectCustomerScope,
      hint: ui.projectCustomerAccessHint,
    },
  ];

  const settingsSections = [
    { key: 'access', label: ui.accessSection, hint: ui.accessHint },
    { key: 'assignment', label: ui.assignmentSection, hint: ui.assignmentHint },
    { key: 'connections', label: ui.connectionsSection, hint: ui.connectionsHint },
    { key: 'system', label: ui.systemSection, hint: ui.systemHint },
    { key: 'content', label: ui.contentSection, hint: ui.contentHint },
    { key: 'catalog', label: ui.catalogSection, hint: ui.catalogHint },
    { key: 'tools', label: ui.toolsSection, hint: ui.toolsHint },
    { key: 'infra', label: ui.infraSection, hint: ui.infraHint },
  ];

  const setFooterField = (key, value) => {
    setFooterForm((current) => ({ ...current, [key]: value }));
  };

  const setAssignmentField = (key, value) => {
    setAssignmentSettings((current) => ({ ...current, [key]: value }));
  };

  const zamilSource = useMemo(
    () => (Array.isArray(status.orderSources) ? status.orderSources : []).find((source) => source.sourceId === 'zamil') || {
      sourceId: 'zamil',
      displayName: 'Zamil',
      autoSyncEnabled: false,
      syncIntervalMinutes: 30,
      status: 'ready',
      lastSyncAt: null,
      lastSyncMessage: '',
    },
    [status.orderSources]
  );

  const zamilTechnicianQueue = status.orderSourceQueues?.zamilTechnician || {
    total: 0,
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    lastUpdatedAt: null,
    lastError: '',
  };

  const zamilImportProgress = zamilSource.activeImportJob || null;
  const zamilSyncHealth = zamilSource.syncHealth || {};
  const zamilImportActive = Boolean(
    zamilImportProgress?.id
      && !['completed', 'failed'].includes(String(zamilImportProgress.status || '').toLowerCase())
  );
  const zamilSyncHealthStatus = String(zamilSyncHealth.status || '').toLowerCase();
  const zamilSyncActive = Boolean(zamilImportActive || zamilSyncHealth.isRunning);
  const zamilCardTone = ['failed', 'stale', 'unknown'].includes(zamilSyncHealthStatus) || zamilSource.status === 'error'
    ? 'warn'
    : 'good';
  const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
  const formatNumber = (value) => Number(value || 0).toLocaleString(locale);
  const formatDateTime = (value) => value ? new Date(value).toLocaleString(locale) : ui.neverSynced;
  const assignmentRunStatusLabel = (value) => {
    const labels = {
      never: ui.assignmentRunNever,
      running: ui.assignmentRunRunning,
      success: ui.assignmentRunSuccess,
      partial: ui.assignmentRunPartial,
      failed: ui.assignmentRunFailed,
      skipped: ui.assignmentRunSkipped,
    };
    return labels[String(value || 'never')] || ui.assignmentRunNever;
  };
  const syncStatusLabel = (statusValue) => {
    const normalized = String(statusValue || '').toLowerCase();
    if (normalized === 'healthy' || normalized === 'completed') return ui.syncHealthy;
    if (normalized === 'running') return ui.syncRunning;
    if (normalized === 'queued') return ui.syncQueued;
    if (normalized === 'stale') return ui.syncStale;
    if (normalized === 'failed') return ui.syncFailed;
    if (normalized === 'idle') return ui.syncIdle;
    return ui.syncUnknown;
  };
  const syncModeLabel = (modeValue) => {
    const normalized = String(modeValue || '').toLowerCase();
    if (normalized === 'full') return ui.syncFull;
    if (normalized === 'smart') return ui.syncSmart;
    return normalized || '-';
  };

  useEffect(() => {
    if (!zamilSyncActive) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      loadSettings({ silent: true });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [loadSettings, zamilSyncActive, zamilImportProgress?.id, zamilSyncHealth.currentRun?.id]);

  const updateOrderSourceState = (nextSource) => {
    setStatus((current) => ({
      ...current,
      orderSources: [
        ...(Array.isArray(current.orderSources) ? current.orderSources : []).filter((source) => source.sourceId !== nextSource.sourceId),
        nextSource,
      ],
    }));
  };

  const setZamilAutoSync = async (enabled) => {
    if (Boolean(zamilSource.autoSyncEnabled) === Boolean(enabled)) {
      return;
    }
    setUpdatingSourceId('zamil');
    try {
      const response = await orderSourceService.update('zamil', { autoSyncEnabled: Boolean(enabled) });
      if (response.data?.source) {
        updateOrderSourceState(response.data.source);
      }
      toast.success(ui.sourceSyncSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.sourceSyncError);
    } finally {
      setUpdatingSourceId('');
    }
  };

  const syncZamilSource = async (mode = 'smart') => {
    if (mode === 'full' && !window.confirm(ui.fullSyncConfirm)) {
      return;
    }
    setSyncingSourceId('zamil');
    try {
      const response = await orderSourceService.sync('zamil', { mode });
      if (response.data?.source) {
        updateOrderSourceState(response.data.source);
      }
      loadSettings({ silent: true });
      toast.success(response.data?.sync?.message || ui.sourceSyncDone);
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.sourceSyncError);
    } finally {
      setSyncingSourceId('');
    }
  };

  const processZamilQueue = async () => {
    setProcessingQueueSourceId('zamil');
    try {
      const response = await orderSourceService.processQueue('zamil');
      if (response.data?.queue?.after) {
        setStatus((current) => ({
          ...current,
          orderSourceQueues: {
            ...(current.orderSourceQueues || {}),
            zamilTechnician: response.data.queue.after,
          },
        }));
      }
      toast.success(response.data?.queue?.message || ui.queueProcessed);
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.queueProcessError);
    } finally {
      setProcessingQueueSourceId('');
    }
  };

  const saveAssignmentSettings = async (nextSettings = assignmentSettings) => {
    setSavingAssignmentSettings(true);
    try {
      const data = await coreRepository.operations.updateAssignmentSettings(nextSettings);
      setAssignmentSettings(normalizeAssignmentSettings(data.assignmentSettings || nextSettings));
      toast.success(ui.assignmentSettingsSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || ui.assignmentSettingsSaveError);
    } finally {
      setSavingAssignmentSettings(false);
    }
  };

  const toggleAssignmentSettings = (enabled) => {
    const nextSettings = { ...assignmentSettings, enabled: Boolean(enabled) };
    setAssignmentSettings(nextSettings);
    saveAssignmentSettings(nextSettings);
  };

  const saveDeviceCatalog = async (event) => {
    event.preventDefault();
    setSavingDeviceCatalog(true);
    try {
      const result = await coreRepository.orderIntake.updateAdminDeviceCatalog({
        expectedRevision: deviceCatalog.revision,
        items: deviceCatalog.deviceTypes,
      });
      setDeviceCatalog(result);
      toast.success(ui.deviceCatalogSaved);
    } catch (error) {
      toast.error(error?.message || ui.deviceCatalogError);
    } finally {
      setSavingDeviceCatalog(false);
    }
  };

  const updateDeviceType = (index, patch) => setDeviceCatalog((current) => ({
    ...current,
    deviceTypes: current.deviceTypes.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
  }));

  const addDeviceType = () => setDeviceCatalog((current) => ({
    ...current,
    deviceTypes: [...current.deviceTypes, { code: `device_${current.deviceTypes.length + 1}`, nameAr: '', nameEn: '', acType: 'other', isActive: true, sortOrder: (current.deviceTypes.length + 1) * 10 }],
  }));

  const saveFooter = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        aboutText: footerForm.aboutText,
        copyrightText: footerForm.copyrightText,
        usefulLinks: linesToLinks(footerForm.usefulLinks, 'label'),
        customerServiceLinks: linesToLinks(footerForm.customerServiceLinks, 'label'),
        socialLinks: linesToLinks(footerForm.socialLinks, 'platform'),
      };
      const response = await footerService.update(payload);
      const footer = response.data?.footer || payload;
      setFooterForm({
        aboutText: footer.aboutText || '',
        copyrightText: footer.copyrightText || '',
        usefulLinks: linksToLines(footer.usefulLinks, 'label'),
        customerServiceLinks: linksToLines(footer.customerServiceLinks, 'label'),
        socialLinks: linksToLines(footer.socialLinks, 'platform'),
      });
      toast.success(ui.saved);
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.saveError);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="page-shell admin-settings-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="panel admin-settings-hero">
        <div className="section-heading">
          <p className="eyebrow">{ui.eyebrow}</p>
          <h1>{ui.title}</h1>
          <p className="section-subtitle">{ui.subtitle}</p>
        </div>
        <button className="btn-light" disabled={loading} onClick={loadSettings} type="button">
          <FiRefreshCw aria-hidden="true" />
          {loading ? ui.refreshing : ui.refresh}
        </button>
      </div>

      <nav className="admin-settings-section-nav" aria-label={ui.title}>
        {settingsSections.map((section) => (
          <button
            aria-current={activeSettingsSection === section.key ? 'page' : undefined}
            className={activeSettingsSection === section.key ? 'active' : ''}
            key={section.key}
            onClick={() => setActiveSettingsSection(section.key)}
            type="button"
          >
            <span>{section.label}</span>
            <small>{section.hint}</small>
          </button>
        ))}
      </nav>

      {activeSettingsSection === 'access' ? (
      <section className="panel admin-settings-section" id="admin-settings-access">
        <div className="panel-header">
          <div>
            <p className="eyebrow">{ui.accessSection}</p>
            <h2>{ui.accessSection}</h2>
            <p>{ui.accessHint}</p>
          </div>
        </div>
        <div className="admin-settings-status-grid admin-settings-access-grid">
          {accessCards.map((item) => {
            const Icon = item.icon;
            return (
              <article className="admin-settings-status-card neutral" key={item.label}>
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                <small>{item.hint}</small>
              </article>
            );
          })}
        </div>
        <div className="helper-actions admin-settings-access-actions">
          <Link className="btn-primary" to="/admin/projects">{ui.manageSchoolProject}</Link>
          <Link className="btn-light" to="/admin/accounts">{ui.manageRoleAccounts}</Link>
        </div>
      </section>
      ) : null}

      {activeSettingsSection === 'assignment' ? (
      <section className="panel admin-settings-section admin-settings-assignment-panel" id="admin-settings-assignment">
        <div className="panel-header">
          <div>
            <p className="eyebrow">{ui.assignmentSection}</p>
            <h2>{ui.assignmentSettingsTitle}</h2>
            <p>{ui.assignmentSettingsHint}</p>
          </div>
          <div className={`admin-settings-assignment-state ${assignmentSettings.enabled ? 'enabled' : 'disabled'}`}>
            <FiPower aria-hidden="true" />
            <span>{ui.assignmentSettingsEnabled}</span>
            <strong>{assignmentSettings.enabled ? ui.assignmentStatusOn : ui.assignmentStatusOff}</strong>
            <small>{ui.assignmentUpdatedAt}: {assignmentSettings.updatedAt ? formatDateTime(assignmentSettings.updatedAt) : ui.neverSynced}</small>
          </div>
        </div>
        <div className="admin-settings-assignment-actions">
          <button
            className="btn-secondary"
            disabled={savingAssignmentSettings || assignmentSettings.enabled}
            onClick={() => toggleAssignmentSettings(true)}
            type="button"
          >
            <FiPower aria-hidden="true" />
            {savingAssignmentSettings && !assignmentSettings.enabled ? ui.saving : ui.assignmentTurnOn}
          </button>
          <button
            className="btn-danger"
            disabled={savingAssignmentSettings || !assignmentSettings.enabled}
            onClick={() => toggleAssignmentSettings(false)}
            type="button"
          >
            <FiPower aria-hidden="true" />
            {savingAssignmentSettings && assignmentSettings.enabled ? ui.saving : ui.assignmentTurnOff}
          </button>
        </div>
        <div className="admin-settings-field-grid">
          <label className="admin-settings-field">
            <span>{ui.assignmentExecutionMode}</span>
            <select className="input" value={assignmentSettings.executionMode} onChange={(event) => setAssignmentField('executionMode', event.target.value)}>
              <option value="manual">{ui.assignmentExecutionManual}</option>
              <option value="vps_automatic">{ui.assignmentExecutionVps}</option>
            </select>
          </label>
          <label className="admin-settings-field">
            <span>{ui.assignmentAutomationInterval}</span>
            <select
              className="input"
              disabled={assignmentSettings.executionMode !== 'vps_automatic'}
              value={assignmentSettings.automationIntervalMinutes}
              onChange={(event) => setAssignmentField('automationIntervalMinutes', Number(event.target.value))}
            >
              {[5, 10, 15, 30, 60, 120].map((minutes) => (
                <option key={minutes} value={minutes}>{minutes} {ui.assignmentAutomationMinutes}</option>
              ))}
            </select>
          </label>
          <label className="admin-settings-field">
            <span>{ui.assignmentSettingsMode}</span>
            <select className="input" value={assignmentSettings.mode} onChange={(event) => setAssignmentField('mode', event.target.value)}>
              <option value="excel_code">{ui.assignmentModeExcelCode}</option>
              <option value="excel_then_coverage">{ui.assignmentModeExcelThenCoverage}</option>
              <option value="coverage_only">{ui.assignmentModeCoverageOnly}</option>
            </select>
          </label>
          <label className="admin-settings-field">
            <span>{ui.assignmentStrictness}</span>
            <select className="input" value={assignmentSettings.strictness} onChange={(event) => setAssignmentField('strictness', event.target.value)}>
              <option value="conservative">{ui.assignmentStrictConservative}</option>
              <option value="balanced">{ui.assignmentStrictBalanced}</option>
              <option value="aggressive">{ui.assignmentStrictAggressive}</option>
            </select>
          </label>
          <label className="admin-settings-field">
            <span>{ui.assignmentDateRange}</span>
            <select className="input" value={assignmentSettings.dateRange} onChange={(event) => setAssignmentField('dateRange', event.target.value)}>
              <option value="today">{ui.assignmentDateToday}</option>
              <option value="today_tomorrow">{ui.assignmentDateTodayTomorrow}</option>
            </select>
          </label>
        </div>
        <div className={`admin-settings-assignment-run ${assignmentSettings.lastAutomaticRunStatus || 'never'}`}>
          <FiActivity aria-hidden="true" />
          <div>
            <span>{ui.assignmentLastAutomaticRun}</span>
            <strong>{assignmentRunStatusLabel(assignmentSettings.lastAutomaticRunStatus)}</strong>
            <small>{assignmentSettings.lastAutomaticRunAt ? formatDateTime(assignmentSettings.lastAutomaticRunAt) : ui.assignmentRunNever}</small>
          </div>
          {assignmentSettings.lastAutomaticRunSummary ? (
            <div className="admin-settings-assignment-run-summary">
              <span>{ui.assignmentRunScanned}: {formatNumber(assignmentSettings.lastAutomaticRunSummary.scannedCount)}</span>
              <span>{ui.assignmentRunAssigned}: {formatNumber(assignmentSettings.lastAutomaticRunSummary.assignedCount)}</span>
            </div>
          ) : null}
          {assignmentSettings.lastAutomaticRunError ? <small className="error-text">{assignmentSettings.lastAutomaticRunError}</small> : null}
        </div>
        <div className="admin-settings-assignment-options">
          {assignmentDecisionOptionKeys.map((key) => (
            <label className={`admin-settings-assignment-option ${assignmentSettings[key] ? 'active' : ''}`} key={key}>
              <input checked={Boolean(assignmentSettings[key])} onChange={(event) => setAssignmentField(key, event.target.checked)} type="checkbox" />
              <span>{ui.assignmentOptionLabels[key]}</span>
            </label>
          ))}
        </div>
        <button className="btn-primary" disabled={savingAssignmentSettings} onClick={() => saveAssignmentSettings()} type="button">
          <FiSave aria-hidden="true" />
          {savingAssignmentSettings ? ui.saving : ui.assignmentSettingsSave}
        </button>
      </section>
      ) : null}

      {activeSettingsSection === 'system' ? (
      <section className="panel admin-settings-section" id="admin-settings-system">
        <div className="panel-header">
          <div>
            <p className="eyebrow">{ui.systemSection}</p>
            <h2>{ui.systemSection}</h2>
            <p>{ui.systemHint}</p>
          </div>
        </div>
        <div className="admin-settings-status-grid">
          {systemCards.map((item) => {
            const Icon = item.icon;
            return (
              <article className={`admin-settings-status-card ${item.tone}`} key={item.label}>
                <Icon aria-hidden="true" />
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                {item.hint ? <small>{item.hint}</small> : null}
              </article>
            );
          })}
        </div>
      </section>
      ) : null}

      {activeSettingsSection === 'connections' ? (
      <section className="panel admin-settings-section" id="admin-settings-connections">
        <div className="panel-header">
          <div>
            <p className="eyebrow">{ui.connectionsSection}</p>
            <h2>{ui.orderSources}</h2>
            <p>{ui.connectionsHint}</p>
          </div>
        </div>
        <div className="admin-settings-connection-grid">
          <article className={`admin-settings-connection-card ${zamilTechnicianQueue.failed > 0 ? 'warn' : 'good'}`}>
            <div>
              <span className="eyebrow">{ui.technicianQueue}</span>
              <h3>{ui.technicianQueue}</h3>
              <p>{ui.technicianQueueHint}</p>
            </div>
            <div className="admin-settings-connection-status">
              <span>{ui.queuePending}: {zamilTechnicianQueue.pending || 0}</span>
              <strong>{ui.queueFailed}: {zamilTechnicianQueue.failed || 0}</strong>
              <small>{ui.queueProcessing}: {zamilTechnicianQueue.processing || 0}</small>
              <small>{ui.queueCompleted}: {zamilTechnicianQueue.completed || 0}</small>
              <small>{ui.queueLastUpdated}: {zamilTechnicianQueue.lastUpdatedAt ? new Date(zamilTechnicianQueue.lastUpdatedAt).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US') : ui.neverSynced}</small>
              {zamilTechnicianQueue.lastError ? <small>{zamilTechnicianQueue.lastError}</small> : null}
            </div>
            <div className="helper-actions admin-settings-source-actions">
              <button
                className="btn-primary"
                disabled={Boolean(processingQueueSourceId || syncingSourceId || updatingSourceId)}
                onClick={processZamilQueue}
                type="button"
              >
                <FiRefreshCw aria-hidden="true" />
                {processingQueueSourceId === 'zamil' ? ui.processingQueue : ui.processQueue}
              </button>
            </div>
          </article>
          <article className={`admin-settings-connection-card ${zamilCardTone}`}>
            <div>
              <span className="eyebrow">{ui.zamilSource}</span>
              <h3>{zamilSource.displayName || 'Zamil'}</h3>
              <p>{ui.zamilSourceHint}</p>
            </div>
            <div className="admin-settings-connection-status">
              <span>{zamilSource.status === 'error' ? ui.sourceError : ui.sourceReady}</span>
              <strong>{zamilSource.autoSyncEnabled ? ui.autoSyncOn : ui.autoSyncOff}</strong>
              <small>{ui.lastSync}: {formatDateTime(zamilSource.lastSyncAt)}</small>
              {zamilSource.lastSyncMessage ? <small>{zamilSource.lastSyncMessage}</small> : null}
            </div>
            <div className={`admin-settings-sync-health ${['failed', 'stale', 'unknown'].includes(zamilSyncHealthStatus) ? 'warn' : ''}`}>
              <div className="admin-settings-import-progress-head">
                <span>{ui.syncHealth}</span>
                <strong>{syncStatusLabel(zamilSyncHealth.status)}</strong>
              </div>
              {zamilSyncHealth.message ? <small>{zamilSyncHealth.message}</small> : null}
              <div className="admin-settings-import-progress-meta">
                <small>{ui.lastSuccessfulSync}: {formatDateTime(zamilSyncHealth.lastCompletedRun?.finishedAt || zamilSyncHealth.lastCompletedRun?.startedAt)}</small>
                <small>{ui.lastFailedSync}: {formatDateTime(zamilSyncHealth.lastFailedRun?.finishedAt || zamilSyncHealth.lastFailedRun?.startedAt)}</small>
                {zamilSyncHealth.currentRun?.id ? (
                  <small>{ui.syncMode}: {syncModeLabel(zamilSyncHealth.currentRun.syncMode)} · {formatNumber(zamilSyncHealth.currentRun.validCount || zamilSyncHealth.currentRun.fetchedCount)}</small>
                ) : null}
              </div>
              {Array.isArray(zamilSyncHealth.recentRuns) && zamilSyncHealth.recentRuns.length ? (
                <div className="admin-settings-sync-runs">
                  <span>{ui.recentSyncRuns}</span>
                  {zamilSyncHealth.recentRuns.slice(0, 4).map((run) => (
                    <small key={run.id}>
                      {syncStatusLabel(run.status)} · {syncModeLabel(run.syncMode)} · {formatDateTime(run.finishedAt || run.startedAt)} · {formatNumber(run.validCount || run.fetchedCount)}
                    </small>
                  ))}
                </div>
              ) : null}
            </div>
            {zamilImportProgress?.id ? (
              <div className={`admin-settings-import-progress ${zamilImportProgress.status === 'failed' ? 'warn' : ''}`}>
                <div className="admin-settings-import-progress-head">
                  <span>{ui.importProgress}</span>
                  <strong>{Number(zamilImportProgress.percent || 0).toLocaleString(locale)}%</strong>
                </div>
                <div
                  aria-label={ui.importProgress}
                  aria-valuemax="100"
                  aria-valuemin="0"
                  aria-valuenow={Number(zamilImportProgress.percent || 0)}
                  className="admin-settings-import-progress-bar"
                  role="progressbar"
                >
                  <span style={{ width: `${Math.max(0, Math.min(100, Number(zamilImportProgress.percent || 0)))}%` }} />
                </div>
                <div className="admin-settings-import-progress-meta">
                  <small>{ui.importRows}: {formatNumber(zamilImportProgress.processedRows)} / {formatNumber(zamilImportProgress.totalRows)}</small>
                  <small>{ui.importRemaining}: {formatNumber(zamilImportProgress.remainingRows)}</small>
                  {zamilImportProgress.chunks ? (
                    <small>
                      {ui.importChunks}: {formatNumber(zamilImportProgress.chunks.processedChunks)} / {formatNumber(zamilImportProgress.chunks.totalChunks)}
                    </small>
                  ) : null}
                  {zamilImportProgress.chunks?.maxAttempts ? (
                    <small>{ui.importAttempts}: {formatNumber(zamilImportProgress.chunks.maxAttempts)}</small>
                  ) : null}
                  <small>{zamilImportProgress.status === 'failed' ? ui.importFailed : ui.importRunning}</small>
                  {zamilImportActive ? <small>{ui.importAutoResume}</small> : null}
                  {zamilImportProgress.lastError ? <small>{zamilImportProgress.lastError}</small> : null}
                </div>
              </div>
            ) : null}
            <div className="helper-actions admin-settings-source-actions">
              <button
                className="btn-secondary"
                disabled={Boolean(syncingSourceId || updatingSourceId) || zamilSource.autoSyncEnabled}
                onClick={() => setZamilAutoSync(true)}
                type="button"
              >
                {updatingSourceId === 'zamil' && !zamilSource.autoSyncEnabled ? ui.saving : ui.enableAutoSync}
              </button>
              <button
                className="btn-danger"
                disabled={Boolean(syncingSourceId || updatingSourceId) || !zamilSource.autoSyncEnabled}
                onClick={() => setZamilAutoSync(false)}
                type="button"
              >
                {updatingSourceId === 'zamil' && zamilSource.autoSyncEnabled ? ui.saving : ui.disableAutoSync}
              </button>
              <button className="btn-primary" disabled={Boolean(syncingSourceId || updatingSourceId)} onClick={() => syncZamilSource('smart')} type="button">
                <FiRefreshCw aria-hidden="true" />
                {syncingSourceId === 'zamil' ? ui.syncing : (['failed', 'stale'].includes(zamilSyncHealthStatus) ? ui.retrySync : ui.manualSync)}
              </button>
              <button className="btn-danger" disabled={Boolean(syncingSourceId || updatingSourceId)} onClick={() => syncZamilSource('full')} type="button">
                {ui.fullSync}
              </button>
            </div>
            <small className="muted">{ui.autoSync}: {zamilSource.syncIntervalMinutes || 30} min</small>
            <small className="muted">{ui.smartSyncHint}</small>
          </article>
        </div>
      </section>
      ) : null}

      {activeSettingsSection === 'content' ? (
      <div>
        <form className="panel form-panel admin-settings-footer-form" id="admin-settings-content" onSubmit={saveFooter}>
          <div className="panel-header">
            <div>
              <p className="eyebrow">{ui.contentSection}</p>
              <h2>{ui.footerTitle}</h2>
              <p>{ui.contentHint}</p>
            </div>
          </div>
          <div className="admin-settings-field-grid">
            <label className="admin-settings-field wide">
              <span>{ui.aboutText}</span>
              <textarea className="input textarea" onChange={(event) => setFooterField('aboutText', event.target.value)} value={footerForm.aboutText} />
            </label>
            <label className="admin-settings-field">
              <span>{ui.copyrightText}</span>
              <input className="input" onChange={(event) => setFooterField('copyrightText', event.target.value)} value={footerForm.copyrightText} />
            </label>
            <label className="admin-settings-field wide" htmlFor="settings-useful-links">
              <span>{ui.usefulLinks}</span>
              <textarea id="settings-useful-links" className="input textarea" onChange={(event) => setFooterField('usefulLinks', event.target.value)} value={footerForm.usefulLinks} />
              <small className="muted">{ui.linkHelp}</small>
            </label>
            <label className="admin-settings-field wide" htmlFor="settings-customer-links">
              <span>{ui.customerServiceLinks}</span>
              <textarea id="settings-customer-links" className="input textarea" onChange={(event) => setFooterField('customerServiceLinks', event.target.value)} value={footerForm.customerServiceLinks} />
              <small className="muted">{ui.linkHelp}</small>
            </label>
            <label className="admin-settings-field wide" htmlFor="settings-social-links">
              <span>{ui.socialLinks}</span>
              <textarea id="settings-social-links" className="input textarea" onChange={(event) => setFooterField('socialLinks', event.target.value)} value={footerForm.socialLinks} />
              <small className="muted">{ui.socialHelp}</small>
            </label>
          </div>
          <button className="btn-primary" disabled={saving} type="submit">
            <FiSave aria-hidden="true" />
            {saving ? ui.saving : ui.saveFooter}
          </button>
        </form>

      </div>
      ) : null}

      {activeSettingsSection === 'catalog' ? (
      <form className="panel form-panel admin-settings-section" id="admin-settings-catalog" onSubmit={saveDeviceCatalog}>
        <div className="panel-header">
          <div>
            <p className="eyebrow">{ui.catalogSection}</p>
            <h2>{ui.deviceCatalogTitle}</h2>
            <p>{ui.deviceCatalogHint}</p>
          </div>
        </div>
        <div className="admin-device-catalog" id="settings-device-catalog">
          <div className="admin-device-catalog-meta">
            <strong>{lang === 'ar' ? `الإصدار ${deviceCatalog.revision}` : `Revision ${deviceCatalog.revision}`}</strong>
            <button className="btn-light" type="button" onClick={addDeviceType}>{lang === 'ar' ? 'إضافة نوع' : 'Add type'}</button>
          </div>
          {deviceCatalog.deviceTypes.map((item, index) => (
            <div className="admin-device-catalog-row" key={`${item.code}-${index}`}>
              <input className="input" aria-label="Device code" value={item.code} disabled={Boolean(item.version)} onChange={(event) => updateDeviceType(index, { code: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} />
              <input className="input" aria-label="Arabic device name" placeholder="الاسم العربي" value={item.nameAr} onChange={(event) => updateDeviceType(index, { nameAr: event.target.value })} />
              <input className="input" aria-label="English device name" placeholder="English name" value={item.nameEn} onChange={(event) => updateDeviceType(index, { nameEn: event.target.value })} />
              <select className="input" aria-label="AC type" value={item.acType} onChange={(event) => updateDeviceType(index, { acType: event.target.value })}>
                {['split','window','concealed','package','duct','cassette','other'].map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
              <label className="admin-device-active"><input type="checkbox" checked={item.isActive !== false} onChange={(event) => updateDeviceType(index, { isActive: event.target.checked })} />{lang === 'ar' ? 'نشط' : 'Active'}</label>
            </div>
          ))}
          {deviceCatalog.auditEvents?.length ? <small className="muted">{lang === 'ar' ? `آخر تعديل: ${new Date(deviceCatalog.auditEvents[0].occurredAt).toLocaleString('ar-SA')}` : `Last change: ${new Date(deviceCatalog.auditEvents[0].occurredAt).toLocaleString('en')}`}</small> : null}
        </div>
        <button className="btn-primary" disabled={savingDeviceCatalog} type="submit">
          <FiSave aria-hidden="true" />
          {savingDeviceCatalog ? ui.saving : ui.deviceCatalogSave}
        </button>
      </form>
      ) : null}

      {activeSettingsSection === 'tools' ? (
      <section className="panel admin-settings-quick-panel" id="admin-settings-tools">
            <div className="panel-header">
              <div>
                <p className="eyebrow">{ui.toolsSection}</p>
                <h2>{ui.toolsSection}</h2>
                <p>{ui.toolsHint}</p>
              </div>
            </div>
            {quickLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link className="admin-settings-link-card" key={item.to} to={item.to}>
                  <Icon aria-hidden="true" />
                  <span>{item.title}</span>
                  <small>{item.hint}</small>
                  <strong>{ui.open}</strong>
                </Link>
              );
            })}
          </section>
      ) : null}

      {activeSettingsSection === 'infra' ? (
      <section className="panel admin-settings-infra-panel" id="admin-settings-infra">
            <div className="panel-header">
              <div>
                <p className="eyebrow">{ui.infraSection}</p>
                <h2>{ui.infraSection}</h2>
                <p>{ui.infraHint}</p>
              </div>
            </div>
            <div className="admin-settings-infra-list">
              {infrastructureCards.map((item) => (
                <article key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                  <small>{item.hint}</small>
                </article>
              ))}
            </div>
          </section>
      ) : null}
    </section>
  );
}

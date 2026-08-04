import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  FiAlertCircle,
  FiBell,
  FiClock,
  FiFileText,
  FiMapPin,
  FiPhone,
  FiShare2,
  FiTool,
} from 'react-icons/fi';
import { useNavigate, useParams } from 'react-router-dom';
import CopySoIdButton from '../components/CopySoIdButton';
import OrderBoardFilterBar from '../components/OrderBoardFilterBar';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../components/OrderDetailCoreSections';
import OrderInternalChatPanel from '../components/OrderInternalChatPanel';
import TechnicianOrderDetailDrawer from '../components/TechnicianOrderDetailDrawer';
import TechnicianOrderActions from '../components/TechnicianOrderActions';
import TeamsPanel from '../components/operations/Teams/TeamsPanel';
import { ActionDialog } from '../components/ui';
import { buildWhatsAppUrl, delayReasonOptions, formatSaudiPhoneDisplay, notificationsService } from '../services/api';
import coreRepository from '../repositories/coreRepository';
import useOperationsTeams from '../hooks/useOperationsTeams';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import {
  exportOrdersReport,
  formatOrderReturnSlaLabel,
  getOperationalDate,
  getOrderDeliveryDate,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderDisplayStatusKey,
  getOrderInstallationDate,
  getOrderMapsLink,
  getOrderPickupDate,
  getOrderPrimaryReference,
  getOrderReturnDaysRemaining,
  getOrderSmartAddress,
  getOrderTaskDate,
  isDeliveryOnlyTaskOrder,
  isOrderOpenReturn,
  orderMatchesDailyTaskDate,
  nextDateString,
} from '../utils/internalOrders';
import {
  applyOrderBoardFilters,
  buildOrderFilterOptions,
  createOrderBoardFilters,
} from '../utils/orderBoardFilters';
import { getTechnicianCoverageLabel } from '../utils/technicianCoverage';
import { shareOrderSummary } from '../utils/orderSharing';
import operationsCopy from '../constants/operationsWorkspaceCopy';

const regionalCopy = {
  en: {
    eyebrow: 'Regional technician manager',
    title: 'Regional operations workspace',
    subtitle:
      'You supervise field work in your region. Operations manager assigns orders to you; you may execute them yourself or delegate to your team.',
    loading: 'Loading assigned tasks...',
    retry: 'Retry',
    loadErrorTitle: 'Regional manager workspace needs attention',
    loadErrorHint: 'Sign in with a regional technician manager account linked by operations manager.',
    accessDeniedHint: 'This account does not currently have regional technician manager access.',
    profileMissingHint: 'This account is not linked to a regional technician manager profile yet.',
    today: 'Today tasks',
    tomorrow: 'Tomorrow tasks',
    week: 'Week tasks',
    weekOrders: 'Week orders',
    weekHint: 'Assigned tasks from the operational date through the next 7 days.',
    announcements: 'Announcements',
    announcementsHint: 'Operations manager circulars and important field instructions.',
    announcementsEmpty: 'No operations announcements yet.',
    myAccount: 'My account',
    noTasks: 'No assigned tasks in this section yet.',
    todayOrders: 'Today orders',
    todayDevices: 'Today devices',
    tomorrowOrders: 'Tomorrow orders',
    activeOrders: 'Active assigned orders',
    activeOrdersHint: 'Active: {count}',
    completedOrders: 'Completed orders',
    completedOrdersHint: 'A separate record of recently completed assigned work.',
    completedEmpty: 'No completed assigned orders yet.',
    completedAt: 'Completed at',
    followUpJobs: 'Follow-up jobs',
    followUpHint: 'Unfinished assigned orders that are overdue, suspended, in transit, or waiting for closure.',
    followUpEmpty: 'No follow-up jobs need action right now.',
    followUpReason: 'Follow-up reason',
    returnJobs: 'Open returns',
    returnHint: 'Return requests within the 3-day SLA window, sorted by urgency.',
    returnEmpty: 'No open return requests are assigned to you right now.',
    returnSla: 'Return',
    returnOpen: 'Open return',
    openReturns: 'Open returns',
    overdueJob: 'Overdue task date',
    supportPending: 'Support request pending',
    closurePending: 'Closure pending',
    selectedTask: 'Selected task',
    customer: 'Customer',
    customerMobile: 'Customer mobile',
    reference: 'Reference',
    city: 'City',
    district: 'District',
    address: 'Address',
    descriptiveCode: 'Short address code',
    mainAddress: 'Main address',
    notes: 'Notes',
    orderNumber: 'Order number',
    postalCode: 'Postal code',
    scheduledSlot: 'Scheduled slot',
    preferredSlot: 'Preferred slot',
    devices: 'Devices',
    status: 'Status',
    availability: 'Availability',
    areaAvailability: 'Area availability',
    areaAvailabilityHint: 'Set whether you are available in each covered area. Daily capacity is managed by operations.',
    areaAvailable: 'Available in this area',
    saveAreaAvailability: 'Save area availability',
    noCoverageAreas: 'No covered areas are linked to this technician yet.',
    openMap: 'Map',
    whatsapp: 'WhatsApp',
    call: 'Call',
    startRoute: 'In transit',
    markCompleted: 'Mark completed',
    reschedule: 'Request reschedule',
    updating: 'Updating...',
    availabilitySaved: 'Availability updated.',
    statusSaved: 'Task updated.',
    attentionLine: 'Tap any task card to open its details.',
    available: 'Available',
    busy: 'Busy',
    noSelection: 'Choose a task to view its full details.',
    allTasks: 'All tasks',
    quickActions: 'Quick actions',
    accountHint: 'Keep your availability updated so operations manager can distribute new orders correctly.',
    openDetails: 'Open full details',
    backToTasks: 'Back to tasks',
    closeDetails: 'Close',
    selectedTaskLabel: 'Current task',
    routeCount: 'Stops',
    workflowTitle: 'Task progress',
    assignedStage: 'Assigned',
    transitStage: 'On the way',
    completeStage: 'Completed',
    suspendedStage: 'Needs review',
    proofStatus: 'Proof status',
    zamilStatus: 'Zamil close',
    taskType: 'Task type',
    taskDate: 'Task date',
    pickupDate: 'Pickup date',
    deliveryOnly: 'Delivery only',
    installationTask: 'Installation task',
    supportTitle: 'Need help from operations?',
    supportHint: 'Send a structured reschedule request with a reason so the operations manager can act quickly.',
    supportReasonLabel: 'Reason',
    supportNoteLabel: 'Extra note',
    supportNotePlaceholder: 'Explain what is blocking the task or what you need from operations.',
    sendSupportRequest: 'Send support request',
    supportSaved: 'Support request sent to operations.',
    quickStatusTitle: 'Fast update',
    closureTitle: 'Task closure',
    closureHint: 'Upload at least one proof photo, then request the Zamil closure flow from the same task.',
    proofPhotos: 'Proof photos',
    uploadProof: 'Upload proof photo',
    uploadingProof: 'Uploading proof...',
    closureNoteLabel: 'Completion note',
    closureNotePlaceholder: 'Write a short note about what was completed at the site.',
    closureDelayReasonLabel: 'Delay reason',
    closureDelayNoteLabel: 'Delay note',
    closureDelayNotePlaceholder: 'Add any note if the task took longer than expected.',
    requestClosure: 'Request Zamil OTP',
    requestingClosure: 'Requesting...',
    otpLabel: 'OTP code',
    otpPlaceholder: 'Enter OTP after receiving it',
    submitOtp: 'Submit OTP',
    submittingOtp: 'Submitting...',
    proofUploaded: 'Proof photo uploaded.',
    closureRequested: 'Closure request sent.',
    otpSubmitted: 'OTP sent successfully.',
    proofEmpty: 'No proof photos uploaded yet.',
    photoHint: 'Use the phone camera or a saved image. The photo will be optimized before upload.',
    closureLocked: 'This task is waiting for review or already closed.',
    zamilRequested: 'OTP requested',
    zamilSubmitted: 'OTP submitted',
    zamilClosed: 'Closure approved',
    searchLabel: 'Search assigned orders',
    searchPlaceholder: 'Order number or customer mobile',
    searchHint: 'Searches all assigned orders, including completed work.',
    searchResults: 'Search results',
    searchClear: 'Clear',
    searchNoResults: 'No assigned order matches this search.',
    sortByDate: 'Sort',
    newestFirst: 'Newest first',
    oldestFirst: 'Oldest first',
    exportPdf: 'Export PDF',
    exportExcel: 'Export Excel',
    exportHint: 'Exports the orders shown in the current section.',
    exportOrder: 'Export order',
    exportingOrder: 'Exporting...',
    exportRecorded: 'Order exported and recorded for follow-up.',
    exportRecordFailed: 'The file was created, but export tracking could not be recorded.',
    exportedBefore: 'Previously exported',
    exportCountLabel: 'Export count',
    exportedBy: 'Last exported by',
    lastExportPosition: 'Position at last export',
    taskSequence: 'Task number in this view',
    installationDateStrong: 'Installation date',
    delegateTitle: 'Delegate to field technician',
    delegateHint: 'Keep the order with you to close it yourself, or assign it to a technician in your regional team.',
    delegateSelf: 'Keep with me (execute myself)',
    delegateSelect: 'Choose field technician',
    delegateAction: 'Update assignment',
    delegateSaved: 'Assignment updated.',
    assignedTechnician: 'Assigned technician',
    delegateConfirmTitle: 'Confirm technician assignment',
    delegateConfirmDescription: ({ order, current, next }) =>
      `Change order ${order} assignment from ${current} to ${next}?`,
    delegateConfirmSubmit: 'Confirm assignment',
    delegateConfirmCancel: 'Review again',
    shareOrder: 'Share on WhatsApp',
    shareOpened: 'Order summary opened in WhatsApp.',
    shareFailed: 'Unable to open WhatsApp sharing.',
  },
  ar: {
    eyebrow: 'مدير الفنيين',
    title: 'لوحة التشغيل الإقليمية',
    subtitle:
      'أنت مسؤول عن التنفيذ الميداني في منطقتك. مدير العمليات يسند إليك الطلبات؛ يمكنك إغلاقها بنفسك أو توزيعها على فريقك.',
    loading: 'جارٍ تحميل المهام المسندة...',
    retry: 'إعادة المحاولة',
    loadErrorTitle: 'واجهة مدير الفنيين تحتاج مراجعة',
    loadErrorHint: 'سجّل الدخول بحساب مدير فنيين مرتبط من مدير العمليات.',
    accessDeniedHint: 'هذا الحساب لا يملك صلاحية مدير الفنيين حالياً.',
    profileMissingHint: 'الحساب غير مرتبط بسجل مدير فنيين حتى الآن.',
    today: 'مهام اليوم',
    tomorrow: 'مهام الغد',
    week: 'مهام الأسبوع',
    weekOrders: 'طلبات الأسبوع',
    weekHint: 'المهام المسندة من تاريخ التشغيل ولمدة 7 أيام.',
    announcements: 'التعاميم',
    announcementsHint: 'تعاميم مدير العمليات والتعليمات المهمة للفنيين.',
    announcementsEmpty: 'لا توجد تعاميم من مدير العمليات حالياً.',
    myAccount: 'حسابي',
    noTasks: 'لا توجد مهام مسندة في هذا القسم حالياً.',
    todayOrders: 'طلبات اليوم',
    todayDevices: 'أجهزة اليوم',
    tomorrowOrders: 'طلبات الغد',
    activeOrders: 'إجمالي الطلبات المسندة',
    activeOrdersHint: 'النشطة: {count}',
    completedOrders: 'الطلبات المكتملة',
    completedOrdersHint: 'سجل مستقل لآخر الطلبات المسندة التي تم إنجازها.',
    completedEmpty: 'لا توجد طلبات مكتملة مسندة حتى الآن.',
    completedAt: 'وقت الإنجاز',
    followUpJobs: 'متابعة الطلبات',
    followUpHint: 'طلباتك غير المنتهية التي فات تاريخها أو تحتاج دعمًا أو تنتظر إغلاق الزامل.',
    followUpEmpty: 'لا توجد طلبات متابعة تحتاج إجراء الآن.',
    followUpReason: 'سبب المتابعة',
    returnJobs: 'طلبات الاسترجاع',
    returnHint: 'طلبات الاسترجاع ضمن مهلة 3 أيام، مرتبة حسب الإلحاح.',
    returnEmpty: 'لا توجد طلبات استرجاع مفتوحة مسندة إليك حالياً.',
    returnSla: 'الاسترجاع',
    returnOpen: 'استرجاع مفتوح',
    openReturns: 'استرجاع مفتوح',
    overdueJob: 'تاريخ المهمة فائت',
    supportPending: 'طلب دعم بانتظار المتابعة',
    closurePending: 'الإغلاق بانتظار الإكمال',
    selectedTask: 'الطلب المحدد',
    customer: 'العميل',
    customerMobile: 'جوال العميل',
    reference: 'المرجع',
    city: 'المدينة',
    district: 'الحي',
    address: 'العنوان',
    descriptiveCode: 'الرمز الوصفي',
    mainAddress: 'العنوان الرئيسي',
    notes: 'الملاحظات',
    orderNumber: 'رقم الطلب',
    postalCode: 'الرمز البريدي',
    scheduledSlot: 'الموعد المنسق',
    preferredSlot: 'الموعد المفضل',
    devices: 'الأجهزة',
    status: 'الحالة',
    availability: 'التوفر',
    areaAvailability: 'توفر المناطق',
    areaAvailabilityHint: 'حدّد هل أنت متاح في كل منطقة تغطيها. السعة اليومية يحددها مدير العمليات.',
    areaAvailable: 'متاح في هذه المنطقة',
    saveAreaAvailability: 'حفظ توفر المناطق',
    noCoverageAreas: 'لا توجد مناطق تغطية مرتبطة بهذا الفني حتى الآن.',
    openMap: 'الخريطة',
    whatsapp: 'واتساب',
    call: 'اتصال',
    startRoute: 'في الطريق',
    markCompleted: 'تعليم كمكتمل',
    reschedule: 'طلب إعادة جدولة',
    updating: 'جارٍ التحديث...',
    availabilitySaved: 'تم تحديث حالة التوفر.',
    statusSaved: 'تم تحديث المهمة.',
    attentionLine: 'اضغط على أي بطاقة طلب لفتح التفاصيل كاملة.',
    available: 'متاح',
    busy: 'مشغول',
    noSelection: 'اختر طلبًا من القائمة لعرض كل تفاصيله.',
    allTasks: 'كل المهام',
    quickActions: 'إجراءات سريعة',
    accountHint: 'حدّث حالة التوفر أولاً بأول حتى يعرف مدير العمليات توزيع الطلبات الجديدة بشكل صحيح.',
    openDetails: 'فتح التفاصيل',
    backToTasks: 'العودة للمهام',
    closeDetails: 'إغلاق',
    selectedTaskLabel: 'المهمة الحالية',
    routeCount: 'المشوار',
    workflowTitle: 'مسار المهمة',
    assignedStage: 'تم الإسناد',
    transitStage: 'في الطريق',
    completeStage: 'مكتمل',
    suspendedStage: 'تحتاج مراجعة',
    proofStatus: 'حالة الإثبات',
    zamilStatus: 'إغلاق الزامل',
    taskType: 'نوع المهمة',
    taskDate: 'تاريخ المهمة',
    pickupDate: 'تاريخ Pick up',
    deliveryOnly: 'توصيل فقط',
    installationTask: 'تركيب',
    supportTitle: 'هل تحتاج دعمًا من العمليات؟',
    supportHint: 'أرسل طلب إعادة جدولة أو دعم بسبب واضح حتى يستطيع مدير العمليات التصرف بسرعة.',
    supportReasonLabel: 'السبب',
    supportNoteLabel: 'ملاحظة إضافية',
    supportNotePlaceholder: 'اكتب ما الذي يعيق تنفيذ المهمة أو ما الذي تحتاجه من مدير العمليات.',
    sendSupportRequest: 'إرسال طلب الدعم',
    supportSaved: 'تم إرسال طلب الدعم إلى مدير العمليات.',
    quickStatusTitle: 'تحديث سريع',
    closureTitle: 'إغلاق المهمة',
    closureHint: 'ارفع صورة إثبات واحدة على الأقل، ثم ابدأ طلب إغلاق الزامل من نفس المهمة.',
    proofPhotos: 'صور الإثبات',
    uploadProof: 'رفع صورة إثبات',
    uploadingProof: 'جارٍ رفع الإثبات...',
    closureNoteLabel: 'ملاحظة الإنجاز',
    closureNotePlaceholder: 'اكتب ملاحظة قصيرة عما تم إنجازه في الموقع.',
    closureDelayReasonLabel: 'سبب التأخير',
    closureDelayNoteLabel: 'ملاحظة التأخير',
    closureDelayNotePlaceholder: 'أضف ملاحظة إذا استغرقت المهمة وقتًا أطول من المتوقع.',
    requestClosure: 'طلب OTP من الزامل',
    requestingClosure: 'جارٍ الطلب...',
    otpLabel: 'رمز OTP',
    otpPlaceholder: 'أدخل رمز OTP بعد استلامه',
    submitOtp: 'إرسال OTP',
    submittingOtp: 'جارٍ الإرسال...',
    proofUploaded: 'تم رفع صورة الإثبات.',
    closureRequested: 'تم إرسال طلب الإغلاق.',
    otpSubmitted: 'تم إرسال OTP بنجاح.',
    proofEmpty: 'لا توجد صور إثبات مرفوعة حتى الآن.',
    photoHint: 'استخدم كاميرا الجوال أو صورة محفوظة، وسيتم تحسينها قبل الرفع.',
    closureLocked: 'هذه المهمة بانتظار المراجعة أو أُغلقت بالفعل.',
    zamilRequested: 'تم طلب OTP',
    zamilSubmitted: 'تم إرسال OTP',
    zamilClosed: 'تم اعتماد الإغلاق',
    searchLabel: 'البحث في طلباتي',
    searchPlaceholder: 'رقم الطلب أو جوال العميل',
    searchHint: 'يبحث في كل الطلبات المسندة، بما فيها الطلبات المكتملة.',
    searchResults: 'نتائج البحث',
    searchClear: 'مسح',
    searchNoResults: 'لا يوجد طلب مسند يطابق هذا البحث.',
    sortByDate: 'الترتيب',
    newestFirst: 'الأحدث أولاً',
    oldestFirst: 'الأقدم أولاً',
    exportPdf: 'تصدير PDF',
    exportExcel: 'تصدير إكسل',
    exportHint: 'يُصدّر الطلبات الظاهرة في القسم الحالي.',
    exportOrder: 'تصدير الطلب',
    exportingOrder: 'جارٍ التصدير...',
    exportRecorded: 'تم تصدير الطلب وتسجيل العملية للمتابعة.',
    exportRecordFailed: 'تم إنشاء الملف، لكن تعذر تسجيل عملية التصدير.',
    exportedBefore: 'تم تصديره سابقًا',
    exportCountLabel: 'عدد مرات التصدير',
    exportedBy: 'آخر تصدير بواسطة',
    lastExportPosition: 'الترتيب عند آخر تصدير',
    taskSequence: 'رقم المهمة في العرض الحالي',
    installationDateStrong: 'تاريخ التركيب',
    delegateTitle: 'توزيع على الفني الميداني',
    delegateHint: 'أبقِ الطلب عندك لتنفيذه وإغلاقه بنفسك، أو اسنده إلى فني من فريق منطقتك.',
    delegateSelf: 'أبقِه عندي (تنفيذ بنفسي)',
    delegateSelect: 'اختر الفني الميداني',
    delegateAction: 'تحديث الإسناد',
    delegateSaved: 'تم تحديث الإسناد.',
    assignedTechnician: 'الفني المسند',
    delegateConfirmTitle: 'تأكيد إسناد الفني',
    delegateConfirmDescription: ({ order, current, next }) =>
      `هل تريد تغيير إسناد الطلب ${order} من ${current} إلى ${next}؟`,
    delegateConfirmSubmit: 'تأكيد الإسناد',
    delegateConfirmCancel: 'مراجعة مرة أخرى',
    shareOrder: 'مشاركة عبر واتساب',
    shareOpened: 'تم فتح ملخص الطلب في واتساب.',
    shareFailed: 'تعذر فتح مشاركة واتساب.',
  },
};

const fieldCopyOverrides = {
  en: {
    eyebrow: 'Field technician',
    title: 'Assigned tasks workspace',
    subtitle: 'Only the orders assigned to you appear here, with today and tomorrow grouped clearly.',
    accountHint: 'Keep your availability updated so the operations manager can distribute tasks correctly.',
    loadErrorTitle: 'Technician workspace needs attention',
    loadErrorHint: 'Sign in with a technician account linked by operations manager.',
    accessDeniedHint: 'This account does not currently have technician field access.',
    profileMissingHint: 'This account is not linked to a technician profile yet.',
  },
  ar: {
    eyebrow: 'الفني الميداني',
    title: 'لوحة المهام المسندة لك',
    subtitle: 'لن تظهر هنا إلا الطلبات المسندة لك فقط، مع فصل واضح بين مهام اليوم ومهام الغد.',
    accountHint: 'حدّث حالة التوفر أولاً بأول حتى يعرف مدير العمليات توزيع المهام بشكل صحيح.',
    loadErrorTitle: 'واجهة الفني تحتاج مراجعة',
    loadErrorHint: 'سجّل الدخول بحساب فني مرتبط من مدير العمليات.',
    accessDeniedHint: 'هذا الحساب لا يملك صلاحية الفني الميداني حالياً.',
    profileMissingHint: 'الحساب غير مرتبط بسجل فني حتى الآن.',
  },
};

const getWorkspaceCopy = (lang, isRegionalLead) => {
  const base = regionalCopy[lang] || regionalCopy.en;
  if (isRegionalLead) {
    return base;
  }
  return { ...base, ...(fieldCopyOverrides[lang] || fieldCopyOverrides.en) };
};

const sortAssignedOrders = (left, right) =>
  `${getOrderTaskDate(left) || ''} ${left.scheduledTime || left.preferredTime || ''} ${left.city || ''} ${left.district || ''}`.localeCompare(
    `${getOrderTaskDate(right) || ''} ${right.scheduledTime || right.preferredTime || ''} ${right.city || ''} ${right.district || ''}`,
    'ar'
  );

const sortCompletedOrders = (left, right) =>
  String(right.completedAt || right.updatedAt || right.createdAt || '').localeCompare(
    String(left.completedAt || left.updatedAt || left.createdAt || ''),
    'ar'
  );

const sortReturnOrders = (left, right) => {
  const leftDays = getOrderReturnDaysRemaining(left);
  const rightDays = getOrderReturnDaysRemaining(right);
  return (leftDays ?? 999) - (rightDays ?? 999);
};

const getFollowUpSortValue = (order = {}) =>
  [
    getOrderTaskDate(order),
    String(order.scheduledTime || order.preferredTime || '').slice(0, 8),
    order.updatedAt,
    order.createdAt,
    getOrderPrimaryReference(order),
  ]
    .filter(Boolean)
    .join(' ');

const sortFollowUpOrders = (orders = [], direction = 'newest') =>
  orders.slice().sort((left, right) => {
    const compared = getFollowUpSortValue(left).localeCompare(getFollowUpSortValue(right), 'ar');
    return direction === 'oldest' ? compared : -compared;
  });

const formatSlot = (dateValue, timeValue) => [dateValue, timeValue].filter(Boolean).join(' - ') || '—';
const formatStatusChipLabel = (value, fallback = '—') => String(value || fallback).replace(/_/g, ' ');
const formatSoReference = (value) => {
  const normalized = String(value || '').trim();
  return /^SO#/i.test(normalized) ? normalized : `SO#${normalized}`;
};

const formatExportTimestamp = (value, lang = 'ar') => {
  const timestamp = Date.parse(String(value || ''));
  if (!Number.isFinite(timestamp)) {
    return '—';
  }
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
};

const getTaskTypeLabel = (order, t) => (isDeliveryOnlyTaskOrder(order) ? t.deliveryOnly : t.installationTask);
const getTaskDateLabel = (order) =>
  getOrderTaskDate(order) || getOrderDeliveryDate(order) || getOrderPickupDate(order) || getOrderInstallationDate(order) || '—';

const isOrderWithinTaskDateRange = (order, dateFrom, dateTo) => {
  const taskDate = getOrderTaskDate(order);
  return Boolean(taskDate && dateFrom && dateTo && taskDate >= dateFrom && taskDate <= dateTo);
};

const getStatusTone = (statusKey) => {
  const normalized = String(statusKey || '').trim();
  if (['completed'].includes(normalized)) {
    return 'success';
  }
  if (['return_request'].includes(normalized)) {
    return 'warning';
  }
  if (['in_transit', 'in_progress'].includes(normalized)) {
    return 'info';
  }
  if (['rescheduled', 'canceled'].includes(normalized)) {
    return 'warning';
  }
  return 'default';
};

const normalizeSearchToken = (value) =>
  String(value || '')
    .replace(/[\u0660-\u0669]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const orderMatchesTechnicianSearch = (order, query) => {
  const token = normalizeSearchToken(query);
  if (!token) {
    return true;
  }
  return [
    order?.requestNumber,
    order?.soId,
    order?.idRef,
    order?.woId,
    order?.id,
    getOrderPrimaryReference(order),
    order?.phone,
    order?.secondaryPhone,
    order?.whatsappPhone,
  ]
    .some((value) => normalizeSearchToken(value).includes(token));
};

const buildProgressSteps = (order, t) => {
  const status = String(order?.status || '').trim();
  return [
    {
      key: 'assigned',
      label: t.assignedStage,
      active: ['pending', 'scheduled', 'in_transit', 'completed', 'suspended'].includes(status),
    },
    {
      key: 'transit',
      label: t.transitStage,
      active: ['in_transit', 'completed'].includes(status),
    },
    {
      key: 'completed',
      label: status === 'suspended' ? t.suspendedStage : t.completeStage,
      active: ['completed', 'suspended'].includes(status),
    },
  ];
};

const getAvailableQuickActions = (order) => {
  const status = String(order?.status || '').trim();
  const actions = [];

  if (!['in_transit', 'completed'].includes(status)) {
    actions.push({ value: 'in_transit', labelKey: 'startRoute', variant: 'secondary' });
  }

  if (status !== 'completed') {
    actions.push({ value: 'completed', labelKey: 'markCompleted', variant: 'primary' });
  }

  if (!['completed', 'canceled', 'suspended'].includes(status)) {
    actions.push({ value: 'rescheduled', labelKey: 'reschedule', variant: 'light' });
  }

  return actions;
};

const getFollowUpReasonLabel = (order, operationalDate, t, lang) => {
  const status = String(order?.status || '').trim();
  const zamilStatus = String(order?.zamilClosureStatus || '').trim();
  const taskDate = getOrderTaskDate(order);

  if (isOrderOpenReturn(order)) {
    return t.returnOpen;
  }
  if (status === 'suspended' || status === 'rescheduled') {
    return t.supportPending;
  }
  if (['requested', 'otp_submitted'].includes(zamilStatus)) {
    return t.closurePending;
  }
  if (taskDate && operationalDate && taskDate < operationalDate) {
    return t.overdueJob;
  }
  if (status === 'in_transit') {
    return t.startRoute;
  }
  return t.followUpJobs;
};

const buildOrderAttentionBadges = (order, operationalDate, t, lang) => {
  const badges = [];
  const status = String(order?.status || '').trim();
  const zamilStatus = String(order?.zamilClosureStatus || '').trim();
  const taskDate = getOrderTaskDate(order);

  if (isOrderOpenReturn(order)) {
    badges.push({
      key: 'return',
      tone: 'warning',
      label: t.returnOpen,
      detail: formatOrderReturnSlaLabel(order, lang),
    });
  }

  if (
    ['suspended', 'rescheduled', 'in_transit'].includes(status) ||
    ['requested', 'otp_submitted'].includes(zamilStatus) ||
    (taskDate && operationalDate && taskDate < operationalDate)
  ) {
    badges.push({
      key: 'follow-up',
      tone: 'info',
      label: t.followUpJobs,
      detail: getFollowUpReasonLabel(order, operationalDate, t, lang),
    });
  }

  return badges;
};

const resolveAvailabilityStatusFromCoverage = (draft = {}) =>
  Object.values(draft).some((entry) => entry?.isAvailable) ? 'available' : 'busy';

const buildCoverageAvailabilityDraft = (technician) => {
  const coverageKeys = Array.isArray(technician?.coverageKeys)
    ? technician.coverageKeys
    : [technician?.zone].filter(Boolean);
  const saved = technician?.coverageAvailability && typeof technician.coverageAvailability === 'object' ? technician.coverageAvailability : {};

  return coverageKeys.filter(Boolean).reduce((next, coverageKey) => {
      const entry = saved[coverageKey] || {};
      next[coverageKey] = {
        isAvailable: entry.isAvailable !== undefined ? Boolean(entry.isAvailable) : String(technician?.status || 'available') === 'available',
        dailyAcCapacity: Math.max(0, Number.parseInt(entry.dailyAcCapacity ?? entry.capacity ?? 0, 10) || 0),
    };
    return next;
  }, {});
};

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file'));
    reader.readAsDataURL(file);
  });

const optimizeImageFile = async (file, maxDimension = 1600, quality = 0.78) => {
  if (!file || !String(file.type || '').startsWith('image/')) {
    return fileToDataUrl(file);
  }

  const sourceDataUrl = await fileToDataUrl(file);
  const image = await new Promise((resolve, reject) => {
    const nextImage = new Image();
    nextImage.onload = () => resolve(nextImage);
    nextImage.onerror = () => reject(new Error('Unable to process image'));
    nextImage.src = sourceDataUrl;
  });

  const width = Number(image.width) || 0;
  const height = Number(image.height) || 0;
  if (!width || !height || typeof document === 'undefined') {
    return sourceDataUrl;
  }

  const ratio = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context) {
    return sourceDataUrl;
  }

  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
};

const getClosureStateLabel = (status, t) => {
  const normalized = String(status || 'idle').trim();
  if (normalized === 'requested') {
    return t.zamilRequested;
  }
  if (normalized === 'otp_submitted') {
    return t.zamilSubmitted;
  }
  if (normalized === 'closed') {
    return t.zamilClosed;
  }
  return formatStatusChipLabel(normalized, 'idle');
};

const safeOpen = (targetUrl) => {
  if (!targetUrl || typeof window === 'undefined') {
    return;
  }
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
};

const formatWeekDateOptionLabel = (dateValue, lang = 'ar') => {
  const normalizedDate = String(dateValue || '').slice(0, 10);
  if (!normalizedDate) {
    return '';
  }
  try {
    const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
    const label = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date(`${normalizedDate}T12:00:00`));
    return `${label} · ${normalizedDate}`;
  } catch {
    return normalizedDate;
  }
};

const buildWeekDateOptions = (startDate, lang = 'ar') => {
  const options = [];
  let cursor = String(startDate || '').slice(0, 10);
  for (let index = 0; index < 7 && cursor; index += 1) {
    options.push({
      value: cursor,
      label: formatWeekDateOptionLabel(cursor, lang),
    });
    cursor = nextDateString(cursor);
  }
  return options;
};

const getSectionHeading = (activeSectionKey, t, operationalDate, tomorrowDate, activeOrdersCount, isSearchingOrders) => {
  if (isSearchingOrders) {
    return { title: t.searchResults, subtitle: t.searchHint };
  }
  if (activeSectionKey === 'tomorrow') {
    return { title: t.tomorrow, subtitle: tomorrowDate };
  }
  if (activeSectionKey === 'week') {
    return { title: t.week, subtitle: t.weekHint };
  }
  if (activeSectionKey === 'follow-up') {
    return { title: t.followUpJobs, subtitle: t.followUpHint };
  }
  if (activeSectionKey === 'returns') {
    return { title: t.returnJobs, subtitle: t.returnHint };
  }
  if (activeSectionKey === 'completed') {
    return { title: t.completedOrders, subtitle: t.completedOrdersHint };
  }
  if (activeSectionKey === 'announcements') {
    return { title: t.announcements, subtitle: t.announcementsHint };
  }
  if (activeSectionKey === 'team') {
    return { title: t.teamsTitle, subtitle: t.teamsHint };
  }
  if (activeSectionKey === 'account') {
    return { title: t.myAccount, subtitle: t.accountHint };
  }
  if (activeSectionKey === 'overview') {
    return { title: t.allTasks, subtitle: t.activeOrdersHint.replace('{count}', activeOrdersCount) };
  }
  return { title: t.today, subtitle: operationalDate };
};

export default function TechnicianWorkspace() {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const navigate = useNavigate();
  const { viewKey = '' } = useParams();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [payload, setPayload] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [isDetailDismissed, setIsDetailDismissed] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [delegatingOrderId, setDelegatingOrderId] = useState('');
  const [delegateTechnicianId, setDelegateTechnicianId] = useState('');
  const [pendingDelegation, setPendingDelegation] = useState(null);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [printingFormat, setPrintingFormat] = useState('');
  const [exportingOrderId, setExportingOrderId] = useState('');
  const [followUpSortDir, setFollowUpSortDir] = useState('newest');
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 768 : false));
  const [orderSearch, setOrderSearch] = useState('');
  const [boardFilters, setBoardFilters] = useState(() => createOrderBoardFilters());
  const [coverageAvailabilityDraft, setCoverageAvailabilityDraft] = useState({});
  const [supportReason, setSupportReason] = useState('');
  const [supportNote, setSupportNote] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [requestingClosure, setRequestingClosure] = useState(false);
  const [submittingOtp, setSubmittingOtp] = useState(false);
  const [closureNote, setClosureNote] = useState('');
  const [closureDelayReason, setClosureDelayReason] = useState('');
  const [closureDelayNote, setClosureDelayNote] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const operationalDate = getOperationalDate();
  const tomorrowDate = nextDateString(operationalDate);
  const weekEndDate = nextDateString(nextDateString(nextDateString(nextDateString(nextDateString(nextDateString(operationalDate))))));
  const detailPanelRef = useRef(null);
  const lastSearchAutoOpenRef = useRef('');

  const technician = payload?.technician || user?.technician || null;
  const isRegionalLead = Boolean(payload?.isRegionalLead);
  const teamTechnicians = useMemo(
    () => (Array.isArray(payload?.teamTechnicians) ? payload.teamTechnicians : []),
    [payload]
  );
  const t = useMemo(
    () => ({ ...(operationsCopy[lang] || operationsCopy.en), ...getWorkspaceCopy(lang, isRegionalLead) }),
    [isRegionalLead, lang]
  );
  const coverageKeys = useMemo(
    () => (Array.isArray(technician?.coverageKeys) ? technician.coverageKeys : [technician?.zone].filter(Boolean)),
    [technician?.coverageKeys, technician?.zone]
  );

  useEffect(() => {
    const load = async (silent = false) => {
      try {
        if (!silent) {
          setLoading(true);
        }
        const workspaceData = await coreRepository.technicians.getWorkspace(user?.technicianId);
        setPayload(workspaceData || null);
        setLoadError(null);
      } catch (error) {
        const message = error?.response?.data?.message || error.message || 'Unable to load technician workspace';
        setLoadError({
          status: Number(error?.response?.status || 0),
          message,
        });
        if (!silent) {
          toast.error(message);
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    };

    load();
    const onUpdate = () => load(true);
    window.addEventListener('operations-updated', onUpdate);
    window.addEventListener('operations-date-updated', onUpdate);
    return () => {
      window.removeEventListener('operations-updated', onUpdate);
      window.removeEventListener('operations-date-updated', onUpdate);
    };
  }, [user?.technicianId]);

  useEffect(() => {
    const loadAnnouncements = async () => {
      try {
        const response = await notificationsService.list();
        const items = Array.isArray(response.data?.notifications) ? response.data.notifications : [];
        setAnnouncements(items.filter((item) => String(item.kind || '').trim() === 'announcement'));
      } catch (_error) {
        setAnnouncements([]);
      }
    };

    loadAnnouncements();
    window.addEventListener('operations-updated', loadAnnouncements);
    return () => window.removeEventListener('operations-updated', loadAnnouncements);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const syncViewport = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  useEffect(() => {
    setCoverageAvailabilityDraft(buildCoverageAvailabilityDraft(technician));
  }, [coverageKeys, technician]);

  const orders = useMemo(
    () => (payload?.orders || []).filter((order) => !['canceled'].includes(String(order.status || '').trim())),
    [payload]
  );
  const activeOrders = useMemo(
    () => orders.filter((order) => !['completed', 'canceled'].includes(String(order.status || '').trim())).sort(sortAssignedOrders),
    [orders]
  );
  const completedOrders = useMemo(
    () => orders.filter((order) => String(order.status || '').trim() === 'completed').sort(sortCompletedOrders),
    [orders]
  );
  const todayOrders = useMemo(
    () => activeOrders.filter((order) => orderMatchesDailyTaskDate(order, operationalDate)),
    [activeOrders, operationalDate]
  );
  const tomorrowOrders = useMemo(
    () => activeOrders.filter((order) => orderMatchesDailyTaskDate(order, tomorrowDate)),
    [activeOrders, tomorrowDate]
  );
  const setTeamDashboard = useCallback((updater) => {
    setPayload((current) => {
      if (!current) {
        return current;
      }
      const currentDashboard = { technicians: Array.isArray(current.teamTechnicians) ? current.teamTechnicians : [] };
      const nextDashboard = typeof updater === 'function' ? updater(currentDashboard) : updater;
      return {
        ...current,
        teamTechnicians: Array.isArray(nextDashboard?.technicians) ? nextDashboard.technicians : currentDashboard.technicians,
      };
    });
  }, []);
  const teamManagement = useOperationsTeams({
    lang,
    orders,
    setDashboard: setTeamDashboard,
    t,
    technicians: teamTechnicians,
    todayOrders,
    tomorrowOrders,
  });
  const busyTeamMembers = useMemo(() => teamTechnicians.filter((item) => item.status === 'busy').length, [teamTechnicians]);
  const weekOrders = useMemo(
    () => activeOrders.filter((order) => isOrderWithinTaskDateRange(order, operationalDate, weekEndDate)),
    [activeOrders, operationalDate, weekEndDate]
  );
  const returnOrders = useMemo(() => activeOrders.filter((order) => isOrderOpenReturn(order)).sort(sortReturnOrders), [activeOrders]);
  const followUpOrders = useMemo(
    () => {
      const matchingOrders = activeOrders.filter((order) => {
        const status = String(order.status || '').trim();
        const zamilStatus = String(order.zamilClosureStatus || '').trim();
        const taskDate = getOrderTaskDate(order);
        return (
          isOrderOpenReturn(order) ||
          ['suspended', 'rescheduled', 'in_transit'].includes(status) ||
          ['requested', 'otp_submitted'].includes(zamilStatus) ||
          (taskDate && taskDate < operationalDate)
        );
      });
      return sortFollowUpOrders(matchingOrders, followUpSortDir);
    },
    [activeOrders, followUpSortDir, operationalDate]
  );
  const requestedSectionKey = String(viewKey || '').trim();
  const allowedSectionKeys = ['today', 'tomorrow', 'week', 'follow-up', 'returns', 'completed', 'announcements', 'account', ...(isRegionalLead ? ['team'] : [])];
  const activeSectionKey = allowedSectionKeys.includes(requestedSectionKey)
    ? requestedSectionKey
    : 'overview';
  const isOrderSection = !['account', 'announcements', 'team'].includes(activeSectionKey);
  const visibleOrders =
    activeSectionKey === 'today'
      ? todayOrders
      : activeSectionKey === 'tomorrow'
        ? tomorrowOrders
        : activeSectionKey === 'week'
          ? weekOrders
          : activeSectionKey === 'follow-up'
            ? followUpOrders
            : activeSectionKey === 'returns'
              ? returnOrders
              : activeSectionKey === 'completed'
                ? completedOrders
              : activeOrders;
  const weekDateOptions = useMemo(() => buildWeekDateOptions(operationalDate, lang), [lang, operationalDate]);
  const filterOptions = useMemo(() => buildOrderFilterOptions(visibleOrders, boardFilters), [boardFilters, visibleOrders]);
  const filteredVisibleOrders = useMemo(
    () =>
      applyOrderBoardFilters(visibleOrders, boardFilters, {
        operationalDate,
        tomorrowDate,
      }),
    [boardFilters, operationalDate, tomorrowDate, visibleOrders]
  );
  const trimmedOrderSearch = orderSearch.trim();
  const isSearchingOrders = Boolean(trimmedOrderSearch) && isOrderSection;
  const displayedOrders = useMemo(
    () =>
      !isOrderSection
        ? []
        : isSearchingOrders
        ? orders.filter((order) => orderMatchesTechnicianSearch(order, trimmedOrderSearch))
        : filteredVisibleOrders,
    [filteredVisibleOrders, isOrderSection, isSearchingOrders, orders, trimmedOrderSearch]
  );
  const todayDevices = useMemo(() => todayOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), [todayOrders]);

  useEffect(() => {
    if (!isSearchingOrders || displayedOrders.length !== 1 || !isOrderSection) {
      if (!trimmedOrderSearch) {
        lastSearchAutoOpenRef.current = '';
      }
      return;
    }

    const orderId = String(displayedOrders[0].id);
    const autoOpenKey = `${trimmedOrderSearch}::${orderId}`;
    if (lastSearchAutoOpenRef.current === autoOpenKey) {
      return;
    }

    lastSearchAutoOpenRef.current = autoOpenKey;
    setIsDetailDismissed(false);
    setSelectedOrderId(orderId);
    setIsDetailOpen(true);
  }, [displayedOrders, isOrderSection, isSearchingOrders, trimmedOrderSearch]);

  useEffect(() => {
    if (isDetailDismissed) {
      return;
    }
    const availablePool = displayedOrders.length ? displayedOrders : visibleOrders;
    const nextSelected = availablePool.find((order) => String(order.id) === String(selectedOrderId)) || availablePool[0] || null;
    setSelectedOrderId(nextSelected ? String(nextSelected.id) : '');
  }, [displayedOrders, isDetailDismissed, selectedOrderId, visibleOrders]);

  const selectedOrder =
    displayedOrders.find((order) => String(order.id) === String(selectedOrderId)) ||
    orders.find((order) => String(order.id) === String(selectedOrderId)) ||
    null;

  useEffect(() => {
    setDelegateTechnicianId(String(selectedOrder?.technicianId || technician?.id || ''));
  }, [selectedOrder?.id, selectedOrder?.technicianId, technician?.id]);

  const selectedReference = selectedOrder ? getOrderPrimaryReference(selectedOrder) : '—';
  const selectedSmartAddress = useMemo(() => getOrderSmartAddress(selectedOrder), [selectedOrder]);
  const selectedProgressSteps = useMemo(() => buildProgressSteps(selectedOrder, t), [selectedOrder, t]);
  const selectedQuickActions = useMemo(() => getAvailableQuickActions(selectedOrder), [selectedOrder]);
  const tabCounts = {
    overview: activeOrders.length,
    today: todayOrders.length,
    tomorrow: tomorrowOrders.length,
    week: weekOrders.length,
    followUp: followUpOrders.length,
    returns: returnOrders.length,
    completed: completedOrders.length,
    announcements: announcements.length,
  };
  const tabs = [
    { key: 'overview', label: t.allTasks, count: tabCounts.overview, path: '/technician' },
    { key: 'today', label: t.today, count: tabCounts.today, path: '/technician/today' },
    { key: 'tomorrow', label: t.tomorrow, count: tabCounts.tomorrow, path: '/technician/tomorrow' },
    { key: 'week', label: t.week, count: tabCounts.week, path: '/technician/week' },
    { key: 'follow-up', label: t.followUpJobs, count: tabCounts.followUp, path: '/technician/follow-up' },
    { key: 'returns', label: t.returnJobs, count: tabCounts.returns, path: '/technician/returns' },
    { key: 'completed', label: t.completedOrders, count: tabCounts.completed, path: '/technician/completed' },
    { key: 'announcements', label: t.announcements, count: tabCounts.announcements, path: '/technician/announcements' },
    ...(isRegionalLead ? [{ key: 'team', label: t.teamsTitle, count: teamTechnicians.length, path: '/technician/team' }] : []),
    { key: 'account', label: t.myAccount, count: null, path: '/technician/account' },
  ];
  const showDetailOverlay = isDetailOpen && selectedOrder && isOrderSection;
  const showTaskListPanel = activeSectionKey === 'account' || !showDetailOverlay;
  const exportScope = useMemo(() => {
    if (activeSectionKey === 'today') {
      return { scopeLabel: 'technician-daily', fileDate: operationalDate };
    }
    if (activeSectionKey === 'tomorrow') {
      return { scopeLabel: 'technician-tomorrow', fileDate: tomorrowDate };
    }
    if (activeSectionKey === 'week') {
      return { scopeLabel: 'technician-week', fileDate: operationalDate };
    }
    if (activeSectionKey === 'follow-up') {
      return { scopeLabel: 'technician-follow-up', fileDate: operationalDate };
    }
    if (activeSectionKey === 'completed') {
      return { scopeLabel: 'technician-completed', fileDate: operationalDate };
    }
    return { scopeLabel: 'technician-all', fileDate: operationalDate };
  }, [activeSectionKey, operationalDate, tomorrowDate]);
  const sectionHeading = getSectionHeading(
    activeSectionKey,
    t,
    operationalDate,
    tomorrowDate,
    activeOrders.length,
    isSearchingOrders
  );

  useEffect(() => {
    setIsDetailDismissed(false);
    setIsDetailOpen(false);
    setOrderSearch('');
    setBoardFilters(createOrderBoardFilters());
  }, [activeSectionKey]);

  useEffect(() => {
    setSupportReason(selectedOrder?.suspensionReason || '');
    setSupportNote(selectedOrder?.suspensionNote || '');
    setClosureNote(selectedOrder?.completionNote || '');
    setClosureDelayReason(selectedOrder?.delayReason || '');
    setClosureDelayNote(selectedOrder?.delayNote || '');
    setOtpCode(selectedOrder?.zamilOtpCode || '');
  }, [
    selectedOrder?.completionNote,
    selectedOrder?.delayNote,
    selectedOrder?.delayReason,
    selectedOrder?.id,
    selectedOrder?.suspensionNote,
    selectedOrder?.suspensionReason,
    selectedOrder?.zamilOtpCode,
  ]);

  const replaceOrder = (nextOrder) => {
    if (!nextOrder?.id) {
      return;
    }
    setPayload((current) => ({
      ...(current || {}),
      orders: (current?.orders || []).map((order) => (String(order.id) === String(nextOrder.id) ? nextOrder : order)),
    }));
  };

  const updateBoardFilter = (key, value) => {
    setBoardFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'city' && value !== current.city) {
        next.district = 'all';
      }
      return next;
    });
  };

  const handleSelectOrder = (orderId) => {
    setIsDetailDismissed(false);
    setSelectedOrderId(String(orderId));
    setIsDetailOpen(true);
  };

  const handleCloseDetails = () => {
    setIsDetailDismissed(true);
    setIsDetailOpen(false);
    setSelectedOrderId('');
  };

  const handleShareOrder = async (order) => {
    try {
      await shareOrderSummary(order, { lang });
      toast.success(t.shareOpened);
    } catch (error) {
      if (error?.name !== 'AbortError') {
        toast.error(t.shareFailed);
      }
    }
  };

  const handleStatusUpdate = async (order, status) => {
    try {
      setUpdatingOrderId(String(order.id));
      const data = await coreRepository.technicians.updateOrderStatus(order.id, status);
      const nextOrder = data?.order || order;
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      toast.success(t.statusSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setUpdatingOrderId('');
    }
  };

  const handleAvailabilitySave = async (draft = coverageAvailabilityDraft) => {
    if (!technician?.id) {
      return;
    }

    const nextStatus = resolveAvailabilityStatusFromCoverage(draft);
    try {
      setSavingAvailability(true);
      const data = await coreRepository.technicians.updateAvailability(technician.id, {
        status: nextStatus,
        availabilityByCoverage: Object.fromEntries(
          Object.entries(draft || {}).map(([coverageKey, entry]) => [
            coverageKey,
            {
              ...entry,
              isAvailable: Boolean(entry?.isAvailable),
            },
          ])
        ),
      });
      const nextTechnician = data?.technician || technician;
      setPayload((current) => ({
        ...(current || {}),
        technician: nextTechnician,
      }));
      toast.success(t.availabilitySaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setSavingAvailability(false);
    }
  };

  const updateCoverageAvailabilityDraft = (coverageKey, patch) => {
    setCoverageAvailabilityDraft((current) => ({
      ...current,
      [coverageKey]: {
        ...(current[coverageKey] || { isAvailable: true, dailyAcCapacity: 0 }),
        ...patch,
      },
    }));
  };

  const handleExportReport = async (format) => {
    const exportOrders = displayedOrders.length ? displayedOrders : visibleOrders;
    try {
      setPrintingFormat(format);
      await exportOrdersReport({
        orders: exportOrders,
        lang,
        scopeLabel: exportScope.scopeLabel,
        fileDate: exportScope.fileDate,
        format,
        reportTitle: isRegionalLead
          ? lang === 'ar'
            ? 'تقرير مدير الفنيين'
            : 'Regional technician report'
          : lang === 'ar'
            ? 'تقرير مهام الفني'
            : 'Technician tasks report',
      });
      toast.success(lang === 'ar' ? 'تم تصدير التقرير بنجاح.' : 'Report exported successfully.');
    } catch (error) {
      toast.error(error?.message || (lang === 'ar' ? 'تعذر تصدير التقرير.' : 'Unable to export report.'));
    } finally {
      setPrintingFormat('');
    }
  };

  const handleExportOrder = async (order, tabPosition) => {
    const orderId = String(order?.id || '');
    if (!orderId || exportingOrderId) {
      return;
    }

    let fileCreated = false;
    try {
      setExportingOrderId(orderId);
      const reference = getOrderPrimaryReference(order) || orderId;
      await exportOrdersReport({
        orders: [order],
        lang,
        scopeLabel: `technician-order-${String(reference).replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
        fileDate: getOrderTaskDate(order) || operationalDate,
        format: 'pdf',
        reportTitle: lang === 'ar' ? `طلب ${reference}` : `Order ${reference}`,
        viewContext: {
          tabKey: activeSectionKey,
          tabLabel: sectionHeading.title,
          position: tabPosition,
        },
      });
      fileCreated = true;
      const result = await coreRepository.technicians.recordOrderExport(order.id, {
        format: 'pdf',
        tabKey: activeSectionKey,
        tabPosition,
      });
      replaceOrder({
        ...order,
        ...(result?.exportSummary || {}),
      });
      toast.success(t.exportRecorded);
    } catch (error) {
      toast.error(fileCreated ? t.exportRecordFailed : error?.message || t.updating);
    } finally {
      setExportingOrderId('');
    }
  };

  const handleSupportRequest = async () => {
    if (!selectedOrder?.id) {
      return;
    }

    if (!supportReason.trim()) {
      toast.error(lang === 'ar' ? 'اختر سبب طلب الدعم أولاً.' : 'Choose a support reason first.');
      return;
    }

    try {
      setUpdatingOrderId(String(selectedOrder.id));
      const data = await coreRepository.technicians.updateOrderStatus(selectedOrder.id, 'rescheduled', {
        suspensionReason: supportReason,
        suspensionNote: supportNote.trim(),
      });
      coreRepository.chats.sendInternal(
        selectedOrder.id,
        [
          lang === 'ar' ? 'طلب دعم من الفني' : 'Technician support request',
          `${t.supportReasonLabel}: ${supportReason}`,
          supportNote.trim() ? `${t.supportNoteLabel}: ${supportNote.trim()}` : '',
        ].filter(Boolean).join('\n')
      ).catch(() => {});
      const nextOrder = data?.order || selectedOrder;
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      toast.success(t.supportSaved);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setUpdatingOrderId('');
    }
  };

  const handleDelegateOrder = (targetOrder = selectedOrder, targetTechnicianId = delegateTechnicianId) => {
    if (!targetOrder?.id || !targetTechnicianId) {
      return;
    }

    const normalizedTargetId = String(targetTechnicianId);
    const currentTechnicianId = String(targetOrder.technicianId || technician?.id || '');
    if (normalizedTargetId === currentTechnicianId) {
      setDelegateTechnicianId(currentTechnicianId);
      return;
    }

    const targetTechnician = normalizedTargetId === String(technician?.id || '')
      ? technician
      : teamTechnicians.find((member) => String(member.id) === normalizedTargetId);
    if (!targetTechnician) {
      toast.error(lang === 'ar' ? 'الفني المحدد غير موجود ضمن فريقك.' : 'The selected technician is not in your team.');
      return;
    }

    setPendingDelegation({
      order: targetOrder,
      targetTechnicianId: normalizedTargetId,
      targetTechnicianName: targetTechnician.name,
      currentTechnicianName: targetOrder.technicianName || technician?.name || '—',
    });
  };

  const confirmDelegateOrder = async () => {
    if (!pendingDelegation?.order?.id || !pendingDelegation.targetTechnicianId) {
      return;
    }

    const { order: targetOrder, targetTechnicianId, targetTechnicianName } = pendingDelegation;

    try {
      setDelegatingOrderId(String(targetOrder.id));
      const data = await coreRepository.orders.update(targetOrder.id, {
        technicianId: targetTechnicianId,
      });
      const nextOrder = data?.order || {
        ...targetOrder,
        technicianId: targetTechnicianId,
        technicianName: targetTechnicianName,
      };
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      setDelegateTechnicianId(String(nextOrder.technicianId || targetTechnicianId));
      setPendingDelegation(null);
      toast.success(t.delegateSaved);
      window.dispatchEvent(new CustomEvent('operations-updated'));
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setDelegatingOrderId('');
    }
  };

  const cancelDelegateOrder = () => {
    setDelegateTechnicianId(String(pendingDelegation?.order?.technicianId || technician?.id || ''));
    setPendingDelegation(null);
  };

  const handleProofUpload = async (file) => {
    if (!selectedOrder?.id || !file) {
      return;
    }

    try {
      setUploadingProof(true);
      const optimizedDataUrl = await optimizeImageFile(file);
      const data = await coreRepository.technicians.uploadProof(selectedOrder.id, {
        name: file.name || `proof-${Date.now()}.jpg`,
        url: optimizedDataUrl,
      });
      const nextOrder = data?.order || selectedOrder;
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      toast.success(t.proofUploaded);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setUploadingProof(false);
    }
  };

  const handleRequestClosure = async () => {
    if (!selectedOrder?.id) {
      return;
    }

    try {
      setRequestingClosure(true);
      const data = await coreRepository.technicians.requestClosure(selectedOrder.id, {
        completionNote: closureNote.trim(),
        delayReason: closureDelayReason.trim(),
        delayNote: closureDelayNote.trim(),
      });
      const nextOrder = data?.order || selectedOrder;
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      toast.success(t.closureRequested);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setRequestingClosure(false);
    }
  };

  const handleSubmitOtp = async () => {
    if (!selectedOrder?.id || !otpCode.trim()) {
      toast.error(lang === 'ar' ? 'أدخل رمز OTP أولاً.' : 'Enter the OTP code first.');
      return;
    }

    try {
      setSubmittingOtp(true);
      const data = await coreRepository.technicians.submitClosureOtp(selectedOrder.id, otpCode.trim());
      const nextOrder = data?.order || selectedOrder;
      replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      setOtpCode(nextOrder.zamilOtpCode || otpCode.trim());
      toast.success(t.otpSubmitted);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.updating);
    } finally {
      setSubmittingOtp(false);
    }
  };

  const renderOrderDetailContent = () => {
    if (!selectedOrder) {
      return <div className="tech-empty-state">{t.noSelection}</div>;
    }

    return (
      <div className="task-detail-stack">
        <div className="technician-detail-primary-actions">
          <button className="btn-secondary" onClick={() => handleShareOrder(selectedOrder)} type="button">
            <FiShare2 aria-hidden="true" />
            {t.shareOrder}
          </button>
          <CopySoIdButton lang={lang} order={selectedOrder} />
        </div>
        <article className="detail-card drawer-task-content">
          <OrderDetailCoreSections
            contactActions={buildDefaultOrderContactActions({
              lang,
              labels: {
                call: t.call,
                whatsapp: t.whatsapp,
                map: t.openMap,
              },
              getOrderReference: getOrderPrimaryReference,
              formatSaudiPhoneDisplay,
            })}
            getOrderReference={getOrderPrimaryReference}
            labels={{
              ...t,
              preferred: t.preferredSlot,
              scheduled: t.scheduledSlot,
              devicesTitle: lang === 'ar' ? 'أجهزة هذا الطلب' : 'Devices in this order',
              serviceTitle: t.taskType,
            }}
            lang={lang}
            order={selectedOrder}
            serviceSubtext={`${t.status}: ${getOrderDisplayStatus(selectedOrder, lang) || '—'} • ${t.assignedTechnician}: ${selectedOrder.technicianName || technician?.name || '—'}`}
          />
        </article>

        {isRegionalLead && teamTechnicians.length && String(selectedOrder.status || '').trim() !== 'completed' ? (
          <article className="detail-card support-request-panel">
            <div className="task-detail-head compact">
              <div>
                <h4>{t.delegateTitle}</h4>
                <p className="muted">{t.delegateHint}</p>
              </div>
            </div>
            <div className="support-request-grid">
              <label className="field">
                <span className="field-label">{t.delegateSelect}</span>
                <select className="input" value={delegateTechnicianId} onChange={(event) => setDelegateTechnicianId(event.target.value)}>
                  <option value={String(technician?.id || '')}>{t.delegateSelf}</option>
                  {teamTechnicians.map((member) => (
                    <option key={member.id} value={String(member.id)}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              className="btn-secondary"
              disabled={delegatingOrderId === String(selectedOrder.id)}
              onClick={() => handleDelegateOrder()}
              type="button"
            >
              {delegatingOrderId === String(selectedOrder.id) ? t.updating : t.delegateAction}
            </button>
          </article>
        ) : null}

        <article className="detail-card technician-progress-panel">
          <div className="task-detail-head compact">
            <div>
              <h4>{t.workflowTitle}</h4>
              <p className="muted">{selectedReference}</p>
            </div>
          </div>
          <div className="status-rail compact-status-rail">
            {selectedProgressSteps.map((step, index) => (
              <div className={`status-step${step.active ? ' active' : ''}`} key={step.key}>
                <span>{index + 1}</span>
                <strong>{step.label}</strong>
              </div>
            ))}
          </div>
          <div className="task-status-chip-row">
            <div className="task-status-chip">
              <span>{t.status}</span>
              <strong>{getOrderDisplayStatus(selectedOrder, lang) || '—'}</strong>
            </div>
            <div className="task-status-chip">
              <span>{t.proofStatus}</span>
              <strong>{formatStatusChipLabel(selectedOrder.proofStatus)}</strong>
            </div>
            <div className="task-status-chip">
              <span>{t.zamilStatus}</span>
              <strong>{formatStatusChipLabel(selectedOrder.zamilClosureStatus)}</strong>
            </div>
          </div>
        </article>

        <OrderInternalChatPanel lang={lang} order={selectedOrder} />

        <article className="detail-card">
          <div className="smart-address-card">
            <div className="smart-address-reference-row">
              <div>
                <span>{t.orderNumber}</span>
                <strong>{formatSoReference(selectedReference)}</strong>
              </div>
              <CopySoIdButton className="btn-light smart-address-copy-button" lang={lang} order={selectedOrder} />
            </div>
            <div className="smart-address-main">
              <span>{t.mainAddress}</span>
              <strong>{selectedSmartAddress.mainAddress}</strong>
              {selectedSmartAddress.details ? <small>{selectedSmartAddress.details}</small> : null}
            </div>
            <div className="smart-address-codes">
              <p>
                <span>{t.postalCode}</span>
                <strong>{selectedSmartAddress.postalCode || '—'}</strong>
              </p>
              <p>
                <span>{t.descriptiveCode}</span>
                <strong>{selectedSmartAddress.descriptiveCode || '—'}</strong>
              </p>
            </div>
          </div>
        </article>

        <div className="technician-simple-actions task-quick-grid">
          {selectedQuickActions.map((option) => (
            <button
              className={option.variant === 'primary' ? 'btn-primary' : option.variant === 'light' ? 'btn-light' : 'btn-secondary'}
              disabled={updatingOrderId === String(selectedOrder.id)}
              key={option.value}
              onClick={() => handleStatusUpdate(selectedOrder, option.value)}
              type="button"
            >
              {updatingOrderId === String(selectedOrder.id) ? t.updating : t[option.labelKey]}
            </button>
          ))}
        </div>

        {!['completed', 'canceled'].includes(String(selectedOrder.status || '').trim()) ? (
          <article className="detail-card support-request-panel">
            <div className="task-detail-head compact">
              <div>
                <h4>{t.supportTitle}</h4>
                <p className="muted">{t.supportHint}</p>
              </div>
            </div>
            <div className="support-request-grid">
              <label className="field">
                <span className="field-label">{t.supportReasonLabel}</span>
                <select className="input" value={supportReason} onChange={(event) => setSupportReason(event.target.value)}>
                  <option value="">{lang === 'ar' ? 'اختر السبب' : 'Choose reason'}</option>
                  {delayReasonOptions.map((option) => (
                    <option key={option.value} value={lang === 'ar' ? option.arLabel : option.label}>
                      {lang === 'ar' ? option.arLabel : option.label}
                    </option>
                  ))}
                  <option value={lang === 'ar' ? 'احتياج دعم من مدير العمليات' : 'Need operations manager support'}>
                    {lang === 'ar' ? 'احتياج دعم من مدير العمليات' : 'Need operations manager support'}
                  </option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">{t.supportNoteLabel}</span>
                <textarea
                  className="input"
                  placeholder={t.supportNotePlaceholder}
                  rows={3}
                  value={supportNote}
                  onChange={(event) => setSupportNote(event.target.value)}
                />
              </label>
            </div>
            <button
              className="btn-secondary"
              disabled={updatingOrderId === String(selectedOrder.id)}
              onClick={handleSupportRequest}
              type="button"
            >
              {updatingOrderId === String(selectedOrder.id) ? t.updating : t.sendSupportRequest}
            </button>
          </article>
        ) : null}

        <article className="detail-card closure-flow-panel">
          <div className="task-detail-head compact">
            <div>
              <h4>{t.closureTitle}</h4>
              <p className="muted">{t.closureHint}</p>
            </div>
          </div>

          <div className="task-status-chip-row">
            <div className="task-status-chip">
              <span>{t.proofPhotos}</span>
              <strong>{Array.isArray(selectedOrder.photos) ? selectedOrder.photos.length : 0}</strong>
            </div>
            <div className="task-status-chip">
              <span>{t.proofStatus}</span>
              <strong>{formatStatusChipLabel(selectedOrder.proofStatus)}</strong>
            </div>
            <div className="task-status-chip">
              <span>{t.zamilStatus}</span>
              <strong>{getClosureStateLabel(selectedOrder.zamilClosureStatus, t)}</strong>
            </div>
          </div>

          <div className="closure-uploader-row">
            <label className="btn-light ops-file-label closure-file-label">
              <input
                accept="image/*"
                capture="environment"
                hidden
                type="file"
                onChange={(event) => {
                  const nextFile = event.target.files?.[0] || null;
                  handleProofUpload(nextFile);
                  event.target.value = '';
                }}
              />
              {uploadingProof ? t.uploadingProof : t.uploadProof}
            </label>
            <p className="muted">{t.photoHint}</p>
          </div>

          {Array.isArray(selectedOrder.photos) && selectedOrder.photos.length ? (
            <div className="proof-photo-grid">
              {selectedOrder.photos.map((photo) => (
                <a className="proof-photo-card" href={photo.accessUrl || photo.url} key={photo.id} rel="noreferrer" target="_blank">
                  <img alt={photo.name || 'proof'} loading="lazy" src={photo.accessUrl || photo.url} />
                  <span>{photo.name || 'proof'}</span>
                </a>
              ))}
            </div>
          ) : (
            <div className="section-card tech-empty-state">{t.proofEmpty}</div>
          )}

          {['closed', 'completed'].includes(String(selectedOrder.zamilClosureStatus || '').trim()) ? (
            <div className="mandatory-status-panel">
              <strong>{t.zamilClosed}</strong>
              <p className="muted">{t.closureLocked}</p>
            </div>
          ) : (
            <>
              <div className="support-request-grid">
                <label className="field">
                  <span className="field-label">{t.closureNoteLabel}</span>
                  <textarea
                    className="input"
                    placeholder={t.closureNotePlaceholder}
                    rows={3}
                    value={closureNote}
                    onChange={(event) => setClosureNote(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t.closureDelayReasonLabel}</span>
                  <select className="input" value={closureDelayReason} onChange={(event) => setClosureDelayReason(event.target.value)}>
                    <option value="">{lang === 'ar' ? 'اختياري' : 'Optional'}</option>
                    {delayReasonOptions.map((option) => (
                      <option key={option.value} value={lang === 'ar' ? option.arLabel : option.label}>
                        {lang === 'ar' ? option.arLabel : option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">{t.closureDelayNoteLabel}</span>
                  <textarea
                    className="input"
                    placeholder={t.closureDelayNotePlaceholder}
                    rows={2}
                    value={closureDelayNote}
                    onChange={(event) => setClosureDelayNote(event.target.value)}
                  />
                </label>
              </div>

              <button
                className="btn-primary"
                disabled={requestingClosure || uploadingProof || !(selectedOrder.photos || []).length}
                onClick={handleRequestClosure}
                type="button"
              >
                {requestingClosure ? t.requestingClosure : t.requestClosure}
              </button>

              {['requested', 'otp_submitted'].includes(String(selectedOrder.zamilClosureStatus || '').trim()) ? (
                <div className="otp-submit-row">
                  <label className="field">
                    <span className="field-label">{t.otpLabel}</span>
                    <input
                      className="input otp-code-input"
                      inputMode="numeric"
                      maxLength={8}
                      placeholder={t.otpPlaceholder}
                      value={otpCode}
                      onChange={(event) => setOtpCode(event.target.value.replace(/\s+/g, ''))}
                    />
                  </label>
                  <button className="btn-secondary" disabled={submittingOtp || !otpCode.trim()} onClick={handleSubmitOtp} type="button">
                    {submittingOtp ? t.submittingOtp : t.submitOtp}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </article>

        <article className="detail-card">
          <div className="technician-simple-meta">
            <p>
              <span>{t.call}</span>
              <strong>{formatSaudiPhoneDisplay(selectedOrder.phone) || '—'}</strong>
            </p>
            <p>
              <span>{t.whatsapp}</span>
              <strong>{formatSaudiPhoneDisplay(selectedOrder.whatsappPhone || selectedOrder.phone) || '—'}</strong>
            </p>
          </div>
        </article>
      </div>
    );
  };

  if (loading) {
    return (
      <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="card">{t.loading}</div>
      </section>
    );
  }

  if (loadError) {
    const normalizedMessage = String(loadError.message || '').toLowerCase();
    const hint = normalizedMessage.includes('profile')
      ? t.profileMissingHint
      : loadError.status === 403 || normalizedMessage.includes('field access')
        ? t.accessDeniedHint
        : t.loadErrorHint;

    return (
      <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="section-card tech-error-panel">
          <div className="section-heading">
            <p className="eyebrow">{t.eyebrow}</p>
            <h1>{t.loadErrorTitle}</h1>
            <p className="section-subtitle">{hint}</p>
          </div>
          <p className="muted">{loadError.message}</p>
          <button className="btn-primary" onClick={() => window.dispatchEvent(new CustomEvent('operations-updated'))} type="button">
            {t.retry}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="technician-simple-shell">
        <header className="technician-app-header technician-simple-header">
          <div className="technician-title-block">
            <p className="eyebrow">{t.eyebrow}</p>
            <h1>{t.title}</h1>
            <p className="muted">{t.subtitle}</p>
          </div>

          {isOrderSection ? (
            <div className="technician-export-actions">
              <p className="muted">{t.exportHint}</p>
              <div className="helper-actions">
                <button className="btn-light" disabled={Boolean(printingFormat)} onClick={() => handleExportReport('excel')} type="button">
                  <FiFileText aria-hidden="true" /> {printingFormat === 'excel' ? '...' : t.exportExcel}
                </button>
                <button className="btn-primary" disabled={Boolean(printingFormat)} onClick={() => handleExportReport('pdf')} type="button">
                  <FiAlertCircle aria-hidden="true" /> {printingFormat === 'pdf' ? '...' : t.exportPdf}
                </button>
              </div>
            </div>
          ) : null}

          <div className="technician-simple-summary">
            <button
              className={`tech-summary-card total interactive-summary-card${activeSectionKey === 'overview' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician')}
              type="button"
            >
              <span>{t.activeOrders}</span>
              <strong>{activeOrders.length}</strong>
              <small>{t.activeOrdersHint.replace('{count}', activeOrders.length)}</small>
            </button>
            <button
              className={`tech-summary-card interactive-summary-card${activeSectionKey === 'today' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/today')}
              type="button"
            >
              <span>{t.todayOrders}</span>
              <strong>{todayOrders.length}</strong>
              <small>{operationalDate}</small>
            </button>
            <article className="tech-summary-card attention" aria-label={t.todayDevices}>
              <span>{t.todayDevices}</span>
              <strong>{todayDevices}</strong>
              <small>{operationalDate}</small>
            </article>
            <button
              className={`tech-summary-card success interactive-summary-card${activeSectionKey === 'tomorrow' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/tomorrow')}
              type="button"
            >
              <span>{t.tomorrowOrders}</span>
              <strong>{tomorrowOrders.length}</strong>
              <small>{tomorrowDate}</small>
            </button>
            <button
              className={`tech-summary-card success interactive-summary-card${activeSectionKey === 'week' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/week')}
              type="button"
            >
              <span>{t.weekOrders}</span>
              <strong>{weekOrders.length}</strong>
              <small>{`${operationalDate} - ${weekEndDate}`}</small>
            </button>
            <button
              className={`tech-summary-card follow-up interactive-summary-card${activeSectionKey === 'follow-up' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/follow-up')}
              type="button"
            >
              <span>{t.followUpJobs}</span>
              <strong>{followUpOrders.length}</strong>
              <small>{t.followUpReason}</small>
            </button>
            <button
              className={`tech-summary-card attention interactive-summary-card${activeSectionKey === 'returns' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/returns')}
              type="button"
            >
              <span>{t.returnJobs}</span>
              <strong>{returnOrders.length}</strong>
              <small>{t.openReturns}</small>
            </button>
            <button
              className={`tech-summary-card completed interactive-summary-card${activeSectionKey === 'completed' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/completed')}
              type="button"
            >
              <span>{t.completedOrders}</span>
              <strong>{completedOrders.length}</strong>
              <small>{t.completedOrdersHint}</small>
            </button>
            <button
              className={`tech-summary-card attention interactive-summary-card${activeSectionKey === 'announcements' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/announcements')}
              type="button"
            >
              <span>{t.announcements}</span>
              <strong>{announcements.length}</strong>
              <small>{t.announcementsHint}</small>
            </button>
            {isRegionalLead ? (
              <button
                className={`tech-summary-card interactive-summary-card${activeSectionKey === 'team' ? ' is-active' : ''}`}
                onClick={() => navigate('/technician/team')}
                type="button"
              >
                <span>{t.teamsTitle}</span>
                <strong>{teamTechnicians.length}</strong>
                <small>{busyTeamMembers} {t.busyTeams}</small>
              </button>
            ) : null}
            <button
              className={`tech-summary-card account interactive-summary-card${activeSectionKey === 'account' ? ' is-active' : ''}`}
              onClick={() => navigate('/technician/account')}
              type="button"
            >
              <span>{t.myAccount}</span>
              <strong>•</strong>
              <small>{technician?.name || user?.name}</small>
            </button>
          </div>
        </header>

        <nav className="technician-section-nav" aria-label={t.title}>
          {tabs.map((tab) => (
            <button className={activeSectionKey === tab.key ? 'active' : ''} key={tab.key} onClick={() => navigate(tab.path)} type="button">
              <span>{tab.label}</span>
              {tab.count != null ? <strong>{tab.count}</strong> : null}
            </button>
          ))}
        </nav>

        {selectedOrder && isOrderSection && !showDetailOverlay ? (
          <section className="technician-focus-strip">
            <div className="technician-focus-main">
              <span className="muted">{t.selectedTaskLabel}</span>
              <strong>{selectedReference}</strong>
              <p>{selectedOrder.customerName || '—'}</p>
              <div className="technician-focus-meta">
                <span>{getTaskDateLabel(selectedOrder)}</span>
                <span>{[selectedOrder.district, selectedOrder.city].filter(Boolean).join(' - ') || '—'}</span>
                <span>
                  {getOrderDeviceCount(selectedOrder)} {t.devices}
                </span>
              </div>
            </div>
            <div className="technician-focus-actions">
              <button className="btn-primary" onClick={() => safeOpen(getOrderMapsLink(selectedOrder))} type="button">
                {t.openMap}
              </button>
              <button className="btn-light" onClick={() => safeOpen(buildWhatsAppUrl(selectedOrder.whatsappPhone || selectedOrder.phone))} type="button">
                {t.whatsapp}
              </button>
              <button className="btn-light" onClick={() => safeOpen(`tel:${selectedOrder.phone || ''}`)} type="button">
                {t.call}
              </button>
            </div>
          </section>
        ) : null}

        <div className="technician-workspace">
          {showTaskListPanel ? (
            <div className="today-column technician-list-panel" id={activeSectionKey === 'tomorrow' ? 'tomorrow' : 'today'}>
              <div className="task-detail-head">
                <div>
                  <h3>{sectionHeading.title}</h3>
                  <p className="muted">{sectionHeading.subtitle}</p>
                </div>
              </div>

              {activeSectionKey === 'team' && isRegionalLead ? (
                <TeamsPanel
                  busyTeams={busyTeamMembers}
                  canManage={isRegionalLead}
                  lang={lang}
                  sectionRef={null}
                  t={t}
                  teams={teamManagement}
                />
              ) : activeSectionKey === 'account' ? (
                <div className="technician-simple-grid">
                  <article className="technician-simple-card">
                    <div className="technician-simple-card-head">
                      <strong>{technician?.name || user?.name}</strong>
                      <span className={`status-badge ${resolveAvailabilityStatusFromCoverage(coverageAvailabilityDraft)}`}>
                        {t[resolveAvailabilityStatusFromCoverage(coverageAvailabilityDraft)]}
                      </span>
                    </div>
                    <p className="muted">{t.accountHint}</p>
                    <div className="technician-simple-meta">
                      <p>
                        <span>{t.myAccount}</span>
                        <strong>{user?.email || '—'}</strong>
                      </p>
                      <p>
                        <span>{t.availability}</span>
                        <strong>{technician?.region || technician?.zone || '—'}</strong>
                      </p>
                    </div>
                    <div className="technician-simple-actions">
                      {technician?.phone ? (
                        <button className="btn-light" onClick={() => safeOpen(`tel:${technician.phone}`)} type="button">
                          {t.call}
                        </button>
                      ) : (
                        <button className="btn-light" disabled type="button">
                          {t.call}
                        </button>
                      )}
                    </div>
                  </article>

                  <article className="technician-simple-card technician-area-availability-card">
                    <div className="technician-simple-card-head">
                      <strong>{t.areaAvailability}</strong>
                      <span className={`status-badge ${resolveAvailabilityStatusFromCoverage(coverageAvailabilityDraft)}`}>
                        {t[resolveAvailabilityStatusFromCoverage(coverageAvailabilityDraft)]}
                      </span>
                    </div>
                    <p className="muted">{t.areaAvailabilityHint}</p>
                    {coverageKeys.length ? (
                      <div className="technician-area-availability-list">
                        {coverageKeys.map((coverageKey) => {
                          const entry = coverageAvailabilityDraft[coverageKey] || { isAvailable: true, dailyAcCapacity: 0 };
                          return (
                            <section className={`technician-area-availability-row${entry.isAvailable ? ' is-available' : ''}`} key={coverageKey}>
                              <div>
                                <strong>{getTechnicianCoverageLabel(coverageKey, lang)}</strong>
                                <label className="technician-area-toggle">
                                  <input
                                    checked={Boolean(entry.isAvailable)}
                                    onChange={(event) => updateCoverageAvailabilityDraft(coverageKey, { isAvailable: event.target.checked })}
                                    type="checkbox"
                                  />
                                  <span>{t.areaAvailable}</span>
                                </label>
                              </div>
                            </section>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="tech-empty-state">{t.noCoverageAreas}</div>
                    )}
                    <button
                      className="btn-primary"
                      disabled={savingAvailability || !coverageKeys.length}
                      onClick={() => handleAvailabilitySave()}
                      type="button"
                    >
                      {savingAvailability ? t.updating : t.saveAreaAvailability}
                    </button>
                  </article>
                </div>
              ) : activeSectionKey === 'announcements' ? (
                <div className="technician-announcements-list">
                  {announcements.length ? (
                    announcements.map((item) => (
                      <article className={`technician-announcement-card${item.isRead ? '' : ' unread'}`} key={item.id}>
                        <div>
                          <span className="status-badge info">
                            <FiBell aria-hidden="true" />
                            {t.announcements}
                          </span>
                          <strong>{item.title || t.announcements}</strong>
                        </div>
                        <p>{item.body || '—'}</p>
                        <small>{String(item.createdAt || '').slice(0, 16).replace('T', ' ') || '—'}</small>
                      </article>
                    ))
                  ) : (
                    <div className="tech-empty-state">{t.announcementsEmpty}</div>
                  )}
                </div>
              ) : (
                <>
                  <div className="technician-search-panel">
                    <label className="technician-search-field">
                      <span>{t.searchLabel}</span>
                      <input
                        className="input"
                        inputMode="search"
                        onChange={(event) => setOrderSearch(event.target.value)}
                        placeholder={t.searchPlaceholder}
                        type="search"
                        value={orderSearch}
                      />
                    </label>
                    <div className="technician-search-meta">
                      <small>{t.searchHint}</small>
                      {trimmedOrderSearch ? (
                        <button className="btn-light" onClick={() => setOrderSearch('')} type="button">
                          {t.searchClear}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {activeSectionKey === 'follow-up' ? (
                    <div className="technician-search-panel technician-sort-panel">
                      <label className="technician-search-field">
                        <span>{t.sortByDate}</span>
                        <select
                          className="input"
                          value={followUpSortDir}
                          onChange={(event) => setFollowUpSortDir(event.target.value)}
                        >
                          <option value="newest">{t.newestFirst}</option>
                          <option value="oldest">{t.oldestFirst}</option>
                        </select>
                      </label>
                    </div>
                  ) : null}

                  <OrderBoardFilterBar
                    className="technician-order-filter-panel"
                    filters={boardFilters}
                    filterOptions={filterOptions}
                    dateOptions={activeSectionKey === 'week' ? weekDateOptions : undefined}
                    lang={lang}
                    onFilterChange={updateBoardFilter}
                    onReset={() => setBoardFilters(createOrderBoardFilters())}
                    showArea={false}
                    showCourier={false}
                    showDate={activeSectionKey === 'week'}
                    showReturnSla={false}
                    showSearch={false}
                    showSla={false}
                    showStatus={false}
                    showTechnician={false}
                    variant="compact"
                  />

                  {displayedOrders.length ? (
                    <div className="technician-simple-grid">
                      {displayedOrders.map((order, orderIndex) => {
                        const attentionBadges = buildOrderAttentionBadges(order, operationalDate, t, lang);
                        const statusKey = getOrderDisplayStatusKey(order, lang);
                        const taskIsDeliveryOnly = isDeliveryOnlyTaskOrder(order);
                        const installationDate = getOrderInstallationDate(order);
                        const taskSequence = orderIndex + 1;
                        return (
                          <article
                            className={`tech-job-card ${order.status || 'pending'}${attentionBadges.length ? ' has-attention' : ''}${String(selectedOrderId) === String(order.id) ? ' selected' : ''}`}
                            key={order.id}
                          >
                            <button className="tech-job-select" onClick={() => handleSelectOrder(order.id)} type="button">
                              <div className="tech-job-top">
                                <div className="tech-job-identity">
                                  <span className="tech-job-sequence" aria-label={`${t.taskSequence}: ${taskSequence}`} title={t.taskSequence}>
                                    {String(taskSequence).padStart(2, '0')}
                                  </span>
                                  <span className="tech-job-reference">
                                    <FiFileText aria-hidden="true" />
                                    {getOrderPrimaryReference(order)}
                                  </span>
                                </div>
                                <div className="tech-job-badges">
                                  <span className={`tech-task-type-badge ${taskIsDeliveryOnly ? 'delivery' : 'installation'}`}>
                                    {taskIsDeliveryOnly ? t.deliveryOnly : t.installationTask}
                                  </span>
                                  <span className={`status-badge ${statusKey} ${getStatusTone(statusKey)}`}>
                                    {getOrderDisplayStatus(order, lang)}
                                  </span>
                                  {isOrderOpenReturn(order) ? (
                                    <span className="status-badge pending">
                                      {formatOrderReturnSlaLabel(order, lang)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>

                              {attentionBadges.length ? (
                                <div className="tech-job-attention-row">
                                  {attentionBadges.map((badge) => (
                                    <span className={`tech-attention-badge tone-${badge.tone}`} key={badge.key}>
                                      <FiAlertCircle aria-hidden="true" />
                                      <strong>{badge.label}</strong>
                                      <small>{badge.detail}</small>
                                    </span>
                                  ))}
                                </div>
                              ) : null}

                              <div className="tech-job-customer-row">
                                <div className="tech-job-title">
                                  <strong>{order.customerName || '—'}</strong>
                                  <small>{getTaskTypeLabel(order, t)}</small>
                                </div>
                                <span className="tech-job-phone-chip">
                                  <FiPhone aria-hidden="true" />
                                  {formatSaudiPhoneDisplay(order.phone) || '—'}
                                </span>
                              </div>

                              <div className="tech-job-spotlight">
                                <span className={taskIsDeliveryOnly ? 'delivery-date' : 'installation-date'}>
                                  <FiClock aria-hidden="true" />
                                  <div className="tech-job-date-copy">
                                    <small>{taskIsDeliveryOnly ? t.taskDate : t.installationDateStrong}</small>
                                    <strong>
                                      {taskIsDeliveryOnly
                                        ? formatSlot(getTaskDateLabel(order), order.scheduledTime)
                                        : formatSlot(installationDate || getTaskDateLabel(order), order.scheduledTime)}
                                    </strong>
                                  </div>
                                </span>
                                <span>
                                  <FiMapPin aria-hidden="true" />
                                  <strong>{[order.district, order.city].filter(Boolean).join(' - ') || '—'}</strong>
                                </span>
                              </div>

                              <div className="tech-job-meta-grid">
                                <span>
                                  <FiTool aria-hidden="true" />
                                  {t.devices}: {getOrderDeviceCount(order)}
                                </span>
                                <span>
                                  {t.taskDate}: {getTaskDateLabel(order)}
                                </span>
                                <span>
                                  {t.pickupDate}: {getOrderPickupDate(order) || '—'}
                                </span>
                                {String(order.status || '').trim() === 'completed' ? (
                                  <span>
                                    {t.completedAt}: {String(order.completedAt || order.updatedAt || '—').slice(0, 16).replace('T', ' ')}
                                  </span>
                                ) : null}
                                {activeSectionKey === 'follow-up' || activeSectionKey === 'returns' ? (
                                  <span>
                                    {activeSectionKey === 'returns' ? t.returnSla : t.followUpReason}:{' '}
                                    {activeSectionKey === 'returns'
                                      ? formatOrderReturnSlaLabel(order, lang)
                                      : getFollowUpReasonLabel(order, operationalDate, t, lang)}
                                  </span>
                                ) : null}
                              </div>

                              {Number(order.exportCount || 0) > 0 ? (
                                <div className="tech-job-export-state">
                                  <strong>{t.exportedBefore}</strong>
                                  <span>{t.exportCountLabel}: {order.exportCount}</span>
                                  <span>{t.exportedBy}: {order.lastExportedByName || '—'}</span>
                                  {Number(order.lastExportTabPosition || 0) > 0 ? (
                                    <span>{t.lastExportPosition}: #{order.lastExportTabPosition}</span>
                                  ) : null}
                                  <small>{formatExportTimestamp(order.lastExportedAt, lang)}</small>
                                </div>
                              ) : null}

                              <span className="tech-job-open-hint">{t.openDetails}</span>
                            </button>

                            <TechnicianOrderActions
                              delegating={delegatingOrderId === String(order.id)}
                              exporting={exportingOrderId === String(order.id)}
                              isRegionalLead={isRegionalLead}
                              labels={t}
                              lang={lang}
                              onCall={(targetOrder) => safeOpen(`tel:${targetOrder.phone || ''}`)}
                              onDelegate={handleDelegateOrder}
                              onExport={(targetOrder) => handleExportOrder(targetOrder, taskSequence)}
                              onOpenMap={(targetOrder) => safeOpen(getOrderMapsLink(targetOrder))}
                              onOpenWhatsApp={(targetOrder) => safeOpen(buildWhatsAppUrl(targetOrder.whatsappPhone || targetOrder.phone))}
                              onShare={handleShareOrder}
                              order={order}
                              teamTechnicians={teamTechnicians}
                              technician={technician}
                            />
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="tech-empty-state">
                      {isSearchingOrders
                        ? t.searchNoResults
                        : activeSectionKey === 'follow-up'
                          ? t.followUpEmpty
                        : activeSectionKey === 'returns'
                          ? t.returnEmpty
                          : activeSectionKey === 'completed'
                            ? t.completedEmpty
                            : t.noTasks}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>

        <TechnicianOrderDetailDrawer
          closeLabel={isMobile ? t.backToTasks : t.closeDetails}
          isRTL={isRTL}
          onClose={isMobile ? () => setIsDetailOpen(false) : handleCloseDetails}
          open={showDetailOverlay}
          subtitle={selectedOrder ? `${selectedReference} - ${selectedOrder.customerName || '—'}` : t.noSelection}
          title={t.selectedTask}
        >
          <div className="task-detail-panel technician-detail-panel" ref={detailPanelRef}>
            {renderOrderDetailContent()}
          </div>
        </TechnicianOrderDetailDrawer>

        <nav
          aria-hidden={showDetailOverlay}
          aria-label={t.title}
          className={`bottom-tab-bar technician-mobile-tabbar${showDetailOverlay ? ' is-hidden-while-detail-open' : ''}`}
        >
          {tabs.map((tab) => (
            <button className={activeSectionKey === tab.key ? 'active' : ''} key={`mobile-${tab.key}`} onClick={() => navigate(tab.path)} type="button">
              <strong>{tab.count ?? '•'}</strong>
              <span>{tab.label}</span>
            </button>
          ))}
        </nav>
      </div>

      <ActionDialog
        cancelLabel={t.delegateConfirmCancel}
        confirmLabel={t.delegateConfirmSubmit}
        description={
          pendingDelegation
            ? t.delegateConfirmDescription({
                order: getOrderPrimaryReference(pendingDelegation.order),
                current: pendingDelegation.currentTechnicianName,
                next: pendingDelegation.targetTechnicianName,
              })
            : ''
        }
        loading={Boolean(pendingDelegation && delegatingOrderId === String(pendingDelegation.order.id))}
        onCancel={cancelDelegateOrder}
        onConfirm={confirmDelegateOrder}
        open={Boolean(pendingDelegation)}
        title={t.delegateConfirmTitle}
      />
    </section>
  );
}

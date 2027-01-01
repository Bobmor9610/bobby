import { collectOrderExport, orderExportErrorMessage } from '../utils/orderExportPages';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  FiAlertCircle,
  FiBell,
  FiBriefcase,
  FiClock,
  FiFileText,
  FiMapPin,
  FiKey,
  FiPhone,
  FiShare2,
  FiTool,
} from 'react-icons/fi';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import CopySoIdButton from '../components/CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../components/OrderDetailCoreSections';
import OrderInternalChatPanel from '../components/OrderInternalChatPanel';
import OrderWhatsAppChatPanel from '../components/OrderWhatsAppChatPanel';
import TechnicianClosureDialog from '../components/TechnicianClosureDialog';
import TechnicianSiteIssueCard from '../components/technician/TechnicianSiteIssueCard';
import TechnicianCopperSection from '../components/copper/TechnicianCopperSection';
import TechnicianClosureCenter from '../components/technician/TechnicianClosureCenter';
import TechnicianOrderCardActions from '../components/TechnicianOrderCardActions';
import TechnicianOrderDetailDrawer from '../components/TechnicianOrderDetailDrawer';
import TechnicianOrderPage from '../components/TechnicianOrderPage';
import TechnicianOrderPreview from '../components/TechnicianOrderPreview';
import TechnicianOperationsBoard from '../components/technician/TechnicianOperationsBoard';
import TechnicianScopeInsights from '../components/technician/TechnicianScopeInsights';
import TechnicianSectionHeader from '../components/technician/TechnicianSectionHeader';
import { getTechnicianSectionCopy } from '../components/technician/technicianSectionCopy';
import TechnicianOrderFilters from '../components/technician/TechnicianOrderFilters';
import TechnicianGlobalOrderSearch from '../components/technician/TechnicianGlobalOrderSearch';
import TechnicianOrderList from '../components/technician/TechnicianOrderList';
import TechnicianOrderLoadState from '../components/technician/TechnicianOrderLoadState';
import ComplaintQueuePanel from '../components/customerService/ComplaintQueuePanel';
import TechnicianManagerProjects from './TechnicianManagerProjects';
import TechnicianProjectTasks from './TechnicianProjectTasks';
import TechnicianTeamManagement from './TechnicianTeamManagement';
import { ActionDialog } from '../components/ui';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay, notificationsService } from '../services/api';
import coreRepository from '../repositories/coreRepository';
import useTechnicianOrderList from '../hooks/useTechnicianOrderList';
import useTechnicianWorkspaceSummary from '../hooks/useTechnicianWorkspaceSummary';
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
  getOrderSoId,
  getOrderReturnDaysRemaining,
  getOrderSmartAddress,
  getOrderTaskDate,
  isDeliveryOnlyTaskOrder,
  isOrderOpenReturn,
  nextDateString,
} from '../utils/internalOrders';
import { buildOrderFilterOptions } from '../utils/orderBoardFilters';
import {
  getTechnicianCoverageCityKeys,
  getTechnicianCoverageLabel,
} from '../utils/technicianCoverage';
import { shareOrderSummary } from '../utils/orderSharing';
import { getTechnicianClosureAction } from '../utils/technicianClosure';
import usePaidOrderStates from '../hooks/usePaidOrderStates';
import TechnicianPaidOrderCard from '../components/technician/TechnicianPaidOrderCard';
import { isCustomerPaidOrder } from '../services/customerPaidOrdersApi';
import {
  exportTechnicianDispatchExcel,
  exportTechnicianDispatchPdf,
  exportWarehouseExcel,
} from '../utils/technicianDispatchExport';
import operationsCopy from '../constants/operationsWorkspaceCopy';
import {
  buildTechnicianOrderParams,
  getTechnicianExportFileDate,
  createTechnicianOrderQuery,
  parseTechnicianOrderUrlQuery,
  queryForTechnicianSection,
  submitTechnicianOrderQuery,
} from '../utils/technicianOrderQuery';
import {
  buildTechnicianDayPath,
  buildTechnicianTeamLoad,
  buildTechnicianWeekDays,
  formatTechnicianScopeDate,
  getTechnicianScopeRange,
  groupTechnicianOrdersByTaskDate,
  isTechnicianScopeSection,
  resolveTechnicianRouteSection,
  summarizeTechnicianScopeOrders,
} from '../utils/technicianWorkspaceSections';
import { orderStatusTone } from '../utils/orderStatusTone';

// Filters a user can set from the filter form; the section's own defaults
// (scope, work queue, operational date) are not counted as active filters.
const USER_FILTER_KEYS = ['source', 'status', 'cities', 'acTypes', 'technicianId', 'technicianIds', 'warehouseReceipt', 'district', 'dateFrom', 'dateTo', 'assignmentState', 'slaRisk'];
const countActiveFilters = (query = {}) => USER_FILTER_KEYS.filter((key) => String(query[key] ?? '').trim()).length;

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
    networkErrorHint: 'Could not reach the server. Check your internet connection and try again.',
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
    allDetails: 'All details',
    backToTasks: 'Back to tasks',
    closeDetails: 'Close',
    selectedTaskLabel: 'Current task',
    routeCount: 'Stops',
    proofStatus: 'Proof status',
    zamilStatus: 'Zamil close',
    closureMode: 'Closure mode',
    internalDirectClosure: 'Direct RentIT closure',
    taskType: 'Task type',
    taskDate: 'Task date',
    pickupDate: 'Pickup date',
    deliveryOnly: 'Delivery only',
    installationTask: 'Installation task',
    quickStatusTitle: 'Fast update',
    closureTitle: 'Task closure',
    closureCenter: 'Closure center',
    closureCenterHint: 'Every order due today and every order waiting for the customer OTP, in one place.',
    openClosureCenter: 'Close from the closure center',
    closureCenterMovedHint: 'Closing now happens in the closure center so pending OTPs stay visible.',
    pendingOtpBanner: '{count} order(s) waiting for the customer OTP',
    closureHint: 'Request the Zamil OTP, then enter it to close the task on site. Proof photos are optional.',
    directClosureHint: 'This internal order closes directly in RentIT without a Zamil OTP. Proof photos remain optional.',
    proofPhotos: 'Proof photos',
    uploadProof: 'Upload proof photo',
    uploadingProof: 'Uploading proof...',
    requestClosure: 'Request Zamil OTP',
    enterClosureOtp: 'Enter OTP',
    completeDirect: 'Close internal task',
    proofUploaded: 'Proof photo uploaded.',
    proofEmpty: 'No proof photos uploaded yet.',
    photoHint: 'Use the phone camera or a saved image. The file is uploaded securely to evidence storage.',
    closureLocked: 'This task is waiting for review or already closed.',
    zamilRequested: 'OTP requested',
    zamilSubmitted: 'OTP submitted',
    zamilClosed: 'Closure approved',
    orderNotFound: 'This assigned order is unavailable or no longer visible to your account.',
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
    exportOrder: 'Export order',
    exportingOrder: 'Exporting...',
    exportHint: 'Exports the orders shown in the current section.',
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
    networkErrorHint: 'تعذّر الوصول إلى الخادم. تحقّق من اتصال الإنترنت وأعد المحاولة.',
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
    allDetails: 'كافة التفاصيل',
    backToTasks: 'العودة للمهام',
    closeDetails: 'إغلاق',
    selectedTaskLabel: 'المهمة الحالية',
    routeCount: 'المشوار',
    proofStatus: 'حالة الإثبات',
    zamilStatus: 'إغلاق الزامل',
    closureMode: 'طريقة الإغلاق',
    internalDirectClosure: 'إغلاق مباشر في RentIT',
    taskType: 'نوع المهمة',
    taskDate: 'تاريخ المهمة',
    pickupDate: 'تاريخ Pick up',
    deliveryOnly: 'توصيل فقط',
    installationTask: 'تركيب',
    quickStatusTitle: 'تحديث سريع',
    closureTitle: 'إغلاق المهمة',
    closureCenter: 'مركز الإغلاق',
    closureCenterHint: 'كل طلبات اليوم وكل طلب ينتظر رمز العميل في مكان واحد.',
    openClosureCenter: 'الإغلاق من مركز الإغلاق',
    closureCenterMovedHint: 'أصبح الإغلاق في مركز الإغلاق حتى تبقى الرموز المعلقة ظاهرة.',
    pendingOtpBanner: '{count} طلب بانتظار رمز العميل',
    closureHint: 'اطلب رمز OTP من الزامل، ثم أدخل الرمز لإغلاق المهمة في الموقع. صور الإثبات اختيارية.',
    directClosureHint: 'هذا طلب داخلي ويُغلق مباشرة في RentIT دون رمز OTP من زامل. صور الإثبات اختيارية.',
    proofPhotos: 'صور الإثبات',
    uploadProof: 'رفع صورة إثبات',
    uploadingProof: 'جارٍ رفع الإثبات...',
    requestClosure: 'طلب OTP من الزامل',
    enterClosureOtp: 'إدخال OTP',
    completeDirect: 'إغلاق الطلب الداخلي',
    proofUploaded: 'تم رفع صورة الإثبات.',
    proofEmpty: 'لا توجد صور إثبات مرفوعة حتى الآن.',
    photoHint: 'استخدم كاميرا الجوال أو صورة محفوظة، وسيُرفع الملف بأمان إلى مخزن الإثباتات.',
    closureLocked: 'هذه المهمة بانتظار المراجعة أو أُغلقت بالفعل.',
    zamilRequested: 'تم طلب OTP',
    zamilSubmitted: 'تم إرسال OTP',
    zamilClosed: 'تم اعتماد الإغلاق',
    orderNotFound: 'هذا الطلب غير متاح أو لم يعد ظاهراً ضمن الطلبات المسندة إلى حسابك.',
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
    exportOrder: 'تصدير الطلب',
    exportingOrder: 'جارٍ التصدير...',
    exportHint: 'يُصدّر الطلبات الظاهرة في القسم الحالي.',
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
    networkErrorHint: 'Could not reach the server. Check your internet connection and try again.',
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
    networkErrorHint: 'تعذّر الوصول إلى الخادم. تحقّق من اتصال الإنترنت وأعد المحاولة.',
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
  if (!normalized) return 'SO ID: —';
  return `SO ID: ${normalized.replace(/^SO(?:\s*ID)?\s*[:#]\s*/i, '')}`;
};

const getTaskTypeLabel = (order, t) => (isDeliveryOnlyTaskOrder(order) ? t.deliveryOnly : t.installationTask);
const getTaskDateLabel = (order) =>
  getOrderTaskDate(order) || getOrderDeliveryDate(order) || getOrderPickupDate(order) || getOrderInstallationDate(order) || '—';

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

const orderMatchesTechnicianRouteId = (order, routeId) => {
  const target = String(routeId || '').trim();
  if (!target) return false;
  return [order?.id, order?.numericId, order?.requestNumber, order?.soId, order?.woId]
    .some((value) => String(value || '').trim() === target);
};

// Technicians cannot request or perform rescheduling (owner decision 2026-11-12); the
// server refuses it too. Operations and customer service reschedule orders.
export const getAvailableQuickActions = (order) => {
  const status = String(order?.status || '').trim();
  const actions = [];

  if (!['in_transit', 'completed'].includes(status)) {
    actions.push({ value: 'in_transit', labelKey: 'startRoute', variant: 'secondary' });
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

const optimizeImageFile = async (file, maxDimension = 1600, quality = 0.78) => {
  if (
    !file ||
    !String(file.type || '').startsWith('image/') ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL?.createObjectURL !== 'function'
  ) {
    return file;
  }

  const sourceUrl = URL.createObjectURL(file);
  let image;
  try {
    image = await new Promise((resolve, reject) => {
      const nextImage = new Image();
      nextImage.onload = () => resolve(nextImage);
      nextImage.onerror = () => reject(new Error('Unable to process image'));
      nextImage.src = sourceUrl;
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }

  const width = Number(image?.width) || 0;
  const height = Number(image?.height) || 0;
  if (!width || !height) {
    return file;
  }

  const ratio = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const context = canvas.getContext('2d');
  if (!context || typeof canvas.toBlob !== 'function') {
    return file;
  }

  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const optimizedBlob = await new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
  if (!optimizedBlob?.size) {
    return file;
  }

  const baseName = String(file.name || `proof-${Date.now()}`)
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-');
  return new File([optimizedBlob], `${baseName || 'proof'}.jpg`, {
    type: 'image/jpeg',
    lastModified: Number(file.lastModified) || Date.now(),
  });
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

const getTechnicianOrderReference = (order = {}) =>
  formatSoReference(getOrderSoId(order) || String(order?.requestNumber || order?.id || '').trim());

const getSectionHeading = (activeSectionKey, t, sectionCopy, { isRegionalLead, isOperationalDay }, lang) => {
  if (activeSectionKey === 'today') {
    return isOperationalDay
      ? { title: sectionCopy.today, subtitle: isRegionalLead ? sectionCopy.todayManagerHint : sectionCopy.todayTechnicianHint }
      : { title: sectionCopy.chosenDay, subtitle: sectionCopy.chosenDayHint };
  }
  if (activeSectionKey === 'tomorrow') {
    return { title: sectionCopy.tomorrow, subtitle: isRegionalLead ? sectionCopy.tomorrowManagerHint : sectionCopy.tomorrowTechnicianHint };
  }
  if (activeSectionKey === 'week') {
    return { title: sectionCopy.week, subtitle: isRegionalLead ? sectionCopy.weekManagerHint : sectionCopy.weekTechnicianHint };
  }
  if (activeSectionKey === 'closure') {
    return { title: t.closureCenter, subtitle: t.closureCenterHint };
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
  if (activeSectionKey === 'complaints') {
    return {
      title: lang === 'ar' ? 'الشكاوى المسندة إليك' : 'Complaints assigned to you',
      subtitle: lang === 'ar'
        ? 'يعرض هذا التبويب فقط الشكاوى التي أسندها مدير العمليات إلى حسابك الإقليمي.'
        : 'This queue contains only complaints assigned to your regional manager account by operations.',
    };
  }
  if (activeSectionKey === 'projects') {
    return {
      title: lang === 'ar' ? 'طلبات المشاريع' : 'Project orders',
      subtitle: lang === 'ar'
        ? 'توزيع المدارس ومتابعة التنفيذ بعيدًا عن الطلبات التشغيلية اليومية.'
        : 'Distribute schools and track execution separately from daily service orders.',
    };
  }
  if (activeSectionKey === 'project-tasks') {
    return {
      title: lang === 'ar' ? 'مهام المشروع المسندة' : 'Assigned project tasks',
      subtitle: lang === 'ar'
        ? 'تنفيذ المدارس المسندة لك دون إظهار بيانات إدارة الفريق.'
        : 'Execute schools assigned to you without exposing team-management data.',
    };
  }
  if (activeSectionKey === 'account') {
    return { title: t.myAccount, subtitle: t.accountHint };
  }
  return { title: sectionCopy.board, subtitle: isRegionalLead ? sectionCopy.boardManagerHint : sectionCopy.boardTechnicianHint };
};

export default function TechnicianWorkspace({ forcedViewKey = '' }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const navigate = useNavigate();
  const location = useLocation();
  const { viewKey = '', orderId = '' } = useParams();
  const [payload, setPayload] = useState(null);
  const [payloadScope, setPayloadScope] = useState(null);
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
  const [followUpSortDir, setFollowUpSortDir] = useState('newest');
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= 768 : false));
  const [orderSearch, setOrderSearch] = useState('');
  const [orderSearchDraft, setOrderSearchDraft] = useState('');
  const [coverageAvailabilityDraft, setCoverageAvailabilityDraft] = useState({});
  const [uploadingProof, setUploadingProof] = useState(false);
  const [closureDialogOrder, setClosureDialogOrder] = useState(null);
  const [assignmentConflictAlert, setAssignmentConflictAlert] = useState('');
  const [managerComplaintQueue, setManagerComplaintQueue] = useState({ complaints: [], error: null, loading: false });
  const [managerComplaintReloadToken, setManagerComplaintReloadToken] = useState(0);
  const [detailLoad, setDetailLoad] = useState({ error: null, loading: false });
  const [detailRetryToken, setDetailRetryToken] = useState(0);
  const operationalDate = getOperationalDate();
  const tomorrowDate = nextDateString(operationalDate);
  const detailPanelRef = useRef(null);
  const closureTriggerRef = useRef(null);
  const previousSectionKeyRef = useRef('');
  const isFullOrderPage = Boolean(String(orderId || '').trim());

  const requestedSectionKey = String(forcedViewKey || viewKey || '').trim();
  const routeSectionKey = resolveTechnicianRouteSection(requestedSectionKey, location.search);
  const routeListPath = `${location.pathname}${location.search}`;
  const listRouteScopeKey = JSON.stringify([requestedSectionKey, operationalDate, parseTechnicianOrderUrlQuery(location.search)]);
  // Filters saved on this history entry before an order was opened, so Back
  // returns to the same filtered list instead of the section defaults.
  const restoredQuery = location.state?.technicianListPath === routeListPath ? location.state?.technicianQuery || null : null;
  const inferredManager = String(user?.technician?.teamRole || user?.technician?.team_role || '') === 'manager'
    && !(user?.technician?.managerTechnicianId || user?.technician?.manager_technician_id);
  const isRegionalLead = payload?.isRegionalLead === undefined ? inferredManager : Boolean(payload.isRegionalLead);
  const legacyScope = { today: 'today', tomorrow: 'tomorrow', week: 'week' }[requestedSectionKey];
  const managerRouteRequested = ['complaints', 'projects', 'team'].includes(requestedSectionKey);
  const managerRouteDenied = managerRouteRequested && !isRegionalLead;
  const technicianProjectRouteDenied = requestedSectionKey === 'project-tasks' && isRegionalLead;
  const roleRouteDenied = managerRouteDenied || technicianProjectRouteDenied;
  const ordinaryOrdersEnabled = !isFullOrderPage && !legacyScope && !roleRouteDenied && !['complaints', 'projects', 'team', 'project-tasks', 'announcements', 'account'].includes(requestedSectionKey);
  const initialRouteQuery = () => restoredQuery || { ...queryForTechnicianSection(requestedSectionKey, operationalDate), ...parseTechnicianOrderUrlQuery(location.search) };
  const [draftQuery, setDraftQuery] = useState(initialRouteQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialRouteQuery);
  const [filtersOpen, setFiltersOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 768 : true) || countActiveFilters(restoredQuery || {}) > 0);
  const orderList = useTechnicianOrderList(submittedQuery, { enabled: ordinaryOrdersEnabled });
  const hasCurrentListPayload = Boolean(payload && payloadScope?.queryKey === orderList.queryKey
    && payloadScope?.routeScope === listRouteScopeKey);
  const closureQueueQuery = useMemo(() => queryForTechnicianSection('closure', operationalDate), [operationalDate]);
  const closureQueue = useTechnicianOrderList(closureQueueQuery, {
    enabled: !isFullOrderPage && !roleRouteDenied && requestedSectionKey !== 'closure',
  });
  const workspaceSummary = useTechnicianWorkspaceSummary(operationalDate, { enabled: !isFullOrderPage });
  const retryOrderList = orderList.retry;
  const retryWorkspaceSummary = workspaceSummary.retry;
  const retryClosureQueue = closureQueue.retry;

  const technician = payload?.technician || user?.technician || null;
  const teamTechnicians = useMemo(
    () => (Array.isArray(payload?.teamTechnicians) ? payload.teamTechnicians : []),
    [payload]
  );
  const t = useMemo(
    () => ({ ...(operationsCopy[lang] || operationsCopy.en), ...getWorkspaceCopy(lang, isRegionalLead) }),
    [isRegionalLead, lang]
  );
  const sectionCopy = getTechnicianSectionCopy(lang);
  const coverageKeys = useMemo(
    () => (Array.isArray(technician?.coverageKeys) ? technician.coverageKeys : [technician?.zone].filter(Boolean)),
    [technician?.coverageKeys, technician?.zone]
  );

  const refreshWorkspace = useCallback(
    () => Promise.all([retryOrderList(), retryWorkspaceSummary(), retryClosureQueue()]),
    [retryClosureQueue, retryOrderList, retryWorkspaceSummary]
  );

  useEffect(() => {
    if (ordinaryOrdersEnabled && orderList.data) {
      setPayload(orderList.data);
      setPayloadScope({ queryKey: orderList.queryKey, routeScope: listRouteScopeKey });
    }
    // Capture the route belonging to this response, not a newly selected route
    // while the previous response object is still held by the hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderList.data, orderList.queryKey, ordinaryOrdersEnabled]);

  useEffect(() => {
    if (!isFullOrderPage) return undefined;
    const controller = new AbortController();
    setDetailLoad({ error: null, loading: true });
    coreRepository.technicians.getOrderById(orderId, { signal: controller.signal }).then(
      (order) => {
        setPayload((current) => ({ ...(current || {}), technician: current?.technician || user?.technician, orders: order ? [order] : [] }));
        setPayloadScope(null);
        setDetailLoad({ error: null, loading: false });
      },
      (error) => { if (error?.name !== 'AbortError') setDetailLoad({ error, loading: false }); }
    );
    return () => controller.abort();
  }, [detailRetryToken, isFullOrderPage, orderId, user?.technician]);

  useEffect(() => {
    if (!legacyScope) return;
    navigate(`/technician?scope=${legacyScope}`, { replace: true });
  }, [legacyScope, navigate]);

  useEffect(() => {
    if (!ordinaryOrdersEnabled) return;
    const next = restoredQuery || { ...queryForTechnicianSection(requestedSectionKey, operationalDate), ...parseTechnicianOrderUrlQuery(location.search) };
    setDraftQuery(next); setSubmittedQuery(next); setOrderSearch(next.search || ''); setOrderSearchDraft(next.search || '');
  }, [location.search, ordinaryOrdersEnabled, operationalDate, requestedSectionKey, restoredQuery]);

  useEffect(() => {
    if (requestedSectionKey !== 'announcements') return undefined;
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
  }, [requestedSectionKey]);

  useEffect(() => {
    if (requestedSectionKey !== 'complaints' || !isRegionalLead) return undefined;
    const controller = new AbortController();
    setManagerComplaintQueue((current) => ({ ...current, error: null, loading: true }));
    coreRepository.complaints.listAssignedToManager({ signal: controller.signal }).then(
      (complaints) => setManagerComplaintQueue({ complaints, error: null, loading: false }),
      (error) => {
        if (error?.name !== 'AbortError') {
          setManagerComplaintQueue((current) => ({ ...current, error, loading: false }));
        }
      }
    );
    return () => controller.abort();
  }, [isRegionalLead, managerComplaintReloadToken, requestedSectionKey]);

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

  const listedOrders = useMemo(
    () => (ordinaryOrdersEnabled && !hasCurrentListPayload ? [] : payload?.orders || [])
      .filter((order) => !['canceled'].includes(String(order.status || '').trim())),
    [hasCurrentListPayload, ordinaryOrdersEnabled, payload]
  );
  // The quote is a technician read; other viewers of this page keep the order as the server sent it.
  const { gate: gatePaidOrders, reload: reloadPaidOrders } = usePaidOrderStates(
    [...listedOrders, ...closureQueue.orders],
    { enabled: user?.role === 'technician', revision: payload }
  );
  const orders = useMemo(() => gatePaidOrders(listedOrders), [gatePaidOrders, listedOrders]);
  const activeOrders = useMemo(
    () => orders.filter((order) => !['completed', 'canceled'].includes(String(order.status || '').trim())).sort(sortAssignedOrders),
    [orders]
  );
  const completedOrders = useMemo(
    () => orders.filter((order) => String(order.status || '').trim() === 'completed').sort(sortCompletedOrders),
    [orders]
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
  // Closing is personal: a regional lead closes only orders assigned to their own profile.
  const isOwnClosureOrder = (order) => !isRegionalLead || String(order.technicianId || '') === String(technician?.id || '');
  const closureOrders = (requestedSectionKey === 'closure' ? orders : gatePaidOrders(closureQueue.orders)).filter(isOwnClosureOrder);
  const pendingOtpCount = closureOrders.filter((order) => getTechnicianClosureAction(order) === 'otp').length;
  const allowedSectionKeys = ['today', 'tomorrow', 'week', 'closure', 'follow-up', 'returns', 'completed', 'announcements', 'account', ...(isRegionalLead ? ['complaints', 'projects', 'team'] : ['project-tasks'])];
  const activeSectionKey = roleRouteDenied ? requestedSectionKey : allowedSectionKeys.includes(routeSectionKey)
    ? routeSectionKey
    : 'overview';
  const isOrderSection = !['account', 'announcements', 'complaints', 'projects', 'team', 'project-tasks'].includes(activeSectionKey);
  const isScopeSection = isTechnicianScopeSection(activeSectionKey);
  const scopeCustomDate = submittedQuery.scope === 'custom' ? submittedQuery.customDate : '';
  const scopeRange = useMemo(
    () => getTechnicianScopeRange(activeSectionKey, operationalDate, scopeCustomDate),
    [activeSectionKey, operationalDate, scopeCustomDate]
  );
  // Dated pages are already bounded server-side by the scope's date range.
  const visibleOrders =
    isScopeSection
      ? activeOrders
      : activeSectionKey === 'follow-up'
            ? followUpOrders
            : activeSectionKey === 'returns'
              ? returnOrders
              : activeSectionKey === 'completed'
                ? completedOrders
              : activeSectionKey === 'closure'
                ? closureOrders
              : activeOrders;
  const filterOptions = useMemo(() => buildOrderFilterOptions(visibleOrders), [visibleOrders]);
  const technicianFilterOptions = useMemo(() => {
    const cityOptions = new Map((filterOptions.cities || []).map((item) => [String(item.value), item]));
    const profiles = isRegionalLead ? [technician, ...teamTechnicians] : [technician];
    profiles.forEach((profile) => {
      const profileCoverage = Array.isArray(profile?.coverageKeys)
        ? profile.coverageKeys
        : [profile?.zone].filter(Boolean);
      getTechnicianCoverageCityKeys(profileCoverage).forEach((key) => {
        if (!cityOptions.has(key)) {
          cityOptions.set(key, { value: key, label: getTechnicianCoverageLabel(key, lang) });
        }
      });
    });
    return {
      ...filterOptions,
      cities: Array.from(cityOptions.values()).sort((left, right) => left.label.localeCompare(right.label, lang === 'ar' ? 'ar' : 'en')),
    };
  }, [filterOptions, isRegionalLead, lang, teamTechnicians, technician]);
  const trimmedOrderSearch = orderSearch.trim();
  const isSearchingOrders = Boolean(trimmedOrderSearch) && isOrderSection;
  const displayedOrders = useMemo(
    () =>
      !isOrderSection
        ? []
        : isSearchingOrders
        ? orders.filter((order) => orderMatchesTechnicianSearch(order, trimmedOrderSearch))
        : visibleOrders,
    [isOrderSection, isSearchingOrders, orders, trimmedOrderSearch, visibleOrders]
  );
  const dashboardCounts = workspaceSummary.data || {
    activeOrders: null, todayOrders: null, todayDevices: null, tomorrowOrders: null,
    weekOrders: null, followUpOrders: null, openReturns: null, completedOrders: null,
    warehouseNotReceived: null, pendingDistribution: null,
  };

  useEffect(() => {
    if (isDetailDismissed) {
      return;
    }
    const availablePool = displayedOrders.length ? displayedOrders : visibleOrders;
    const nextSelected = availablePool.find((order) => String(order.id) === String(selectedOrderId)) || null;
    setSelectedOrderId(nextSelected ? String(nextSelected.id) : '');
  }, [displayedOrders, isDetailDismissed, selectedOrderId, visibleOrders]);

  const routedOrder = isFullOrderPage
    ? orders.find((order) => orderMatchesTechnicianRouteId(order, orderId)) || null
    : null;
  const selectedOrder =
    routedOrder ||
    displayedOrders.find((order) => String(order.id) === String(selectedOrderId)) ||
    orders.find((order) => String(order.id) === String(selectedOrderId)) ||
    null;

  useEffect(() => {
    setDelegateTechnicianId(String(selectedOrder?.technicianId || technician?.id || ''));
  }, [selectedOrder?.id, selectedOrder?.technicianId, technician?.id]);

  const selectedReference = selectedOrder ? getTechnicianOrderReference(selectedOrder) : '—';
  const selectedSmartAddress = useMemo(() => getOrderSmartAddress(selectedOrder), [selectedOrder]);
  const selectedQuickActions = useMemo(() => getAvailableQuickActions(selectedOrder), [selectedOrder]);
  const tabCounts = {
    overview: dashboardCounts.activeOrders,
    today: dashboardCounts.todayOrders,
    tomorrow: dashboardCounts.tomorrowOrders,
    week: dashboardCounts.weekOrders,
    followUp: dashboardCounts.followUpOrders,
    returns: dashboardCounts.openReturns,
    completed: dashboardCounts.completedOrders,
    announcements: announcements.length,
  };
  const tabs = [
    { key: 'overview', label: sectionCopy.board, count: tabCounts.overview, path: '/technician' },
    { key: 'today', label: t.today, count: tabCounts.today, path: '/technician?scope=today' },
    { key: 'tomorrow', label: t.tomorrow, count: tabCounts.tomorrow, path: '/technician?scope=tomorrow' },
    { key: 'week', label: t.week, count: tabCounts.week, path: '/technician?scope=week' },
    { key: 'closure', label: t.closureCenter, count: closureOrders.length, path: '/technician/closure' },
    { key: 'follow-up', label: t.followUpJobs, count: tabCounts.followUp, path: '/technician/follow-up' },
    { key: 'returns', label: t.returnJobs, count: tabCounts.returns, path: '/technician/returns' },
    { key: 'completed', label: t.completedOrders, count: tabCounts.completed, path: '/technician/completed' },
    { key: 'announcements', label: t.announcements, count: tabCounts.announcements, path: '/technician/announcements' },
    ...(isRegionalLead ? [{ key: 'projects', label: lang === 'ar' ? 'طلبات المشاريع' : 'Project orders', count: null, path: '/technician/projects' }] : []),
    ...(isRegionalLead ? [{ key: 'complaints', label: lang === 'ar' ? 'الشكاوى المسندة' : 'Assigned complaints', count: managerComplaintQueue.complaints.length, path: '/technician/complaints' }] : []),
    ...(isRegionalLead ? [{ key: 'team', label: t.teamsTitle, count: teamTechnicians.length, path: '/technician/team' }] : []),
    ...(!isRegionalLead ? [{ key: 'project-tasks', label: lang === 'ar' ? 'مهام المشروع' : 'Project tasks', count: null, path: '/technician/project-tasks' }] : []),
    { key: 'account', label: t.myAccount, count: null, path: '/technician/account' },
  ];
  const showDetailOverlay = isDetailOpen && selectedOrder && isOrderSection;
  const showTaskListPanel = activeSectionKey === 'account' || !showDetailOverlay;
  const exportScope = useMemo(() => {
    if (activeSectionKey === 'today') {
      return { scopeLabel: 'technician-daily', fileDate: scopeRange?.from || operationalDate };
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
  }, [activeSectionKey, operationalDate, scopeRange?.from, tomorrowDate]);
  const sectionHeading = getSectionHeading(
    activeSectionKey,
    t,
    sectionCopy,
    { isRegionalLead, isOperationalDay: scopeRange?.isOperationalDay !== false },
    lang
  );
  const scopeRangeHeader = useMemo(() => {
    if (!scopeRange) {
      return activeSectionKey === 'overview' ? { label: sectionCopy.operationalDay, value: operationalDate } : null;
    }
    if (scopeRange.from === scopeRange.to) {
      const dayLabel = formatTechnicianScopeDate(scopeRange.from, lang);
      return { label: scopeRange.isOperationalDay ? `${dayLabel} · ${sectionCopy.operationalDay}` : dayLabel, value: scopeRange.from };
    }
    return {
      label: `${formatTechnicianScopeDate(scopeRange.from, lang)} – ${formatTechnicianScopeDate(scopeRange.to, lang)}`,
      value: `${scopeRange.from} → ${scopeRange.to}`,
    };
  }, [activeSectionKey, lang, operationalDate, scopeRange, sectionCopy.operationalDay]);
  const loadedPageIsPartial = Boolean(orderList.pagination.hasMore) || Number(orderList.pagination.page || 1) > 1;
  const activeFilterCount = countActiveFilters(submittedQuery);
  const scopeMetrics = useMemo(() => summarizeTechnicianScopeOrders(visibleOrders, isRegionalLead ? technician?.id : null), [isRegionalLead, technician?.id, visibleOrders]);
  const scopeTeamLoad = useMemo(() => {
    if (!isRegionalLead || !isScopeSection) return [];
    const rows = buildTechnicianTeamLoad(visibleOrders, [technician, ...teamTechnicians]);
    const selectedIds = String(submittedQuery.technicianIds || submittedQuery.technicianId || '').split(',').filter(Boolean);
    // With a technician filter the list holds only their orders; hide the
    // others instead of showing them with a misleading zero load.
    return selectedIds.length ? rows.filter((row) => selectedIds.includes(row.id)) : rows;
  }, [isRegionalLead, isScopeSection, submittedQuery.technicianId, submittedQuery.technicianIds, teamTechnicians, technician, visibleOrders]);
  const scopeWeekDays = useMemo(
    () => (activeSectionKey === 'week' && scopeRange ? buildTechnicianWeekDays(visibleOrders, scopeRange.from) : null),
    [activeSectionKey, scopeRange, visibleOrders]
  );
  // Server totals cover the whole range, so they only replace the loaded-page
  // counts when no filter narrows the list.
  const scopeTotals = !loadedPageIsPartial || activeFilterCount
    ? {}
    : activeSectionKey === 'today' && scopeRange?.isOperationalDay
      ? { orders: dashboardCounts.todayOrders, devices: dashboardCounts.todayDevices }
      : activeSectionKey === 'tomorrow'
        ? { orders: dashboardCounts.tomorrowOrders }
        : activeSectionKey === 'week'
          ? { orders: dashboardCounts.weekOrders }
          : {};
  const scopeEmptyLabel = activeSectionKey === 'today'
    ? (scopeRange?.isOperationalDay ? sectionCopy.todayEmpty : sectionCopy.chosenDayEmpty)
    : activeSectionKey === 'tomorrow'
      ? sectionCopy.tomorrowEmpty
      : activeSectionKey === 'week'
        ? sectionCopy.weekEmpty
        : t.noTasks;

  useEffect(() => {
    // Skip the first run so a search restored from history survives mount.
    const previous = previousSectionKeyRef.current;
    previousSectionKeyRef.current = activeSectionKey;
    if (!previous || previous === activeSectionKey) return;
    setIsDetailDismissed(false);
    setIsDetailOpen(false);
    // The route effect restores search with the query as one unit. Clearing
    // it here races history restoration when a result changes the section.
  }, [activeSectionKey]);

  const applySectionFilter = (patch) => {
    const next = submitTechnicianOrderQuery(draftQuery, { search: '', ...patch });
    setDraftQuery(next);
    setSubmittedQuery(next);
    setOrderSearch('');
    setOrderSearchDraft('');
    setSelectedOrderId('');
    setIsDetailOpen(false);
  };

  const toggleTechnicianFilter = (technicianId) => {
    const current = String(submittedQuery.technicianIds || submittedQuery.technicianId || '');
    applySectionFilter({ technicianId: '', technicianIds: current === String(technicianId) ? '' : String(technicianId) });
  };

  const replaceOrder = (nextOrder) => {
    if (!nextOrder?.id) {
      return;
    }
    setPayload((current) => ({
      ...(current || {}),
      orders: (current?.orders || []).map((order) => (String(order.id) === String(nextOrder.id) ? nextOrder : order)),
    }));
  };

  const openFullOrderPage = (order) => {
    if (!order?.id) return;
    setIsDetailOpen(false);
    if (!isFullOrderPage) {
      navigate(routeListPath, { replace: true, state: { ...(location.state || {}), technicianListPath: routeListPath, technicianQuery: submittedQuery } });
    }
    navigate(`/technician/orders/${encodeURIComponent(order.id)}`, {
      state: isFullOrderPage
        ? location.state
        : { from: routeListPath, technicianQuery: submittedQuery },
    });
  };

  const handleSelectOrder = (targetOrderId) => {
    const targetOrder = orders.find((order) => String(order.id) === String(targetOrderId));
    if (isMobile && targetOrder) {
      openFullOrderPage(targetOrder);
      return;
    }
    setIsDetailDismissed(false);
    setSelectedOrderId(String(targetOrderId));
    setIsDetailOpen(true);
  };

  const handleOrderPageBack = () => {
    const from = String(location.state?.from || '').trim();
    const target = from.startsWith('/technician') && !from.startsWith('/technician/orders/') ? from : '/technician';
    navigate(target, location.state?.technicianQuery && target === from
      ? { state: { technicianListPath: target, technicianQuery: location.state.technicianQuery } }
      : undefined);
  };

  const openClosureDialog = (order, triggerElement) => {
    closureTriggerRef.current = triggerElement || null;
    setClosureDialogOrder(order);
  };

  const closeClosureDialog = () => {
    setClosureDialogOrder(null);
  };

  const requestClosureOtp = async (order) => {
    const data = await coreRepository.technicians.requestClosure(order.id, { delayNote: '' });
    return data?.order || null;
  };

  const verifyClosureOtp = async (order, otp) => {
    const data = await coreRepository.technicians.submitClosureOtp(order.id, otp);
    return data?.order || null;
  };

  const completeInternalOrder = async (order) => {
    try {
      const data = await coreRepository.technicians.completeInternal(order.id);
      return data?.order || null;
    } catch (error) {
      if (error?.response?.data?.code === 'CPO_PAYMENT_REQUIRED') reloadPaidOrders();
      throw error;
    }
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
      if (Number(error?.response?.status) === 409) {
        const message = lang === 'ar' ? 'تم تغيير إسناد الطلب؛ حُدثت الصفحة الحالية.' : 'The assignment changed; the current page was refreshed.';
        setAssignmentConflictAlert(message);
        toast.error(message);
        await orderList.retry();
      } else {
        toast.error(error?.response?.data?.message || error.message || t.updating);
      }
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
    try {
      setPrintingFormat(format);
      const exportOrders = await collectOrderExport({
        pagination: 'page',
        fetchPage: ({ page }) => coreRepository.technicians.listOrders(buildTechnicianOrderParams({ ...submittedQuery, page })),
      });
      if (!exportOrders.length) throw new Error(lang === 'ar' ? 'لا توجد طلبات لتصديرها.' : 'There are no orders to export.');
      const options = { orders: exportOrders, lang, fileDate: getTechnicianExportFileDate(submittedQuery, exportScope.fileDate) };
      if (format === 'pdf') await exportTechnicianDispatchPdf(options);
      else await exportTechnicianDispatchExcel(options);
      toast.success(lang === 'ar' ? 'تم تصدير التقرير بنجاح.' : 'Report exported successfully.');
    } catch (error) {
      toast.error(orderExportErrorMessage(error, lang, lang === 'ar' ? 'تعذر تصدير التقرير.' : 'Unable to export report.'));
    } finally {
      setPrintingFormat('');
    }
  };

  const handleWarehouseExport = async () => {
    if (!isRegionalLead) return;
    try {
      setPrintingFormat('warehouse');
      const exportOrders = await collectOrderExport({
        pagination: 'page',
        fetchPage: ({ page }) => coreRepository.technicians.listOrders(buildTechnicianOrderParams({ ...submittedQuery, page })),
      });
      if (!exportOrders.length) throw new Error(lang === 'ar' ? 'لا توجد طلبات لتصديرها.' : 'There are no orders to export.');
      await exportWarehouseExcel({ orders: exportOrders, lang, fileDate: getTechnicianExportFileDate(submittedQuery, exportScope.fileDate) });
      toast.success(lang === 'ar' ? 'تم تصدير ملف المستودع.' : 'Warehouse file exported.');
    } catch (error) {
      toast.error(orderExportErrorMessage(error, lang, lang === 'ar' ? 'تعذر تصدير ملف المستودع.' : 'Unable to export warehouse file.'));
    } finally {
      setPrintingFormat('');
    }
  };

  const handleExportSingleOrder = async (order) => {
    if (!order?.id) return;
    const exportKey = `order-${order.id}`;
    try {
      setPrintingFormat(exportKey);
      await exportOrdersReport({
        orders: [order],
        lang,
        scopeLabel: 'technician-order',
        fileDate: getOrderTaskDate(order) || operationalDate,
        format: 'pdf',
        reportTitle: lang === 'ar' ? 'تفاصيل طلب الفني' : 'Technician order details',
      });
      toast.success(lang === 'ar' ? 'تم تصدير الطلب بنجاح.' : 'Order exported successfully.');
    } catch (error) {
      toast.error(error?.message || (lang === 'ar' ? 'تعذر تصدير الطلب.' : 'Unable to export the order.'));
    } finally {
      setPrintingFormat('');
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
      const rowLeavesActivePage = Boolean(submittedQuery.technicianId)
        && String(submittedQuery.technicianId) !== String(targetTechnicianId);
      if (rowLeavesActivePage) await orderList.retry();
      else replaceOrder(nextOrder);
      setSelectedOrderId(String(nextOrder.id));
      setDelegateTechnicianId(String(nextOrder.technicianId || targetTechnicianId));
      setPendingDelegation(null);
      toast.success(t.delegateSaved);
    } catch (error) {
      if (Number(error?.response?.status) === 409) {
        const message = lang === 'ar' ? 'تم تغيير إسناد الطلب؛ حُدثت الصفحة الحالية.' : 'The assignment changed; the current page was refreshed.';
        setAssignmentConflictAlert(message);
        setPendingDelegation(null);
        toast.error(message);
        await orderList.retry();
      } else {
        toast.error(error?.response?.data?.message || error.message || t.updating);
      }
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
      const optimizedFile = await optimizeImageFile(file);
      const data = await coreRepository.technicians.uploadProof(selectedOrder.id, optimizedFile);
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

  const handleWarehouseReceipt = async () => {
    if (!selectedOrder?.id || !isRegionalLead) return;
    try {
      setUpdatingOrderId(String(selectedOrder.id));
      const data = await coreRepository.technicians.updateWarehouseReceipt(selectedOrder.id, !selectedOrder.warehouseReceivedAt);
      replaceOrder(data?.order || selectedOrder);
      toast.success(selectedOrder.warehouseReceivedAt
        ? (lang === 'ar' ? 'تم إلغاء تأكيد الاستلام.' : 'Warehouse receipt confirmation removed.')
        : (lang === 'ar' ? 'تم تأكيد الاستلام من المستودع.' : 'Warehouse receipt confirmed.'));
    } catch (error) {
      toast.error(error?.response?.data?.message || error?.message || t.updating);
    } finally {
      setUpdatingOrderId('');
    }
  };

  const renderOrderCollection = (ordersToRender) => (isRegionalLead ? (
    <TechnicianOrderList
      isManager
      labels={{ assignment: lang === 'ar' ? 'الإسناد' : 'Assignment', assignmentError: lang === 'ar' ? 'تعذر تحديث الإسناد.' : 'Could not update assignment.', retry: t.retry, pendingDistribution: lang === 'ar' ? 'بانتظار التوزيع' : 'Pending distribution', staleAssignment: lang === 'ar' ? 'تم تغيير إسناد الطلب؛ حُدثت الصفحة الحالية.' : 'The assignment changed; the current page was refreshed.', warehouseReceived: lang === 'ar' ? 'تم الاستلام' : 'Received', warehouseNotReceived: lang === 'ar' ? 'لم يتم الاستلام' : 'Not received', confirmWarehouseReceipt: lang === 'ar' ? 'تأكيد الاستلام' : 'Confirm receipt', undoWarehouseReceipt: lang === 'ar' ? 'إلغاء الاستلام' : 'Undo receipt', warehouseUpdateError: lang === 'ar' ? 'تعذر تحديث حالة الاستلام.' : 'Could not update receipt state.', updating: t.updating, openMap: t.openMap, installationDate: lang === 'ar' ? 'موعد التركيب' : 'Installation date', serviceType: lang === 'ar' ? 'نوع الخدمة' : 'Service type', devices: t.devices }}
      lang={lang}
      onConflictRefresh={orderList.retry}
      onOpenOrder={(order) => handleSelectOrder(order.id)}
      onReplaceOrder={replaceOrder}
      orders={ordersToRender}
      teamTechnicians={[technician, ...teamTechnicians].filter(Boolean)}
    />
  ) : (
    <div className="technician-simple-grid">
      {ordersToRender.map((order) => {
        const attentionBadges = buildOrderAttentionBadges(order, operationalDate, t, lang);
        const statusKey = getOrderDisplayStatusKey(order, lang);
        return (
          <article
            className={`tech-job-card ${order.status || 'pending'}${attentionBadges.length ? ' has-attention' : ''}${String(selectedOrderId) === String(order.id) ? ' selected' : ''}`}
            key={order.id}
          >
            <button className="tech-job-select" onClick={() => handleSelectOrder(order.id)} type="button">
              <div className="tech-job-top">
                <span className="tech-job-reference">
                  <FiFileText aria-hidden="true" />
                  {getTechnicianOrderReference(order)}
                </span>
                <div className="tech-job-badges">
                  <span className={`status-badge ${statusKey} ${getStatusTone(statusKey)}`} data-tone={orderStatusTone(order)}>
                    {getOrderDisplayStatus(order, lang)}
                  </span>
                  {isOrderOpenReturn(order) ? (
                    <span className="status-badge pending" data-tone="warn">
                      {formatOrderReturnSlaLabel(order, lang)}
                    </span>
                  ) : null}
                </div>
              </div>

              {order.awaitingPayment ? (
                <div className="tech-job-attention-row">
                  <span className="tech-attention-badge tone-warning"><FiAlertCircle aria-hidden="true" /><strong>{lang === 'ar' ? 'بانتظار الدفع' : 'Awaiting payment'}</strong></span>
                </div>
              ) : null}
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
                <span>
                  <FiClock aria-hidden="true" />
                  <strong>{formatSlot(order.scheduledDate, order.scheduledTime)}</strong>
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

              <span className="tech-job-open-hint">{t.openDetails}</span>
            </button>

            {isRegionalLead && teamTechnicians.length && String(order.status || '').trim() !== 'completed' ? (
              <label className="field technician-inline-delegate">
                <span className="field-label">{t.assignedTechnician}</span>
                <select
                  className="input compact-input"
                  disabled={delegatingOrderId === String(order.id)}
                  value={String(order.technicianId || technician?.id || '')}
                  onChange={(event) => handleDelegateOrder(order, event.target.value)}
                >
                  <option value={String(technician?.id || '')}>{t.delegateSelf}</option>
                  {teamTechnicians.map((member) => (
                    <option key={member.id} value={String(member.id)}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <TechnicianOrderCardActions
              closureAction={getTechnicianClosureAction(order)}
              exporting={printingFormat === `order-${order.id}`}
              labels={{
                call: t.call,
                closed: t.zamilClosed,
                completeDirect: t.completeDirect,
                enterOtp: t.enterClosureOtp,
                exportOrder: t.exportOrder,
                exporting: t.exportingOrder,
                openMap: t.openMap,
                requestOtp: t.requestClosure,
                shareOrder: t.shareOrder,
                whatsapp: t.whatsapp,
              }}
              lang={lang}
              onCall={() => safeOpen(`tel:${order.phone || ''}`)}
              onExport={() => handleExportSingleOrder(order)}
              onMap={() => safeOpen(getOrderMapsLink(order))}
              onOpenClosure={(triggerElement) => openClosureDialog(order, triggerElement)}
              onShare={() => handleShareOrder(order)}
              onWhatsApp={() => safeOpen(buildWhatsAppUrl(order.whatsappPhone || order.phone))}
              order={order}
            />
          </article>
        );
      })}
    </div>
  ));

  const renderOrderDetailContent = () => {
    if (!selectedOrder) {
      return <div className="tech-empty-state">{t.noSelection}</div>;
    }

    return (
      <div className="task-detail-stack">
        <article className="detail-card drawer-task-content">
          <OrderDetailCoreSections
            contactActions={buildDefaultOrderContactActions({
              lang,
              labels: {
                call: t.call,
                whatsapp: t.whatsapp,
                map: t.openMap,
              },
              getOrderReference: getTechnicianOrderReference,
              formatSaudiPhoneDisplay,
            })}
            getOrderReference={getTechnicianOrderReference}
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

        {user?.role === 'technician' && isCustomerPaidOrder(selectedOrder) ? (
          <TechnicianPaidOrderCard
            key={`paid-${selectedOrder.id}`}
            lang={lang}
            onAddIncrease={() => navigate(`/technician/orders/${encodeURIComponent(selectedOrder.id)}/additional-works`)}
            onPaymentChanged={reloadPaidOrders}
            order={selectedOrder}
          />
        ) : ['in_transit', 'completed'].includes(String(selectedOrder.status || '').trim()) ? (
          <article className="detail-card">
            <div className="task-detail-head compact">
              <div>
                <h4>{lang === 'ar' ? 'أعمال إضافية' : 'Additional works'}</h4>
                <p className="muted">{lang === 'ar' ? 'سجّل الأعمال الإضافية المنفذة على هذا الطلب لاعتمادها من المحاسبة.' : 'Record extra work done on this order for accounting approval.'}</p>
              </div>
            </div>
            <button
              className="btn-secondary"
              onClick={() => navigate(`/technician/orders/${encodeURIComponent(selectedOrder.id)}/additional-works`)}
              type="button"
            >
              {lang === 'ar' ? 'رفع أعمال إضافية' : 'Submit additional works'}
            </button>
          </article>
        ) : null}

        {/* Copper claims are a technician command (copperRoutes.js TECH); other viewers of the detail do not get the form. */}
        {user?.role === 'technician' ? <TechnicianCopperSection key={selectedOrder.id} lang={lang} order={selectedOrder} /> : null}

        <TechnicianSiteIssueCard lang={lang} order={selectedOrder} />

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

        <OrderInternalChatPanel lang={lang} order={selectedOrder} />
        <OrderWhatsAppChatPanel lang={lang} order={selectedOrder} />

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

        <article className="detail-card closure-flow-panel">
          <div className="task-detail-head compact">
            <div>
              <h4>{t.closureTitle}</h4>
              <p className="muted">{['direct', 'awaiting_payment'].includes(getTechnicianClosureAction(selectedOrder)) ? t.directClosureHint : t.closureHint}</p>
              {getTechnicianClosureAction(selectedOrder) === 'awaiting_payment' ? <p className="muted">{lang === 'ar' ? 'يتاح إنهاء الطلب بعد الدفع.' : 'The order can be completed after payment.'}</p> : null}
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
              <span>{['direct', 'awaiting_payment'].includes(getTechnicianClosureAction(selectedOrder)) ? t.closureMode : t.zamilStatus}</span>
              <strong>{['direct', 'awaiting_payment'].includes(getTechnicianClosureAction(selectedOrder)) ? t.internalDirectClosure : getClosureStateLabel(selectedOrder.zamilClosureStatus, t)}</strong>
            </div>
          </div>

          {['request', 'otp', 'direct'].includes(getTechnicianClosureAction(selectedOrder)) ? (
            <div className="closure-center-handoff">
              <p className="muted">{t.closureCenterMovedHint}</p>
              <button
                className="btn-primary technician-detail-otp-action"
                onClick={() => navigate('/technician/closure')}
                type="button"
              >
                <FiKey aria-hidden="true" />
                {t.openClosureCenter}
              </button>
            </div>
          ) : null}

          {isRegionalLead && !['completed', 'canceled'].includes(String(selectedOrder.status || '').trim()) ? (
            <div className="warehouse-receipt-detail">
              <div>
                <strong>{lang === 'ar' ? 'استلام الطلب من المستودع' : 'Warehouse order receipt'}</strong>
                <span>{selectedOrder.warehouseReceivedAt
                  ? (lang === 'ar' ? 'تم تأكيد الاستلام' : 'Receipt confirmed')
                  : (lang === 'ar' ? 'لم يتم تأكيد الاستلام' : 'Receipt not confirmed')}</span>
              </div>
              <button className={selectedOrder.warehouseReceivedAt ? 'btn-light' : 'btn-secondary'} disabled={updatingOrderId === String(selectedOrder.id)} onClick={handleWarehouseReceipt} type="button">
                {selectedOrder.warehouseReceivedAt
                  ? (lang === 'ar' ? 'إلغاء تأكيد الاستلام' : 'Undo confirmation')
                  : (lang === 'ar' ? 'تأكيد الاستلام من المستودع' : 'Confirm warehouse receipt')}
              </button>
            </div>
          ) : null}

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
          ) : null}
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

  if ((ordinaryOrdersEnabled && orderList.loading && !hasCurrentListPayload) || (isFullOrderPage && (detailLoad.loading || (!payload && !detailLoad.error)))) {
    return (
      <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="card">{t.loading}</div>
      </section>
    );
  }

  if (ordinaryOrdersEnabled && orderList.error && !hasCurrentListPayload) {
    const loadError = { status: Number(orderList.error?.response?.status || 0), message: orderList.error?.response?.data?.message || orderList.error.message || 'Unable to load technician workspace' };
    const normalizedMessage = String(loadError.message || '').toLowerCase();
    const isNetworkFailure = !orderList.error?.response && (normalizedMessage.includes('network error') || normalizedMessage.includes('timeout'));
    const hint = isNetworkFailure
      ? t.networkErrorHint
      : normalizedMessage.includes('profile')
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
          <button className="btn-primary" onClick={() => orderList.retry()} type="button">
            {t.retry}
          </button>
        </div>
      </section>
    );
  }

  if (isFullOrderPage && detailLoad.error) {
    return <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
      <TechnicianOrderLoadState
        detail
        error={detailLoad.error}
        labels={{ unauthorized: lang === 'ar' ? 'انتهت الجلسة. سجّل الدخول مجددًا.' : 'Your session ended. Sign in again.', forbidden: lang === 'ar' ? 'لا تملك صلاحية عرض هذا الطلب.' : 'You cannot view this order.', notFound: t.orderNotFound, detailError: lang === 'ar' ? 'تعذر تحميل الطلب. حاول مجددًا.' : 'Could not load the order. Try again.', retry: t.retry }}
        onRetry={() => setDetailRetryToken((value) => value + 1)}
      />
    </section>;
  }

  if (isFullOrderPage) {
    if (!selectedOrder) {
      return (
        <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
          <div className="section-card tech-error-panel">
            <h1>{t.selectedTask}</h1>
            <p className="muted">{t.orderNotFound}</p>
            <button className="btn-primary" onClick={handleOrderPageBack} type="button">{t.backToTasks}</button>
          </div>
        </section>
      );
    }

    return (
      <section className="page-shell technician-app-shell technician-order-page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <TechnicianOrderPage
          actions={(
            <>
              <button className="btn-secondary" onClick={() => handleShareOrder(selectedOrder)} type="button">
                <FiShare2 aria-hidden="true" />{t.shareOrder}
              </button>
              <button className="btn-light" disabled={printingFormat === `order-${selectedOrder.id}`} onClick={() => handleExportSingleOrder(selectedOrder)} type="button">
                <FiFileText aria-hidden="true" />{printingFormat === `order-${selectedOrder.id}` ? t.exportingOrder : t.exportOrder}
              </button>
              <CopySoIdButton lang={lang} order={selectedOrder} />
              <button className="btn-light" onClick={() => safeOpen(`tel:${selectedOrder.phone || ''}`)} type="button">{t.call}</button>
              <button className="btn-primary" onClick={() => safeOpen(getOrderMapsLink(selectedOrder))} type="button">{t.openMap}</button>
            </>
          )}
          backLabel={t.backToTasks}
          eyebrow={t.selectedTask}
          onBack={handleOrderPageBack}
          status={getOrderDisplayStatus(selectedOrder, lang)}
          subtitle={selectedOrder.customerName || '—'}
          title={selectedReference}
        >
          <div className="task-detail-panel technician-detail-panel" ref={detailPanelRef}>
            {renderOrderDetailContent()}
          </div>
        </TechnicianOrderPage>
        <TechnicianClosureDialog
          lang={lang}
          onClose={closeClosureDialog}
          onComplete={completeInternalOrder}
          onOrderUpdated={replaceOrder}
          onRefresh={() => refreshWorkspace({ silent: true })}
          onRequest={requestClosureOtp}
          onVerify={verifyClosureOtp}
          open={Boolean(closureDialogOrder)}
          order={closureDialogOrder}
          triggerRef={closureTriggerRef}
        />
      </section>
    );
  }

  return (
    <section className="page-shell technician-app-shell" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="technician-simple-shell">
        <TechnicianSectionHeader
          eyebrow={isRegionalLead ? sectionCopy.roleManager : sectionCopy.roleTechnician}
          rangeLabel={scopeRangeHeader?.label}
          rangeValue={scopeRangeHeader?.value}
          sectionKey={activeSectionKey}
          subtitle={sectionHeading.subtitle}
          title={sectionHeading.title}
        >
          {activeSectionKey === 'today' && scopeRange ? (
            <div className="technician-day-picker">
              <label>
                <span>{sectionCopy.pickDay}</span>
                <input
                  className="input"
                  onChange={(event) => { if (event.target.value) navigate(buildTechnicianDayPath(event.target.value, operationalDate)); }}
                  type="date"
                  value={scopeRange.from}
                />
              </label>
              {!scopeRange.isOperationalDay ? (
                <button className="btn-light" onClick={() => navigate('/technician?scope=today')} type="button">{sectionCopy.backToToday}</button>
              ) : null}
            </div>
          ) : null}
        </TechnicianSectionHeader>

        {activeSectionKey === 'overview' ? (
          <TechnicianOperationsBoard
            complaintsCount={null}
            copy={sectionCopy}
            counts={dashboardCounts}
            isManager={isRegionalLead}
            isRTL={isRTL}
            onApplyFilter={(patch) => {
              applySectionFilter(patch);
              setFiltersOpen(true);
              if (typeof document !== 'undefined') document.getElementById('technician-order-list')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            }}
            onNavigate={navigate}
            pendingOtpCount={pendingOtpCount}
            ranges={{
              today: operationalDate,
              tomorrow: tomorrowDate,
              week: `${operationalDate} → ${getTechnicianScopeRange('week', operationalDate).to}`,
            }}
            teamSize={isRegionalLead ? teamTechnicians.length : null}
          />
        ) : null}

        <nav className="technician-section-nav" aria-label={t.title}>
          {tabs.map((tab) => (
            <button className={activeSectionKey === tab.key ? 'active' : ''} key={tab.key} onClick={() => navigate(tab.path)} type="button">
              <span>{tab.label}</span>
              {tab.count != null ? <strong>{tab.count}</strong> : null}
            </button>
          ))}
        </nav>

        {isOrderSection ? (
          <TechnicianGlobalOrderSearch
            labels={{
              eyebrow: lang === 'ar' ? 'وصول سريع' : 'Quick access',
              title: lang === 'ar' ? 'البحث الشامل في الطلبات' : 'Global order search',
              hint: isRegionalLead
                ? (lang === 'ar' ? 'يبحث في جميع الطلبات المسندة لك أو لأعضاء فريقك، بما فيها الطلبات المكتملة، دون فتح الطلب تلقائيًا.' : 'Searches every order assigned to you or your team, including completed work, without opening it automatically.')
                : (lang === 'ar' ? 'يبحث في جميع الطلبات المسندة لحسابك، بما فيها الطلبات المكتملة، دون فتح الطلب تلقائيًا.' : 'Searches every order assigned to your account, including completed work, without opening it automatically.'),
              input: t.searchLabel,
              placeholder: lang === 'ar' ? 'SO ID أو رقم الطلب أو الجوال أو اسم العميل' : 'SO ID, order, mobile, or customer name',
              submit: lang === 'ar' ? 'ابحث' : 'Search',
              searching: lang === 'ar' ? 'نتائج البحث' : 'Search results',
              clear: t.searchClear,
            }}
            onChange={setOrderSearchDraft}
            onClear={() => { const next = { ...queryForTechnicianSection(requestedSectionKey, operationalDate), ...parseTechnicianOrderUrlQuery(location.search) }; setOrderSearchDraft(''); setOrderSearch(''); setDraftQuery(next); setSubmittedQuery(next); setSelectedOrderId(''); setIsDetailOpen(false); }}
            onSubmit={() => { const search = orderSearchDraft.trim(); if (search.length < 2) return; const next = createTechnicianOrderQuery({ operationalDate, search }); setSubmittedQuery(next); setOrderSearch(search); setSelectedOrderId(''); setIsDetailOpen(false); }}
            searching={isSearchingOrders}
            value={orderSearchDraft}
          />
        ) : null}

        {workspaceSummary.error && !isFullOrderPage && (activeSectionKey === 'overview' || isScopeSection) ? (
          <div className="technician-order-alert" role="alert">
            {lang === 'ar' ? 'تعذر تحميل أرقام اللوحة الشاملة.' : 'Could not load full dashboard totals.'}
            <button className="btn-light" onClick={retryWorkspaceSummary} type="button">{t.retry}</button>
          </div>
        ) : null}

        {isOrderSection ? (
          <section className="panel technician-export-panel" aria-label={lang === 'ar' ? 'تصدير جدول الطلبات' : 'Export order schedule'}>
            <div>
              <p className="eyebrow">{lang === 'ar' ? 'التقارير والتوجيه' : 'Reports and dispatch'}</p>
              <h2>{isRegionalLead ? (lang === 'ar' ? 'تصدير جدول مدير الفنيين الإقليمي' : 'Regional technician manager schedule') : (lang === 'ar' ? 'تصدير جدول مهام الفني' : 'Technician task schedule')}</h2>
              <p className="muted">{t.exportHint}</p>
            </div>
            <div className="helper-actions technician-export-buttons">
              <button className="btn-light" disabled={Boolean(printingFormat)} onClick={() => handleExportReport('excel')} type="button">
                <FiFileText aria-hidden="true" /> {printingFormat === 'excel' ? '...' : t.exportExcel}
              </button>
              <button className="btn-primary" disabled={Boolean(printingFormat)} onClick={() => handleExportReport('pdf')} type="button">
                <FiAlertCircle aria-hidden="true" /> {printingFormat === 'pdf' ? '...' : t.exportPdf}
              </button>
              {isRegionalLead ? (
                <button className="btn-secondary" disabled={Boolean(printingFormat)} onClick={handleWarehouseExport} type="button">
                  <FiBriefcase aria-hidden="true" /> {printingFormat === 'warehouse' ? '...' : (lang === 'ar' ? 'إكسل المستودع' : 'Warehouse Excel')}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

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

        {pendingOtpCount > 0 && ['overview', 'today'].includes(activeSectionKey) ? (
          <button className="closure-center-banner" onClick={() => navigate('/technician/closure')} type="button">
            <FiKey aria-hidden="true" />
            <strong>{t.pendingOtpBanner.replace('{count}', pendingOtpCount)}</strong>
            <span>{t.openClosureCenter}</span>
          </button>
        ) : null}

        <div className={`technician-workspace${isRegionalLead ? ' is-regional-manager' : ''}${activeSectionKey === 'project-tasks' ? ' is-project-tasks' : ''}`}>
          {showTaskListPanel ? (
            <div className="today-column technician-list-panel" id={activeSectionKey === 'tomorrow' ? 'tomorrow' : 'today'}>
              {isSearchingOrders || activeSectionKey === 'overview' ? (
                <div className="task-detail-head" id="technician-order-list">
                  <div>
                    <h2>{isSearchingOrders ? sectionCopy.searchResults : sectionCopy.boardListTitle}</h2>
                    <p className="muted">{isSearchingOrders ? t.searchHint : (isRegionalLead ? sectionCopy.boardListManagerHint : sectionCopy.boardListTechnicianHint)}</p>
                  </div>
                </div>
              ) : null}

              {roleRouteDenied ? (
                <div className="technician-team-alert" role="alert">{lang === 'ar' ? 'هذا الحساب لا يملك صلاحية إدارة فرق الفنيين.' : 'This account cannot manage technician teams.'}</div>
              ) : activeSectionKey === 'complaints' && isRegionalLead ? (
                managerComplaintQueue.error ? (
                  <div className="technician-team-alert" role="alert">
                    <p>{lang === 'ar' ? 'تعذر تحميل الشكاوى المسندة.' : 'Could not load assigned complaints.'}</p>
                    <button className="btn-light" onClick={() => setManagerComplaintReloadToken((value) => value + 1)} type="button">{t.retry}</button>
                  </div>
                ) : (
                  <ComplaintQueuePanel
                    complaints={managerComplaintQueue.complaints}
                    lang={lang}
                    loading={managerComplaintQueue.loading}
                    today={operationalDate}
                  />
                )
              ) : activeSectionKey === 'projects' && isRegionalLead ? (
                <TechnicianManagerProjects lang={lang} search={location.search} />
              ) : activeSectionKey === 'team' && isRegionalLead ? (
                <TechnicianTeamManagement lang={lang} navigate={navigate} />
              ) : activeSectionKey === 'project-tasks' && !isRegionalLead ? (
                <TechnicianProjectTasks lang={lang} />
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
              ) : activeSectionKey === 'closure' ? (
                <>
                  <TechnicianOrderLoadState error={orderList.error} labels={{ listError: lang === 'ar' ? 'تعذر تحديث الطلبات؛ ما زالت آخر نتائج ناجحة ظاهرة.' : 'Could not refresh orders; the last successful results remain visible.', retry: t.retry }} onRetry={orderList.retry} />
                  <TechnicianClosureCenter
                    getDeviceCount={getOrderDeviceCount}
                    getReference={getTechnicianOrderReference}
                    lang={lang}
                    onOpenClosure={openClosureDialog}
                    onOpenOrder={(order) => handleSelectOrder(order.id)}
                    orders={closureOrders}
                  />
                </>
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
                  {isScopeSection && !isSearchingOrders ? (
                    <TechnicianScopeInsights
                      activeTechnicianIds={submittedQuery.technicianIds || submittedQuery.technicianId}
                      copy={sectionCopy}
                      isManager={isRegionalLead}
                      lang={lang}
                      metrics={scopeMetrics}
                      onClearTechnician={() => applySectionFilter({ technicianId: '', technicianIds: '' })}
                      onOpenDay={(date) => navigate(buildTechnicianDayPath(date, operationalDate))}
                      onSelectTechnician={toggleTechnicianFilter}
                      partial={loadedPageIsPartial}
                      sectionKey={activeSectionKey}
                      teamLoad={scopeTeamLoad}
                      totals={scopeTotals}
                      weekDays={scopeWeekDays}
                    />
                  ) : null}
                  <details className="technician-filter-disclosure" onToggle={(event) => setFiltersOpen(event.currentTarget.open)} open={filtersOpen}>
                    <summary>
                      <span>{sectionCopy.filters}</span>
                      {activeFilterCount ? <strong>{sectionCopy.activeFilters.replace('{count}', activeFilterCount)}</strong> : null}
                    </summary>
                  <TechnicianOrderFilters
                    draft={draftQuery}
                    filterOptions={technicianFilterOptions}
                    hideDateRange={isScopeSection}
                    isManager={isRegionalLead}
                    labels={{ search: t.searchLabel, searchHint: isRegionalLead ? (lang === 'ar' ? 'البحث مستقل ويشمل كل طلب مسند لك أو لفريقك.' : 'Search is independent and covers every order assigned to you or your team.') : t.searchHint, searchSubmit: lang === 'ar' ? 'ابحث' : 'Search', applyFilters: lang === 'ar' ? 'تطبيق الفلاتر' : 'Apply filters', source: lang === 'ar' ? 'المصدر' : 'Source', status: t.status, city: t.city, district: t.district, technician: t.assignedTechnician, assignment: lang === 'ar' ? 'الإسناد' : 'Assignment', queue: lang === 'ar' ? 'قائمة العمل' : 'Work queue', dateFrom: lang === 'ar' ? 'من تاريخ' : 'From date', dateTo: lang === 'ar' ? 'إلى تاريخ' : 'To date', slaRisk: lang === 'ar' ? 'مخاطر SLA' : 'SLA risk', atRisk: lang === 'ar' ? 'معرض للتأخير' : 'At risk', all: t.allTasks, allStatuses: lang === 'ar' ? 'كل الحالات' : 'All statuses', allCities: lang === 'ar' ? 'كل المدن' : 'All cities', allTechnicians: lang === 'ar' ? 'كل الفنيين' : 'All technicians', acType: lang === 'ar' ? 'نوع المكيف' : 'AC type', allAcTypes: lang === 'ar' ? 'كل أنواع المكيفات' : 'All AC types', warehouseReceipt: lang === 'ar' ? 'استلام المستودع' : 'Warehouse receipt', allWarehouseStates: lang === 'ar' ? 'كل حالات الاستلام' : 'All receipt states', warehouseReceived: lang === 'ar' ? 'تم الاستلام' : 'Received', warehouseNotReceived: lang === 'ar' ? 'لم يتم الاستلام' : 'Not received', confirmWarehouseReceipt: lang === 'ar' ? 'تأكيد الاستلام' : 'Confirm receipt', undoWarehouseReceipt: lang === 'ar' ? 'إلغاء الاستلام' : 'Undo receipt', warehouseUpdateError: lang === 'ar' ? 'تعذر تحديث حالة الاستلام.' : 'Could not update receipt state.', updating: t.updating, statuses: (operationsCopy[lang] || operationsCopy.en).statuses || {}, pendingDistribution: lang === 'ar' ? 'بانتظار التوزيع' : 'Pending distribution', assignedTeam: lang === 'ar' ? 'مسند للفريق' : 'Assigned to team', active: t.activeOrders, followUp: t.followUpJobs, completed: t.completedOrders, submit: lang === 'ar' ? 'تطبيق' : 'Apply' }}
                    lang={lang}
                    onChange={(key, value) => setDraftQuery((current) => ({ ...current, ...(key === 'technicianIds' ? { technicianId: '' } : {}), [key]: value }))}
                    onSubmit={() => { const next = submitTechnicianOrderQuery(draftQuery, { search: '' }); setSubmittedQuery(next); setOrderSearch(''); setSelectedOrderId(''); setIsDetailOpen(false); }}
                    technicians={[technician, ...teamTechnicians].filter(Boolean)}
                  />
                  </details>
                  {assignmentConflictAlert ? <div className="technician-order-alert" role="alert">{assignmentConflictAlert}</div> : null}
                  <TechnicianOrderLoadState error={orderList.error} labels={{ listError: lang === 'ar' ? 'تعذر تحديث الطلبات؛ ما زالت آخر نتائج ناجحة ظاهرة.' : 'Could not refresh orders; the last successful results remain visible.', retry: t.retry }} onRetry={orderList.retry} />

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

                  {displayedOrders.length ? (activeSectionKey === 'week' && !isSearchingOrders ? (
                    groupTechnicianOrdersByTaskDate(displayedOrders).map((group) => (
                      <section className="technician-day-group" key={group.date || 'undated'}>
                        <h3>
                          <span>{group.date ? formatTechnicianScopeDate(group.date, lang) : sectionCopy.noTaskDate}</span>
                          {group.date ? <bdi dir="ltr">{group.date}</bdi> : null}
                          <strong>{group.orders.length}</strong>
                        </h3>
                        {renderOrderCollection(group.orders)}
                      </section>
                    ))
                  ) : renderOrderCollection(displayedOrders)) : (
                    <div className="tech-empty-state">
                      {isSearchingOrders
                        ? t.searchNoResults
                        : activeSectionKey === 'follow-up'
                          ? t.followUpEmpty
                        : activeSectionKey === 'returns'
                          ? t.returnEmpty
                          : activeSectionKey === 'completed'
                            ? t.completedEmpty
                            : scopeEmptyLabel}
                    </div>
                  )}
                  <div className="technician-order-pagination">
                    <button className="btn-light" disabled={Number(orderList.pagination.page || 1) <= 1 || orderList.loading} onClick={() => setSubmittedQuery(orderList.previousPage())} type="button">{lang === 'ar' ? 'السابق' : 'Previous'}</button>
                    <span>{lang === 'ar' ? 'الصفحة' : 'Page'} {orderList.pagination.page || 1}</span>
                    <button className="btn-light" disabled={!orderList.pagination.hasMore || orderList.loading} onClick={() => setSubmittedQuery(orderList.nextPage())} type="button">{lang === 'ar' ? 'التالي' : 'Next'}</button>
                  </div>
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
          <TechnicianOrderPreview
            labels={{
              address: t.address,
              allDetails: t.allDetails,
              assignedTechnician: t.assignedTechnician,
              call: t.call,
              customer: t.customer,
              customerMobile: t.customerMobile,
              devices: t.devices,
              openMap: t.openMap,
              taskDate: t.taskDate,
              whatsapp: t.whatsapp,
            }}
            lang={lang}
            onAllDetails={() => openFullOrderPage(selectedOrder)}
            onCall={() => safeOpen(`tel:${selectedOrder?.phone || ''}`)}
            onMap={() => safeOpen(getOrderMapsLink(selectedOrder))}
            onWhatsApp={() => safeOpen(buildWhatsAppUrl(selectedOrder?.whatsappPhone || selectedOrder?.phone))}
            order={selectedOrder}
          />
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

      <TechnicianClosureDialog
        lang={lang}
        onClose={closeClosureDialog}
        onComplete={completeInternalOrder}
        onOrderUpdated={replaceOrder}
        onRefresh={() => refreshWorkspace({ silent: true })}
        onRequest={requestClosureOtp}
        onVerify={verifyClosureOtp}
        open={Boolean(closureDialogOrder)}
        order={closureDialogOrder}
        triggerRef={closureTriggerRef}
      />

      <ActionDialog
        cancelLabel={t.delegateConfirmCancel}
        confirmLabel={t.delegateConfirmSubmit}
        description={
          pendingDelegation
            ? t.delegateConfirmDescription({
                order: getTechnicianOrderReference(pendingDelegation.order),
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

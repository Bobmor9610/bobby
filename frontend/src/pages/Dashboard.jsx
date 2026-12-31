import { getManualAssignmentReasonOptions, getManualAssignmentReasonPlaceholder } from '../constants/manualAssignmentReasons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CustomerOrderLinkPanel from '../components/customer/CustomerOrderLinkPanel';
import OrderDetailCoreSections from '../components/OrderDetailCoreSections';
import OrderMasterDetail from '../components/OrderMasterDetail';
import CopySoIdButton from '../components/CopySoIdButton';
import { ActionDialog, Badge } from '../components/ui';
import {
  buildExcelIssuesToast,
  customerActionLabel,
  dashboardAnalyticsCopy,
  deliveryLabel,
  formatExcelIssueLine,
  inlineStatusOptions,
  priorityLabel,
} from '../constants/dashboardLabels';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import {
  buildWhatsAppUrl,
  canUploadExcelSource,
  formatSaudiPhoneDisplay,
  normalizeSaudiPhoneNumber,
} from '../services/api';
import coreRepository from '../repositories/coreRepository';
import {
  buildDisplayStatusBuckets,
  buildCallUrl,
  getOperationalDate,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderMapsLink,
  getOrderPrimaryReference,
  getOrderReferenceText,
  getOrderReturnPhase,
  getOrderSearchMetaLines,
  getOrderTaskDate,
  isOrderClosedStatus,
  isOrderOpenReturn,
  formatOrderReturnSlaLabel,
  orderMatchesDisplayStatus,
  orderMatchesDailyTaskDate,
  getOrdersForView,
  nextStatusFor,
  todayString,
} from '../utils/internalOrders';
import { canUserPrintEndOfDayReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { createAsyncStateGuard } from '../utils/asyncStateGuard';
import { routeStatusMove } from '../utils/dashboardStatusMove';
import { buildDevicePayloadText } from '../utils/deviceCatalog';
import { subscribeToOperationsUpdates } from '../utils/operations/events';
import {
  buildCityInsights,
  compareOrdersByOperationsRegion,
  shiftDateString,
} from '../utils/operations/dashboardDomain';
import { orderStatusTone } from '../utils/orderStatusTone';

const installationStatusOptions = [
  'Completed',
  'Partially Completed',
  'Scheduled',
  'Schedule Confirmed',
  'Assigned',
  'Ready To Pickup',
  'Pick Up Requested',
  'Shipped',
  'Delivered',
  'Rescheduled',
  'Waiting Customer Confirmation',
  'Return Request',
  'Canceled',
];

const orderSourceOptions = [
  { value: 'zamil', ar: 'الزامل', en: 'Zamil' },
  { value: 'manual', ar: 'يدوي - خدمة العملاء', en: 'Manual - customer service' },
  { value: 'other_company', ar: 'شركة أخرى', en: 'Other company' },
];
const DASHBOARD_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

const createEmptyForm = (preferredDate = todayString()) => ({
  sourceChannel: 'manual',
  otherSourceName: '',
  soId: '',
  woId: '',
  customer: '',
  email: '',
  phone: '',
  installationDate: preferredDate,
  pickupDate: '',
  devices: '',
  bundledItems: '1',
  status: 'Scheduled',
  shippingCity: '',
  shippingAddress: '',
  withinSLA: '',
  exceedSLA: '',
  courier: '',
  courierNum: '',
  chatLog: '',
});

const copy = {
  en: {
    eyebrow: 'Internal workspace',
    title: 'Customer service and operations requests',
    subtitle: 'Detailed intake, smooth coordination, and one daily rhythm for a heavy request flow.',
    loading: 'Loading dashboard...',
    stats: {
      pending: 'New requests',
      active: 'Active requests',
      completed: 'Archive',
      inTransit: 'In transit now',
    },
    statsHint: 'Open tasks for this group',
    detailTitle: 'Focused task page',
    detailHint: 'A filtered page for the selected workload.',
    closeDetail: 'Back to full board',
    compactList: {
      search: 'Search orders',
      searchPlaceholder: 'Search by phone, SO ID, WO ID, customer, or city',
      orderId: 'Order ID',
      status: 'Status',
      customer: 'Customer',
      actions: 'Actions',
      updateStatus: 'Update status',
      updatingStatus: 'Updating...',
      drawerTitle: 'Order details',
      close: 'Close',
      results: (shown, total) => `${shown} of ${total} orders`,
      emptySearch: 'No orders match this search.',
    },
    dailyTasks: 'Daily tasks',
    customerServicePanel: 'Customer service intake',
    complaintsPanel: 'Complaints',
    complaintsHint: 'Search by customer mobile number. Existing customer history opens automatically; otherwise a new customer file is started.',
    returnsPanel: 'All returns',
    returnsHint: 'Customer service view for every return request in the loaded database.',
    customerPhoneLookup: 'Customer mobile',
    openCustomerFile: 'Open customer file',
    existingCustomerFile: 'Existing customer file',
    newCustomerFile: 'New customer file',
    customerHistory: 'Customer history',
    complaintCategory: 'Complaint type',
    complaintDetails: 'Complaint details',
    complaintCreate: 'Create complaint',
    complaintCreated: 'Complaint created and linked to the customer phone.',
    openComplaintsWorkspace: 'Open complaints workspace',
    complaintCategoryOptions: {
      service_delay: 'Service delay',
      installation_issue: 'Installation issue',
      return_followup: 'Return follow-up',
      billing: 'Billing',
      other: 'Other',
    },
    operationsPanel: 'Operations coordination',
    operationsHint: 'Review incoming requests, update statuses, and follow up from the filtered task lists.',
    formHint: 'Enter the request manually using the same columns as the Excel source so manual and imported rows follow one structure.',
    excelImportTitle: 'Excel intake',
    excelImportHint: 'Upload an Excel file, sync rows by SO ID, update only changed orders, and archive completed requests automatically.',
    excelImportUpsertNote: 'Existing requests are updated automatically, new requests are added, and duplicate rows inside the same file are merged intelligently.',
    excelOnlyTitle: 'Manual intake follows the Excel schema',
    excelOnlyNotice: 'Use the same Zamil-style columns here so manual requests behave like imported Excel rows.',
    excelImportFile: 'Source file: latest uploaded Excel file',
    operationsDate: 'Operations date',
    saveOperationsDate: 'Update date',
    moveToNextDate: 'Export day and move forward',
    dateFlowHint: 'Customer service can advance the operating date after exporting the current day reports.',
    dateUpdated: 'Operations date updated.',
    dayClosed: 'Current day reports exported and the system moved to the next date.',
    requestNumber: 'Request number',
    customerName: 'Customer name',
    phone: 'Primary mobile',
    secondaryPhone: 'Secondary mobile',
    whatsappPhone: 'WhatsApp number',
    region: 'Region',
    city: 'City',
    district: 'District',
    addressText: 'Address details',
    landmark: 'Landmark',
    mapLink: 'Google Maps link',
    sourceChannel: 'Source',
    sourceZamil: 'Zamil',
    sourceManual: 'Manual',
    sourceOtherCompany: 'Other company name',
    serviceSummary: 'Service summary',
    priority: 'Priority',
    deliveryType: 'Delivery type',
    intakeGuide: 'Customer service reference',
    fastDeliveryTitle: 'Fast delivery terms',
    fastDeliveryText:
      'Valid for delivery within 24 hours inside major cities during official working days only, with limited quantities.',
    packageOfferNote: 'Free installation does not apply to package offers.',
    coverageTitle: 'Delivery and installation coverage',
    deliveryEscalationHint: 'Any order with delivery is automatically escalated to the operations manager as top priority.',
    expressCityError: 'Fast delivery is only available in the listed major cities.',
    preferredDate: 'Preferred date',
    preferredTime: 'Preferred time',
    notes: 'Notes for operations',
    acDetails: 'AC details',
    acType: 'Type',
    quantity: 'Quantity',
    addAc: 'Add another AC type',
    remove: 'Remove',
    create: 'Create request',
    uploadExcelSource: 'Upload new Excel file',
    uploadingExcelSource: 'Uploading...',
    importExcel: 'Import Excel file',
    importingExcel: 'Importing...',
    importingExcelProgress: ({ processed, total, currentChunk, totalChunks }) =>
      `Importing in batches: ${processed}/${total} rows, batch ${currentChunk}/${totalChunks}.`,
    creating: 'Creating...',
    exportCsr: 'Export GM report',
    exportOps: 'Export team report',
    exportPdf: 'PDF file',
    exportExcel: 'Excel file',
    emptyColumn: 'No requests here yet.',
    emptyDetail: 'No tasks in this category right now.',
    preferredSlot: 'Preferred slot',
    scheduledSlot: 'Scheduled slot',
    serviceTitle: 'Service details',
    contact: 'Contact',
    call: 'Call',
    whatsapp: 'WhatsApp',
    map: 'Map',
    moveTo: 'Move to',
    quickActions: 'Customer service actions',
    requestReschedule: 'Request reschedule',
    operationsReschedule: 'Reschedule task',
    cancelOrder: 'Cancel request',
    acceptTask: 'Accept and coordinate',
    rejectTask: 'Reject request',
    reschedulePrompt: 'Write the reschedule reason for operations',
    cancelPrompt: 'Write the cancellation reason',
    dialogCancel: 'Cancel',
    dialogConfirm: 'Confirm',
    dialogSaving: 'Saving...',
    statusDialogTitle: 'Confirm status change',
    rescheduleDialogTitle: 'Request reschedule',
    cancelDialogTitle: 'Cancel request',
    reasonLabel: 'Reason',
    reasonRequired: 'A reason is required.',
    contactCustomer: 'Called customer',
    assignTechnician: 'Assign technician',
    assignTechnicianPrompt: 'Assigned technician',
    contactPrompt: 'Write the call note for the customer',
    coordination: 'Coordination',
    coordinationNote: 'Coordination note',
    saveSchedule: 'Save schedule',
    scheduling: 'Scheduling...',
    setSchedule: 'Coordinate slot',
    customerAction: 'Customer service action',
    noAction: 'No special action',
    roleBadges: {
      admin: 'Admin',
      customer_service: 'Customer service',
      operations_manager: 'Operations manager',
    },
    nextStatus: {
      scheduled: 'Mark scheduled',
      in_transit: 'Mark in transit',
      completed: 'Mark completed',
    },
    columnLabels: {
      pending: 'New requests',
      scheduled: 'Scheduled',
      in_transit: 'In transit',
      completed: 'Completed',
    },
    regionTaskCount: 'Requests in this region',
    deviceCount: 'Devices',
    devicesTitle: 'Devices in this request',
    formLabels: {
      sourceChannel: 'Order source', otherSourceName: 'Other company name',
      soId: 'SO ID', woId: 'WO ID', customer: 'Customer', email: 'Email', phone: 'Phone',
      installationDate: 'Installation date', pickupDate: 'Pickup date', devices: 'Devices', bundledItems: 'Bundled items',
      status: 'Status', shippingCity: 'Shipping city', shippingAddress: 'Shipping address', courier: 'Courier',
      courierNumber: 'Courier number', withinSla: 'Completed within SLA', exceedSla: 'Completed exceed SLA', chatLog: 'Chat log',
    },
    formDateRequired: 'Enter installation date or pickup date.',
    createError: 'Unable to create request',
    excelUploadError: 'Unable to upload Excel file',
    excelImportError: 'Unable to import Excel orders',
    excelNoValidOrders: 'No valid Excel orders were found.',
    scheduleDateTimeRequired: 'Choose date and time first.',
    weeklyTasks: 'Weekly tasks',
    excelGuide: {
      intake: 'Intake guide',
      mirroredFields: 'The form mirrors the Excel columns: SO ID, WO ID, Customer, Email, Phone, Dates, Devices, Status, Shipping, Courier, and Chat Log.',
      deviceRules: 'Device rules', devicesFormat: 'Devices field format', oneDevicePerLine: 'Each line represents one device.',
      quantityRule: 'A line like 3 X Device Name counts as 3 devices.', cleanupRule: 'The parser strips leading * and trailing ( With Installation ) automatically.',
      statusChat: 'Status and Chat Log', sameImportRules: 'Same rules as the Excel import',
      taskDateRule: 'The system uses the Installation date first when available, then Delivery, Pickup, and finally the source creation date.',
      technicianRule: 'The last valid technician code found in Chat Log wins.',
      statusRule: 'Use statuses like Scheduled, Assigned, Shipped, Completed, Canceled, and the other Excel statuses as-is.',
      validRows: 'valid rows', issues: 'issues', duplicatesMerged: 'duplicates merged', completed: 'completed', lastSync: 'Last sync:',
      technicianExtraction: 'The technician code is extracted from Chat Log automatically, and the last valid code wins.',
      effectiveTaskDate: 'The effective task date uses Installation first, then Delivery, Pickup, and the source creation date. The stored basis explains which date was selected.',
    },
    successExcelUpload: (valid, invalid, deduplicated) =>
      `Excel file parsed successfully. ${valid} valid row${valid === 1 ? '' : 's'} ready${invalid ? `, ${invalid} row${invalid === 1 ? '' : 's'} need review` : ''}${deduplicated ? `, ${deduplicated} duplicate row${deduplicated === 1 ? '' : 's'} merged automatically` : ''}.`,
    successCreate: 'Request created successfully.',
    successImport: ({ imported, created, updated, archived, restored, unchanged, skipped }) =>
      `Excel sync complete. Processed ${imported} row${imported === 1 ? '' : 's'}: created ${created}, updated ${updated}, archived ${archived}, restored ${restored}${unchanged ? `, unchanged ${unchanged}` : ''}${skipped ? `, skipped ${skipped}` : ''}.`,
    successStatus: 'Request updated successfully.',
    successSchedule: 'Schedule saved successfully.',
    successReport: 'Report exported successfully.',
    successInlineCompleted: 'Order marked as completed.',
    successInlineRescheduled: 'Order rescheduled successfully.',
    confirmInlineStatus: (orderRef, nextStatus) => `Change ${orderRef} to ${nextStatus}?`,
    labels: {
      pending: 'Pending',
      scheduled: 'Scheduled',
      in_transit: 'In transit',
      completed: 'Completed',
      canceled: 'Canceled',
    },
  },
  ar: {
    eyebrow: 'مساحة العمل الداخلية',
    title: 'طلبات خدمة العملاء ومدير العمليات',
    subtitle: 'إدخال مفصل، تنسيق أوضح، ومسار يومي منظم للتعامل مع ضغط الطلبات الكبير بثقة وسلاسة.',
    loading: 'جارٍ تحميل اللوحة...',
    stats: {
      pending: 'طلبات جديدة',
      active: 'طلبات نشطة',
      completed: 'سجل الطلبات',
      inTransit: 'في الطريق الآن',
    },
    statsHint: 'فتح مهام هذا التصنيف',
    detailTitle: 'صفحة مهام مركزة',
    detailHint: 'عرض مخصص للمهام التابعة للمربع الذي اخترته.',
    closeDetail: 'العودة إلى اللوحة الكاملة',
    compactList: {
      search: 'بحث الطلبات',
      searchPlaceholder: 'ابحث بالجوال أو SO ID أو WO ID أو اسم العميل أو المدينة',
      orderId: 'رقم الطلب',
      status: 'الحالة',
      customer: 'العميل',
      actions: 'الإجراء',
      updateStatus: 'تحديث الحالة',
      updatingStatus: 'جارٍ التحديث...',
      drawerTitle: 'تفاصيل الطلب',
      close: 'إغلاق',
      results: (shown, total) => `${shown} من أصل ${total} طلب`,
      emptySearch: 'لا توجد طلبات مطابقة لهذا البحث.',
    },
    dailyTasks: 'المهام اليومية',
    customerServicePanel: 'إدخال خدمة العملاء',
    complaintsPanel: 'الشكاوى',
    complaintsHint: 'ابحث برقم جوال العميل. إذا كان له ملف سابق يظهر تلقائياً، وإذا لم يوجد يبدأ ملف جديد بنفس الرقم.',
    returnsPanel: 'كل المسترجعات',
    returnsHint: 'عرض خدمة العملاء لكل طلبات الاسترجاع الموجودة في قاعدة البيانات المحملة.',
    customerPhoneLookup: 'جوال العميل',
    openCustomerFile: 'فتح ملف العميل',
    existingCustomerFile: 'ملف عميل موجود',
    newCustomerFile: 'ملف عميل جديد',
    customerHistory: 'سجل العميل',
    complaintCategory: 'نوع الشكوى',
    complaintDetails: 'تفاصيل الشكوى',
    complaintCreate: 'إنشاء شكوى',
    complaintCreated: 'تم إنشاء الشكوى وربطها بجوال العميل.',
    openComplaintsWorkspace: 'فتح صفحة الشكاوى',
    complaintCategoryOptions: {
      service_delay: 'تأخر الخدمة',
      installation_issue: 'مشكلة تركيب',
      return_followup: 'متابعة مسترجع',
      billing: 'مشكلة مالية',
      other: 'أخرى',
    },
    operationsPanel: 'تنسيق مدير العمليات',
    operationsHint: 'راجع الطلبات الواردة وحدّث حالاتها وتابع حسابات المناطق من قوائم المهام المفلترة.',
    formHint: 'أدخل الطلب من لوحة خدمة العملاء وحدد مصدره بوضوح: الزامل، يدوي، أو شركة أخرى.',
    excelImportTitle: 'استيراد الإكسل',
    excelImportHint: 'ارفع ملف الإكسل ليتم ربط الصفوف حسب SO ID، وتحديث الطلبات المتغيرة فقط، وأرشفة الطلبات المكتملة تلقائيًا.',
    excelImportUpsertNote: 'الطلبات الموجودة يتم تحديثها تلقائيًا، والطلبات الجديدة تُضاف، والصفوف المكررة داخل نفس الملف يتم دمجها بذكاء.',
    excelOnlyTitle: 'الإدخال اليدوي مطابق لجدول الإكسل',
    excelOnlyNotice: 'استخدم نفس أعمدة ملف الزامل هنا حتى يتعامل النظام مع الطلب اليدوي مثل صفوف الإكسل المستوردة.',
    excelImportFile: 'ملف المصدر: آخر ملف إكسل تم رفعه',
    operationsDate: 'تاريخ التشغيل',
    saveOperationsDate: 'تحديث التاريخ',
    moveToNextDate: 'تصدير اليوم والانتقال لليوم التالي',
    dateFlowHint: 'يمكن لخدمة العملاء تغيير تاريخ التشغيل بعد تصدير تقارير اليوم الحالي.',
    dateUpdated: 'تم تحديث تاريخ التشغيل.',
    dayClosed: 'تم تصدير تقارير اليوم الحالي والانتقال إلى اليوم التالي.',
    requestNumber: 'رقم الطلب',
    customerName: 'اسم العميل',
    phone: 'الجوال الأساسي',
    secondaryPhone: 'جوال إضافي',
    whatsappPhone: 'رقم واتساب',
    region: 'المنطقة',
    city: 'المدينة',
    district: 'الحي',
    addressText: 'تفاصيل العنوان',
    landmark: 'علامة بارزة',
    mapLink: 'رابط خرائط جوجل',
    sourceChannel: 'مصدر الطلب',
    sourceZamil: 'الزامل',
    sourceManual: 'يدوي',
    sourceOtherCompany: 'اسم الشركة الأخرى',
    serviceSummary: 'ملخص الخدمة',
    priority: 'الأولوية',
    deliveryType: 'نوع التوصيل',
    intakeGuide: 'مرجع خدمة العملاء',
    fastDeliveryTitle: 'شروط التوصيل السريع',
    fastDeliveryText:
      'يسري العرض على التوصيل خلال 24 ساعة داخل المدن الرئيسية، وذلك خلال أيام العمل الرسمية، والكمية محدودة.',
    packageOfferNote: 'التركيب المجاني لا يشمل عروض البكجات.',
    coverageTitle: 'مدن التوصيل والتركيب',
    deliveryEscalationHint: 'أي طلب فيه توصيل يتم رفعه تلقائياً إلى مدير العمليات كأولوية قصوى.',
    expressCityError: 'التوصيل السريع متاح فقط داخل المدن الرئيسية المذكورة.',
    preferredDate: 'التاريخ المفضل',
    preferredTime: 'الوقت المفضل',
    notes: 'ملاحظات للعمليات',
    acDetails: 'تفاصيل المكيفات',
    acType: 'النوع',
    quantity: 'الكمية',
    addAc: 'إضافة نوع مكيف آخر',
    remove: 'حذف',
    create: 'إنشاء الطلب',
    uploadExcelSource: 'رفع ملف إكسل جديد',
    uploadingExcelSource: 'جارٍ الرفع...',
    importExcel: 'استيراد ملف إكسل',
    importingExcel: 'جارٍ الاستيراد...',
    importingExcelProgress: ({ processed, total, currentChunk, totalChunks }) =>
      `جارٍ الاستيراد على دفعات: ${processed}/${total} صف، الدفعة ${currentChunk}/${totalChunks}.`,
    creating: 'جارٍ الإنشاء...',
    exportCsr: 'تصدير تقرير للمدير العام',
    exportOps: 'تصدير تقرير تنسيق الفريق',
    exportPdf: 'ملف PDF',
    exportExcel: 'ملف إكسل',
    emptyColumn: 'لا توجد طلبات هنا حالياً.',
    emptyDetail: 'لا توجد مهام في هذا التصنيف حالياً.',
    preferredSlot: 'الموعد المفضل',
    scheduledSlot: 'الموعد المنسق',
    serviceTitle: 'تفاصيل الخدمة',
    contact: 'التواصل',
    call: 'اتصال',
    whatsapp: 'واتساب',
    map: 'الموقع',
    moveTo: 'نقل إلى',
    quickActions: 'إجراءات خدمة العملاء',
    requestReschedule: 'طلب إعادة جدولة',
    operationsReschedule: 'إعادة جدولة المهمة',
    cancelOrder: 'إلغاء الطلب',
    acceptTask: 'قبول المهمة وتنسيقها',
    rejectTask: 'رفض الطلب',
    reschedulePrompt: 'اكتب سبب إعادة الجدولة ليطلع عليه مدير العمليات',
    cancelPrompt: 'اكتب سبب الإلغاء',
    dialogCancel: 'رجوع',
    dialogConfirm: 'تأكيد',
    dialogSaving: 'جارٍ الحفظ...',
    statusDialogTitle: 'تأكيد تغيير الحالة',
    rescheduleDialogTitle: 'طلب إعادة الجدولة',
    cancelDialogTitle: 'إلغاء الطلب',
    reasonLabel: 'السبب',
    reasonRequired: 'السبب مطلوب.',
    contactCustomer: 'تم التواصل مع العميل',
    assignTechnician: 'إسناد لفني',
    assignTechnicianPrompt: 'الفني المسند',
    contactPrompt: 'اكتب ملاحظة الاتصال مع العميل',
    coordination: 'تنسيق الموعد',
    coordinationNote: 'ملاحظة التنسيق',
    saveSchedule: 'حفظ الموعد',
    scheduling: 'جارٍ الحفظ...',
    setSchedule: 'تنسيق الموعد',
    customerAction: 'إجراء خدمة العملاء',
    noAction: 'لا يوجد إجراء خاص',
    roleBadges: {
      admin: 'الإدارة',
      customer_service: 'خدمة العملاء',
      operations_manager: 'مدير العمليات',
    },
    nextStatus: {
      scheduled: 'تعيين: تمت الجدولة',
      in_transit: 'تعيين: في الطريق',
      completed: 'تعيين: مكتمل',
    },
    columnLabels: {
      pending: 'طلبات جديدة',
      scheduled: 'تمت الجدولة',
      in_transit: 'في الطريق',
      completed: 'مكتمل',
    },
    regionTaskCount: 'طلبات هذه المنطقة',
    deviceCount: 'عدد الأجهزة',
    devicesTitle: 'أجهزة هذا الطلب',
    formLabels: {
      sourceChannel: 'مصدر الطلب', otherSourceName: 'اسم الشركة الأخرى',
      soId: 'SO ID', woId: 'WO ID', customer: 'العميل', email: 'البريد الإلكتروني', phone: 'الجوال',
      installationDate: 'تاريخ التركيب', pickupDate: 'تاريخ الاستلام', devices: 'الأجهزة', bundledItems: 'عناصر البكج',
      status: 'الحالة', shippingCity: 'مدينة الشحن', shippingAddress: 'عنوان الشحن', courier: 'شركة الشحن',
      courierNumber: 'رقم الشحنة', withinSla: 'مكتمل ضمن المدة', exceedSla: 'مكتمل متجاوز للمدة', chatLog: 'سجل المحادثة',
    },
    formDateRequired: 'أدخل تاريخ التركيب أو تاريخ الاستلام على الأقل.',
    createError: 'تعذر إنشاء الطلب',
    excelUploadError: 'تعذر رفع ملف الإكسل.',
    excelImportError: 'تعذر استيراد طلبات الإكسل.',
    excelNoValidOrders: 'لم يتم العثور على طلبات صالحة داخل ملف الإكسل.',
    scheduleDateTimeRequired: 'أدخل التاريخ والوقت أولاً.',
    weeklyTasks: 'المهام الأسبوعية',
    excelGuide: {
      intake: 'مرجع الإدخال',
      mirroredFields: 'الحقول الأساسية هنا هي نفسها: SO ID وWO ID واسم العميل والبريد والجوال والتواريخ والأجهزة والحالة والشحن والمندوب وسجل المحادثة.',
      deviceRules: 'قواعد الأجهزة', devicesFormat: 'تنسيق حقل Devices', oneDevicePerLine: 'كل سطر يمثل جهازًا واحدًا.',
      quantityRule: 'إذا كان السطر مثل 3 X Device Name فسيُحسب 3 أجهزة.', cleanupRule: 'يتم حذف * من البداية و ( With Installation ) من النهاية تلقائيًا.',
      statusChat: 'الحالة وسجل المحادثة', sameImportRules: 'مطابقة نفس منطق ملف الإكسل',
      taskDateRule: 'يعتمد النظام على Delivery date أولًا كتاريخ المهمة، وإذا وُجد Installation date يُصنَّف الطلب كطلب تركيب.',
      technicianRule: 'آخر كود فني صالح داخل سجل المحادثة هو الذي يُعتمد.',
      statusRule: 'يمكنك استخدام حالات مثل Scheduled وAssigned وShipped وCompleted وCanceled وغيرها كما تظهر في ملف الإكسل.',
      validRows: 'صف صالح', issues: 'أخطاء', duplicatesMerged: 'مكرر تم دمجه', completed: 'مكتمل', lastSync: 'آخر مزامنة:',
      technicianExtraction: 'سيُستخرج كود الفني من سجل المحادثة تلقائيًا، وسيُستخدم آخر كود مطابق داخل الخلية.',
      effectiveTaskDate: 'تاريخ المهمة الفعلي يعتمد على Delivery date أولًا، ثم يُستخدم Installation date لتصنيف الطلب كتركيب عند وجوده.',
    },
    successExcelUpload: (valid, invalid, deduplicated) =>
      `تمت قراءة ملف الإكسل بنجاح. يوجد ${valid} صف صالح للاستيراد${invalid ? ` و${invalid} صف يحتاج مراجعة` : ''}${deduplicated ? ` مع دمج ${deduplicated} صف مكرر تلقائيًا` : ''}.`,
    successCreate: 'تم إنشاء الطلب بنجاح.',
    successImport: ({ imported, created, updated, archived, restored, unchanged, skipped }) =>
      `اكتملت مزامنة الإكسل. تمت معالجة ${imported} صف، إنشاء ${created}، تحديث ${updated}، أرشفة ${archived}، استعادة ${restored}${unchanged ? `، بدون تغيير ${unchanged}` : ''}${skipped ? `، وتجاوز ${skipped}` : ''}.`,
    successStatus: 'تم تحديث الطلب بنجاح.',
    successSchedule: 'تم حفظ الموعد بنجاح.',
    successReport: 'تم تصدير التقرير بنجاح.',
    successInlineCompleted: 'تم تعليم الطلب كمكتمل.',
    successInlineRescheduled: 'تمت إعادة جدولة الطلب بنجاح.',
    confirmInlineStatus: (orderRef, nextStatus) => `هل تريد تغيير ${orderRef} إلى ${nextStatus}؟`,
    labels: {
      pending: 'طلب جديد',
      scheduled: 'تمت الجدولة',
      in_transit: 'في الطريق',
      completed: 'مكتمل',
      canceled: 'ملغي',
    },
  },
};


const buildExcelImportToastPayload = (data = {}) => ({
  imported: Number(data?.importedCount) || 0,
  created: Number(data?.createdCount) || 0,
  updated: Number(data?.updatedCount) || 0,
  archived: Number(data?.archivedCount) || 0,
  restored: Number(data?.restoredCount) || 0,
  unchanged: Number(data?.unchangedCount) || 0,
  skipped: Number(data?.skippedCount) || 0,
});

export default function Dashboard() {
  const { viewKey } = useParams();
  const navigate = useNavigate();
  const { user, permissions } = useAuth();
  const { lang, isRTL } = useLang();
  const t = copy[lang] || copy.en;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const canPrintReports = canUserPrintEndOfDayReports(user);
  const analyticsCopy = dashboardAnalyticsCopy[lang] || dashboardAnalyticsCopy.en;
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [updatingId, setUpdatingId] = useState('');
  const [schedulingId, setSchedulingId] = useState('');
  const [excelSourceFileName, setExcelSourceFileName] = useState('data.xlsx');
  const [excelPreview, setExcelPreview] = useState(null);
  const [excelImportReport, setExcelImportReport] = useState(null);
  const [excelImportProgress, setExcelImportProgress] = useState(null);
  const [operationalDate, setOperationalDateState] = useState(() => getOperationalDate());
  const [form, setForm] = useState(() => createEmptyForm(getOperationalDate()));
  const [deviceCatalog, setDeviceCatalog] = useState([]);
  const [deviceSelection, setDeviceSelection] = useState([{ id: 'device-0', name: '', quantity: 1 }]);
  useEffect(() => {
    let active = true;
    coreRepository.orderIntake.getReferenceData().then((data) => {
      if (!active) return;
      setDeviceCatalog((data.deviceTypes || []).map((item) => ({ ...item, id: item.code, name: lang === 'ar' ? item.nameAr : item.nameEn })));
    }).catch(() => { if (active) setDeviceCatalog([]); });
    return () => { active = false; };
  }, [lang]);
  const [complaintDraft, setComplaintDraft] = useState({
    phone: '',
    customerName: '',
    city: '',
    address: '',
    category: 'service_delay',
    details: '',
  });
  const [customerFileLookup, setCustomerFileLookup] = useState(null);
  const [scheduleDrafts, setScheduleDrafts] = useState({});
  const [expandedScheduleId, setExpandedScheduleId] = useState('');
  const [inlineStatusDrafts, setInlineStatusDrafts] = useState({});
  const [actionDialog, setActionDialog] = useState(null);
  const formPanelRef = useRef(null);
  const excelUploadInputRef = useRef(null);
  const dashboardStateGuardRef = useRef(createAsyncStateGuard());
  const closeActionDialog = useCallback(() => {
    setActionDialog((current) => {
      if (current?.type === 'status') {
        setInlineStatusDrafts((drafts) => ({ ...drafts, [current.order.id]: '' }));
      }
      return null;
    });
  }, []);

  useEffect(() => {
    const load = async (silent = false) => {
      const requestToken = dashboardStateGuardRef.current.beginRequest();
      try {
        if (!silent) {
          setLoading(true);
        }
        const dashboardData = await coreRepository.operations.getDashboard();
        if (!dashboardStateGuardRef.current.canApply(requestToken)) return;
        setDashboard(dashboardData || null);
        const importedExcelOrder = (dashboardData?.orders || []).find((order) => String(order?.notes || '').includes('Sheet:'));
        if (importedExcelOrder) {
          setExcelSourceFileName((current) => current || 'data.xlsx');
        }
      } catch (error) {
        if (!silent) {
          toast.error(error?.response?.data?.message || error.message || 'Unable to load dashboard');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    };

    load();
    const intervalId = window.setInterval(() => load(true), DASHBOARD_REFRESH_INTERVAL_MS);
    const reloadFromEvent = () => load(true);
    const unsubscribe = subscribeToOperationsUpdates(reloadFromEvent);

    return () => {
      window.clearInterval(intervalId);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const syncOperationalDate = (event) => {
      const nextValue = event?.detail?.date || getOperationalDate();
      setOperationalDateState(nextValue);
      setForm((current) => ({
        ...current,
        installationDate:
          !current.installationDate || current.installationDate === operationalDate ? nextValue : current.installationDate,
      }));
    };

    window.addEventListener('operations-date-updated', syncOperationalDate);
    return () => window.removeEventListener('operations-date-updated', syncOperationalDate);
  }, [operationalDate]);

  const orders = useMemo(() => dashboard?.orders || [], [dashboard]);
  const technicians = useMemo(() => dashboard?.technicians || [], [dashboard]);
  const complaintPhone = normalizeSaudiPhoneNumber(complaintDraft.phone);
  const localCustomerFileOrders = useMemo(
    () =>
      complaintPhone
        ? orders.filter((order) =>
            [
              order.phone,
              order.whatsappPhone,
              order.secondaryPhone,
              order.customer_phone,
              order.whatsapp_phone,
              order.secondary_phone,
            ].some((value) => normalizeSaudiPhoneNumber(value) === complaintPhone)
          )
        : [],
    [complaintPhone, orders]
  );
  const customerFileLookupOrders =
    customerFileLookup?.phone === complaintPhone && Array.isArray(customerFileLookup.orders)
      ? customerFileLookup.orders
      : null;
  const customerFileOrders = customerFileLookupOrders || localCustomerFileOrders;
  const customerFileSeed =
    customerFileOrders[0]
    || (customerFileLookup?.phone === complaintPhone ? customerFileLookup.profile : null)
    || null;
  const allReturnOrders = useMemo(
    () =>
      orders
        .filter((order) => {
          const phase = getOrderReturnPhase(order);
          return isOrderOpenReturn(order) || (phase && phase !== 'none') || String(order.status || '') === 'return_request';
        })
        .slice()
        .sort((left, right) => String(right.updatedAt || right.createdAt || '').localeCompare(String(left.updatedAt || left.createdAt || ''))),
    [orders]
  );
  const tomorrowDate = useMemo(() => shiftDateString(operationalDate, 1), [operationalDate]);
  const todayOrders = useMemo(
    () => orders.filter((order) => orderMatchesDailyTaskDate(order, operationalDate)).slice().sort(compareOrdersByOperationsRegion),
    [operationalDate, orders]
  );
  const tomorrowOrders = useMemo(
    () => orders.filter((order) => orderMatchesDailyTaskDate(order, tomorrowDate)).slice().sort(compareOrdersByOperationsRegion),
    [orders, tomorrowDate]
  );
  const cityInsights = useMemo(() => buildCityInsights(orders, operationalDate, tomorrowDate), [operationalDate, orders, tomorrowDate]);
  const totalDevices = useMemo(() => orders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), [orders]);
  const todayDevices = useMemo(() => todayOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), [todayOrders]);
  const tomorrowDevices = useMemo(() => tomorrowOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), [tomorrowOrders]);
  const urgentOrdersCount = useMemo(
    () => orders.filter((order) => order.priority === 'urgent' || order.deliveryType !== 'none').length,
    [orders]
  );
  const archiveOrdersCount = useMemo(
    () => orders.filter((order) => isOrderClosedStatus(order.status)).length,
    [orders]
  );
  const openTodayCount = useMemo(
    () => todayOrders.filter((order) => !isOrderClosedStatus(order.status)).length,
    [todayOrders]
  );
  const heroCards = useMemo(
    () => [
      { key: 'active', value: orders.filter((order) => !isOrderClosedStatus(order.status)).length, label: analyticsCopy.activeOrders },
      { key: 'devices', value: totalDevices, label: analyticsCopy.totalDevices },
      { key: 'today', value: todayOrders.length, label: analyticsCopy.dueToday },
      { key: 'tomorrow', value: tomorrowOrders.length, label: analyticsCopy.dueTomorrow },
      { key: 'urgent', value: urgentOrdersCount, label: analyticsCopy.urgent },
      { key: 'archive', value: archiveOrdersCount, label: analyticsCopy.archive },
    ],
    [
      analyticsCopy.activeOrders,
      analyticsCopy.archive,
      analyticsCopy.dueToday,
      analyticsCopy.dueTomorrow,
      analyticsCopy.totalDevices,
      analyticsCopy.urgent,
      archiveOrdersCount,
      orders,
      todayOrders.length,
      tomorrowOrders.length,
      totalDevices,
      urgentOrdersCount,
    ]
  );
  const displayStatusBuckets = useMemo(
    () => buildDisplayStatusBuckets(orders, lang).filter((item) => item.key !== 'pending'),
    [orders, lang]
  );
  const detailOrders = useMemo(() => {
    const scopedOrders = displayStatusBuckets.some((item) => item.key === viewKey)
      ? orders.filter((order) => orderMatchesDisplayStatus(order, viewKey, lang))
      : getOrdersForView(orders, viewKey);
    return permissions.canManageStatuses ? scopedOrders.slice().sort(compareOrdersByOperationsRegion) : scopedOrders;
  }, [displayStatusBuckets, lang, orders, permissions.canManageStatuses, viewKey]);
  const previewIssues = useMemo(() => (Array.isArray(excelPreview?.invalidRows) ? excelPreview.invalidRows : []), [excelPreview]);

  const applyOrderUpdate = (updatedOrder) => {
    if (!updatedOrder?.id) {
      return;
    }

    setDashboard((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        orders: (current.orders || []).map((order) => String(order.id) === String(updatedOrder.id) ? updatedOrder : order),
      };
    });
  };

  const openScheduleEditor = (order) => {
    setExpandedScheduleId((current) => (current === order.id ? '' : order.id));
    setScheduleDrafts((current) => ({
      ...current,
      [order.id]: current[order.id] || {
        scheduledDate: order.scheduledDate || getOrderTaskDate(order) || todayString(),
        scheduledTime: order.scheduledTime || order.preferredTime || '',
        coordinationNote: order.coordinationNote || '',
      },
    }));
  };

  const updateScheduleDraft = (orderId, key, value) => {
    setScheduleDrafts((current) => ({
      ...current,
      [orderId]: {
        ...(current[orderId] || {}),
        [key]: value,
      },
    }));
  };

  const onCreateOrder = async (event) => {
    event.preventDefault();

    if (!form.installationDate && !form.pickupDate) {
      toast.error(t.formDateRequired);
      return;
    }

    const selectedDevices = deviceSelection.filter((item) => item?.name && Number(item.quantity || 1) > 0);
    if (!selectedDevices.length) {
      toast.error(lang === 'ar' ? 'يرجى اختيار جهاز واحد على الأقل' : 'Please select at least one device');
      return;
    }

    const sourceValue =
      form.sourceChannel === 'other_company'
        ? `other_company:${String(form.otherSourceName || '').trim()}`
        : form.sourceChannel;
    if (form.sourceChannel === 'other_company' && !String(form.otherSourceName || '').trim()) {
      toast.error(t.formLabels.otherSourceName);
      return;
    }

    try {
      dashboardStateGuardRef.current.markMutation();
      const payload = {
        ...form,
        sourceChannel: sourceValue,
        devices: buildDevicePayloadText(selectedDevices),
        deviceItems: selectedDevices.map((item) => ({ code: item.deviceTypeCode, acType: item.acType, name: item.name, quantity: Number(item.quantity) || 1 })),
      };
      await coreRepository.orders.create(payload);
      setForm(createEmptyForm(operationalDate));
      setDeviceSelection([{ id: 'device-0', name: '', quantity: 1 }]);
      toast.success(t.successCreate);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.createError);
    }
  };

  const lookupComplaintCustomerFile = async (phoneValue) => {
    const phone = normalizeSaudiPhoneNumber(phoneValue);
    if (!phone) {
      setCustomerFileLookup(null);
      return;
    }

    try {
      const file = await coreRepository.customers.getFileByPhone(phone);
      setCustomerFileLookup({ ...file, phone });
      if (file.profile) {
        setComplaintDraft((current) => ({
          ...current,
          customerName: current.customerName || file.profile.customerName || '',
          city: current.city || file.profile.city || '',
          address: current.address || file.profile.addressText || file.profile.address || '',
        }));
      }
    } catch {
      setCustomerFileLookup(null);
    }
  };

  const onCreateComplaint = async (event) => {
    event.preventDefault();
    const phone = normalizeSaudiPhoneNumber(complaintDraft.phone);
    const customerName = String(complaintDraft.customerName || customerFileSeed?.customerName || '').trim();
    const city = String(complaintDraft.city || customerFileSeed?.city || '').trim();
    const address = String(complaintDraft.address || customerFileSeed?.addressText || customerFileSeed?.address || city || '').trim();
    const details = String(complaintDraft.details || '').trim();
    const categoryLabel = t.complaintCategoryOptions[complaintDraft.category] || complaintDraft.category;

    if (!phone || !customerName || !city || !address || !details) {
      toast.error(t.reasonRequired);
      return;
    }

    try {
      dashboardStateGuardRef.current.markMutation();
      await coreRepository.complaints.create({
        requestNumber: `CMP-${Date.now()}`,
        customerName,
        email: customerFileSeed?.email || '',
        phone,
        city,
        addressText: address,
        category: complaintDraft.category,
        categoryLabel,
        details,
        preferredDate: operationalDate,
      });
      setComplaintDraft({
        phone,
        customerName,
        city,
        address,
        category: 'service_delay',
        details: '',
      });
      toast.success(t.complaintCreated);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.createError);
    }
  };

  const onUploadExcelSource = async (event) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      setUploadingExcel(true);
      const uploadData = await coreRepository.imports.uploadExcelSource(file);
      const savedFileName = uploadData?.savedFileName || uploadData?.fileName || file.name || 'data.xlsx';
      const nextPreview = uploadData?.preview || null;
      setExcelSourceFileName(savedFileName);
      setExcelPreview(nextPreview);
      setExcelImportReport(null);
      setExcelImportProgress(null);
      toast.success(
        t.successExcelUpload(
          Number(nextPreview?.summary?.validOrders) || 0,
          Number(nextPreview?.summary?.invalidRows) || 0,
          Number(nextPreview?.summary?.deduplicatedRows) || 0
        )
      );
      if (Array.isArray(nextPreview?.invalidRows) && nextPreview.invalidRows.length) {
        toast.error(buildExcelIssuesToast(nextPreview.invalidRows, lang), {
          duration: 7000,
        });
      }
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.excelUploadError);
    } finally {
      setUploadingExcel(false);
      event.target.value = '';
    }
  };

  const onImportExcel = async () => {
    try {
      setImportingExcel(true);
      setExcelImportProgress(null);
      dashboardStateGuardRef.current.markMutation();
      const importData = await coreRepository.imports.importOrdersFromExcel(excelSourceFileName, excelPreview, {
        chunkSize: 100,
        interChunkDelayMs: 800,
        maxRetries: 2,
        processMode: 'background',
        onProgress: (progress) => setExcelImportProgress(progress),
      });
      const importedCount = Number(importData?.importedCount) || 0;
      const skippedCount = Number(importData?.skippedCount) || 0;

      if (!importedCount && !skippedCount) {
        toast.error(
          previewIssues.length
            ? buildExcelIssuesToast(previewIssues, lang)
            : t.excelNoValidOrders
        );
        return;
      }

      setExcelImportReport(importData || null);
      toast.success(t.successImport(buildExcelImportToastPayload(importData || {})));
      setExcelPreview(null);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.excelImportError);
    } finally {
      setImportingExcel(false);
      setExcelImportProgress(null);
    }
  };

  const moveOrderToStatus = async (orderId, targetStatus) => {
    if (targetStatus === 'canceled') {
      await routeStatusMove({ orderId, targetStatus, orders, onCancelOrder, updateStatus: coreRepository.orders.updateStatus });
      return;
    }
    try {
      setUpdatingId(orderId);
      dashboardStateGuardRef.current.markMutation();
      const updateData = await coreRepository.orders.updateStatus(orderId, targetStatus);
      applyOrderUpdate(updateData?.order || null);
      toast.success(t.successStatus);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || 'Unable to update request');
    } finally {
      setUpdatingId('');
    }
  };

  const onInlineStatusDraftChange = (orderId, value) => {
    setInlineStatusDrafts((current) => ({
      ...current,
      [orderId]: value,
    }));
  };

  const onInlineStatusChange = (order, nextStatus) => {
    if (!nextStatus) {
      return;
    }

    const statusLabel =
      inlineStatusOptions.find((option) => option.value === nextStatus)?.[lang] || nextStatus;
    const orderRef = getOrderPrimaryReference(order) || order.id;

    onInlineStatusDraftChange(order.id, nextStatus);
    setActionDialog({ type: 'status', order, nextStatus, description: t.confirmInlineStatus(orderRef, statusLabel) });
  };

  const onAdvanceStatus = async (order) => {
    const nextStatus = nextStatusFor(order.status);
    if (!nextStatus) {
      return;
    }
    await moveOrderToStatus(order.id, nextStatus);
  };

  const onSaveSchedule = async (order) => {
    const draft = scheduleDrafts[order.id];
    if (!draft?.scheduledDate || !draft?.scheduledTime) {
      toast.error(t.scheduleDateTimeRequired);
      return;
    }

    try {
      setSchedulingId(order.id);
      dashboardStateGuardRef.current.markMutation();
      await coreRepository.orders.update(order.id, {
        scheduledDate: draft.scheduledDate,
        scheduledTime: draft.scheduledTime,
        coordinationNote: draft.coordinationNote,
        ...(order.status === 'pending' ? { status: 'scheduled' } : {}),
        customerAction: 'none',
      });
      setExpandedScheduleId('');
      toast.success(t.successSchedule);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || 'Unable to save schedule');
    } finally {
      setSchedulingId('');
    }
  };

  const onRequestReschedule = (order) => setActionDialog({
    type: 'reschedule', order, initialValue: order.rescheduleReason || '', description: t.reschedulePrompt,
  });

  const onCancelOrder = (order) => setActionDialog({
    type: 'cancel', order, initialValue: order.cancellationReason || '', description: t.cancelPrompt,
  });

  const confirmActionDialog = async (reason) => {
    if (!actionDialog?.order) return;
    const { order, type, nextStatus } = actionDialog;
    try {
      setUpdatingId(order.id);
      dashboardStateGuardRef.current.markMutation();
      if (type === 'status') {
        const updateData = await coreRepository.orders.quickUpdateStatus(order.id, nextStatus);
        applyOrderUpdate(updateData?.order || null);
        toast.success(nextStatus === 'completed' ? t.successInlineCompleted : t.successInlineRescheduled);
      } else if (type === 'assignment') {
        if (String(reason || '').trim().length < 10 || String(reason || '').trim().length > 1000) {
          toast.error(lang === 'ar' ? 'اختر سبب الإسناد اليدوي' : 'Select a manual assignment reason');
          return;
        }
        const updateData = await coreRepository.orders.update(order.id, { technicianId: actionDialog.technicianId || null, assignmentReason: reason.trim() });
        applyOrderUpdate(updateData?.order || null);
        toast.success(t.successStatus);
      } else if (type === 'reschedule') {
        await coreRepository.orders.update(order.id, { customerAction: 'reschedule_requested', rescheduleReason: reason });
        toast.success(t.successStatus);
      } else if (type === 'cancel') {
        await coreRepository.orders.cancel(order.id, reason);
        toast.success(t.successStatus);
      }
      closeActionDialog();
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || 'Unable to update request');
    } finally {
      setUpdatingId('');
    }
  };

  const onAssignTechnician = (order, technicianId) => setActionDialog({
    type: 'assignment', order, technicianId,
    description: lang === 'ar'
      ? 'الإسناد اليدوي مستقل عن الإسناد التلقائي ويسمح بتجاوز حدوده. اكتب سببًا من 10 إلى 1000 حرف ليُحفظ في السجل.'
      : 'Manual assignment can exceed automatic limits. Enter a reason of 10 to 1000 characters for the audit log.',
  });

  if (loading) {
    return (
      <section className="page-shell" dir={isRTL ? 'rtl' : 'ltr'}>
        <div className="panel">
          <p className="muted">{t.loading}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-shell internal-dashboard" dir={isRTL ? 'rtl' : 'ltr'}>
      <ActionDialog
        cancelLabel={t.dialogCancel}
        confirmLabel={updatingId === actionDialog?.order?.id ? t.dialogSaving : t.dialogConfirm}
        description={actionDialog?.description}
        initialValue={actionDialog?.initialValue}
        inputLabel={t.reasonLabel}
        inputOptions={actionDialog?.type === 'assignment' ? getManualAssignmentReasonOptions(lang) : undefined}
        inputPlaceholder={getManualAssignmentReasonPlaceholder(lang)}
        loading={updatingId === actionDialog?.order?.id}
        onCancel={closeActionDialog}
        onConfirm={confirmActionDialog}
        open={Boolean(actionDialog)}
        requiredMessage={t.reasonRequired}
        title={actionDialog?.type === 'assignment' ? t.assignTechnician : actionDialog?.type === 'status' ? t.statusDialogTitle : actionDialog?.type === 'cancel' ? t.cancelDialogTitle : t.rescheduleDialogTitle}
        tone={actionDialog?.type === 'cancel' ? 'danger' : 'primary'}
        withInput={actionDialog?.type !== 'status'}
      />
      <div className="section-heading">
        <p className="eyebrow">{t.eyebrow}</p>
        <h1>{t.title}</h1>
        <p className="section-subtitle">{t.subtitle}</p>
      </div>

      <div className="dashboard-hero-grid">
        <section className="panel analytics-hero-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow analytics-mini-kicker">{analyticsCopy.spotlight}</p>
              <h2>{analyticsCopy.spotlight}</h2>
              <p>{analyticsCopy.spotlightText}</p>
            </div>
            <div className="analytics-toolbar">
              <Link className="btn-light" to={`${workspaceBasePath}/daily`}>
                {analyticsCopy.openBoard}
              </Link>
              {canPrintReports ? (
                <Link className="btn-primary" to={`${workspaceBasePath}/operations-date`}>
                  {analyticsCopy.endOfDay}
                </Link>
              ) : (
                <span className="user-chip">{analyticsCopy.restricted}</span>
              )}
            </div>
          </div>

          <div className="analytics-kpi-grid">
            {heroCards.map((item) => (
              <article className="analytics-kpi-card" key={item.key}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </article>
            ))}
          </div>
        </section>

        <section className="panel analytics-side-panel">
          <div className="panel-header">
            <div>
              <h2>{analyticsCopy.cityLoad}</h2>
              <p>{analyticsCopy.endOfDayHint}</p>
            </div>
            <span className="user-chip">{canPrintReports ? analyticsCopy.printOwner : analyticsCopy.restricted}</span>
          </div>

          <div className="analytics-city-table">
            {cityInsights.slice(0, 6).map((city) => (
              <div className="analytics-city-row" key={city.city}>
                <div>
                  <strong>{city.city}</strong>
                  <small>
                    {analyticsCopy.active}: {city.activeOrders} • {analyticsCopy.devices}: {city.totalDevices}
                  </small>
                </div>
                <div className="analytics-city-numbers">
                  <span>{city.totalOrders}</span>
                  <small>
                    {city.todayOrders}/{city.tomorrowOrders}
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="dashboard-insight-grid">
        <section className="panel analytics-orders-panel">
          <div className="panel-header">
            <div>
              <h2>{analyticsCopy.today}</h2>
              <p>
                {analyticsCopy.openTasks}: {openTodayCount} • {analyticsCopy.devices}: {todayDevices}
              </p>
            </div>
          </div>

          <div className="analytics-order-list">
            {todayOrders.length ? (
              todayOrders.slice(0, 6).map((order) => (
                <article className="analytics-order-item" key={`today-${order.id}`}>
                  <div>
                    <strong>{getOrderReferenceText(order, lang)}</strong>
                    <p>{`${order.customerName || '—'} • ${order.city || '—'}`}</p>
                  </div>
                  <div className="analytics-order-meta">
                    <span>{getOrderDeviceCount(order)} {analyticsCopy.devices}</span>
                    <small>{getOrderDisplayStatus(order, lang)}</small>
                  </div>
                </article>
              ))
            ) : (
              <p className="muted">{analyticsCopy.noToday}</p>
            )}
          </div>
        </section>

        <section className="panel analytics-orders-panel">
          <div className="panel-header">
            <div>
              <h2>{analyticsCopy.tomorrow}</h2>
              <p>
                {analyticsCopy.dueTomorrow}: {tomorrowOrders.length} • {analyticsCopy.devices}: {tomorrowDevices}
              </p>
            </div>
          </div>

          <div className="analytics-order-list">
            {tomorrowOrders.length ? (
              tomorrowOrders.slice(0, 6).map((order) => (
                <article className="analytics-order-item" key={`tomorrow-${order.id}`}>
                  <div>
                    <strong>{getOrderReferenceText(order, lang)}</strong>
                    <p>{`${order.customerName || '—'} • ${order.city || '—'}`}</p>
                  </div>
                  <div className="analytics-order-meta">
                    <span>{getOrderDeviceCount(order)} {analyticsCopy.devices}</span>
                    <small>{getOrderDisplayStatus(order, lang)}</small>
                  </div>
                </article>
              ))
            ) : (
              <p className="muted">{analyticsCopy.noTomorrow}</p>
            )}
          </div>
        </section>
      </div>

      <div className="dashboard-toolbar-links">
        <Link className="btn-light" to={`${workspaceBasePath}/daily`}>
          {t.dailyTasks}
        </Link>
        <Link className="btn-light" to={`${workspaceBasePath}/weekly`}>
          {t.weeklyTasks}
        </Link>
        {canPrintReports ? (
          <Link className="btn-primary" to={`${workspaceBasePath}/operations-date`}>
            {analyticsCopy.endOfDay}
          </Link>
        ) : null}
      </div>

      <div className="internal-stats-grid dashboard-stats-links">
        {displayStatusBuckets.map((item) => (
          <Link
            className={`dashboard-stat-link ${viewKey === item.key ? 'active' : ''}`}
            key={item.key}
            to={item.key === viewKey ? workspaceBasePath : `${workspaceBasePath}/${item.key}`}
          >
            <strong>{item.count}</strong>
            <span>{item.label}</span>
            <small>{t.statsHint}</small>
          </Link>
        ))}
      </div>

      {viewKey ? (
        <section className="panel dashboard-detail-panel">
          <div className="panel-header">
            <div>
              <h2>{t.detailTitle}</h2>
              <p>{t.detailHint}</p>
            </div>
            <Link className="btn-light" to={workspaceBasePath}>
              {t.closeDetail}
            </Link>
          </div>

          <div className="dashboard-detail-list">
            <OrderMasterDetail
              emptySearchText={t.compactList.emptySearch}
              emptyText={t.emptyDetail}
              getCustomerName={(order) => order.customerName || '—'}
              getOrderReference={(order) => getOrderReferenceText(order, lang)}
              getStatusLabel={(order) => getOrderDisplayStatus(order, lang)}
              getStatusTone={orderStatusTone}
              isRTL={isRTL}
              labels={t.compactList}
              orders={detailOrders}
              renderCustomerCell={(order) => (
                <div className="order-compact-cell-stack">
                  <strong>{order.customerName || '—'}</strong>
                  <div className="order-compact-meta">
                    {getOrderSearchMetaLines(order, lang).map((line) => (
                      <span key={`${order.id}-${line}`}>{line}</span>
                    ))}
                  </div>
                </div>
              )}
              renderRowActions={
                permissions.canManageStatuses
                  ? (order) => {
                      const isInlineUpdating = updatingId === order.id;
                      const isDisabled = isInlineUpdating || isOrderClosedStatus(order.status);

                      return (
                        <div className="order-inline-status">
                          <select
                            aria-label={t.compactList.updateStatus}
                            className="input compact-input order-inline-select"
                            disabled={isDisabled}
                            onChange={(event) => onInlineStatusChange(order, event.target.value)}
                            value={inlineStatusDrafts[order.id] || ''}
                          >
                            <option value="">{isInlineUpdating ? t.compactList.updatingStatus : t.compactList.updateStatus}</option>
                            {inlineStatusOptions.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option[lang]}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                  : undefined
              }
              renderOrderDetails={(order) => (
                <div className="drawer-task-content">
                  <TaskCardBody
                    order={order}
                    lang={lang}
                    t={t}
                    canManageStatuses={permissions.canManageStatuses}
                    canCreateOrders={permissions.canCreateOrders}
                    nextStatus={nextStatusFor(order.status)}
                    onAdvanceStatus={onAdvanceStatus}
                    onRequestReschedule={onRequestReschedule}
                    onCancelOrder={onCancelOrder}
                    onAssignTechnician={onAssignTechnician}
                    technicians={technicians}
                    onOpenSchedule={openScheduleEditor}
                    scheduleDraft={scheduleDrafts[order.id]}
                    updateScheduleDraft={updateScheduleDraft}
                    onSaveSchedule={onSaveSchedule}
                    expandedScheduleId={expandedScheduleId}
                    updatingId={updatingId}
                    schedulingId={schedulingId}
                  />
                </div>
              )}
              renderResultsSummary={t.compactList.results}
              searchPlaceholder={t.compactList.searchPlaceholder}
            />
          </div>
        </section>
      ) : null}

      <div className="internal-dashboard-grid">
        {permissions.canCreateOrders ? (
          <section className="panel" ref={formPanelRef}>
            <div className="panel-header">
              <div>
                <h2>{t.customerServicePanel}</h2>
                <p>{t.formHint}</p>
              </div>
              <div className="helper-actions">
                <input
                  accept=".xlsx,.xlsm"
                  hidden
                  onChange={onUploadExcelSource}
                  ref={excelUploadInputRef}
                  type="file"
                />
                {canUploadExcelSource ? (
                  <button
                    className="btn-light"
                    type="button"
                    disabled={uploadingExcel || importingExcel}
                    onClick={() => excelUploadInputRef.current?.click()}
                  >
                    {uploadingExcel ? t.uploadingExcelSource : t.uploadExcelSource}
                  </button>
                ) : null}
                <button
                  className="btn-light"
                  type="button"
                  disabled={uploadingExcel || importingExcel || !(Number(excelPreview?.summary?.validOrders) || 0)}
                  onClick={onImportExcel}
                >
                  {importingExcel ? t.importingExcel : t.importExcel}
                </button>
                <span className="user-chip">{t.roleBadges[user?.role]}</span>
              </div>
            </div>
            {importingExcel && excelImportProgress ? (
              <p className="muted">
                {t.importingExcelProgress({
                  processed: Number(excelImportProgress.processedRows) || 0,
                  total: Number(excelImportProgress.totalRows) || 0,
                  currentChunk: Number(excelImportProgress.currentChunk) || 0,
                  totalChunks: Number(excelImportProgress.totalChunks) || 0,
                })}
              </p>
            ) : null}

            <div className="order-reference-panel">
              <div className="reference-card">
                <span className="reference-label">{t.excelGuide.intake}</span>
                <h3>{t.excelOnlyTitle}</h3>
                <p>{t.excelOnlyNotice}</p>
                <small>
                  {t.excelGuide.mirroredFields}
                </small>
              </div>
              <div className="reference-card">
                <span className="reference-label">{t.excelGuide.deviceRules}</span>
                <h3>{t.excelGuide.devicesFormat}</h3>
                <div className="coverage-list">
                  <p>{t.excelGuide.oneDevicePerLine}</p>
                  <p>{t.excelGuide.quantityRule}</p>
                  <p>{t.excelGuide.cleanupRule}</p>
                </div>
              </div>
              <div className="reference-card">
                <span className="reference-label">{t.excelGuide.statusChat}</span>
                <h3>{t.excelGuide.sameImportRules}</h3>
                <div className="coverage-list">
                  <p>
                    {t.excelGuide.taskDateRule}
                  </p>
                  <p>
                    {t.excelGuide.technicianRule}
                  </p>
                  <p>
                    {t.excelGuide.statusRule}
                  </p>
                </div>
              </div>
              <div className="reference-card">
                <span className="reference-label">{t.excelImportTitle}</span>
                <h3>{t.importExcel}</h3>
                <p>{t.excelImportHint}</p>
                <div className="coverage-list">
                  <small>
                    {excelPreview?.summary
                      ? `${excelSourceFileName} • ${Number(excelPreview.summary.validOrders) || 0} ${
                          t.excelGuide.validRows
                        } • ${Number(excelPreview.summary.invalidRows) || 0} ${t.excelGuide.issues}${
                          Number(excelPreview.summary.deduplicatedRows)
                            ? ` • ${Number(excelPreview.summary.deduplicatedRows)} ${t.excelGuide.duplicatesMerged}`
                            : ''
                        }${
                          Number(excelPreview.summary.completedOrders)
                            ? ` • ${Number(excelPreview.summary.completedOrders)} ${t.excelGuide.completed}`
                            : ''
                        }`
                      : excelSourceFileName}
                  </small>
                  <small>{t.excelImportUpsertNote}</small>
                </div>
                {excelImportReport ? (
                  <div className="coverage-list">
                    <p>
                      <strong>{t.excelGuide.lastSync}</strong>{' '}
                      {t.successImport(buildExcelImportToastPayload(excelImportReport))}
                    </p>
                    {(excelImportReport.skippedOrders || []).slice(0, 3).map((issue, index) => (
                      <p key={`skip-${index}`}>{formatExcelIssueLine(issue, lang)}</p>
                    ))}
                  </div>
                ) : null}
                {excelPreview?.invalidRows?.length ? (
                  <div className="coverage-list">
                    {(excelPreview.invalidRows || []).slice(0, 4).map((issue, index) => (
                      <p key={`excel-issue-${index}`}>{formatExcelIssueLine(issue, lang)}</p>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <section className="form-panel intake-form">
              <div className="panel-header">
                <div>
                  <h2>{t.complaintsPanel}</h2>
                  <p>{t.complaintsHint}</p>
                </div>
                <span className="user-chip">
                  {customerFileOrders.length ? t.existingCustomerFile : t.newCustomerFile}
                </span>
              </div>
              <form onSubmit={onCreateComplaint}>
                <div className="grid-three">
                  <div>
                    <label htmlFor="complaint-phone">{t.customerPhoneLookup}</label>
                    <input
                      id="complaint-phone"
                      className="input"
                      value={complaintDraft.phone}
                      onBlur={(event) => lookupComplaintCustomerFile(event.target.value)}
                      onChange={(event) => {
                        const nextPhone = event.target.value;
                        const normalizedNext = normalizeSaudiPhoneNumber(nextPhone);
                        const matched = orders.find((order) =>
                          [order.phone, order.whatsappPhone, order.secondaryPhone].some(
                            (value) => normalizeSaudiPhoneNumber(value) === normalizedNext
                          )
                        );
                        setComplaintDraft((current) => ({
                          ...current,
                          phone: nextPhone,
                          customerName: matched?.customerName || current.customerName,
                          city: matched?.city || current.city,
                          address: matched?.addressText || matched?.address || current.address,
                        }));
                      }}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="complaint-customer">{t.customerName}</label>
                    <input
                      id="complaint-customer"
                      className="input"
                      value={complaintDraft.customerName || customerFileSeed?.customerName || ''}
                      onChange={(event) => setComplaintDraft((current) => ({ ...current, customerName: event.target.value }))}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="complaint-category">{t.complaintCategory}</label>
                    <select
                      id="complaint-category"
                      className="input"
                      value={complaintDraft.category}
                      onChange={(event) => setComplaintDraft((current) => ({ ...current, category: event.target.value }))}
                    >
                      {Object.entries(t.complaintCategoryOptions).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid-two">
                  <div>
                    <label htmlFor="complaint-city">{t.city}</label>
                    <input
                      id="complaint-city"
                      className="input"
                      value={complaintDraft.city || customerFileSeed?.city || ''}
                      onChange={(event) => setComplaintDraft((current) => ({ ...current, city: event.target.value }))}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="complaint-address">{t.addressText}</label>
                    <input
                      id="complaint-address"
                      className="input"
                      value={complaintDraft.address || customerFileSeed?.addressText || customerFileSeed?.address || ''}
                      onChange={(event) => setComplaintDraft((current) => ({ ...current, address: event.target.value }))}
                      required
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="complaint-details">{t.complaintDetails}</label>
                  <textarea
                    id="complaint-details"
                    className="input textarea"
                    rows={4}
                    value={complaintDraft.details}
                    onChange={(event) => setComplaintDraft((current) => ({ ...current, details: event.target.value }))}
                    required
                  />
                </div>
                <div className="helper-actions">
                  <button className="btn-primary" type="submit">{t.complaintCreate}</button>
                  <button className="btn-secondary" type="button" onClick={() => navigate('/customer-service/complaints')}>
                    {t.openComplaintsWorkspace}
                  </button>
                </div>
              </form>
              <div className="order-reference-panel">
                <div className="reference-card">
                  <span className="reference-label">{t.customerHistory}</span>
                  <h3>{formatSaudiPhoneDisplay(complaintPhone) || '—'}</h3>
                  <p>
                    {customerFileOrders.length
                      ? `${customerFileOrders.length} ${lang === 'ar' ? 'طلب مرتبط بهذا الجوال' : 'linked orders for this phone'}`
                      : lang === 'ar'
                        ? 'لا يوجد ملف سابق، سيتم إنشاء ملف جديد عند تسجيل الشكوى.'
                        : 'No existing file; a new customer file starts when the complaint is created.'}
                  </p>
                  <div className="coverage-list">
                    {customerFileOrders.slice(0, 5).map((order) => (
                      <small key={`customer-file-${order.id}`}>
                        {getOrderPrimaryReference(order)} · {order.customerName || '—'} · {order.status || '—'}
                      </small>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section className="form-panel intake-form">
              <div className="panel-header">
                <div>
                  <h2>{t.returnsPanel}</h2>
                  <p>{t.returnsHint}</p>
                </div>
                <span className="user-chip">{allReturnOrders.length}</span>
              </div>
              <div className="order-reference-panel">
                {allReturnOrders.length ? allReturnOrders.slice(0, 12).map((order) => (
                  <div className="reference-card" key={`customer-service-return-${order.id}`}>
                    <span className="reference-label">
                      {getOrderReturnPhase(order) || order.status || 'return'}
                    </span>
                    <h3>{getOrderPrimaryReference(order)}</h3>
                    <p>{order.customerName || '—'} · {formatSaudiPhoneDisplay(order.phone) || '—'}</p>
                    <small>{formatOrderReturnSlaLabel(order, lang) || order.city || '—'}</small>
                  </div>
                )) : (
                  <div className="reference-card">
                    <span className="reference-label">{t.returnsPanel}</span>
                    <h3>{lang === 'ar' ? 'لا توجد مسترجعات' : 'No returns'}</h3>
                    <p>{t.returnsHint}</p>
                  </div>
                )}
              </div>
            </section>

            <form className="form-panel intake-form" onSubmit={onCreateOrder}>
              <div className="grid-two">
                <div>
                  <label htmlFor="dashboard-source-channel">{t.formLabels.sourceChannel}</label>
                  <select
                    id="dashboard-source-channel"
                    className="input"
                    value={form.sourceChannel}
                    onChange={(event) => setForm((current) => ({ ...current, sourceChannel: event.target.value }))}
                    required
                  >
                    {orderSourceOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {lang === 'ar' ? option.ar : option.en}
                      </option>
                    ))}
                  </select>
                </div>
                {form.sourceChannel === 'other_company' ? (
                  <div>
                    <label htmlFor="dashboard-other-source">{t.formLabels.otherSourceName}</label>
                    <input
                      id="dashboard-other-source"
                      className="input"
                      value={form.otherSourceName}
                      onChange={(event) => setForm((current) => ({ ...current, otherSourceName: event.target.value }))}
                      required
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="dashboard-source-readonly">{t.sourceChannel}</label>
                    <input
                      id="dashboard-source-readonly"
                      className="input"
                      readOnly
                      value={lang === 'ar'
                        ? orderSourceOptions.find((option) => option.value === form.sourceChannel)?.ar || form.sourceChannel
                        : orderSourceOptions.find((option) => option.value === form.sourceChannel)?.en || form.sourceChannel}
                    />
                  </div>
                )}
              </div>

              <div className="grid-two">
                <div>
                  <label htmlFor="dashboard-so-id">{t.formLabels.soId}</label>
                  <input
                    id="dashboard-so-id"
                    className="input"
                    value={form.soId}
                    onChange={(event) => setForm((current) => ({ ...current, soId: event.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-wo-id">{t.formLabels.woId}</label>
                  <input
                    id="dashboard-wo-id"
                    className="input"
                    value={form.woId}
                    onChange={(event) => setForm((current) => ({ ...current, woId: event.target.value }))}
                  />
                </div>
              </div>

              <div className="grid-three">
                <div>
                  <label htmlFor="dashboard-customer">{t.formLabels.customer}</label>
                  <input
                    id="dashboard-customer"
                    className="input"
                    value={form.customer}
                    onChange={(event) => setForm((current) => ({ ...current, customer: event.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-email">{t.formLabels.email}</label>
                  <input
                    id="dashboard-email"
                    className="input"
                    type="email"
                    value={form.email}
                    onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-phone">{t.formLabels.phone}</label>
                  <input
                    id="dashboard-phone"
                    className="input"
                    value={form.phone}
                    onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
                    required
                  />
                </div>
              </div>

              <div className="grid-two">
                <div>
                  <label htmlFor="dashboard-installation-date">{t.formLabels.installationDate}</label>
                  <input
                    id="dashboard-installation-date"
                    className="input"
                    type="date"
                    value={form.installationDate}
                    onChange={(event) => setForm((current) => ({ ...current, installationDate: event.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-pickup-date">{t.formLabels.pickupDate}</label>
                  <input
                    id="dashboard-pickup-date"
                    className="input"
                    type="date"
                    value={form.pickupDate}
                    onChange={(event) => setForm((current) => ({ ...current, pickupDate: event.target.value }))}
                  />
                </div>
              </div>

              <div>
                <label>{t.formLabels.devices}</label>
                <div className="muted" style={{ marginBottom: '0.5rem' }}>
                  {lang === 'ar'
                    ? 'الادارة تحدد الأنواع المتاحة هنا، ويختار العميل/الخدمة نوع الجهاز والكمية.'
                    : 'Management defines the available device types here; the service team selects the device type and quantity.'}
                </div>
                {deviceSelection.map((entry, index) => (
                  <div className="grid-two" key={entry.id || index} style={{ marginBottom: '0.5rem', alignItems: 'end' }}>
                    <div>
                      <select
                        className="input"
                        value={entry.deviceTypeCode || ''}
                        onChange={(event) => {
                          const next = [...deviceSelection];
                          const selected = deviceCatalog.find((item) => item.code === event.target.value);
                          next[index] = { ...entry, deviceTypeCode: selected?.code || '', acType: selected?.acType || 'other', name: selected?.name || '', quantity: entry.quantity || 1 };
                          setDeviceSelection(next);
                        }}
                      >
                        <option value="">{lang === 'ar' ? 'اختر الجهاز' : 'Select device'}</option>
                        {deviceCatalog.map((item) => (
                          <option key={item.id} value={item.code}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid-two" style={{ gap: '0.5rem' }}>
                      <input
                        className="input"
                        min="1"
                        onChange={(event) => {
                          const next = [...deviceSelection];
                          next[index] = { ...entry, quantity: Number(event.target.value) || 1 };
                          setDeviceSelection(next);
                        }}
                        placeholder={lang === 'ar' ? 'الكمية' : 'Quantity'}
                        type="number"
                        value={entry.quantity || 1}
                      />
                      <button
                        className="btn-light"
                        onClick={() => {
                          if (deviceSelection.length === 1) {
                            setDeviceSelection([{ id: 'device-0', name: '', quantity: 1 }]);
                            return;
                          }
                          setDeviceSelection((current) => current.filter((_, currentIndex) => currentIndex !== index));
                        }}
                        type="button"
                      >
                        {lang === 'ar' ? 'إزالة' : 'Remove'}
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  className="btn-light"
                  onClick={() => setDeviceSelection((current) => [...current, { id: `device-${Date.now()}`, name: '', quantity: 1 }])}
                  type="button"
                >
                  {lang === 'ar' ? 'إضافة جهاز آخر' : 'Add another device'}
                </button>
              </div>

              <div className="grid-three">
                <div>
                  <label htmlFor="dashboard-bundled-items">{t.formLabels.bundledItems}</label>
                  <input
                    id="dashboard-bundled-items"
                    className="input"
                    type="number"
                    min="0"
                    value={form.bundledItems}
                    onChange={(event) => setForm((current) => ({ ...current, bundledItems: event.target.value }))}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-status">{t.formLabels.status}</label>
                  <select
                    id="dashboard-status"
                    className="input"
                    value={form.status}
                    onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}
                    required
                  >
                    {installationStatusOptions.map((statusValue) => (
                      <option key={statusValue} value={statusValue}>
                        {statusValue}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="dashboard-shipping-city">{t.formLabels.shippingCity}</label>
                  <input
                    id="dashboard-shipping-city"
                    className="input"
                    value={form.shippingCity}
                    onChange={(event) => setForm((current) => ({ ...current, shippingCity: event.target.value }))}
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dashboard-shipping-address">{t.formLabels.shippingAddress}</label>
                <textarea
                  id="dashboard-shipping-address"
                  className="input textarea"
                  rows={3}
                  value={form.shippingAddress}
                  onChange={(event) => setForm((current) => ({ ...current, shippingAddress: event.target.value }))}
                  required
                />
              </div>

              <div className="grid-two">
                <div>
                  <label htmlFor="dashboard-courier">{t.formLabels.courier}</label>
                  <input
                    id="dashboard-courier"
                    className="input"
                    value={form.courier}
                    onChange={(event) => setForm((current) => ({ ...current, courier: event.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-courier-number">{t.formLabels.courierNumber}</label>
                  <input
                    id="dashboard-courier-number"
                    className="input"
                    value={form.courierNum}
                    onChange={(event) => setForm((current) => ({ ...current, courierNum: event.target.value }))}
                  />
                </div>
              </div>

              <div className="grid-two">
                <label className="user-chip" style={{ justifyContent: 'flex-start', gap: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={form.withinSLA === 'Yes'}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        withinSLA: event.target.checked ? 'Yes' : '',
                        exceedSLA: event.target.checked ? '' : current.exceedSLA,
                      }))
                    }
                  />
                  <span>{t.formLabels.withinSla}</span>
                </label>
                <label className="user-chip" style={{ justifyContent: 'flex-start', gap: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={form.exceedSLA === 'Yes'}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        exceedSLA: event.target.checked ? 'Yes' : '',
                        withinSLA: event.target.checked ? '' : current.withinSLA,
                      }))
                    }
                  />
                  <span>{t.formLabels.exceedSla}</span>
                </label>
              </div>

              <div>
                <label htmlFor="dashboard-chat-log">{t.formLabels.chatLog}</label>
                <textarea
                  id="dashboard-chat-log"
                  className="input textarea"
                  rows={4}
                  value={form.chatLog}
                  onChange={(event) => setForm((current) => ({ ...current, chatLog: event.target.value }))}
                  placeholder={`* JED-W - by: operations\n* customer requested Friday - by: operations`}
                />
              </div>

              <div className="coverage-list">
                <p>
                  {t.excelGuide.technicianExtraction}
                </p>
                <p>
                  {t.excelGuide.effectiveTaskDate}
                </p>
              </div>

              <div className="helper-actions">
                <button className="btn-primary" type="submit">
                  {t.create}
                </button>
                </div>
            </form>
          </section>
        ) : (
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>{t.operationsPanel}</h2>
                <p>{t.operationsHint}</p>
              </div>
              <span className="user-chip">{t.roleBadges[user?.role]}</span>
            </div>
          </section>
        )}
      </div>

    </section>
  );
}

function TaskCardBody({
  order,
  lang,
  t,
  canManageStatuses,
  canCreateOrders,
  nextStatus,
  onAdvanceStatus,
  onRequestReschedule,
  onCancelOrder,
  onAssignTechnician,
  technicians = [],
  onOpenSchedule,
  scheduleDraft,
  updateScheduleDraft,
  onSaveSchedule,
  expandedScheduleId,
  updatingId,
  schedulingId,
}) {
  const scheduleOpen = expandedScheduleId === order.id;
  const displayStatus = getOrderDisplayStatus(order, lang);
  const showCustomerActions = canCreateOrders && !isOrderClosedStatus(order.status);
  const showSchedule = canManageStatuses && !isOrderClosedStatus(order.status);
  const displayPhones = [order.phone, order.secondaryPhone].filter(Boolean);
  const showAcceptAction = canManageStatuses && order.status === 'pending';
  const showRejectAction = canManageStatuses && !isOrderClosedStatus(order.status);

  return (
    <>
      <div className="kanban-card-head">
        <div className="task-card-topline">
          <strong>{getOrderReferenceText(order, lang)}</strong>
          <span>{order.customerName}</span>
        </div>
        <Badge className={`status-badge ${order.status || ''}`} data-tone={orderStatusTone(order)}>{displayStatus}</Badge>
      </div>

      {canCreateOrders && <CustomerOrderLinkPanel key={order.id} order={order} lang={lang} />}
      <OrderDetailCoreSections
        contactActions={() => (
          <div className="task-contact-actions order-detail-contact-actions">
            <CopySoIdButton lang={lang} order={order} />
            {displayPhones.map((phoneValue, index) => (
              <a className="btn-light" href={buildCallUrl(phoneValue)} key={`${order.id}-call-${index}`}>
                {t.call}: {formatSaudiPhoneDisplay(phoneValue)}
              </a>
            ))}
            <a
              className="btn-light"
              href={buildWhatsAppUrl(order.whatsappPhone || order.phone, `${t.requestNumber}: ${getOrderPrimaryReference(order)}`)}
              target="_blank"
              rel="noreferrer"
            >
              {t.whatsapp}
            </a>
            {getOrderMapsLink(order) ? (
              <a className="btn-light" href={getOrderMapsLink(order)} target="_blank" rel="noreferrer">
                {t.map}
              </a>
            ) : null}
          </div>
        )}
        getOrderReference={(entry) => getOrderReferenceText(entry, lang)}
        labels={{
          ...t,
          preferred: t.preferredSlot,
          scheduled: t.scheduledSlot,
        }}
        lang={lang}
        order={order}
        serviceSubtext={priorityLabel(order.priority, lang)}
        trailingSections={
          <>
            {order.deliveryType && order.deliveryType !== 'none' ? (
              <div className="task-mini-panel attention-panel">
                <span>{t.deliveryType}</span>
                <strong>{deliveryLabel(order.deliveryType, lang)}</strong>
                <small>{t.deliveryEscalationHint}</small>
              </div>
            ) : null}

            {order.coordinationNote ? (
              <div className="task-mini-panel">
                <span>{t.coordination}</span>
                <strong>{order.coordinationNote}</strong>
              </div>
            ) : null}

            {order.customerAction && order.customerAction !== 'none' ? (
              <div className="task-mini-panel attention-panel">
                <span>{t.customerAction}</span>
                <strong>{customerActionLabel(order.customerAction, lang)}</strong>
                {order.rescheduleReason ? <small>{order.rescheduleReason}</small> : null}
                {order.cancellationReason ? <small>{order.cancellationReason}</small> : null}
              </div>
            ) : null}
          </>
        }
      />

      <div className="helper-actions task-action-row">
        {canManageStatuses && nextStatus && order.status !== 'pending' ? (
          <button
            className="btn-primary"
            type="button"
            disabled={updatingId === order.id}
            onClick={() => onAdvanceStatus(order)}
          >
            {updatingId === order.id ? '...' : t.nextStatus[nextStatus]}
          </button>
        ) : null}

        {showSchedule ? (
          <button className="btn-light" type="button" onClick={() => onOpenSchedule(order)}>
            {showAcceptAction ? t.acceptTask : t.operationsReschedule}
          </button>
        ) : null}

        {showRejectAction ? (
          <button className="btn-danger" type="button" disabled={updatingId === order.id} onClick={() => onCancelOrder(order)}>
            {showAcceptAction ? t.rejectTask : t.cancelOrder}
          </button>
        ) : null}

        {canManageStatuses && !isOrderClosedStatus(order.status) ? (
          <select
            className="input compact-input order-inline-select"
            disabled={updatingId === order.id}
            value={order.technicianId || ''}
            onChange={(event) => onAssignTechnician(order, event.target.value)}
          >
            <option value="">{t.assignTechnician}</option>
            {(technicians || []).map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.name}
              </option>
            ))}
          </select>
        ) : null}

        {showCustomerActions ? (
          <>
            <button className="btn-light" type="button" disabled={updatingId === order.id} onClick={() => onRequestReschedule(order)}>
              {t.requestReschedule}
            </button>
            <button className="btn-danger" type="button" disabled={updatingId === order.id} onClick={() => onCancelOrder(order)}>
              {t.cancelOrder}
            </button>
          </>
        ) : null}
      </div>

      {scheduleOpen && canManageStatuses ? (
        <div className="schedule-editor">
          <div className="grid-two">
            <div>
              <label htmlFor={`schedule-date-${order.id}`}>{t.preferredDate}</label>
              <input
                id={`schedule-date-${order.id}`}
                className="input"
                type="date"
                value={scheduleDraft?.scheduledDate || ''}
                onChange={(event) => updateScheduleDraft(order.id, 'scheduledDate', event.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`schedule-time-${order.id}`}>{t.preferredTime}</label>
              <input
                id={`schedule-time-${order.id}`}
                className="input"
                type="time"
                value={scheduleDraft?.scheduledTime || ''}
                onChange={(event) => updateScheduleDraft(order.id, 'scheduledTime', event.target.value)}
              />
            </div>
          </div>
          <div>
            <label htmlFor={`schedule-note-${order.id}`}>{t.coordinationNote}</label>
            <textarea
              id={`schedule-note-${order.id}`}
              className="input textarea"
              rows={3}
              value={scheduleDraft?.coordinationNote || ''}
              onChange={(event) => updateScheduleDraft(order.id, 'coordinationNote', event.target.value)}
            />
          </div>
          <button className="btn-primary" type="button" disabled={schedulingId === order.id} onClick={() => onSaveSchedule(order)}>
            {schedulingId === order.id ? t.scheduling : t.saveSchedule}
          </button>
        </div>
      ) : null}
    </>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { FiAlertTriangle, FiCalendar, FiCheckCircle, FiMapPin, FiTool, FiTrendingUp, FiUsers } from 'react-icons/fi';
import CopySoIdButton from '../components/CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../components/OrderDetailCoreSections';
import OrderMasterDetail from '../components/OrderMasterDetail';
import OrderBoardFilterBar from '../components/OrderBoardFilterBar';
import OrderInternalChatPanel from '../components/OrderInternalChatPanel';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { formatSaudiPhoneDisplay } from '../services/api';
import coreRepository from '../repositories/coreRepository';
import { canUserPrintTaskReports } from '../utils/workspaceAccess';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import {
  applyOrderBoardFilters,
  buildOrderFilterOptions,
  createOrderBoardFilters,
} from '../utils/orderBoardFilters';
import {
  buildDisplayStatusBuckets,
  exportOrdersReport,
  getOperationalDate,
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderExceedSLA,
  getOrderExternalStatus,
  getOrderSearchMetaLines,
  getOrderSoId,
  getOrderTaskDate,
  orderMatchesDailyTaskDate,
  nextDateString,
  orderMatchesDisplayStatus,
} from '../utils/internalOrders';
import { getTechnicianCoverageLabel, normalizeTechnicianCoverageKey } from '../utils/technicianCoverage';
import {
  createDefaultOrderDateRange,
  MAX_ORDER_DATE_RANGE_DAYS,
  validateOrderDateRange,
} from '../utils/orderDateRange';

const operationsRegions = [
  {
    key: 'east',
    ar: 'المنطقة الشرقية',
    en: 'Eastern region',
    cities: ['الدمام', 'الخبر', 'الظهران', 'القطيف', 'رأس تنورة', 'الجبيل', 'بقيق', 'الأحساء'],
  },
  { key: 'west', ar: 'المنطقة الغربية', en: 'Western region', cities: ['جدة', 'مكة', 'المدينة المنورة', 'الطائف', 'ينبع'] },
  { key: 'south', ar: 'المنطقة الجنوبية', en: 'Southern region', cities: ['جازان', 'أبو عريش'] },
  { key: 'central', ar: 'المنطقة الوسطى', en: 'Central region', cities: ['الرياض', 'القصيم'] },
];

const statusOrder = ['pending', 'scheduled', 'in_transit', 'completed', 'canceled'];

const isDateString = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '').trim());
const isMonthString = (value) => /^\d{4}-\d{2}$/.test(String(value || '').trim());

const shiftDateString = (value, amount) => {
  const source = isDateString(value) ? value : getOperationalDate();
  const date = new Date(`${source}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return date.toISOString().slice(0, 10);
};

const startOfWeekString = (value) => {
  const source = isDateString(value) ? value : getOperationalDate();
  const date = new Date(`${source}T12:00:00`);
  const diff = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - diff);
  return date.toISOString().slice(0, 10);
};

const endOfMonthString = (monthValue) => {
  const month = isMonthString(monthValue) ? monthValue : getOperationalDate().slice(0, 7);
  const date = new Date(`${month}-01T12:00:00`);
  date.setMonth(date.getMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
};

const getInitialScopeValue = (mode) => {
  const operationalDate = getOperationalDate();
  if (mode === 'weekly') {
    return startOfWeekString(operationalDate);
  }
  if (mode === 'monthly') {
    return operationalDate.slice(0, 7);
  }
  return operationalDate;
};

const getScopeMeta = (mode, scopeValue, scopeEndValue = '') => {
  if (mode === 'weekly') {
    const fallbackRange = createDefaultOrderDateRange(getOperationalDate());
    const startDate = isDateString(scopeValue) ? scopeValue : fallbackRange.from;
    const endDate = isDateString(scopeEndValue) ? scopeEndValue : shiftDateString(startDate, 6);
    return { inputType: 'date', startDate, endDate, exportLabel: `${startDate}-to-${endDate}` };
  }

  if (mode === 'monthly') {
    const monthValue = isMonthString(scopeValue) ? scopeValue : getOperationalDate().slice(0, 7);
    return { inputType: 'month', startDate: `${monthValue}-01`, endDate: endOfMonthString(monthValue), exportLabel: monthValue };
  }

  const dayValue = isDateString(scopeValue) ? scopeValue : getOperationalDate();
  return { inputType: 'date', startDate: dayValue, endDate: dayValue, exportLabel: dayValue };
};

const isWithinRange = (value, startDate, endDate) => {
  const normalized = String(value || '').slice(0, 10);
  return Boolean(normalized) && normalized >= startDate && normalized <= endDate;
};

const fetchOrdersForScope = async (scopeMeta) =>
  coreRepository.operations.listOrdersForDateRange({
    dateFrom: scopeMeta.startDate,
    dateTo: scopeMeta.endDate,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    pageSize: 200,
    maxPages: 50,
  });

const getRegionByCity = (city) => {
  const cityKey = normalizeTechnicianCoverageKey(city);
  return operationsRegions.find((region) =>
    region.key === cityKey || region.cities.some((item) => normalizeTechnicianCoverageKey(item) === cityKey)
  ) || null;
};

const getOrderRegionKey = (order) => getRegionByCity(order.city)?.key || 'other';

const compareOrdersByRegion = (left, right) => {
  const leftRegionIndex = operationsRegions.findIndex((region) => region.key === getOrderRegionKey(left));
  const rightRegionIndex = operationsRegions.findIndex((region) => region.key === getOrderRegionKey(right));
  const regionDiff = (leftRegionIndex === -1 ? 99 : leftRegionIndex) - (rightRegionIndex === -1 ? 99 : rightRegionIndex);
  if (regionDiff !== 0) {
    return regionDiff;
  }

  const leftRegion = getRegionByCity(left.city);
  const rightRegion = getRegionByCity(right.city);
  const leftCityIndex = leftRegion ? leftRegion.cities.indexOf(left.city) : -1;
  const rightCityIndex = rightRegion ? rightRegion.cities.indexOf(right.city) : -1;
  const cityDiff = (leftCityIndex === -1 ? 99 : leftCityIndex) - (rightCityIndex === -1 ? 99 : rightCityIndex);
  if (cityDiff !== 0) {
    return cityDiff;
  }

  return `${right.updatedAt || right.createdAt || ''}`.localeCompare(`${left.updatedAt || left.createdAt || ''}`);
};

const compareOrdersByStatusThenRegion = (left, right) => {
  const statusDiff = statusOrder.indexOf(left.status) - statusOrder.indexOf(right.status);
  if (statusDiff !== 0) {
    return statusDiff;
  }
  return compareOrdersByRegion(left, right);
};

const compareOrdersByLatest = (left, right) => `${right.updatedAt || right.createdAt || ''}`.localeCompare(`${left.updatedAt || left.createdAt || ''}`);
const compareOrdersByCustomer = (left, right) => `${left.customerName || ''}`.localeCompare(`${right.customerName || ''}`, 'ar');
const getTechnicianCardSortLabel = (technician = {}, lang = 'ar') =>
  `${String(technician?.name || '').trim()} ${getTechnicianCoverageLabel(technician?.zone || technician?.region, lang)}`.trim();

const compareOrdersByTechnician = (left, right, technicianLookup = new Map(), lang = 'ar') => {
  const leftTechnician = technicianLookup.get(String(left?.technicianId || '').trim());
  const rightTechnician = technicianLookup.get(String(right?.technicianId || '').trim());
  const leftLabel = leftTechnician
    ? getTechnicianCardSortLabel(leftTechnician, lang)
    : lang === 'ar'
      ? 'غير معين'
      : 'Unassigned';
  const rightLabel = rightTechnician
    ? getTechnicianCardSortLabel(rightTechnician, lang)
    : lang === 'ar'
      ? 'غير معين'
      : 'Unassigned';
  const technicianDiff = leftLabel.localeCompare(rightLabel, 'ar');
  if (technicianDiff !== 0) {
    return technicianDiff;
  }
  return compareOrdersByRegion(left, right);
};

const getFilteredSummary = (orders, lang) => ({
  total: orders.length,
  buckets: buildDisplayStatusBuckets(orders, lang),
});

const getPlannerOrderReference = (order) => getOrderSoId(order) || '—';

const copy = {
  en: {
    modes: {
      daily: {
        eyebrow: 'Daily tasks',
        title: 'Daily task board',
        subtitle: 'Pick one operational date at a time and work through that day only.',
        scopeLabel: 'Task date',
      },
      weekly: {
        eyebrow: 'All orders',
        title: 'All orders',
        subtitle: 'Filter the complete order list by an approved date range and operational criteria.',
        scopeLabel: 'From date',
      },
      monthly: {
        eyebrow: 'Capacity and readiness',
        title: 'Capacity & Readiness Planner',
        subtitle: 'A forward-looking view for team capacity, scheduling gaps, city pressure, and early operational decisions.',
        scopeLabel: 'Month',
      },
    },
    loading: 'Loading tasks...',
    dashboard: 'Back to dashboard',
    exportPdf: 'Export PDF',
    exportExcel: 'Export Excel',
    print: 'Print page',
    tabs: {
      daily: 'Daily',
      weekly: 'All orders',
      monthly: 'Readiness',
    },
    regionsTitle: 'Technicians',
    regionsHint: 'Filter the period by technician, then review each technician coverage and current workload.',
    allRegions: 'All technicians',
    unassignedTechnician: 'Unassigned',
    technicianAvailability: 'Availability',
    technicianCoverage: 'Coverage',
    technicianCurrentTasks: 'Current tasks',
    technicianTaskSummary: 'Technician summary',
    technicianContact: 'Contact',
    noTechnicianTasks: 'No current tasks for this technician in the selected period.',
    sortBy: 'Sort by',
    statusFilter: 'Status',
    sortOptions: {
      region: 'Technician and city',
      status: 'Status flow',
      latest: 'Latest update',
      customer: 'Customer name',
    },
    statusOptions: {
      all: 'All statuses',
      pending: 'Pending',
      scheduled: 'Scheduled',
      in_transit: 'In transit',
      completed: 'Completed',
      canceled: 'Canceled',
    },
    summary: {
      total: 'Total tasks',
      pending: 'Pending',
      scheduled: 'Scheduled',
      inTransit: 'In transit',
      completed: 'Completed',
    },
    compactList: {
      search: 'Search orders',
      searchPlaceholder: 'Search by SO ID, phone, customer, or city',
      orderId: 'Order ID',
      status: 'Status',
      customer: 'Customer',
      actions: 'Status',
      drawerTitle: 'Order details',
      close: 'Close',
      results: (shown, total) => `${shown} of ${total} orders`,
      emptySearch: 'No orders match this search.',
      pagination: 'Order pages',
      previous: 'Previous',
      next: 'Next',
      page: (current, total) => `Page ${current} of ${total}`,
    },
    quickStatus: {
      placeholder: 'Change status',
      scheduled: 'Rescheduled',
      canceled: 'Canceled',
      completed: 'Completed',
      loading: 'Updating...',
      confirm: (label, customer) => `Change ${customer || 'this order'} to ${label}?`,
      success: {
        scheduled: 'Order marked as rescheduled.',
        canceled: 'Order marked as canceled.',
        completed: 'Order marked as completed.',
      },
    },
    empty: 'No tasks match this view yet.',
    requestNumber: 'Request number',
    preferred: 'Preferred slot',
    scheduled: 'Scheduled slot',
    call: 'Call',
    whatsapp: 'WhatsApp',
    map: 'Map',
    notes: 'Notes',
    deviceCount: 'Devices',
    devicesTitle: 'Devices in this order',
    contactCustomer: 'Called customer',
    assignTechnician: 'Assign technician',
    contactPrompt: 'Write the call note for the customer',
    weeklyCommandTitle: 'Order range overview',
    weeklyCommandHint: 'Review workload, assignment gaps, and SLA risk across the approved date range.',
    weeklyRange: 'Selected range',
    weeklyOpenTasks: 'Open orders',
    weeklyWorkload: 'Devices in range',
    weeklyUnassigned: 'Needs assignment',
    weeklySlaRisk: 'SLA risk',
    weeklyDayDistribution: 'Busiest days',
    weeklyTechnicianLoad: 'Technician load',
    weeklyNoTechnicianLoad: 'No assigned technician load is available for this range.',
    rangeFrom: 'From date',
    rangeTo: 'To date',
    applyRange: 'Apply range',
    rangeInvalid: 'Select a valid start and end date.',
    rangeReversed: 'The end date must be on or after the start date.',
    rangeTooLong: `Choose a range of ${MAX_ORDER_DATE_RANGE_DAYS} days or less.`,
    readinessTitle: 'Capacity & Readiness Planner',
    readinessHint: 'Anticipate pressure, assignment gaps, and scheduling risks before they affect field execution.',
    readinessOpenTasks: 'Open tasks',
    readinessDevices: 'Expected devices',
    readinessAssignment: 'Assignment readiness',
    readinessScheduling: 'Scheduling readiness',
    readinessPressureDays: 'High-pressure days',
    readinessCityPressure: 'City pressure',
    readinessTechnicianCapacity: 'Technician capacity',
    readinessDecisions: 'Orders requiring an early decision',
    readinessDecisionsHint: 'Resolve these orders early using SO ID as the operational reference.',
    readinessNoDecisions: 'No early decisions are required for the selected month.',
    readinessNoData: 'No future workload is available for this month.',
    readinessNoPressure: 'No high-pressure days are expected for the selected month.',
    readinessUnassigned: 'Needs assignment',
    readinessUnscheduled: 'Missing schedule',
    readinessSlaRisk: 'SLA risk',
    readinessUrgent: 'Urgent priority',
    readinessOrders: 'orders',
    readinessDevicesLabel: 'devices',
  },
  ar: {
    modes: {
      daily: {
        eyebrow: 'مهام اليوم',
        title: 'صفحة مهام اليوم',
        subtitle: 'اختر تاريخًا واحدًا فقط واعمل على مهام ذلك اليوم.',
        scopeLabel: 'تاريخ المهام',
      },
      weekly: {
        eyebrow: 'جميع الطلبات',
        title: 'جميع الطلبات',
        subtitle: 'فلترة كاملة للطلبات حسب فترة زمنية معتمدة والمعايير التشغيلية.',
        scopeLabel: 'من تاريخ',
      },
      monthly: {
        eyebrow: 'الطاقة والجاهزية',
        title: 'Capacity & Readiness Planner',
        subtitle: 'رؤية استباقية لطاقة الفرق وفجوات الجدولة وضغط المدن والقرارات التشغيلية المبكرة.',
        scopeLabel: 'الشهر',
      },
    },
    loading: 'جارٍ تحميل المهام...',
    dashboard: 'العودة إلى اللوحة',
    exportPdf: 'تصدير PDF',
    exportExcel: 'تصدير إكسل',
    print: 'طباعة الصفحة',
    tabs: {
      daily: 'مهام اليوم',
      weekly: 'جميع الطلبات',
      monthly: 'الجاهزية',
    },
    regionsTitle: 'الفنيون',
    regionsHint: 'قم بفرز الفترة حسب الفني، ثم راجع تغطية كل فني وحمله الحالي داخل كل مربع.',
    allRegions: 'كل الفنيين',
    unassignedTechnician: 'غير معيّن',
    technicianAvailability: 'الحالة',
    technicianCoverage: 'التغطية',
    technicianCurrentTasks: 'المهام الحالية',
    technicianTaskSummary: 'ملخص الفني',
    technicianContact: 'التواصل',
    noTechnicianTasks: 'لا توجد مهام حالية لهذا الفني داخل الفترة المحددة.',
    sortBy: 'الفرز حسب',
    statusFilter: 'الحالة',
    sortOptions: {
      region: 'الفني والمدينة',
      status: 'تسلسل الحالة',
      latest: 'آخر تحديث',
      customer: 'اسم العميل',
    },
    statusOptions: {
      all: 'كل الحالات',
      pending: 'طلب جديد',
      scheduled: 'تمت الجدولة',
      in_transit: 'في الطريق',
      completed: 'مكتمل',
      canceled: 'ملغي',
    },
    summary: {
      total: 'إجمالي المهام',
      pending: 'طلبات جديدة',
      scheduled: 'تمت الجدولة',
      inTransit: 'في الطريق',
      completed: 'مكتملة',
    },
    compactList: {
      search: 'بحث الطلبات',
      searchPlaceholder: 'ابحث بـ SO ID أو الجوال أو اسم العميل أو المدينة',
      orderId: 'رقم الطلب',
      status: 'الحالة',
      customer: 'العميل',
      actions: 'تغيير الحالة',
      drawerTitle: 'تفاصيل الطلب',
      close: 'إغلاق',
      results: (shown, total) => `${shown} من أصل ${total} طلب`,
      emptySearch: 'لا توجد طلبات مطابقة لهذا البحث.',
      pagination: 'صفحات الطلبات',
      previous: 'السابق',
      next: 'التالي',
      page: (current, total) => `صفحة ${current} من ${total}`,
    },
    quickStatus: {
      placeholder: 'تغيير الحالة',
      scheduled: 'إعادة جدولة',
      canceled: 'ملغي',
      completed: 'مكتمل',
      loading: 'جارٍ التحديث...',
      confirm: (label, customer) => `تغيير حالة ${customer || 'الطلب'} إلى ${label}؟`,
      success: {
        scheduled: 'تم تحويل الطلب إلى إعادة جدولة.',
        canceled: 'تم تعليم الطلب كملغي.',
        completed: 'تم تعليم الطلب كمكتمل.',
      },
    },
    empty: 'لا توجد مهام مطابقة لهذه الفترة حالياً.',
    requestNumber: 'رقم الطلب',
    preferred: 'الموعد المفضل',
    scheduled: 'الموعد المنسق',
    call: 'اتصال',
    whatsapp: 'واتساب',
    map: 'الموقع',
    notes: 'الملاحظات',
    deviceCount: 'عدد الأجهزة',
    devicesTitle: 'أجهزة هذا الطلب',
    contactCustomer: 'تم التواصل مع العميل',
    assignTechnician: 'إسناد لفني',
    contactPrompt: 'اكتب ملاحظة الاتصال مع العميل',
    weeklyCommandTitle: 'ملخص نطاق الطلبات',
    weeklyCommandHint: 'راجع حجم العمل وفجوات الإسناد ومخاطر SLA خلال الفترة المعتمدة.',
    weeklyRange: 'الفترة المحددة',
    weeklyOpenTasks: 'الطلبات المفتوحة',
    weeklyWorkload: 'الأجهزة خلال الفترة',
    weeklyUnassigned: 'بحاجة إسناد',
    weeklySlaRisk: 'مخاطر SLA',
    weeklyDayDistribution: 'أكثر الأيام ازدحاماً',
    weeklyTechnicianLoad: 'حمل الفنيين',
    weeklyNoTechnicianLoad: 'لا يوجد حمل مسند للفنيين خلال هذه الفترة.',
    rangeFrom: 'من تاريخ',
    rangeTo: 'إلى تاريخ',
    applyRange: 'تطبيق الفترة',
    rangeInvalid: 'حدد تاريخي بداية ونهاية صحيحين.',
    rangeReversed: 'يجب أن يكون تاريخ النهاية مساوياً أو بعد تاريخ البداية.',
    rangeTooLong: `اختر فترة لا تتجاوز ${MAX_ORDER_DATE_RANGE_DAYS} يوماً.`,
    readinessTitle: 'Capacity & Readiness Planner',
    readinessHint: 'استبق ضغط التنفيذ وفجوات الإسناد والجدولة قبل أن تؤثر على العمل الميداني.',
    readinessOpenTasks: 'المهام المفتوحة',
    readinessDevices: 'الأجهزة المتوقعة',
    readinessAssignment: 'جاهزية الإسناد',
    readinessScheduling: 'جاهزية الجدولة',
    readinessPressureDays: 'أيام الضغط المرتفع',
    readinessCityPressure: 'ضغط المدن',
    readinessTechnicianCapacity: 'طاقة الفنيين',
    readinessDecisions: 'طلبات تحتاج قرارًا مبكرًا',
    readinessDecisionsHint: 'عالج هذه الطلبات مبكرًا باستخدام SO ID كمرجع تشغيلي.',
    readinessNoDecisions: 'لا توجد قرارات مبكرة مطلوبة للشهر المحدد.',
    readinessNoData: 'لا يوجد حمل مستقبلي متاح لهذا الشهر.',
    readinessNoPressure: 'لا توجد أيام ضغط مرتفع متوقعة للشهر المحدد.',
    readinessUnassigned: 'بحاجة إسناد',
    readinessUnscheduled: 'بلا موعد منسق',
    readinessSlaRisk: 'مخاطر SLA',
    readinessUrgent: 'أولوية عاجلة',
    readinessOrders: 'طلبات',
    readinessDevicesLabel: 'أجهزة',
  },
};

const getInitialDailyScopeValue = (searchParams) => {
  const urlDate = searchParams?.get?.('date');
  if (isDateString(urlDate)) {
    return urlDate;
  }
  return getOperationalDate();
};

const getInitialWeeklyScope = (searchParams) => {
  const from = searchParams?.get?.('from');
  const to = searchParams?.get?.('to');
  if (validateOrderDateRange(from, to).valid) {
    return { from, to };
  }
  return createDefaultOrderDateRange(getOperationalDate());
};

export function InternalTaskPlanner({ mode = 'daily' }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const [searchParams, setSearchParams] = useSearchParams();
  const t = copy[lang] || copy.en;
  const modeCopy = t.modes[mode] || t.modes.daily;
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const canPrintReports = canUserPrintTaskReports(user);
  const initialSearchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const [scopeValue, setScopeValue] = useState(() =>
    mode === 'daily'
      ? getInitialDailyScopeValue(initialSearchParams)
      : mode === 'weekly'
        ? getInitialWeeklyScope(initialSearchParams).from
        : getInitialScopeValue(mode)
  );
  const [scopeEndValue, setScopeEndValue] = useState(() =>
    mode === 'weekly' ? getInitialWeeklyScope(initialSearchParams).to : ''
  );
  const [draftScopeValue, setDraftScopeValue] = useState(scopeValue);
  const [draftScopeEndValue, setDraftScopeEndValue] = useState(scopeEndValue);
  const [selectedTechnician, setSelectedTechnician] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [selectedTaskDate, setSelectedTaskDate] = useState('all');
  const [selectedFocus, setSelectedFocus] = useState('all');
  const [boardFilters, setBoardFilters] = useState(() => createOrderBoardFilters());
  const [sortKey, setSortKey] = useState('region');
  const [orders, setOrders] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exportingFormat, setExportingFormat] = useState('');
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [statusDrafts, setStatusDrafts] = useState({});
  const isTechnicianWorkspace = ['admin', 'operations_manager'].includes(user?.role);
  const resultsSectionRef = useRef(null);
  const loadRequestRef = useRef(0);
  const scopeMeta = useMemo(() => getScopeMeta(mode, scopeValue, scopeEndValue), [mode, scopeEndValue, scopeValue]);

  const applyScopeValue = (nextValue) => {
    setScopeValue(nextValue);
    setDraftScopeValue(nextValue);
  };

  useEffect(() => {
    setDraftScopeValue(scopeValue);
    setDraftScopeEndValue(scopeEndValue);
  }, [scopeEndValue, scopeValue]);

  useEffect(() => {
    if (mode === 'weekly') {
      return undefined;
    }
    const valid = mode === 'monthly' ? isMonthString(draftScopeValue) : isDateString(draftScopeValue);
    if (!valid || draftScopeValue === scopeValue) {
      return undefined;
    }

    const timerId = window.setTimeout(() => {
      setScopeValue(draftScopeValue);
    }, 350);
    return () => window.clearTimeout(timerId);
  }, [draftScopeValue, mode, scopeValue]);

  useEffect(() => {
    if (mode === 'weekly') {
      const urlFrom = searchParams.get('from');
      const urlTo = searchParams.get('to');
      if (validateOrderDateRange(urlFrom, urlTo).valid && (urlFrom !== scopeValue || urlTo !== scopeEndValue)) {
        setScopeValue(urlFrom);
        setScopeEndValue(urlTo);
      }
      return;
    }
    if (mode !== 'daily') {
      return;
    }
    const urlDate = searchParams.get('date');
    if (isDateString(urlDate) && urlDate !== scopeValue) {
      applyScopeValue(urlDate);
    }
  }, [mode, scopeEndValue, scopeValue, searchParams]);

  useEffect(() => {
    if (mode === 'weekly') {
      if (!validateOrderDateRange(scopeValue, scopeEndValue).valid) {
        return;
      }
      if (searchParams.get('from') !== scopeValue || searchParams.get('to') !== scopeEndValue) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('date');
        nextParams.set('from', scopeValue);
        nextParams.set('to', scopeEndValue);
        setSearchParams(nextParams, { replace: true });
      }
      return;
    }
    if (mode !== 'daily' || !isDateString(scopeValue)) {
      return;
    }
    if (searchParams.get('date') !== scopeValue) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('date', scopeValue);
      setSearchParams(nextParams, { replace: true });
    }
  }, [mode, scopeEndValue, scopeValue, searchParams, setSearchParams]);

  useEffect(() => {
    setSelectedTaskDate('all');
    setSelectedFocus('all');
    setSelectedStatus('all');
    setBoardFilters(createOrderBoardFilters());
  }, [scopeMeta.startDate, scopeMeta.endDate]);

  useEffect(() => {
    const load = async (silent = false) => {
      const requestId = loadRequestRef.current + 1;
      loadRequestRef.current = requestId;
      try {
        if (!silent) {
          setLoading(true);
        }
        const [dashboardResponse, scopedOrders] = await Promise.all([
          coreRepository.operations.getDashboard({ includeOrders: false }),
          fetchOrdersForScope(scopeMeta),
        ]);
        if (requestId !== loadRequestRef.current) {
          return;
        }
        setOrders(scopedOrders);
        setTechnicians(dashboardResponse?.technicians || []);
      } catch (error) {
        if (!silent && requestId === loadRequestRef.current) {
          toast.error(error?.response?.data?.message || error.message || 'Unable to load tasks');
        }
      } finally {
        if (!silent && requestId === loadRequestRef.current) {
          setLoading(false);
        }
      }
    };

    const onSystemUpdated = () => load(true);
    const onDateUpdated = (event) => {
      const operationalDate = String(event?.detail?.date || getOperationalDate()).slice(0, 10);
      if (mode === 'daily') {
        applyScopeValue(operationalDate);
      } else if (mode === 'weekly') {
        const nextRange = createDefaultOrderDateRange(operationalDate);
        setScopeValue(nextRange.from);
        setScopeEndValue(nextRange.to);
        setDraftScopeValue(nextRange.from);
        setDraftScopeEndValue(nextRange.to);
      } else {
        applyScopeValue(operationalDate.slice(0, 7));
      }
    };

    load();
    window.addEventListener('operations-updated', onSystemUpdated);
    window.addEventListener('operations-date-updated', onDateUpdated);

    return () => {
      loadRequestRef.current += 1;
      window.removeEventListener('operations-updated', onSystemUpdated);
      window.removeEventListener('operations-date-updated', onDateUpdated);
    };
  }, [mode, scopeMeta]);
  const rangeOrders = useMemo(
    () =>
      orders.filter((order) =>
        mode === 'daily'
          ? orderMatchesDailyTaskDate(order, scopeMeta.startDate)
          : isWithinRange(
              getOrderTaskDate(order),
              mode === 'monthly' && scopeMeta.startDate < nextDateString(getOperationalDate())
                ? nextDateString(getOperationalDate())
                : scopeMeta.startDate,
              scopeMeta.endDate
            )
      ),
    [mode, orders, scopeMeta.endDate, scopeMeta.startDate]
  );

  const technicianLookup = useMemo(
    () => new Map((technicians || []).map((technician) => [String(technician.id), technician])),
    [technicians]
  );
  const regionCards = useMemo(
    () =>
      [
        ...operationsRegions.map((region) => ({
          ...region,
          orderCount: rangeOrders.filter((order) => getOrderRegionKey(order) === region.key).length,
        })),
        {
          key: 'other',
          ar: 'غير مصنف',
          en: 'Unmapped',
          orderCount: rangeOrders.filter((order) => getOrderRegionKey(order) === 'other').length,
        },
      ].filter((region) => region.orderCount > 0),
    [rangeOrders]
  );
  const technicianCards = useMemo(() => {
    const cards = (technicians || []).map((technician) => {
      const scopedOrders = rangeOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
      return {
        ...technician,
        orderCount: scopedOrders.length,
        devicesCount: scopedOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
        activeTaskRefs: scopedOrders.slice(0, 6).map((order) => getPlannerOrderReference(order)).filter((reference) => reference !== '—'),
      };
    });

    return cards.sort(
      (left, right) =>
        right.orderCount - left.orderCount ||
        right.devicesCount - left.devicesCount ||
        getTechnicianCardSortLabel(left, lang).localeCompare(getTechnicianCardSortLabel(right, lang), 'ar')
    );
  }, [lang, rangeOrders, technicians]);

  const technicianScopedOrders = useMemo(() => {
    if (selectedTechnician === 'all') {
      return rangeOrders;
    }
    if (isTechnicianWorkspace && selectedTechnician === 'unassigned') {
      return rangeOrders.filter((order) => !String(order.technicianId || '').trim());
    }
    if (isTechnicianWorkspace) {
      return rangeOrders.filter((order) => String(order.technicianId || '') === String(selectedTechnician));
    }
    return rangeOrders.filter((order) => getOrderRegionKey(order) === selectedTechnician);
  }, [isTechnicianWorkspace, rangeOrders, selectedTechnician]);
  const dateScopedOrders = useMemo(
    () =>
      selectedTaskDate === 'all'
        ? technicianScopedOrders
        : technicianScopedOrders.filter((order) => getOrderTaskDate(order) === selectedTaskDate),
    [selectedTaskDate, technicianScopedOrders]
  );
  const focusScopedOrders = useMemo(
    () => (selectedFocus === 'sla-risk' ? dateScopedOrders.filter((order) => getOrderExceedSLA(order) === 'Yes') : dateScopedOrders),
    [dateScopedOrders, selectedFocus]
  );
  const filterOptions = useMemo(() => buildOrderFilterOptions(rangeOrders, boardFilters), [boardFilters, rangeOrders]);
  const boardScopedOrders = useMemo(
    () =>
      applyOrderBoardFilters(focusScopedOrders, boardFilters, {
        operationalDate: scopeMeta.startDate,
        tomorrowDate: scopeMeta.endDate,
      }),
    [boardFilters, focusScopedOrders, scopeMeta.endDate, scopeMeta.startDate]
  );
  const displayStatusOptions = useMemo(() => buildDisplayStatusBuckets(boardScopedOrders, lang), [boardScopedOrders, lang]);

  useEffect(() => {
    if (selectedStatus !== 'all' && !displayStatusOptions.some((item) => item.key === selectedStatus)) {
      setSelectedStatus('all');
    }
  }, [displayStatusOptions, selectedStatus]);

  const filteredOrders = useMemo(() => {
    const statusScoped =
      selectedStatus === 'all' ? boardScopedOrders : boardScopedOrders.filter((order) => orderMatchesDisplayStatus(order, selectedStatus, lang));
    const sorted = statusScoped.slice();
    if (sortKey === 'status') {
      sorted.sort(compareOrdersByStatusThenRegion);
    } else if (sortKey === 'latest') {
      sorted.sort(compareOrdersByLatest);
    } else if (sortKey === 'customer') {
      sorted.sort(compareOrdersByCustomer);
    } else if (isTechnicianWorkspace) {
      sorted.sort((left, right) => compareOrdersByTechnician(left, right, technicianLookup, lang));
    } else {
      sorted.sort(compareOrdersByRegion);
    }
    return sorted;
  }, [boardScopedOrders, isTechnicianWorkspace, lang, selectedStatus, sortKey, technicianLookup]);

  const updateBoardFilter = (key, value) => {
    setBoardFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'city' && value !== current.city) {
        next.district = 'all';
      }
      return next;
    });
  };

  const applyDraftDateRange = () => {
    const validation = validateOrderDateRange(draftScopeValue, draftScopeEndValue);
    if (!validation.valid) {
      const message =
        validation.reason === 'reversed'
          ? t.rangeReversed
          : validation.reason === 'too_long'
            ? t.rangeTooLong
            : t.rangeInvalid;
      toast.error(message);
      return;
    }
    setScopeValue(draftScopeValue);
    setScopeEndValue(draftScopeEndValue);
  };

  const summary = useMemo(() => getFilteredSummary(boardScopedOrders, lang), [boardScopedOrders, lang]);
  const visibleSummaryBuckets = useMemo(() => summary.buckets, [summary.buckets]);
  const weeklyCommand = useMemo(() => {
    const isClosed = (order) =>
      [order.status, getOrderExternalStatus(order)].some((status) =>
        ['completed', 'canceled', 'cancelled', 'returned'].includes(String(status || '').trim().toLowerCase())
      );
    const activeOrders = rangeOrders.filter((order) => !isClosed(order));
    const dayDistribution = Array.from(
      rangeOrders.reduce((result, order) => {
        const date = getOrderTaskDate(order);
        if (date) result.set(date, (result.get(date) || 0) + 1);
        return result;
      }, new Map())
    )
      .map(([date, count]) => ({ date, count }))
      .sort((left, right) => right.count - left.count || left.date.localeCompare(right.date))
      .slice(0, 7);
    const technicianLoad = Array.from(
      activeOrders.reduce((result, order) => {
        const label = order.technicianName || t.unassignedTechnician;
        result.set(label, (result.get(label) || 0) + 1);
        return result;
      }, new Map())
    )
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 6);

    return {
      active: activeOrders.length,
      devices: rangeOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
      unassigned: activeOrders.filter((order) => !String(order.technicianId || '').trim()).length,
      slaRisk: activeOrders.filter((order) => getOrderExceedSLA(order) === 'Yes').length,
      dayDistribution,
      technicianLoad,
    };
  }, [rangeOrders, t.unassignedTechnician]);
  const readinessPlanner = useMemo(() => {
    const isClosed = (order) =>
      [order.status, getOrderExternalStatus(order)].some((status) =>
        ['completed', 'canceled', 'cancelled', 'returned'].includes(String(status || '').trim().toLowerCase())
      );
    const activeOrders = rangeOrders.filter((order) => !isClosed(order));
    const assignedOrders = activeOrders.filter((order) => String(order.technicianId || '').trim());
    const scheduledOrders = activeOrders.filter((order) => String(order.scheduledDate || '').trim());
    const aggregate = (items, getLabel) =>
      Array.from(
        items.reduce((result, order) => {
          const label = String(getLabel(order) || '').trim();
          if (!label) return result;
          const current = result.get(label) || { name: label, orders: 0, devices: 0 };
          current.orders += 1;
          current.devices += getOrderDeviceCount(order);
          result.set(label, current);
          return result;
        }, new Map())
      ).sort((left, right) => right.orders - left.orders || right.devices - left.devices);
    const pressureDays = aggregate(activeOrders, getOrderTaskDate)
      .filter((item) => item.orders >= 5 || item.devices >= 15)
      .slice(0, 8);
    const cityPressure = aggregate(activeOrders, (order) => order.city).slice(0, 8);
    const technicianCapacity = aggregate(assignedOrders, (order) => order.technicianName || t.unassignedTechnician).slice(0, 8);
    const decisions = activeOrders
      .map((order) => {
        const reasons = [
          !order.technicianId ? t.readinessUnassigned : '',
          !String(order.scheduledDate || '').trim() ? t.readinessUnscheduled : '',
          getOrderExceedSLA(order) === 'Yes' ? t.readinessSlaRisk : '',
          String(order.priority || '').trim() === 'urgent' ? t.readinessUrgent : '',
        ].filter(Boolean);
        return { order, reasons };
      })
      .filter((item) => item.reasons.length)
      .sort((left, right) => right.reasons.length - left.reasons.length)
      .slice(0, 12);

    return {
      active: activeOrders.length,
      assignmentReadiness: activeOrders.length ? Math.round((assignedOrders.length / activeOrders.length) * 100) : 100,
      cityPressure,
      decisions,
      devices: activeOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
      pressureDays,
      schedulingReadiness: activeOrders.length ? Math.round((scheduledOrders.length / activeOrders.length) * 100) : 100,
      technicianCapacity,
    };
  }, [rangeOrders, t.readinessSlaRisk, t.readinessUnassigned, t.readinessUnscheduled, t.readinessUrgent, t.unassignedTechnician]);
  const selectedTechnicianRecord = useMemo(
    () => technicianCards.find((item) => String(item.id) === String(selectedTechnician)) || null,
    [selectedTechnician, technicianCards]
  );
  const selectedRegionRecord = useMemo(
    () => regionCards.find((item) => String(item.key) === String(selectedTechnician)) || null,
    [regionCards, selectedTechnician]
  );
  const sortOptions = useMemo(
    () => ({
      ...t.sortOptions,
      region: isTechnicianWorkspace
        ? t.sortOptions.region
        : lang === 'ar'
          ? 'المنطقة والمدينة'
          : 'Region and city',
    }),
    [isTechnicianWorkspace, lang, t.sortOptions]
  );

  const scrollToResults = () => {
    resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSummaryCardClick = (statusKey = 'all') => {
    setSelectedFocus('all');
    setSelectedStatus(statusKey);
    scrollToResults();
  };

  const handleRegionCardClick = (regionKey = 'all') => {
    setSelectedFocus('all');
    setSelectedTechnician(regionKey);
    scrollToResults();
  };

  const handleWeeklySummaryClick = (target = 'all') => {
    if (target === 'unassigned') {
      setSelectedTechnician('unassigned');
      setSelectedStatus('all');
      setSelectedFocus('all');
    } else if (target === 'sla-risk') {
      setSelectedStatus('all');
      setSelectedFocus('sla-risk');
      setSortKey('status');
    } else {
      setSelectedTechnician('all');
      setSelectedStatus('all');
      setSelectedFocus('all');
    }
    setSelectedTaskDate('all');
    scrollToResults();
  };

  const handleWeeklyDayClick = (date) => {
    setSelectedTaskDate(date);
    setSelectedFocus('all');
    setSelectedStatus('all');
    scrollToResults();
  };

  const exportReport = async (format) => {
    try {
      setExportingFormat(format);
      await exportOrdersReport({
        orders: filteredOrders,
        lang,
        scopeLabel: `${mode}-tasks`,
        fileDate: scopeMeta.exportLabel,
        format,
      });
      toast.success(lang === 'ar' ? 'تم تصدير التقرير بنجاح.' : 'Report exported successfully.');
    } catch (error) {
      toast.error(error?.message || (lang === 'ar' ? 'تعذر تصدير التقرير.' : 'Unable to export report.'));
    } finally {
      setExportingFormat('');
    }
  };

  const printPage = () => {
    window.print();
  };

  const handleManagerQuickStatus = async (order, nextStatus) => {
    if (!nextStatus) {
      return;
    }

    const nextLabel = t.quickStatus[nextStatus] || nextStatus;
    const shouldProceed = window.confirm(t.quickStatus.confirm(nextLabel, order.customerName));
    if (!shouldProceed) {
      setStatusDrafts((current) => ({
        ...current,
        [order.id]: '',
      }));
      return;
    }

    try {
      setUpdatingOrderId(String(order.id));
      const data = await coreRepository.orders.update(order.id, { status: nextStatus });
      const updatedOrder = data?.order;
      setOrders((current) =>
        current.map((item) =>
          String(item.id) === String(order.id)
            ? updatedOrder || {
              ...item,
              status: nextStatus,
              updatedAt: new Date().toISOString(),
            }
            : item
        )
      );
      toast.success(t.quickStatus.success[nextStatus] || nextLabel);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || nextLabel);
    } finally {
      setUpdatingOrderId('');
      setStatusDrafts((current) => ({
        ...current,
        [order.id]: '',
      }));
    }
  };

  const handleAssignTechnician = async (order, technicianId) => {
    try {
      setUpdatingOrderId(String(order.id));
      const data = await coreRepository.orders.update(order.id, {
        technicianId: technicianId || null,
      });
      const updatedOrder = data?.order;
      if (updatedOrder) {
        setOrders((current) => current.map((item) => (String(item.id) === String(order.id) ? updatedOrder : item)));
      }
      toast.success(lang === 'ar' ? 'تم تحديث الإسناد.' : 'Assignment updated.');
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.assignTechnician);
    } finally {
      setUpdatingOrderId('');
    }
  };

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
    <section className="page-shell daily-tasks-page" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="section-heading print-area-header">
        <p className="eyebrow">{modeCopy.eyebrow}</p>
        <h1>{modeCopy.title}</h1>
        <p className="section-subtitle">{modeCopy.subtitle}</p>
      </div>

      <div className="dashboard-toolbar-links print-hidden">
        <Link className="btn-light" to={workspaceBasePath}>
          {t.dashboard}
        </Link>
        {canPrintReports ? (
          <>
            <button className="btn-secondary" type="button" onClick={printPage}>
              {t.print}
            </button>
            <button className="btn-primary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportReport('pdf')}>
              {exportingFormat === 'pdf' ? '...' : t.exportPdf}
            </button>
            <button className="btn-secondary" disabled={Boolean(exportingFormat)} type="button" onClick={() => exportReport('excel')}>
              {exportingFormat === 'excel' ? '...' : t.exportExcel}
            </button>
          </>
        ) : (
          <span className="user-chip">{lang === 'ar' ? 'الطباعة محصورة بالحساب المعتمد' : 'Printing is limited to the approved account'}</span>
        )}
      </div>

      <div className="planning-tabs print-hidden">
        <NavLink className={({ isActive }) => (isActive ? 'active' : '')} to={`${workspaceBasePath}/daily`}>
          {t.tabs.daily}
        </NavLink>
        <NavLink className={({ isActive }) => (isActive ? 'active' : '')} to={`${workspaceBasePath}/weekly`}>
          {t.tabs.weekly}
        </NavLink>
      </div>

      {mode === 'weekly' ? (
        <section className="panel weekly-command-panel print-hidden">
          <div className="weekly-command-head">
            <div>
              <p className="eyebrow">{modeCopy.eyebrow}</p>
              <h2>{t.weeklyCommandTitle}</h2>
              <p>{t.weeklyCommandHint}</p>
            </div>
            <span className="user-chip"><FiCalendar aria-hidden="true" /> {scopeMeta.startDate} · {scopeMeta.endDate}</span>
          </div>

          <div className="weekly-command-summary">
            <button type="button" onClick={() => handleWeeklySummaryClick('all')}>
              <FiCalendar aria-hidden="true" /><span>{t.weeklyOpenTasks}</span><strong>{weeklyCommand.active}</strong>
            </button>
            <button type="button" onClick={() => handleWeeklySummaryClick('all')}>
              <FiTool aria-hidden="true" /><span>{t.weeklyWorkload}</span><strong>{weeklyCommand.devices}</strong>
            </button>
            <button className={selectedTechnician === 'unassigned' ? 'is-alert is-active' : 'is-alert'} type="button" onClick={() => handleWeeklySummaryClick('unassigned')}>
              <FiUsers aria-hidden="true" /><span>{t.weeklyUnassigned}</span><strong>{weeklyCommand.unassigned}</strong>
            </button>
            <button className={selectedFocus === 'sla-risk' ? 'is-alert is-active' : 'is-alert'} type="button" onClick={() => handleWeeklySummaryClick('sla-risk')}>
              <FiAlertTriangle aria-hidden="true" /><span>{t.weeklySlaRisk}</span><strong>{weeklyCommand.slaRisk}</strong>
            </button>
          </div>

          <div className="weekly-command-insights">
            <section>
              <h3><FiCalendar aria-hidden="true" /> {t.weeklyDayDistribution}</h3>
              <div className="weekly-day-grid">
                {weeklyCommand.dayDistribution.map((item) => (
                  <button
                    className={selectedTaskDate === item.date ? 'is-active' : ''}
                    key={item.date}
                    onClick={() => handleWeeklyDayClick(item.date)}
                    type="button"
                  >
                    <span>{item.date}</span>
                    <strong>{item.count}</strong>
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h3><FiCheckCircle aria-hidden="true" /> {t.weeklyTechnicianLoad}</h3>
              {weeklyCommand.technicianLoad.length ? (
                <div className="weekly-technician-list">
                  {weeklyCommand.technicianLoad.map((item) => <span key={item.name}>{item.name}<strong>{item.count}</strong></span>)}
                </div>
              ) : <p className="muted">{t.weeklyNoTechnicianLoad}</p>}
            </section>
          </div>
        </section>
      ) : null}

      {mode === 'monthly' ? (
        <section className="panel readiness-planner print-hidden">
          <div className="readiness-head">
            <div>
              <p className="eyebrow">{modeCopy.eyebrow}</p>
              <h2>{t.readinessTitle}</h2>
              <p>{t.readinessHint}</p>
            </div>
            <span className="user-chip"><FiCalendar aria-hidden="true" /> {scopeMeta.startDate} · {scopeMeta.endDate}</span>
          </div>

          <div className="readiness-summary-grid">
            <article><FiCalendar aria-hidden="true" /><span>{t.readinessOpenTasks}</span><strong>{readinessPlanner.active}</strong></article>
            <article><FiTool aria-hidden="true" /><span>{t.readinessDevices}</span><strong>{readinessPlanner.devices}</strong></article>
            <article><FiUsers aria-hidden="true" /><span>{t.readinessAssignment}</span><strong>{readinessPlanner.assignmentReadiness}%</strong></article>
            <article><FiCheckCircle aria-hidden="true" /><span>{t.readinessScheduling}</span><strong>{readinessPlanner.schedulingReadiness}%</strong></article>
          </div>

          <div className="readiness-insight-grid">
            <section>
              <h3><FiTrendingUp aria-hidden="true" /> {t.readinessPressureDays}</h3>
              {readinessPlanner.pressureDays.length ? (
                <div className="readiness-pressure-list">
                  {readinessPlanner.pressureDays.map((item) => (
                    <span key={item.name}>{item.name}<strong>{item.orders} {t.readinessOrders} · {item.devices} {t.readinessDevicesLabel}</strong></span>
                  ))}
                </div>
              ) : <p className="muted">{t.readinessNoPressure}</p>}
            </section>
            <section>
              <h3><FiMapPin aria-hidden="true" /> {t.readinessCityPressure}</h3>
              {readinessPlanner.cityPressure.length ? <div className="readiness-pressure-list">
                {readinessPlanner.cityPressure.map((item) => (
                  <span key={item.name}>{item.name}<strong>{item.orders} {t.readinessOrders} · {item.devices} {t.readinessDevicesLabel}</strong></span>
                ))}
              </div> : <p className="muted">{t.readinessNoData}</p>}
            </section>
            <section>
              <h3><FiUsers aria-hidden="true" /> {t.readinessTechnicianCapacity}</h3>
              {readinessPlanner.technicianCapacity.length ? <div className="readiness-pressure-list">
                {readinessPlanner.technicianCapacity.map((item) => (
                  <span key={item.name}>{item.name}<strong>{item.orders} {t.readinessOrders} · {item.devices} {t.readinessDevicesLabel}</strong></span>
                ))}
              </div> : <p className="muted">{t.readinessNoData}</p>}
            </section>
          </div>

          <section className="readiness-decisions">
            <div className="readiness-decisions-head">
              <div>
                <h3><FiAlertTriangle aria-hidden="true" /> {t.readinessDecisions}</h3>
                <p>{t.readinessDecisionsHint}</p>
              </div>
              <span className="status-pill status-delayed">{readinessPlanner.decisions.length}</span>
            </div>
            {readinessPlanner.decisions.length ? (
              <div className="readiness-decision-list">
                {readinessPlanner.decisions.map(({ order, reasons }, index) => (
                  <article key={getOrderSoId(order) || `readiness-${index}`}>
                    <div>
                      <strong>{getPlannerOrderReference(order)}</strong>
                      <span>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</span>
                    </div>
                    <span>{order.technicianName || t.unassignedTechnician}</span>
                    <small>{reasons.join(' · ')}</small>
                    {getOrderSoId(order) ? <CopySoIdButton lang={lang} order={order} /> : null}
                  </article>
                ))}
              </div>
            ) : <p className="muted">{t.readinessNoDecisions}</p>}
          </section>
        </section>
      ) : null}

      <section className="panel print-hidden">
        <div className={`planning-controls ${mode === 'weekly' ? 'planning-controls-range' : ''}`.trim()}>
          {mode === 'weekly' ? (
            <>
              <div>
                <label htmlFor="internal-task-scope-from">{t.rangeFrom}</label>
                <input
                  id="internal-task-scope-from"
                  className="input"
                  type="date"
                  value={draftScopeValue}
                  onChange={(event) => setDraftScopeValue(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="internal-task-scope-to">{t.rangeTo}</label>
                <input
                  id="internal-task-scope-to"
                  className="input"
                  min={draftScopeValue}
                  type="date"
                  value={draftScopeEndValue}
                  onChange={(event) => setDraftScopeEndValue(event.target.value)}
                />
              </div>
              <div className="planning-range-action">
                <button
                  className="btn-primary"
                  disabled={loading || (draftScopeValue === scopeValue && draftScopeEndValue === scopeEndValue)}
                  onClick={applyDraftDateRange}
                  type="button"
                >
                  {t.applyRange}
                </button>
                <small>{lang === 'ar' ? `الحد الأقصى ${MAX_ORDER_DATE_RANGE_DAYS} يوماً` : `Maximum ${MAX_ORDER_DATE_RANGE_DAYS} days`}</small>
              </div>
            </>
          ) : (
            <div>
              <label htmlFor="internal-task-scope">{modeCopy.scopeLabel}</label>
              <input
                id="internal-task-scope"
                className="input"
                type={scopeMeta.inputType}
                value={draftScopeValue}
                onChange={(event) => setDraftScopeValue(event.target.value)}
              />
            </div>
          )}
          <div>
            <label htmlFor="internal-task-sort">{t.sortBy}</label>
            <select id="internal-task-sort" className="input" value={sortKey} onChange={(event) => setSortKey(event.target.value)}>
              {Object.entries(sortOptions).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="internal-task-status">{t.statusFilter}</label>
            <select id="internal-task-status" className="input" value={selectedStatus} onChange={(event) => setSelectedStatus(event.target.value)}>
              <option value="all">{t.statusOptions.all}</option>
              {displayStatusOptions.map((statusItem) => (
                <option key={statusItem.key} value={statusItem.key}>
                  {statusItem.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <OrderBoardFilterBar
          className="internal-task-filter-panel"
          filters={boardFilters}
          filterOptions={filterOptions}
          lang={lang}
          onFilterChange={updateBoardFilter}
          onReset={() => setBoardFilters(createOrderBoardFilters())}
          showDate={false}
          showAssignment
          showPhotos
          showPriority
          showServiceType
          showSource
          statusLabel={lang === 'ar' ? 'حالة زامل' : 'Zamil status'}
          title={
            mode === 'daily'
              ? lang === 'ar'
                ? 'فلاتر مهام اليوم'
                : 'Today task filters'
              : lang === 'ar'
                ? 'فلاتر الفترة'
                : 'Period filters'
          }
          variant="compact"
        />

      <div className="daily-summary-grid">
        <button className={`dashboard-stat-link summary-filter-card ${selectedStatus === 'all' ? 'active' : ''}`} type="button" onClick={() => handleSummaryCardClick('all')}>
          <strong>{summary.total}</strong>
          <span>{t.summary.total}</span>
        </button>
        <button className={`dashboard-stat-link summary-filter-card ${selectedStatus === 'all' ? 'active' : ''}`} type="button" onClick={() => handleSummaryCardClick('all')}>
          <strong>{technicianScopedOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0)}</strong>
          <span>{t.deviceCount}</span>
        </button>
        {visibleSummaryBuckets.map((statusItem) => (
          <button
            className={`dashboard-stat-link summary-filter-card ${selectedStatus === statusItem.key ? 'active' : ''}`}
            key={statusItem.key}
            type="button"
            onClick={() => handleSummaryCardClick(statusItem.key)}
          >
            <strong>{statusItem.count}</strong>
            <span>{statusItem.label}</span>
          </button>
        ))}
        </div>
      </section>

      <section className="panel print-hidden">
        <div className="panel-header">
          <div>
            <h2>{isTechnicianWorkspace ? t.regionsTitle : lang === 'ar' ? 'المناطق' : 'Areas'}</h2>
            <p>
              {isTechnicianWorkspace
                ? t.regionsHint
                : lang === 'ar'
                  ? 'صفّ المهام حسب منطقة العميل أو مدينته خلال الفترة المحددة.'
                  : 'Group tasks by the customer region or city for the selected period.'}
            </p>
          </div>
        </div>

        <div className="daily-region-grid">
          <button
            className={`dashboard-stat-link region-entry-card ${selectedTechnician === 'all' ? 'active' : ''}`}
            type="button"
            onClick={() => handleRegionCardClick('all')}
          >
            <strong>{rangeOrders.length}</strong>
            <span>{isTechnicianWorkspace ? t.allRegions : lang === 'ar' ? 'كل المناطق' : 'All areas'}</span>
            <small>{lang === 'ar' ? 'عرض كل مهام الفترة' : 'Show all tasks in this period'}</small>
          </button>
          {isTechnicianWorkspace ? (
            <>
              <button
                className={`dashboard-stat-link region-entry-card ${selectedTechnician === 'unassigned' ? 'active' : ''}`}
                type="button"
                onClick={() => handleRegionCardClick('unassigned')}
              >
                <strong>{rangeOrders.filter((order) => !String(order.technicianId || '').trim()).length}</strong>
                <span>{t.unassignedTechnician}</span>
                <small>{lang === 'ar' ? 'طلبات تحتاج إسنادًا يدويًا' : 'Orders that still need assignment'}</small>
              </button>
              {technicianCards.map((technician) => (
                <button
                  className={`dashboard-stat-link region-entry-card ${selectedTechnician === technician.id ? 'active' : ''}`}
                  key={technician.id}
                  type="button"
                  onClick={() => handleRegionCardClick(technician.id)}
                >
                  <strong>{technician.orderCount}</strong>
                  <span>{technician.name}</span>
                  <small>{getTechnicianCoverageLabel(technician.zone || technician.region, lang)}</small>
                </button>
              ))}
            </>
          ) : (
            regionCards.map((region) => (
              <button
                className={`dashboard-stat-link region-entry-card ${selectedTechnician === region.key ? 'active' : ''}`}
                key={region.key}
                type="button"
                onClick={() => handleRegionCardClick(region.key)}
              >
                <strong>{region.orderCount}</strong>
                <span>{lang === 'ar' ? region.ar : region.en}</span>
                <small>{lang === 'ar' ? 'تجميع حسب المنطقة' : 'Grouped by region'}</small>
              </button>
            ))
          )}
        </div>

        {isTechnicianWorkspace && selectedTechnician === 'unassigned' ? (
          <div className="task-mini-panel" style={{ marginTop: 16 }}>
            <span>{t.technicianTaskSummary}</span>
            <strong>{t.unassignedTechnician}</strong>
            <small>{lang === 'ar' ? 'الطلبات الظاهرة هنا غير مرتبطة بأي فني حتى الآن.' : 'The visible orders here are not assigned to any technician yet.'}</small>
          </div>
        ) : isTechnicianWorkspace && selectedTechnicianRecord ? (
          <div className="task-mini-panel" style={{ marginTop: 16 }}>
            <span>{t.technicianTaskSummary}</span>
            <strong>{selectedTechnicianRecord.name}</strong>
            <small>
              {[
                `${t.technicianCoverage}: ${getTechnicianCoverageLabel(selectedTechnicianRecord.zone || selectedTechnicianRecord.region, lang)}`,
                `${t.technicianAvailability}: ${
                  selectedTechnicianRecord.status === 'busy'
                    ? lang === 'ar'
                      ? 'مشغول'
                      : 'Busy'
                    : lang === 'ar'
                      ? 'متاح'
                      : 'Available'
                }`,
                `${lang === 'ar' ? 'الطلبات' : 'Orders'}: ${selectedTechnicianRecord.orderCount || 0}`,
                `${t.deviceCount}: ${selectedTechnicianRecord.devicesCount || 0}`,
                selectedTechnicianRecord.phone
                  ? `${t.technicianContact}: ${formatSaudiPhoneDisplay(selectedTechnicianRecord.phone)}`
                  : selectedTechnicianRecord.email || '',
              ]
                .filter(Boolean)
                .join(' • ')}
            </small>
            <small>
              {selectedTechnicianRecord.activeTaskRefs?.length
                ? `${t.technicianCurrentTasks}: ${selectedTechnicianRecord.activeTaskRefs.join(' • ')}`
                : t.noTechnicianTasks}
            </small>
          </div>
        ) : selectedRegionRecord ? (
          <div className="task-mini-panel" style={{ marginTop: 16 }}>
            <span>{lang === 'ar' ? 'ملخص المنطقة' : 'Area summary'}</span>
            <strong>{lang === 'ar' ? selectedRegionRecord.ar : selectedRegionRecord.en}</strong>
            <small>
              {[
                `${lang === 'ar' ? 'الطلبات' : 'Orders'}: ${selectedRegionRecord.orderCount || 0}`,
                `${t.deviceCount}: ${technicianScopedOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0)}`,
              ].join(' • ')}
            </small>
            <small>
              {technicianScopedOrders.length
                ? technicianScopedOrders.slice(0, 6).map((order) => getPlannerOrderReference(order)).filter((reference) => reference !== '—').join(' • ')
                : lang === 'ar'
                  ? 'لا توجد مهام حالية في هذه المنطقة.'
                  : 'No current tasks in this area.'}
            </small>
          </div>
        ) : null}
      </section>

      <section className="panel print-panel" ref={resultsSectionRef}>
        <OrderMasterDetail
          emptySearchText={t.compactList.emptySearch}
          emptyText={t.empty}
          getCustomerName={(order) => order.customerName || '—'}
          getOrderReference={getPlannerOrderReference}
          getStatusLabel={(order) => getOrderDisplayStatus(order, lang)}
          isRTL={isRTL}
          labels={t.compactList}
          orders={filteredOrders}
          pageSize={mode === 'weekly' ? 50 : 0}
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
          renderOrderDetails={(order) => (
            <DailyTaskDetailContent
              canAssignTechnician={isTechnicianWorkspace}
              lang={lang}
              onAssignTechnician={handleAssignTechnician}
              order={order}
              t={t}
              technicians={technicians}
            />
          )}
          renderRowActions={
            isTechnicianWorkspace
              ? (order) => (
                  <div className="order-inline-status manager-inline-status">
                    <select
                      className="input compact-input order-inline-select manager-inline-select"
                      disabled={updatingOrderId === String(order.id)}
                      value={statusDrafts[order.id] ?? ''}
                      onChange={(event) => {
                        const nextStatus = event.target.value;
                        setStatusDrafts((current) => ({
                          ...current,
                          [order.id]: nextStatus,
                        }));
                        handleManagerQuickStatus(order, nextStatus);
                      }}
                    >
                      <option value="">
                        {updatingOrderId === String(order.id) ? t.quickStatus.loading : t.quickStatus.placeholder}
                      </option>
                      <option value="scheduled">{t.quickStatus.scheduled}</option>
                      <option value="canceled">{t.quickStatus.canceled}</option>
                      <option value="completed">{t.quickStatus.completed}</option>
                    </select>
                  </div>
                )
              : undefined
          }
          renderResultsSummary={t.compactList.results}
          searchPlaceholder={mode === 'weekly' ? (lang === 'ar' ? 'ابحث بـ SO ID أو الجوال أو اسم العميل أو المدينة' : 'Search by SO ID, phone, customer, or city') : t.compactList.searchPlaceholder}
        />
      </section>
    </section>
  );
}

function DailyTaskDetailContent({ order, lang, t, canAssignTechnician, onAssignTechnician, technicians = [] }) {
  const contactActions = buildDefaultOrderContactActions({
    lang,
    labels: t,
    getOrderReference: getPlannerOrderReference,
    formatSaudiPhoneDisplay,
    canAssignTechnician,
    technicians,
    onAssignTechnician,
  });

  return (
    <div className="daily-task-card drawer-task-content">
      <OrderDetailCoreSections
        canAssignTechnician={canAssignTechnician}
        contactActions={contactActions}
        getOrderReference={getPlannerOrderReference}
        labels={t}
        lang={lang}
        onAssignTechnician={onAssignTechnician}
        order={order}
        technicians={technicians}
      />
      <OrderInternalChatPanel lang={lang} order={order} />
    </div>
  );
}

export default function InternalDailyTasks() {
  return <InternalTaskPlanner mode="daily" />;
}

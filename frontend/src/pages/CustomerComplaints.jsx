import React from "react";
import toast from "react-hot-toast";
import {
  FiClipboard,
  FiFileText,
  FiMessageSquare,
  FiPlusCircle,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiUser,
} from "react-icons/fi";
import { Link, useLocation, useNavigate } from "react-router-dom";
import CustomerFile from "../components/customer/CustomerFile";
import ComplaintIntakeForm from "../components/customerService/ComplaintIntakeForm";
import ComplaintQueuePanel from "../components/customerService/ComplaintQueuePanel";
import CustomerSearchEntry from "../components/customerService/CustomerSearchEntry";
import CustomerServiceHome from "../components/customerService/CustomerServiceHome";
import OrderIntakeForm from "../components/customerService/OrderIntakeForm";
import { useAuth } from "../context/AuthContext";
import { useLang } from "../context/LangContext";
import { normalizeSaudiPhoneNumber } from "../services/api";
import {
  getOrderPrimaryReference,
  isOrderOpenReturn,
  todayString,
} from "../utils/internalOrders";
import { getWorkspaceBasePath } from "../utils/workspaceRoles";
import {
  getComplaintStageLabel,
  getComplaintWorkflowActions,
  getComplaintWorkflowState,
} from "../utils/complaintWorkflow";
import {
  buildComplaintQueue,
  doesCustomerServiceTabRequireContext,
  resolveCustomerServiceWorkspaceTab,
  summarizeComplaintQueue,
} from "../utils/complaintQueue";
import useCustomerServiceViewModel from "../hooks/useCustomerServiceViewModel";
import { technicianCoverageOptions } from "../utils/technicianCoverage";

const copy = {
  en: {
    title: "Customer service",
    subtitle:
      "Open the customer file by phone, link complaints to existing orders, and create clear manual requests.",
    lookupStep: "1. Customer lookup",
    complaintStep: "2. Complaint intake",
    orderStep: "3. Manual order",
    logStep: "4. Follow-up log",
    tabProfile: "Customer file",
    tabComplaint: "New complaint",
    tabOrder: "New order",
    tabReturns: "Returns",
    tabFollowUp: "Follow-up log",
    chooseWorkflow: "Choose the next action",
    complaintDesk: "Complaint intake",
    orderDesk: "Manual order",
    returnsDesk: "Returns",
    followupDesk: "Follow-up",
    returnsHint: "Returns are managed from the operations workbench so status changes stay in one place.",
    selectedOrderLabel: "Linked order",
    noOpenReturns: "No open returns for this customer.",
    viewReturns: "Open returns workbench",
    activeCase: "Active case",
    lookupHint:
      "Search by phone first. The customer profile and previous orders become the working context for complaints and new orders.",
    profileHint: "Customer context",
    complaintHint:
      "Complaints must be linked to an existing order when the customer has previous orders.",
    orderHint:
      "Use this only for a new installation or delivery request from customer service.",
    phone: "Customer phone",
    openCustomerFile: "Open full customer file",
    customerFile: "Customer file",
    customerName: "Customer name",
    category: "Complaint type",
    city: "City",
    chooseCity: "Choose city",
    address: "Address",
    technician: "Technician",
    chooseTechnician: "Choose technician",
    noTechniciansForCity: "No technician covers this city.",
    details: "Complaint details",
    submitComplaint: "Create linked complaint",
    createOrder: "Create order",
    created: "Complaint created and linked.",
    orderCreated: "Order created.",
    empty: "No complaints yet.",
    openReturnsAction: "Manage returns in operations",
    linkedOrders: "Customer orders",
    linkedOrder: "Complaint linked order",
    chooseLinkedOrder: "Choose order",
    noCustomerFile: "Enter a phone number to open or create the customer file.",
    newCustomerFile:
      "No previous orders found. A new customer file will be created from this data.",
    totalOrders: "Total orders",
    assignedTech: "Assigned technician",
    status: "Status",
    close: "Close complaint",
    requestRefs: "Generated references",
    regenerate: "Regenerate",
    soId: "SO ID",
    woId: "WO ID",
    workMode: "Request type",
    sourceChannel: "Intake channel",
    orderSource: "Order source",
    sourceCustomerService: "Customer service",
    sourcePhone: "Phone call",
    sourceWhatsapp: "WhatsApp",
    sourceShowroom: "Showroom",
    installation: "Installation",
    delivery: "Delivery",
    serviceDate: "Proposed date",
    orderNotes: "Order notes",
    orderNotesPlaceholder:
      "Write customer preferences, access notes, promised timing, or any instruction for operations.",
    devices: "Devices",
    addDevice: "Add device",
    remove: "Remove",
    quantity: "Quantity",
    selectDevice: "Select device",
    deviceHint: "Device choices come from the admin-managed catalog.",
    deskTitle: "Customer desk",
    currentContext: "Current customer context",
    actionDesk: "Action desk",
    refresh: "Refresh",
    searchStateReady: "Ready",
    searchStateEmpty: "Phone required",
    activeComplaints: "Active complaints",
    openReturns: "Open returns",
    noLinkedOrderWarning:
      "Choose the related order before creating the complaint.",
    customerContextRequired:
      "Search by order number, mobile, or customer name before creating a complaint or order.",
    searchTitle: "Customer file search",
    searchHint: "Start with an order number, mobile number, or customer name. The workspace opens after a valid search.",
    searchLabel: "Search customer file",
    searchPlaceholder: "Order number, mobile, or customer name",
    searchAction: "Search",
    orderLookupTitle: "Identify the customer before creating the order",
    orderLookupHint:
      "Search first to prevent duplicate customer files and reuse verified contact and address details.",
    complaintLookupTitle: "Identify the customer before creating the complaint",
    complaintLookupHint: "Find the customer and their orders before recording the complaint.",
    orderProgressLabel: "New order progress",
    identifyCustomerStep: "Identify customer",
    orderDetailsStep: "Order details",
    currentStep: "Current step",
    nextStep: "Next",
    completedStep: "Completed",
    customerLookupLabel: "Customer mobile, order number, or customer name",
    customerLookupPlaceholder: "Prefer the customer's mobile number",
    continueToOrder: "Continue to order details",
    newCustomerLookupNote:
      "If no matching customer exists, the next step will start a new customer file using the entered mobile number.",
    orderFormTitle: "Create customer service order",
    secondaryPhone: "Secondary phone",
    whatsappPhone: "WhatsApp phone",
    district: "District",
    landmark: "Landmark",
    mapLink: "Map link",
    preferredTime: "Preferred time",
    priority: "Priority",
    priorityNormal: "Normal",
    priorityUrgent: "Urgent",
    deliveryType: "Delivery type",
    deliveryNone: "Not applicable",
    deliveryStandard: "Standard",
    deliveryExpress: "Express 24h",
    complaintFormTitle: "Create complaint",
    complaintSource: "Complaint source",
    urgency: "Urgency",
    contactPreference: "Contact preference",
    preferredResolution: "Expected action",
    followUpDate: "Follow-up date",
    homeEyebrow: "Customer service workspace",
    homeTitle: "What do you need to do now?",
    homeSubtitle: "Start a request, register a complaint, or open a customer file without losing the work context.",
    homeReady: "Workspace ready",
    homeLoading: "Refreshing workspace",
    homeCustomerFile: "Find a customer file",
    homeCustomerFileHint: "Search only when you need the full customer history and linked requests.",
    homeTodaySummary: "Operational attention",
    homeTodaySummaryHint: "Live complaint indicators from the current work queue.",
    homeOpenComplaints: "Open complaints",
    homeOverdue: "Overdue",
    homeUrgent: "Urgent",
    homeQuickActions: "Quick actions",
    homeQuickActionsHint: "Each action opens its own focused workflow.",
    homeNewOrder: "Create new order",
    homeNewOrderHint: "Identify the customer, then enter installation or delivery details.",
    homeNewComplaint: "Register complaint",
    homeNewComplaintHint: "Find the customer and link the complaint to the correct order.",
    homeComplaintQueue: "Complaint queue",
    homeComplaintQueueHint: "Review open, overdue, and assigned complaints.",
    homeFollowUp: "Follow-up log",
    homeFollowUpHint: "Open cases requiring contact or operational attention.",
  },
  ar: {
    title: "خدمة العملاء",
    subtitle:
      "افتح ملف العميل بالجوال، اربط الشكاوى بطلباته، وأنشئ طلبات يدوية واضحة.",
    lookupStep: "١. البحث عن العميل",
    complaintStep: "٢. تسجيل الشكوى",
    orderStep: "٣. طلب يدوي جديد",
    logStep: "٤. سجل المتابعة",
    tabProfile: "ملف العميل",
    tabComplaint: "شكوى جديدة",
    tabOrder: "طلب جديد",
    tabReturns: "المسترجعات",
    tabFollowUp: "سجل المتابعة",
    chooseWorkflow: "اختر الإجراء التالي",
    complaintDesk: "تسجيل شكوى",
    orderDesk: "إنشاء طلب يدوي",
    returnsDesk: "المسترجعات",
    followupDesk: "المتابعة",
    returnsHint: "تتم معالجة المسترجعات من منضدة التشغيل حتى تبقى تغييرات الحالة في مكان واحد.",
    selectedOrderLabel: "الطلب المرتبط",
    noOpenReturns: "لا توجد مسترجعات مفتوحة لهذا العميل.",
    viewReturns: "فتح منضدة المسترجعات",
    activeCase: "حالة نشطة",
    lookupHint:
      "ابدأ برقم الجوال. ملف العميل وطلباته السابقة يصبحان سياق العمل للشكاوى والطلبات الجديدة.",
    profileHint: "سياق العميل",
    complaintHint: "إذا كان للعميل طلبات سابقة فيجب ربط الشكوى بطلب واضح.",
    orderHint:
      "استخدم هذا القسم فقط لإنشاء طلب تركيب أو توصيل جديد من خدمة العملاء.",
    phone: "جوال العميل",
    openCustomerFile: "فتح ملف العميل الكامل",
    customerFile: "ملف العميل",
    customerName: "اسم العميل",
    category: "نوع الشكوى",
    city: "المدينة",
    chooseCity: "اختر المدينة",
    address: "العنوان",
    technician: "الفني",
    chooseTechnician: "اختر الفني",
    noTechniciansForCity: "لا يوجد فني يغطي هذه المدينة.",
    details: "تفاصيل الشكوى",
    submitComplaint: "إنشاء شكوى مرتبطة",
    createOrder: "إنشاء طلب",
    created: "تم إنشاء الشكوى وربطها.",
    orderCreated: "تم إنشاء الطلب.",
    empty: "لا توجد شكاوى بعد.",
    openReturnsAction: "إدارة المسترجعات في التشغيل",
    linkedOrders: "طلبات العميل",
    linkedOrder: "الطلب المرتبط بالشكوى",
    chooseLinkedOrder: "اختر الطلب",
    noCustomerFile: "أدخل رقم الجوال لفتح ملف العميل أو إنشاء ملف جديد.",
    newCustomerFile:
      "لا توجد طلبات سابقة. سيتم إنشاء ملف عميل جديد من هذه البيانات.",
    totalOrders: "إجمالي الطلبات",
    assignedTech: "الفني المعين",
    status: "الحالة",
    close: "إغلاق الشكوى",
    requestRefs: "المراجع المتولدة",
    regenerate: "توليد جديد",
    soId: "SO ID",
    woId: "WO ID",
    workMode: "نوع الطلب",
    sourceChannel: "قناة استقبال الطلب",
    orderSource: "مصدر الطلب",
    sourceCustomerService: "خدمة العملاء",
    sourcePhone: "اتصال هاتفي",
    sourceWhatsapp: "واتساب",
    sourceShowroom: "المعرض",
    installation: "تركيب",
    delivery: "توصيل",
    serviceDate: "التاريخ المقترح",
    orderNotes: "ملاحظات الطلب",
    orderNotesPlaceholder:
      "اكتب تفضيلات العميل، ملاحظات الدخول، الوقت المتفق عليه، أو أي تعليمات للتشغيل.",
    devices: "الأجهزة",
    addDevice: "إضافة جهاز",
    remove: "إزالة",
    quantity: "الكمية",
    selectDevice: "اختر الجهاز",
    deviceHint: "اختيارات الأجهزة تأتي من القائمة التي يحددها مدير النظام.",
    deskTitle: "مكتب خدمة العميل",
    currentContext: "سياق العميل الحالي",
    actionDesk: "الإجراء المطلوب",
    refresh: "تحديث",
    searchStateReady: "جاهز",
    searchStateEmpty: "رقم الجوال مطلوب",
    activeComplaints: "شكاوى نشطة",
    openReturns: "مسترجعات مفتوحة",
    noLinkedOrderWarning: "اختر الطلب المرتبط قبل إنشاء الشكوى.",
    customerContextRequired: "ابحث برقم الطلب أو الجوال أو اسم العميل قبل إنشاء شكوى أو طلب.",
    searchTitle: "البحث في ملف العميل",
    searchHint: "ابدأ برقم الطلب أو الجوال أو اسم العميل. لا تتفعل اللوحة إلا بعد إدخال قيمة بحث واضحة.",
    searchLabel: "بحث ملف العميل",
    searchPlaceholder: "رقم الطلب أو الجوال أو اسم العميل",
    searchAction: "بحث",
    orderLookupTitle: "تحقق من العميل قبل إنشاء الطلب",
    orderLookupHint:
      "نبحث أولًا لمنع تكرار ملف العميل والاستفادة من بيانات التواصل والعنوان الموثقة.",
    complaintLookupTitle: "تحقق من العميل قبل تسجيل الشكوى",
    complaintLookupHint: "اعثر على العميل وطلباته قبل تسجيل الشكوى.",
    orderProgressLabel: "مراحل إنشاء الطلب",
    identifyCustomerStep: "تحديد العميل",
    orderDetailsStep: "بيانات الطلب",
    currentStep: "الخطوة الحالية",
    nextStep: "التالية",
    completedStep: "مكتملة",
    customerLookupLabel: "جوال العميل أو رقم الطلب أو اسم العميل",
    customerLookupPlaceholder: "يفضل إدخال رقم جوال العميل",
    continueToOrder: "متابعة إلى بيانات الطلب",
    newCustomerLookupNote:
      "إذا لم يوجد عميل مطابق فستبدأ الخطوة التالية ملف عميل جديدًا باستخدام رقم الجوال المدخل.",
    orderFormTitle: "إنشاء طلب من خدمة العملاء",
    secondaryPhone: "جوال بديل",
    whatsappPhone: "رقم واتساب",
    district: "الحي",
    landmark: "علامة بارزة",
    mapLink: "رابط الموقع",
    preferredTime: "الوقت المفضل",
    priority: "الأولوية",
    priorityNormal: "عادي",
    priorityUrgent: "عاجل",
    deliveryType: "نوع التوصيل",
    deliveryNone: "لا ينطبق",
    deliveryStandard: "عادي",
    deliveryExpress: "سريع خلال ٢٤ ساعة",
    complaintFormTitle: "إنشاء شكوى",
    complaintSource: "مصدر الشكوى",
    urgency: "درجة الاستعجال",
    contactPreference: "طريقة التواصل",
    preferredResolution: "الإجراء المتوقع",
    followUpDate: "تاريخ المتابعة",
    homeEyebrow: "مساحة عمل خدمة العملاء",
    homeTitle: "ما الإجراء المطلوب الآن؟",
    homeSubtitle: "ابدأ طلبًا أو سجل شكوى أو افتح ملف عميل دون فقد سياق العمل.",
    homeReady: "مساحة العمل جاهزة",
    homeLoading: "جارٍ تحديث مساحة العمل",
    homeCustomerFile: "البحث عن ملف عميل",
    homeCustomerFileHint: "استخدم البحث عند الحاجة إلى سجل العميل وطلباته المرتبطة.",
    homeTodaySummary: "الانتباه التشغيلي",
    homeTodaySummaryHint: "مؤشرات حقيقية من صندوق الشكاوى الحالي.",
    homeOpenComplaints: "شكاوى مفتوحة",
    homeOverdue: "متأخرة",
    homeUrgent: "عاجلة",
    homeQuickActions: "إجراءات سريعة",
    homeQuickActionsHint: "كل إجراء يفتح دورة عمل مستقلة وواضحة.",
    homeNewOrder: "إنشاء طلب جديد",
    homeNewOrderHint: "حدد العميل ثم أدخل بيانات التركيب أو التوصيل.",
    homeNewComplaint: "تسجيل شكوى",
    homeNewComplaintHint: "حدد العميل واربط الشكوى بالطلب الصحيح.",
    homeComplaintQueue: "صندوق الشكاوى",
    homeComplaintQueueHint: "راجع الشكاوى المفتوحة والمتأخرة والمعينة.",
    homeFollowUp: "سجل المتابعة",
    homeFollowUpHint: "الحالات التي تحتاج تواصلًا أو متابعة تشغيلية.",
  },
};

export default function CustomerComplaints() {
  const { user } = useAuth();
  const { lang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const t = copy[lang] || copy.en;
  const canManageCustomerServiceIntake = ["admin", "customer_service"].includes(
    user?.role
  );
  const canCreateCustomerServiceOrders = canManageCustomerServiceIntake;
  const [activeTab, setActiveTab] = React.useState(() =>
    resolveCustomerServiceWorkspaceTab(location.pathname)
  );
  const {
    customerFile,
    searchQuery,
    hasSearched,
    complaints,
    returnOrders,
    technicians,
    draft,
    orderDraft,
    deviceSelection,
    loading,
    lookupLoading,
    submitting,
    creatingOrder,
    updatingComplaintId,
    error,
    deviceCatalog,
    referenceCatalogs,
    customerOrders,
    setDraft,
    setOrderDraft,
    setDeviceSelection,
    setSearchQuery,
    onPhoneChange,
    selectLinkedOrder,
    submitComplaint,
    createCustomerOrder,
    updateComplaintWorkflow,
    assignComplaintManager,
    regenerateReferences,
    refreshCustomerFile,
    searchCustomerFile,
    clearError,
  } = useCustomerServiceViewModel({
    lang,
    initialTab: activeTab,
    includeComplaintManagers: ["admin", "operations_manager"].includes(user?.role),
  });
  const complaintManagerOptions = React.useMemo(
    () => (technicians || []).filter((technician) => technician.assignmentEligible === true),
    [technicians]
  );
  const customerFilePhone = normalizeSaudiPhoneNumber(draft.phone);
  const customerFilePath = customerFilePhone
    ? `${getWorkspaceBasePath(user?.role)}/customer-file/${encodeURIComponent(
        customerFilePhone
      )}`
    : "";
  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const isCustomerServiceRoute = location.pathname.startsWith("/customer-service")
    || location.pathname === `${workspaceBasePath}/customer-service`;
  const newComplaintPath = `${workspaceBasePath}/complaints/new`;
  const operationsReturnsPath =
    ["admin", "operations_manager"].includes(user?.role)
      ? `${user?.role === "admin" ? "/admin/operations" : getWorkspaceBasePath(user?.role)}/returns`
      : "";
  const customerComplaints = React.useMemo(() => {
    if (!customerFilePhone) return [];
    return (complaints || []).filter(
      (complaint) =>
        normalizeSaudiPhoneNumber(
          complaint.phone || complaint.customerPhone || complaint.order?.phone
        ) === customerFilePhone
    );
  }, [complaints, customerFilePhone]);
  const activeCustomerComplaints = customerComplaints.filter(
    (complaint) => getComplaintWorkflowState(complaint).stage !== "closed"
  );
  const operationalToday = todayString();
  const complaintQueue = React.useMemo(
    () => buildComplaintQueue(complaints, { today: operationalToday }),
    [complaints, operationalToday]
  );
  const complaintSummary = React.useMemo(
    () => summarizeComplaintQueue(complaintQueue),
    [complaintQueue]
  );
  const complaintAttentionCount = React.useMemo(
    () => complaintQueue.filter((item) => item.dueState === "overdue" || ["urgent", "critical"].includes(item.urgency)).length,
    [complaintQueue]
  );
  const openCustomerReturns = React.useMemo(
    () =>
      customerFilePhone
        ? (returnOrders || []).filter((order) => {
            const orderPhone = normalizeSaudiPhoneNumber(
              order.phone || order.customerPhone || order.whatsappPhone
            );
            return orderPhone === customerFilePhone && isOrderOpenReturn(order);
          })
        : [],
    [customerFilePhone, returnOrders]
  );
  const hasPhoneContext = Boolean(customerFilePhone);
  const hasLinkedOrderRequirement = customerOrders.length > 0;
  const isComplaintReady = Boolean(
    hasPhoneContext &&
      draft.customerName &&
      draft.city &&
      draft.address &&
      draft.category &&
      draft.sourceChannel &&
      draft.urgency &&
      draft.contactPreference &&
      draft.preferredResolution &&
      draft.followUpDate &&
      draft.details &&
      (!hasLinkedOrderRequirement || draft.linkedOrderId)
  );
  const isOrderReady = Boolean(
    hasPhoneContext &&
      (orderDraft.customerName || draft.customerName) &&
      orderDraft.city &&
      orderDraft.district &&
      orderDraft.address &&
      orderDraft.cityCode &&
      orderDraft.orderSourceCode &&
      orderDraft.intakeChannelCode &&
      orderDraft.serviceDate &&
      orderDraft.preferredTime &&
      deviceSelection.some(
        (item) => item?.name && Number(item.quantity || 1) > 0
      )
  );
  const cityOptions = React.useMemo(
    () => {
      const catalogCities = Array.isArray(referenceCatalogs?.cities) ? referenceCatalogs.cities : [];
      if (catalogCities.length) {
        return catalogCities.map((city) => ({
          key: city.code,
          ar: city.nameAr,
          en: city.nameEn,
          aliases: city.aliases || [],
        }));
      }
      return technicianCoverageOptions.filter((item) => item.type === "city");
    },
    [referenceCatalogs]
  );
  const tabs = React.useMemo(
    () => [
      { id: "profile", label: t.tabProfile },
      { id: "complaints", label: lang === "ar" ? "صندوق الشكاوى" : "Complaint queue" },
      ...(canManageCustomerServiceIntake
        ? [{ id: "new_complaint", label: t.tabComplaint }]
        : []),
      ...(canCreateCustomerServiceOrders
        ? [{ id: "order", label: t.tabOrder }]
        : []),
      { id: "returns", label: t.tabReturns },
      { id: "followup", label: t.tabFollowUp },
    ],
    [
      canCreateCustomerServiceOrders,
      canManageCustomerServiceIntake,
      lang,
      t.tabComplaint,
      t.tabFollowUp,
      t.tabOrder,
      t.tabProfile,
      t.tabReturns,
    ]
  );

  React.useEffect(() => {
    setActiveTab(resolveCustomerServiceWorkspaceTab(location.pathname));
  }, [location.pathname]);

  React.useEffect(() => {
    if (!tabs.some((tab) => tab.id === activeTab)) {
      setActiveTab("profile");
    }
  }, [activeTab, tabs]);

  React.useEffect(() => {
    if (!error) return;
    toast.error(
      error?.response?.data?.message ||
        error.message ||
        (lang === "ar"
          ? "تعذر تحميل بيانات خدمة العملاء"
          : "Unable to load customer service data")
    );
    clearError();
  }, [clearError, error, lang]);

  const onSubmitComplaint = async (event) => {
    event.preventDefault();
    try {
      await submitComplaint({ actorRole: user?.role || "customer_service" });
      toast.success(t.created);
    } catch (error) {
      const validationMessage =
        error?.code === "linked_order_required"
          ? lang === "ar"
            ? "اختر الطلب المرتبط بالشكوى."
            : "Choose the order linked to this complaint."
          : error?.code === "required"
          ? lang === "ar"
            ? "الرجاء تعبئة الحقول المطلوبة"
            : "Please fill the required fields"
          : "";
      toast.error(
        validationMessage ||
          error?.response?.data?.message ||
          error.message ||
          (lang === "ar" ? "تعذر إنشاء الشكوى" : "Unable to create complaint")
      );
    }
  };

  const onCreateOrder = async (event) => {
    event.preventDefault();
    try {
      await createCustomerOrder();
      toast.success(t.orderCreated);
    } catch (error) {
      const validationMessage =
        error?.code === "order_required"
          ? lang === "ar"
            ? "أكمل بيانات الطلب واختر جهازًا واحدًا على الأقل."
            : "Complete the order details and select at least one device."
          : "";
      toast.error(
        validationMessage ||
          error?.response?.data?.message ||
          error.message ||
          (lang === "ar" ? "تعذر إنشاء الطلب" : "Unable to create order")
      );
    }
  };

  const onComplaintAction = async (complaint, actionKey, note = "") => {
    try {
      const updated = await updateComplaintWorkflow(complaint, actionKey, note);
      if (updated) {
        toast.success(
          lang === "ar"
            ? "تم تحديث مسار الشكوى."
            : "Complaint workflow updated."
        );
      }
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error?.message ||
          (lang === "ar" ? "تعذر تحديث الشكوى" : "Unable to update complaint")
      );
    }
  };

  const onAssignComplaintManager = async (complaint, managerTechnicianId, note = "") => {
    try {
      const updated = await assignComplaintManager(complaint, managerTechnicianId, note);
      if (updated) {
        toast.success(lang === "ar" ? "تم إسناد الشكوى للمدير الإقليمي." : "Complaint assigned to the regional manager.");
      }
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error?.message ||
          (lang === "ar" ? "تعذر إسناد الشكوى" : "Unable to assign complaint")
      );
    }
  };

  const onRefreshCustomerFile = async () => {
    const query = searchQuery || customerFilePhone;
    if (!query) return;
    try {
      await refreshCustomerFile(query);
      toast.success(
        lang === "ar" ? "تم تحديث ملف العميل." : "Customer file refreshed."
      );
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error.message ||
          (lang === "ar"
            ? "تعذر تحديث ملف العميل"
            : "Unable to refresh customer file")
      );
    }
  };

  const onSearchCustomerFile = async (event) => {
    event.preventDefault();
    if (!String(searchQuery || "").trim()) return;
    try {
      await searchCustomerFile(searchQuery);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          error.message ||
          (lang === "ar" ? "تعذر فتح ملف العميل" : "Unable to open customer file")
      );
    }
  };

  const actionCards = [
    {
      id: "profile",
      label: t.tabProfile,
      detail: customerFilePhone ? t.searchStateReady : t.searchStateEmpty,
      value: customerOrders.length,
      icon: FiUser,
      to: user?.role === "admin" ? "/admin/customer-service" : "/customer-service",
    },
    {
      id: "complaints",
      label: lang === "ar" ? "صندوق الشكاوى" : "Complaint queue",
      detail: t.activeComplaints,
      value: complaints.filter((complaint) => getComplaintWorkflowState(complaint).stage !== "closed").length,
      icon: FiMessageSquare,
      to: `${workspaceBasePath}/complaints`,
    },
    {
      id: "new_complaint",
      label: t.complaintDesk,
      detail: t.tabComplaint,
      value: activeCustomerComplaints.length,
      icon: FiPlusCircle,
      disabled: !canManageCustomerServiceIntake,
      to: newComplaintPath,
    },
    {
      id: "order",
      label: t.orderDesk,
      detail: t.linkedOrders,
      value: customerOrders.length,
      icon: FiPlusCircle,
      disabled: !canCreateCustomerServiceOrders,
      to: `${workspaceBasePath}/new-order`,
    },
    {
      id: "returns",
      label: t.returnsDesk,
      detail: t.openReturns,
      value: openCustomerReturns.length,
      icon: FiRotateCcw,
      to: user?.role === "admin" ? operationsReturnsPath : `${workspaceBasePath}/returns`,
    },
    {
      id: "followup",
      label: t.followupDesk,
      detail: t.activeCase,
      value: complaints.length,
      icon: FiClipboard,
      to: `${workspaceBasePath}/follow-up`,
    },
  ].filter((item) => !item.disabled);

  const selectedOrderReference = customerOrders.find(
    (order) => String(order.id) === String(draft.linkedOrderId)
  );

  const requiresCustomerContext = doesCustomerServiceTabRequireContext(activeTab);

  if (!hasSearched && activeTab === "profile" && isCustomerServiceRoute) {
    return (
      <section className="workspace-page customer-service-workspace">
        <CustomerServiceHome
          attentionCount={complaintAttentionCount}
          basePath={workspaceBasePath}
          complaintSummary={complaintSummary}
          loading={loading || lookupLoading}
          query={searchQuery}
          t={t}
          onQueryChange={setSearchQuery}
          onSearch={onSearchCustomerFile}
        />
      </section>
    );
  }

  if (!hasSearched && requiresCustomerContext) {
    return (
      <section className="workspace-page customer-service-workspace cs-search-only-workspace">
        <CustomerSearchEntry
          disabled={!String(searchQuery || "").trim()}
          loading={lookupLoading}
          mode={activeTab}
          query={searchQuery}
          t={t}
          onChange={setSearchQuery}
          onSubmit={onSearchCustomerFile}
        />
      </section>
    );
  }

  if (activeTab === "complaints") {
    return (
      <section className="workspace-page customer-service-workspace">
        <ComplaintQueuePanel
          canAssignManager={["admin", "operations_manager"].includes(user?.role)}
          canCreate={canManageCustomerServiceIntake}
          canManageWorkflow={["admin", "operations_manager"].includes(user?.role)}
          complaints={complaints}
          lang={lang}
          loading={loading}
          managerOptions={complaintManagerOptions}
          updatingComplaintId={updatingComplaintId}
          onAction={onComplaintAction}
          onAssignManager={onAssignComplaintManager}
          onCreateNew={() => navigate(newComplaintPath)}
          onOpenCustomer={(complaint) => {
            const phone = normalizeSaudiPhoneNumber(
              complaint.phone || complaint.customerPhone || complaint.order?.phone
            );
            if (phone) navigate(`${workspaceBasePath}/customer-file/${encodeURIComponent(phone)}`);
          }}
          today={todayString()}
        />
      </section>
    );
  }

  return (
    <section className="workspace-page customer-service-workspace">
      <section className="cs-hero-panel">
        <div>
          <p className="eyebrow">{t.deskTitle}</p>
          <h1>{t.title}</h1>
          <p className="muted">{t.subtitle}</p>
        </div>
        <div className="cs-command-actions">
          <button
            className="btn-light"
            disabled={!customerFilePhone || lookupLoading}
            onClick={onRefreshCustomerFile}
            type="button"
          >
            <FiRefreshCw aria-hidden="true" />
            {lookupLoading ? "..." : t.refresh}
          </button>
          {customerFilePath ? (
            <Link className="btn-light" to={customerFilePath}>
              <FiFileText aria-hidden="true" /> {t.openCustomerFile}
            </Link>
          ) : null}
        </div>
      </section>

      <section className="cs-command-bar">
        <form className="cs-search-field" onSubmit={onSearchCustomerFile}>
          <label htmlFor="customer-service-query">{t.searchLabel}</label>
          <div>
            <FiSearch aria-hidden="true" />
            <input
              id="customer-service-query"
              className="input"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            <button className="btn-primary" disabled={!String(searchQuery || "").trim() || lookupLoading} type="submit">
              {lookupLoading ? "..." : t.searchAction}
            </button>
          </div>
        </form>
        <div className="cs-status-strip">
          <span>
            <FiUser aria-hidden="true" />
            {customerFilePhone ? t.searchStateReady : t.searchStateEmpty}
          </span>
          <span>{t.totalOrders}: {customerOrders.length}</span>
          <span>{t.activeComplaints}: {activeCustomerComplaints.length}</span>
          <span>{t.openReturns}: {openCustomerReturns.length}</span>
        </div>
      </section>

      <section className="cs-workflow-panel">
        <div className="cs-section-heading">
          <h2>{t.chooseWorkflow}</h2>
          <p className="muted">{hasPhoneContext ? t.profileHint : t.customerContextRequired}</p>
        </div>
        <div className="cs-workflow-cards" role="tablist" aria-label={t.title}>
          {actionCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                aria-selected={activeTab === card.id}
                className={`cs-workflow-card${activeTab === card.id ? " is-active" : ""}`}
                key={card.id}
                onClick={() => {
                  if (isCustomerServiceRoute) {
                    navigate(card.to);
                    return;
                  }
                  setActiveTab(card.id);
                }}
                role="tab"
                type="button"
              >
                <Icon aria-hidden="true" />
                <span>{card.label}</span>
                <strong>{card.value}</strong>
                <small>{card.detail}</small>
              </button>
            );
          })}
        </div>
      </section>

      <div className="cs-service-layout">
        <section className="cs-context-panel">
          <div className="cs-section-heading">
            <h2>{t.currentContext}</h2>
            <p className="muted">{t.lookupHint}</p>
          </div>
          <CustomerFile
            complaints={complaints}
            customerFile={customerFile}
            lang={lang}
            loading={lookupLoading}
            onSelectOrder={selectLinkedOrder}
            phone={draft.phone}
            returnOrders={returnOrders}
            selectedOrderId={draft.linkedOrderId}
          />
        </section>

        <section className="cs-work-panel">
          {activeTab === "profile" ? (
            <div className="cs-action-panel cs-neutral-panel">
              <div className="cs-section-heading">
                <h2>{t.actionDesk}</h2>
                <p className="muted">
                  {hasPhoneContext ? t.profileHint : t.customerContextRequired}
                </p>
              </div>
              <div className="cs-empty-action">
                <FiFileText aria-hidden="true" />
                <p>{hasPhoneContext ? t.profileHint : t.noCustomerFile}</p>
              </div>
            </div>
          ) : null}

          {activeTab === "new_complaint" && canManageCustomerServiceIntake ? (
            <ComplaintIntakeForm
              cityOptions={cityOptions}
              customerOrders={customerOrders}
              draft={draft}
              hasLinkedOrderRequirement={hasLinkedOrderRequirement}
              isComplaintReady={isComplaintReady}
              lang={lang}
              selectedOrderReference={selectedOrderReference}
              setDraft={setDraft}
              submitting={submitting}
              t={{ ...t, complaintHint: hasPhoneContext ? t.complaintHint : t.customerContextRequired }}
              onSelectLinkedOrder={selectLinkedOrder}
              onSubmit={onSubmitComplaint}
            />
          ) : null}

          {activeTab === "order" && canCreateCustomerServiceOrders ? (
            <OrderIntakeForm
              cityOptions={cityOptions}
              creatingOrder={creatingOrder}
              deviceCatalog={deviceCatalog}
              deviceSelection={deviceSelection}
              draft={draft}
              isOrderReady={isOrderReady}
              lang={lang}
              orderDraft={orderDraft}
              orderSources={referenceCatalogs?.orderSources}
              intakeChannels={referenceCatalogs?.intakeChannels}
              t={{ ...t, orderHint: hasPhoneContext ? t.orderHint : t.customerContextRequired }}
              onPhoneChange={onPhoneChange}
              onRegenerateReferences={regenerateReferences}
              onSubmit={onCreateOrder}
              setDeviceSelection={setDeviceSelection}
              setOrderDraft={setOrderDraft}
            />
          ) : null}

          {activeTab === "returns" ? (
            <div className="cs-action-panel cs-returns-panel">
              <div className="cs-section-heading">
                <h2>{t.returnsDesk}</h2>
                <p className="muted">{t.returnsHint}</p>
              </div>
              {openCustomerReturns.length ? (
                <div className="order-reference-panel">
                  {openCustomerReturns.map((order) => (
                    <article className="reference-card cs-return-card" key={`cs-return-${order.id}`}>
                      <span className="reference-label">{t.openReturns}</span>
                      <h3>{getOrderPrimaryReference(order)}</h3>
                      <p>{[order.customerName, order.city, order.status].filter(Boolean).join(" - ") || "—"}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="cs-empty-action">
                  <FiRotateCcw aria-hidden="true" />
                  <p>{t.noOpenReturns}</p>
                </div>
              )}
              {operationsReturnsPath ? (
                <Link className="btn-primary" to={operationsReturnsPath}>
                  {t.viewReturns}
                </Link>
              ) : null}
            </div>
          ) : null}

          {activeTab === "followup" ? (
            <div className="cs-action-panel cs-followup-panel">
              <div className="cs-section-heading">
                <h2>{lang === "ar" ? "سجل الشكاوى" : "Complaint log"}</h2>
                <p className="muted">{t.logStep}</p>
              </div>
              {loading ? (
                <p className="muted">...</p>
              ) : complaints.length ? (
                <div className="order-reference-panel">
                  {complaints.map((complaint) => {
                    const workflow = getComplaintWorkflowState(complaint);
                    const workflowActions = getComplaintWorkflowActions(complaint, lang);
                    return (
                      <div
                        className="reference-card"
                        key={complaint.id || complaint._id || complaint.phone + complaint.createdAt}
                      >
                        <span className="reference-label">{complaint.category || "Complaint"}</span>
                        <h3>{complaint.customerName || complaint.phone || "—"}</h3>
                        <p>{complaint.details || "—"}</p>
                        <div className="coverage-list">
                          <small>{t.assignedTech}: {complaint.assignedTechnicianName || complaint.technicianName || "—"}</small>
                          <small>{t.status}: {getComplaintStageLabel(workflow, lang)}</small>
                        </div>
                        <div className="helper-actions">
                          {workflowActions.map((action) => (
                            <button
                              className="btn-secondary"
                              disabled={updatingComplaintId === String(complaint.id)}
                              key={action.key}
                              type="button"
                              onClick={() => onComplaintAction(complaint, action.key)}
                            >
                              {action.label}
                            </button>
                          ))}
                          {workflow.stage !== "closed" ? (
                            <button
                              className="btn-primary"
                              disabled={updatingComplaintId === String(complaint.id)}
                              type="button"
                              onClick={() => onComplaintAction(complaint, "close")}
                            >
                              {t.close}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="muted">{t.empty}</p>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </section>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import coreRepository from "../repositories/coreRepository";
import customerServiceRepository from "../repositories/customerServiceRepository";
import { normalizeSaudiPhoneNumber } from "../services/api";
import {
  buildDevicePayloadText,
} from "../utils/deviceCatalog";
import { resolveComplaintWorkflowTransition } from "../utils/complaintWorkflow";
import { getCustomerServiceDataNeeds } from "../utils/complaintQueue";
import { getOrderPrimaryReference, todayString } from "../utils/internalOrders";

const fallbackDeviceCatalog = [
  { id: "split", name: "مكيف سبليت" },
  { id: "window", name: "مكيف شباك" },
  { id: "concealed", name: "مكيف مخفي" },
  { id: "package", name: "مكيف دولابي / باكيج" },
];

const padDatePart = (value, length = 2) => String(value).padStart(length, "0");

export const createCustomerServiceReferences = (now = new Date()) => {
  const datePart = [
    padDatePart(now.getFullYear() % 100),
    padDatePart(now.getMonth() + 1),
    padDatePart(now.getDate()),
  ].join("");
  const timePart = [
    padDatePart(now.getHours()),
    padDatePart(now.getMinutes()),
    padDatePart(now.getSeconds()),
  ].join("");
  const randomPart = Math.random().toString(36).slice(2, 5).toUpperCase();
  return {
    soId: `CS-${datePart}-${timePart}-${randomPart}`,
    woId: `WO-${datePart}-${timePart}-${randomPart}`,
  };
};

const createComplaintDraft = () => ({
  phone: "",
  customerName: "",
  category: "service_quality",
  sourceChannel: "phone",
  urgency: "normal",
  contactPreference: "phone",
  preferredResolution: "call_customer",
  followUpDate: todayString(),
  city: "",
  cityCode: "",
  address: "",
  details: "",
  linkedOrderId: "",
});

const createOrderDraft = () => ({
  ...createCustomerServiceReferences(),
  phone: "",
  secondaryPhone: "",
  whatsappPhone: "",
  customerName: "",
  city: "",
  cityCode: "",
  district: "",
  address: "",
  landmark: "",
  mapLink: "",
  orderSourceCode: "customer_service",
  intakeChannelCode: "phone",
  importMethodCode: "manual",
  serviceDate: todayString(),
  preferredTime: "09:00",
  priority: "normal",
  deliveryType: "none",
  workMode: "installation",
  notes: "",
});

const createViewModelError = (code, message) =>
  Object.assign(new Error(message || code), { code });

const buildComplaintOrderContext = (order) => ({
  customerName: order?.customerName || order?.customer || "",
  city: order?.city || order?.shippingCity || "",
  address: order?.addressText || order?.address || order?.shippingAddress || "",
});

export default function useCustomerServiceViewModel({ initialTab = "profile", includeComplaintManagers = false, lang = "ar" } = {}) {
  const [customerFile, setCustomerFile] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [complaints, setComplaints] = useState([]);
  const [returnOrders, setReturnOrders] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [referenceCatalogs, setReferenceCatalogs] = useState({
    cities: [], orderSources: [], intakeChannels: [], importMethods: [], deviceTypes: [],
  });
  const [draft, setDraft] = useState(createComplaintDraft);
  const [orderDraft, setOrderDraft] = useState(createOrderDraft);
  const [deviceSelection, setDeviceSelection] = useState([
    { id: "device-0", name: "", quantity: 1 },
  ]);
  const [loading, setLoading] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [updatingComplaintId, setUpdatingComplaintId] = useState("");
  const [error, setError] = useState(null);

  const deviceCatalog = useMemo(() => {
    const remote = Array.isArray(referenceCatalogs.deviceTypes) ? referenceCatalogs.deviceTypes : [];
    if (!remote.length) return fallbackDeviceCatalog;
    return remote.map((item) => ({ ...item, id: item.code, name: lang === "ar" ? item.nameAr : item.nameEn }));
  }, [lang, referenceCatalogs.deviceTypes]);

  const customerOrders = useMemo(
    () => (Array.isArray(customerFile?.orders) ? customerFile.orders : []),
    [customerFile]
  );
  const selectedLinkedOrder = useMemo(
    () =>
      customerOrders.find(
        (order) => String(order.id) === String(draft.linkedOrderId)
      ) || null,
    [customerOrders, draft.linkedOrderId]
  );

  const loadComplaints = useCallback(async () => {
    const complaintList = await customerServiceRepository.listComplaints();
    setComplaints(complaintList);
    return complaintList;
  }, []);

  const loadReturns = useCallback(async () => {
    const orders = await customerServiceRepository.listOpenReturns({ pageSize: 200, maxPages: 8 });
    setReturnOrders(orders);
    return orders;
  }, []);

  const loadTechnicians = useCallback(async () => {
    const data = await coreRepository.operations.getReferenceData();
    const rows = Array.isArray(data?.technicians) ? data.technicians : [];
    setTechnicians(rows);
    return rows;
  }, []);

  const loadReferenceCatalogs = useCallback(async () => {
    const data = await coreRepository.orderIntake.getReferenceData();
    setReferenceCatalogs(data);
    return data;
  }, []);

  const syncPhoneContext = useCallback((value) => {
    setDraft((current) => ({ ...current, phone: value, linkedOrderId: "" }));
    setOrderDraft((current) => ({ ...current, phone: value }));
  }, []);

  const applyCustomerFileContext = useCallback(
    (file, { keepExistingDraft = true } = {}) => {
      const profile = file?.profile || null;
      const firstOrder = Array.isArray(file?.orders) ? file.orders[0] : null;
      const nextCustomerName =
        profile?.customerName || firstOrder?.customerName || "";
      const nextCity = profile?.city || firstOrder?.city || "";
      const nextDistrict = profile?.district || firstOrder?.district || "";
      const nextAddress =
        profile?.addressText ||
        firstOrder?.addressText ||
        firstOrder?.address ||
        "";
      const nextMapLink = firstOrder?.mapLink || "";

      setCustomerFile(file);
      if (Array.isArray(file?.complaints) && file.complaints.length) {
        setComplaints((current) => {
          const next = new Map(
            (Array.isArray(current) ? current : []).map((item) => [
              String(item.id || item.requestNumber || item.createdAt),
              item,
            ])
          );
          file.complaints.forEach((item) => {
            next.set(
              String(item.id || item.requestNumber || item.createdAt),
              item
            );
          });
          return Array.from(next.values());
        });
      }
      setDraft((current) => ({
        ...current,
        customerName:
          keepExistingDraft && current.customerName
            ? current.customerName
            : nextCustomerName,
        city: keepExistingDraft && current.city ? current.city : nextCity,
        address:
          keepExistingDraft && current.address ? current.address : nextAddress,
        linkedOrderId: current.linkedOrderId || String(firstOrder?.id || ""),
      }));
      setOrderDraft((current) => ({
        ...current,
        phone: normalizeSaudiPhoneNumber(current.phone || draft.phone),
        customerName:
          keepExistingDraft && current.customerName
            ? current.customerName
            : nextCustomerName,
        city: keepExistingDraft && current.city ? current.city : nextCity,
        district:
          keepExistingDraft && current.district ? current.district : nextDistrict,
        address:
          keepExistingDraft && current.address ? current.address : nextAddress,
        mapLink: keepExistingDraft && current.mapLink ? current.mapLink : nextMapLink,
      }));
    },
    [draft.phone]
  );

  useEffect(() => {
    let active = true;
    const loadData = async () => {
      setLoading(true);
      try {
        const needs = getCustomerServiceDataNeeds(initialTab);
        const loaders = [loadComplaints(), loadReferenceCatalogs()];
        if (needs.returns) loaders.push(loadReturns());
        if (needs.technicians || includeComplaintManagers) loaders.push(loadTechnicians());
        await Promise.all(loaders);
      } catch (nextError) {
        if (active) setError(nextError);
      } finally {
        if (active) setLoading(false);
      }
    };
    loadData();
    return () => {
      active = false;
    };
  }, [includeComplaintManagers, initialTab, loadComplaints, loadReferenceCatalogs, loadReturns, loadTechnicians]);

  useEffect(() => {
    if (!customerOrders.length || draft.linkedOrderId) return;
    setDraft((current) => {
      if (current.linkedOrderId) return current;
      const firstOrder = customerOrders[0];
      const context = buildComplaintOrderContext(firstOrder);
      return {
        ...current,
        ...context,
        customerName: context.customerName || current.customerName,
        city: context.city || current.city,
        address: context.address || current.address,
        linkedOrderId: String(firstOrder?.id || ""),
      };
    });
  }, [customerOrders, draft.linkedOrderId]);

  useEffect(() => {
    if (!orderDraft.city || orderDraft.cityCode || !referenceCatalogs.cities.length) return;
    const normalizedCity = String(orderDraft.city).trim().toLocaleLowerCase();
    const match = referenceCatalogs.cities.find((city) =>
      [city.nameAr, city.nameEn, ...(city.aliases || [])]
        .some((value) => String(value || "").trim().toLocaleLowerCase() === normalizedCity)
    );
    if (match) setOrderDraft((current) => ({ ...current, cityCode: match.code }));
  }, [orderDraft.city, orderDraft.cityCode, referenceCatalogs.cities]);

  const searchCustomerFile = useCallback(
    async (queryValue = searchQuery) => {
      const query = String(queryValue || "").trim();
      if (!query) return null;
      setHasSearched(true);
      setLookupLoading(true);
      try {
        const file = await customerServiceRepository.getCustomerFileByQuery(
          query
        );
        applyCustomerFileContext(file, { keepExistingDraft: false });
        const phone = normalizeSaudiPhoneNumber(file?.phone || query);
        if (phone) {
          syncPhoneContext(phone);
        }
        return file;
      } finally {
        setLookupLoading(false);
      }
    },
    [applyCustomerFileContext, searchQuery, syncPhoneContext]
  );

  const onPhoneChange = useCallback((value) => {
    syncPhoneContext(value);
  }, [syncPhoneContext]);

  const selectLinkedOrder = useCallback(
    (orderId) => {
      const selectedOrder =
        customerOrders.find((order) => String(order.id) === String(orderId)) ||
        null;
      const context = buildComplaintOrderContext(selectedOrder);
      setDraft((current) => ({
        ...current,
        customerName: context.customerName || current.customerName,
        city: context.city || current.city,
        address: context.address || current.address,
        linkedOrderId: String(orderId || ""),
      }));
    },
    [customerOrders]
  );

  const submitComplaint = useCallback(
    async ({ actorRole = "customer_service" } = {}) => {
      const phone = normalizeSaudiPhoneNumber(draft.phone);
      if (
        !phone ||
        !draft.customerName ||
        !draft.city ||
        !draft.address ||
        !draft.category ||
        !draft.sourceChannel ||
        !draft.urgency ||
        !draft.contactPreference ||
        !draft.preferredResolution ||
        !draft.followUpDate ||
        !draft.details
      ) {
        throw createViewModelError("required");
      }
      if (customerOrders.length && !draft.linkedOrderId) {
        throw createViewModelError("linked_order_required");
      }

      setSubmitting(true);
      try {
        await customerServiceRepository.createComplaint({
          phone,
          customerName: draft.customerName,
          category: draft.category,
          complaintChannel: draft.sourceChannel,
          urgency: draft.urgency,
          contactPreference: draft.contactPreference,
          preferredResolution: draft.preferredResolution,
          followUpDate: draft.followUpDate,
          city: draft.city,
          address: draft.address,
          details: draft.details,
          linkedOrderId: draft.linkedOrderId,
          linkedOrderReference: selectedLinkedOrder
            ? getOrderPrimaryReference(selectedLinkedOrder)
            : "",
          createdByRole: actorRole,
        });
        setDraft((current) => ({
          ...createComplaintDraft(),
          phone: current.phone,
          customerName: current.customerName,
          city: current.city,
          address: current.address,
          linkedOrderId: current.linkedOrderId,
        }));
        await loadComplaints();
      } finally {
        setSubmitting(false);
      }
    },
    [customerOrders.length, draft, loadComplaints, selectedLinkedOrder]
  );

  const createCustomerOrder = useCallback(async () => {
    const phone = normalizeSaudiPhoneNumber(orderDraft.phone || draft.phone);
    const customerName = String(orderDraft.customerName || draft.customerName || "").trim();
    const selectedDevices = deviceSelection.filter(
      (item) => item?.name && Number(item.quantity || 1) > 0
    );
    if (
      !phone ||
      !customerName ||
      !orderDraft.city ||
      !orderDraft.cityCode ||
      !orderDraft.district ||
      !orderDraft.address ||
      !orderDraft.orderSourceCode ||
      !orderDraft.intakeChannelCode ||
      !orderDraft.serviceDate ||
      !orderDraft.preferredTime ||
      !selectedDevices.length
    ) {
      throw createViewModelError("order_required");
    }

    setCreatingOrder(true);
    try {
      await customerServiceRepository.createOrder({
        sourceChannel: orderDraft.orderSourceCode || "customer_service",
        orderSourceCode: orderDraft.orderSourceCode || "customer_service",
        intakeChannelCode: orderDraft.intakeChannelCode || "phone",
        importMethodCode: orderDraft.importMethodCode || "manual",
        cityCode: orderDraft.cityCode,
        soId: orderDraft.soId,
        woId: orderDraft.woId,
        customer: customerName,
        phone,
        secondaryPhone: normalizeSaudiPhoneNumber(orderDraft.secondaryPhone),
        whatsappPhone: normalizeSaudiPhoneNumber(orderDraft.whatsappPhone || phone),
        installationDate:
          orderDraft.workMode === "installation" ? orderDraft.serviceDate : "",
        deliveryDate:
          orderDraft.workMode === "delivery" ? orderDraft.serviceDate : "",
        preferredTime: orderDraft.preferredTime,
        devices: buildDevicePayloadText(selectedDevices),
        deviceItems: selectedDevices.map((item) => ({ code: item.deviceTypeCode, acType: item.acType, name: item.name, quantity: Number(item.quantity) || 1 })),
        bundledItems: selectedDevices.reduce(
          (sum, item) => sum + (Number(item.quantity) || 1),
          0
        ),
        status: "Scheduled",
        shippingCity: orderDraft.city,
        district: orderDraft.district,
        shippingAddress: [orderDraft.district, orderDraft.address].filter(Boolean).join(" - "),
        addressText: orderDraft.address,
        landmark: orderDraft.landmark,
        mapLink: orderDraft.mapLink,
        deliveryType: orderDraft.workMode === "delivery" ? orderDraft.deliveryType || "standard" : "none",
        priority: orderDraft.priority,
        notes: orderDraft.notes,
        chatLog: [
          `Created from ${orderDraft.orderSourceCode || "customer_service"} via ${orderDraft.intakeChannelCode || "phone"} by customer service as ${orderDraft.workMode}.`,
          orderDraft.notes ? `Order notes: ${orderDraft.notes}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      });
      setOrderDraft((current) => ({
        ...createOrderDraft(),
        phone,
        customerName,
        city: current.city,
        cityCode: current.cityCode,
        district: current.district,
        address: current.address,
        landmark: current.landmark,
        mapLink: current.mapLink,
        orderSourceCode: "customer_service",
        intakeChannelCode: current.intakeChannelCode || "phone",
        importMethodCode: "manual",
      }));
      setDeviceSelection([{ id: "device-0", name: "", quantity: 1 }]);
      await searchCustomerFile(phone);
    } finally {
      setCreatingOrder(false);
    }
  }, [deviceSelection, draft.customerName, draft.phone, orderDraft, searchCustomerFile]);

  const updateComplaintWorkflow = useCallback(
    async (complaint, actionKey, note = "") => {
      const transition = resolveComplaintWorkflowTransition(
        complaint,
        actionKey
      );
      if (!transition || !complaint?.id) return false;

      setUpdatingComplaintId(String(complaint.id));
      try {
        await customerServiceRepository.updateComplaintWorkflow(complaint.id, {
          complaintStatus: transition.complaintStatus,
          complaintStage: transition.complaintStage,
          version: complaint.version,
          note: String(note || "").trim(),
        });
        await loadComplaints();
        return true;
      } finally {
        setUpdatingComplaintId("");
      }
    },
    [loadComplaints]
  );

  const assignComplaintManager = useCallback(
    async (complaint, managerTechnicianId, note = "") => {
      if (!complaint?.id || !managerTechnicianId) return false;
      setUpdatingComplaintId(String(complaint.id));
      try {
        await customerServiceRepository.assignComplaintManager(complaint.id, {
          managerTechnicianId,
          version: complaint.version,
          note: String(note || "").trim(),
        });
        await loadComplaints();
        return true;
      } finally {
        setUpdatingComplaintId("");
      }
    },
    [loadComplaints]
  );

  const regenerateReferences = useCallback(() => {
    setOrderDraft((current) => ({
      ...current,
      ...createCustomerServiceReferences(),
    }));
  }, []);

  return {
    customerFile,
    searchQuery,
    hasSearched,
    complaints,
    returnOrders,
    technicians,
    referenceCatalogs,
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
    customerOrders,
    selectedLinkedOrder,
    setDraft,
    setOrderDraft,
    setDeviceSelection,
    setSearchQuery,
    loadComplaints,
    refreshCustomerFile: searchCustomerFile,
    searchCustomerFile,
    onPhoneChange,
    selectLinkedOrder,
    submitComplaint,
    createCustomerOrder,
    updateComplaintWorkflow,
    assignComplaintManager,
    regenerateReferences,
    clearError: () => setError(null),
  };
}

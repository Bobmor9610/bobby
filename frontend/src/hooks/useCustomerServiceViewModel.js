import { useCallback, useEffect, useMemo, useState } from "react";
import coreRepository from "../repositories/coreRepository";
import customerServiceRepository from "../repositories/customerServiceRepository";
import { normalizeSaudiPhoneNumber } from "../services/api";
import {
  buildDevicePayloadText,
  readStoredDeviceCatalog,
} from "../utils/deviceCatalog";
import { resolveComplaintWorkflowTransition } from "../utils/complaintWorkflow";
import { getOrderPrimaryReference, todayString } from "../utils/internalOrders";
import { doesTechnicianCoverCity } from "../utils/technicianCoverage";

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
  district: "",
  address: "",
  landmark: "",
  mapLink: "",
  technicianId: "",
  sourceChannel: "customer_service",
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

export default function useCustomerServiceViewModel() {
  const [customerFile, setCustomerFile] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [complaints, setComplaints] = useState([]);
  const [returnOrders, setReturnOrders] = useState([]);
  const [technicians, setTechnicians] = useState([]);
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
    const stored = readStoredDeviceCatalog();
    return stored.length ? stored : fallbackDeviceCatalog;
  }, []);

  const customerOrders = useMemo(
    () => (Array.isArray(customerFile?.orders) ? customerFile.orders : []),
    [customerFile]
  );
  const assignableTechnicians = useMemo(
    () =>
      (technicians || []).filter((technician) => {
        if (!orderDraft.city) return true;
        return doesTechnicianCoverCity(
          technician.coverageKeys || technician.zone,
          orderDraft.city
        );
      }),
    [orderDraft.city, technicians]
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
    const data = await coreRepository.operations.getDashboard({
      includeOrders: false,
    });
    const rows = Array.isArray(data?.technicians) ? data.technicians : [];
    setTechnicians(rows);
    return rows;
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
        await Promise.all([loadComplaints(), loadReturns(), loadTechnicians()]);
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
  }, [loadComplaints, loadReturns, loadTechnicians]);

  useEffect(() => {
    if (!orderDraft.technicianId || !orderDraft.city) return;
    const selected = technicians.find(
      (technician) => String(technician.id) === String(orderDraft.technicianId)
    );
    if (
      selected &&
      !doesTechnicianCoverCity(selected.coverageKeys || selected.zone, orderDraft.city)
    ) {
      setOrderDraft((current) => ({ ...current, technicianId: "" }));
    }
  }, [orderDraft.city, orderDraft.technicianId, technicians]);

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
      !orderDraft.district ||
      !orderDraft.address ||
      !orderDraft.technicianId ||
      !orderDraft.sourceChannel ||
      !orderDraft.serviceDate ||
      !orderDraft.preferredTime ||
      !selectedDevices.length
    ) {
      throw createViewModelError("order_required");
    }

    setCreatingOrder(true);
    try {
      await customerServiceRepository.createOrder({
        sourceChannel: orderDraft.sourceChannel || "customer_service",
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
        technicianId: orderDraft.technicianId,
        deliveryType: orderDraft.workMode === "delivery" ? orderDraft.deliveryType || "standard" : "none",
        priority: orderDraft.priority,
        notes: orderDraft.notes,
        chatLog: [
          `Created from ${orderDraft.sourceChannel || "customer_service"} by customer service as ${orderDraft.workMode}.`,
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
        district: current.district,
        address: current.address,
        landmark: current.landmark,
        mapLink: current.mapLink,
        technicianId: "",
        sourceChannel: "customer_service",
      }));
      setDeviceSelection([{ id: "device-0", name: "", quantity: 1 }]);
      await searchCustomerFile(phone);
    } finally {
      setCreatingOrder(false);
    }
  }, [deviceSelection, draft.customerName, draft.phone, orderDraft, searchCustomerFile]);

  const updateComplaintWorkflow = useCallback(
    async (complaint, actionKey) => {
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
    assignableTechnicians,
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
    regenerateReferences,
    clearError: () => setError(null),
  };
}

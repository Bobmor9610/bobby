function text(value, max = 4000) {
  return String(value ?? "").trim().slice(0, max);
}

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function mapComplaintCase(row = {}) {
  const numericId = positiveId(row.id);
  const reference = text(row.reference, 120) || (numericId ? `CMP-${numericId}` : "");
  const assignedTechnicianId = positiveId(row.assigned_technician_id);
  const assignedManagerTechnicianId = positiveId(row.assigned_manager_technician_id);
  return {
    id: numericId ? `CMP-${numericId}` : reference,
    numericId,
    projectId: positiveId(row.project_id),
    projectSiteId: positiveId(row.project_site_id),
    requestNumber: reference,
    customerName: text(row.customer_name, 160),
    phone: text(row.customer_phone, 40),
    customerPhone: text(row.customer_phone, 40),
    city: text(row.city, 120),
    addressText: text(row.address_text, 1000),
    category: text(row.category, 120) || "other",
    channel: text(row.channel, 60),
    urgency: text(row.urgency, 40) || "normal",
    contactPreference: text(row.contact_preference, 40) || "phone",
    preferredResolution: text(row.preferred_resolution, 120),
    details: text(row.details),
    status: text(row.status, 60) || "open",
    complaintStatus: text(row.status, 60) || "open",
    complaintStage: text(row.stage, 60) || "customer_service",
    stage: text(row.stage, 60) || "customer_service",
    followUpDate: text(row.follow_up_date, 10),
    linkedOrderId: positiveId(row.linked_service_order_id) ? String(row.linked_service_order_id) : "",
    linkedOrderReference: text(row.linked_order_reference, 120),
    assignedManagerTechnicianId: assignedManagerTechnicianId ? String(assignedManagerTechnicianId) : "",
    assignedManagerTechnicianName: text(row.assigned_manager_technician_name, 160),
    assignedTechnicianId: assignedTechnicianId ? String(assignedTechnicianId) : "",
    assignedTechnicianName: text(row.assigned_technician_name, 160),
    technicianName: text(row.assigned_technician_name, 160),
    version: Math.max(1, Number(row.version) || 1),
    createdAt: text(row.created_at, 40),
    updatedAt: text(row.updated_at, 40),
  };
}

export function createComplaintsService({ store } = {}) {
  if (!store) throw new Error("Complaint store is required");

  async function list({ phone = "", limit = 250 } = {}) {
    const result = await store.listCases({ phone, limit });
    return (result?.results || result || []).map(mapComplaintCase);
  }

  async function listManagerQueue({ managerTechnicianId, limit = 50 } = {}) {
    const managerId = positiveId(managerTechnicianId);
    if (!managerId) throw new Error("Regional manager technician id is required");
    const result = await store.listCases({ managerTechnicianId: managerId, limit });
    return (result?.results || result || []).map(mapComplaintCase);
  }

  async function create({ caseData = {}, actor = {} } = {}) {
    const result = await store.createCase({ caseData, actor });
    return {
      ...result,
      complaint: result?.complaint ? mapComplaintCase(result.complaint) : null,
    };
  }

  async function transition({ complaintId, expectedVersion, status, stage, note = "", actor = {} } = {}) {
    const id = positiveId(String(complaintId || "").replace(/^CMP-/i, ""));
    if (!id) throw new Error("Valid complaint id is required");
    if (!positiveId(expectedVersion)) throw new Error("Complaint version is required");
    const actionNote = String(note ?? "").trim();
    if (!actionNote || actionNote.length > 4000) {
      const error = new Error("Complaint action note is required and must not exceed 4000 characters");
      error.code = "22023";
      throw error;
    }
    const result = await store.transitionCase({
      complaintId: id,
      expectedVersion: Number(expectedVersion),
      status: text(status, 60),
      stage: text(stage, 60),
      note: actionNote,
      actor,
    });
    return {
      ...result,
      complaint: result?.complaint ? mapComplaintCase(result.complaint) : null,
    };
  }


  async function assignManager({ complaintId, expectedVersion, managerTechnicianId, note = "", actor = {} } = {}) {
    const id = positiveId(String(complaintId || "").replace(/^CMP-/i, ""));
    const managerId = positiveId(managerTechnicianId);
    if (!id) throw new Error("Valid complaint id is required");
    if (!positiveId(expectedVersion)) throw new Error("Complaint version is required");
    if (!managerId) throw new Error("Regional manager is required");
    if (!text(note, 2000)) throw new Error("Assignment note is required");
    const result = await store.assignManager({
      complaintId: id,
      expectedVersion: Number(expectedVersion),
      managerTechnicianId: managerId,
      note: text(note, 2000),
      actor,
    });
    return {
      ...result,
      complaint: result?.complaint ? mapComplaintCase(result.complaint) : null,
    };
  }

  return { list, listManagerQueue, create, transition, assignManager };
}

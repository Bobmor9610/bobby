export function getComplaintWorkflowState(complaint = {}) {
  const complaintStatus = String(
    complaint.complaintStatus || complaint.status || "open"
  )
    .trim()
    .toLowerCase();
  const complaintStage = String(
    complaint.complaintStage || complaint.stage || "customer_service"
  )
    .trim()
    .toLowerCase();
  const hasAssignedTechnician = Boolean(
    complaint.assignedTechnicianId ||
      complaint.assignedTechnicianName ||
      complaint.technicianName
  );

  if (
    complaintStatus === "closed" ||
    complaintStatus === "closed_by_customer_service" ||
    complaintStage === "closed"
  ) {
    return {
      status: "closed",
      stage: "closed",
      isAssigned: hasAssignedTechnician,
      nextAction: "closed",
    };
  }

  if (
    complaintStatus === "assigned_to_manager"
  ) {
    return {
      status: "assigned_to_manager",
      stage: "technician_manager",
      isAssigned: true,
      nextAction: "manager_handling",
    };
  }

  if (
    complaintStage === "technician_manager" ||
    complaintStatus === "pending_manager_review"
  ) {
    return {
      status: "pending_manager_review",
      stage: "technician_manager",
      isAssigned: true,
      nextAction: "manager_review",
    };
  }

  if (
    complaintStage === "technician" ||
    complaintStatus === "assigned_to_technician"
  ) {
    return {
      status: "assigned_to_technician",
      stage: "technician",
      isAssigned: true,
      nextAction: "technician_work",
    };
  }

  if (
    complaintStage === "customer_service" ||
    complaintStatus === "open" ||
    complaintStatus === "new"
  ) {
    return {
      status: complaintStatus || "open",
      stage: "customer_service",
      isAssigned: hasAssignedTechnician,
      nextAction: hasAssignedTechnician
        ? "assign_to_technician"
        : "needs_technician_assignment",
    };
  }

  return {
    status: complaintStatus || "open",
    stage: complaintStage || "customer_service",
    isAssigned: hasAssignedTechnician,
    nextAction: "needs_technician_assignment",
  };
}

export function getComplaintWorkflowActions(complaint = {}, lang = "ar") {
  const state = getComplaintWorkflowState(complaint);
  if (state.status === "assigned_to_manager") {
    return [{ key: "assign_to_technician", label: lang === "ar" ? "متابعة معالجة الطلب المرتبط" : "Follow linked-order handling" }];
  }
  const stage = state.stage || "customer_service";
  const labels = {
    assign_to_technician:
      lang === "ar" ? "متابعة معالجة الطلب المرتبط" : "Follow linked-order handling",
    send_to_manager:
      lang === "ar" ? "رفع لمراجعة المعالجة" : "Send for operations/customer service review",
    close: lang === "ar" ? "إغلاق الشكوى" : "Close complaint",
  };

  if (stage === "customer_service") {
    return [
      { key: "assign_to_technician", label: labels.assign_to_technician },
    ];
  }

  if (stage === "technician") {
    return [{ key: "send_to_manager", label: labels.send_to_manager }];
  }

  if (stage === "technician_manager") {
    return [{ key: "close", label: labels.close }];
  }

  return [];
}

export function resolveComplaintWorkflowTransition(
  complaint = {},
  actionKey = ""
) {
  const normalizedAction = String(actionKey || "")
    .trim()
    .toLowerCase();

  if (normalizedAction === "assign_to_technician") {
    return {
      complaintStatus: "assigned_to_technician",
      complaintStage: "technician",
    };
  }

  if (normalizedAction === "send_to_manager") {
    return {
      complaintStatus: "pending_manager_review",
      complaintStage: "technician_manager",
    };
  }

  if (normalizedAction === "close") {
    return { complaintStatus: "closed", complaintStage: "closed" };
  }

  return {
    complaintStatus: complaint.complaintStatus || complaint.status || "open",
    complaintStage:
      complaint.complaintStage || complaint.stage || "customer_service",
  };
}

export function getComplaintStageLabel(state, lang = "ar") {
  const stage = state?.stage || "customer_service";
  const labels = {
    customer_service: lang === "ar" ? "إدارة خدمة العملاء" : "Customer service",
    technician:
      lang === "ar" ? "متابعة معالجة طلب الخدمة" : "Following service-order handling",
    technician_manager:
      lang === "ar" ? "مراجعة المعالجة" : "Operations/customer service review",
    closed: lang === "ar" ? "مغلقة" : "Closed",
  };

  return labels[stage] || (lang === "ar" ? "مفتوحة" : "Open");
}

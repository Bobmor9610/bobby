export function createLocalOperationsCreateOrder({
  appendNotificationsForRoles,
  appendOperationsRemainingSummary,
  buildAuditEntry,
  buildLocalDuplicateMessage,
  delay,
  findDuplicateLocalOrder,
  getActiveAuthUser,
  normalizeManualExcelStyleOrderPayload,
  readState,
  sortOrders,
  writeState,
} = {}) {
  return {
    async createOrder(payload) {
      const activeUser = getActiveAuthUser();
      if (!activeUser || !['admin', 'customer_service'].includes(activeUser.role)) {
        throw new Error('Only admin or customer service can create requests');
      }

      const normalized = normalizeManualExcelStyleOrderPayload(payload);
      if (normalized.error) {
        throw new Error(normalized.error);
      }

      const state = readState();
      const duplicate = findDuplicateLocalOrder(state.orders || [], normalized);
      if (duplicate) {
        throw new Error(buildLocalDuplicateMessage(duplicate, normalized));
      }

      const createdOrder = {
        id: `ORD-${Date.now()}`,
        numericId: Date.now(),
        ...normalized,
        technicianId: String(payload.technicianId || payload.technician_id || '').trim(),
        technicianUserId: '',
        technicianName:
          (state.technicians || []).find((item) => String(item.id) === String(payload.technicianId || payload.technician_id || ''))?.name ||
          '',
        auditLog: [
          buildAuditEntry(
            activeUser.role === 'admin' ? 'admin' : 'customer_service',
            `تم إنشاء الطلب ${normalized.requestNumber} يدويًا بنفس مخطط ملف Excel.`
          ),
        ],
        createdByUserId: activeUser.id,
        createdByName: activeUser.name,
        photos: [],
        extras: null,
        customerAction: 'none',
        rescheduleReason: '',
        cancellationReason: '',
        approvalStatus: 'pending',
        proofStatus: 'pending_review',
        clientSignature: '',
        zamilClosureStatus: 'idle',
        zamilCloseRequestedAt: null,
        zamilOtpCode: '',
        zamilOtpSubmittedAt: null,
        zamilClosedAt: null,
        suspensionReason: '',
        suspensionNote: '',
        suspendedAt: null,
        exceptionStatus: 'none',
      };

      const nextOrders = sortOrders([createdOrder, ...(state.orders || [])]);
      writeState({ ...state, orders: nextOrders });
      appendNotificationsForRoles(state, ['operations_manager'], {
        title: 'طلب جديد',
        body: appendOperationsRemainingSummary(`تم إنشاء الطلب رقم ${normalized.requestNumber} يدويًا وفق جدول Excel.`, nextOrders),
        relatedOrderId: createdOrder.id,
      });
      if (normalized.technicianAssignmentReview?.needsReview) {
        const issueSummary = [
          normalized.technicianAssignmentReview.missingAreaCode
            ? `رمز المنطقة ${normalized.technicianAssignmentReview.areaCode || '-'} غير موجود`
            : '',
          normalized.technicianAssignmentReview.missingTechCode
            ? `رمز الفني ${normalized.technicianAssignmentReview.techCode || '-'} غير موجود`
            : '',
        ]
          .filter(Boolean)
          .join('، ');

        appendNotificationsForRoles(state, ['admin', 'operations_manager'], {
          title: 'مراجعة تعيين الفني مطلوبة',
          body: `الطلب رقم ${normalized.requestNumber} يحتوي على كود تعيين يحتاج مراجعة (${normalized.technicianAssignmentReview.techId || '-'}). ${issueSummary}. يرجى تعيين الفني يدويًا لهذا الطلب.`,
          relatedOrderId: createdOrder.id,
          kind: 'assignment_review',
        });
      }

      return delay({ data: { order: createdOrder } });
    },
  };
}

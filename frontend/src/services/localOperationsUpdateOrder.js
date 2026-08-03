export function createLocalOperationsUpdateOrder({
  ORDER_STATUS_AR_LABELS,
  appendNotificationsForRoles,
  appendOperationsRemainingSummary,
  buildAuditEntry,
  buildLocalDuplicateMessage,
  delay,
  findDuplicateLocalOrder,
  getActiveAuthUser,
  isFastDeliveryCity,
  normalizeAcDetails,
  normalizeDeliveryType,
  normalizeSaudiPhoneNumber,
  nowIso,
  readState,
  writeState,
} = {}) {
  return {
    async updateOrder(orderId, changes = {}) {
      const activeUser = getActiveAuthUser();
      if (!activeUser) {
        throw new Error('Unauthorized');
      }

      const state = readState();
      const currentOrder = (state.orders || []).find((order) => String(order.id) === String(orderId));
      if (!currentOrder) {
        throw new Error('Request not found');
      }

      const nextOrder = { ...currentOrder };
      const previousStatus = String(currentOrder.status || '').trim();

      const setIfPresent = (key, transform = (value) => value) => {
        if (changes[key] !== undefined) {
          nextOrder[key] = transform(changes[key]);
        }
      };

      if (['customer_service', 'admin'].includes(activeUser.role)) {
        [
          ['requestNumber', (v) => String(v || '').trim()],
          ['customerName', (v) => String(v || '').trim()],
          ['phone', (v) => normalizeSaudiPhoneNumber(v)],
          ['secondaryPhone', (v) => normalizeSaudiPhoneNumber(v)],
          ['whatsappPhone', (v) => normalizeSaudiPhoneNumber(v)],
          ['city', (v) => String(v || '').trim()],
          ['district', (v) => String(v || '').trim()],
          ['addressText', (v) => String(v || '').trim()],
          ['landmark', (v) => String(v || '').trim()],
          ['mapLink', (v) => String(v || '').trim()],
          ['sourceChannel', (v) => String(v || '').trim()],
          ['serviceSummary', (v) => String(v || '').trim()],
          ['priority', (v) => String(v || 'normal').trim()],
          ['preferredDate', (v) => String(v || '').trim()],
          ['preferredTime', (v) => String(v || '').trim()],
          ['notes', (v) => String(v || '').trim()],
        ].forEach(([key, transform]) => setIfPresent(key, transform));

        if (changes.deliveryType !== undefined) {
          nextOrder.deliveryType = normalizeDeliveryType(changes.deliveryType);
          if (nextOrder.deliveryType !== 'none') {
            nextOrder.priority = 'urgent';
          }
        }

        if (changes.acDetails !== undefined) {
          nextOrder.acDetails = normalizeAcDetails(changes.acDetails);
        }

        if (changes.customerAction === 'reschedule_requested') {
          nextOrder.customerAction = 'reschedule_requested';
          nextOrder.rescheduleReason = String(changes.rescheduleReason || '').trim();
          nextOrder.status = nextOrder.status === 'completed' ? 'completed' : 'pending';
          nextOrder.auditLog = [
            ...(nextOrder.auditLog || []),
            buildAuditEntry(activeUser.role === 'admin' ? 'admin' : 'customer_service', `طلبت الإدارة إعادة جدولة الطلب. ${nextOrder.rescheduleReason}`),
          ];
        }

        if (changes.status === 'canceled') {
          nextOrder.status = 'canceled';
          nextOrder.customerAction = 'cancel_requested';
          nextOrder.cancellationReason = String(changes.cancellationReason || '').trim();
          nextOrder.canceledAt = nowIso();
          nextOrder.auditLog = [
            ...(nextOrder.auditLog || []),
            buildAuditEntry(activeUser.role === 'admin' ? 'admin' : 'customer_service', `ألغت الإدارة الطلب. ${nextOrder.cancellationReason}`),
          ];
        }
      }

      if (['operations_manager', 'admin'].includes(activeUser.role)) {
        [
          ['scheduledDate', (v) => String(v || '').trim()],
          ['scheduledTime', (v) => String(v || '').trim()],
          ['coordinationNote', (v) => String(v || '').trim()],
          ['priority', (v) => String(v || 'normal').trim()],
          ['preferredDate', (v) => String(v || '').trim()],
          ['preferredTime', (v) => String(v || '').trim()],
          ['notes', (v) => String(v || '').trim()],
        ].forEach(([key, transform]) => setIfPresent(key, transform));

        if (changes.deliveryType !== undefined) {
          nextOrder.deliveryType = normalizeDeliveryType(changes.deliveryType);
          if (nextOrder.deliveryType !== 'none') {
            nextOrder.priority = 'urgent';
          }
        }

        if (changes.status !== undefined) {
          nextOrder.status = String(changes.status || nextOrder.status).trim();
          if (nextOrder.status === 'completed') {
            nextOrder.completedAt = nowIso();
          }
        }

        if (changes.technicianId !== undefined) {
          const technicianId = String(changes.technicianId || '').trim();
          const technician = (state.technicians || []).find((item) => String(item.id) === technicianId);
          nextOrder.technicianId = technicianId;
          nextOrder.technicianName = technician?.name || '';
        }

        if (changes.customerAction !== undefined) {
          nextOrder.customerAction = String(changes.customerAction || 'none').trim();
        }

        if (changes.contactCustomerNote !== undefined) {
          const note = String(changes.contactCustomerNote || '').trim();
          if (note) {
            nextOrder.coordinationNote = [nextOrder.coordinationNote, `اتصل بالعميل: ${note}`].filter(Boolean).join('\n');
          }
        }

        nextOrder.auditLog = [
          ...(nextOrder.auditLog || []),
          buildAuditEntry(
            activeUser.role === 'admin' ? 'admin' : 'operations_manager',
            changes.contactCustomerNote
              ? `${activeUser.role === 'admin' ? 'سجلت الإدارة' : 'سجل مدير العمليات'} تواصلاً مع العميل. ${String(changes.contactCustomerNote || '').trim()}`
              : activeUser.role === 'admin'
                ? 'قامت الإدارة بتحديث تنسيق الموعد أو الحالة.'
                : 'قام مدير العمليات بتحديث تنسيق الموعد أو الحالة.'
          ),
        ];
      }

      if (activeUser.role === 'technician') {
        if (currentOrder.technicianUserId && String(currentOrder.technicianUserId) !== String(activeUser.id)) {
          throw new Error('This task is not assigned to the active technician');
        }

        const touchedKeys = Object.keys(changes || {}).filter((key) => changes[key] !== undefined);
        if (touchedKeys.some((key) => key !== 'clientSignature')) {
          throw new Error('Technicians can only update the client signature from this screen');
        }

        nextOrder.clientSignature = String(changes.clientSignature || '').trim();
        nextOrder.auditLog = [
          ...(nextOrder.auditLog || []),
          buildAuditEntry('technician', 'قام الفني بتحديث توقيع العميل.'),
        ];
      }

      nextOrder.updatedAt = nowIso();

      const duplicate = findDuplicateLocalOrder(state.orders || [], nextOrder, orderId);
      if (duplicate) {
        throw new Error(buildLocalDuplicateMessage(duplicate, nextOrder));
      }

      if (nextOrder.deliveryType === 'express_24h' && !isFastDeliveryCity(nextOrder.city)) {
        throw new Error('Fast delivery is only available in the listed major cities');
      }

      const nextOrders = (state.orders || []).map((order) => (String(order.id) === String(orderId) ? nextOrder : order));
      writeState({ ...state, orders: nextOrders });

      if (['operations_manager', 'admin'].includes(activeUser.role) && changes.status !== undefined && nextOrder.status !== previousStatus) {
        appendNotificationsForRoles(state, ['admin', 'customer_service'], {
          title: 'تم تحديث حالة الطلب',
          body: `تم تحديث حالة الطلب رقم ${nextOrder.requestNumber} إلى ${ORDER_STATUS_AR_LABELS[nextOrder.status] || nextOrder.status}.`,
          relatedOrderId: nextOrder.id,
        });
      }

      if (['operations_manager', 'admin'].includes(activeUser.role) && (changes.scheduledDate !== undefined || changes.scheduledTime !== undefined)) {
        appendNotificationsForRoles(state, ['admin', 'customer_service'], {
          title: 'تم تنسيق موعد الطلب',
          body: `تم تحديد موعد ${nextOrder.requestNumber} بتاريخ ${nextOrder.scheduledDate || '-'} الساعة ${nextOrder.scheduledTime || '-'}.`,
          relatedOrderId: nextOrder.id,
        });
      }

      if (['customer_service', 'admin'].includes(activeUser.role) && nextOrder.status !== previousStatus) {
        appendNotificationsForRoles(state, ['operations_manager'], {
          title: 'تم تحديث حالة الطلب',
          body: appendOperationsRemainingSummary(
            `تم تحديث حالة الطلب رقم ${nextOrder.requestNumber} إلى ${ORDER_STATUS_AR_LABELS[nextOrder.status] || nextOrder.status}.`,
            nextOrders
          ),
          relatedOrderId: nextOrder.id,
        });
      }

      return delay({ data: { order: nextOrder } });
    },
  };
}

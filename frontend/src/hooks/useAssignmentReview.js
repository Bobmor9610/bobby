import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import coreRepository from '../repositories/coreRepository';
import { countAssignmentReviewAcceptEligible, getAssignmentReviewAcceptTarget } from '../utils/assignmentReview';
import { defaultAssignmentSettings, normalizeAssignmentSettings } from '../utils/assignmentSettings';
import { doesTechnicianCoverCity } from '../utils/technicianCoverage';
import { addDaysToDateString, compareTasksForMobile, wait } from '../utils/operations/workspace';

export default function useAssignmentReview({ assignmentReviewQueue, enabled = true, handleAssignOrder, lang, operationalDate, setRateLimitedFor, t, technicians, todayOrders, tomorrowOrders }) {
  const [showAllAssignmentReview, setShowAllAssignmentReview] = useState(false);
  const [rematchingReviewCodes, setRematchingReviewCodes] = useState(false);
  const [rematchAfterOrderId, setRematchAfterOrderId] = useState(0);
  const [previewingAutoAssignment, setPreviewingAutoAssignment] = useState(false);
  const [runningAutoAssignment, setRunningAutoAssignment] = useState(false);
  const [autoAssignmentPreview, setAutoAssignmentPreview] = useState(null);
  const [assignmentSettings, setAssignmentSettings] = useState(defaultAssignmentSettings);
  const [assignmentSettingsLoading, setAssignmentSettingsLoading] = useState(enabled);

  const refreshAssignmentSettings = useCallback(async () => {
    setAssignmentSettingsLoading(true);
    try {
      const data = await coreRepository.operations.getAssignmentSettings();
      const nextSettings = normalizeAssignmentSettings(data?.assignmentSettings || {});
      setAssignmentSettings(nextSettings);
      return nextSettings;
    } finally {
      setAssignmentSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setAssignmentSettingsLoading(false);
      return undefined;
    }
    refreshAssignmentSettings().catch(() => undefined);
    return undefined;
  }, [enabled, refreshAssignmentSettings]);
  useEffect(() => {
    setRematchAfterOrderId(0);
  }, [operationalDate]);
  const assignmentReviewReasonLabels = useMemo(() => ({
    cancelled_auto_assign: t.assignmentReviewReasonCancelled,
    unknown_technician_code: t.assignmentReviewReasonUnknownCode,
    unassigned_with_code: t.assignmentReviewReasonUnassigned,
    invalid_code_parts: t.assignmentReviewReasonInvalid,
    needs_manual_review: t.assignmentReviewReasonManual,
    missing_excel_code: t.assignmentReviewReasonMissingCode,
    uncertain_coverage_match: t.assignmentReviewReasonUncertainCoverage,
  }), [t]);

  const assignmentReviewOrders = useMemo(() => {
    const needles = ['review', 'needs review', 'not found', 'missing', 'غير موجود', 'مراجعة', 'بحاجة مراجعة', 'يحتاج مراجعة', 'إلغاء تعيين', 'إلغاء الإسناد'];
    const local = [...todayOrders, ...tomorrowOrders].filter((order) => !order.technicianId).filter((order) => {
      const code = order.techId || order.techCode || order.areaCode || order.excelTechnicianCode;
      const text = [order.assignmentSource, order.assignmentReason, order.notes, order.techId, order.techCode, order.areaCode, order.techShortName].filter(Boolean).join(' ').toLowerCase();
      return order.assignmentSource === 'excel_code' || order.assignmentSource === 'review_only' || Boolean(code) || needles.some((needle) => text.includes(needle));
    });
    const merged = new Map();
    [...(assignmentReviewQueue || []), ...local].forEach((order) => {
      if (!order?.id) return;
      const existing = merged.get(String(order.id));
      merged.set(String(order.id), existing ? { ...existing, ...order } : order);
    });
    return Array.from(merged.values()).filter((order) => !order.technicianId).sort(compareTasksForMobile);
  }, [assignmentReviewQueue, todayOrders, tomorrowOrders]);

  const assignmentReviewAcceptEligibleCount = useMemo(() => countAssignmentReviewAcceptEligible(assignmentReviewOrders, technicians, {
    canUseTechnician: (technician, code, order) => doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city),
  }), [assignmentReviewOrders, technicians]);

  const handleAcceptReviewOrder = async (order) => {
    const target = getAssignmentReviewAcceptTarget(order, technicians, { canUseTechnician: (technician) => doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city) });
    if (!target.eligible || !target.technician?.id) {
      toast.error(target.blockReason === 'outside_coverage' ? t.assignmentReviewAcceptBlockedCoverage : t.assignmentReviewAcceptNoneEligible);
      return;
    }
    if (await handleAssignOrder(order.id, target.technician.id, { silentSuccess: true })) {
      toast.success(t.assignmentReviewAcceptSaved({ name: target.technician.name, code: target.matchedCode }));
    }
  };

  const handleRematchReviewCodes = async () => {
    try {
      setRematchingReviewCodes(true);
      const payload = {
        dateFrom: operationalDate,
        dateTo: addDaysToDateString(operationalDate, 6),
        ...(rematchAfterOrderId > 0 ? { afterOrderId: rematchAfterOrderId } : {}),
      };
      let rematchData;
      try { rematchData = await coreRepository.operations.rematchExcelCodes(payload); }
      catch (error) {
        if (Number(error?.response?.status || 0) !== 429) throw error;
        setRateLimitedFor(12000);
        toast(lang === 'ar' ? 'الخادم مشغول قليلاً، سأعيد المحاولة الآن.' : 'The server is briefly rate-limited. Retrying now.', { icon: 'ℹ️' });
        await wait(12000);
        rematchData = await coreRepository.operations.rematchExcelCodes(payload);
      }
      const assigned = Number(rematchData?.assignedCount || 0);
      const review = Number(rematchData?.reviewCount || 0);
      const hasMore = rematchData?.hasMoreCandidates === true && Number(rematchData?.nextAfterOrderId || 0) > 0;
      setRematchAfterOrderId(hasMore ? Number(rematchData.nextAfterOrderId) : 0);
      if (assigned > 0) toast.success(lang === 'ar' ? `تم قبول ${assigned} مطابقة من الإكسل${review ? `، و${review} ما زالت تحتاج مراجعة.` : '.'}` : `Accepted ${assigned} Excel match${assigned === 1 ? '' : 'es'}${review ? `; ${review} still need review.` : '.'}`);
      else if (review > 0) toast(lang === 'ar' ? `لم يتم قبول مطابقات جديدة؛ ${review} طلب ما زالت تحتاج مراجعة.` : `No new Excel matches were accepted; ${review} order${review === 1 ? '' : 's'} still need review.`, { icon: 'ℹ️' });
      else if (hasMore) toast(lang === 'ar' ? 'تمت معالجة دفعة، اضغط الزر مرة أخرى لمتابعة بقية الطلبات.' : 'This batch is complete; press the button again to continue.', { icon: 'ℹ️' });
      else toast.success(lang === 'ar' ? 'لا توجد مطابقات جديدة للقبول من الإكسل.' : 'No new Excel matches were available to accept.');
      setRateLimitedFor(8000);
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('operations-updated')), 8000);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر قبول مطابقات الإكسل.' : 'Unable to accept Excel matches.'));
    } finally { setRematchingReviewCodes(false); }
  };

  const runAutoAssignmentRequest = async (payload) => {
    try {
      return await coreRepository.operations.autoAssignOrders(payload);
    } catch (error) {
      if (Number(error?.response?.status || 0) !== 429) throw error;
      setRateLimitedFor(12000);
      toast(lang === 'ar' ? 'الخادم مشغول قليلاً، سأعيد المحاولة الآن.' : 'The server is briefly rate-limited. Retrying now.', { icon: 'ℹ️' });
      await wait(12000);
      return coreRepository.operations.autoAssignOrders(payload);
    }
  };

  const buildAutoAssignmentPayload = (extra = {}) => ({
    dateFrom: operationalDate,
    dateTo: addDaysToDateString(operationalDate, 1),
    ...extra,
  });

  const handlePreviewAutoAssignment = async () => {
    try {
      setPreviewingAutoAssignment(true);
      await refreshAssignmentSettings();
      const data = await runAutoAssignmentRequest(buildAutoAssignmentPayload({ previewOnly: true }));
      setAutoAssignmentPreview(data);
      toast.success(t.autoAssignmentPreviewDone({
        assigned: Number(data?.assignedCount || 0),
        review: Number(data?.reviewCount || 0),
        unassigned: Number(data?.unassignedCount || 0),
      }));
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.autoAssignmentPreviewError);
    } finally {
      setPreviewingAutoAssignment(false);
    }
  };

  const handleRunAutoAssignment = async () => {
    try {
      setRunningAutoAssignment(true);
      const currentSettings = await refreshAssignmentSettings();
      if (!currentSettings?.enabled) {
        toast.error(t.autoAssignmentDisabled);
        return;
      }
      const data = await runAutoAssignmentRequest(buildAutoAssignmentPayload());
      setAutoAssignmentPreview(data);
      toast.success(t.autoAssignmentDone({
        assigned: Number(data?.assignedCount || 0),
        review: Number(data?.reviewCount || 0),
        unassigned: Number(data?.unassignedCount || 0),
      }));
      setRateLimitedFor(8000);
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('operations-updated')), 8000);
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || t.autoAssignmentRunError);
    } finally {
      setRunningAutoAssignment(false);
    }
  };

  return {
    assignmentReviewAcceptEligibleCount,
    assignmentReviewOrders,
    assignmentReviewReasonLabels,
    assignmentSettings,
    assignmentSettingsLoading,
    autoAssignmentPreview,
    handleAcceptReviewOrder,
    handlePreviewAutoAssignment,
    handleRematchReviewCodes,
    handleRunAutoAssignment,
    previewingAutoAssignment,
    rematchingReviewCodes,
    runningAutoAssignment,
    setShowAllAssignmentReview,
    showAllAssignmentReview,
  };
}

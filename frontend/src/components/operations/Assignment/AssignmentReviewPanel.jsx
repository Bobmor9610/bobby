import React from "react";
import { Link } from "react-router-dom";
import { FiCheckCircle, FiPlayCircle, FiSearch, FiSettings } from "react-icons/fi";
import OrderInternalChatPanel from "../../OrderInternalChatPanel";
import { getAssignmentReviewAcceptTarget } from "../../../utils/assignmentReview";
import { doesTechnicianCoverCity } from "../../../utils/technicianCoverage";
import { formatOrderSourceLabel, getOrderTaskDate } from "../../../utils/internalOrders";
import { getOperationsOrderReference, isOperationsAssignmentEligible, suggestTechniciansForOrder } from "../../../utils/operations/workspace";

export default function AssignmentReviewPanel({
  autoAssignmentPreview,
  assignmentSettings,
  assignmentSettingsLoading,
  assignmentSettingsPath,
  policyModeEnabled = false,
  eligibleCount,
  handleAccept,
  handleAssign,
  handlePreviewAutoAssignment,
  handleRematch,
  handleRunAutoAssignment,
  lang,
  orders,
  previewingAutoAssignment,
  reasonLabels,
  rematching,
  runningAutoAssignment,
  sectionRef,
  setShowAll,
  showAll,
  t,
  taskCardDataByOrderId,
  technicianAssignmentAreas,
  technicians,
  updatingOrderId,
  workspaceView,
}) {
  const visibleOrders =
    showAll || workspaceView === "assignments" ? orders : orders.slice(0, 8);
  const autoAssignmentStats = autoAssignmentPreview ? [
    [t.autoAssignmentReportScanned, Number(autoAssignmentPreview.scannedCount || 0)],
    [t.autoAssignmentReportAssignable, Number(autoAssignmentPreview.assignedCount || 0)],
    [t.autoAssignmentReportExcel, Number(autoAssignmentPreview.excelCodeAssignedCount || 0)],
    [t.autoAssignmentReportCoverage, Number(autoAssignmentPreview.coverageAssignedCount || 0)],
    [t.autoAssignmentReportReview, Number(autoAssignmentPreview.reviewCount || 0)],
    [t.autoAssignmentReportUnassigned, Number(autoAssignmentPreview.unassignedCount || 0)],
    [t.autoAssignmentReportUncertain, Number(autoAssignmentPreview.uncertainCoverageReviewCount || 0)],
    [t.autoAssignmentReportUnmatchedCode, Number(autoAssignmentPreview.unmatchedExcelCodeReviewCount || 0)],
    [t.autoAssignmentReportFailed, Number(autoAssignmentPreview.failedCount || 0)],
  ] : [];
  const autoAssignmentPreviewItems = Array.isArray(autoAssignmentPreview?.previewItems)
    ? autoAssignmentPreview.previewItems
    : [];
  const getPreviewOutcomeLabel = (outcome = "") => {
    const labels = {
      assignable: t.autoAssignmentPreviewOutcomeAssignable,
      review_uncertain_coverage: t.autoAssignmentPreviewOutcomeUncertain,
      review_unmatched_excel_code: t.autoAssignmentPreviewOutcomeUnmatchedCode,
      unassigned_no_match: t.autoAssignmentPreviewOutcomeNoMatch,
      error: t.autoAssignmentPreviewOutcomeError,
    };
    return labels[outcome] || outcome || "—";
  };
  const getPreviewSourceLabel = (source = "") => {
    const labels = {
      excel_code: t.autoAssignmentByCode,
      coverage_exact: t.autoAssignmentPreviewSourceExact,
      coverage_nearby: t.autoAssignmentPreviewSourceNearby,
      coverage_city: t.autoAssignmentByCoverage,
    };
    return labels[source] || source || "—";
  };
  const assignmentEnabled = Boolean(assignmentSettings?.enabled);
  const automaticOnVps = assignmentSettings?.executionMode === "vps_automatic";
  return (
    <section
      className="ops-assignment-review-panel"
      id="assignment-review"
      ref={sectionRef}
    >
      <div className="ops-assignment-review-head">
        <div>
          <h3>{t.assignmentReviewTitle}</h3>
          <p>{t.assignmentReviewSubtitle}</p>
        </div>
        <div className="helper-actions">
          <span className="status-pill status-pending">{orders.length}</span>
          <button
            className="btn-light"
            disabled={assignmentSettingsLoading || previewingAutoAssignment || runningAutoAssignment}
            type="button"
            onClick={handlePreviewAutoAssignment}
          >
            <FiSearch aria-hidden="true" />
            {previewingAutoAssignment
              ? t.previewingAutoAssignment
              : t.previewAutoAssignment}
          </button>
          <button
            className="btn-secondary"
            disabled={!assignmentEnabled || assignmentSettingsLoading || previewingAutoAssignment || runningAutoAssignment}
            type="button"
            onClick={handleRunAutoAssignment}
          >
            <FiPlayCircle aria-hidden="true" />
            {runningAutoAssignment
              ? t.runningAutoAssignment
              : t.runAutoAssignment}
          </button>
          {assignmentSettingsPath ? (
            <Link className="btn-light" to={assignmentSettingsPath}>
              <FiSettings aria-hidden="true" />
              {t.openAssignmentSettings}
            </Link>
          ) : null}
          {/* Policy mode decides Excel codes per area policy; the legacy re-match route rejects it. */}
          {policyModeEnabled ? null : (
          <button
            className="btn-secondary"
            disabled={rematching || previewingAutoAssignment || runningAutoAssignment}
            type="button"
            onClick={handleRematch}
          >
            <FiCheckCircle aria-hidden="true" />
            {rematching
              ? t.assignmentReviewRematching
              : t.assignmentReviewRematch}
          </button>
          )}
        </div>
      </div>
      <div className={`ops-auto-assignment-settings-state ${assignmentEnabled ? "enabled" : "disabled"}`}>
        <span>{t.assignmentSettingsState}</span>
        <strong>{assignmentEnabled ? t.assignmentSettingsStateEnabled : t.assignmentSettingsStateDisabled}</strong>
        <small>
          {automaticOnVps
            ? t.assignmentSettingsVpsMode({ minutes: Number(assignmentSettings?.automationIntervalMinutes || 15) })
            : t.assignmentSettingsManualMode}
        </small>
        {!assignmentEnabled ? <em>{t.autoAssignmentDisabledHint}</em> : null}
      </div>
      {autoAssignmentStats.length ? (
        <div className="ops-auto-assignment-summary" aria-label={t.autoAssignmentReportTitle}>
          {autoAssignmentStats.map(([label, value]) => (
            <span className="status-pill status-info" key={label}>
              {label}: {value}
            </span>
          ))}
        </div>
      ) : null}
      {autoAssignmentPreviewItems.length ? (
        <div className="ops-auto-assignment-preview-list">
          <strong>{t.autoAssignmentPreviewItemsTitle}</strong>
          {autoAssignmentPreviewItems.slice(0, 8).map((item) => (
            <article
              className="ops-auto-assignment-preview-row"
              key={`${item.orderId || item.requestNumber}-${item.outcome}-${item.technician?.id || "none"}`}
            >
              <div>
                <strong>{item.requestNumber || item.orderId || "—"}</strong>
                <small>{[item.city, item.district].filter(Boolean).join(" - ") || "—"}</small>
              </div>
              <span className={`ops-assignment-review-chip${String(item.outcome || "").startsWith("review") ? " is-alert" : ""}`}>
                {getPreviewOutcomeLabel(item.outcome)}
              </span>
              <span className="ops-assignment-review-chip">
                {getPreviewSourceLabel(item.source)}
              </span>
              <div className="ops-auto-assignment-preview-target">
                <span>{item.technician?.name || t.unassigned}</span>
                {item.excelTechnicianCode ? <small>{item.excelTechnicianCode}</small> : null}
              </div>
            </article>
          ))}
        </div>
      ) : null}
      {orders.length ? (
        <p className="muted ops-inline-note">
          {t.assignmentReviewAcceptHint({
            eligible: eligibleCount,
            total: orders.length,
          })}
        </p>
      ) : null}
      {orders.length ? (
        <>
          <div className="ops-assignment-review-list">
            {visibleOrders.map((order) => {
              const eligibleTechnicians = technicians.filter((technician) =>
                isOperationsAssignmentEligible(technician) && doesTechnicianCoverCity(
                  technician.coverageKeys || technician.zone,
                  order.city
                )
              );
              const importedCode =
                order.importedExcelCode ||
                [order.techId, order.techCode].filter(Boolean).join(" / ") ||
                order.areaCode ||
                "—";
              const reasons = Array.isArray(order.reviewReasons)
                ? order.reviewReasons
                : [];
              const reasonLabel =
                reasonLabels[
                  order.reviewPrimaryReason || reasons[0]?.code || ""
                ] || "";
              const acceptTarget = getAssignmentReviewAcceptTarget(
                order,
                technicians,
                {
                  canUseTechnician: (technician) =>
                    isOperationsAssignmentEligible(technician) && doesTechnicianCoverCity(
                      technician.coverageKeys || technician.zone,
                      order.city
                  ),
                }
              );
              const assignmentSuggestions =
                taskCardDataByOrderId?.get?.(String(order.id))?.assignmentSuggestions ||
                suggestTechniciansForOrder(order, eligibleTechnicians, technicianAssignmentAreas, t).slice(0, 3);
              const orderSourceLabel = formatOrderSourceLabel(order, lang);
              const suggestedReviewTechnician = order.reviewSuggestedTechnician?.id
                ? eligibleTechnicians.find((technician) => String(technician.id) === String(order.reviewSuggestedTechnician.id))
                : null;
              return (
                <article
                  className="ops-assignment-review-row"
                  key={`assignment-review-${order.id}`}
                >
                  <div className="ops-assignment-review-meta">
                    <strong>{getOperationsOrderReference(order)}</strong>
                    <span>{order.customerName || "—"}</span>
                    <small>
                      {[order.city, order.district]
                        .filter(Boolean)
                        .join(" - ") || "—"}
                    </small>
                    <small>
                      {t.assignmentReviewTaskDate}:{" "}
                      {getOrderTaskDate(order) || "—"}
                    </small>
                  </div>
                  <div className="ops-assignment-review-detail">
                    <span className="ops-assignment-review-chip ops-order-source-chip">
                      {t.orderSourceLabel}: {orderSourceLabel}
                    </span>
                    <span className="ops-assignment-review-chip">
                      {t.assignmentReviewCode}: {importedCode}
                    </span>
                    {reasonLabel ? (
                      <span className="ops-assignment-review-chip is-alert">
                        {reasonLabel}
                      </span>
                    ) : null}
                    <p>
                      {order.reviewSummary ||
                        order.assignmentReason ||
                        t.assignmentReviewReasonFallback}
                    </p>
                    {suggestedReviewTechnician ? (
                      <button
                        className="ops-assignment-suggestion-chip is-strong ops-review-approve-suggested"
                        disabled={updatingOrderId === String(order.id)}
                        onClick={() => handleAssign(order.id, suggestedReviewTechnician.id)}
                        type="button"
                      >
                        <strong>{t.assignmentReviewApproveSuggested}</strong>
                        <small>{suggestedReviewTechnician.name}</small>
                        <em>{t.assignmentReviewApproveSuggestedAction}</em>
                      </button>
                    ) : null}
                    <div className="ops-assignment-suggestions is-review">
                      <span>{t.assignmentSuggestionsTitle}</span>
                      {assignmentSuggestions.length ? (
                        <div className="ops-assignment-suggestion-list">
                          {assignmentSuggestions.map(({ technician, score, reasons, taskDate, dateLoad, dateDevices }) => (
                            <button
                              className={`ops-assignment-suggestion-chip${score >= 20 ? " is-strong" : ""}`}
                              disabled={updatingOrderId === String(order.id)}
                              key={technician.id}
                              onClick={() => handleAssign(order.id, technician.id)}
                              type="button"
                            >
                              <strong>{technician.name}</strong>
                              <small>{reasons.filter(Boolean).join(" - ")}</small>
                              <small>
                                {t.assignmentSuggestionDateLoad({
                                  date: taskDate || "—",
                                  orders: dateLoad,
                                  devices: dateDevices,
                                })}{" "}
                                · {score} {t.assignmentSuggestionScore}
                              </small>
                              <em>{t.assignmentSuggestionApply}</em>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <small>{t.assignmentSuggestionsEmpty}</small>
                      )}
                    </div>
                  </div>
                  <div className="ops-assignment-review-actions">
                    {acceptTarget.eligible ? (
                      <button
                        className="btn-secondary"
                        disabled={updatingOrderId === String(order.id)}
                        onClick={() => handleAccept(order)}
                        type="button"
                      >
                        <FiCheckCircle aria-hidden="true" />
                        {updatingOrderId === String(order.id)
                          ? t.assignmentReviewAcceptingRow
                          : t.assignmentReviewAcceptRow}
                      </button>
                    ) : null}
                    <select
                      className="input compact-input"
                      disabled={updatingOrderId === String(order.id)}
                      value={order.technicianId || ""}
                      onChange={(event) =>
                        handleAssign(order.id, event.target.value)
                      }
                    >
                      <option value="">{t.unassigned}</option>
                      {eligibleTechnicians.map((technician) => (
                        <option key={technician.id} value={technician.id}>
                          {technician.name}
                        </option>
                      ))}
                    </select>
                    <details className="ops-review-order-notes-details">
                      <summary>
                        {lang === "ar" ? "محادثة داخلية" : "Internal notes"}
                      </summary>
                      <OrderInternalChatPanel lang={lang} order={order} />
                    </details>
                  </div>
                </article>
              );
            })}
          </div>
          {orders.length > 8 && workspaceView !== "assignments" ? (
            <button
              className="btn-light ops-inline-note"
              type="button"
              onClick={() => setShowAll((current) => !current)}
            >
              {showAll
                ? t.showMore
                : `${t.assignmentReviewShowAll} (${orders.length})`}
            </button>
          ) : null}
        </>
      ) : (
        <p className="muted ops-inline-note">{t.assignmentReviewEmpty}</p>
      )}
    </section>
  );
}

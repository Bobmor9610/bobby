import React from "react";
import { FiAlertTriangle, FiFileText } from "react-icons/fi";
import { getOrderPrimaryReference } from "../../utils/internalOrders";

const complaintCategories = [
  { id: "service_quality", en: "Service quality", ar: "جودة الخدمة" },
  { id: "delay", en: "Delay", ar: "تأخير" },
  { id: "installation", en: "Installation", ar: "تركيب" },
  { id: "delivery", en: "Delivery", ar: "توصيل" },
  { id: "billing", en: "Billing", ar: "فواتير" },
  { id: "technician_behavior", en: "Technician behavior", ar: "تعامل الفني" },
  { id: "damage", en: "Damage", ar: "ضرر أو تلف" },
  { id: "missing_item", en: "Missing item", ar: "نقص في القطع" },
  { id: "warranty", en: "Warranty", ar: "ضمان" },
  { id: "other", en: "Other", ar: "أخرى" },
];

const complaintChannels = [
  { id: "phone", en: "Phone call", ar: "اتصال هاتفي" },
  { id: "whatsapp", en: "WhatsApp", ar: "واتساب" },
  { id: "customer_portal", en: "Customer portal", ar: "بوابة العميل" },
  { id: "showroom", en: "Showroom", ar: "المعرض" },
  { id: "operations", en: "Operations", ar: "التشغيل" },
];

const urgencyLevels = [
  { id: "normal", en: "Normal", ar: "عادي" },
  { id: "urgent", en: "Urgent", ar: "عاجل" },
  { id: "critical", en: "Critical", ar: "حرج" },
];

const contactPreferences = [
  { id: "phone", en: "Phone call", ar: "اتصال" },
  { id: "whatsapp", en: "WhatsApp", ar: "واتساب" },
];

const resolutionOptions = [
  { id: "call_customer", en: "Call customer", ar: "الاتصال بالعميل" },
  { id: "reschedule_visit", en: "Reschedule visit", ar: "إعادة جدولة زيارة" },
  { id: "assign_technician", en: "Assign technician", ar: "تعيين فني" },
  { id: "manager_review", en: "Manager review", ar: "مراجعة مدير" },
  {
    id: "close_after_explanation",
    en: "Close after explanation",
    ar: "الإغلاق بعد التوضيح",
  },
];

const optionLabel = (option, lang) => (lang === "ar" ? option.ar : option.en);

export default function ComplaintIntakeForm({
  cityOptions = [],
  customerOrders = [],
  draft,
  hasLinkedOrderRequirement = false,
  isComplaintReady = false,
  lang = "ar",
  onSelectLinkedOrder,
  onSubmit,
  selectedOrderReference,
  setDraft,
  submitting = false,
  t,
}) {
  const updateDraft = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const hasLinkedOrder = Boolean(selectedOrderReference);

  return (
    <form className="cs-action-panel cs-complaint-panel intake-form" onSubmit={onSubmit}>
      <div className="cs-section-heading">
        <h2>{t.complaintFormTitle}</h2>
        <p className="muted">{t.complaintHint}</p>
      </div>

      <div className="grid-two cs-form-grid">
        <div>
          <label htmlFor="complaint-linked-order">{t.linkedOrder}</label>
          <select
            id="complaint-linked-order"
            className="input"
            value={draft.linkedOrderId}
            onChange={(event) => onSelectLinkedOrder(event.target.value)}
          >
            <option value="">{t.chooseLinkedOrder}</option>
            {customerOrders.map((order) => (
              <option key={`linked-${order.id}`} value={order.id}>
                {getOrderPrimaryReference(order)} - {order.status || ""}
              </option>
            ))}
          </select>
          {hasLinkedOrderRequirement && !draft.linkedOrderId ? (
            <p className="field-warning">{t.noLinkedOrderWarning}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="complaint-category">{t.category}</label>
          <select
            id="complaint-category"
            className="input"
            required
            value={draft.category}
            onChange={(event) => updateDraft({ category: event.target.value })}
          >
            {complaintCategories.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(option, lang)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {hasLinkedOrder ? (
        <div className="cs-complaint-context">
          <FiAlertTriangle aria-hidden="true" />
          <div>
            <span>{t.selectedOrderLabel}</span>
            <strong>{getOrderPrimaryReference(selectedOrderReference)}</strong>
          </div>
          <p>{[draft.customerName, draft.city, selectedOrderReference.status].filter(Boolean).join(" - ")}</p>
        </div>
      ) : (
        <div className="cs-complaint-context cs-complaint-context-empty">
          <FiFileText aria-hidden="true" />
          <p>{t.newCustomerFile}</p>
        </div>
      )}

      <div className="grid-three cs-form-grid">
        <div>
          <label htmlFor="complaint-source">{t.complaintSource}</label>
          <select
            id="complaint-source"
            className="input"
            required
            value={draft.sourceChannel}
            onChange={(event) => updateDraft({ sourceChannel: event.target.value })}
          >
            {complaintChannels.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(option, lang)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="complaint-urgency">{t.urgency}</label>
          <select
            id="complaint-urgency"
            className="input"
            required
            value={draft.urgency}
            onChange={(event) => updateDraft({ urgency: event.target.value })}
          >
            {urgencyLevels.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(option, lang)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="complaint-contact">{t.contactPreference}</label>
          <select
            id="complaint-contact"
            className="input"
            required
            value={draft.contactPreference}
            onChange={(event) => updateDraft({ contactPreference: event.target.value })}
          >
            {contactPreferences.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(option, lang)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="complaint-resolution">{t.preferredResolution}</label>
          <select
            id="complaint-resolution"
            className="input"
            required
            value={draft.preferredResolution}
            onChange={(event) => updateDraft({ preferredResolution: event.target.value })}
          >
            {resolutionOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {optionLabel(option, lang)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="complaint-follow-up">{t.followUpDate}</label>
          <input
            id="complaint-follow-up"
            className="input"
            required
            type="date"
            value={draft.followUpDate}
            onChange={(event) => updateDraft({ followUpDate: event.target.value })}
          />
        </div>
      </div>

      <div className="grid-two cs-form-grid">
        <div>
          <label htmlFor="complaint-customer">{t.customerName}</label>
          <input
            id="complaint-customer"
            className="input"
            readOnly={hasLinkedOrder}
            required
            value={draft.customerName}
            onChange={(event) => updateDraft({ customerName: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor="complaint-city">{t.city}</label>
          <select
            id="complaint-city"
            className="input"
            disabled={hasLinkedOrder}
            required
            value={draft.city}
            onChange={(event) => updateDraft({ city: event.target.value })}
          >
            <option value="">{t.chooseCity}</option>
            {cityOptions.map((city) => (
              <option key={city.key} value={city.ar}>
                {lang === "ar" ? city.ar : city.en}
              </option>
            ))}
            {draft.city && !cityOptions.some((city) => city.ar === draft.city) ? (
              <option value={draft.city}>{draft.city}</option>
            ) : null}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="complaint-address">{t.address}</label>
        <input
          id="complaint-address"
          className="input"
          readOnly={hasLinkedOrder}
          required
          value={draft.address}
          onChange={(event) => updateDraft({ address: event.target.value })}
        />
      </div>
      <div>
        <label htmlFor="complaint-details">{t.details}</label>
        <textarea
          id="complaint-details"
          className="input textarea"
          rows={5}
          required
          value={draft.details}
          onChange={(event) => updateDraft({ details: event.target.value })}
        />
      </div>
      <button className="btn-primary" disabled={submitting || !isComplaintReady} type="submit">
        {submitting ? "..." : t.submitComplaint}
      </button>
    </form>
  );
}

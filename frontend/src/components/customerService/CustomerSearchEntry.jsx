import React from "react";
import { FiClipboard, FiSearch, FiUser } from "react-icons/fi";

export default function CustomerSearchEntry({
  disabled = false,
  loading = false,
  mode = "profile",
  onChange,
  onSubmit,
  query = "",
  t,
}) {
  const isOrderIntake = mode === "order";
  const isComplaintIntake = mode === "new_complaint";
  const title = isOrderIntake
    ? t.orderLookupTitle
    : isComplaintIntake
      ? t.complaintLookupTitle
      : t.searchTitle;
  const hint = isOrderIntake
    ? t.orderLookupHint
    : isComplaintIntake
      ? t.complaintLookupHint
      : t.searchHint;
  const submitLabel = isOrderIntake ? t.continueToOrder : t.searchAction;

  return (
    <section className={`cs-search-entry cs-search-entry-${mode}`} aria-label={title}>
      <form className="cs-search-entry-box" onSubmit={onSubmit}>
        <header className="cs-search-entry-heading">
          <span className="cs-search-entry-icon" aria-hidden="true">
            {isOrderIntake ? <FiClipboard /> : <FiSearch />}
          </span>
          <div>
            {isOrderIntake ? <p className="eyebrow">{t.orderDesk}</p> : null}
            <h1>{title}</h1>
            <p className="muted">{hint}</p>
          </div>
        </header>

        {isOrderIntake ? (
          <ol className="cs-intake-steps" aria-label={t.orderProgressLabel}>
            <li className="is-active" aria-current="step">
              <span>1</span>
              <div>
                <strong>{t.identifyCustomerStep}</strong>
                <small>{t.currentStep}</small>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>{t.orderDetailsStep}</strong>
                <small>{t.nextStep}</small>
              </div>
            </li>
          </ol>
        ) : null}

        <div className="cs-search-entry-form">
          <label htmlFor="customer-service-global-search">
            {isOrderIntake ? t.customerLookupLabel : t.searchLabel}
          </label>
          <div>
            <FiUser aria-hidden="true" />
            <input
              id="customer-service-global-search"
              autoComplete="off"
              autoFocus
              className="input"
              placeholder={isOrderIntake ? t.customerLookupPlaceholder : t.searchPlaceholder}
              value={query}
              onChange={(event) => onChange(event.target.value)}
            />
            <button className="btn-primary" disabled={disabled || loading} type="submit">
              {loading ? "..." : submitLabel}
            </button>
          </div>
          {isOrderIntake ? <p className="cs-search-entry-note">{t.newCustomerLookupNote}</p> : null}
        </div>
      </form>
    </section>
  );
}

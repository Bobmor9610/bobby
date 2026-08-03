import React from "react";
import { FiSearch } from "react-icons/fi";

export default function CustomerSearchEntry({
  disabled = false,
  loading = false,
  onChange,
  onSubmit,
  query = "",
  t,
}) {
  return (
    <section className="cs-search-entry" aria-label={t.searchTitle}>
      <form className="cs-search-entry-box" onSubmit={onSubmit}>
        <FiSearch aria-hidden="true" />
        <div>
          <h1>{t.searchTitle}</h1>
          <p className="muted">{t.searchHint}</p>
        </div>
        <label className="sr-only" htmlFor="customer-service-global-search">
          {t.searchLabel}
        </label>
        <input
          id="customer-service-global-search"
          autoComplete="off"
          autoFocus
          className="input"
          placeholder={t.searchPlaceholder}
          value={query}
          onChange={(event) => onChange(event.target.value)}
        />
        <button className="btn-primary" disabled={disabled || loading} type="submit">
          {loading ? "..." : t.searchAction}
        </button>
      </form>
    </section>
  );
}

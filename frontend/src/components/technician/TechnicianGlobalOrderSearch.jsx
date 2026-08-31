import React from 'react';
import { FiSearch, FiX } from 'react-icons/fi';

export default function TechnicianGlobalOrderSearch({ value, labels, searching = false, onChange, onClear, onSubmit }) {
  return (
    <section className="technician-global-search" aria-label={labels.title}>
      <div>
        <p className="eyebrow">{labels.eyebrow}</p>
        <h2>{labels.title}</h2>
        <p className="muted">{labels.hint}</p>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <label>
          <span className="sr-only">{labels.input}</span>
          <FiSearch aria-hidden="true" />
          <input
            className="input"
            inputMode="search"
            maxLength={80}
            minLength={2}
            onChange={(event) => onChange(event.target.value)}
            placeholder={labels.placeholder}
            type="search"
            value={value}
          />
        </label>
        <button className="btn-primary" disabled={searching || value.trim().length < 2} type="submit">
          {searching ? labels.searching : labels.submit}
        </button>
        {searching ? <button className="btn-light" onClick={onClear} type="button"><FiX aria-hidden="true" /> {labels.clear}</button> : null}
      </form>
    </section>
  );
}

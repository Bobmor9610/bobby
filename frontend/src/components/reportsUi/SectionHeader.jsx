import React from 'react';

export default function SectionHeader({ id, title, subtitle = '', updatedAt = '', actions = null }) {
  return (
    <header className="r-section-header">
      <div>
        <h2 id={id}>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="r-section-header__end">
        {updatedAt && <time dateTime={updatedAt}>{updatedAt}</time>}
        {actions}
      </div>
    </header>
  );
}

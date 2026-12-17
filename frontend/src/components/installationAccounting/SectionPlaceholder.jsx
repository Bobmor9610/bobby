import React from 'react';
import { SECTION_TITLES } from './shared';

// Stand-in until the section component exists (tasks 8-10 replace it).
export default function SectionPlaceholder({ section, lang = 'ar' }) {
  return <article className="panel" data-testid={`section-${section}`}><p>{SECTION_TITLES[section][lang === 'ar' ? 0 : 1]}</p></article>;
}

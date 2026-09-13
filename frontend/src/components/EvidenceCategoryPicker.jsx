import React from 'react';

const copy = {
  en: { label: 'Photo category', serialNumber: 'Serial number', installation: 'Installation', oldUnit: 'Old unit' },
  ar: { label: 'قسم الصور', serialNumber: 'السريال نمبر', installation: 'التركيب', oldUnit: 'الوحدات القديمة' },
};

export default function EvidenceCategoryPicker({ lang = 'en', value, onChange }) {
  const ui = copy[lang] || copy.en;
  return (
    <label>
      <span>{ui.label}</span>
      <select required value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{ui.label}</option>
        <option value="serial_number">{ui.serialNumber}</option>
        <option value="installation">{ui.installation}</option>
        <option value="old_unit">{ui.oldUnit}</option>
      </select>
    </label>
  );
}

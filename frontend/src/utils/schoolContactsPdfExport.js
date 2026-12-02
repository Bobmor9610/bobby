import { equipmentLines } from './projectExecution';
import { createPdfExportRoot, preparePdfClone } from './pdfExportDom';

const text = (value) => String(value ?? '').trim();
const escapeHtml = (value) => text(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const LABELS = {
  en: {
    title: 'School information sheet',
    ministryCode: 'Ministry code', area: 'Area / city', address: 'Address', coordinates: 'Coordinates',
    windowUnits: 'Window unit count', splitUnits: 'Split unit count', contacts: 'Contacts',
    engineer: 'Engineer', supervisor: 'Supervisor', guard: 'Guard', notProvided: 'Not provided',
  },
  ar: {
    title: 'بطاقة معلومات المدرسة',
    ministryCode: 'الرقم الوزاري', area: 'المنطقة / المدينة', address: 'العنوان', coordinates: 'الإحداثيات',
    windowUnits: 'عدد مكيفات الشباك', splitUnits: 'عدد مكيفات السبلت', contacts: 'جهات الاتصال',
    engineer: 'المهندس', supervisor: 'المشرف', guard: 'الحارس', notProvided: 'غير متوفر',
  },
};

const equipmentCount = (site, code) => {
  const line = equipmentLines(site).find((item) => item.code === code);
  return line ? line.baseline : 0;
};

const cityName = (site, lang) => {
  const canonical = site?.project_area_cities?.operational_cities || {};
  return (lang === 'ar' ? canonical.name_ar : canonical.name_en) || canonical.name_ar || '';
};

const factRow = (label, value) => `
  <div style="display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid #d6dfdb;">
    <span style="color:#4f5f58;">${escapeHtml(label)}</span>
    <span style="font-weight:600;">${escapeHtml(value) || '—'}</span>
  </div>`;

const contactRow = (label, name, phone, ui) => {
  if (!text(phone)) return '';
  return `
  <div style="display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid #d6dfdb;">
    <span style="color:#4f5f58;">${escapeHtml(label)}</span>
    <span style="font-weight:600;">${escapeHtml(name) || ui.notProvided} · ${escapeHtml(phone)}</span>
  </div>`;
};

export function buildSchoolContactsPdfElement({ site, lang = 'ar' }) {
  const ui = LABELS[lang] || LABELS.ar;
  const schoolName = text(site.name || site.school_name);
  const ministryCode = text(site.site_code || site.school_code);
  const address = text(site.address);
  const latitude = site.latitude;
  const longitude = site.longitude;
  const coordinates = (latitude !== null && latitude !== undefined && longitude !== null && longitude !== undefined && text(latitude) !== '' && text(longitude) !== '')
    ? `${latitude}, ${longitude}`
    : '';

  const wrapper = createPdfExportRoot({
    direction: lang === 'ar' ? 'rtl' : 'ltr',
    fontFamily: 'Tahoma,Arial,sans-serif',
    minimumHeight: 480,
  });
  wrapper.style.color = '#17251f';
  wrapper.innerHTML = `
    <div style="margin:0 0 4px;font-size:13px;color:#4f5f58;text-align:center;">${escapeHtml(ui.title)}</div>
    <div style="margin:0 0 18px;font-size:24px;font-weight:700;text-align:center;">${escapeHtml(schoolName) || '—'}</div>
    <div style="border:1px solid #d6dfdb;border-radius:8px;padding:16px;margin-bottom:16px;">
      ${factRow(ui.ministryCode, ministryCode)}
      ${factRow(ui.area, cityName(site, lang))}
      ${factRow(ui.address, address)}
      ${factRow(ui.coordinates, coordinates)}
      ${factRow(ui.windowUnits, String(equipmentCount(site, 'window')))}
      ${factRow(ui.splitUnits, String(equipmentCount(site, 'split')))}
    </div>
    <div style="font-size:16px;font-weight:700;margin:0 0 8px;">${escapeHtml(ui.contacts)}</div>
    <div style="border:1px solid #d6dfdb;border-radius:8px;padding:16px;">
      ${contactRow(ui.engineer, site.engineer_name, site.engineer_phone, ui)}
      ${contactRow(ui.supervisor, site.supervisor_name, site.supervisor_phone, ui)}
      ${contactRow(ui.guard, site.guard_name, site.guard_phone, ui)}
    </div>`;
  return wrapper;
}

export async function exportSchoolContactsPdf({ site, lang = 'ar' }) {
  const html2pdfModule = await import('html2pdf.js');
  const html2pdf = html2pdfModule.default || html2pdfModule;
  const wrapper = buildSchoolContactsPdfElement({ site, lang });
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
  host.appendChild(wrapper);
  document.body.appendChild(host);
  const ministryCode = text(site.site_code || site.school_code) || 'school';
  const schoolName = text(site.name || site.school_name).replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60) || 'school';
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    await html2pdf().set({
      filename: `school-${ministryCode}-${schoolName}.pdf`, margin: 7,
      image: { type: 'jpeg', quality: 0.98 }, html2canvas: {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        windowWidth: 1060,
        onclone: preparePdfClone,
      },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css', 'legacy'] },
    }).from(wrapper).save();
  } finally {
    host.remove();
  }
}

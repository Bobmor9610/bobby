// What the website assistant may answer from: the per-page operating guides shown in the
// workspace "guide" panel (frontend/src/data/workspaceGuides.js, one source for both), limited
// to the pages of the user's own role, plus the technician field guide for technicians.
import { PAGE_GUIDES } from "../../../frontend/src/data/workspaceGuides.js";

// Internal roles only; customers use the customer portal and are not served by the assistant.
export const ASSISTANT_ROLES = Object.freeze(["admin", "operations_manager", "customer_service", "accountant", "excel_uploader", "technician"]);

const ROLE_PAGES = Object.freeze({
  admin: (key) => key !== "customer-portal",
  operations_manager: (key) => /^(?:operations-|project|field-guide$|closure-monitor$|excel-sync$|end-of-day$|internal-tasks$|customer-file-page$|technician-file-page$)/.test(key),
  customer_service: (key) => /^(?:cs-|customer-file-page$)/.test(key),
  accountant: (key) => key.startsWith("accounting-"),
  excel_uploader: (key) => key === "excel-sync",
  technician: (key) => key.startsWith("tech-"),
});

const PAGE_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;

const LABELS = Object.freeze({
  ar: { purpose: "الغرض", steps: "الخطوات", warnings: "تحذيرات", tips: "إرشادات", navigation: "التنقل", mobile: "الجوال" },
  en: { purpose: "Purpose", steps: "Steps", warnings: "Warnings", tips: "Tips", navigation: "Navigation", mobile: "Mobile" },
});

function pageBody(entry, labels) {
  if (!entry) return "";
  const list = (items) => (Array.isArray(items) ? items.filter((item) => typeof item === "string" && item.trim()) : []);
  const lines = [];
  if (entry.purpose) lines.push(`${labels.purpose}: ${entry.purpose}`);
  const steps = list(entry.steps);
  if (steps.length) lines.push(`${labels.steps}:`, ...steps.map((step, index) => `${index + 1}. ${step}`));
  for (const key of ["warnings", "tips", "navigation", "mobile"]) {
    const items = list(entry[key]);
    if (items.length) lines.push(`${labels[key]}:`, ...items.map((item) => `- ${item}`));
  }
  return lines.join("\n");
}

export function pageKeysForRole(role) {
  const allowed = ROLE_PAGES[role];
  return allowed ? Object.keys(PAGE_GUIDES).filter(allowed) : [];
}

/** The page guides a role may see, in the field-guide section shape: { id, title, body } per locale. */
export function pageGuideSections(role) {
  return pageKeysForRole(role).map((key) => {
    const guide = PAGE_GUIDES[key];
    const title = {};
    const body = {};
    for (const locale of ["ar", "en"]) {
      if (!guide?.[locale]) continue;
      title[locale] = guide[locale].title || key;
      body[locale] = pageBody(guide[locale], LABELS[locale]);
    }
    return { id: `page-${key}`, title, body };
  });
}

/** The current page's section id, only when the page exists and belongs to the role. */
export function currentPageSectionId(role, page) {
  const key = String(page || "");
  return PAGE_KEY.test(key) && pageKeysForRole(role).includes(key) ? `page-${key}` : "";
}

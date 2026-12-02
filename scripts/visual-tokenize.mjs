#!/usr/bin/env node
// Visual system phase 3 codemod (owner-approved RentIT visual system, 2026-12-01).
// Replaces hard-coded colour literals in the CSS rules of one section with the nearest token from
// frontend/src/styles/tokens.css, and raises font sizes under 13px to var(--text-xs).
//
// Nearest token = smallest CIE76 distance in Lab, inside a candidate set chosen by
//   1. the property role (text / background / border / shadow),
//   2. the colour's hue family (neutral, brand green, ok, warn, bad, info), and
//   3. state words in the selector (semantic colours are for STATE only: red = critical/late,
//      amber = watch, green = ok/brand, blue = info).
// Translucent colours keep their alpha: rgba(r,g,b,a) -> color-mix(in srgb, var(--token) a%, transparent).
// Every color-mix() declaration gets a preceding fallback declaration of the same property that
// uses only a plain token (the light-theme blend of the mix, matched to the nearest token), so
// browsers without color-mix() (older Android WebViews) keep a sensible colour.
// Every change goes to a review list; decisions the mapping cannot make safely are flagged there
// for a hand review (decorative use of a state hue, state word that disagrees with the hue,
// large colour distance, light text on a dark panel).
//
// A rule is in a section when every selector in its list names a class that only that section's
// source files use (or a class with the section's prefix that no other section uses).
//
// Usage (from the repo root):
//   node scripts/visual-tokenize.mjs --section ops [--write] [--review out.md] [--count]
//     --write   apply the changes to the CSS files (default: dry run)
//     --review  write the review list (markdown) to this path
//     --count-all  whole-tree counts (colour literals outside the allowlist, sizes under 13px)
//     --count   print only the remaining literal count for the section (CSS rules + section JS files),
//               literals hidden in var() fallbacks, font sizes under 13px, and for print HTML files
//               the literals that are not light token values
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'frontend/src');
const TOKENS_FILE = path.join(SRC, 'styles/tokens.css');

export const SECTIONS = {
  ops: {
    // Source files whose class names belong to the operations area.
    sources: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
      'utils/operations/', 'utils/operationsDashboard.js', 'utils/assignmentSectionTabs.js',
      'constants/operationsWorkspaceCopy.js', 'hooks/useOperations',
    ],
    // JS/JSX files counted for inline literals (subset of sources that render markup).
    jsFiles: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
    ],
    prefixes: /^(ops|operations)[-_]/,
    // Files of sections handled in later phases (reports, customer service, projects, finance,
    // public pages): a class any of them uses is never in this section, even with the prefix.
    foreign: [
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'pages/ClosureMonitorPage.jsx',
      'components/reportsUi/', 'utils/endOfDay', 'utils/dailyMonitoringReport.js', 'pages/Project', 'components/customerService/',
      'pages/CustomerComplaints.jsx', 'pages/CustomerEngagement', 'pages/CustomerPortal.jsx', 'pages/WhatsAppTriagePage.jsx',
      'pages/AccountantWorkspace.jsx', 'components/additionalWorks/', 'pages/TechnicianAdditionalWorks.jsx', 'pages/Home.jsx',
      'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
    ],
    // Shared chrome of the operations order drawer (same markup in the technician drawer).
    extraClasses: ['order-detail-drawer', 'drawer-head', 'order-drawer-backdrop'],
    // Classes that put a whole selector inside the section whatever else it names
    // (App.js sets body.ops-dashboard-home only on the operations dashboard home).
    anchorClasses: ['ops-dashboard-home'],
    cssFiles: ['index.css', 'components/operations/Dashboard/operationsDashboard.css'],
    // CSS files that belong to the section entirely (every rule in scope).
    ownedCssFiles: ['components/operations/Dashboard/operationsDashboard.css'],
  },
  reports: {
    // End-of-day report and daily monitoring (OperationsDatePage, mode="monitoring"), the
    // weekly/monthly performance page and the shared .reports-ui components.
    sources: [
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx',
      'components/reportsUi/', 'utils/endOfDay', 'utils/performancePeriods', 'utils/dayCloseCopy.js',
    ],
    jsFiles: ['pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'components/reportsUi/'],
    // Print HTML is standalone (opened in its own window) and Excel cells take plain colours, so
    // literal hex values are allowed there; they are counted separately and must equal light token values.
    printFiles: ['utils/endOfDayPrintReport.js', 'utils/performancePeriodsExport.js', 'utils/endOfDayWorkbook.js'],
    prefixes: /^(r|pp|operations-end-day|operations-snapshot|operations-date)[-_]/,
    // Operations (phase 3, done), the closure monitor and the later sections stay out of scope.
    foreign: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
      'pages/ClosureMonitorPage.jsx', 'pages/Project', 'components/customerService/',
      'pages/CustomerComplaints.jsx', 'pages/CustomerEngagement', 'pages/CustomerPortal.jsx', 'pages/WhatsAppTriagePage.jsx',
      'pages/AccountantWorkspace.jsx', 'components/additionalWorks/', 'pages/TechnicianAdditionalWorks.jsx', 'pages/Home.jsx',
      'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
    ],
    extraClasses: [],
    anchorClasses: [],
    cssFiles: ['index.css', 'pages/OperationsDatePage.css', 'pages/PerformancePeriodsPage.css', 'components/reportsUi/reportsUi.css'],
    ownedCssFiles: ['pages/OperationsDatePage.css', 'pages/PerformancePeriodsPage.css', 'components/reportsUi/reportsUi.css'],
  },
  orders: {
    // Order screens and the order components shared across roles: the all-orders workbench and
    // board filters, the order page and drawer (details, reschedule, site issues, chats, timeline,
    // proof photos, Zamil/OTP strip), the shared order detail components that technicians and
    // customer service also render, CustomerFile / TechnicianFile, the order status badges and the
    // reason dialog (ActionDialog: cancel / reschedule / add reason). The legacy order board
    // (pages/Dashboard.jsx, no longer routed) shares the same classes.
    sources: [
      'components/OrderBoardFilterBar.jsx', 'components/OrderDetailCoreSections.jsx', 'components/OrderDeviceBreakdown.jsx',
      'components/OrderInternalChatPanel.jsx', 'components/OrderMasterDetail.jsx', 'components/OrderProviderHistory.jsx',
      'components/OrderWhatsAppChatPanel.jsx', 'components/CopySoIdButton.jsx', 'components/customer/',
      'components/operations/Workbench/', 'components/operations/Tasks/', 'components/operations/Teams/TechnicianFile.jsx',
      'pages/OperationsOrderPage.jsx', 'pages/CustomerFilePage.jsx', 'pages/TechnicianFilePage.jsx', 'pages/Dashboard.jsx',
      'components/ui/ActionDialog.jsx', 'constants/dashboardLabels.js', 'utils/internalOrders.js', 'utils/orderBoardFilters.js',
    ],
    jsFiles: [
      'components/OrderBoardFilterBar.jsx', 'components/OrderDetailCoreSections.jsx', 'components/OrderDeviceBreakdown.jsx',
      'components/OrderInternalChatPanel.jsx', 'components/OrderMasterDetail.jsx', 'components/OrderProviderHistory.jsx',
      'components/OrderWhatsAppChatPanel.jsx', 'components/CopySoIdButton.jsx', 'components/customer/',
      'components/operations/Workbench/', 'components/operations/Tasks/', 'components/operations/Teams/TechnicianFile.jsx',
      'pages/OperationsOrderPage.jsx', 'pages/CustomerFilePage.jsx', 'pages/TechnicianFilePage.jsx', 'pages/Dashboard.jsx',
      'components/ui/ActionDialog.jsx', 'constants/dashboardLabels.js',
    ],
    // order-*, the order status chips, the customer/technician file blocks and the reason dialog.
    prefixes: /^(order|orders|status-badge|status-pill|status-step|customer-context|customer-request|customer-complaint|customer-history|customer-notes|customer-linked|customer-source|customer-empty|action-dialog|proof-photo|device-breakdown|device-filter|warehouse-receipt)([-_]|$)/,
    // Shared order classes that customer service or technician pages also render: they belong to
    // the order components, so a foreign user does not take them out of scope.
    sharedPrefixes: /^(status-badge|status-pill|status-step|customer-context|customer-request|customer-complaint|customer-history|customer-notes|customer-linked|customer-source|customer-empty|action-dialog|warehouse-receipt)([-_]|$)/,
    foreign: [
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'pages/ClosureMonitorPage.jsx',
      'components/reportsUi/', 'utils/endOfDay', 'utils/dailyMonitoringReport.js', 'pages/Project', 'components/customerService/',
      'pages/CustomerComplaints.jsx', 'pages/CustomerEngagement', 'pages/CustomerPortal.jsx', 'pages/WhatsAppTriagePage.jsx',
      'pages/AccountantWorkspace.jsx', 'components/additionalWorks/', 'pages/TechnicianAdditionalWorks.jsx', 'pages/Home.jsx',
      'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
      'pages/TechnicianManagerProjects.jsx', 'pages/TechnicianProjectTasks.jsx', 'pages/SchoolOperationsWorkspace.jsx',
      'components/AddEvidenceDialog.jsx', 'components/Evidence', 'components/SchoolCustomerSubmissions.jsx',
    ],
    extraClasses: [],
    anchorClasses: [],
    cssFiles: ['index.css'],
    ownedCssFiles: [],
  },
  cs: {
    // Customer service: the CS home and customer search, manual order entry (OrderIntakeForm),
    // complaints (intake, queue, case context), returns, the engagement / follow-up queues and the
    // interaction timeline and dialog, and the WhatsApp triage page. The CS orders list and order
    // page are the orders section; CustomerFile is an orders component; the /customer portal
    // (CustomerPortal, customer-portal.css) is the public-pages phase.
    sources: [
      'components/customerService/', 'pages/CustomerComplaints.jsx', 'pages/CustomerEngagementWorkspace.jsx',
      'pages/CustomerEngagementTimeline.jsx', 'pages/WhatsAppTriagePage.jsx',
    ],
    jsFiles: [
      'components/customerService/', 'pages/CustomerComplaints.jsx', 'pages/CustomerEngagementWorkspace.jsx',
      'pages/CustomerEngagementTimeline.jsx', 'pages/WhatsAppTriagePage.jsx',
    ],
    // cs-*, ces-* (engagement workspace), the CS shells and the intake form blocks.
    prefixes: /^(cs|ces|customer-service|customer-engagement|complaint-queue|customer-device|intake-form|field-warning)([-_]|$)/,
    // Operations, reports and orders (phase 3, done) and the later sections stay out of scope.
    foreign: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'pages/ClosureMonitorPage.jsx',
      'components/reportsUi/', 'components/OrderDetailCoreSections.jsx', 'components/OrderDeviceBreakdown.jsx',
      'components/OrderInternalChatPanel.jsx', 'components/OrderMasterDetail.jsx', 'components/OrderProviderHistory.jsx',
      'components/OrderWhatsAppChatPanel.jsx', 'components/customer/', 'components/ui/ActionDialog.jsx',
      'pages/Project', 'pages/CustomerPortal.jsx', 'pages/AccountantWorkspace.jsx', 'components/additionalWorks/',
      'pages/TechnicianAdditionalWorks.jsx', 'pages/Home.jsx', 'pages/AboutUs.jsx', 'pages/ContactUs.jsx',
      'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
      'pages/TechnicianManagerProjects.jsx', 'pages/TechnicianProjectTasks.jsx', 'pages/SchoolOperationsWorkspace.jsx',
      'components/AddEvidenceDialog.jsx', 'components/Evidence', 'components/SchoolCustomerSubmissions.jsx',
    ],
    extraClasses: [],
    anchorClasses: [],
    cssFiles: ['index.css', 'styles/customer-service-workspace.css'],
    ownedCssFiles: ['styles/customer-service-workspace.css'],
  },
  projects: {
    // Projects: the project workspace and its panels (overview, configuration, school registry and
    // import preview/commit, planning, command center, geography, execution, inspection, reports,
    // change requests, customer access, access audit), the school/site page and form, the evidence
    // components (gallery, upload preview, add-evidence dialog, category picker), the school customer
    // submissions block, the technician project pages (regional lead projects, project tasks) and the
    // school operations workspace (not routed). The external customer portal (/customer,
    // CustomerPortal, customer-portal.css) is the public-pages phase.
    sources: [
      'pages/Project', 'pages/SchoolOperationsWorkspace.jsx', 'pages/TechnicianManagerProjects.jsx',
      'pages/TechnicianProjectTasks.jsx', 'components/AddEvidenceDialog.jsx', 'components/Evidence',
      'components/SchoolCustomerSubmissions.jsx', 'utils/projectExecution.js', 'utils/projectProgress.js',
    ],
    jsFiles: [
      'pages/Project', 'pages/SchoolOperationsWorkspace.jsx', 'pages/TechnicianManagerProjects.jsx',
      'pages/TechnicianProjectTasks.jsx', 'components/AddEvidenceDialog.jsx', 'components/Evidence',
      'components/SchoolCustomerSubmissions.jsx',
    ],
    // project-*, school-* (registry, operations, submissions), evidence-*, technician-project-*.
    prefixes: /^(project|projects|school|schools|evidence|technician-project)([-_]|$)/,
    // Operations, reports, orders and customer service (phase 3, done), finance and the public pages.
    foreign: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'pages/ClosureMonitorPage.jsx',
      'components/reportsUi/', 'components/OrderDetailCoreSections.jsx', 'components/OrderDeviceBreakdown.jsx',
      'components/OrderInternalChatPanel.jsx', 'components/OrderMasterDetail.jsx', 'components/OrderProviderHistory.jsx',
      'components/OrderWhatsAppChatPanel.jsx', 'components/customer/', 'components/ui/ActionDialog.jsx',
      'components/customerService/', 'pages/CustomerComplaints.jsx', 'pages/CustomerEngagement', 'pages/WhatsAppTriagePage.jsx',
      'pages/CustomerPortal.jsx', 'pages/AccountantWorkspace.jsx', 'components/additionalWorks/',
      'pages/TechnicianAdditionalWorks.jsx', 'pages/AdminExcelWorkspace.jsx', 'pages/ProgramControlWorkspace.jsx',
      'pages/Home.jsx', 'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx',
      'pages/DataDeletion.jsx',
    ],
    extraClasses: [],
    anchorClasses: [],
    cssFiles: [
      'index.css', 'pages/ProjectWorkspace.css', 'pages/SchoolOperationsWorkspace.css', 'pages/TechnicianProjectTasks.css',
      'components/EvidenceGallery.css', 'components/EvidenceUploadPreview.css',
    ],
    ownedCssFiles: [
      'pages/ProjectWorkspace.css', 'pages/SchoolOperationsWorkspace.css', 'pages/TechnicianProjectTasks.css',
      'components/EvidenceGallery.css', 'components/EvidenceUploadPreview.css',
    ],
  },
  finance: {
    // Finance: the accountant workspace and additional works (requests, lines, catalog, review and
    // approval; the technician request form and list), plus the system-owner control pages kept with
    // this section by the owner's brief: the admin Excel import control (AdminExcelWorkspace, also the
    // Excel uploader room) and the admin command center (ProgramControlWorkspace), with the shared
    // .reference-card / .reference-label blocks they render. There are no invoice pages in the app.
    sources: [
      'pages/AccountantWorkspace.jsx', 'components/additionalWorks/', 'pages/TechnicianAdditionalWorks.jsx',
      'utils/additionalWorks.js', 'pages/AdminExcelWorkspace.jsx', 'pages/ExcelUploaderWorkspace.jsx',
      'pages/ProgramControlWorkspace.jsx', 'utils/excelImportClient.js',
    ],
    jsFiles: [
      'pages/AccountantWorkspace.jsx', 'components/additionalWorks/', 'pages/TechnicianAdditionalWorks.jsx',
      'pages/AdminExcelWorkspace.jsx', 'pages/ExcelUploaderWorkspace.jsx', 'pages/ProgramControlWorkspace.jsx',
    ],
    // aw-* (additional works), accountant-*, admin-excel-*, program-* (command center, devices,
    // passwords), admin-account-* and account-health-* (accounts directory in the command center).
    prefixes: /^(aw|accountant|additional-works?|admin-excel|program|admin-account|account-health|admin-command)([-_]|$)/,
    // Operations, reports, orders, customer service (phase 3, done), projects and the public pages.
    foreign: [
      'components/operations/', 'pages/OperationsManagerWorkspace.jsx', 'pages/OperationsOrderPage.jsx',
      'pages/InternalDailyTasks.jsx', 'pages/InternalWeeklyTasks.jsx', 'pages/TechnicianFilePage.jsx',
      'pages/CustomerFilePage.jsx', 'components/OrderBoardFilterBar.jsx', 'components/OperationsAnalytics.jsx',
      'pages/OperationsDatePage.jsx', 'components/endOfDay/', 'pages/PerformancePeriodsPage.jsx', 'pages/ClosureMonitorPage.jsx',
      'components/reportsUi/', 'components/OrderDetailCoreSections.jsx', 'components/OrderDeviceBreakdown.jsx',
      'components/OrderInternalChatPanel.jsx', 'components/OrderMasterDetail.jsx', 'components/OrderProviderHistory.jsx',
      'components/OrderWhatsAppChatPanel.jsx', 'components/customer/', 'components/ui/ActionDialog.jsx',
      'components/customerService/', 'pages/CustomerComplaints.jsx', 'pages/CustomerEngagement', 'pages/WhatsAppTriagePage.jsx',
      'pages/CustomerPortal.jsx', 'pages/Project', 'pages/SchoolOperationsWorkspace.jsx', 'pages/TechnicianManagerProjects.jsx',
      'pages/TechnicianProjectTasks.jsx', 'components/AddEvidenceDialog.jsx', 'components/Evidence',
      'components/SchoolCustomerSubmissions.jsx', 'pages/Home.jsx', 'pages/AboutUs.jsx', 'pages/ContactUs.jsx',
      'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
    ],
    // The command-center shell (program-control-*, program-status/device, account blocks) is also
    // rendered by the other admin control pages (app control, audit logs, system control): those
    // classes belong to ProgramControlWorkspace, so a foreign state class (.good, .warn) or another
    // admin page does not take a selector out of scope. program-control-kicker stays out: the
    // external customer portal renders it (public-pages phase).
    sharedPrefixes: /^(program-control(?!-kicker)|program-status|program-device|program-password|program-panel|admin-excel|admin-account|admin-command|account-health|customer-account|customer-credentials|reference-card|reference-label)([-_]|$)/,
    // Shared reference blocks (AdminExcelWorkspace and the legacy order board render them).
    extraClasses: ['reference-card', 'reference-label'],
    anchorClasses: [],
    cssFiles: ['index.css', 'components/additionalWorks/AdditionalWorks.css', 'components/additionalWorks/TechnicianAdditionalWorks.css'],
    ownedCssFiles: ['components/additionalWorks/AdditionalWorks.css', 'components/additionalWorks/TechnicianAdditionalWorks.css'],
  },
  public: {
    // Public pages (no sign-in, or the external customer): sign-in, change password and workspace
    // chooser (auth.css), the home page (philosophy.css) and its admin editor, the legal / about /
    // contact pages and the site footer (public-pages.css), the OAuth consent page and the customer
    // portal (customer-portal.css, CustomerPortal, SchoolCustomerSubmissions). Brand accent only (no
    // section accent). Dark heroes sit on the theme-fixed --scrim (tokens.css). These files were
    // tokenized by hand (the dark heroes needed the scrim tokens); the section is kept for --count.
    sources: [
      'pages/Login.jsx', 'pages/ChangePassword.jsx', 'pages/WorkspaceChooser.jsx', 'pages/Home.jsx', 'pages/HomepageEditor.jsx',
      'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
      'pages/OAuthConsent.jsx', 'pages/CustomerPortal.jsx', 'components/Footer.jsx', 'components/SchoolCustomerSubmissions.jsx',
    ],
    jsFiles: [
      'pages/Login.jsx', 'pages/ChangePassword.jsx', 'pages/WorkspaceChooser.jsx', 'pages/Home.jsx', 'pages/HomepageEditor.jsx',
      'pages/AboutUs.jsx', 'pages/ContactUs.jsx', 'pages/PrivacyPolicy.jsx', 'pages/TermsOfService.jsx', 'pages/DataDeletion.jsx',
      'pages/OAuthConsent.jsx', 'pages/CustomerPortal.jsx', 'components/Footer.jsx', 'components/SchoolCustomerSubmissions.jsx',
    ],
    prefixes: /^(customer-login|password-change|workspace-choice|philosophy|homepage|legal|about|contact|footer|site-footer|oauth|customer-portal|customer-project|customer-school|customer-stage|customer-back|customer-analytics|customer-activity|customer-evidence|customer-table|customer-photo|customer-installation|customer-scheduled|school-submission|school-customer)([-_]|$)/,
    foreign: [],
    extraClasses: [],
    anchorClasses: [],
    cssFiles: ['index.css', 'styles/auth.css', 'styles/public-pages.css', 'styles/philosophy.css', 'styles/customer-portal.css'],
    ownedCssFiles: ['styles/auth.css', 'styles/public-pages.css', 'styles/philosophy.css', 'styles/customer-portal.css'],
  },
  rest: {
    // Everything left after the six sections and the public pages: every rule of every stylesheet in
    // frontend/src except tokens.css (technician workspace, system / app control, audit log, field
    // guide, closure monitor, assistant, the shared .panel / .btn-* / .input / .segmented-control /
    // .user-chip blocks). Rules already on the tokens have nothing to change, so running it over the
    // whole tree only touches what is left.
    all: true,
    sources: [],
    jsFiles: [''],
    printFiles: ['utils/endOfDayPrintReport.js', 'utils/performancePeriodsExport.js', 'utils/endOfDayWorkbook.js'],
    prefixes: /^$/,
    foreign: [],
    extraClasses: [],
    anchorClasses: [],
    get cssFiles() { return allCssFiles(); },
    get ownedCssFiles() { return allCssFiles(); },
  },
};

function allCssFiles() {
  const out = [];
  const walkCss = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walkCss(p); } else if (e.name.endsWith('.css')) out.push(path.relative(SRC, p).split(path.sep).join('/'));
    }
  };
  walkCss(SRC);
  return out.filter((f) => f !== 'styles/tokens.css').sort();
}

// ---------- colour math ----------
const hex2rgb = (h) => {
  let s = h.replace('#', '');
  if (s.length === 3 || s.length === 4) s = s.split('').map((c) => c + c).join('');
  const a = s.length === 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), a];
};
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export function lab([r, g, b]) {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const dE = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

export function parseColour(text) {
  const t = text.trim().toLowerCase();
  if (t === 'white') return [255, 255, 255, 1];
  if (t === 'black') return [0, 0, 0, 1];
  if (t.startsWith('#')) return hex2rgb(t);
  const m = t.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (m) { const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]); return [+m[1], +m[2], +m[3], a]; }
  return null;
}

// ---------- tokens ----------
export function readTokens(file = TOKENS_FILE) {
  const css = fs.readFileSync(file, 'utf8');
  const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
  const out = {};
  for (const m of root.matchAll(/--([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out[m[1]] = hex2rgb(m[2]);
  return out;
}

const FAMILY = {
  neutral: ['n-900', 'n-700', 'n-600', 'n-400', 'n-200', 'n-100', 'n-50', 'surface'],
  brand: ['brand-800', 'brand-700', 'brand-600', 'brand-100', 'brand-50'],
  ok: ['ok-fg', 'ok-bg'], warn: ['warn-fg', 'warn-bg'], bad: ['bad-fg', 'bad-bg'], info: ['info-fg', 'info-bg'],
};
// Text may only use tokens that pass 4.5:1 on the page and on cards.
const TEXT_OK = new Set(['n-900', 'n-700', 'n-600', 'brand-800', 'brand-700', 'ok-fg', 'warn-fg', 'bad-fg', 'info-fg', 'on-brand']);
// Role aliases from tokens.css: text reads fg / text-secondary / muted, borders read line.
const ROLE_ALIAS = { text: { 'n-900': 'fg', 'n-700': 'text-secondary', 'n-600': 'muted' }, border: { 'n-200': 'line' } };

const STATE_WORDS = {
  bad: /danger|critical|error|failed|overdue|is-over\b|urgent|negative|tone-bad|is-late|-late\b/,
  warn: /warn|watch|busy|load-high|load-medium|unassigned|disabled|drift|is-return|return\b|pending|conflict/,
  ok: /success|\.ok\b|-ok\b|healthy|available|enabled|completed|is-ready|ready\b|\blive|done|positive|is-strong/,
  info: /info|syncing/,
};
// Words that mark a state without naming which one: the colour's own hue decides (red, amber, blue).
const GENERIC_STATE = /alert|risk|attention|priority|reason/;
const stateOf = (sel) => Object.keys(STATE_WORDS).filter((k) => STATE_WORDS[k].test(sel));

function hueFamily(rgb) {
  const [L, a, b] = lab(rgb);
  const C = Math.hypot(a, b);
  // Light tints carry their hue at low chroma (#fff0f0 error, #e7f6ee success, brand-50 itself),
  // so the neutral cut-off is lower for them. Dark slate (rgba(17, 24, 39, a) shadows and
  // hairlines) reads as neutral, not blue.
  if (C < (L > 85 ? 3 : 8) || L > 99 || (L < 25 && C < 22)) return { fam: 'neutral', L, C };
  const h = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  if (h < 45 || h >= 345) return { fam: 'red', L, C, h };
  if (h < 100) return { fam: 'amber', L, C, h };
  if (h < 200) return { fam: 'green', L, C, h };
  if (h < 300) return { fam: 'blue', L, C, h };
  return { fam: 'purple', L, C, h };
}

function roleOf(prop) {
  if (prop === 'color' || prop === 'fill' || prop === 'caret-color' || prop === 'text-decoration-color') return 'text';
  if (prop.startsWith('background')) return 'bg';
  if (prop.startsWith('border') || prop.startsWith('outline') || prop === 'column-rule' || prop === 'stroke') return 'border';
  if (prop === 'box-shadow' || prop === 'text-shadow' || prop === 'filter') return 'shadow';
  return 'other';
}

// Choose the token for one colour in one declaration.
export function chooseToken(rgb, { role, sel, darkPanel, tokens }) {
  const flags = [];
  const states = stateOf(sel);
  const generic = GENERIC_STATE.test(sel);
  const { fam, L } = hueFamily(rgb);
  let families;
  let byLightness = false;
  if (fam === 'neutral') families = ['neutral'];
  else if (fam === 'green') families = states.includes('ok') ? ['ok', 'brand'] : ['brand', 'neutral'];
  else if (fam === 'red' && states.includes('warn') && !states.includes('bad')) families = ['warn'];
  else {
    const semantic = { red: 'bad', amber: 'warn', blue: 'info' }[fam];
    if (semantic && states.includes(semantic)) families = [semantic];
    else if (semantic && states.length) { families = [states[0]]; flags.push(`hue ${fam} but selector says ${states[0]}`); }
    else if (semantic && generic) families = [semantic];
    else if (fam === 'red') { families = ['bad']; flags.push('red without a state word'); }
    else if (L > 85) {
      // Decorative warm or cool paper tints (sand panels, pale blue cards) become neutrals.
      families = ['neutral'];
    } else {
      // Decorative bronze, orange, blue or purple: not a state, so it becomes the brand green
      // at the same lightness (hover, accent borders, tints).
      families = ['brand']; byLightness = true; flags.push(`decorative ${fam} -> brand by lightness`);
    }
  }
  // Shadows are depth, not state: neutral unless the colour is a deliberate glow.
  if (role === 'shadow' && (fam === 'neutral' || L < 35)) families = ['neutral'];
  let names = families.flatMap((f) => FAMILY[f]);
  if (role === 'text') {
    if (darkPanel || L > 85) names = ['on-brand'];
    else names = names.filter((n) => TEXT_OK.has(n));
    if (!names.length) names = ['n-700'];
  }
  if (darkPanel && role === 'bg' && L < 40) names = ['brand-800', 'brand-700'];
  const target = lab(rgb);
  let best = null;
  for (const n of names) {
    const v = n === 'on-brand' ? [255, 255, 255] : tokens[n];
    if (!v) continue;
    const d = byLightness ? Math.abs(target[0] - lab(v)[0]) : dE(target, lab(v));
    if (!best || d < best.d) best = { name: n, d };
  }
  if (best.d > 25) flags.push(`distance ${best.d.toFixed(1)}`);
  // Secondary light text on a dark panel keeps a step of hierarchy below full on-brand.
  const soft = role === 'text' && best.name === 'on-brand' && L < 97;
  return { token: best.name, distance: best.d, flags, soft };
}

const varName = (n, role) => `var(--${(ROLE_ALIAS[role] || {})[n] || n})`;

export function replacement(text, ctx) {
  const rgb = parseColour(text);
  if (!rgb) return null;
  const pick = chooseToken(rgb, ctx);
  const v = varName(pick.token, ctx.role);
  const alpha = rgb[3];
  let out = v;
  if (pick.soft && alpha >= 1) out = `color-mix(in srgb, ${v} 80%, transparent)`;
  if (alpha < 1) {
    // Near-opaque white panels become the opaque surface (phase 2 made cards opaque).
    if (pick.token === 'surface' && alpha >= 0.9 && ctx.role === 'bg') out = v;
    else out = `color-mix(in srgb, ${v} ${Math.round(alpha * 1000) / 10}%, transparent)`;
  }
  return { out, ...pick };
}

// ---------- CSS parsing / scope ----------
export const COLOUR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|hsla?\([^()]*\)|(?<![-\w])(?:white|black)(?![-\w])/g;
const TW_COLOUR_RE = /(?<![-\w])(?:bg|text|border|ring|from|to|via|divide|outline|fill|stroke)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand)-\d{2,3})(?:\/\d+)?(?![-\w])/g;

export function parseRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
  const rules = []; const stack = []; let i = 0; let selStart = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === '{') {
      const sel = clean.slice(selStart, i).trim();
      if (/^@(media|supports|layer|container)/.test(sel)) { stack.push(sel); selStart = ++i; continue; }
      if (/^@(keyframes|-webkit-keyframes|font-face)/.test(sel)) {
        let depth = 0; let j = i;
        for (; j < clean.length; j += 1) { if (clean[j] === '{') depth += 1; else if (clean[j] === '}') { depth -= 1; if (!depth) break; } }
        i = j + 1; selStart = i; continue;
      }
      const close = clean.indexOf('}', i);
      rules.push({ sel, bodyStart: i + 1, bodyEnd: close, media: stack.join(' ') });
      i = close + 1; selStart = i; continue;
    }
    if (ch === '}') { stack.pop(); selStart = ++i; continue; }
    if (ch === ';' && clean.slice(selStart, i).trim().startsWith('@')) selStart = i + 1;
    i += 1;
  }
  return { rules, clean };
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); } else out.push(p);
  }
  return out;
}

export function buildScope(section) {
  const cfg = SECTIONS[section];
  const files = walk(SRC).filter((f) => /\.(jsx?|tsx?)$/.test(f) && !/\.test\.|__tests__|setupTests/.test(f));
  const inSection = (f) => cfg.sources.some((p) => path.relative(SRC, f).startsWith(p));
  const words = (s) => new Set(s.match(/[A-Za-z_][\w-]*/g) || []);
  const frags = (s) => new Set((s.match(/[\w-]+-(?=\$\{)/g) || []).filter((f) => f.length >= 6));
  const secText = files.filter(inSection).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const othText = files.filter((f) => !inSection(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const sW = words(secText); const oW = words(othText); const sF = frags(secText); const oF = frags(othText);
  const isForeign = (f) => (cfg.foreign || []).some((p) => path.relative(SRC, f).startsWith(p));
  const fW = words(files.filter(isForeign).map((f) => fs.readFileSync(f, 'utf8')).join('\n'));
  const owner = (c) => {
    if (cfg.sharedPrefixes && cfg.sharedPrefixes.test(c) && sW.has(c)) return 'section';
    if (fW.has(c) && (cfg.prefixes.test(c) || !sW.has(c))) return 'other';
    const s = sW.has(c) || [...sF].some((f) => c.startsWith(f));
    const o = oW.has(c) || [...oF].some((f) => c.startsWith(f));
    return s && !o ? 'section' : o && !s ? 'other' : s && o ? 'both' : 'unused';
  };
  const extra = new Set(cfg.extraClasses);
  const anchors = new Set(cfg.anchorClasses || []);
  const partIn = (p) => {
    const classes = (p.replace(/:not\([^)]*\)/g, '').match(/\.([A-Za-z_][\w-]*)/g) || []).map((c) => c.slice(1));
    if (!classes.length) return false;
    if (classes.some((c) => anchors.has(c))) return true;
    // A shared order class (status chip, customer file block) owns the selector it appears in.
    if (cfg.sharedPrefixes && classes.some((c) => cfg.sharedPrefixes.test(c) && sW.has(c))) return true;
    const o = classes.map(owner);
    if (o.includes('other')) return false;
    if (o.includes('section')) return true;
    return classes.some((c) => cfg.prefixes.test(c) || extra.has(c));
  };
  return (sel) => {
    const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
    const r = parts.map(partIn);
    return r.every(Boolean) ? 'in' : r.some(Boolean) ? 'partial' : 'out';
  };
}

const DARK_PANELS = /ops-manager-command(?![-\w]*(search\s*>|search-panel))|owner-order-control(?!-action|-conflict)/;
const TW_MAP = {
  'bg-white': 'background-color: var(--surface)', 'border-slate-200': 'border-color: var(--line)',
  'border-slate-100': 'border-color: var(--line-subtle)', 'bg-slate-50': 'background-color: var(--bg)',
  'text-slate-700': 'color: var(--text-secondary)', 'text-slate-900': 'color: var(--fg)', 'text-white': 'color: var(--on-brand)',
};

function fontPx(v) {
  const t = v.trim();
  let m = t.match(/^([\d.]+)(px|rem)$/);
  if (m) return parseFloat(m[1]) * (m[2] === 'rem' ? 16 : 1);
  m = t.match(/^clamp\(\s*([\d.]+)(px|rem)/);
  if (m) return parseFloat(m[1]) * (m[2] === 'rem' ? 16 : 1);
  return null;
}

export function tokenizeFile(file, { scope, owned, tokens, review }) {
  const css = fs.readFileSync(file, 'utf8');
  const { rules, clean } = parseRules(css);
  const edits = [];
  const rel = path.relative(ROOT, file);
  for (const r of rules) {
    const sc = owned ? 'in' : scope(r.sel);
    if (sc !== 'in') continue;
    const sel = r.sel.replace(/\s+/g, ' ');
    const line = css.slice(0, r.bodyStart).split('\n').length;
    const darkPanel = DARK_PANELS.test(sel);
    // Declarations: walk the cleaned body so comments never match, edit the original by offset.
    const body = clean.slice(r.bodyStart, r.bodyEnd);
    let off = 0;
    for (const raw of body.split(';')) {
      const start = r.bodyStart + off; off += raw.length + 1;
      const m = raw.match(/^(\s*)([@\w-]+)(\s*:?\s*)([\s\S]*?)\s*$/);
      if (!m) continue;
      const prop = m[2];
      if (prop.startsWith('--')) continue;
      const valStart = start + m[1].length + m[2].length + m[3].length;
      const value = m[4];
      if (prop === '@apply') {
        const utils = value.split(/\s+/);
        const colourUtils = utils.filter((u) => new RegExp(`^${TW_COLOUR_RE.source}$`).test(u));
        if (!colourUtils.length) continue;
        const unknown = colourUtils.filter((u) => !TW_MAP[u]);
        if (unknown.length) { review.push({ rel, line, sel, prop, from: value, to: '(unchanged)', flags: [`unmapped utilities ${unknown.join(' ')}`] }); continue; }
        const kept = utils.filter((u) => !colourUtils.includes(u));
        const decls = colourUtils.map((u) => TW_MAP[u]);
        const to = `${kept.length ? `@apply ${kept.join(' ')};\n  ` : ''}${decls.join(';\n  ')}`;
        edits.push({ start: start + m[1].length, end: start + raw.trimEnd().length, text: to });
        review.push({ rel, line, sel, prop, from: value, to: decls.join('; '), flags: [] });
        continue;
      }
      if (prop === 'font-size') {
        const px = fontPx(value);
        if (px !== null && px < 13) {
          edits.push({ start: valStart, end: valStart + value.length, text: 'var(--text-xs)' });
          review.push({ rel, line, sel, prop, from: value, to: 'var(--text-xs) (13px)', flags: [] });
        }
        continue;
      }
      const role = roleOf(prop);
      const stripped = value.replace(/var\([^()]*\)/g, (s) => ' '.repeat(s.length));
      const found = [...stripped.matchAll(COLOUR_RE)];
      if (!found.length) continue;
      let newValue = value; let shift = 0; const changes = []; const flags = [];
      for (const f of found) {
        const rep = replacement(f[0], { role: role === 'other' ? 'bg' : role, sel, darkPanel, tokens });
        if (!rep) { flags.push(`unparsed ${f[0]}`); continue; }
        newValue = newValue.slice(0, f.index + shift) + rep.out + newValue.slice(f.index + shift + f[0].length);
        shift += rep.out.length - f[0].length;
        changes.push(`${f[0]} -> ${rep.out} (dE ${rep.distance.toFixed(1)})`);
        flags.push(...rep.flags);
      }
      if (newValue !== value) {
        edits.push({ start: valStart, end: valStart + value.length, text: newValue });
        review.push({ rel, line, sel, prop, from: value, to: newValue, changes, flags: [...new Set(flags)] });
      }
    }
  }
  edits.sort((a, b) => b.start - a.start);
  let out = css;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { out, changed: edits.length };
}

export function countLiterals(section) {
  const cfg = SECTIONS[section];
  const scope = buildScope(section);
  const result = { css: 0, cssDistinct: new Set(), js: 0, perFile: {}, varFallback: 0, fontUnder13: 0, print: {} };
  for (const f of cfg.cssFiles) {
    const file = path.join(SRC, f);
    const owned = cfg.ownedCssFiles.includes(f);
    const { rules, clean } = parseRules(fs.readFileSync(file, 'utf8'));
    let n = 0;
    for (const r of rules) {
      if (!owned && scope(r.sel) !== 'in') continue;
      for (const d of clean.slice(r.bodyStart, r.bodyEnd).split(';')) {
        const m = d.match(/^\s*([@\w-]+)\s*:?\s*([\s\S]*)$/);
        if (!m || m[1].startsWith('--')) continue;
        const v = m[2].replace(/var\([^()]*\)/g, '');
        const hits = m[1] === '@apply' ? (v.match(TW_COLOUR_RE) || []) : (v.match(COLOUR_RE) || []);
        // Literals hidden in a var() fallback (var(--undefined, #hex)) are reported separately.
        for (const fb of m[2].matchAll(/var\(--[\w-]+\s*,([^()]*)\)/g)) result.varFallback += (fb[1].match(COLOUR_RE) || []).length;
        if (m[1] === 'font-size') { const px = fontPx(m[2]); if (px !== null && px < 13) result.fontUnder13 += 1; }
        hits.forEach((h) => result.cssDistinct.add(h.toLowerCase().replace(/\s+/g, '')));
        n += hits.length;
      }
    }
    result.perFile[f] = n; result.css += n;
  }
  const jsFiles = walk(SRC).filter((f) => /\.(jsx?)$/.test(f) && !/\.test\./.test(f) && cfg.jsFiles.some((p) => path.relative(SRC, f).startsWith(p)));
  for (const f of jsFiles) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    const hits = (src.match(/['"`][^'"`\n]*?(#[0-9a-fA-F]{3,8}\b|rgba?\()[^'"`\n]*?['"`]/g) || []).length;
    if (hits) { result.perFile[path.relative(SRC, f)] = hits; result.js += hits; }
  }
  // Standalone print HTML (allowed to hold literals): every literal must equal a light token value.
  const tokenHex = new Set(Object.values(readTokens()).map((rgb) => `#${rgb.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`));
  for (const f of cfg.printFiles || []) {
    const raw = fs.readFileSync(path.join(SRC, f), 'utf8');
    // Only the <style> blocks and Excel cell colours: entities such as &#039; are not colours.
    const src = [...raw.matchAll(/<style>([\s\S]*?)<\/style>|[cC]olor:\s*'([^']*)'/g)].map((m) => m[1] || m[2]).join('\n');
    const hits = (src.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^()]*\)/g) || []).map((h) => h.toLowerCase());
    result.print[f] = { literals: hits.length, notTokenValues: [...new Set(hits.filter((h) => !tokenHex.has(h)))] };
  }
  return result;
}

// ---------- color-mix() fallbacks ----------
const ALIAS = { fg: 'n-900', 'text-secondary': 'n-700', muted: 'n-600', 'text-disabled': 'n-400', line: 'n-200', 'line-subtle': 'n-100', card: 'surface', bg: 'n-50' };
const ALL_TOKENS = [...Object.values(FAMILY).flat()];

function tokenRgb(name, tokens) {
  const n = ALIAS[name] || name;
  if (n === 'on-brand') return [255, 255, 255];
  return tokens[n] ? tokens[n].slice(0, 3) : null;
}

// Light-theme value of one colour term inside color-mix(): var(--x) or transparent.
function termRgba(term, tokens) {
  const t = term.trim();
  if (t === 'transparent') return null;
  const m = t.match(/^var\(--([\w-]+)\)$/);
  return m ? tokenRgb(m[1], tokens) : undefined;
}

const MIX_RE = /color-mix\(in srgb,\s*(var\(--[\w-]+\)|transparent)\s+([\d.]+)%\s*,\s*(var\(--[\w-]+\)|transparent)\s*\)/g;

// Replace each color-mix() in a value with a plain token: the light-theme blend of the mix over its
// backdrop (surface; brand-800 for text inside the dark panels), matched to the nearest token of the
// SAME family as the mixed token, so a warn tint falls back to warn-bg, a brand tint to brand-50/100,
// a neutral hairline to n-100. Faint stops inside gradients (glows) fall back to transparent, and
// shadows always blend over the page surface. Returns null when a term cannot be resolved.
const familyOf = (name) => {
  const n = ALIAS[name] || name;
  if (n === 'on-brand') return ['on-brand'];
  const fam = Object.keys(FAMILY).find((k) => FAMILY[k].includes(n));
  if (!fam) return ALL_TOKENS;
  return FAMILY[fam];
};
export function fallbackValue(value, { role, darkPanel, tokens }) {
  let failed = false;
  const inGradient = /gradient\(/.test(value);
  // Inside the dark panels everything but the outer shadow sits on brand-800.
  const onDark = darkPanel && role !== 'shadow';
  const backdrop = onDark ? tokens['brand-800'].slice(0, 3) : tokens.surface.slice(0, 3);
  const out = value.replace(MIX_RE, (whole, a, pct, b) => {
    const ca = termRgba(a, tokens); const cb = termRgba(b, tokens);
    if (ca === undefined || cb === undefined) { failed = true; return whole; }
    const p = parseFloat(pct) / 100;
    if (inGradient && b.trim() === 'transparent' && p < 0.5) return 'transparent';
    const A = ca || backdrop; const B = cb || backdrop;
    const rgb = [0, 1, 2].map((i) => A[i] * p + B[i] * (1 - p));
    const source = (a.match(/var\(--([\w-]+)\)/) || [])[1];
    let names = onDark ? [...new Set([...familyOf(source), ...FAMILY.brand])] : familyOf(source);
    if (role === 'text') names = darkPanel ? ['on-brand'] : names.filter((n) => TEXT_OK.has(n));
    if (!names.length) names = role === 'text' ? ['n-700'] : ALL_TOKENS;
    const target = lab(rgb);
    let best = null;
    for (const n of names) { const v = tokenRgb(n, tokens); if (!v) continue; const d = dE(target, lab(v)); if (!best || d < best.d) best = { n, d }; }
    return varName(best.n, role);
  });
  return failed || out === value ? null : out;
}

export function addFallbacks(file, { scope, owned, tokens, review }) {
  const css = fs.readFileSync(file, 'utf8');
  const { rules, clean } = parseRules(css);
  const inserts = [];
  const rel = path.relative(ROOT, file);
  for (const r of rules) {
    if (!owned && scope(r.sel) !== 'in') continue;
    const sel = r.sel.replace(/\s+/g, ' ');
    const darkPanel = DARK_PANELS.test(sel);
    const body = clean.slice(r.bodyStart, r.bodyEnd);
    let off = 0; let prev = null;
    for (const raw of body.split(';')) {
      const start = r.bodyStart + off; off += raw.length + 1;
      const m = raw.match(/^(\s*)([@\w-]+)\s*:\s*([\s\S]*?)\s*$/);
      if (!m) continue;
      const [, lead, prop, value] = m;
      if (!prop.startsWith('--') && /color-mix\(in srgb,\s*var\(--[\w-]+\)/.test(value)) {
        const hasFallback = prev && prev.prop === prop && !/color-mix\(/.test(prev.value);
        if (!hasFallback) {
          const role = roleOf(prop);
          const fb = fallbackValue(value, { role: role === 'other' ? 'bg' : role, darkPanel, tokens });
          if (fb) {
            // Multi-line rules get the fallback on its own line; one-line rules keep one line.
            const sep = lead.includes('\n') ? `\n${lead.replace(/^\n+/, '') || '  '}` : ' ';
            inserts.push({ at: start + lead.length, text: `${prop}: ${fb};${sep}` });
            review.push({ rel, line: css.slice(0, r.bodyStart).split('\n').length, sel, prop, from: value, to: `fallback ${fb}`, flags: [] });
          } else review.push({ rel, line: css.slice(0, r.bodyStart).split('\n').length, sel, prop, from: value, to: '(no fallback)', flags: ['unresolved color-mix term'] });
        }
      }
      prev = { prop, value };
    }
  }
  inserts.sort((a, b) => b.at - a.at);
  let out = css;
  for (const i of inserts) out = out.slice(0, i.at) + i.text + out.slice(i.at);
  return { out, changed: inserts.length };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const section = opt('--section') || 'ops';
  if (!SECTIONS[section]) { console.error(`unknown section ${section}`); process.exit(2); }
  if (args.includes('--count-all')) {
    // Whole frontend/src, the phase 5 guard's own scanner (styles/visualLiteralScan.js).
    const require = createRequire(import.meta.url);
    const { scan } = require(path.join(SRC, 'styles/visualLiteralScan.js'));
    const r = scan();
    const byFile = (list) => list.reduce((m, x) => ({ ...m, [x.file]: (m[x.file] || 0) + 1 }), {});
    console.log(JSON.stringify({ colourLiteralsOutsideAllowlist: r.colours.length, fontSizesUnder13: r.fonts.length, printLiterals: r.printLiterals.length, colours: byFile(r.colours), fonts: byFile(r.fonts) }, null, 2));
    return;
  }
  if (args.includes('--count')) {
    const c = countLiterals(section);
    console.log(JSON.stringify({ section, cssOccurrences: c.css, cssDistinct: c.cssDistinct.size, jsOccurrences: c.js, varFallbackLiterals: c.varFallback, fontUnder13: c.fontUnder13, perFile: c.perFile, print: c.print }, null, 2));
    return;
  }
  const cfg = SECTIONS[section];
  const tokens = readTokens();
  const scope = buildScope(section);
  const review = [];
  let total = 0;
  for (const f of cfg.cssFiles) {
    const file = path.join(SRC, f);
    const owned = cfg.ownedCssFiles.includes(f);
    const { out, changed } = tokenizeFile(file, { scope, owned, tokens, review });
    total += changed;
    if (args.includes('--write') && changed) fs.writeFileSync(file, out);
    // Fallback pass on the written (or, in a dry run, current) file.
    if (args.includes('--write')) {
      const fbRes = addFallbacks(file, { scope, owned, tokens, review });
      total += fbRes.changed;
      if (fbRes.changed) fs.writeFileSync(file, fbRes.out);
    }
  }
  const flagged = review.filter((r) => r.flags.length);
  const reviewPath = opt('--review');
  if (reviewPath) {
    const lines = [`# visual-tokenize review list (section ${section})`, '', `${review.length} declarations changed, ${flagged.length} flagged for hand review.`, '',
      '## Flagged', '', ...flagged.map((r) => `- ${r.rel}:${r.line} \`${r.sel.slice(0, 120)}\` ${r.prop}: \`${r.from}\` -> \`${r.to}\` — ${r.flags.join('; ')}`),
      '', '## All changes', '', ...review.map((r) => `- ${r.rel}:${r.line} \`${r.sel.slice(0, 120)}\` ${r.prop}: \`${r.from}\` -> \`${r.to}\``)];
    fs.writeFileSync(reviewPath, `${lines.join('\n')}\n`);
  }
  console.log(`${args.includes('--write') ? 'wrote' : 'dry run'}: ${total} declarations, ${flagged.length} flagged${reviewPath ? `, review list ${reviewPath}` : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

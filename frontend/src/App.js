/**
 * Developed by [Kumeel Taher Al Nahab / كميل طاهر ال نهاب]
 * For Professional Customer Care
 */
import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LangProvider } from './context/LangContext';
import Navbar from './components/Navbar';
import WorkspaceSidebar from './components/WorkspaceSidebar';
import WorkspaceGuide from './components/WorkspaceGuide';
import Footer from './components/Footer';
import AppAccessBanner from './components/AppAccessBanner';
import ProtectedRoute from './components/ProtectedRoute';
import Home from './pages/Home';
import Login from './pages/Login';
import ChangePassword from './pages/ChangePassword';
import WorkspaceChooser from './pages/WorkspaceChooser';
import ExcelUploaderWorkspace from './pages/ExcelUploaderWorkspace';
import AccountantWorkspace from './pages/AccountantWorkspace';
import FinanceWorkspace from './pages/FinanceWorkspace';
import FinanceAdminGate from './components/awFinance/FinanceAdminGate';
import InstallationAccounting from './pages/InstallationAccounting';
import FinanceSettingsPage from './pages/FinanceSettingsPage';
import TechnicianAdditionalWorks from './pages/TechnicianAdditionalWorks';
import AdminExcelWorkspace from './pages/AdminExcelWorkspace';
import ProgramControlWorkspace from './pages/ProgramControlWorkspace';
import WhatsAppTriagePage from './pages/WhatsAppTriagePage';
import OperationsManagerWorkspace from './pages/OperationsManagerWorkspace';
import ProjectWorkspace from './pages/ProjectWorkspace';
import ProjectSchoolPage from './pages/ProjectSchoolPage';
import CustomerComplaints from './pages/CustomerComplaints';
import CustomerEngagementWorkspace from './pages/CustomerEngagementWorkspace';
import CustomerEngagementTimeline from './pages/CustomerEngagementTimeline';
import CustomerFilePage from './pages/CustomerFilePage';
import TechnicianFilePage from './pages/TechnicianFilePage';
import InternalDailyTasks from './pages/InternalDailyTasks';
import InternalWeeklyTasks from './pages/InternalWeeklyTasks';
import OperationsOrderPage from './pages/OperationsOrderPage';
import CustomerPaidOrderCreate from './pages/CustomerPaidOrderCreate';
import OperationsDatePage from './pages/OperationsDatePage';
import PerformancePeriodsPage from './pages/PerformancePeriodsPage';
import ClosureMonitorPage from './pages/ClosureMonitorPage';
import FieldGuidePage from './pages/FieldGuidePage';
import WorkProjectsList from './pages/workProjects/WorkProjectsList';
import WorkProjectCreate from './pages/workProjects/WorkProjectCreate';
import WorkProjectShell from './pages/workProjects/WorkProjectShell';
import TechnicianWorkspace from './pages/TechnicianWorkspace';
import CustomerOrderAccess from './pages/CustomerOrderAccess';
import CustomerPortal from './pages/CustomerPortal';
import OAuthConsent from './pages/OAuthConsent';
import HomepageEditor from './pages/HomepageEditor';
import AdminSettings from './pages/AdminSettings';
import AdminAuditLogs from './pages/AdminAuditLogs';
import SystemControlOverview from './pages/SystemControlOverview';
import KumeeltechAppControl from './pages/KumeeltechAppControl';
import TarkibProAppControl from './pages/TarkibProAppControl';
import AboutUs from './pages/AboutUs';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsOfService from './pages/TermsOfService';
import DataDeletion from './pages/DataDeletion';
import ContactUs from './pages/ContactUs';
import { getWorkspaceBasePath } from './utils/workspaceRoles';
import { unregisterAppServiceWorkers } from './utils/pwa';
import './index.css';
import './styles/public-pages.css';
import './styles/auth.css';
import './styles/shared-components.css';
import { isOperationsDashboardHomePath } from './utils/operationsDashboard';
import { sectionForPath } from './utils/sectionAccent';

const MOBILE_UI_QUERY = '(max-width: 820px)';

function getInitialUiMode() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'desktop';
  }

  return window.matchMedia(MOBILE_UI_QUERY).matches ? 'mobile' : 'desktop';
}

function useServiceWorkerRegistration() {
  React.useEffect(() => {
    unregisterAppServiceWorkers().catch(() => {});
  }, []);
}

function useUiMode() {
  const [uiMode, setUiMode] = React.useState(getInitialUiMode);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia(MOBILE_UI_QUERY);
    const syncMode = () => setUiMode(mediaQuery.matches ? 'mobile' : 'desktop');
    syncMode();

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncMode);
      return () => mediaQuery.removeEventListener('change', syncMode);
    }

    mediaQuery.addListener(syncMode);
    return () => mediaQuery.removeListener(syncMode);
  }, []);

  React.useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined;
    }

    document.body.classList.toggle('ui-mobile', uiMode === 'mobile');
    document.body.classList.toggle('ui-desktop', uiMode === 'desktop');

    return () => {
      document.body.classList.remove('ui-mobile', 'ui-desktop');
    };
  }, [uiMode]);

  return uiMode;
}

function getHomeRouteForRole(role) {
  return getWorkspaceBasePath(role);
}

function HardRedirect({ to }) {
  React.useEffect(() => {
    window.location.replace(to);
  }, [to]);

  return null;
}

function WorkspaceRedirect() {
  const { user } = useAuth();
  const nextPath = getHomeRouteForRole(user?.role);
  return user?.role === 'admin' && nextPath.startsWith('/admin') ? <HardRedirect to={nextPath} /> : <Navigate to={nextPath} replace />;
}

function LegacyDashboardRedirect() {
  const { user } = useAuth();
  const location = useLocation();
  const suffix = location.pathname.replace(/^\/dashboard\/?/, '');
  let nextPath = getHomeRouteForRole(user?.role);

  if (suffix === 'operations-date') {
    nextPath =
      user?.role === 'admin'
        ? '/admin/operations-date'
        : user?.role === 'customer_service'
          ? '/customer-service/operations-date'
        : user?.role === 'operations_manager'
          ? '/operations-manager/operations-date'
          : getHomeRouteForRole(user?.role);
  } else if (['daily', 'weekly'].includes(suffix)) {
    if (user?.role === 'admin') {
      nextPath = `/admin/${suffix}`;
    } else if (user?.role === 'customer_service' && suffix === 'daily') {
      nextPath = '/customer-service/daily';
    } else if (user?.role === 'operations_manager') {
      nextPath = `/operations-manager/${suffix}`;
    } else if (user?.role === 'technician') {
      nextPath = '/technician/today';
    }
  } else if (suffix) {
    nextPath = location.pathname.replace(/^\/dashboard/, getHomeRouteForRole(user?.role));
  }

  return user?.role === 'admin' && nextPath.startsWith('/admin') ? <HardRedirect to={nextPath} /> : <Navigate to={nextPath} replace />;
}

function OperationsWorkspaceRoute({ adminPath, children }) {
  const { user } = useAuth();

  if (user?.role === 'admin') {
    return <Navigate to={adminPath} replace />;
  }

  return children;
}

function AppChrome() {
  const location = useLocation();
  const { token } = useAuth();
  useServiceWorkerRegistration();
  const uiMode = useUiMode();
  const isMobileUi = uiMode === 'mobile';
  const isMobileShell = location.pathname === '/oauth/consent';
  const isAuthRoute = ['/login', '/signin', '/change-password'].includes(location.pathname);
  const isPasswordChangeRoute = location.pathname === '/change-password';
  const hideFooter = location.pathname === '/' || isMobileShell || (isAuthRoute && isMobileUi);
  const isWorkspaceRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/operations-manager') ||
    location.pathname.startsWith('/customer-service') ||
    location.pathname.startsWith('/excel-uploader') ||
    location.pathname.startsWith('/accountant') ||
    location.pathname.startsWith('/technician') ||
    location.pathname.startsWith('/customer') ||
    location.pathname.startsWith('/dashboard');
  const showSidebar = Boolean(token && isWorkspaceRoute && !isMobileShell);
  const showAccessBanner = Boolean(token && isWorkspaceRoute && !isMobileShell);
  // The operations dashboard must show its first three priorities without scrolling, so the
  // install/alerts banner is a single line there (2026-12-01 design, mobile targets).
  const isOperationsDashboardHome = isOperationsDashboardHomePath(location.pathname);

  React.useEffect(() => {
    document.body.classList.toggle('ops-dashboard-home', isOperationsDashboardHome);
    return () => document.body.classList.remove('ops-dashboard-home');
  }, [isOperationsDashboardHome]);

  return (
    <div className={`app-layout ui-${uiMode} ${isMobileShell ? 'mobile-route-layout' : ''} ${isAuthRoute ? 'auth-route-layout' : ''}`}>
      {isMobileShell || isPasswordChangeRoute ? null : <Navbar />}
      {showAccessBanner ? <AppAccessBanner compact={isOperationsDashboardHome} /> : null}
      <main className={`app-shell ui-${uiMode} ${isMobileShell ? 'mobile-route-shell' : ''} ${isAuthRoute ? 'auth-route-shell' : ''} ${showSidebar ? 'app-shell-with-sidebar' : ''}`}>
        {showSidebar ? <WorkspaceSidebar /> : null}
        <div className={`app-route-shell ui-${uiMode} ${showSidebar ? 'workspace-route-shell' : ''}`} data-section={sectionForPath(location.pathname) || undefined}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<AboutUs />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/data-deletion" element={<DataDeletion />} />
            <Route path="/contact" element={<ContactUs />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signin" element={<Login />} />
            <Route path="/change-password" element={<ChangePassword />} />
            <Route path="/choose-workspace" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'accountant', 'technician', 'customer']}><WorkspaceChooser /></ProtectedRoute>} />
            <Route path="/oauth/consent" element={<OAuthConsent />} />
            <Route path="/admin" element={<ProtectedRoute allowedRoles={['admin']}><ProgramControlWorkspace view="overview" /></ProtectedRoute>} />
            <Route path="/admin/accounts" element={<ProtectedRoute allowedRoles={['admin']}><ProgramControlWorkspace view="accounts" /></ProtectedRoute>} />
            <Route path="/admin/programs" element={<ProtectedRoute allowedRoles={['admin']}><ProgramControlWorkspace view="programs" /></ProtectedRoute>} />
            <Route path="/admin/projects" element={<ProtectedRoute allowedRoles={['admin']}><ProjectWorkspace /></ProtectedRoute>} />
            <Route path="/admin/projects/:projectId/schools/:siteId" element={<ProtectedRoute allowedRoles={['admin']}><ProjectSchoolPage /></ProtectedRoute>} />
            <Route path="/admin/projects/:projectId" element={<ProtectedRoute allowedRoles={['admin']}><ProjectWorkspace /></ProtectedRoute>} />
            <Route path="/accountant" element={<ProtectedRoute allowedRoles={['accountant']}><AccountantWorkspace /></ProtectedRoute>} />
            <Route path="/accountant/additional-works" element={<ProtectedRoute allowedRoles={['accountant']}><AccountantWorkspace view="additional-works" /></ProtectedRoute>} />
            <Route path="/accountant/requests" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="requests" /></ProtectedRoute>} />
            <Route path="/accountant/requests/:requestId" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="request" /></ProtectedRoute>} />
            <Route path="/accountant/customers" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="customers" /></ProtectedRoute>} />
            <Route path="/accountant/bank" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="bank" /></ProtectedRoute>} />
            <Route path="/accountant/contractors" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="contractors" /></ProtectedRoute>} />
            <Route path="/accountant/reports" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="reports" /></ProtectedRoute>} />
            <Route path="/accountant/installations" element={<ProtectedRoute allowedRoles={['accountant']}><InstallationAccounting /></ProtectedRoute>} />
            <Route path="/accountant/installations/:section" element={<ProtectedRoute allowedRoles={['accountant']}><InstallationAccounting /></ProtectedRoute>} />
            <Route path="/accountant/setup" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="setup" /></ProtectedRoute>} />
            <Route path="/accountant/daftra-clients" element={<ProtectedRoute allowedRoles={['accountant']}><FinanceWorkspace view="daftra" /></ProtectedRoute>} />
            <Route path="/admin/accounting" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><AccountantWorkspace readOnly /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/additional-works" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><AccountantWorkspace view="additional-works" readOnly /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/requests" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="requests" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/requests/:requestId" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="request" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/customers" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="customers" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/bank" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="bank" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/contractors" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="contractors" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/reports" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="reports" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/daftra-clients" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceWorkspace view="daftra" /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/installations" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><InstallationAccounting /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/accounting/installations/:section" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><InstallationAccounting /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/admin/finance-settings" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><FinanceSettingsPage /></FinanceAdminGate></ProtectedRoute>} />
            <Route path="/excel-uploader" element={<ProtectedRoute allowedRoles={['excel_uploader']}><ExcelUploaderWorkspace /></ProtectedRoute>} />
            <Route path="/excel-uploader/projects" element={<ProtectedRoute allowedRoles={['excel_uploader']}><ProjectWorkspace /></ProtectedRoute>} />
            <Route path="/excel-uploader/projects/:projectId" element={<ProtectedRoute allowedRoles={['excel_uploader']}><ProjectWorkspace /></ProtectedRoute>} />
            <Route path="/admin/operations/whatsapp" element={<ProtectedRoute allowedRoles={['admin']}><WhatsAppTriagePage /></ProtectedRoute>} />
            <Route path="/admin/operations" element={<ProtectedRoute allowedRoles={['admin']}><OperationsManagerWorkspace /></ProtectedRoute>} />
            <Route path="/admin/operations/orders/:orderId" element={<ProtectedRoute allowedRoles={['admin']}><OperationsOrderPage /></ProtectedRoute>} />
            <Route path="/admin/paid-installation/new" element={<ProtectedRoute allowedRoles={['admin']}><CustomerPaidOrderCreate /></ProtectedRoute>} />
            <Route path="/admin/operations/*" element={<ProtectedRoute allowedRoles={['admin']}><OperationsManagerWorkspace /></ProtectedRoute>} />
            <Route path="/admin/complaints" element={<ProtectedRoute allowedRoles={['admin']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/admin/complaints/new" element={<ProtectedRoute allowedRoles={['admin']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/admin/customer-service" element={<ProtectedRoute allowedRoles={['admin']}><CustomerEngagementWorkspace /></ProtectedRoute>} />
            <Route path="/admin/customer-service/zamil" element={<ProtectedRoute allowedRoles={['admin']}><CustomerEngagementWorkspace view="zamil" /></ProtectedRoute>} />
            <Route path="/admin/customer-service/schools" element={<ProtectedRoute allowedRoles={['admin']}><CustomerEngagementWorkspace view="school" /></ProtectedRoute>} />
            <Route path="/admin/customer-service/customer-file" element={<ProtectedRoute allowedRoles={['admin']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/admin/customer-service/follow-ups" element={<ProtectedRoute allowedRoles={['admin']}><CustomerEngagementWorkspace /></ProtectedRoute>} />
            <Route path="/admin/customer-service/interactions" element={<ProtectedRoute allowedRoles={['admin']}><CustomerEngagementTimeline /></ProtectedRoute>} />
            <Route path="/admin/new-order" element={<ProtectedRoute allowedRoles={['admin']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/admin/follow-up" element={<ProtectedRoute allowedRoles={['admin']}><Navigate to="/admin/customer-service/follow-ups" replace /></ProtectedRoute>} />
            <Route path="/admin/customer-file/:phone" element={<ProtectedRoute allowedRoles={['admin']}><CustomerFilePage canManageCustomerLinks /></ProtectedRoute>} />
            <Route path="/admin/technician-file/:technicianId" element={<ProtectedRoute allowedRoles={['admin']}><TechnicianFilePage /></ProtectedRoute>} />
            <Route path="/admin/daily" element={<ProtectedRoute allowedRoles={['admin']}><InternalDailyTasks /></ProtectedRoute>} />
            <Route path="/admin/weekly" element={<ProtectedRoute allowedRoles={['admin']}><InternalWeeklyTasks /></ProtectedRoute>} />
            <Route path="/admin/monthly" element={<ProtectedRoute allowedRoles={['admin']}><Navigate to="/admin/operations" replace /></ProtectedRoute>} />
            <Route path="/admin/excel-import" element={<ProtectedRoute allowedRoles={['admin']}><AdminExcelWorkspace /></ProtectedRoute>} />
            <Route path="/admin/operations-date" element={<ProtectedRoute allowedRoles={['admin']}><OperationsDatePage /></ProtectedRoute>} />
            <Route path="/admin/daily-monitoring" element={<ProtectedRoute allowedRoles={['admin']}><OperationsDatePage mode="monitoring" /></ProtectedRoute>} />
            <Route path="/admin/performance" element={<ProtectedRoute allowedRoles={['admin']}><PerformancePeriodsPage /></ProtectedRoute>} />
            <Route path="/admin/closure-monitor" element={<ProtectedRoute allowedRoles={['admin']}><ClosureMonitorPage /></ProtectedRoute>} />
            <Route path="/admin/field-guide" element={<ProtectedRoute allowedRoles={['admin']}><FieldGuidePage /></ProtectedRoute>} />
            <Route path="/admin/work-projects" element={<ProtectedRoute allowedRoles={['admin']}><WorkProjectsList /></ProtectedRoute>} />
            <Route path="/admin/work-projects/new" element={<ProtectedRoute allowedRoles={['admin']}><WorkProjectCreate /></ProtectedRoute>} />
            <Route path="/admin/work-projects/:projectId/*" element={<ProtectedRoute allowedRoles={['admin']}><WorkProjectShell /></ProtectedRoute>} />
            <Route path="/admin/homepage" element={<ProtectedRoute allowedRoles={['admin']}><HomepageEditor /></ProtectedRoute>} />
            <Route path="/admin/settings" element={<ProtectedRoute allowedRoles={['admin']}><AdminSettings /></ProtectedRoute>} />
            <Route path="/admin/audit-logs" element={<ProtectedRoute allowedRoles={['admin']}><AdminAuditLogs /></ProtectedRoute>} />
            <Route path="/admin/system-control" element={<ProtectedRoute allowedRoles={['admin']}><SystemControlOverview /></ProtectedRoute>} />
            <Route path="/admin/app-control" element={<ProtectedRoute allowedRoles={['admin']}><KumeeltechAppControl /></ProtectedRoute>} />
            <Route path="/admin/tarkib-pro-control" element={<ProtectedRoute allowedRoles={['admin']}><TarkibProAppControl /></ProtectedRoute>} />
            <Route path="/admin/*" element={<ProtectedRoute allowedRoles={['admin']}><ProgramControlWorkspace /></ProtectedRoute>} />
            <Route path="/operations-manager/whatsapp" element={<ProtectedRoute allowedRoles={['operations_manager']}><WhatsAppTriagePage /></ProtectedRoute>} />
            <Route path="/operations-manager" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/operations"><OperationsManagerWorkspace /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/paid-installation/new" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/paid-installation/new"><CustomerPaidOrderCreate /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/orders/:orderId" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/operations/orders/:orderId"><OperationsOrderPage /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/projects" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/projects"><ProjectWorkspace /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/projects/:projectId/schools/:siteId" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/projects"><ProjectSchoolPage /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/projects/:projectId" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/projects"><ProjectWorkspace /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/daily" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/daily"><InternalDailyTasks /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/complaints" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/complaints"><CustomerComplaints /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/customer-file/:phone" element={<ProtectedRoute allowedRoles={['operations_manager']}><CustomerFilePage /></ProtectedRoute>} />
            <Route path="/operations-manager/technician-file/:technicianId" element={<ProtectedRoute allowedRoles={['operations_manager']}><TechnicianFilePage /></ProtectedRoute>} />
            <Route path="/operations-manager/weekly" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/weekly"><InternalWeeklyTasks /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/operations-manager/monthly" element={<ProtectedRoute allowedRoles={['operations_manager']}><Navigate to="/operations-manager" replace /></ProtectedRoute>} />
            <Route path="/operations-manager/operations-date" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsDatePage /></ProtectedRoute>} />
            <Route path="/operations-manager/daily-monitoring" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsDatePage mode="monitoring" /></ProtectedRoute>} />
            <Route path="/operations-manager/performance" element={<ProtectedRoute allowedRoles={['operations_manager']}><PerformancePeriodsPage /></ProtectedRoute>} />
            <Route path="/operations-manager/closure-monitor" element={<ProtectedRoute allowedRoles={['operations_manager']}><ClosureMonitorPage /></ProtectedRoute>} />
            <Route path="/operations-manager/field-guide" element={<ProtectedRoute allowedRoles={['operations_manager']}><FieldGuidePage /></ProtectedRoute>} />
            <Route path="/operations-manager/work-projects" element={<ProtectedRoute allowedRoles={['operations_manager']}><WorkProjectsList /></ProtectedRoute>} />
            <Route path="/operations-manager/work-projects/new" element={<ProtectedRoute allowedRoles={['operations_manager']}><WorkProjectCreate /></ProtectedRoute>} />
            <Route path="/operations-manager/work-projects/:projectId/*" element={<ProtectedRoute allowedRoles={['operations_manager']}><WorkProjectShell /></ProtectedRoute>} />
            <Route path="/operations-manager/system-control" element={<ProtectedRoute allowedRoles={['operations_manager']}><SystemControlOverview /></ProtectedRoute>} />
            <Route path="/operations-manager/*" element={<ProtectedRoute allowedRoles={['operations_manager']}><OperationsWorkspaceRoute adminPath="/admin/operations"><OperationsManagerWorkspace /></OperationsWorkspaceRoute></ProtectedRoute>} />
            <Route path="/customer-service" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerEngagementWorkspace /></ProtectedRoute>} />
            <Route path="/customer-service/zamil" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerEngagementWorkspace view="zamil" /></ProtectedRoute>} />
            <Route path="/customer-service/schools" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerEngagementWorkspace view="school" /></ProtectedRoute>} />
            <Route path="/customer-service/daily" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><Navigate to="/customer-service" replace /></ProtectedRoute>} />
            <Route path="/customer-service/customer-file" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/customer-service/complaints" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/customer-service/complaints/new" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/customer-service/new-order" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/customer-service/paid-installation/new" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerPaidOrderCreate /></ProtectedRoute>} />
            <Route path="/customer-service/orders/:orderId" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><OperationsOrderPage /></ProtectedRoute>} />
            <Route path="/customer-service/orders" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><OperationsManagerWorkspace /></ProtectedRoute>} />
            <Route path="/customer-service/returns" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/customer-service/follow-up" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><Navigate to="/customer-service/follow-ups" replace /></ProtectedRoute>} />
            <Route path="/customer-service/follow-ups" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerEngagementWorkspace /></ProtectedRoute>} />
            <Route path="/customer-service/interactions" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerEngagementTimeline /></ProtectedRoute>} />
            <Route path="/customer-service/customer-file/:phone" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerFilePage canManageCustomerLinks /></ProtectedRoute>} />
            <Route path="/customer-service/operations-date" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><Navigate to="/customer-service" replace /></ProtectedRoute>} />
            <Route path="/customer-service/*" element={<ProtectedRoute allowedRoles={['admin', 'customer_service']}><CustomerComplaints /></ProtectedRoute>} />
            <Route path="/technician" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianWorkspace /></ProtectedRoute>} />
            <Route path="/technician/orders/:orderId" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianWorkspace /></ProtectedRoute>} />
            <Route path="/technician/orders/:orderId/additional-works" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianAdditionalWorks view="create" /></ProtectedRoute>} />
            <Route path="/technician/additional-works" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianAdditionalWorks /></ProtectedRoute>} />
            <Route path="/technician/project-tasks" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianWorkspace forcedViewKey="project-tasks" /></ProtectedRoute>} />
            <Route path="/technician/projects/:projectId/schools/:siteId" element={<ProtectedRoute allowedRoles={['technician']}><ProjectSchoolPage /></ProtectedRoute>} />
            <Route path="/technician/:viewKey" element={<ProtectedRoute allowedRoles={['technician']}><TechnicianWorkspace /></ProtectedRoute>} />
            <Route path="/customer/access" element={<CustomerOrderAccess />} />
            <Route path="/customer" element={<ProtectedRoute allowedRoles={['customer']}><CustomerPortal /></ProtectedRoute>} />
            <Route path="/dashboard" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><WorkspaceRedirect /></ProtectedRoute>} />
            <Route path="/dashboard/operations-date" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><LegacyDashboardRedirect /></ProtectedRoute>} />
            <Route path="/dashboard/daily" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><LegacyDashboardRedirect /></ProtectedRoute>} />
            <Route path="/dashboard/weekly" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><LegacyDashboardRedirect /></ProtectedRoute>} />
            <Route path="/dashboard/monthly" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><WorkspaceRedirect /></ProtectedRoute>} />
            <Route path="/dashboard/:viewKey" element={<ProtectedRoute allowedRoles={['admin', 'customer_service', 'operations_manager', 'excel_uploader', 'technician', 'customer']}><LegacyDashboardRedirect /></ProtectedRoute>} />
            <Route path="/orders" element={<Navigate to="/dashboard/daily" replace />} />
            <Route path="/tasks" element={<Navigate to="/dashboard/daily" replace />} />
            <Route path="/tasks/daily" element={<Navigate to="/dashboard/daily" replace />} />
            <Route path="/register" element={<Navigate to="/signin" replace />} />
            <Route path="/products" element={<Navigate to="/" replace />} />
            <Route path="/products/:id" element={<Navigate to="/" replace />} />
            <Route path="/cart" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      {hideFooter ? null : <Footer />}
      {showSidebar ? <WorkspaceGuide /> : null}
      <Toaster
        containerStyle={showSidebar && !isMobileUi ? { bottom: 84 } : undefined}
        position={isMobileUi ? 'top-center' : 'bottom-right'}
        toastOptions={{ style: { background: 'var(--toast-bg)', color: 'var(--toast-fg)', border: '1px solid var(--line)', fontFamily: 'var(--font-body)', fontSize: 'var(--text-sm)' } }}
      />
    </div>
  );
}

export default function App() {
  return (
    <LangProvider>
      <AuthProvider>
        <BrowserRouter>
          <AppChrome />
        </BrowserRouter>
      </AuthProvider>
    </LangProvider>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { FiGlobe, FiHelpCircle, FiLogOut, FiMenu, FiX } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import useWorkProjectsStatus from '../hooks/useWorkProjectsStatus';
import { openWorkspaceGuide } from './WorkspaceGuide';
import ThemeSwitch from './ThemeSwitch';
import { getOperationalDate } from '../utils/internalOrders';
import { getWorkspaceNavSections } from '../utils/workspaceNavigation';
import { getWorkspaceBasePath, getWorkspaceRoleLabel } from '../utils/workspaceRoles';

const COMPACT_WORKSPACE_QUERY = '(max-width: 1100px)';

export default function WorkspaceSidebar() {
  const { user, logout } = useAuth();
  const { lang, toggleLang, t } = useLang();
  const location = useLocation();
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(COMPACT_WORKSPACE_QUERY).matches : false
  );
  const [isExpanded, setIsExpanded] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia(COMPACT_WORKSPACE_QUERY).matches : true
  );

  const workspaceBasePath = getWorkspaceBasePath(user?.role);
  const labels = useMemo(
    () =>
      lang === 'ar'
        ? {
            workspace: 'مساحة العمل',
            administration: 'الإدارة',
            operations: 'التشغيل الميداني',
            system: 'النظام',
            systemOwner: 'تحكم الإدارة العليا',
            reports: 'التقارير',
            tasks: 'مهامي',
            account: 'الحساب',
            overview: 'الرئيسية',
            commandCenter: 'مركز القيادة',
            operationsBoard: 'لوحة التشغيل',
            operationsDashboard: 'لوحة العمليات',
            taskOverview: 'قائمة الطلبات',
            excelUploaderOverview: 'غرفة رفع الإكسل',
            accounting: 'المحاسبة',
            accountingOverview: 'ملخص المحاسبة',
            awRequests: 'طلبات الأعمال الإضافية',
            customerAccounts: 'حسابات العملاء',
            bankReconciliation: 'البنك والمطابقة',
            contractorSettlement: 'تسويات المقاولين',
            financeReports: 'التقارير المالية',
            daftraClients: 'عملاء دفترة',
            setupGuide: 'خطوات إكمال النظام',
            installationAccounting: 'محاسبة التركيب',
            financeSettings: 'بيانات المنشأة المالية',
            additionalWorks: 'الأعمال الإضافية',
            technicianOverview: 'لوحة التشغيل',
            customerOverview: 'بوابة العميل',
            customerServiceOverview: 'لوحة خدمة العملاء',
            todayFollowUp: 'متابعة اليوم',
            zamilFollowUp: 'متابعة عملاء زامل',
            schoolCoordination: 'تنسيق المدارس',
            communicationLog: 'سجل التواصل',
            customerFile: 'ملف العميل',
            newComplaint: 'شكوى جديدة',
            newOrder: 'طلب جديد',
            customerServiceOrders: 'طلبات خدمة العملاء',
            customerReturns: 'مسترجعات العميل',
            followUpLog: 'سجل المتابعة',
            daily: 'مهام اليوم',
            weekly: 'مهام الأسبوع',
            allOrders: 'جميع الطلبات',
            complaints: 'الشكاوى',
            announcements: 'التعاميم',
            completedOrders: 'الطلبات المكتملة',
            tomorrow: 'مهام الغد',
            followUp: 'متابعة الطلبات',
            myAccount: 'حسابي',
            endOfDay: 'تقرير نهاية اليوم',
            performancePeriods: 'الأداء الأسبوعي والشهري',
            dailyMonitoring: 'تقرير متابعة اليوم',
            assignments: 'تعيين الطلبات',
            returns: 'المسترجعات',
            installationTeams: 'فرق التركيب',
            closureMonitor: 'مراقبة الإغلاق',
            fieldGuide: 'دليل الفني',
            workProjects: 'المشاريع الميدانية',
            closureCenter: 'مركز الإغلاق',
            excelSync: 'مزامنة الإكسل',
            activeDate: 'تاريخ التشغيل',
            language: 'English',
            guide: 'دليل الاستخدام',
            homepage: 'الصفحة الرئيسية',
            settings: 'الإعدادات',
            auditLogs: 'سجل التدقيق',
            systemControl: 'مراقبة النظام العليا',
            appControl: 'تحكم تطبيق الفنيين',
            tarkibProControl: 'إدارة تطبيق تركيب برو',
            openMenu: 'فتح قائمة المهام',
            closeMenu: 'إخفاء القائمة',
            menu: 'القائمة',
            role: getWorkspaceRoleLabel(user?.role, 'ar'),
            accountControl: 'الحسابات والصلاحيات',
            programsControl: 'البرامج والأجهزة',
            projects: 'المشاريع',
            schoolProjectDashboard: 'لوحة تحكم مشروع المدارس',
            schoolProject: 'مشروع المدارس',
            projectOverview: 'نظرة عامة على المشروع',
            projectCommandCenter: 'مركز قيادة المشروع',
            projectSetup: 'إعداد مشروع مدارس',
            projectPlanning: 'التخطيط والإصدارات',
            projectConfiguration: 'الإعدادات والإصدارات',
            schoolRegistry: 'سجل المدارس',
            projectExecution: 'التنفيذ والإغلاق',
            projectInspection: 'الفحص والإغلاق',
            projectChanges: 'طلبات التغيير',
            projectReports: 'تقارير المشروع',
            projectCustomersAudit: 'العملاء والتدقيق',
            projectOrders: 'طلبات المشاريع',
            projectTasks: 'مهام المشروع',
            logout: t('logout'),
          }
        : {
            workspace: 'Workspace',
            administration: 'Administration',
            operations: 'Field operations',
            system: 'System',
            systemOwner: 'Executive control',
            reports: 'Reports',
            tasks: 'My tasks',
            account: 'Account',
            overview: 'Workspace home',
            commandCenter: 'Command center',
            operationsBoard: 'Operations board',
            operationsDashboard: 'Operations dashboard',
            taskOverview: 'Task list',
            excelUploaderOverview: 'Excel upload room',
            accounting: 'Accounting',
            accountingOverview: 'Accounting summary',
            awRequests: 'Additional works requests',
            customerAccounts: 'Customer accounts',
            bankReconciliation: 'Bank and reconciliation',
            contractorSettlement: 'Contractor settlement',
            financeReports: 'Finance reports',
            daftraClients: 'Daftra clients',
            setupGuide: 'Finish setting up',
            installationAccounting: 'Installation accounting',
            financeSettings: 'Company finance settings',
            additionalWorks: 'Additional works',
            technicianOverview: 'Operations board',
            customerOverview: 'Customer portal',
            customerServiceOverview: 'Customer service board',
            todayFollowUp: 'Today follow-up',
            zamilFollowUp: 'Zamil follow-up',
            schoolCoordination: 'School coordination',
            communicationLog: 'Communication log',
            customerFile: 'Customer file',
            newComplaint: 'New complaint',
            newOrder: 'New order',
            customerServiceOrders: 'Customer service orders',
            customerReturns: 'Customer returns',
            followUpLog: 'Follow-up log',
            daily: 'Daily tasks',
            weekly: 'Weekly tasks',
            allOrders: 'All orders',
            complaints: 'Complaints',
            announcements: 'Announcements',
            completedOrders: 'Completed orders',
            tomorrow: 'Tomorrow tasks',
            followUp: 'Follow-up jobs',
            myAccount: 'My account',
            endOfDay: 'End-of-day report',
            performancePeriods: 'Weekly and monthly performance',
            dailyMonitoring: 'Daily monitoring report',
            assignments: 'Team assignments',
            returns: 'Returns',
            installationTeams: 'Installation teams',
            closureMonitor: 'Closure monitor',
            fieldGuide: 'Field guide',
            workProjects: 'Field projects',
            closureCenter: 'Closure center',
            excelSync: 'Excel sync',
            activeDate: 'Operational date',
            language: 'العربية',
            guide: 'User guide',
            homepage: 'Homepage editor',
            settings: 'Settings',
            auditLogs: 'Audit logs',
            systemControl: 'System owner control',
            appControl: 'Technician app control',
            tarkibProControl: 'Tarkib Pro app management',
            openMenu: 'Open task menu',
            closeMenu: 'Hide menu',
            menu: 'Menu',
            role: getWorkspaceRoleLabel(user?.role, 'en'),
            accountControl: 'Accounts and permissions',
            programsControl: 'Programs and devices',
            projects: 'Projects',
            schoolProjectDashboard: 'School project control',
            schoolProject: 'School project',
            projectOverview: 'Project overview',
            projectCommandCenter: 'Project command center',
            projectSetup: 'Set up school project',
            projectPlanning: 'Planning and versions',
            projectConfiguration: 'Configuration and versions',
            schoolRegistry: 'School registry',
            projectExecution: 'Execution and closure',
            projectInspection: 'Inspection and closure',
            projectChanges: 'Change requests',
            projectReports: 'Project reports',
            projectCustomersAudit: 'Customers and audit',
            projectOrders: 'Project orders',
            projectTasks: 'Project tasks',
            logout: t('logout'),
          },
    [lang, t, user?.role]
  );

  const awStatus = useAwStatus({ enabled: ['accountant', 'admin'].includes(user?.role) });
  const financeEnabled = awStatus.awHttp && awStatus.awWrites && awStatus.financeHttp;
  const daftraEnabled = financeEnabled && awStatus.daftraSync;
  const installationEnabled = financeEnabled && awStatus.installationHttp;
  const workProjectsEnabled = useWorkProjectsStatus({ enabled: ['admin', 'operations_manager'].includes(user?.role) });

  const sections = useMemo(
    () => getWorkspaceNavSections(user?.role, labels, workspaceBasePath, user, { pathname: location.pathname, financeEnabled, daftraEnabled, installationEnabled, workProjectsEnabled }),
    [labels, location.pathname, user, workspaceBasePath, financeEnabled, daftraEnabled, installationEnabled, workProjectsEnabled]
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const mediaQuery = window.matchMedia(COMPACT_WORKSPACE_QUERY);
    const syncViewport = () => {
      const nextIsMobile = mediaQuery.matches;
      setIsMobile(nextIsMobile);
      setIsExpanded((current) => (nextIsMobile ? current : true));
      if (nextIsMobile) {
        setIsExpanded(false);
      }
    };

    syncViewport();
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', syncViewport);
      return () => mediaQuery.removeEventListener('change', syncViewport);
    }

    mediaQuery.addListener(syncViewport);
    return () => mediaQuery.removeListener(syncViewport);
  }, []);

  useEffect(() => {
    if (isMobile) {
      setIsExpanded(false);
    }
  }, [isMobile, location.pathname, location.hash]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined;
    }

    document.body.classList.toggle('workspace-nav-open', Boolean(isMobile && isExpanded));

    return () => {
      document.body.classList.remove('workspace-nav-open');
    };
  }, [isExpanded, isMobile]);

  useEffect(() => {
    if (!isMobile || !isExpanded || typeof window === 'undefined') {
      return undefined;
    }

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsExpanded(false);
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isExpanded, isMobile]);

  const sidebarContent = (
    <>
      <div className="workspace-sidebar-brand">
        <span className="workspace-sidebar-role-badge">{labels.role}</span>
        {isMobile ? (
          <button
            aria-label={labels.closeMenu}
            className="workspace-sidebar-close"
            onClick={() => setIsExpanded(false)}
            type="button"
          >
            <FiX aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="workspace-sidebar-profile">
        <strong>{user?.name || 'Kumeel'}</strong>
        {user?.email ? <span>{user.email}</span> : null}
      </div>

      <div className="workspace-sidebar-date">
        <span>{labels.activeDate}</span>
        <strong>{getOperationalDate()}</strong>
      </div>

      <div className="workspace-sidebar-sections">
        {sections.map((section) => (
          <div
            className={`workspace-sidebar-section${section.grouped ? ' is-grouped' : ''}`}
            key={section.id || section.title}
          >
            <p className="workspace-sidebar-title">{section.title}</p>
            <div className="workspace-sidebar-links">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    className={({ isActive }) => {
                      const active = item.activeSearch
                        ? location.pathname + location.search === item.to || (
                            location.pathname === String(item.to).split('?')[0] &&
                            (item.activeSearchPrefixes || []).some((prefix) => location.search.startsWith(prefix))
                          ) || (
                            item.activeWhenSearchEmpty &&
                            !location.search &&
                            location.pathname === String(item.to).split('?')[0]
                          )
                        : item.activeHash
                          ? location.pathname + location.hash === item.to
                          : isActive;
                      return `workspace-sidebar-link${active ? ' active' : ''}`;
                    }}
                    end={item.end}
                    key={item.to}
                    onClick={() => {
                      if (isMobile) {
                        setIsExpanded(false);
                      }
                    }}
                    to={item.to}
                  >
                    <Icon aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="workspace-sidebar-footer">
        <button
          className="workspace-sidebar-footer-btn"
          type="button"
          onClick={() => {
            if (isMobile) setIsExpanded(false);
            openWorkspaceGuide();
          }}
        >
          <FiHelpCircle aria-hidden="true" />
          <span>{labels.guide}</span>
        </button>
        <ThemeSwitch className="workspace-sidebar-theme" lang={lang} />
        <button className="workspace-sidebar-footer-btn" type="button" onClick={toggleLang}>
          <FiGlobe aria-hidden="true" />
          <span>{labels.language}</span>
        </button>
        <button className="workspace-sidebar-footer-btn danger" type="button" onClick={logout}>
          <FiLogOut aria-hidden="true" />
          <span>{labels.logout}</span>
        </button>
      </div>
    </>
  );

  if (isMobile) {
    return (
      <>
        <button
          aria-controls="workspace-sidebar-mobile"
          aria-expanded={isExpanded}
          aria-label={isExpanded ? labels.closeMenu : labels.openMenu}
          className={`workspace-mobile-launcher${isExpanded ? ' is-hidden' : ''}`}
          onClick={() => setIsExpanded(true)}
          type="button"
        >
          <FiMenu aria-hidden="true" />
          <span>{labels.menu}</span>
        </button>

        <div
          aria-hidden={!isExpanded}
          className={`workspace-sidebar-backdrop${isExpanded ? ' is-visible' : ''}`}
          onClick={() => setIsExpanded(false)}
          role="presentation"
        />

        <aside
          className={`workspace-sidebar workspace-sidebar-mobile${isExpanded ? ' is-open' : ''}`}
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          id="workspace-sidebar-mobile"
        >
          {sidebarContent}
        </aside>
      </>
    );
  }

  return (
    <aside className="workspace-sidebar" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {sidebarContent}
    </aside>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FiAlertTriangle, FiCheckCircle, FiCompass, FiFileText, FiHelpCircle, FiSmartphone, FiStar, FiX } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { readStorage, writeStorage } from '../lib/storage';
import { getWorkspaceGuide } from '../data/workspaceGuides';
import { assistantApi } from '../services/assistantApi';
import WorkspaceAssistant from './WorkspaceAssistant';
import './WorkspaceGuide.css';

export const OPEN_WORKSPACE_GUIDE_EVENT = 'workspace-guide:open';

export const openWorkspaceGuide = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_WORKSPACE_GUIDE_EVENT));
};

const COPY = {
  ar: {
    trigger: 'دليل الصفحة',
    triggerShort: 'الدليل',
    dialogLabel: 'دليل التشغيل',
    close: 'إغلاق الدليل',
    tabs: { instructions: 'التعليمات', warnings: 'التحذيرات والإرشادات', navigation: 'التنقل', mobile: 'الجوال', assistant: 'اسأل المساعد' },
    purpose: 'ما هذه الصفحة؟',
    steps: 'خطوات العمل',
    warnings: 'تحذيرات',
    tips: 'إرشادات',
    navigation: 'التنقل في هذه الصفحة',
    mobile: 'استخدام هذه الصفحة من الجوال',
    hint: 'جديد: دليل يشرح هذه الصفحة وكيف تستخدمها.',
    hintAction: 'افتح الدليل',
    hintDismiss: 'لاحقًا',
  },
  en: {
    trigger: 'Page guide',
    triggerShort: 'Guide',
    dialogLabel: 'Operating guide',
    close: 'Close guide',
    tabs: { instructions: 'Instructions', warnings: 'Warnings & guidelines', navigation: 'Navigation', mobile: 'Mobile', assistant: 'Ask the assistant' },
    purpose: 'What is this page?',
    steps: 'How to work here',
    warnings: 'Warnings',
    tips: 'Guidelines',
    navigation: 'Moving around this page',
    mobile: 'Using this page on mobile',
    hint: 'New: a guide that explains this page and how to use it.',
    hintAction: 'Open guide',
    hintDismiss: 'Later',
  },
};

const TABS = ['instructions', 'warnings', 'navigation', 'mobile'];
const ASSISTANT_TAB = 'assistant';

const isVisible = (element) => {
  if (!element?.isConnected) return false;
  for (let node = element; node instanceof HTMLElement; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (node.hidden || node.inert || style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
};

const focusableElements = (panel) => Array.from(panel.querySelectorAll(
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]'
)).filter((element) => element.tabIndex >= 0 && isVisible(element));

const isTypingTarget = (target) => {
  const tag = String(target?.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);
};

function GuideList({ icon: Icon, items, ordered = false, title, tone = 'default' }) {
  if (!items?.length) return null;
  const ListTag = ordered ? 'ol' : 'ul';
  return (
    <section className={`workspace-guide-block is-${tone}`}>
      <h3>
        <Icon aria-hidden="true" />
        <span>{title}</span>
      </h3>
      <ListTag>
        {items.map((entry) => (
          <li key={entry}>{entry}</li>
        ))}
      </ListTag>
    </section>
  );
}

export default function WorkspaceGuide({ assistant = assistantApi }) {
  const { user } = useAuth();
  const { lang, isRTL } = useLang();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('instructions');
  const role = user?.role || '';
  const hintKey = `workspaceGuideHintSeen:${role}`;
  const [showHint, setShowHint] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const openerRef = useRef(null);
  const openRef = useRef(false);
  const copy = COPY[lang] || COPY.ar;
  const [assistantEnabled, setAssistantEnabled] = useState(false);

  // The assistant tab appears only when the server says it can answer this account.
  useEffect(() => {
    if (!role || role === 'customer') {
      setAssistantEnabled(false);
      return undefined;
    }
    const controller = new AbortController();
    // Never let the optional assistant break the guide: any failure keeps the tab hidden.
    Promise.resolve()
      .then(() => assistant.status({ signal: controller.signal }))
      .then((enabled) => { if (!controller.signal.aborted) setAssistantEnabled(enabled === true); })
      .catch(() => { if (!controller.signal.aborted) setAssistantEnabled(false); });
    return () => controller.abort();
  }, [assistant, role]);
  const tabs = assistantEnabled ? [...TABS, ASSISTANT_TAB] : TABS;

  const guide = useMemo(
    () => getWorkspaceGuide({ pathname: location.pathname, search: location.search, lang }),
    [lang, location.pathname, location.search]
  );

  useEffect(() => {
    setShowHint(Boolean(role) && !readStorage(hintKey));
  }, [hintKey, role]);

  const dismissHint = useCallback(() => {
    setShowHint(false);
    writeStorage(hintKey, '1');
  }, [hintKey]);

  const { page, sectionNote } = guide;
  const hasGuide = Boolean(page);

  useEffect(() => {
    if (!hasGuide) return undefined;
    const header = document.querySelector('.nav-wrap');
    if (!header) return undefined;
    const measureHeader = () => setHeaderHeight(Math.ceil(header.getBoundingClientRect().height));
    measureHeader();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureHeader);
    observer?.observe(header);
    window.addEventListener('resize', measureHeader);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureHeader);
    };
  }, [hasGuide, lang, location.pathname]);

  const floatingStyle = { '--workspace-guide-header-height': `${headerHeight}px` };

  const openGuide = useCallback(() => {
    if (!hasGuide) return;
    if (!openRef.current) openerRef.current = document.activeElement;
    openRef.current = true;
    setTab('instructions');
    setOpen(true);
    dismissHint();
  }, [dismissHint, hasGuide]);

  const closeGuide = useCallback(() => {
    openRef.current = false;
    setOpen(false);
    const opener = openerRef.current;
    if (opener instanceof HTMLElement && opener !== document.body && isVisible(opener) && !opener.disabled) opener.focus();
    if (document.activeElement !== opener || opener === document.body || !isVisible(opener)) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    openRef.current = false;
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOpen = () => openGuide();
    const handleKey = (event) => {
      if (event.key === 'Escape' && open) {
        closeGuide();
        return;
      }
      if ((event.key === '?' || event.key === '؟') && !event.ctrlKey && !event.metaKey && !isTypingTarget(event.target)) {
        event.preventDefault();
        if (open) closeGuide();
        else openGuide();
      }
    };
    window.addEventListener(OPEN_WORKSPACE_GUIDE_EVENT, handleOpen);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener(OPEN_WORKSPACE_GUIDE_EVENT, handleOpen);
      window.removeEventListener('keydown', handleKey);
    };
  }, [closeGuide, open, openGuide]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    document.body.classList.toggle('workspace-guide-open', open);
    if (!open) return () => document.body.classList.remove('workspace-guide-open');
    const panel = panelRef.current;
    panel?.focus();
    const containFocus = (event) => {
      if (openRef.current && panel && !panel.contains(event.target)) panel.focus();
    };
    const trapTab = (event) => {
      if (event.key !== 'Tab' || !panel) return;
      const targets = focusableElements(panel);
      const current = targets.indexOf(document.activeElement);
      if (!targets.length) {
        event.preventDefault();
        panel.focus();
      } else if (current < 0 || (!event.shiftKey && current === targets.length - 1) || (event.shiftKey && current === 0)) {
        event.preventDefault();
        targets[event.shiftKey ? targets.length - 1 : 0].focus();
      }
    };
    document.addEventListener('keydown', trapTab);
    document.addEventListener('focusin', containFocus);
    return () => {
      document.body.classList.remove('workspace-guide-open');
      document.removeEventListener('keydown', trapTab);
      document.removeEventListener('focusin', containFocus);
    };
  }, [open]);

  if (!hasGuide) return null;

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={copy.trigger}
        className="workspace-guide-trigger"
        onClick={openGuide}
        ref={triggerRef}
        style={floatingStyle}
        type="button"
      >
        <FiHelpCircle aria-hidden="true" />
        <span className="workspace-guide-trigger-full">{copy.trigger}</span>
        <span className="workspace-guide-trigger-short">{copy.triggerShort}</span>
      </button>

      {showHint && !open ? (
        <div className="workspace-guide-hint" dir={isRTL ? 'rtl' : 'ltr'} role="status" style={floatingStyle}>
          <p>{copy.hint}</p>
          <div>
            <button className="workspace-guide-hint-primary" onClick={openGuide} type="button">{copy.hintAction}</button>
            <button onClick={dismissHint} type="button">{copy.hintDismiss}</button>
          </div>
        </div>
      ) : null}

      {open ? (
        <div className="workspace-guide-layer" dir={isRTL ? 'rtl' : 'ltr'}>
          <div aria-hidden="true" className="workspace-guide-backdrop" onClick={closeGuide} />
          <aside
            aria-label={copy.dialogLabel}
            aria-modal="true"
            className="workspace-guide-panel"
            ref={panelRef}
            role="dialog"
            tabIndex={-1}
          >
            <header className="workspace-guide-head">
              <div>
                <span className="workspace-guide-eyebrow">{copy.dialogLabel}</span>
                <h2>{page.title}</h2>
              </div>
              <button aria-label={copy.close} className="workspace-guide-close" onClick={closeGuide} type="button">
                <FiX aria-hidden="true" />
              </button>
            </header>

            <div aria-label={copy.dialogLabel} className="workspace-guide-tabs" role="tablist">
              {tabs.map((key) => (
                <button
                  aria-controls={`workspace-guide-tab-${key}`}
                  aria-selected={tab === key}
                  className={tab === key ? 'active' : ''}
                  id={`workspace-guide-tabbtn-${key}`}
                  key={key}
                  onClick={() => setTab(key)}
                  onKeyDown={(event) => {
                    const index = tabs.indexOf(key);
                    let next;
                    if (event.key === 'Home') next = 0;
                    else if (event.key === 'End') next = tabs.length - 1;
                    else if (event.key === 'ArrowRight') next = (index + (isRTL ? -1 : 1) + tabs.length) % tabs.length;
                    else if (event.key === 'ArrowLeft') next = (index + (isRTL ? 1 : -1) + tabs.length) % tabs.length;
                    else return;
                    event.preventDefault();
                    setTab(tabs[next]);
                    panelRef.current?.querySelector(`#workspace-guide-tabbtn-${tabs[next]}`)?.focus();
                  }}
                  role="tab"
                  tabIndex={tab === key ? 0 : -1}
                  type="button"
                >
                  {copy.tabs[key]}
                </button>
              ))}
            </div>

            <div
              aria-labelledby={`workspace-guide-tabbtn-${tab}`}
              className="workspace-guide-body"
              id={`workspace-guide-tab-${tab}`}
              role="tabpanel"
              tabIndex={0}
            >
              {tab === 'instructions' ? (
                <>
                  <section className="workspace-guide-block is-intro">
                    <h3>
                      <FiFileText aria-hidden="true" />
                      <span>{copy.purpose}</span>
                    </h3>
                    <p>{page.purpose}</p>
                    {sectionNote ? <p className="workspace-guide-section-note">{sectionNote}</p> : null}
                  </section>
                  <GuideList icon={FiCheckCircle} items={page.steps} ordered title={copy.steps} />
                </>
              ) : null}

              {tab === 'warnings' ? (
                <>
                  <GuideList icon={FiAlertTriangle} items={page.warnings} title={copy.warnings} tone="warning" />
                  <GuideList icon={FiStar} items={page.tips} title={copy.tips} tone="tip" />
                </>
              ) : null}

              {tab === 'navigation' ? <GuideList icon={FiCompass} items={page.navigation} title={copy.navigation} /> : null}

              {tab === 'mobile' ? <GuideList icon={FiSmartphone} items={page.mobile} title={copy.mobile} /> : null}

              {tab === ASSISTANT_TAB && assistantEnabled ? (
                <WorkspaceAssistant api={assistant} lang={lang} pageKey={guide.pageKey} />
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}

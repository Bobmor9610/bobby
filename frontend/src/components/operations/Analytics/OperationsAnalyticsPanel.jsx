import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';

const OperationsAnalytics = lazy(() => import('../../OperationsAnalytics'));

function DeferredAnalytics({ analytics, lang }) {
  const boundaryRef = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = boundaryRef.current;
    if (!node) return undefined;
    if (typeof IntersectionObserver !== 'function') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: '240px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="ops-analytics-deferred" ref={boundaryRef}>
      {visible ? (
        <Suspense fallback={<div className="panel ops-analytics-placeholder" />}>
          <OperationsAnalytics analytics={analytics} chartsOnly lang={lang} />
        </Suspense>
      ) : <div className="ops-analytics-placeholder" aria-hidden="true" />}
    </div>
  );
}

export default function OperationsAnalyticsPanel({ analytics, error, lang, loading, onCriticalSelect, onRetry, t }) {
  if (error) {
    return (
      <section className="panel ops-dashboard-only">
        <p className="muted">{error.message || t.syncError}</p>
        <button className="btn-light" type="button" onClick={onRetry}>{t.refresh}</button>
      </section>
    );
  }

  return (
    <div className="ops-dashboard-only">
      <Suspense fallback={<section className="panel"><p className="muted">{t.loading}</p></section>}>
        <OperationsAnalytics
          analytics={analytics}
          lang={lang}
          loading={loading}
          onCriticalSelect={onCriticalSelect}
        />
      </Suspense>
      <DeferredAnalytics analytics={analytics} lang={lang} />
    </div>
  );
}

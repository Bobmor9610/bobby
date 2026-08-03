import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiCheckCircle, FiRefreshCw, FiSave, FiSearch, FiShield, FiSlash, FiSmartphone } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { kumeeltechAppControlService } from '../services/api';

const OWNER_EMAIL = 'komeil9610@gmail.com';
const DEFAULT_MESSAGE = 'تم إيقاف التطبيق مؤقتاً من الإدارة.';

const copy = {
  ar: {
    eyebrow: 'تطبيق الفنيين الداخلي',
    title: 'تحكم تطبيق Kumeeltech',
    subtitle: 'إيقاف وتشغيل التطبيق الداخلي ومراجعة الأجهزة التي فتحت التطبيق.',
    globalStatus: 'حالة التطبيق',
    running: 'يعمل',
    stopped: 'موقوف',
    enable: 'تشغيل التطبيق',
    disable: 'إيقاف التطبيق',
    message: 'رسالة الإيقاف',
    minVersionCode: 'أقل رقم إصدار مسموح',
    minVersionName: 'أقل إصدار مسموح',
    weeklyCheck: 'الفحص أسبوعي',
    save: 'حفظ',
    saving: 'جارٍ الحفظ...',
    refresh: 'تحديث',
    devices: 'الأجهزة',
    devicesHint: 'تظهر الأجهزة بعد أول فحص أسبوعي من التطبيق.',
    search: 'بحث بالجهاز أو الإصدار أو الاسم',
    device: 'الجهاز',
    version: 'الإصدار',
    lastSeen: 'آخر ظهور',
    status: 'الحالة',
    allow: 'سماح',
    block: 'حظر',
    allowed: 'مسموح',
    blocked: 'محظور',
    noDevices: 'لا توجد أجهزة مسجلة بعد.',
    forbidden: 'هذه الصفحة مخصصة لحساب الإدارة المحدد فقط.',
    saved: 'تم حفظ التحكم.',
    updated: 'تم تحديث الجهاز.',
    failed: 'تعذر تحميل أو حفظ التحكم.',
  },
  en: {
    eyebrow: 'Internal technician app',
    title: 'Kumeeltech App Control',
    subtitle: 'Control the internal Android app and review devices that opened it.',
    globalStatus: 'App status',
    running: 'Running',
    stopped: 'Stopped',
    enable: 'Enable app',
    disable: 'Disable app',
    message: 'Disabled message',
    minVersionCode: 'Minimum version code',
    minVersionName: 'Minimum version name',
    weeklyCheck: 'Weekly check',
    save: 'Save',
    saving: 'Saving...',
    refresh: 'Refresh',
    devices: 'Devices',
    devicesHint: 'Devices appear after the app completes its weekly check.',
    search: 'Search device, version, or label',
    device: 'Device',
    version: 'Version',
    lastSeen: 'Last seen',
    status: 'Status',
    allow: 'Allow',
    block: 'Block',
    allowed: 'Allowed',
    blocked: 'Blocked',
    noDevices: 'No devices have checked in yet.',
    forbidden: 'This page is restricted to the configured owner account.',
    saved: 'Control saved.',
    updated: 'Device updated.',
    failed: 'Unable to load or save control.',
  },
};

const normalizeControl = (control = {}) => ({
  enabled: control.enabled !== false,
  message: control.message || DEFAULT_MESSAGE,
  minVersionName: control.minVersionName || '',
  minVersionCode: Number(control.minVersionCode || 0) || 0,
  weeklyCheckIntervalDays: 7,
  updatedAt: control.updatedAt || null,
});

const formatDate = (value, lang) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
};

export default function KumeeltechAppControl() {
  const { user } = useAuth();
  const { lang } = useLang();
  const labels = copy[lang] || copy.ar;
  const isOwner = String(user?.email || '').trim().toLowerCase() === OWNER_EMAIL;
  const [control, setControl] = useState(() => normalizeControl());
  const [devices, setDevices] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!isOwner) return;
    try {
      setLoading(true);
      const response = await kumeeltechAppControlService.get();
      setControl(normalizeControl(response.data?.control));
      setDevices(Array.isArray(response.data?.devices) ? response.data.devices : []);
    } catch {
      toast.error(labels.failed);
    } finally {
      setLoading(false);
    }
  }, [isOwner, labels.failed]);

  useEffect(() => {
    load();
  }, [load]);

  const filteredDevices = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return devices;
    return devices.filter((device) =>
      [device.deviceId, device.userLabel, device.appVersionName, device.packageName, device.manufacturer, device.model]
        .some((value) => String(value || '').toLowerCase().includes(text))
    );
  }, [devices, query]);

  const saveControl = async () => {
    try {
      setSaving(true);
      const response = await kumeeltechAppControlService.updateControl(control);
      setControl(normalizeControl(response.data?.control));
      toast.success(labels.saved);
    } catch {
      toast.error(labels.failed);
    } finally {
      setSaving(false);
    }
  };

  const updateDevice = async (device, allowed) => {
    try {
      const response = await kumeeltechAppControlService.updateDevice(device.deviceId, {
        allowed,
        userLabel: device.userLabel || '',
      });
      const nextDevice = response.data?.device;
      if (nextDevice) {
        setDevices((current) => current.map((item) => (item.deviceId === nextDevice.deviceId ? nextDevice : item)));
      }
      toast.success(labels.updated);
    } catch {
      toast.error(labels.failed);
    }
  };

  if (!isOwner) {
    return (
      <div className="admin-settings-page app-control-page">
        <section className="admin-settings-hero">
          <span className="program-control-kicker"><FiShield aria-hidden="true" /> {labels.eyebrow}</span>
          <h1>{labels.title}</h1>
          <p>{labels.forbidden}</p>
        </section>
      </div>
    );
  }

  return (
    <div className="admin-settings-page app-control-page">
      <section className="admin-settings-hero">
        <span className="program-control-kicker"><FiSmartphone aria-hidden="true" /> {labels.eyebrow}</span>
        <h1>{labels.title}</h1>
        <p>{labels.subtitle}</p>
      </section>

      <section className="admin-settings-status-grid app-control-status-grid">
        <article className={`admin-settings-status-card ${control.enabled ? 'good' : 'warn'}`}>
          {control.enabled ? <FiCheckCircle aria-hidden="true" /> : <FiSlash aria-hidden="true" />}
          <span>{labels.globalStatus}</span>
          <strong>{control.enabled ? labels.running : labels.stopped}</strong>
        </article>
        <article className="admin-settings-status-card">
          <FiRefreshCw aria-hidden="true" />
          <span>{labels.weeklyCheck}</span>
          <strong>7</strong>
        </article>
        <article className="admin-settings-status-card">
          <FiSmartphone aria-hidden="true" />
          <span>{labels.devices}</span>
          <strong>{devices.length}</strong>
        </article>
      </section>

      <section className="program-control-section app-control-panel">
        <div className="program-control-section-head">
          <div>
            <h2>{labels.globalStatus}</h2>
            <p>{formatDate(control.updatedAt, lang)}</p>
          </div>
          <button className="btn-light" type="button" onClick={load} disabled={loading}>
            <FiRefreshCw aria-hidden="true" />
            <span>{labels.refresh}</span>
          </button>
        </div>

        <div className="app-control-form">
          <div className="segmented-control app-control-toggle">
            <button className={control.enabled ? 'active' : ''} type="button" onClick={() => setControl((current) => ({ ...current, enabled: true }))}>
              {labels.enable}
            </button>
            <button className={!control.enabled ? 'active' : ''} type="button" onClick={() => setControl((current) => ({ ...current, enabled: false }))}>
              {labels.disable}
            </button>
          </div>

          <label className="admin-settings-field wide">
            <span>{labels.message}</span>
            <textarea
              rows={3}
              value={control.message}
              onChange={(event) => setControl((current) => ({ ...current, message: event.target.value }))}
            />
          </label>

          <label className="admin-settings-field">
            <span>{labels.minVersionCode}</span>
            <input
              type="number"
              min="0"
              value={control.minVersionCode}
              onChange={(event) => setControl((current) => ({ ...current, minVersionCode: Number(event.target.value || 0) || 0 }))}
            />
          </label>

          <label className="admin-settings-field">
            <span>{labels.minVersionName}</span>
            <input
              value={control.minVersionName}
              onChange={(event) => setControl((current) => ({ ...current, minVersionName: event.target.value }))}
            />
          </label>

          <button className="btn-primary" type="button" onClick={saveControl} disabled={saving}>
            <FiSave aria-hidden="true" />
            <span>{saving ? labels.saving : labels.save}</span>
          </button>
        </div>
      </section>

      <section className="program-control-section app-control-panel">
        <div className="program-control-section-head">
          <div>
            <h2>{labels.devices}</h2>
            <p>{labels.devicesHint}</p>
          </div>
          <label className="app-control-search">
            <FiSearch aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={labels.search} />
          </label>
        </div>

        <div className="app-control-device-table">
          {filteredDevices.length ? (
            filteredDevices.map((device) => (
              <article className="app-control-device-row" key={device.deviceId}>
                <div>
                  <strong>{device.userLabel || `${device.manufacturer || ''} ${device.model || ''}`.trim() || device.deviceId}</strong>
                  <span>{device.deviceId}</span>
                </div>
                <div>
                  <small>{labels.version}</small>
                  <span>{device.appVersionName || '-'} ({device.appVersionCode || 0})</span>
                </div>
                <div>
                  <small>{labels.lastSeen}</small>
                  <span>{formatDate(device.lastSeenAt, lang)}</span>
                </div>
                <div>
                  <small>{labels.status}</small>
                  <span className={`program-control-count-pill ${device.allowed ? 'good' : 'warn'}`}>
                    {device.allowed ? labels.allowed : labels.blocked}
                  </span>
                </div>
                <div className="app-control-device-actions">
                  <button className="btn-light" type="button" onClick={() => updateDevice(device, true)} disabled={device.allowed}>
                    {labels.allow}
                  </button>
                  <button className="btn-danger" type="button" onClick={() => updateDevice(device, false)} disabled={!device.allowed}>
                    {labels.block}
                  </button>
                </div>
              </article>
            ))
          ) : (
            <p className="app-control-empty">{labels.noDevices}</p>
          )}
        </div>
      </section>
    </div>
  );
}

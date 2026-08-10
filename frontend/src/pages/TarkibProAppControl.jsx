import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiActivity, FiCheckCircle, FiRefreshCw, FiSave, FiSearch, FiShield, FiSlash, FiSmartphone, FiUsers } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { tarkibProAppControlService } from '../services/api';

const OWNER_EMAIL = 'komeil9610@gmail.com';
const DEFAULT_MESSAGE = 'تم إيقاف تطبيق تركيب برو مؤقتاً من الإدارة.';

const copy = {
  ar: {
    eyebrow: 'تطبيق Android المستقل', title: 'إدارة تطبيق تركيب برو',
    subtitle: 'مفتاح إيقاف مستقل، الأجهزة والمستخدمون، الإصدارات، وسجل أحداث التطبيق.',
    status: 'حالة التطبيق', running: 'يعمل', stopped: 'موقوف', enable: 'تشغيل التطبيق', disable: 'إيقاف التطبيق',
    message: 'رسالة الإيقاف', minCode: 'أقل رقم إصدار', minName: 'اسم الإصدار الأدنى', interval: 'فترة التحقق بالدقائق',
    save: 'حفظ التحكم', saving: 'جارٍ الحفظ…', refresh: 'تحديث', devices: 'الأجهزة والمستخدمون', logs: 'سجل التطبيق',
    users: 'المستخدمون المعروفون', search: 'بحث بالمستخدم أو الجهاز أو الإصدار', device: 'الجهاز', user: 'المستخدم',
    version: 'الإصدار', lastSeen: 'آخر ظهور', allowed: 'مسموح', blocked: 'محظور', allow: 'سماح', block: 'حظر',
    noDevices: 'لم يتصل أي جهاز بالتطبيق بعد.', noLogs: 'لا توجد أحداث مسجلة بعد.', saved: 'تم حفظ تحكم تركيب برو.',
    updated: 'تم تحديث تصريح الجهاز.', failed: 'تعذر تحميل أو حفظ بيانات تطبيق تركيب برو.', forbidden: 'هذه الصفحة خاصة بحساب المالك.',
  },
  en: {
    eyebrow: 'Independent Android app', title: 'Tarkib Pro App Management',
    subtitle: 'Independent kill switch, devices and users, versions, and application event log.',
    status: 'App status', running: 'Running', stopped: 'Stopped', enable: 'Enable app', disable: 'Disable app',
    message: 'Disabled message', minCode: 'Minimum version code', minName: 'Minimum version name', interval: 'Check interval in minutes',
    save: 'Save control', saving: 'Saving…', refresh: 'Refresh', devices: 'Devices and users', logs: 'Application log',
    users: 'Known users', search: 'Search user, device, or version', device: 'Device', user: 'User', version: 'Version',
    lastSeen: 'Last seen', allowed: 'Allowed', blocked: 'Blocked', allow: 'Allow', block: 'Block',
    noDevices: 'No device has connected to this app yet.', noLogs: 'No events have been recorded yet.', saved: 'Tarkib Pro control saved.',
    updated: 'Device permission updated.', failed: 'Unable to load or save Tarkib Pro data.', forbidden: 'This page is restricted to the owner account.',
  },
};

const normalizeControl = (value = {}) => ({
  enabled: value.enabled !== false,
  message: value.message || DEFAULT_MESSAGE,
  minVersionName: value.minVersionName || '',
  minVersionCode: Number(value.minVersionCode || 0) || 0,
  checkIntervalMinutes: Number(value.checkIntervalMinutes || 360) || 360,
  updatedAt: value.updatedAt || null,
});

const formatDate = (value, lang) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

export default function TarkibProAppControl() {
  const { user } = useAuth();
  const { lang } = useLang();
  const labels = copy[lang] || copy.ar;
  const isOwner = String(user?.email || '').trim().toLowerCase() === OWNER_EMAIL;
  const [control, setControl] = useState(normalizeControl);
  const [devices, setDevices] = useState([]);
  const [logs, setLogs] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!isOwner) return;
    try {
      setLoading(true);
      const response = await tarkibProAppControlService.get();
      setControl(normalizeControl(response.data?.control));
      setDevices(Array.isArray(response.data?.devices) ? response.data.devices : []);
      setLogs(Array.isArray(response.data?.logs) ? response.data.logs : []);
    } catch {
      toast.error(labels.failed);
    } finally {
      setLoading(false);
    }
  }, [isOwner, labels.failed]);

  useEffect(() => { load(); }, [load]);

  const filteredDevices = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return devices;
    return devices.filter((item) => [item.deviceId, item.userLabel, item.userEmail, item.model, item.appVersionName]
      .some((value) => String(value || '').toLowerCase().includes(text)));
  }, [devices, query]);
  const uniqueUsers = useMemo(() => new Set(devices.map((item) => item.userEmail || item.userLabel).filter(Boolean)).size, [devices]);

  const save = async () => {
    try {
      setSaving(true);
      const response = await tarkibProAppControlService.updateControl(control);
      setControl(normalizeControl(response.data?.control));
      toast.success(labels.saved);
      await load();
    } catch {
      toast.error(labels.failed);
    } finally {
      setSaving(false);
    }
  };

  const updateDevice = async (device, allowed) => {
    try {
      const response = await tarkibProAppControlService.updateDevice(device.deviceId, { allowed, userLabel: device.userLabel || '' });
      const updated = response.data?.device;
      if (updated) setDevices((items) => items.map((item) => item.deviceId === updated.deviceId ? updated : item));
      toast.success(labels.updated);
    } catch {
      toast.error(labels.failed);
    }
  };

  if (!isOwner) return <div className="admin-settings-page"><section className="admin-settings-hero"><h1>{labels.title}</h1><p>{labels.forbidden}</p></section></div>;

  return (
    <div className="admin-settings-page app-control-page">
      <section className="admin-settings-hero">
        <span className="program-control-kicker"><FiShield aria-hidden="true" /> {labels.eyebrow}</span>
        <h1>{labels.title}</h1><p>{labels.subtitle}</p>
      </section>

      <section className="admin-settings-status-grid app-control-status-grid">
        <article className={`admin-settings-status-card ${control.enabled ? 'good' : 'warn'}`}>
          {control.enabled ? <FiCheckCircle /> : <FiSlash />}<span>{labels.status}</span><strong>{control.enabled ? labels.running : labels.stopped}</strong>
        </article>
        <article className="admin-settings-status-card"><FiSmartphone /><span>{labels.devices}</span><strong>{devices.length}</strong></article>
        <article className="admin-settings-status-card"><FiUsers /><span>{labels.users}</span><strong>{uniqueUsers}</strong></article>
        <article className="admin-settings-status-card"><FiActivity /><span>{labels.logs}</span><strong>{logs.length}</strong></article>
      </section>

      <section className="program-control-section app-control-panel">
        <div className="program-control-section-head"><div><h2>{labels.status}</h2><p>{formatDate(control.updatedAt, lang)}</p></div>
          <button className="btn-light" type="button" onClick={load} disabled={loading}><FiRefreshCw /><span>{labels.refresh}</span></button></div>
        <div className="app-control-form">
          <div className="segmented-control app-control-toggle">
            <button className={control.enabled ? 'active' : ''} type="button" onClick={() => setControl((item) => ({ ...item, enabled: true }))}>{labels.enable}</button>
            <button className={!control.enabled ? 'active' : ''} type="button" onClick={() => setControl((item) => ({ ...item, enabled: false }))}>{labels.disable}</button>
          </div>
          <label className="admin-settings-field wide"><span>{labels.message}</span><textarea rows={3} maxLength={500} value={control.message} onChange={(event) => setControl((item) => ({ ...item, message: event.target.value }))} /></label>
          <label className="admin-settings-field"><span>{labels.minCode}</span><input type="number" min="0" value={control.minVersionCode} onChange={(event) => setControl((item) => ({ ...item, minVersionCode: Number(event.target.value || 0) }))} /></label>
          <label className="admin-settings-field"><span>{labels.minName}</span><input maxLength={40} value={control.minVersionName} onChange={(event) => setControl((item) => ({ ...item, minVersionName: event.target.value }))} /></label>
          <label className="admin-settings-field"><span>{labels.interval}</span><input type="number" min="15" max="10080" value={control.checkIntervalMinutes} onChange={(event) => setControl((item) => ({ ...item, checkIntervalMinutes: Number(event.target.value || 360) }))} /></label>
          <button className="btn-primary" type="button" onClick={save} disabled={saving}><FiSave /><span>{saving ? labels.saving : labels.save}</span></button>
        </div>
      </section>

      <section className="program-control-section app-control-panel">
        <div className="program-control-section-head"><div><h2>{labels.devices}</h2></div><label className="app-control-search"><FiSearch /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={labels.search} /></label></div>
        <div className="app-control-device-table">
          {filteredDevices.length ? filteredDevices.map((device) => (
            <article className="app-control-device-row" key={device.deviceId}>
              <div><strong>{device.userLabel || device.userEmail || `${device.manufacturer || ''} ${device.model || ''}`.trim() || device.deviceId}</strong><span>{device.userEmail || device.deviceId}</span></div>
              <div><small>{labels.device}</small><span>{device.manufacturer} {device.model}</span></div>
              <div><small>{labels.version}</small><span>{device.appVersionName || '-'} ({device.appVersionCode || 0})</span></div>
              <div><small>{labels.lastSeen}</small><span>{formatDate(device.lastSeenAt, lang)}</span></div>
              <div><small>{labels.status}</small><span className={`program-control-count-pill ${device.allowed ? 'good' : 'warn'}`}>{device.allowed ? labels.allowed : labels.blocked}</span></div>
              <div className="app-control-device-actions"><button className="btn-light" type="button" onClick={() => updateDevice(device, true)} disabled={device.allowed}>{labels.allow}</button><button className="btn-danger" type="button" onClick={() => updateDevice(device, false)} disabled={!device.allowed}>{labels.block}</button></div>
            </article>
          )) : <p className="app-control-empty">{labels.noDevices}</p>}
        </div>
      </section>

      <section className="program-control-section app-control-panel">
        <div className="program-control-section-head"><div><h2>{labels.logs}</h2></div></div>
        <div className="app-control-device-table">
          {logs.length ? logs.map((event) => (
            <article className="app-control-device-row app-control-log-row" key={event.id}>
              <div><strong>{event.message || event.eventType}</strong><span>{event.eventType}</span></div>
              <div><small>{labels.device}</small><span>{event.deviceId || '-'}</span></div>
              <div><small>{labels.user}</small><span>{event.userLabel || '-'}</span></div>
              <div><small>{labels.lastSeen}</small><span>{formatDate(event.createdAt, lang)}</span></div>
            </article>
          )) : <p className="app-control-empty">{labels.noLogs}</p>}
        </div>
      </section>
    </div>
  );
}

import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import coreRepository from '../repositories/coreRepository';
import { doesTechnicianCoverCity } from '../utils/technicianCoverage';
import { buildAvailabilityDraftForCoverage, createTeamForm } from '../utils/operations/workspace';
import { getOrderDeviceCount, isOrderClosedStatus } from '../utils/internalOrders';

export default function useOperationsTeams({ enabled = true, lang, orders, setDashboard, t, technicians, todayOrders, tomorrowOrders }) {
  const [teamForm, setTeamForm] = useState(() => createTeamForm());
  const [editingTechnicianId, setEditingTechnicianId] = useState('');
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [deletingTechnicianId, setDeletingTechnicianId] = useState('');
  const [updatingTechnicianId, setUpdatingTechnicianId] = useState('');
  const [teamCoverageFilter, setTeamCoverageFilter] = useState('all');
  const technicianWorkloads = useMemo(() => (enabled ? technicians : []).map((technician) => {
    const today = todayOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
    const tomorrow = tomorrowOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
    const active = orders.filter((order) => String(order.technicianId || '') === String(technician.id) && !isOrderClosedStatus(order.status));
    return { ...technician, todayOrdersCount: today.length, tomorrowOrdersCount: tomorrow.length, activeOrdersCount: active.length, todayDevicesCount: today.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), tomorrowDevicesCount: tomorrow.reduce((sum, order) => sum + getOrderDeviceCount(order), 0) };
  }).sort((a, b) => b.todayOrdersCount - a.todayOrdersCount || b.tomorrowOrdersCount - a.tomorrowOrdersCount || b.activeOrdersCount - a.activeOrdersCount || String(a.name || '').localeCompare(String(b.name || ''), 'ar')), [enabled, orders, technicians, todayOrders, tomorrowOrders]);
  const filteredTechnicianWorkloads = useMemo(() => teamCoverageFilter === 'all' ? technicianWorkloads : technicianWorkloads.filter((technician) => doesTechnicianCoverCity(technician.coverageKeys || technician.zone, teamCoverageFilter)), [teamCoverageFilter, technicianWorkloads]);
  const replaceTechnician = (technician) => setDashboard((current) => {
    if (!current || !technician) return current;
    const exists = (current.technicians || []).some((item) => String(item.id) === String(technician.id));
    return { ...current, technicians: exists ? (current.technicians || []).map((item) => String(item.id) === String(technician.id) ? technician : item) : [...(current.technicians || []), technician] };
  });
  const handleAvailability = async (id, status) => {
    const technician = technicians.find((item) => String(item.id) === String(id));
    const keys = Array.isArray(technician?.coverageKeys) ? technician.coverageKeys : [technician?.zone].filter(Boolean);
    const availabilityByCoverage = keys.reduce((next, key) => { const current = technician?.coverageAvailability?.[key] || {}; next[key] = { isAvailable: status === 'available', dailyAcCapacity: Math.max(0, Number.parseInt(current.dailyAcCapacity || 0, 10) || 0) }; return next; }, {});
    try { setUpdatingTechnicianId(String(id)); const data = await coreRepository.technicians.updateAvailability(id, { status, availabilityByCoverage }); replaceTechnician(data?.technician); toast.success(t.availabilitySaved); }
    catch (error) { toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر تحديث حالة التوفر.' : 'Unable to update availability')); }
    finally { setUpdatingTechnicianId(''); }
  };
  const handleCreateTeam = async (event) => { event.preventDefault(); try { setCreatingTeam(true); const payload = { ...teamForm, availabilityByCoverage: buildAvailabilityDraftForCoverage({ status: teamForm.status, coverageAvailability: teamForm.availabilityByCoverage }, teamForm.coverageKeys) }; const data = editingTechnicianId ? await coreRepository.technicians.update(editingTechnicianId, payload) : await coreRepository.technicians.create(payload); replaceTechnician(data?.technician); setTeamForm(createTeamForm()); setEditingTechnicianId(''); toast.success(editingTechnicianId ? t.teamUpdated : t.teamCreated); } catch (error) { toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر حفظ بيانات الفني.' : 'Unable to save technician data')); } finally { setCreatingTeam(false); } };
  const handleDeleteTechnician = async (id) => { if (!window.confirm(t.deleteConfirm)) return; try { setDeletingTechnicianId(String(id)); await coreRepository.technicians.remove(id); setDashboard((current) => current ? { ...current, technicians: (current.technicians || []).filter((item) => String(item.id) !== String(id)) } : current); if (String(editingTechnicianId) === String(id)) { setEditingTechnicianId(''); setTeamForm(createTeamForm()); } toast.success(t.teamDeleted); } catch (error) { toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر حذف الفني.' : 'Unable to delete technician')); } finally { setDeletingTechnicianId(''); } };
  const startEditingTechnician = (technician) => { const parts = String(technician?.name || '').trim().split(/\s+/); const coverageKeys = technician?.coverageKeys?.length ? technician.coverageKeys : [technician?.zone || 'central']; setEditingTechnicianId(String(technician?.id || '')); setTeamForm({ firstName: parts.slice(0, -1).join(' ') || parts[0] || '', lastName: parts.slice(-1).join(' ') || '', email: technician?.email || '', phone: technician?.phone || '', password: '', excelTechnicianCode: technician?.excelTechnicianCode || '', coverageKeys, availabilityByCoverage: buildAvailabilityDraftForCoverage(technician, coverageKeys), notes: technician?.notes || '', status: technician?.status || 'available' }); };
  const cancelEditing = () => { setEditingTechnicianId(''); setTeamForm(createTeamForm()); };
  const toggleCoverage = (key) => setTeamForm((current) => { const keys = Array.isArray(current.coverageKeys) ? current.coverageKeys : []; const nextCoverageKeys = keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]; const coverageKeys = nextCoverageKeys.length ? nextCoverageKeys : [key]; return { ...current, coverageKeys, availabilityByCoverage: buildAvailabilityDraftForCoverage({ status: current.status, coverageAvailability: current.availabilityByCoverage }, coverageKeys) }; });
  const updateTeamCapacity = (coverageKey, patch) => setTeamForm((current) => ({ ...current, availabilityByCoverage: { ...(current.availabilityByCoverage || {}), [coverageKey]: { ...((current.availabilityByCoverage || {})[coverageKey] || { isAvailable: String(current.status || 'available') === 'available', dailyAcCapacity: 0 }), ...patch } } }));
  return { cancelEditing, creatingTeam, deletingTechnicianId, editingTechnicianId, filteredTechnicianWorkloads, handleAvailability, handleCreateTeam, handleDeleteTechnician, setTeamCoverageFilter, setTeamForm, startEditingTechnician, teamCoverageFilter, teamForm, technicianWorkloads, toggleCoverage, updateTeamCapacity, updatingTechnicianId };
}

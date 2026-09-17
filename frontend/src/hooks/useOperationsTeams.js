import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import coreRepository from '../repositories/coreRepository';
import { doesTechnicianCoverCity, toggleTechnicianCoverageSelection } from '../utils/technicianCoverage';
import { buildAvailabilityDraftForCoverage, createTeamForm } from '../utils/operations/workspace';
import { getOrderDeviceCount, isOrderClosedStatus } from '../utils/internalOrders';

const normalizeTeamSearch = (value) => String(value || '').trim().toLocaleLowerCase();

export const filterTeamWorkloads = (technicians = [], filters = {}) => {
  const search = normalizeTeamSearch(filters.search);
  const status = String(filters.status || 'all');
  const coverage = String(filters.coverage || 'all');
  const role = String(filters.role || 'all');
  return technicians.filter((technician) => {
    if (status !== 'all' && String(technician.status || 'available') !== status) return false;
    if (coverage !== 'all' && !doesTechnicianCoverCity(technician.coverageKeys || technician.zone, coverage)) return false;
    if (role === 'managers' && String(technician.teamRole || 'manager') !== 'manager') return false;
    if (role === 'members' && String(technician.teamRole || 'manager') !== 'member') return false;
    if (!search) return true;
    const searchable = [
      technician.name,
      technician.phone,
      technician.email,
      technician.excelTechnicianCode,
      technician.managerName,
      ...(Array.isArray(technician.coverageKeys) ? technician.coverageKeys : [technician.zone]),
    ].map(normalizeTeamSearch).filter(Boolean).join(' ');
    return searchable.includes(search);
  });
};

export const summarizeTeamWorkloads = (technicians = []) => technicians.reduce((summary, technician) => ({
  total: summary.total + 1,
  regionalManagers: summary.regionalManagers + (String(technician.teamRole || 'manager') === 'manager' ? 1 : 0),
  teamMembers: summary.teamMembers + (String(technician.teamRole || 'manager') === 'member' ? 1 : 0),
  available: summary.available + (String(technician.status || 'available') === 'available' ? 1 : 0),
  busy: summary.busy + (String(technician.status || 'available') === 'busy' ? 1 : 0),
  todayOrders: summary.todayOrders + Number(technician.todayOrdersCount || 0),
  todayDevices: summary.todayDevices + Number(technician.todayDevicesCount || 0),
  tomorrowOrders: summary.tomorrowOrders + Number(technician.tomorrowOrdersCount || 0),
  tomorrowDevices: summary.tomorrowDevices + Number(technician.tomorrowDevicesCount || 0),
  activeOrders: summary.activeOrders + Number(technician.activeOrdersCount || 0),
}), { total: 0, regionalManagers: 0, teamMembers: 0, available: 0, busy: 0, todayOrders: 0, todayDevices: 0, tomorrowOrders: 0, tomorrowDevices: 0, activeOrders: 0 });

export const enrichTechnicianTeamOwnership = (technicians = []) => {
  const managerNamesById = new Map(
    technicians
      .filter((technician) => String(technician.teamRole || 'manager') === 'manager' && !technician.managerTechnicianId)
      .map((technician) => [String(technician.id), String(technician.name || '').trim()])
  );
  return technicians.map((technician) => ({
    ...technician,
    managerName: technician.managerTechnicianId
      ? managerNamesById.get(String(technician.managerTechnicianId)) || ''
      : '',
  }));
};

export const groupTechnicianWorkloads = (technicians = [], allTechnicians = technicians) => {
  const managerById = new Map((allTechnicians || [])
    .filter((technician) => String(technician.teamRole || 'manager') === 'manager' && !technician.managerTechnicianId)
    .map((technician) => [String(technician.id), technician]));
  const groups = new Map();
  const ensureGroup = (id, manager = null) => {
    const key = String(id || manager?.id || 'unlinked');
    if (!groups.has(key)) groups.set(key, { id: key, manager, managerVisible: false, members: [] });
    return groups.get(key);
  };

  (technicians || []).forEach((technician) => {
    const isMember = String(technician.teamRole || 'manager') === 'member' && technician.managerTechnicianId;
    if (isMember) {
      const managerId = String(technician.managerTechnicianId);
      ensureGroup(managerId, managerById.get(managerId) || null).members.push(technician);
      return;
    }
    const group = ensureGroup(technician.id, technician);
    group.manager = technician;
    group.managerVisible = true;
  });

  return Array.from(groups.values()).map((group) => {
    const people = [...(group.managerVisible && group.manager ? [group.manager] : []), ...group.members];
    return {
      ...group,
      todayOrdersCount: people.reduce((sum, person) => sum + Number(person.todayOrdersCount || 0), 0),
      todayDevicesCount: people.reduce((sum, person) => sum + Number(person.todayDevicesCount || 0), 0),
      activeOrdersCount: people.reduce((sum, person) => sum + Number(person.activeOrdersCount || 0), 0),
      assignmentReady: Boolean(group.manager)
        && String(group.manager.status || 'available') === 'available'
        && Boolean((group.manager.coverageKeys || [group.manager.zone]).filter(Boolean).length),
    };
  }).sort((left, right) => String(left.manager?.name || left.id).localeCompare(String(right.manager?.name || right.id), 'ar'));
};

export default function useOperationsTeams({ enabled = true, lang, orders, setDashboard, t, technicians, todayOrders, tomorrowOrders }) {
  const [teamForm, setTeamForm] = useState(() => createTeamForm());
  const [editingTechnicianId, setEditingTechnicianId] = useState('');
  const [editingCoverageOnly, setEditingCoverageOnly] = useState(false);
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [deletingTechnicianId, setDeletingTechnicianId] = useState('');
  const [updatingTechnicianId, setUpdatingTechnicianId] = useState('');
  const [teamCoverageFilter, setTeamCoverageFilter] = useState('all');
  const [teamStatusFilter, setTeamStatusFilter] = useState('all');
  const [teamRoleFilter, setTeamRoleFilter] = useState('all');
  const [teamSearch, setTeamSearch] = useState('');
  const technicianWorkloads = useMemo(() => enrichTechnicianTeamOwnership(enabled ? technicians : []).map((technician) => {
    const today = todayOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
    const tomorrow = tomorrowOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
    const active = orders.filter((order) => String(order.technicianId || '') === String(technician.id) && !isOrderClosedStatus(order.status));
    return { ...technician, todayOrdersCount: today.length, tomorrowOrdersCount: tomorrow.length, activeOrdersCount: active.length, todayDevicesCount: today.reduce((sum, order) => sum + getOrderDeviceCount(order), 0), tomorrowDevicesCount: tomorrow.reduce((sum, order) => sum + getOrderDeviceCount(order), 0) };
  }).sort((a, b) => b.todayOrdersCount - a.todayOrdersCount || b.tomorrowOrdersCount - a.tomorrowOrdersCount || b.activeOrdersCount - a.activeOrdersCount || String(a.name || '').localeCompare(String(b.name || ''), 'ar')), [enabled, orders, technicians, todayOrders, tomorrowOrders]);
  const filteredTechnicianWorkloads = useMemo(() => filterTeamWorkloads(technicianWorkloads, { coverage: teamCoverageFilter, role: teamRoleFilter, search: teamSearch, status: teamStatusFilter }), [teamCoverageFilter, teamRoleFilter, teamSearch, teamStatusFilter, technicianWorkloads]);
  const groupedTechnicianWorkloads = useMemo(() => groupTechnicianWorkloads(filteredTechnicianWorkloads, technicianWorkloads), [filteredTechnicianWorkloads, technicianWorkloads]);
  const teamSummary = useMemo(() => summarizeTeamWorkloads(technicianWorkloads), [technicianWorkloads]);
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
  const handleCreateTeam = async (event) => {
    event.preventDefault();
    try {
      setCreatingTeam(true);
      const availabilityByCoverage = buildAvailabilityDraftForCoverage({ status: teamForm.status, coverageAvailability: teamForm.availabilityByCoverage }, teamForm.coverageKeys);
      // Coverage-only edits omit identity fields entirely so the backend keeps the technician's
      // existing email/name/etc. untouched — the operations manager never has to re-enter them.
      const payload = editingTechnicianId && editingCoverageOnly
        ? { coverageKeys: teamForm.coverageKeys, availabilityByCoverage, status: teamForm.status }
        : { ...teamForm, availabilityByCoverage };
      const data = editingTechnicianId ? await coreRepository.technicians.update(editingTechnicianId, payload) : await coreRepository.technicians.create(payload);
      replaceTechnician(data?.technician);
      setTeamForm(createTeamForm());
      setEditingTechnicianId('');
      setEditingCoverageOnly(false);
      toast.success(editingTechnicianId ? t.teamUpdated : t.teamCreated);
      return true;
    } catch (error) {
      toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر حفظ بيانات الفني.' : 'Unable to save technician data'));
      return false;
    } finally {
      setCreatingTeam(false);
    }
  };
  const handleDeleteTechnician = async (id) => { if (!window.confirm(t.deleteConfirm)) return; try { setDeletingTechnicianId(String(id)); await coreRepository.technicians.remove(id); setDashboard((current) => current ? { ...current, technicians: (current.technicians || []).filter((item) => String(item.id) !== String(id)) } : current); if (String(editingTechnicianId) === String(id)) { setEditingTechnicianId(''); setEditingCoverageOnly(false); setTeamForm(createTeamForm()); } toast.success(t.teamDeleted); } catch (error) { toast.error(error?.response?.data?.message || error.message || (lang === 'ar' ? 'تعذر حذف الفني.' : 'Unable to delete technician')); } finally { setDeletingTechnicianId(''); } };
  const startEditingTechnician = (technician, { coverageOnly = false } = {}) => { const parts = String(technician?.name || '').trim().split(/\s+/); const coverageKeys = technician?.coverageKeys?.length ? technician.coverageKeys : [technician?.zone || 'central']; setEditingTechnicianId(String(technician?.id || '')); setEditingCoverageOnly(Boolean(coverageOnly)); setTeamForm({ firstName: parts.slice(0, -1).join(' ') || parts[0] || '', lastName: parts.slice(-1).join(' ') || '', email: technician?.email || '', phone: technician?.phone || '', password: '', excelTechnicianCode: technician?.excelTechnicianCode || '', coverageKeys, availabilityByCoverage: buildAvailabilityDraftForCoverage(technician, coverageKeys), notes: technician?.notes || '', status: technician?.status || 'available', teamRole: String(technician?.teamRole || 'manager') === 'member' ? 'member' : 'manager', managerTechnicianId: technician?.managerTechnicianId ? String(technician.managerTechnicianId) : '' }); };
  const cancelEditing = () => { setEditingTechnicianId(''); setEditingCoverageOnly(false); setTeamForm(createTeamForm()); };
  const toggleCoverage = (key) => setTeamForm((current) => { const keys = Array.isArray(current.coverageKeys) ? current.coverageKeys : []; const coverageKeys = toggleTechnicianCoverageSelection(keys, key); return { ...current, coverageKeys, availabilityByCoverage: buildAvailabilityDraftForCoverage({ status: current.status, coverageAvailability: current.availabilityByCoverage }, coverageKeys) }; });
  const updateTeamCapacity = (coverageKey, patch) => setTeamForm((current) => ({ ...current, availabilityByCoverage: { ...(current.availabilityByCoverage || {}), [coverageKey]: { ...((current.availabilityByCoverage || {})[coverageKey] || { isAvailable: String(current.status || 'available') === 'available', dailyAcCapacity: 0 }), ...patch } } }));
  return { cancelEditing, creatingTeam, deletingTechnicianId, editingCoverageOnly, editingTechnicianId, filteredTechnicianWorkloads, groupedTechnicianWorkloads, handleAvailability, handleCreateTeam, handleDeleteTechnician, setTeamCoverageFilter, setTeamForm, setTeamRoleFilter, setTeamSearch, setTeamStatusFilter, startEditingTechnician, teamCoverageFilter, teamForm, teamRoleFilter, teamSearch, teamStatusFilter, teamSummary, technicianWorkloads, toggleCoverage, updateTeamCapacity, updatingTechnicianId };
}

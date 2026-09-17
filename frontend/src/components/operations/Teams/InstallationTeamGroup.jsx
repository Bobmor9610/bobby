import React from 'react';
import { FiCheckCircle, FiUsers } from 'react-icons/fi';

import TeamCard from './TeamCard';

export default function InstallationTeamGroup({ canManage, group, lang, onAvailability, onDelete, onEdit, onEditCoverage, onOpenTechnician, t, deletingId, updatingId }) {
  const managerName = group.manager?.name || (lang === 'ar' ? 'فريق غير مرتبط بمدير' : 'Team without a linked manager');
  const metrics = [
    [t.groupTodayOrders, group.todayOrdersCount],
    [t.groupTodayDevices, group.todayDevicesCount],
    [t.groupActiveOrders, group.activeOrdersCount],
  ];
  const renderCard = (technician) => (
    <TeamCard
      canManage={canManage}
      deletingId={deletingId}
      key={technician.id}
      lang={lang}
      onAvailability={onAvailability}
      onDelete={onDelete}
      onEdit={onEdit}
      onEditCoverage={onEditCoverage}
      onOpenTechnician={onOpenTechnician}
      t={t}
      technician={technician}
      updatingId={updatingId}
    />
  );

  return (
    <section className={`ops-installation-team-group${group.assignmentReady ? ' is-ready' : ' needs-attention'}`}>
      <header className="ops-installation-team-head">
        <div className="ops-installation-team-title">
          <span className="ops-installation-team-icon"><FiUsers aria-hidden="true" /></span>
          <div>
            <small>{t.regionalManagerRole}</small>
            {group.manager && typeof onOpenTechnician === 'function' ? (
              <h3><button className="ops-team-name-link" onClick={() => onOpenTechnician(group.manager)} type="button">{managerName}</button></h3>
            ) : <h3>{managerName}</h3>}
          </div>
        </div>
        <div className="ops-installation-team-head-meta">
          <span className="ops-installation-member-count">{group.members.length} {t.teamMembersCount}</span>
          <span className={`ops-installation-readiness${group.assignmentReady ? ' is-ready' : ''}`}>
            {group.assignmentReady ? <FiCheckCircle aria-hidden="true" /> : null}
            {group.assignmentReady ? t.readyForAssignment : t.teamNeedsAttention}
          </span>
        </div>
      </header>

      <div className="ops-installation-team-metrics">
        {metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{Number(value || 0)}</strong></div>)}
      </div>

      <div className="ops-installation-team-people">
        {group.managerVisible && group.manager ? <div className="ops-installation-manager-card">{renderCard(group.manager)}</div> : null}
        {group.members.length ? (
          <details className="ops-installation-members" open>
            <summary><span>{t.teamMemberRole}</span><strong>{group.members.length}</strong></summary>
            <div className="ops-installation-member-list">{group.members.map(renderCard)}</div>
          </details>
        ) : null}
      </div>
    </section>
  );
}

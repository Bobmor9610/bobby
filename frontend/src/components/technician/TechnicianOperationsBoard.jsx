import React from 'react';
import { FiArrowLeft, FiArrowRight } from 'react-icons/fi';

const value = (count) => (count == null ? '—' : count);

function BoardTile({ count, hint, label, onSelect, tone = 'default' }) {
  return <button className={`technician-board-tile tone-${tone}`} onClick={onSelect} type="button">
    <span>{label}</span>
    <strong>{value(count)}</strong>
    {hint ? <small>{hint}</small> : null}
  </button>;
}

// The overview is the only place the cross-section summary appears. Every tile
// either opens the section it counts or applies the matching list filter.
export default function TechnicianOperationsBoard({
  complaintsCount,
  copy,
  counts = {},
  isManager,
  isRTL,
  onApplyFilter,
  onNavigate,
  pendingOtpCount,
  ranges,
  teamSize,
}) {
  const Arrow = isRTL ? FiArrowLeft : FiArrowRight;
  const devicesHint = counts.todayDevices == null ? ranges.today : `${ranges.today} · ${copy.devicesCount.replace('{count}', counts.todayDevices)}`;
  const actionTiles = isManager
    ? [
        { key: 'pending-distribution', label: copy.pendingDistribution, hint: copy.pendingDistributionHint, count: counts.pendingDistribution, tone: 'warning', onSelect: () => onApplyFilter({ assignmentState: 'pending_distribution' }) },
        { key: 'warehouse', label: copy.warehouseNotReceived, hint: copy.warehouseNotReceivedHint, count: counts.warehouseNotReceived, tone: 'warning', onSelect: () => onApplyFilter({ warehouseReceipt: 'not_received' }) },
        { key: 'follow-up', label: copy.followUp, hint: copy.followUpHint, count: counts.followUpOrders, tone: 'info', onSelect: () => onNavigate('/technician/follow-up') },
        { key: 'returns', label: copy.returns, hint: copy.returnsHint, count: counts.openReturns, tone: 'info', onSelect: () => onNavigate('/technician/returns') },
      ]
    : [
        { key: 'today', label: copy.today, hint: devicesHint, count: counts.todayOrders, tone: 'primary', onSelect: () => onNavigate('/technician?scope=today') },
        { key: 'otp', label: copy.pendingOtp, hint: copy.pendingOtpHint, count: pendingOtpCount, tone: 'warning', onSelect: () => onNavigate('/technician/closure') },
        { key: 'follow-up', label: copy.followUp, hint: copy.followUpHint, count: counts.followUpOrders, tone: 'info', onSelect: () => onNavigate('/technician/follow-up') },
        { key: 'returns', label: copy.returns, hint: copy.returnsHint, count: counts.openReturns, tone: 'info', onSelect: () => onNavigate('/technician/returns') },
      ];
  const scheduleTiles = [
    ...(isManager ? [{ key: 'today', label: copy.today, hint: devicesHint, count: counts.todayOrders, tone: 'primary', onSelect: () => onNavigate('/technician?scope=today') }] : []),
    { key: 'tomorrow', label: copy.tomorrow, hint: ranges.tomorrow, count: counts.tomorrowOrders, onSelect: () => onNavigate('/technician?scope=tomorrow') },
    { key: 'week', label: copy.week, hint: ranges.week, count: counts.weekOrders, onSelect: () => onNavigate('/technician?scope=week') },
    { key: 'completed', label: copy.completed, hint: copy.completedHint, count: counts.completedOrders, tone: 'success', onSelect: () => onNavigate('/technician/completed') },
  ];
  const links = isManager
    ? [
        { key: 'team', label: copy.team, count: teamSize, path: '/technician/team' },
        { key: 'projects', label: copy.projects, path: '/technician/projects' },
        { key: 'complaints', label: copy.complaints, count: complaintsCount, path: '/technician/complaints' },
        { key: 'closure', label: copy.closureCenter, count: pendingOtpCount || null, path: '/technician/closure' },
      ]
    : [
        { key: 'closure', label: copy.closureCenter, count: pendingOtpCount || null, path: '/technician/closure' },
        { key: 'project-tasks', label: copy.projectTasks, path: '/technician/project-tasks' },
        { key: 'account', label: copy.account, path: '/technician/account' },
      ];

  return <section className="technician-operations-board" data-testid="technician-operations-board" aria-label={copy.board}>
    <div className="technician-board-group">
      <h2>{isManager ? copy.needsAction : copy.needsYourWork}</h2>
      <div className="technician-board-grid">
        {actionTiles.map(({ key, ...tile }) => <BoardTile key={key} {...tile} />)}
      </div>
    </div>
    <div className="technician-board-group">
      <h2>{copy.schedule}</h2>
      <div className="technician-board-grid">
        {scheduleTiles.map(({ key, ...tile }) => <BoardTile key={key} {...tile} />)}
      </div>
    </div>
    <nav className="technician-board-links" aria-label={copy.quickLinks}>
      <h2>{copy.quickLinks}</h2>
      <div>
        {links.map((link) => <button key={link.key} onClick={() => onNavigate(link.path)} type="button">
          <span>{link.label}</span>
          {link.count != null ? <strong>{link.count}</strong> : null}
          <Arrow aria-hidden="true" />
        </button>)}
      </div>
    </nav>
  </section>;
}

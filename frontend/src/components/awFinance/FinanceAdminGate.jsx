import React from 'react';
import ProgramControlWorkspace from '../../pages/ProgramControlWorkspace';
import useAwStatus from '../../hooks/useAwStatus';

// The admin accounting routes exist only while the accounting area is enabled; otherwise the URL behaves as it does
// today (the /admin/* catch-all), so Production with the flags off is unchanged.
export default function FinanceAdminGate({ children }) {
  const status = useAwStatus();
  if (status.loading) return null;
  return status.awHttp && status.awWrites && status.financeHttp ? children : <ProgramControlWorkspace />;
}

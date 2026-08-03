const STORAGE_KEY = 'tarkeeb-pro-internal-db-v2';
const LEGACY_STORAGE_KEY = 'tarkeeb-pro-internal-db';

const clone = (value) => JSON.parse(JSON.stringify(value));

const safeJson = (value, fallback) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const defaultState = {
  users: [
    {
      id: 'user-bob-admin',
      name: 'Demo Admin',
      email: 'admin@demo.local',
      role: 'admin',
      workspaceRoles: ['admin'],
      status: 'active',
    },
    {
      id: 'user-tarkeebpro-operations',
      name: 'Demo Operations',
      email: 'operations@demo.local',
      role: 'operations_manager',
      workspaceRoles: ['operations_manager'],
      status: 'active',
    },
    {
      id: 'user-excel-uploader',
      name: 'Demo Excel Uploader',
      email: 'excel@demo.local',
      role: 'excel_uploader',
      workspaceRoles: ['excel_uploader'],
      status: 'active',
    },
    {
      id: 'user-customer-service',
      name: 'Demo Customer Service',
      email: 'customer-service@demo.local',
      role: 'customer_service',
      workspaceRoles: ['customer_service'],
      status: 'active',
    },
  ],
  orders: [],
};

export function createLocalStateStore({
  normalizeDeliveryType,
  normalizeWorkspaceRoles,
  readStorage,
  resolveWorkspaceRole,
  writeStorage,
} = {}) {
  const clearLegacyOrders = () => {
    if (typeof window === 'undefined') {
      return;
    }

    try {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      return;
    }
  };

  const normalizePersistedState = (state) => {
    const incoming = safeJson(JSON.stringify(state), {}) || {};
    const persistedUsers = Array.isArray(incoming.users) ? incoming.users : [];
    const mergedUsers = defaultState.users.map((defaultUser) => {
      const persisted = persistedUsers.find(
        (user) => String(user?.id || '') === defaultUser.id || String(user?.role || '') === defaultUser.role
      );
      const mergedUser = { ...persisted, ...defaultUser };
      return {
        ...mergedUser,
        workspaceRoles: normalizeWorkspaceRoles(mergedUser.workspaceRoles, mergedUser.role),
        role: resolveWorkspaceRole(mergedUser.role, mergedUser.workspaceRoles, defaultUser.role),
      };
    });
    const extraUsers = persistedUsers
      .filter(
        (user) =>
          user?.id &&
          !mergedUsers.some((mergedUser) => String(mergedUser?.id || '') === String(user.id || ''))
      )
      .map((user) => ({
        ...user,
        workspaceRoles: normalizeWorkspaceRoles(user.workspaceRoles, user.role),
        role: resolveWorkspaceRole(user.role, user.workspaceRoles, user.role),
      }));

    return {
      ...defaultState,
      ...incoming,
      users: [...mergedUsers, ...extraUsers],
      orders: Array.isArray(incoming.orders)
        ? incoming.orders.map((order) => ({
            ...order,
            deliveryType: normalizeDeliveryType(order?.deliveryType),
          }))
        : defaultState.orders,
    };
  };

  const readState = () => {
    clearLegacyOrders();
    const raw = readStorage?.(STORAGE_KEY);
    if (!raw) {
      writeStorage?.(STORAGE_KEY, JSON.stringify(defaultState));
      return clone(defaultState);
    }
    return normalizePersistedState(safeJson(raw, clone(defaultState)));
  };

  const writeState = (nextState) => {
    writeStorage?.(STORAGE_KEY, JSON.stringify(nextState));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('operations-updated'));
    }
    return clone(nextState);
  };

  const getState = () => clone(readState());

  return {
    getState,
    readState,
    writeState,
  };
}

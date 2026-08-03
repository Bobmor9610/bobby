const generateLocalCustomerPassword = () => {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)))
          .map((value) => value.toString(36).padStart(2, '0'))
          .join('')
          .slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `Kc-${randomPart}!`;
};

export function createLocalAccountFallback({
  delay,
  getActiveAuthUser,
  nowIso,
  readState,
  writeState,
} = {}) {
  const localAuthService = {
    async login() {
      throw new Error('Client-side demo password fallback has been removed. Use the API login.');
    },
  };

  const localAdminUsersService = {
    async createCustomer(payload = {}) {
      const activeUser = getActiveAuthUser();
      if (activeUser?.role !== 'admin') {
        throw new Error('Admin access required');
      }

      const state = readState();
      const name = String(payload.name || '').trim();
      const email = String(payload.email || '').trim().toLowerCase();
      const password = String(payload.password || '').trim() || generateLocalCustomerPassword();

      if (!name || !email || password.length < 8) {
        throw new Error('Customer name, email, and an 8+ character password are required');
      }

      if ((state.users || []).some((user) => String(user.email || '').toLowerCase() === email)) {
        throw new Error('Email already exists');
      }

      const customer = {
        id: `user-customer-${Date.now()}`,
        name,
        email,
        password,
        role: 'customer',
        workspaceRoles: ['customer'],
        status: 'active',
        createdAt: nowIso(),
      };

      writeState({ ...state, users: [...(state.users || []), customer] });
      const safeCustomer = { ...customer };
      delete safeCustomer.password;
      return delay({ data: { user: safeCustomer, credentials: { email, password } } });
    },
  };

  return {
    localAuthService,
    localAdminUsersService,
  };
}

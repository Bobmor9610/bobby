import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Login from './Login';

const mockNavigate = jest.fn();
const mockLogin = jest.fn();

const changeInput = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => mockNavigate,
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ error: null, loading: false, login: mockLogin }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: 'en' }),
}));

jest.mock('../utils/mobileNative', () => ({
  impactHaptic: jest.fn(),
  notificationHaptic: jest.fn(),
}));

describe('Login', () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    mockLogin.mockResolvedValue(null);
    root = createRoot(container);
    act(() => root.render(<Login />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.clearAllMocks();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  it('does not ask the user to choose an account type', () => {
    expect(container.querySelector('[role="radiogroup"]')).toBeNull();
    expect(container.textContent).not.toContain('Account type');
  });

  it('authenticates without a client-selected role', async () => {
    const [email, password] = container.querySelectorAll('input');
    await act(async () => {
      changeInput(email, 'person@example.com');
      changeInput(password, 'safe-password');
    });

    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockLogin).toHaveBeenCalledWith('person@example.com', 'safe-password');
  });
});

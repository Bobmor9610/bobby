import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import Login from './Login';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => mockNavigate,
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ error: null, loading: false, login: jest.fn() }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: 'en' }),
}));

jest.mock('../utils/mobileNative', () => ({
  impactHaptic: jest.fn(),
  notificationHaptic: jest.fn(),
}));

describe('Login role selector', () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Login />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    jest.clearAllMocks();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  it('moves and selects with arrow keys while keeping one radio in the tab order', () => {
    const radios = Array.from(container.querySelectorAll('[role="radio"]'));

    radios[0].focus();
    act(() => {
      radios[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });

    expect(document.activeElement).toBe(radios[1]);
    expect(radios[1].getAttribute('aria-checked')).toBe('true');
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    expect(radios[1].tabIndex).toBe(0);
  });

  it('presents each account role once instead of repeating the selector below the form', () => {
    const adminLabels = Array.from(container.querySelectorAll('span, small'))
      .filter((node) => node.textContent.trim() === 'Admin');

    expect(adminLabels).toHaveLength(1);
  });
});

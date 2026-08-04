import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import SystemIdentitySignature from './SystemIdentitySignature';

describe('SystemIdentitySignature', () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  it.each([
    ['ar', 'مالك النظام والكود', 'كميل', 'نصف الكمال'],
    ['en', 'System & code owner', 'Kumeel', 'half of perfection'],
  ])('states ownership and the name philosophy in %s', (lang, ownerLabel, name, philosophy) => {
    act(() => root.render(<SystemIdentitySignature lang={lang} />));

    expect(container.textContent).toContain(ownerLabel);
    expect(container.textContent).toContain(name);
    expect(container.textContent).toContain(philosophy);
    expect(container.querySelector('section').getAttribute('aria-labelledby')).toBeTruthy();
  });
});

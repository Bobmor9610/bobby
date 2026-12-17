import { act } from 'react';

// Small DOM helpers for the installation accounting tests (no testing-library in this project).
export const click = (el) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
export const change = (el, value) => act(async () => {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
export const tick = () => act(async () => { await Promise.resolve(); });
export const byText = (root, selector, text) => [...root.querySelectorAll(selector)].find((e) => e.textContent.trim() === text);
export const byTextContaining = (root, selector, text) => [...root.querySelectorAll(selector)].find((e) => e.textContent.includes(text));
export const chooseFile = (input, file) => act(async () => {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
});

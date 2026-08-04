import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ActionDialog from './ActionDialog';
import Badge from './Badge';
import Button from './Button';
import Input from './Input';

describe('shared UI primitives', () => {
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

  it('keeps native props and consumer classes while adding the shared control classes', () => {
    act(() => {
      root.render(
        <>
          <Button className="btn-light" disabled>Save</Button>
          <Input className="input" name="email" required />
        </>,
      );
    });

    const button = container.querySelector('button');
    const input = container.querySelector('input');

    expect(button.type).toBe('button');
    expect(button.disabled).toBe(true);
    expect(button.classList.contains('btn-light')).toBe(true);
    expect(button.classList.contains('ui-button')).toBe(true);
    expect(input.required).toBe(true);
    expect(input.name).toBe('email');
    expect(input.classList.contains('input')).toBe(true);
    expect(input.classList.contains('ui-input')).toBe(true);
  });

  it('renders dialog actions and input through the same shared control foundation', () => {
    jest.useFakeTimers();
    act(() => {
      root.render(
        <ActionDialog
          cancelLabel="Cancel"
          confirmLabel="Confirm"
          description="Explain the change"
          inputLabel="Reason"
          onCancel={() => {}}
          onConfirm={() => {}}
          open
          requiredMessage="Required"
          title="Update order"
          withInput
        />,
      );
      jest.runOnlyPendingTimers();
    });

    const buttons = Array.from(container.querySelectorAll('.action-dialog-actions button'));
    const textarea = container.querySelector('textarea');

    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.classList.contains('ui-button'))).toBe(true);
    expect(textarea.classList.contains('ui-input')).toBe(true);
    jest.useRealTimers();
  });

  it('forwards button refs so dialogs can place keyboard focus', () => {
    const buttonRef = React.createRef();

    act(() => {
      root.render(<Button ref={buttonRef}>Continue</Button>);
    });

    expect(buttonRef.current).toBe(container.querySelector('button'));
  });

  it('preserves badge semantics while adding the shared status foundation', () => {
    act(() => {
      root.render(<Badge aria-label="Completed" className="status-badge completed">Done</Badge>);
    });

    const badge = container.querySelector('span');

    expect(badge.getAttribute('aria-label')).toBe('Completed');
    expect(badge.classList.contains('status-badge')).toBe(true);
    expect(badge.classList.contains('completed')).toBe(true);
    expect(badge.classList.contains('ui-badge')).toBe(true);
  });
});

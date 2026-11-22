import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianClosureDialog, {
  getClosureDialogCopy,
  getClosureDialogInitialPhase,
} from './TechnicianClosureDialog';

global.IS_REACT_ACT_ENVIRONMENT = true;

const setInputValue = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

const clickButton = async (container, label) => {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent.includes(label));
  expect(button).toBeTruthy();
  await act(async () => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
};

describe('TechnicianClosureDialog view rules', () => {
  it('starts idle orders with confirmation and requested orders with OTP entry', () => {
    expect(getClosureDialogInitialPhase({ status: 'scheduled', zamilClosureStatus: 'idle' })).toBe('confirm');
    expect(getClosureDialogInitialPhase({ status: 'in_transit', zamilClosureStatus: 'requested' })).toBe('otp');
  });

  it('starts internal orders in direct-confirmation mode', () => {
    expect(getClosureDialogInitialPhase({ status: 'scheduled', closurePolicy: 'internal_direct' })).toBe('direct_confirm');
  });

  it('provides distinct Arabic feedback for success, failure, and unknown outcomes', () => {
    const copy = getClosureDialogCopy('ar');
    expect(copy.successTitle).toContain('نجاح');
    expect(copy.failureTitle).toContain('تعذر');
    expect(copy.unknownTitle).toContain('تأكيد');
    expect(new Set([copy.successTitle, copy.failureTitle, copy.unknownTitle]).size).toBe(3);
  });

  it('provides complete English action copy', () => {
    const copy = getClosureDialogCopy('en');
    expect(copy.requestAction).toBeTruthy();
    expect(copy.verifyAction).toBeTruthy();
    expect(copy.acknowledge).toBeTruthy();
  });

  it('waits for confirmation before requesting OTP, then opens OTP entry', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onRequest = jest.fn().mockResolvedValue({ id: 'ORD-12', zamilClosureStatus: 'requested' });
    const onOrderUpdated = jest.fn();

    await act(async () => root.render(
      <TechnicianClosureDialog
        lang="en"
        onClose={jest.fn()}
        onOrderUpdated={onOrderUpdated}
        onRefresh={jest.fn()}
        onRequest={onRequest}
        onVerify={jest.fn()}
        open
        order={{ id: 'ORD-12', status: 'scheduled', zamilClosureStatus: 'idle' }}
      />
    ));

    expect(onRequest).not.toHaveBeenCalled();
    await clickButton(container, 'Confirm and request OTP');
    expect(onRequest).toHaveBeenCalledTimes(1);
    expect(onOrderUpdated).toHaveBeenCalledWith(expect.objectContaining({ zamilClosureStatus: 'requested' }));
    expect(container.querySelector('input[inputmode="numeric"]')).toBeTruthy();

    await act(async () => root.unmount());
    container.remove();
  });

  it('completes an internal order without requesting or rendering an OTP', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onComplete = jest.fn().mockResolvedValue({
      id: 'ORD-14', status: 'completed', closurePolicy: 'internal_direct',
    });
    const onRequest = jest.fn();
    const onVerify = jest.fn();

    await act(async () => root.render(
      <TechnicianClosureDialog
        lang="en"
        onClose={jest.fn()}
        onComplete={onComplete}
        onOrderUpdated={jest.fn()}
        onRefresh={jest.fn()}
        onRequest={onRequest}
        onVerify={onVerify}
        open
        order={{ id: 'ORD-14', status: 'scheduled', closurePolicy: 'internal_direct' }}
      />
    ));

    expect(container.querySelector('input[inputmode="numeric"]')).toBeNull();
    expect(container.textContent).not.toContain('Zamil');
    await clickButton(container, 'Confirm and close task');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onRequest).not.toHaveBeenCalled();
    expect(onVerify).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]').textContent).toContain('closed successfully');
    expect(container.textContent).not.toContain('Zamil');

    await act(async () => root.unmount());
    container.remove();
  });

  it('shows confirmed success and clears the OTP input', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onVerify = jest.fn().mockResolvedValue({ id: 'ORD-12', status: 'completed', zamilClosureStatus: 'closed' });

    await act(async () => root.render(
      <TechnicianClosureDialog
        lang="en"
        onClose={jest.fn()}
        onOrderUpdated={jest.fn()}
        onRefresh={jest.fn()}
        onRequest={jest.fn()}
        onVerify={onVerify}
        open
        order={{ id: 'ORD-12', status: 'in_transit', zamilClosureStatus: 'requested' }}
      />
    ));

    await act(async () => setInputValue(container.querySelector('input'), '123456'));
    await clickButton(container, 'Verify and close task');
    expect(onVerify).toHaveBeenCalledWith(expect.any(Object), '123456');
    expect(container.querySelector('[role="status"]').textContent).toContain('closed successfully');
    expect(container.querySelector('input')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  it('refreshes and reports an unknown verification outcome without retrying', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onRefresh = jest.fn().mockResolvedValue(null);
    const onVerify = jest.fn().mockRejectedValue({
      response: { status: 503, data: { outcomeUnknown: true, message: 'Refresh before retrying.' } },
    });

    await act(async () => root.render(
      <TechnicianClosureDialog
        lang="en"
        onClose={jest.fn()}
        onOrderUpdated={jest.fn()}
        onRefresh={onRefresh}
        onRequest={jest.fn()}
        onVerify={onVerify}
        open
        order={{ id: 'ORD-12', status: 'in_transit', zamilClosureStatus: 'requested' }}
      />
    ));

    await act(async () => setInputValue(container.querySelector('input'), '123456'));
    await clickButton(container, 'Verify and close task');
    expect(onVerify).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]').textContent).toContain('Refresh before retrying.');
    expect(container.querySelector('input')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps an ordinary OTP failure correctable without refreshing', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onRefresh = jest.fn();
    const onVerify = jest.fn().mockRejectedValue({
      response: { status: 422, data: { message: 'The OTP is incorrect.' } },
    });

    await act(async () => root.render(
      <TechnicianClosureDialog
        lang="en"
        onClose={jest.fn()}
        onOrderUpdated={jest.fn()}
        onRefresh={onRefresh}
        onRequest={jest.fn()}
        onVerify={onVerify}
        open
        order={{ id: 'ORD-12', status: 'in_transit', zamilClosureStatus: 'requested' }}
      />
    ));

    await act(async () => setInputValue(container.querySelector('input'), '123456'));
    await clickButton(container, 'Verify and close task');
    expect(container.querySelector('[role="alert"]').textContent).toContain('The OTP is incorrect.');
    expect(container.querySelector('input')).toBeTruthy();
    expect(container.querySelector('input').value).toBe('');
    expect(onRefresh).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    container.remove();
  });
});

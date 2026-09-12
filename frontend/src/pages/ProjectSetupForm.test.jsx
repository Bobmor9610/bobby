import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectSetupForm } from './ProjectWorkspace';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  useNavigate: () => jest.fn(),
  useParams: () => ({}),
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectSetupForm', () => {
  it('shows the verified source plan and submits the eastern placeholder with zero targets', async () => {
    const onCreate = jest.fn().mockResolvedValue({ projectId: 7 });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectSetupForm lang="en" onCreate={onCreate} />);
    });

    expect(container.textContent).toContain('6,899');
    expect(container.textContent).toContain('1,426');
    expect(container.textContent).toContain('جدة');
    expect(container.textContent).toContain('الليث');
    expect(container.textContent).toContain('المنطقة الشرقية');

    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    const payload = onCreate.mock.calls[0][0];
    expect(payload.areas).toHaveLength(10);
    expect(payload.areas.flatMap((area) => area.targets)).toHaveLength(20);
    expect(payload.areas.find((area) => area.code === 'EST').targets).toEqual([
      { equipmentTypeCode: 'window', equipmentTypeName: 'شباك', unitCount: 0, siteAllocationCount: 0 },
      { equipmentTypeCode: 'split', equipmentTypeName: 'إسبليت', unitCount: 0, siteAllocationCount: 0 },
    ]);

    await act(async () => root.unmount());
    container.remove();
  });

  it('lets staff edit the window and split unit/school targets before submitting', async () => {
    const onCreate = jest.fn().mockResolvedValue({ projectId: 7 });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectSetupForm lang="en" onCreate={onCreate} />);
    });

    const setValue = (label, value) => {
      const input = container.querySelector(`input[aria-label="${label}"]`);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    await act(async () => {
      setValue('Window (units / schools) units - المنطقة الشرقية', '120');
      setValue('Window (units / schools) schools - المنطقة الشرقية', '30');
      setValue('Split (units / schools) units - المنطقة الشرقية', '200');
      setValue('Split (units / schools) schools - المنطقة الشرقية', '45');
    });

    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    const payload = onCreate.mock.calls[0][0];
    expect(payload.areas.find((area) => area.code === 'EST').targets).toEqual([
      { equipmentTypeCode: 'window', equipmentTypeName: 'شباك', unitCount: 120, siteAllocationCount: 30 },
      { equipmentTypeCode: 'split', equipmentTypeName: 'إسبليت', unitCount: 200, siteAllocationCount: 45 },
    ]);

    await act(async () => root.unmount());
    container.remove();
  });
});

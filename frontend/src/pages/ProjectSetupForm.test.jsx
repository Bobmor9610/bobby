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
});

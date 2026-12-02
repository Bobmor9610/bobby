import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import OperationsTaskFilters, { buildTaskCityOptions } from './OperationsTaskFilters';
import OperationsTaskList from './OperationsTaskList';
import OperationsOrderPageView from './OperationsOrderPageView';
import OperationsOrderDrawer from '../Workbench/OperationsOrderDrawer';

jest.mock('../../OrderWhatsAppChatPanel', () => () => null);
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    chats: { getInternal: jest.fn(async () => ({ messages: [] })) },
    operations: {
      executeOrderControl: jest.fn(),
      getReferenceData: jest.fn(async () => ({})),
    },
  },
}));

const order = (id) => ({
  id,
  customerName: `Customer ${id}`,
  city: 'Riyadh',
  phone: '0500000000',
  scheduledDate: '2026-08-09',
  status: 'scheduled',
  soId: `SO-${id}`,
});

const labels = {
  city: 'City',
  source: 'Order source',
  close: 'Close',
  customer: 'Customer',
  date: 'Date',
  empty: 'No tasks',
  next: 'Next',
  previous: 'Previous',
  retry: 'Retry list',
  search: 'Search orders',
  searchButton: 'Search',
  slaRisk: 'SLA risk',
  sort: 'Sort',
  status: 'Status',
  technician: 'Technician',
  devices: 'Devices',
};

let host;
let root;
window.IS_REACT_ACT_ENVIRONMENT = true;

const render = (node) => {
  act(() => {
    root.render(node);
  });
};

const click = (element) => act(() => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Operations task surface interactions', () => {
  it('lists every supported city once and keeps custom reference cities', () => {
    const options = buildTaskCityOptions([
      { city: 'Dammam', district: 'One' },
      { city: 'dammam', district: 'Two' },
      { city: 'مدينة مخصصة', district: 'Three' },
    ], 'en');

    expect(options.filter((option) => option.value === 'dammam')).toEqual([
      { value: 'dammam', label: 'Dammam' },
    ]);
    expect(options).toContainEqual({ value: 'riyadh', label: 'Riyadh' });
    expect(options).toContainEqual({ value: 'buraidah', label: 'Buraydah' });
    expect(options).toContainEqual({ value: 'مدينة مخصصة', label: 'مدينة مخصصة' });
    expect(options.length).toBeGreaterThan(30);
  });

  it('keeps search as a draft until explicit submit without filtering rows locally', () => {
    const changes = [];
    const submits = [];
    render(
      <>
        <OperationsTaskFilters
          areas={['Riyadh']}
          orderSources={[{ code: 'customer_service', nameAr: 'خدمة العملاء', nameEn: 'Customer service' }]}
          labels={labels}
          lang="en"
          onChange={(name, value) => changes.push([name, value])}
          onSubmit={(value) => submits.push(value)}
          technicians={[]}
          value={{ activeDate: '2026-08-09', city: 'all', search: '', sortBy: 'scheduledDate', sortDir: 'asc', status: 'all', technician: 'all' }}
        />
        <OperationsTaskList labels={labels} orders={[order(1), order(2)]} />
      </>
    );

    expect(host.querySelectorAll('.operations-task-toolbar')).toHaveLength(1);
    expect(host.querySelectorAll('.daily-summary-grid, .daily-region-grid, .weekly-command-summary, .weekly-day-grid, .weekly-technician-list')).toHaveLength(0);
    const search = host.querySelector('input[type="search"]');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(search, 'SO-2');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(changes).not.toContainEqual(['search', 'SO-2']);
    expect(submits).toHaveLength(0);
    click(Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Search'));
    expect(submits).toEqual([expect.objectContaining({ search: 'SO-2', cursor: '' })]);

    const cityOption = Array.from(host.querySelectorAll('.multi-select-filter-menu label'))
      .find((label) => label.textContent === 'Buraydah');
    click(cityOption.querySelector('input'));
    expect(changes).toContainEqual(['cities', 'buraidah']);
    const sourceOption = Array.from(host.querySelectorAll('.multi-select-filter-menu label'))
      .find((label) => label.textContent === 'Customer service');
    click(sourceOption.querySelector('input'));
    expect(changes).toContainEqual(['sources', 'customer_service']);
    expect(changes).not.toContainEqual(['technician', 'buraidah']);
    expect(host.querySelectorAll('[data-order-row]')).toHaveLength(2);
  });

  it('caps a page at 50 rows and keeps retry and cursor navigation panel-local', () => {
    const calls = [];
    render(
      <OperationsTaskList
        error={new Error('network')}
        hasMore
        labels={labels}
        onNext={() => calls.push('next')}
        onPrevious={() => calls.push('previous')}
        onRetry={() => calls.push('retry')}
        orders={Array.from({ length: 55 }, (_, index) => order(index + 1))}
        previousAvailable
      />
    );

    expect(host.querySelectorAll('[data-order-row]')).toHaveLength(50);
    click(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Retry list')));
    click(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Next')));
    click(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Previous')));
    expect(calls).toEqual(['retry', 'next', 'previous']);
  });

  it('shows the device count instead of an inferred AC type', () => {
    render(<OperationsTaskList labels={labels} orders={[{ ...order(3), acType: 'split', acCount: 4 }]} />);
    expect(host.textContent).toContain('4Devices');
    expect(host.textContent).not.toContain('Split');
  });

  it('opens desktop details and navigates compact rows to the full route', () => {
    const opened = [];
    const navigated = [];
    const props = { labels, orders: [order(7)], onOpenOrder: (value) => opened.push(value.id), onNavigateOrder: (value) => navigated.push(value.id) };

    render(<OperationsTaskList {...props} compact={false} />);
    click(host.querySelector('[data-order-row]'));
    expect(opened).toEqual([7]);
    expect(navigated).toEqual([]);

    render(<OperationsTaskList {...props} compact />);
    click(host.querySelector('[data-order-row]'));
    expect(navigated).toEqual([7]);
  });

  it('shows route state immediately, reconciles it, and replaces it on a 404', async () => {
    let resolveOrder;
    const pending = new Promise((resolve) => { resolveOrder = resolve; });
    render(<OperationsOrderPageView initialOrder={order(3)} labels={labels} lang="en" loadOrder={() => pending} orderId="3" />);
    expect(host.textContent).toContain('Customer 3');

    await act(async () => resolveOrder({ ...order(3), customerName: 'Reconciled customer' }));
    expect(host.textContent).toContain('Reconciled customer');

    const notFound = Object.assign(new Error('missing'), { response: { status: 404 } });
    render(<OperationsOrderPageView initialOrder={order(4)} labels={labels} lang="en" loadOrder={() => Promise.reject(notFound)} orderId="4" />);
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain('Order not found');
    expect(host.textContent).not.toContain('Customer 4');
  });

  it('honors the explicit drawer open contract and closes on Escape', () => {
    const closes = [];
    render(<OperationsOrderDrawer lang="en" onClose={() => closes.push('close')} open={false} order={order(9)} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    render(<OperationsOrderDrawer lang="en" onClose={() => closes.push('close')} open order={order(9)} />);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(closes).toEqual(['close']);

    render(<OperationsOrderDrawer lang="en" onClose={() => closes.push('close')} open={false} order={order(9)} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('identifies internal orders without presenting their site state as a Zamil state', async () => {
    await act(async () => {
      root.render(<OperationsOrderDrawer
        lang="en"
        onClose={() => {}}
        open
        order={{ ...order(10), closurePolicy: 'internal_direct', externalStatus: 'Scheduled', zamilStatus: 'Scheduled' }}
      />);
      await Promise.resolve();
    });

    const zamilValue = document.querySelector('.ops-intel-reference-grid > div:nth-child(4) strong');
    expect(zamilValue.textContent).toBe('Internal order — no Zamil OTP');
  });

  it('does not label optional proof photos as missing on a provider-completed order', async () => {
    await act(async () => {
      root.render(<OperationsOrderDrawer
        lang="ar"
        loadOrder={() => Promise.resolve(null)}
        onClose={() => {}}
        open
        order={{ ...order(12), status: 'completed', externalStatus: 'Completed', photos: [] }}
      />);
      await Promise.resolve();
    });

    expect(document.body.textContent).not.toContain('صور الإثبات ناقصة');
    expect(document.querySelector('.ops-intel-reference-grid').textContent).toContain('صور الإثبات0');
  });

  it('refreshes a list snapshot when the drawer opens so privileged order controls can render', async () => {
    const loadOrder = jest.fn(async () => ({
      ...order(11),
      orderControl: {
        capabilities: ['order.cancel'],
        confirmationReference: 'SO-11',
      },
    }));

    await act(async () => {
      root.render(
        <OperationsOrderDrawer
          lang="en"
          loadOrder={loadOrder}
          onClose={() => {}}
          open
          order={order(11)}
        />
      );
      await Promise.resolve();
    });

    expect(loadOrder).toHaveBeenCalledWith(11, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(document.body.textContent).toContain('Cancel order');
  });

  it('does not refetch drawer details when a list refresh replaces the same order object', async () => {
    const loadOrder = jest.fn(async () => ({ ...order(13), photos: [] }));
    await act(async () => {
      root.render(<OperationsOrderDrawer lang="en" loadOrder={loadOrder} onClose={() => {}} open order={order(13)} />);
      await Promise.resolve();
    });
    await act(async () => {
      root.render(<OperationsOrderDrawer lang="en" loadOrder={loadOrder} onClose={() => {}} open order={{ ...order(13) }} />);
      await Promise.resolve();
    });

    expect(loadOrder).toHaveBeenCalledTimes(1);
  });

  it('colours each row status chip by the status its label shows (Zamil status before the internal one)', () => {
    render(<OperationsTaskList labels={labels} lang="en" orders={[
      { ...order(21), status: 'canceled', zamilStatus: 'Scheduled' },
      { ...order(22), status: 'pending', zamilStatus: 'Completed' },
      { ...order(23), status: 'canceled' },
    ]} />);
    const chips = [...host.querySelectorAll('.operations-task-row .status-badge')];
    expect(chips.map((chip) => [chip.textContent, chip.dataset.tone])).toEqual([
      ['Scheduled', 'info'],
      ['Completed', 'ok'],
      ['Canceled', 'bad'],
    ]);
  });
});

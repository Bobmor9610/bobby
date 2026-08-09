import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useCanonicalTaskSearch from './useCanonicalTaskSearch';

window.IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ canonicalSearch, changed, rawSearch, replace }) {
  useCanonicalTaskSearch({ canonicalSearch, changed, rawSearch, replace });
  return null;
}

test('replaces each changed raw URL even when both normalize to the same canonical search', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const calls = [];
  const replace = (value, options) => calls.push([value, options]);

  act(() => root.render(<Harness canonicalSearch="date=2026-08-09" changed rawSearch="bad=one" replace={replace} />));
  act(() => root.render(<Harness canonicalSearch="date=2026-08-09" changed rawSearch="bad=two" replace={replace} />));

  expect(calls).toEqual([
    ['date=2026-08-09', { replace: true }],
    ['date=2026-08-09', { replace: true }],
  ]);
  act(() => root.unmount());
});

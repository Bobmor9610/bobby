import { useEffect } from 'react';

export default function useCanonicalTaskSearch({ canonicalSearch, changed, rawSearch, replace }) {
  useEffect(() => {
    if (changed) replace(canonicalSearch, { replace: true });
  }, [canonicalSearch, changed, rawSearch, replace]);
}

import React from 'react';

/**
 * Presentational inline badge.
 * @param {React.HTMLAttributes<HTMLSpanElement>} props
 */
export default function Badge({ children, ...props }) {
  return <span {...props}>{children}</span>;
}

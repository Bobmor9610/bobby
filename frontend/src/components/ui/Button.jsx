import React from 'react';

/**
 * Presentational button that forwards native button props without side effects.
 * @param {React.ButtonHTMLAttributes<HTMLButtonElement>} props
 */
export default function Button({ children, type = 'button', ...props }) {
  return <button type={type} {...props}>{children}</button>;
}

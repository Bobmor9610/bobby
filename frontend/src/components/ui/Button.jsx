import React, { forwardRef } from 'react';

/**
 * Presentational button that forwards native button props without side effects.
 * @param {React.ButtonHTMLAttributes<HTMLButtonElement>} props
 */
const Button = forwardRef(function Button({ children, className = '', type = 'button', ...props }, ref) {
  const classes = ['ui-button', className].filter(Boolean).join(' ');
  return <button ref={ref} className={classes} type={type} {...props}>{children}</button>;
});

export default Button;

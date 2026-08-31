import React from 'react';

/**
 * Presentational input that forwards native input props.
 * @param {React.InputHTMLAttributes<HTMLInputElement>} props
 */
export default function Input({ className = '', ...props }) {
  const classes = ['ui-input', className].filter(Boolean).join(' ');
  return <input className={classes} {...props} />;
}

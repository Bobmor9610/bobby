import React from 'react';

/**
 * Presentational input that forwards native input props.
 * @param {React.InputHTMLAttributes<HTMLInputElement>} props
 */
export default function Input(props) {
  return <input {...props} />;
}

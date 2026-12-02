import React from 'react';
import ReactDOM from 'react-dom/client';
// Global visual tokens load first so every other stylesheet can read them.
import './styles/tokens.css';
import App from './App';
import { applySavedTheme } from './utils/theme';

// Re-apply the saved colour theme (public/theme-init.js normally did it before the first paint).
applySavedTheme();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

import React from 'react';
import ReactDOM from 'react-dom/client';
// Global visual tokens load first so every other stylesheet can read them.
import './styles/tokens.css';
import App from './App';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

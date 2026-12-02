import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initializeAppearance } from './services/appearance';
import './index.css';
import './appearance.css';
import './mobile.css';

initializeAppearance();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

// Register VitePWA Service Worker with automatic updates
registerSW({
  immediate: true,
  onRegisterError(error) {
    console.warn('PWA service worker registration warning:', error);
  },
});

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

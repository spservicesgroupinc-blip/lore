import React from 'react';
import ReactDOM from 'react-dom/client';
import { initializeAppUpdates } from './services/appUpdates';
import App from './App';
import { ConfirmationProvider } from './components/ActionConfirmation';
import { initializeAppearance } from './services/appearance';
import './index.css';
import './appearance.css';
import './mobile.css';

initializeAppearance();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

initializeAppUpdates();

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ConfirmationProvider><App /></ConfirmationProvider>
  </React.StrictMode>
);

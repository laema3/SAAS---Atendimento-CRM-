import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import {
  markSwUpdateAvailable,
  registerServiceWorkerBridge,
} from './utils/appUpdate';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      markSwUpdateAvailable();
    },
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        registerServiceWorkerBridge(registration, updateSW);
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);

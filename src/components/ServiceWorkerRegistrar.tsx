'use client';

import { useEffect } from 'react';

// Service Worker registration — v1.3 §6.2
// 'use client' directive দিয়ে আলাদা component — layout.tsx-এ <script> tag নয়
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          console.log('[SW] Registered:', reg.scope);
        })
        .catch((err) => {
          console.warn('[SW] Registration failed:', err);
        });
    }
  }, []);

  return null; // UI render করে না
}

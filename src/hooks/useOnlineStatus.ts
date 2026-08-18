'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { db } from '@/lib/firebase';
import { doc, getDoc } from 'firebase/firestore';

// ============================================================
// useOnlineStatus — Blueprint v1.3 §6.6
// শুধু navigator.onLine যথেষ্ট নয় — Firebase pingও চেক করতে হবে
// ============================================================

export interface OnlineStatus {
  isOnline: boolean;              // navigator.onLine
  isFirebaseReachable: boolean;  // Firebase ping
  effectivelyOnline: boolean;    // isOnline && isFirebaseReachable
  lastOnlineAt: Date | null;
  lastOfflineAt: Date | null;
}

export function useOnlineStatus(): OnlineStatus {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isFirebaseReachable, setIsFirebaseReachable] = useState(true);
  const [lastOnlineAt, setLastOnlineAt] = useState<Date | null>(null);
  const [lastOfflineAt, setLastOfflineAt] = useState<Date | null>(null);
  const pingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Firebase ping — প্রতি ৩০ সেকেন্ডে
  const pingFirebase = useCallback(async () => {
    try {
      // Tiny read — platforms collection থেকে একটি doc
      await getDoc(doc(db, 'platforms', '__ping__'));
      setIsFirebaseReachable(true);
    } catch (error: unknown) {
      // unavailable = offline, permission-denied = online but no access
      if (error && typeof error === 'object' && 'code' in error) {
        const code = (error as { code: string }).code;
        if (code === 'unavailable') {
          setIsFirebaseReachable(false);
        } else {
          // permission-denied মানে Firebase reach হয়েছে — online
          setIsFirebaseReachable(true);
        }
      }
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setLastOnlineAt(new Date());
      // নেট ফিরলে তাৎক্ষণিক Firebase ping
      pingFirebase();
    };

    const handleOffline = () => {
      setIsOnline(false);
      setIsFirebaseReachable(false);
      setLastOfflineAt(new Date());
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Visibility change — App foreground-এ এলে check
    const handleVisibility = () => {
      if (!document.hidden) {
        pingFirebase();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    // প্রতি ৩০ সেকেন্ডে Firebase ping
    pingIntervalRef.current = setInterval(pingFirebase, 30_000);
    // প্রথমেই একবার — মাউন্টের পরপরই একটি deferred task হিসেবে চালানো হয়
    // (effect body-তে সরাসরি setState-ভিত্তিক async ফাংশন কল না করে)
    queueMicrotask(pingFirebase);

    // SW থেকে SYNC_REQUESTED message
    const handleSWMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SYNC_REQUESTED') {
        pingFirebase();
      }
    };
    navigator.serviceWorker?.addEventListener('message', handleSWMessage);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      navigator.serviceWorker?.removeEventListener('message', handleSWMessage);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
    };
  }, [pingFirebase]);

  return {
    isOnline,
    isFirebaseReachable,
    effectivelyOnline: isOnline && isFirebaseReachable,
    lastOnlineAt,
    lastOfflineAt,
  };
}

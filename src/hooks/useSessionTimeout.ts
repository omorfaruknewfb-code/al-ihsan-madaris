'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';

// ─── Session Timeout — Blueprint Supplement v1.2 §৬.১[E] ───
// সাধারণ User: ৩০ মিনিট inactive → warning, ৬০ সেকেন্ড countdown → auto logout
// Accountant / Admin: ৬০ মিনিট
// Super Admin: ২৪ ঘণ্টা

const WARNING_COUNTDOWN_SECONDS = 60;

const ROLE_TIMEOUT_MINUTES: Record<string, number> = {
  super_admin: 24 * 60,
  platform_admin: 24 * 60,
  madrasa_admin: 60,
  accountant: 60,
  principal: 60,
};
const DEFAULT_TIMEOUT_MINUTES = 30;

const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'click'] as const;

export function useSessionTimeout() {
  const { userData, signOut } = useAuth();
  const role = userData?.role || '';
  const timeoutMinutes = ROLE_TIMEOUT_MINUTES[role] ?? DEFAULT_TIMEOUT_MINUTES;

  const [showWarning, setShowWarning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(WARNING_COUNTDOWN_SECONDS);

  const inactivityTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimers = () => {
    if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    if (countdownInterval.current) clearInterval(countdownInterval.current);
  };

  const handleLogout = useCallback(async () => {
    clearTimers();
    setShowWarning(false);
    await signOut();
    // React Compiler window.location.href-কে বাইরের ভ্যারিয়েবলে write হিসেবে
    // flag করে, কিন্তু এটা render-time mutation নয় — logout callback-এর ভেতরে
    // এককালীন browser navigation side-effect, তাই নিরাপদ।
    // eslint-disable-next-line react-compiler/react-compiler
    window.location.href = '/login';
  }, [signOut]);

  const startCountdown = useCallback(() => {
    setShowWarning(true);
    setSecondsLeft(WARNING_COUNTDOWN_SECONDS);
    countdownInterval.current = setInterval(() => {
      setSecondsLeft(prev => {
        if (prev <= 1) {
          if (countdownInterval.current) clearInterval(countdownInterval.current);
          handleLogout();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, [handleLogout]);

  const resetInactivityTimer = useCallback(() => {
    if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    inactivityTimer.current = setTimeout(() => {
      startCountdown();
    }, timeoutMinutes * 60 * 1000);
  }, [timeoutMinutes, startCountdown]);

  const stayLoggedIn = useCallback(() => {
    if (countdownInterval.current) clearInterval(countdownInterval.current);
    setShowWarning(false);
    resetInactivityTimer();
  }, [resetInactivityTimer]);

  useEffect(() => {
    if (!userData) return; // লগইন না থাকলে timeout track করার দরকার নেই

    resetInactivityTimer();

    const onActivity = () => {
      // Warning দেখানো অবস্থায় সাধারণ activity দিয়ে reset হবে না —
      // ব্যবহারকারীকে অবশ্যই "আমি আছি" বাটনে ক্লিক করতে হবে (Modal explicit confirm)
      if (!showWarning) resetInactivityTimer();
    };

    ACTIVITY_EVENTS.forEach(evt => window.addEventListener(evt, onActivity));
    return () => {
      ACTIVITY_EVENTS.forEach(evt => window.removeEventListener(evt, onActivity));
      clearTimers();
    };
  }, [userData, resetInactivityTimer, showWarning]);

  return { showWarning, secondsLeft, stayLoggedIn, handleLogout, timeoutMinutes };
}

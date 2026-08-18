'use client';

import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { usePathname, useRouter } from 'next/navigation';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

// ─── Blueprint Supplement v1.2 §6.2[J] — Maintenance Mode ───
// Super Admin M02-এ Maintenance toggle ON করলে সব Madrasa User দেখবেন:
// "সিস্টেম রক্ষণাবেক্ষণ চলছে। শীঘ্রই ফিরে আসছি।"
// Super Admin ও Platform Admin-এর access থাকবে — বাকি সবাই /maintenance-এ redirect হবে
// Real-time onSnapshot দিয়ে watch করা হয় — Admin toggle করার সাথে সাথেই সব user redirect হবে

export function MaintenanceGate() {
  const { userData } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [maintenanceOn, setMaintenanceOn] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'platforms', 'config'),
      (snap) => {
        if (snap.exists()) {
          setMaintenanceOn(!!snap.data().maintenanceMode);
        }
      },
      () => {}
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const isExempt = userData?.role === 'super_admin' || userData?.role === 'platform_admin';
    if (maintenanceOn && !isExempt && pathname !== '/maintenance') {
      router.replace('/maintenance');
    }
    // Admin maintenance বন্ধ করলে এবং কেউ /maintenance পাতায় আটকে থাকলে — dashboard-এ ফিরিয়ে আনা
    if (!maintenanceOn && pathname === '/maintenance') {
      router.replace('/dashboard');
    }
  }, [maintenanceOn, userData?.role, pathname, router]);

  return null;
}

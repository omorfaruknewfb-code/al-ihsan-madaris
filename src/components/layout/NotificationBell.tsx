'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { collection, query, where, orderBy, limit, getDocs } from 'firebase/firestore';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { getAggregateSum } from '@/lib/stats';
import { Bell, DollarSign, Award, CalendarOff, X } from 'lucide-react';
import Link from 'next/link';

// Blueprint v1.0 M19 (Notification & Communication) ও Supplement v1.1 §৮.৬
// (In-App Notification — Bell icon, unread count badge, slide-in panel)
//
// বাস্তবায়ন নোট: Blueprint-এর ৪৭টি Firestore Collection তালিকায় (§৭)
// প্রকৃত "notification item" সংরক্ষণের জন্য কোনো collection নেই — শুধু T43
// `notification_preferences` (per-user settings)। তাই এই সংস্করণে
// notification আইটেমগুলো live query দিয়ে বিদ্যমান collection থেকে
// on-the-fly গণনা করা হয় (persisted read/unread state নেই) —
// ফি বকেয়া, সম্প্রতি প্রকাশিত ফলাফল, ও অনুমোদনের অপেক্ষায় থাকা ছুটির
// আবেদন। ভবিষ্যতে persisted per-user notification history দরকার হলে একটি
// নতুন collection (T48 `notifications`) ও write-trigger যোগ করতে হবে।

interface NotificationItem {
  id: string;
  type: 'fee_due' | 'result_published' | 'leave_request';
  title: string;
  subtitle: string;
  href: string;
}

export function NotificationBell() {
  const { userData } = useAuth();
  const t = useTranslations('notifications');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchNotifications = useCallback(async () => {
    if (!userData?.madrasahId || !userData.role) return;
    const mid = userData.madrasahId;
    const role = userData.role;
    const canSeeFinance = ['madrasa_admin', 'principal', 'accountant'].includes(role);
    const canSeeLeave = ['madrasa_admin', 'principal'].includes(role);
    const canSeeResults = ['madrasa_admin', 'principal', 'teacher'].includes(role);

    setLoading(true);
    try {
      const results: NotificationItem[] = [];
      const tasks: Promise<void>[] = [];

      if (canSeeFinance) {
        tasks.push((async () => {
          // fees/page.tsx-এর aggregate query-র সাথে সামঞ্জস্যপূর্ণ — শুধু
          // madrasahId+status filter (কোনো নতুন composite index লাগে না)
          const dueAgg = await getAggregateSum(db, 'student_fees', mid, 'dueAmount');
          if (dueAgg.total > 0) {
            results.push({
              id: 'fee_due',
              type: 'fee_due',
              title: t('types.fee_due'),
              subtitle: `৳${dueAgg.total.toLocaleString()}`,
              href: '/dashboard/madrasa-admin/fees',
            });
          }
        })());
      }

      if (canSeeLeave) {
        tasks.push((async () => {
          const snap = await getDocs(query(
            collection(db, 'teacher_leave'),
            where('madrasahId', '==', mid),
            where('leaveStatus', '==', 'pending'),
            limit(5)
          ));
          if (!snap.empty) {
            results.push({
              id: 'leave_request',
              type: 'leave_request',
              title: t('types.leave_request'),
              subtitle: `${snap.size}`,
              href: '/dashboard/madrasa-admin/leave',
            });
          }
        })());
      }

      if (canSeeResults) {
        tasks.push((async () => {
          const snap = await getDocs(query(
            collection(db, 'exams'),
            where('madrasahId', '==', mid),
            where('resultStatus', '==', 'published'),
            orderBy('updatedAt', 'desc'),
            limit(3)
          ));
          snap.docs.forEach(d => {
            const data = d.data();
            results.push({
              id: `result_${d.id}`,
              type: 'result_published',
              title: t('types.result_published'),
              subtitle: data.nameBangla || data.name || '',
              href: '/dashboard/madrasa-admin/exams',
            });
          });
        })());
      }

      await Promise.all(tasks);
      setItems(results);
    } catch (e) {
      console.warn('NotificationBell fetch failed:', e);
    } finally {
      setLoading(false);
    }
  }, [userData, t]);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- standard async
       data-fetch-on-mount + periodic-refresh pattern; setState calls happen
       inside fetchNotifications after awaits, not synchronously here. */
    fetchNotifications();
    // প্রতি ৫ মিনিটে refresh — Blueprint Supplement v1.1 §৮.৮[I] "Every 5 min" নীতি অনুসরণ
    const interval = setInterval(fetchNotifications, 5 * 60 * 1000);
    /* eslint-enable react-hooks/set-state-in-effect */
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  const iconFor = (type: NotificationItem['type']) => {
    if (type === 'fee_due') return <DollarSign size={16} className="text-red-500" />;
    if (type === 'result_published') return <Award size={16} className="text-green-600" />;
    return <CalendarOff size={16} className="text-amber-500" />;
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(v => !v)}
        className="relative p-2 rounded-lg text-gray-500 hover:bg-gray-100"
        aria-label={t('title')}
      >
        <Bell size={20} />
        {items.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
            {items.length}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-2 w-80 max-w-[90vw] bg-white rounded-lg shadow-lg border border-gray-100 z-40 max-h-96 overflow-y-auto">
            <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-900">{t('title')}</h3>
              <button onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X size={16} />
              </button>
            </div>
            {loading ? (
              <p className="text-sm text-gray-400 text-center py-6">{t('loading')}</p>
            ) : items.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-6">{t('empty')}</p>
            ) : (
              <ul className="divide-y divide-gray-50">
                {items.map(item => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className="flex items-start gap-3 px-4 py-3 hover:bg-gray-50"
                    >
                      <span className="mt-0.5">{iconFor(item.type)}</span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-gray-900">{item.title}</span>
                        <span className="block text-xs text-gray-500 truncate">{item.subtitle}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

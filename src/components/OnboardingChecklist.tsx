'use client';

import { useState, useEffect, useCallback } from 'react';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { useTranslations } from 'next-intl';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { CheckCircle2, Circle, Rocket, ArrowRight } from 'lucide-react';
import Link from 'next/link';

// ============================================================
// Onboarding Checklist Wizard — Blueprint Supplement v1.1 §৮.৮
// নতুন মাদ্রাসায় কোনো ছাত্র না থাকলে এই Checklist দেখাবে:
//   শিক্ষাবর্ষ তৈরি → ক্লাস তৈরি → Fee Structure সেট → প্রথম শিক্ষক তৈরি
// সব ধাপ সম্পূর্ণ হলে (বা ছাত্র যোগ হলে) আর দেখাবে না।
//
// বাগ ফিক্স — আগে ChecklistItem.labelBn field-এ সরাসরি বাংলা string বেক করা
// ছিল (Blueprint Supplement v1.1 §১.২ লঙ্ঘন — hard-coded text নিষিদ্ধ)। এখন
// শুধু `key` রাখা হচ্ছে, label 'onboardingChecklist.items.{key}' থেকে আসছে।
// ============================================================

interface ChecklistItem {
  key: string;
  href: string;
  done: boolean;
}

interface OnboardingChecklistProps {
  madrasahId: string;
}

export function OnboardingChecklist({ madrasahId }: OnboardingChecklistProps) {
  const t = useTranslations('onboardingChecklist');
  const [loading, setLoading] = useState(true);
  const [hasStudents, setHasStudents] = useState(true); // ডিফল্ট true — false প্রমাণ না হওয়া পর্যন্ত Checklist hide থাকবে (flash এড়াতে)
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [dismissed, setDismissed] = useState(false);

  const checkOnboardingState = useCallback(async () => {
    if (!madrasahId) return;
    try {
      const activeQuery = (col: string) =>
        getDocs(query(collection(db, col), where('madrasahId', '==', madrasahId), where('status', '==', 'active'), limit(1)));

      const [studentsSnap, yearsSnap, classesSnap, feeSnap, teachersSnap] = await Promise.all([
        activeQuery(COLLECTIONS.STUDENTS),
        activeQuery(COLLECTIONS.ACADEMIC_YEARS),
        activeQuery(COLLECTIONS.CLASSES),
        activeQuery(COLLECTIONS.FEE_STRUCTURES),
        activeQuery(COLLECTIONS.TEACHERS),
      ]);

      setHasStudents(!studentsSnap.empty);

      setItems([
        { key: 'academic_year', href: '/dashboard/madrasa-admin/settings?tab=academic', done: !yearsSnap.empty },
        { key: 'class', href: '/dashboard/madrasa-admin/settings?tab=classes', done: !classesSnap.empty },
        { key: 'fee_structure', href: '/dashboard/madrasa-admin/reports/fees/fee-setup', done: !feeSnap.empty },
        { key: 'teacher', href: '/dashboard/madrasa-admin/teachers', done: !teachersSnap.empty },
      ]);
    } catch (e) {
      console.error('Onboarding checklist check failed:', e);
    } finally {
      setLoading(false);
    }
  }, [madrasahId]);

  useEffect(() => { queueMicrotask(checkOnboardingState); }, [checkOnboardingState]);

  // লোড হচ্ছে অবস্থায়, ছাত্র থাকলে, সব ধাপ সম্পূর্ণ হলে, অথবা Admin বন্ধ করে দিলে — কিছু দেখাবে না
  const allDone = items.length > 0 && items.every(i => i.done);
  if (loading || hasStudents || allDone || dismissed) return null;

  const completedCount = items.filter(i => i.done).length;

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-blue-100 overflow-hidden">
      <div className="bg-gradient-to-r from-[#1B4F72] to-[#2E86AB] px-5 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2 text-white">
          <Rocket size={18} />
          <div>
            <p className="text-sm font-bold">{t('headerTitle')}</p>
            <p className="text-xs text-blue-100">{completedCount}/{items.length} {t('stepsCompleteSuffix')}</p>
          </div>
        </div>
        <button
          onClick={() => setDismissed(true)}
          className="text-xs text-blue-100 hover:text-white underline flex-shrink-0"
        >
          {t('dismissButton')}
        </button>
      </div>
      <div className="p-4">
        <div className="w-full h-1.5 bg-gray-100 rounded-full mb-4 overflow-hidden">
          <div
            className="h-full bg-green-500 transition-all duration-500"
            style={{ width: `${(completedCount / items.length) * 100}%` }}
          />
        </div>
        <div className="space-y-2">
          {items.map(item => (
            <Link
              key={item.key}
              href={item.href}
              className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                item.done
                  ? 'bg-green-50 border-green-100'
                  : 'bg-gray-50 border-gray-100 hover:border-[#2E86AB] hover:bg-blue-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {item.done ? (
                  <CheckCircle2 size={18} className="text-green-600 flex-shrink-0" />
                ) : (
                  <Circle size={18} className="text-gray-300 flex-shrink-0" />
                )}
                <span className={`text-sm font-medium ${item.done ? 'text-green-700 line-through' : 'text-gray-700'}`}>
                  {t(`items.${item.key}` as never)}
                </span>
              </div>
              {!item.done && <ArrowRight size={15} className="text-gray-400 flex-shrink-0" />}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

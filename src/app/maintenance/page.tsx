'use client';

import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/layout/LanguageToggle';

export default function MaintenancePage() {
  const [estimatedTime, setEstimatedTime] = useState<string | null>(null);
  const t = useTranslations('maintenancePage');

  useEffect(() => {
    // Blueprint Supplement v1.2 §6.2[J] — T01 platforms.maintenanceEstimatedTime
    getDoc(doc(db, 'platforms', 'config'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (data.maintenanceEstimatedTime) setEstimatedTime(data.maintenanceEstimatedTime);
        }
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] flex items-center justify-center p-4">
      <div className="absolute top-4 right-4">
        <LanguageToggle />
      </div>
      <div className="bg-white rounded-2xl shadow-2xl p-10 max-w-md w-full text-center">
        <div className="w-20 h-20 bg-blue-50 rounded-full flex items-center justify-center mx-auto mb-5 animate-pulse">
          <Wrench size={36} className="text-[#1B4F72]" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 mb-2">{t('title')}</h2>
        <p className="text-sm text-gray-500 mb-2">{t('desc')}</p>
        {estimatedTime && (
          <p className="text-sm text-[#1B4F72] font-medium mt-3 bg-blue-50 rounded-lg py-2 px-3 inline-block">
            {t('estimatedTime', { time: estimatedTime })}
          </p>
        )}
        <p className="text-xs text-gray-400 mt-6">{t('adminNote')}</p>
      </div>
    </div>
  );
}

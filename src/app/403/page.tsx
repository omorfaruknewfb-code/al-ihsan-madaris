'use client';

import Link from 'next/link';
import { Home, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/layout/LanguageToggle';

export default function ForbiddenPage() {
  const t = useTranslations('forbiddenPage');

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] flex items-center justify-center p-4">
      <div className="absolute top-4 right-4">
        <LanguageToggle />
      </div>
      <div className="bg-white rounded-2xl shadow-2xl p-10 max-w-md w-full text-center">
        <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-5">
          <ShieldAlert size={36} className="text-amber-600" />
        </div>
        <h1 className="text-5xl font-bold text-amber-600 mb-2">{t('code')}</h1>
        <h2 className="text-xl font-bold text-gray-900 mb-2">{t('title')}</h2>
        <p className="text-sm text-gray-500 mb-6">{t('desc')}</p>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 bg-[#1B4F72] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#154066] transition-all"
        >
          <Home size={16} /> {t('goToDashboard')}
        </Link>
      </div>
    </div>
  );
}

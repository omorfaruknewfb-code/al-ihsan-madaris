'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { PrivacyContent } from '@/components/legal/LegalContent';

export default function PrivacyPage() {
  const t = useTranslations('privacy');

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-[#1B4F72] hover:underline">
            <ArrowLeft size={15} /> {t('backHome')}
          </Link>
          <LanguageToggle />
        </div>
        <div className="bg-white rounded-lg shadow p-8">
          <h1 className="text-2xl font-bold text-gray-900 mb-6">{t('title')}</h1>
          <PrivacyContent />
        </div>
      </div>
    </div>
  );
}

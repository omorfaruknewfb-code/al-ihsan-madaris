'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { AboutDeveloperContent } from '@/components/about/AboutDeveloperContent';

export default function AboutDeveloperPage() {
  const t = useTranslations('aboutDeveloper');

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-[#1B4F72] hover:underline">
            <ArrowLeft size={15} /> {t('backHome')}
          </Link>
          <LanguageToggle />
        </div>
        <div className="bg-white rounded-2xl shadow p-8">
          <AboutDeveloperContent />
        </div>
      </div>
    </div>
  );
}

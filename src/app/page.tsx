'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from 'next-intl';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import {
  GraduationCap, ClipboardList, BookOpen, DollarSign,
  Users, Building2, PhoneCall, MessageSquare, Mail,
  CheckCircle, ArrowRight, Shield,
} from 'lucide-react';

const roleRedirects: Record<string, string> = {
  super_admin:     '/dashboard/super-admin',
  platform_admin:  '/dashboard/super-admin',
  madrasa_admin:   '/dashboard/madrasa-admin',
  principal:       '/dashboard/madrasa-admin',
  teacher:         '/dashboard/madrasa-admin/attendance',
  accountant:      '/dashboard/madrasa-admin/fees',
  parent:          '/dashboard/parent',
  student:         '/dashboard/parent',
  auditor:         '/dashboard/madrasa-admin/reports',
  hostel_manager:  '/dashboard/madrasa-admin',
  library_manager: '/dashboard/madrasa-admin',
  donor:           '/dashboard/parent',
};

export default function LandingPage() {
  const router = useRouter();
  const { userData, loading } = useAuth();
  const t = useTranslations('landing');

  // ইতিমধ্যে login করা থাকলে dashboard-এ পাঠাও
  useEffect(() => {
    if (!loading && userData) {
      const dest = roleRedirects[userData.role] || '/dashboard/madrasa-admin';
      router.replace(dest);
    }
  }, [userData, loading, router]);

  // Login করা থাকলে loading spinner দেখাও (redirect হওয়ার আগ পর্যন্ত)
  if (loading || userData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#1B4F72]">
        <div className="w-10 h-10 border-4 border-white border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const features = [
    { icon: <GraduationCap size={24} />, key: 'students' },
    { icon: <ClipboardList size={24} />, key: 'attendance' },
    { icon: <BookOpen size={24} />, key: 'exams' },
    { icon: <DollarSign size={24} />, key: 'fees' },
    { icon: <Users size={24} />, key: 'teachers' },
    { icon: <Building2 size={24} />, key: 'hostel' },
  ] as const;

  const packages = [
    { key: 'basic', highlight: false },
    { key: 'standard', highlight: true },
    { key: 'premium', highlight: false },
  ] as const;

  return (
    <div className="min-h-screen bg-white">

      {/* ─── Navbar ─── */}
      <nav className="bg-white border-b border-gray-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-16">
            {/* Logo */}
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-[#1B4F72] rounded-lg flex items-center justify-center">
                <GraduationCap size={20} className="text-white" />
              </div>
              <div>
                <p className="text-sm font-bold text-gray-900 leading-tight">{t('heroTitle')}</p>
                <p className="text-xs text-gray-500">{t('appSubtitle')}</p>
              </div>
            </div>
            {/* Actions */}
            <div className="flex items-center gap-2 sm:gap-3">
              <LanguageToggle />
              <button
                onClick={() => router.push('/login')}
                className="px-3 sm:px-4 py-2 text-sm font-medium text-[#1B4F72] border border-[#1B4F72] rounded-lg hover:bg-blue-50 transition-colors"
              >
                {t('login')}
              </button>
              <button
                onClick={() => router.push('/signup')}
                className="px-3 sm:px-4 py-2 text-sm font-medium text-white bg-[#1B4F72] rounded-lg hover:bg-[#154066] transition-colors"
              >
                {t('register')}
              </button>
            </div>
          </div>
        </div>
      </nav>

      {/* ─── Hero ─── */}
      <section className="bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] text-white py-20 px-4">
        <div className="max-w-4xl mx-auto text-center">
          <div className="inline-flex items-center gap-2 bg-white/10 text-blue-200 text-sm px-4 py-1.5 rounded-full mb-6 border border-white/20">
            <Shield size={14} />
            {t('tagline')}
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold mb-5 leading-tight">
            {t('heroTitle')}
            <span className="block text-[#2E86AB] mt-2 text-2xl sm:text-3xl md:text-4xl">
              {t('heroSubtitle')}
            </span>
          </h1>
          <p className="text-blue-200 text-base sm:text-lg max-w-2xl mx-auto mb-10">
            {t('heroDesc')}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              onClick={() => router.push('/signup')}
              className="flex items-center justify-center gap-2 px-7 py-3.5 text-base font-semibold text-[#1B4F72] bg-white rounded-xl hover:bg-blue-50 transition-colors shadow-lg"
            >
              {t('startFree')}
              <ArrowRight size={18} />
            </button>
            <a
              href="https://wa.me/8801752564338"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 px-7 py-3.5 text-base font-semibold text-white border-2 border-white/40 rounded-xl hover:bg-white/10 transition-colors"
            >
              <MessageSquare size={18} />
              {t('seeDemo')}
            </a>
          </div>
          <p className="text-blue-300 text-xs mt-5">{t('noCard')}</p>
        </div>
      </section>

      {/* ─── Features ─── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
        <div className="text-center mb-12">
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-3">{t('featuresTitle')}</h2>
          <p className="text-gray-500 text-sm sm:text-base">{t('featuresSubtitle')}</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {features.map((f) => (
            <div
              key={f.key}
              className="bg-white rounded-xl p-5 border border-gray-100 shadow-sm hover:shadow-md hover:border-[#2E86AB]/30 transition-all group"
            >
              <div className="w-11 h-11 bg-[#1B4F72]/10 rounded-lg flex items-center justify-center text-[#1B4F72] mb-4 group-hover:bg-[#1B4F72] group-hover:text-white transition-colors">
                {f.icon}
              </div>
              <h3 className="text-base font-semibold text-gray-900 mb-2">{t(`features.${f.key}.title`)}</h3>
              <p className="text-gray-500 text-sm leading-relaxed">{t(`features.${f.key}.desc`)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ─── Pricing ─── */}
      <section className="bg-gray-50 py-16 sm:py-20 px-4">
        <div className="max-w-5xl mx-auto text-center">
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-3">{t('pricingTitle')}</h2>
          <p className="text-gray-500 mb-12 text-sm sm:text-base">{t('pricingSubtitle')}</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 max-w-4xl mx-auto">
            {packages.map((p) => (
              <div
                key={p.key}
                className={`bg-white rounded-2xl p-7 border-2 relative transition-shadow ${
                  p.highlight
                    ? 'border-[#1B4F72] shadow-xl scale-105'
                    : 'border-gray-200 shadow-sm hover:shadow-md'
                }`}
              >
                {p.highlight && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[#1B4F72] text-white text-xs px-3 py-1 rounded-full whitespace-nowrap">
                    {t('mostPopular')}
                  </span>
                )}
                <h3 className="text-lg font-bold text-gray-900 mb-3">{t(`packages.${p.key}.name`)}</h3>
                <p className="text-3xl font-bold text-[#1B4F72] mb-1">৳{t(`packages.${p.key}.price`)}</p>
                <p className="text-xs text-gray-400 mb-5">{t('perMonth')}</p>
                <div className="flex items-center gap-2 text-sm text-gray-600 mb-6">
                  <CheckCircle size={15} className="text-green-500 flex-shrink-0" />
                  {t('maxStudents', { count: t(`packages.${p.key}.students`) })}
                </div>
                <button
                  onClick={() => router.push('/signup')}
                  className={`w-full py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                    p.highlight
                      ? 'bg-[#1B4F72] text-white hover:bg-[#154066]'
                      : 'border border-[#1B4F72] text-[#1B4F72] hover:bg-blue-50'
                  }`}
                >
                  {t('startButton')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── Contact ─── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
        <div className="bg-gradient-to-r from-[#1B4F72] to-[#2E86AB] rounded-2xl p-8 sm:p-10 text-white text-center">
          <h2 className="text-2xl sm:text-3xl font-bold mb-3">{t('contactTitle')}</h2>
          <p className="text-blue-200 mb-8 text-sm sm:text-base">
            {t('contactSubtitle')}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <a
              href="tel:+8801752564338"
              className="flex items-center justify-center gap-2 bg-white text-[#1B4F72] font-semibold px-5 py-3 rounded-xl hover:bg-blue-50 transition-colors text-sm"
            >
              <PhoneCall size={16} />
              01752-564338
            </a>
            <a
              href="https://wa.me/8801752564338"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 bg-white/10 border border-white/30 text-white font-semibold px-5 py-3 rounded-xl hover:bg-white/20 transition-colors text-sm"
            >
              <MessageSquare size={16} />
              {t('whatsapp')}
            </a>
            <a
              href="mailto:omorfaruknewfb@gmail.com"
              className="flex items-center justify-center gap-2 bg-white/10 border border-white/30 text-white font-semibold px-5 py-3 rounded-xl hover:bg-white/20 transition-colors text-sm"
            >
              <Mail size={16} />
              {t('emailUs')}
            </a>
          </div>
          <p className="text-blue-300 text-xs mt-6">{t('officeHours')}</p>
        </div>
      </section>

      {/* ─── Footer ─── */}
      <footer className="bg-gray-900 text-gray-400 text-center py-8 px-4">
        <div className="flex items-center justify-center gap-2 mb-3">
          <div className="w-7 h-7 bg-[#1B4F72] rounded-md flex items-center justify-center">
            <GraduationCap size={15} className="text-white" />
          </div>
          <p className="text-white font-semibold text-sm">{t('heroTitle')}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm mb-4">
          <a href="tel:+8801752564338" className="hover:text-white transition-colors">01752-564338</a>
          <span className="text-gray-600">·</span>
          <a href="https://wa.me/8801752564338" target="_blank" rel="noopener noreferrer" className="hover:text-white transition-colors">WhatsApp</a>
          <span className="text-gray-600">·</span>
          <a href="mailto:omorfaruknewfb@gmail.com" className="hover:text-white transition-colors">omorfaruknewfb@gmail.com</a>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs mb-4">
          <Link href="/about-developer" className="hover:text-white transition-colors">{t('footerAboutDeveloper')}</Link>
          <span className="text-gray-600">·</span>
          <Link href="/terms" className="hover:text-white transition-colors">{t('footerTerms')}</Link>
          <span className="text-gray-600">·</span>
          <Link href="/privacy" className="hover:text-white transition-colors">{t('footerPrivacy')}</Link>
        </div>
        <p className="text-xs text-gray-600">{t('footerCopyright')}</p>
      </footer>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import { RefreshCcw, Home, AlertTriangle } from 'lucide-react';

// Blueprint v1.1 §1.5 — global-error.tsx Next.js root layout-কে replace করে,
// LocaleProvider-এর বাইরে থাকে। তাই next-intl ব্যবহার না করে
// localStorage-based bilingual toggle (key: 'al-ihsan-locale')।
const STRINGS = {
  bn: {
    code: '৫০০',
    title: 'সার্ভারে সমস্যা হয়েছে',
    desc: 'দুঃখিত, একটি অপ্রত্যাশিত সমস্যা হয়েছে। আমাদের টিমকে জানানো হয়েছে।',
    retry: 'আবার চেষ্টা করুন',
    home: 'হোম',
  },
  en: {
    code: '500',
    title: 'Server error',
    desc: 'Sorry, an unexpected error occurred. Our team has been notified.',
    retry: 'Try again',
    home: 'Home',
  },
};

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale, setLocale] = useState<'bn' | 'en'>('bn');

  useEffect(() => {
    // Blueprint v1.1 §1.1 — localStorage key: 'al-ihsan-locale'
    // এই setState-in-effect ইচ্ছাকৃত — hydration mismatch এড়াতে SSR/প্রথম
    // paint-এ ডিফল্ট 'bn' থাকে, mount-এর পরে localStorage থেকে sync হয়।
    try {
      const stored = localStorage.getItem('al-ihsan-locale');
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === 'en') setLocale('en');
    } catch {
      // localStorage unavailable — default bn
    }
  }, []);

  useEffect(() => {
    // Blueprint v1.0 R13 — Sentry-তে report করা হচ্ছে
    Sentry.captureException(error);
    console.error('Global error boundary caught:', error);
  }, [error]);

  const s = STRINGS[locale];

  const toggleLocale = () => {
    const next = locale === 'bn' ? 'en' : 'bn';
    setLocale(next);
    try { localStorage.setItem('al-ihsan-locale', next); } catch { /* ignore */ }
  };

  return (
    <html lang={locale}>
      <body>
        <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] flex items-center justify-center p-4">
          {/* Language toggle */}
          <div className="absolute top-4 right-4">
            <div className="flex items-center bg-white/20 rounded-full p-0.5 text-xs font-medium">
              <button
                onClick={toggleLocale}
                aria-pressed={locale === 'bn'}
                className={`px-2.5 py-1 rounded-full transition-colors ${locale === 'bn' ? 'bg-white text-[#1B4F72]' : 'text-white/80 hover:text-white'}`}
              >
                বাংলা
              </button>
              <button
                onClick={toggleLocale}
                aria-pressed={locale === 'en'}
                className={`px-2.5 py-1 rounded-full transition-colors ${locale === 'en' ? 'bg-white text-[#1B4F72]' : 'text-white/80 hover:text-white'}`}
              >
                EN
              </button>
            </div>
          </div>
          <div className="bg-white rounded-2xl shadow-2xl p-10 max-w-md w-full text-center">
            <div className="w-20 h-20 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-5">
              <AlertTriangle size={36} className="text-red-600" />
            </div>
            <h1 className="text-5xl font-bold text-red-600 mb-2">{s.code}</h1>
            <h2 className="text-xl font-bold text-gray-900 mb-2">{s.title}</h2>
            <p className="text-sm text-gray-500 mb-6">{s.desc}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={() => reset()}
                className="inline-flex items-center gap-2 bg-[#1B4F72] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#154066] transition-all"
              >
                <RefreshCcw size={16} /> {s.retry}
              </button>
              <a
                href="/dashboard"
                className="inline-flex items-center gap-2 bg-gray-100 text-gray-700 px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-gray-200 transition-all"
              >
                <Home size={16} /> {s.home}
              </a>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}

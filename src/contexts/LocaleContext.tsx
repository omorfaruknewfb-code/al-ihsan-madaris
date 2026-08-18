'use client';

// Blueprint v1.1 §১ — i18n দ্বিভাষিক সিস্টেম
// URL-এ ভাষা নেই (/dashboard একই থাকে, শুধু content বদলায়) — তাই next-intl-এর
// URL-routing middleware ব্যবহার না করে, client-side locale state (localStorage-এ
// সংরক্ষিত) দিয়ে next-intl-এর NextIntlClientProvider চালানো হচ্ছে।

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import bn from '@/messages/bn.json';
import en from '@/messages/en.json';
import type { Locale } from '@/i18n';
import { defaultLocale } from '@/i18n';

const MESSAGES: Record<Locale, typeof bn> = { bn, en };
const STORAGE_KEY = 'al-ihsan-locale';

interface LocaleContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: defaultLocale,
  setLocale: () => {},
});

export function useLocale() {
  return useContext(LocaleContext);
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  // প্রথম Load-এ localStorage থেকে Preference lazy initializer দিয়ে পড়া হয়
  // (v1.1 §১.১ — Preference সংরক্ষণ) — effect+setState হলে অতিরিক্ত render হতো
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === 'undefined') return defaultLocale;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY) as Locale | null;
      if (saved === 'bn' || saved === 'en') return saved;
    } catch { /* localStorage অনুপলব্ধ — default বাংলা থাকবে */ }
    return defaultLocale;
  });

  // ভাষা পরিবর্তনে <html lang="..."> update — v1.1 §৭.২ Accessibility
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    try { window.localStorage.setItem(STORAGE_KEY, l); } catch { /* ignore */ }
  }, []);

  return (
    <LocaleContext.Provider value={{ locale, setLocale }}>
      <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Dhaka">
        {children}
      </NextIntlClientProvider>
    </LocaleContext.Provider>
  );
}

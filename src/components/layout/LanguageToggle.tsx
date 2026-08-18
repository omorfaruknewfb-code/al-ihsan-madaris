'use client';

// Blueprint v1.1 §১.৫ — ভাষা Toggle UI: Navbar-এ এক-ক্লিক Pill-style toggle
import { useLocale } from '@/contexts/LocaleContext';

export function LanguageToggle() {
  const { locale, setLocale } = useLocale();

  return (
    <div className="flex items-center bg-gray-100 rounded-full p-0.5 text-xs font-medium">
      <button
        onClick={() => setLocale('bn')}
        aria-pressed={locale === 'bn'}
        className={`px-2.5 py-1 rounded-full transition-colors ${locale === 'bn' ? 'bg-[#1B4F72] text-white' : 'text-gray-500 hover:text-gray-700'}`}
      >
        বাংলা
      </button>
      <button
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
        className={`px-2.5 py-1 rounded-full transition-colors ${locale === 'en' ? 'bg-[#1B4F72] text-white' : 'text-gray-500 hover:text-gray-700'}`}
      >
        EN
      </button>
    </div>
  );
}

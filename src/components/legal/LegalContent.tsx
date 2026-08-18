'use client';

// শেয়ার্ড শর্তাবলী ও গোপনীয়তা নীতির কন্টেন্ট
// /terms ও /privacy static page এবং Signup-এর in-page modal — দুটোই এই একই content ব্যবহার করে
// যাতে দুই জায়গায় টেক্সট আলাদা হয়ে না যায়
//
// বাগ ফিক্স — আগে এই সম্পূর্ণ ফাইলে (দুটো component, ৯টি+ section) কোনো
// useTranslations() call ছিল না, সম্পূর্ণ বাংলায় hardcode করা ছিল (Blueprint
// Supplement v1.2 §৬.১[A] লঙ্ঘন — "/terms → বাংলা + English")। এখন 'legal'
// namespace থেকে সব text আসছে।

import { useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/LocaleContext';

export function TermsContent() {
  const t = useTranslations('legal.terms');
  const { locale } = useLocale();

  return (
    <div className="prose text-gray-700 space-y-4 text-sm leading-relaxed">
      <p>{t('intro')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section1Title')}</h2>
      <p>{t('section1Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section2Title')}</h2>
      <p>{t('section2Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section3Title')}</h2>
      <p>{t('section3Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section4Title')}</h2>
      <p>{t('section4Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section5Title')}</h2>
      <p>{t('section5Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section6Title')}</h2>
      <p>{t('section6Body')}</p>

      <p className="text-xs text-gray-500 mt-6">
        {t('lastUpdatedPrefix')} {new Date().toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US')}
      </p>
    </div>
  );
}

export function PrivacyContent() {
  const t = useTranslations('legal.privacy');
  const { locale } = useLocale();

  return (
    <div className="prose text-gray-700 space-y-4 text-sm leading-relaxed">
      <p>{t('intro')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section1Title')}</h2>
      <p>{t('section1Intro')}</p>
      <ul className="list-disc pl-6 space-y-1">
        <li>{t('section1Item1')}</li>
        <li>{t('section1Item2')}</li>
        <li>{t('section1Item3')}</li>
        <li>{t('section1Item4')}</li>
      </ul>

      <h2 className="text-base font-semibold text-gray-900">{t('section2Title')}</h2>
      <p>{t('section2Intro')}</p>
      <ul className="list-disc pl-6 space-y-1">
        <li>{t('section2Item1')}</li>
        <li>{t('section2Item2')}</li>
        <li>{t('section2Item3')}</li>
        <li>{t('section2Item4')}</li>
        <li>{t('section2Item5')}</li>
      </ul>

      <h2 className="text-base font-semibold text-gray-900">{t('section3Title')}</h2>
      <p>{t('section3Intro')}</p>
      <ul className="list-disc pl-6 space-y-1">
        <li>{t('section3Item1')}</li>
        <li>{t('section3Item2')}</li>
        <li>{t('section3Item3')}</li>
        <li>{t('section3Item4')}</li>
      </ul>

      <h2 className="text-base font-semibold text-gray-900">{t('section4Title')}</h2>
      <p>{t('section4Intro')}</p>
      <ul className="list-disc pl-6 space-y-1">
        <li>{t('section4Item1')}</li>
        <li>{t('section4Item2')}</li>
        <li>{t('section4Item3')}</li>
      </ul>

      <h2 className="text-base font-semibold text-gray-900">{t('section5Title')}</h2>
      <p>{t('section5Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section6Title')}</h2>
      <p>{t('section6Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section7Title')}</h2>
      <p>{t('section7Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section8Title')}</h2>
      <p>{t('section8Body')}</p>

      <h2 className="text-base font-semibold text-gray-900">{t('section9Title')}</h2>
      <p>
        {t('section9Intro')}
        <br />{t('section9Email')}
        <br />{t('section9Phone')}
      </p>

      <p className="text-xs text-gray-500 mt-6">
        {t('lastUpdatedPrefix')} {new Date().toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US')}
      </p>
    </div>
  );
}

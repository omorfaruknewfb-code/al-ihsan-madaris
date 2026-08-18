'use client';

// ============================================================
// AboutDeveloperContent — প্রতিষ্ঠাতা পরিচিতি
// ============================================================
// সব text 'aboutDeveloper' namespace থেকে আসছে (bn.json/en.json)।
// bioBody-স্টাইল সেকশনগুলোতে \n\n দিয়ে paragraph break করা আছে —
// whitespace-pre-line class সেটা render করে দেয়।
// ============================================================

import { useTranslations } from 'next-intl';
import { PhoneCall, MessageSquare, Mail, User } from 'lucide-react';

const VENTURE_KEYS = ['madaris', 'printErp', 'printingPress', 'mart', 'foundation'] as const;

export function AboutDeveloperContent() {
  const t = useTranslations('aboutDeveloper');

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="flex flex-col items-center text-center">
        <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#1B4F72] to-[#2E86AB] flex items-center justify-center mb-4 shadow-md">
          {/* ছবি পাওয়ার পর এখানে <img> বসানো যাবে; আপাতত icon placeholder */}
          <User size={40} className="text-white/80" />
        </div>
        <h1 className="text-xl font-bold text-gray-900">{t('heroName')}</h1>
        <p className="text-sm text-[#2E86AB] font-medium mt-1">{t('heroRole')}</p>
      </div>

      {/* পরিচিতি */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('introTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{t('introBody')}</p>
      </section>

      {/* দুই ভুবনের মেলবন্ধন */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('educationTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{t('educationBody')}</p>
      </section>

      {/* প্রযুক্তি যাত্রা */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('techTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{t('techBody')}</p>
      </section>

      {/* পরিচালিত উদ্যোগসমূহ */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('venturesTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed mb-3">{t('venturesIntro')}</p>
        <ul className="space-y-2.5">
          {VENTURE_KEYS.map((key) => (
            <li key={key} className="bg-gray-50 rounded-xl p-3.5 border border-gray-100">
              <p className="text-sm font-semibold text-[#1B4F72]">{t(`ventures.${key}.name`)}</p>
              <p className="text-xs text-gray-600 leading-relaxed mt-1">{t(`ventures.${key}.desc`)}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* নেতৃত্বদর্শন ও ভবিষ্যৎ */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('visionTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{t('visionBody')}</p>
      </section>

      {/* আস্থার ঠিকানা */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-2">{t('trustTitle')}</h2>
        <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">{t('trustBody')}</p>
      </section>

      {/* উক্তি */}
      <blockquote className="border-l-4 border-[#2E86AB] pl-4 italic text-sm text-gray-600">
        &ldquo;{t('quote')}&rdquo;
      </blockquote>

      {/* কীভাবে তৈরি হয়েছে — স্বচ্ছতার জন্য */}
      <section className="bg-blue-50 rounded-xl p-4">
        <h2 className="text-sm font-semibold text-gray-900 mb-1.5">{t('devNoteTitle')}</h2>
        <p className="text-xs text-gray-600 leading-relaxed">{t('devNoteBody')}</p>
      </section>

      {/* যোগাযোগ */}
      <section>
        <h2 className="text-base font-semibold text-gray-900 mb-3">{t('contactTitle')}</h2>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <a
            href="tel:+8801752564338"
            className="flex items-center justify-center gap-2 bg-[#1B4F72] text-white text-sm font-medium px-4 py-2.5 rounded-xl hover:bg-[#154066] transition-colors"
          >
            <PhoneCall size={15} /> {t('callLabel')}
          </a>
          <a
            href="https://wa.me/8801752564338"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 bg-green-600 text-white text-sm font-medium px-4 py-2.5 rounded-xl hover:bg-green-700 transition-colors"
          >
            <MessageSquare size={15} /> {t('whatsappLabel')}
          </a>
          <a
            href="mailto:omorfarukmg@gmail.com"
            className="flex items-center justify-center gap-2 bg-gray-100 text-gray-800 text-sm font-medium px-4 py-2.5 rounded-xl hover:bg-gray-200 transition-colors"
          >
            <Mail size={15} /> {t('emailLabel')}
          </a>
        </div>
      </section>
    </div>
  );
}

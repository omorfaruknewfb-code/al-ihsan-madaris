'use client';

import Link from 'next/link';
import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSubscriptionStatus } from '@/hooks/useSubscriptionStatus';

export function TrialBanner() {
  const { isTrial, isTrialExpired, remaining } = useSubscriptionStatus();
  // বাগ ফিক্স — আগে এই component-এ hardcoded বাংলা text ছিল, useTranslations()
  // call-ই ছিল না (Blueprint Supplement v1.1 §১.২ লঙ্ঘন)। 'trial' namespace-এ
  // key আগে থেকেই messages file-এ ছিল কিন্তু কখনো wire করা হয়নি।
  const t = useTranslations('trial');

  if (!isTrial || isTrialExpired) return null;

  // Blueprint Supplement v1.2 §3.2 — রঙ পরিবর্তন সময়ের সাথে
  let colorClasses = 'bg-[#1B4F72]'; // first 2 days — informational
  if (remaining.totalHours <= 6) {
    colorClasses = 'bg-red-600'; // last 6 hours — urgent
  } else if (remaining.totalHours <= 24) {
    colorClasses = 'bg-yellow-500 text-gray-900'; // last 24 hours — warning
  }

  return (
    <div className={`${colorClasses} text-white px-4 py-2 flex flex-wrap items-center justify-center gap-2 text-sm no-print`}>
      <Clock size={16} className="flex-shrink-0" />
      <span>
        {t('bannerText')} <strong>{remaining.days} {t('daysLeft')}, {remaining.hours} {t('hoursLeft')}</strong>
      </span>
      <Link
        href="/dashboard/madrasa-admin/settings"
        className="underline font-semibold hover:opacity-90 whitespace-nowrap"
      >
        {t('bannerCta')}
      </Link>
    </div>
  );
}

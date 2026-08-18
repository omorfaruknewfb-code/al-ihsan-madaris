'use client';

import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSessionTimeout } from '@/hooks/useSessionTimeout';

export function SessionTimeoutModal() {
  const { showWarning, secondsLeft, stayLoggedIn, handleLogout } = useSessionTimeout();
  // বাগ ফিক্স — আগে এই component-এ কোনো useTranslations() call ছিল না
  const t = useTranslations('sessionTimeout');

  if (!showWarning) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" />
      <div className="relative bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6 text-center">
        <div className="w-14 h-14 mx-auto bg-yellow-50 rounded-full flex items-center justify-center mb-4">
          <Clock size={26} className="text-yellow-600" />
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-2">{t('title')}</h2>
        <p className="text-sm text-gray-600 mb-4">
          {t('messageBefore')}{' '}
          <span className="font-semibold text-red-600">{secondsLeft}</span> {t('messageAfter')}
        </p>
        <div className="flex gap-3">
          <button
            onClick={handleLogout}
            className="flex-1 py-2.5 border border-gray-300 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            {t('logoutButton')}
          </button>
          <button
            onClick={stayLoggedIn}
            className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-semibold hover:bg-[#154066]"
          >
            {t('stayLoggedInButton')}
          </button>
        </div>
      </div>
    </div>
  );
}

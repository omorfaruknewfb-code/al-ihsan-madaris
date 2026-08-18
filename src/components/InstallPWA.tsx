'use client';

import { useState, useEffect } from 'react';
import { Smartphone, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

// ============================================================
// InstallPWA — Blueprint v1.3 §6.10
// Dashboard-এ একবার দেখাবে
// ============================================================

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallPWA() {
  const t = useTranslations('installPwa');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  // iOS check — lazy initializer দিয়ে সরাসরি পড়া হয়, effect-এর দরকার নেই
  const [isIOS] = useState(() => {
    if (typeof navigator === 'undefined') return false;
    return (
      /iphone|ipad|ipod/i.test(navigator.userAgent) &&
      !(window as { MSStream?: unknown }).MSStream
    );
  });
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  // localStorage-এ dismissed থাকলে আর দেখাবে না — v1.3 §6.10
  // lazy initializer দিয়ে সরাসরি পড়া হয় — effect-এর ভেতরে setState নয়
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !!localStorage.getItem('pwa_install_dismissed');
  });

  useEffect(() => {
    if (dismissed) return;

    // beforeinstallprompt — Chrome/Android
    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handlePrompt);
    return () => window.removeEventListener('beforeinstallprompt', handlePrompt);
  }, [dismissed]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      handleDismiss();
    }
  };

  const handleDismiss = () => {
    localStorage.setItem('pwa_install_dismissed', '1');
    setDismissed(true);
    setInstallPrompt(null);
  };

  // ইতিমধ্যে installed বা dismissed
  if (dismissed) return null;

  // না Android না iOS
  if (!installPrompt && !isIOS) return null;

  return (
    <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 relative">
      <button
        onClick={handleDismiss}
        className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 p-3.5"
        aria-label={t('closeAria')}
      >
        <X className="w-4 h-4" />
      </button>

      <div className="flex items-start gap-3">
        <Smartphone className="w-8 h-8 text-blue-600 flex-shrink-0 mt-1" />
        <div>
          <h3 className="font-semibold text-blue-800 mb-1">
            {t('title')}
          </h3>
          <p className="text-sm text-blue-700 mb-3">
            {t('description')}
          </p>

          {/* Android — Chrome install prompt */}
          {installPrompt && (
            <div className="flex gap-2">
              <button
                onClick={handleInstall}
                className="bg-[#1B4F72] text-white text-sm px-4 py-3 rounded-lg hover:bg-[#154066] transition-colors"
              >
                {t('installButton')}
              </button>
              <button
                onClick={handleDismiss}
                className="text-[#1B4F72] text-sm px-4 py-3 rounded-lg hover:bg-[#1B4F72]/10 transition-colors"
              >
                {t('laterButton')}
              </button>
            </div>
          )}

          {/* iOS — Safari instruction */}
          {isIOS && (
            <div>
              <button
                onClick={() => setShowIOSGuide(!showIOSGuide)}
                className="bg-[#1B4F72] text-white text-sm px-4 py-3 rounded-lg hover:bg-[#154066] transition-colors"
              >
                {t('howToInstall')}
              </button>
              {showIOSGuide && (
                <div className="mt-3 bg-white rounded-lg p-3 text-sm text-gray-700 space-y-1 border border-blue-200">
                  <p className="font-medium text-blue-800">{t('iosTitle')}</p>
                  <p>{t('iosStep1')}</p>
                  <p>{t('iosStep2')} <span className="text-lg">□↑</span></p>
                  <p>{t('iosStep3')}</p>
                </div>
              )}
              <button
                onClick={handleDismiss}
                className="ml-2 text-[#1B4F72] text-sm px-4 py-3 rounded-lg hover:bg-[#1B4F72]/10 transition-colors"
              >
                {t('laterButton')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

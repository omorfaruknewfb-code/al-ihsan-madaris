'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { TermsContent, PrivacyContent } from './LegalContent';

interface LegalModalProps {
  type: 'terms' | 'privacy' | null;
  onClose: () => void;
}

export function LegalModal({ type, onClose }: LegalModalProps) {
  const t = useTranslations('legal.modal');

  if (!type) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 flex-shrink-0">
          <h2 className="text-lg font-bold text-gray-900">
            {type === 'terms' ? t('termsTitle') : t('privacyTitle')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('closeAria')}
            className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full p-3 transition-colors"
          >
            <X size={20} />
          </button>
        </div>
        <div className="px-6 py-5 overflow-y-auto flex-1">
          {type === 'terms' ? <TermsContent /> : <PrivacyContent />}
        </div>
        <div className="px-6 py-4 border-t border-gray-100 flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full bg-[#1B4F72] text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-[#154066] transition-colors"
          >
            {t('understoodButton')}
          </button>
        </div>
      </div>
    </div>
  );
}

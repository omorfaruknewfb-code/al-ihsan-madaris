'use client';

import { useState } from 'react';
import { MessageCircle, Phone, Mail, Moon, Copy, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useSubscriptionStatus } from '@/hooks/useSubscriptionStatus';

function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function TrialExpiryModal() {
  const { userData } = useAuth();
  const { isTrialExpired, madrasa, contact } = useSubscriptionStatus();
  const [copied, setCopied] = useState(false);
  // বাগ ফিক্স — আগে এই component-এ কোনো useTranslations() call ছিল না
  // (Blueprint Supplement v1.1 §১.২ লঙ্ঘন) — এটা প্রতিটি Trial-expired ব্যবহারকারীর
  // জন্য বাধ্যতামূলক full-screen modal, তাই এই gap সবচেয়ে বেশি visible ছিল।
  const t = useTranslations('trial');

  if (!isTrialExpired) return null;

  const madrasaName = madrasa?.nameBangla || madrasa?.name || '';
  const madrasahId = userData?.madrasahId || '';
  const phone = userData?.phone || '';

  // Blueprint Supplement v1.2 §4.2 — Button ১: WhatsApp (pre-filled message)
  const whatsappText = encodeURIComponent(
    `আমার মাদ্রাসার নাম: ${madrasaName}\nID: ${madrasahId}\nআমি Trial শেষে একাউন্ট Activate করতে চাই।`
  );
  const whatsappHref = `https://wa.me/${contact.contactWhatsApp.replace(/[^0-9]/g, '')}?text=${whatsappText}`;

  // Button ৩: Email (pre-filled subject/body)
  const emailSubject = encodeURIComponent(`একাউন্ট Activate অনুরোধ — ${madrasaName}`);
  const emailBody = encodeURIComponent(
    `আমার মাদ্রাসা: ${madrasaName}\nID: ${madrasahId}\nযোগাযোগের নম্বর: ${phone}\nআমি প্যাকেজ Activate করতে চাই।`
  );
  const emailHref = `mailto:${contact.contactEmail}?subject=${emailSubject}&body=${emailBody}`;

  const handlePhoneClick = (e: React.MouseEvent) => {
    if (!isMobileDevice()) {
      e.preventDefault();
      navigator.clipboard?.writeText(contact.contactPhone);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-7 text-center">
        <div className="w-16 h-16 bg-blue-50 rounded-full flex items-center justify-center mx-auto mb-4">
          <Moon size={32} className="text-[#1B4F72]" />
        </div>
        <h2 className="text-lg font-bold text-gray-900 mb-1">আল-ইহসান মাদারিস</h2>
        <h3 className="text-base font-semibold text-gray-800 mb-3">{t('expired')}</h3>
        <p className="text-sm text-gray-500 mb-6 leading-relaxed">
          {t('expiredMessage')}
        </p>

        <div className="space-y-2.5">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 w-full bg-green-600 hover:bg-green-700 text-white py-3 rounded-xl text-sm font-semibold transition-colors"
          >
            <MessageCircle size={18} /> {t('contactWhatsApp')}
          </a>
          <a
            href={`tel:${contact.contactPhone}`}
            onClick={handlePhoneClick}
            className="flex items-center justify-center gap-2 w-full bg-[#1B4F72] hover:bg-[#154066] text-white py-3 rounded-xl text-sm font-semibold transition-colors"
          >
            {copied ? <Check size={18} /> : <Phone size={18} />}
            {copied ? t('numberCopied') : t('call')}
          </a>
          <a
            href={emailHref}
            className="flex items-center justify-center gap-2 w-full bg-gray-100 hover:bg-gray-200 text-gray-800 py-3 rounded-xl text-sm font-semibold transition-colors"
          >
            <Mail size={18} /> {t('sendEmail')}
          </a>
        </div>

        <div className="mt-6 pt-5 border-t border-gray-100 text-xs text-gray-400 space-y-1">
          <p>{t('contactInfo')}:</p>
          <p className="flex items-center justify-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1"><Phone size={12} /> {contact.contactPhone}</span>
            <span>|</span>
            <span className="inline-flex items-center gap-1">
              <Mail size={12} /> {contact.contactEmail}
              <button
                onClick={() => { navigator.clipboard?.writeText(contact.contactEmail); }}
                aria-label={t('emailCopyAria')}
                className="ml-0.5 text-gray-400 hover:text-gray-600 p-3 -m-2"
              >
                <Copy size={11} />
              </button>
            </span>
          </p>
          {contact.contactOfficeHours && <p>{contact.contactOfficeHours}</p>}
        </div>
      </div>
    </div>
  );
}

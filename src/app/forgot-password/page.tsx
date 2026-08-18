'use client';

import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from 'next-intl';
import { GraduationCap, AlertCircle, CheckCircle2, ArrowLeft } from 'lucide-react';
import { LanguageToggle } from '@/components/layout/LanguageToggle';

export default function ForgotPasswordPage() {
  const { sendResetEmail } = useAuth();
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await sendResetEmail(email);
      // Always show success — never reveal whether email exists (security best practice)
      setSent(true);
    } catch (err: unknown) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/invalid-email') {
        setError(t('invalidEmail'));
      } else if (code === 'auth/too-many-requests') {
        setError(t('errorTooManyRequests'));
      } else if (code === 'auth/network-request-failed') {
        setError(t('errorNoInternet'));
      } else {
        // Even on user-not-found, show success to avoid email enumeration
        setSent(true);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-end mb-3">
          <LanguageToggle />
        </div>

        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-4 backdrop-blur-sm">
            <GraduationCap size={32} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-white">{tc('appName')}</h1>
          <p className="text-blue-200 text-sm mt-1">{t('forgotPasswordSubtitle')}</p>
        </div>

        <div className="bg-white rounded-2xl shadow-2xl p-8">
          {!sent ? (
            <>
              <h2 className="text-xl font-bold text-gray-900 mb-1">{t('forgotPassword')}</h2>
              <p className="text-sm text-gray-500 mb-6">
                {t('forgotPasswordBody')}
              </p>

              {error && (
                <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-5 text-sm">
                  <AlertCircle size={16} className="flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">{t('emailAddress')}</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="your@email.com"
                    className="w-full border border-gray-300 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#2E86AB] focus:border-transparent transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#1B4F72] text-white py-3 rounded-xl font-semibold text-sm hover:bg-[#154066] disabled:opacity-60 transition-all shadow-sm mt-2"
                >
                  {loading ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                      {t('sendingResetLink')}
                    </span>
                  ) : t('sendResetLink')}
                </button>
              </form>
            </>
          ) : (
            <div className="text-center py-2">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 size={32} className="text-green-600" />
              </div>
              <h2 className="text-xl font-bold text-gray-900 mb-2">{t('resetEmailSentTitle')}</h2>
              <p className="text-sm text-gray-500 mb-1">
                {t('resetEmailSentBody', { email })}
              </p>
              <p className="text-xs text-gray-400 mt-3">{t('checkSpamFolder')}</p>
            </div>
          )}

          <div className="mt-6 pt-5 border-t border-gray-100 text-center">
            <a href="/login" className="inline-flex items-center gap-1.5 text-sm text-[#2E86AB] font-medium hover:underline">
              <ArrowLeft size={14} /> {t('backToLogin')}
            </a>
          </div>
        </div>

        <p className="text-center text-blue-200/60 text-xs mt-6">{tc('copyright')}</p>
      </div>
    </div>
  );
}

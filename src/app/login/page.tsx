'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from 'next-intl';
import { GraduationCap, AlertCircle } from 'lucide-react';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { PasswordInput } from '@/components/ui/PasswordInput';

const roleRedirects: Record<string, string> = {
  super_admin:      '/dashboard/super-admin',
  platform_admin:   '/dashboard/super-admin',
  madrasa_admin:    '/dashboard/madrasa-admin',
  principal:        '/dashboard/madrasa-admin',
  teacher:          '/dashboard/madrasa-admin/attendance',
  accountant:       '/dashboard/madrasa-admin',
  parent:           '/dashboard/parent',
  student:          '/dashboard/parent',
  auditor:          '/dashboard/madrasa-admin/reports',
  hostel_manager:   '/dashboard/madrasa-admin',
  library_manager:  '/dashboard/madrasa-admin',
  donor:            '/dashboard/parent',
};

export default function LoginPage() {
  const { signIn, userData, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // suspension error localStorage থেকে lazy initializer দিয়ে পড়া হয় —
  // effect+setState ব্যবহার করলে অতিরিক্ত render হতো
  const [error, setError] = useState(() => {
    if (typeof window === 'undefined') return '';
    const suspensionError = localStorage.getItem('suspension_error');
    if (suspensionError) {
      localStorage.removeItem('suspension_error');
      return suspensionError;
    }
    return '';
  });

  // ✅ যখন userData লোড হবে তখনই redirect — setTimeout নয়
  // এটি login-এর পরে AuthContext-এ userData set হলে trigger হয়
  useEffect(() => {
    if (!loading && userData) {
      const dest = roleRedirects[userData.role] || '/dashboard/madrasa-admin';
      router.replace(dest);
    }
  }, [userData, loading, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signIn(email, password);
      // userData এবং redirect উপরের useEffect handle করবে
      // signIn-এর পরে onIdTokenChanged → userData set → useEffect → redirect
    } catch (err: unknown) {
      // Handle custom suspension error from AuthContext
      if (err instanceof Error && err.message.includes('স্থগিত')) {
        setError(err.message);
        setSubmitting(false);
        return;
      }
      
      const errorMessages: Record<string, string> = {
        'auth/user-not-found':       t('errorUserNotFound'),
        'auth/wrong-password':       t('errorWrongPassword'),
        'auth/invalid-credential':   t('errorInvalidCredential'),
        'auth/too-many-requests':    t('errorTooManyRequests'),
        'auth/network-request-failed': t('errorNetworkFailed'),
        'auth/unauthorized-domain':  t('errorUnauthorizedDomain'),
      };
      const code = (err as { code?: string }).code || '';
      // লোকাল WiFi-তে IP address (যেমন 192.168.x.x) দিয়ে অ্যাক্সেস করলে Firebase Auth
      // ব্লক করে দেয় কারণ সেই IP/host Firebase Console-এর Authorized Domains-এ নেই।
      // এই কেসটা আলাদাভাবে ধরে স্পষ্ট নির্দেশনা দেওয়া হচ্ছে।
      const isLocalNetworkHost = typeof window !== 'undefined' && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(window.location.hostname);
      if (isLocalNetworkHost && (code === 'auth/network-request-failed' || code === 'auth/unauthorized-domain' || code === '')) {
        setError(t('errorLocalNetwork', { host: window.location.hostname }));
      } else {
        setError(errorMessages[code] || t('errorGenericLogin'));
      }
      setSubmitting(false);
    }
  };

  // ইতিমধ্যে logged in থাকলে redirect
  if (!loading && userData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#1B4F72]">
        <div className="w-10 h-10 border-4 border-white border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] via-[#1a4568] to-[#154060] flex items-center justify-center p-4">
      <div className="w-full max-w-md">

        <div className="flex justify-end mb-3">
          <LanguageToggle />
        </div>

        {/* Logo / Header */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-4 backdrop-blur-sm">
            <GraduationCap size={32} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-white">{tc('appName')}</h1>
          <p className="text-blue-200 text-sm mt-1">{tc('appTagline')}</p>
        </div>

        {/* Card */}
        <div className="bg-white rounded-2xl shadow-2xl p-8">
          <h2 className="text-xl font-bold text-gray-900 mb-1">{t('loginHeading')}</h2>
          <p className="text-sm text-gray-500 mb-6">{t('loginSubtitle')}</p>

          {error && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-5 text-sm">
              <AlertCircle size={16} className="flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                {t('emailAddress')}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="your@email.com"
                autoComplete="email"
                suppressHydrationWarning
                className="w-full border border-gray-300 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#2E86AB] focus:border-transparent transition-all"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-sm font-medium text-gray-700">{t('password')}</label>
                <a href="/forgot-password" className="text-xs text-[#2E86AB] hover:underline">
                  {t('forgotPassword')}
                </a>
              </div>
              <PasswordInput
                required
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-[#1B4F72] text-white py-3 rounded-xl font-semibold text-sm hover:bg-[#154066] disabled:opacity-60 transition-all shadow-sm mt-2"
            >
              {submitting ? (
                <span className="flex items-center justify-center gap-2">
                  <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  {t('loggingIn')}
                </span>
              ) : t('loginHeading')}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-gray-100 text-center">
            <p className="text-xs text-gray-400 mb-1">{t('newMadrasaSignup')}</p>
            <a href="/signup" className="text-sm text-[#2E86AB] font-medium hover:underline">
              {t('startFree')}
            </a>
          </div>
        </div>

        <p className="text-center text-blue-200/60 text-xs mt-6">{tc('copyright')}</p>
      </div>
    </div>
  );
}

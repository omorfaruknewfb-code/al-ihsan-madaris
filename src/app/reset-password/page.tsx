'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from 'next-intl';
import { GraduationCap, AlertCircle, CheckCircle2 } from 'lucide-react';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { PasswordInput } from '@/components/ui/PasswordInput';

function getPasswordStrength(pwd: string, t: (key: string) => string): { level: 0 | 1 | 2 | 3; label: string; color: string } {
  if (!pwd) return { level: 0, label: '', color: '' };
  let score = 0;
  if (pwd.length >= 8) score++;
  if (/[A-Z]/.test(pwd)) score++;
  if (/[0-9]/.test(pwd)) score++;
  if (/[!@#$%^&*(),.?":{}|<>]/.test(pwd)) score++;

  if (score <= 1) return { level: 1, label: t('passwordStrengthWeak'), color: 'bg-red-500' };
  if (score <= 3) return { level: 2, label: t('passwordStrengthMedium'), color: 'bg-yellow-500' };
  return { level: 3, label: t('passwordStrengthStrong'), color: 'bg-green-500' };
}

function ResetPasswordInner() {
  const { verifyResetCode, confirmReset } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const oobCode = searchParams.get('oobCode') || '';
  const t = useTranslations('auth');
  const tc = useTranslations('common');

  // oobCode না থাকলে verify করারই কিছু নেই — lazy initializer দিয়ে
  // প্রাথমিক অবস্থা ঠিক করা হচ্ছে, effect-এ সরাসরি sync setState এড়াতে
  const [verifying, setVerifying] = useState(() => !!oobCode);
  const [validCode, setValidCode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!oobCode) return;
    verifyResetCode(oobCode)
      .then((userEmail) => {
        setEmail(userEmail);
        setValidCode(true);
      })
      .catch(() => setValidCode(false))
      .finally(() => setVerifying(false));
  }, [oobCode, verifyResetCode]);

  const strength = getPasswordStrength(password, t);

  const validate = (): string | null => {
    if (password.length < 8) return t('pwdMinLength');
    if (!/[A-Z]/.test(password)) return t('pwdNeedUppercase');
    if (!/[0-9]/.test(password)) return t('pwdNeedNumber');
    if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) return t('pwdNeedSpecial');
    if (password !== confirmPassword) return t('pwdNoMatch');
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    try {
      await confirmReset(oobCode, password);
      setSuccess(true);
      setTimeout(() => router.push('/login'), 2500);
    } catch (err: unknown) {
      const code = (err as { code?: string }).code || '';
      if (code === 'auth/expired-action-code') {
        setError(t('errorExpiredLink'));
      } else if (code === 'auth/weak-password') {
        setError(t('errorWeakPassword'));
      } else {
        setError(t('errorResetFailed'));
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
          <p className="text-blue-200 text-sm mt-1">{t('resetPasswordSubtitle')}</p>
        </div>

        <div className="bg-white rounded-2xl shadow-2xl p-8">
          {verifying ? (
            <div className="text-center py-8">
              <svg className="animate-spin w-8 h-8 text-[#1B4F72] mx-auto mb-3" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <p className="text-sm text-gray-500">{t('verifyingCode')}</p>
            </div>
          ) : !validCode ? (
            <div className="text-center py-2">
              <div className="w-16 h-16 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertCircle size={32} className="text-red-600" />
              </div>
              <h2 className="text-xl font-bold text-gray-900 mb-2">{t('invalidCodeTitle')}</h2>
              <p className="text-sm text-gray-500 mb-5">{t('invalidCodeBody')}</p>
              <a href="/forgot-password" className="inline-block bg-[#1B4F72] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#154066]">
                {t('requestNewLink')}
              </a>
            </div>
          ) : success ? (
            <div className="text-center py-2">
              <div className="w-16 h-16 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 size={32} className="text-green-600" />
              </div>
              <h2 className="text-xl font-bold text-gray-900 mb-2">{t('passwordChangedTitle')}</h2>
              <p className="text-sm text-gray-500">{t('redirectingToLogin')}</p>
            </div>
          ) : (
            <>
              <h2 className="text-xl font-bold text-gray-900 mb-1">{t('setNewPasswordTitle')}</h2>
              <p className="text-sm text-gray-500 mb-6">{t('setNewPasswordFor', { email })}</p>

              {error && (
                <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-5 text-sm">
                  <AlertCircle size={16} className="flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">{t('newPassword')}</label>
                  <PasswordInput
                    required
                    value={password}
                    onChange={setPassword}
                    autoComplete="new-password"
                  />
                  {password && (
                    <div className="mt-2">
                      <div className="flex gap-1 h-1.5">
                        {[1, 2, 3].map(i => (
                          <div key={i} className={`flex-1 rounded-full ${i <= strength.level ? strength.color : 'bg-gray-200'}`} />
                        ))}
                      </div>
                      <p className="text-xs text-gray-400 mt-1">{strength.label}</p>
                    </div>
                  )}
                  <p className="text-xs text-gray-400 mt-1.5">{t('passwordHint')}</p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">{t('confirmPassword')}</label>
                  <PasswordInput
                    required
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    autoComplete="new-password"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#1B4F72] text-white py-3 rounded-xl font-semibold text-sm hover:bg-[#154066] disabled:opacity-60 transition-all shadow-sm mt-2"
                >
                  {loading ? t('changingPassword') : t('changePassword')}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-center text-blue-200/60 text-xs mt-6">{tc('copyright')}</p>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordInner />
    </Suspense>
  );
}

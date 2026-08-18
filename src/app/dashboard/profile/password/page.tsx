'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  EmailAuthProvider, reauthenticateWithCredential, updatePassword,
} from 'firebase/auth';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { getPasswordStrength } from '@/lib/formulas';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ArrowLeft, KeyRound } from 'lucide-react';
import Link from 'next/link';
import { PasswordInput } from '@/components/ui/PasswordInput';

// Blueprint Supplement v1.2 §৫ — Password Field চোখের আইকন (Show/Hide) +
// §৫.৩ Password Strength Indicator

export default function ChangePasswordPage() {
  const { userData } = useAuth();
  const t = useTranslations('profile');
  const { showToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const strength = getPasswordStrength(newPassword); // 0–4 স্কেল (lib/formulas.ts)
  const strengthColor = strength <= 1 ? 'bg-red-500' : strength <= 2 ? 'bg-amber-500' : 'bg-green-600';
  const strengthText = strength <= 1 ? 'দুর্বল' : strength <= 2 ? 'মধ্যম' : 'শক্তিশালী';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 8) {
      setError(t('passwordTooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    if (!/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[!@#$%^&*]/.test(newPassword)) {
      setError(t('passwordRequirements'));
      return;
    }

    const user = auth.currentUser;
    if (!user || !user.email) return;

    setSaving(true);
    try {
      // Firebase Auth security — পাসওয়ার্ড পরিবর্তনের আগে re-authenticate বাধ্যতামূলক
      const credential = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, credential);
      await updatePassword(user, newPassword);
      showToast('success', t('passwordUpdateSuccess'));
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    } catch (err: unknown) {
      const code = err && typeof err === 'object' && 'code' in err ? (err as { code: string }).code : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setError(t('wrongCurrentPassword'));
      } else if (code === 'auth/requires-recent-login') {
        setError(t('recentLoginRequired'));
      } else {
        setError(t('passwordUpdateError'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-md mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/profile" className="p-2 rounded-lg hover:bg-gray-100 text-gray-500">
            <ArrowLeft size={20} />
          </Link>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <KeyRound size={20} /> {t('changePassword')}
          </h1>
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 space-y-4">
          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>
          )}
          {userData?.email && (
            <p className="text-xs text-gray-400">{userData.email}</p>
          )}

          {/* বর্তমান পাসওয়ার্ড */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('currentPassword')}</label>
            <PasswordInput value={currentPassword} onChange={setCurrentPassword} required autoComplete="current-password" />
          </div>

          {/* নতুন পাসওয়ার্ড */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('newPassword')}</label>
            <PasswordInput value={newPassword} onChange={setNewPassword} required autoComplete="new-password" />
            {newPassword && (
              <div className="mt-2">
                <div className="h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                  <div className={`h-full ${strengthColor} transition-all`} style={{ width: `${(strength / 4) * 100}%` }} />
                </div>
                <p className="text-xs text-gray-500 mt-1">{strengthText}</p>
              </div>
            )}
            <p className="text-xs text-gray-400 mt-1">{t('passwordRequirements')}</p>
          </div>

          {/* নিশ্চিতকরণ */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('confirmPassword')}</label>
            <PasswordInput value={confirmPassword} onChange={setConfirmPassword} required autoComplete="new-password" />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#163f5c] disabled:opacity-60"
          >
            {saving ? t('saving') : t('saveChanges')}
          </button>
        </form>
      </div>
    </DashboardLayout>
  );
}

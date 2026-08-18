'use client';

import { useState, useRef, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { updateProfile as updateAuthProfile } from 'firebase/auth';
import { useAuth } from '@/contexts/AuthContext';
import { db, auth } from '@/lib/firebase';
import { uploadToCloudinary } from '@/lib/cloudinary';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ArrowLeft, Camera, User as UserIcon, KeyRound, History } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';

// Blueprint Supplement v1.2 §৬.২[H] — User Profile Settings
// /dashboard/profile → নিজের নাম, ছবি, মোবাইল পরিবর্তন

export default function ProfilePage() {
  const { userData, refreshUserData } = useAuth();
  const t = useTranslations('profile');
  const tActivity = useTranslations('activityLog');
  const tc = useTranslations('common');
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(userData?.name || '');
  const [phone, setPhone] = useState(userData?.phone || '');
  const [photoURL, setPhotoURL] = useState(userData?.photoURL || '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const syncedRef = useRef(false);

  useEffect(() => {
    if (userData && !syncedRef.current) {
      setName(userData.name || '');
      setPhone(userData.phone || '');
      setPhotoURL(userData.photoURL || '');
      syncedRef.current = true;
    }
  }, [userData]);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError(t('photoTooLarge'));
      return;
    }
    setError('');
    setUploading(true);
    try {
      const url = await uploadToCloudinary(file, `al-ihsan/madrasas/${userData?.madrasahId || 'platform'}/profile-photos`);
      setPhotoURL(url);
    } catch {
      setError(t('updateError'));
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!userData?.id) return;
    if (phone && !/^01[3-9]\d{8}$/.test(phone)) {
      setError(t('invalidPhoneFormat'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', userData.id), {
        name: name.trim(),
        phone: phone.trim() || null,
        photoURL: photoURL || null,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      // Firebase Auth displayName/photoURL-ও sync — অন্য জায়গায় (যেমন Firebase
      // console) দেখানো তথ্যও আপডেট থাকে
      if (auth.currentUser) {
        await updateAuthProfile(auth.currentUser, { displayName: name.trim(), photoURL: photoURL || null });
      }
      await refreshUserData();
      showToast('success', t('updateSuccess'));
    } catch {
      setError(t('updateError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <Link href="/dashboard" className="p-2 rounded-lg hover:bg-gray-100 text-gray-500">
            <ArrowLeft size={20} />
          </Link>
          <h1 className="text-xl font-bold text-gray-900">{t('myProfile')}</h1>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 space-y-6">
          {/* Photo */}
          <div className="flex items-center gap-4">
            <div className="relative w-20 h-20 rounded-full bg-[#1B4F72] flex items-center justify-center text-white text-2xl font-semibold overflow-hidden flex-shrink-0">
              {photoURL ? (
                <Image src={photoURL} alt={name} fill sizes="80px" className="object-cover" />
              ) : (
                name.charAt(0) || <UserIcon size={28} />
              )}
            </div>
            <div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-60"
              >
                <Camera size={16} />
                {uploading ? tc('loading') : (photoURL ? t('changePhoto') : t('uploadPhoto'))}
              </button>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handlePhotoSelect} />
            </div>
          </div>

          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>
          )}

          {/* Fields */}
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('name')}</label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#2E86AB] focus:border-transparent outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('phone')}</label>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#2E86AB] focus:border-transparent outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('email')}</label>
              <input
                type="email"
                value={userData?.email || ''}
                disabled
                className="w-full px-3 py-2.5 border border-gray-200 bg-gray-50 text-gray-500 rounded-lg outline-none"
              />
              <p className="text-xs text-gray-400 mt-1">{t('emailReadonly')}</p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-gray-100">
            <div className="flex items-center gap-4">
              <Link
                href="/dashboard/profile/password"
                className="flex items-center gap-2 text-sm text-[#1B4F72] hover:underline"
              >
                <KeyRound size={16} />
                {t('changePassword')}
              </Link>
              <Link
                href="/dashboard/activity"
                className="flex items-center gap-2 text-sm text-[#1B4F72] hover:underline"
              >
                <History size={16} />
                {tActivity('title')}
              </Link>
            </div>
            <button
              onClick={handleSave}
              disabled={saving || uploading}
              className="px-5 py-2.5 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#163f5c] disabled:opacity-60"
            >
              {saving ? t('saving') : t('saveChanges')}
            </button>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}

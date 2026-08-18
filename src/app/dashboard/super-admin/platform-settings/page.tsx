'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import {
  Phone, Mail, Clock, AlertTriangle,
  Save, CheckCircle, ToggleLeft, ToggleRight, Globe
} from 'lucide-react';

interface PlatformSettings {
  contactWhatsApp: string;
  contactPhone: string;
  contactEmail: string;
  contactOfficeHours: string;
  trialDays: number;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  platformName: string;
  platformUrl: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

// Platform মালিকের প্রকৃত যোগাযোগ তথ্য (Blueprint v1.3 অনুযায়ী) — ভাষা-নিরপেক্ষ, অপরিবর্তিত থাকবে
const DEFAULT_CONTACT = {
  contactWhatsApp: '+8801752564338',
  contactPhone: '+8801752564338',
  contactEmail: 'omorfaruknewfb@gmail.com',
  platformUrl: 'https://madrasasoft.com',
};
function getDefaultSettings(t: (k: string) => string): PlatformSettings {
  return {
    ...DEFAULT_CONTACT,
    contactOfficeHours: t('contactOfficeHoursDefault'),
    trialDays: 3,
    maintenanceMode: false,
    maintenanceMessage: t('maintenanceMessageDefault'),
    platformName: t('platformNameDefault'),
  };
}

export default function PlatformSettingsPage() {
  const t = useTranslations('superAdmin.platformSettingsPage');
  const tSA = useTranslations('superAdmin');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const [settings, setSettings] = useState<PlatformSettings>(getDefaultSettings(t));
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(true);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('super_admin')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const snap = await getDoc(doc(db, 'platforms', 'config'));
        if (snap.exists()) {
          setSettings({ ...getDefaultSettings(t), ...snap.data() } as PlatformSettings);
        }
      } catch (e) { console.error(e); }
      setFetching(false);
    };
    fetchSettings();
  }, [t]);

  const handleSave = async () => {
    try {
      await setDoc(doc(db, 'platforms', 'config'), {
        ...settings,
        updatedAt: serverTimestamp(),
        updatedBy: userData?.id,
      }, { merge: true });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e) { console.error(e); }
    setSaving(false);
  };

  const update = (key: keyof PlatformSettings, val: unknown) => {
    setSettings(prev => ({ ...prev, [key]: val }));
  };

  if (loading || fetching) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6 max-w-3xl">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Platform Settings</h1>
            <p className="text-sm text-gray-500 mt-1">{t('headerSubtitle')}</p>
          </div>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#1B4F72] text-white rounded-lg hover:bg-[#154060] disabled:opacity-50 font-medium"
          >
            {saved ? <CheckCircle size={16} /> : <Save size={16} />}
            {saved ? t('saved') : saving ? t('saving') : t('save')}
          </button>
        </div>

        {/* Maintenance Mode — most visible first */}
        <div className={`rounded-xl border-2 p-5 ${settings.maintenanceMode ? 'border-red-400 bg-red-50' : 'border-gray-200 bg-white'}`}>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <AlertTriangle size={20} className={settings.maintenanceMode ? 'text-red-500' : 'text-gray-400'} />
              <h2 className="font-semibold text-gray-900">{tSA('maintenanceMode')}</h2>
            </div>
            <button
              onClick={() => update('maintenanceMode', !settings.maintenanceMode)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-colors ${
                settings.maintenanceMode
                  ? 'bg-red-500 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {settings.maintenanceMode ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
              {settings.maintenanceMode ? t('maintenanceOnState') : t('maintenanceOffState')}
            </button>
          </div>
          {settings.maintenanceMode && (
            <div className="bg-red-100 rounded-lg p-3 mb-3 text-sm text-red-700">
              {t('maintenanceWarning')}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('maintenanceMessageLabel')}</label>
            <textarea
              value={settings.maintenanceMessage}
              onChange={e => update('maintenanceMessage', e.target.value)}
              rows={2}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
        </div>

        {/* Contact Info — v1.2 §4.3 */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Phone size={18} className="text-[#1B4F72]" />
            {t('contactSectionTitle')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {tSA('whatsappNumber')}
              </label>
              <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden">
                <span className="px-3 py-2 bg-gray-50 text-gray-400 text-sm">+88</span>
                <input
                  value={settings.contactWhatsApp}
                  onChange={e => update('contactWhatsApp', e.target.value)}
                  className="flex-1 px-3 py-2 text-sm focus:outline-none"
                  placeholder="01XXXXXXXXX"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {tSA('phoneNumber')}
              </label>
              <input
                value={settings.contactPhone}
                onChange={e => update('contactPhone', e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-1">
                <Mail size={13} /> {t('emailLabel')}
              </label>
              <input
                type="email"
                value={settings.contactEmail}
                onChange={e => update('contactEmail', e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-1">
                <Clock size={13} /> {tSA('officeHours')}
              </label>
              <input
                value={settings.contactOfficeHours}
                onChange={e => update('contactOfficeHours', e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
            </div>
          </div>
        </div>

        {/* Trial Settings */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Clock size={18} className="text-[#1B4F72]" />
            {t('trialSectionTitle')}
          </h2>
          <div className="flex items-center gap-4">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                {tSA('trialDays')}
              </label>
              <input
                type="number"
                min={1}
                max={30}
                value={settings.trialDays}
                onChange={e => update('trialDays', parseInt(e.target.value) || 3)}
                className="w-32 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
              <p className="text-xs text-gray-400 mt-1">{t('trialDaysHint')}</p>
            </div>
          </div>
        </div>

        {/* Platform Info */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <Globe size={18} className="text-[#1B4F72]" />
            {t('platformInfoTitle')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('platformNameLabel')}</label>
              <input
                value={settings.platformName}
                onChange={e => update('platformName', e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('platformUrlLabel')}</label>
              <input
                value={settings.platformUrl}
                onChange={e => update('platformUrl', e.target.value)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]"
              />
            </div>
          </div>
        </div>

        {/* Last updated */}
        {Boolean(settings.updatedAt) && (
          <p className="text-xs text-gray-400 text-right">
            {t('lastUpdated')} {formatLastUpdated(settings.updatedAt)}
          </p>
        )}
      </div>
    </DashboardLayout>
  );
}

function formatLastUpdated(val: unknown): string {
  if (!val) return '—';
  if (typeof val === 'object' && val !== null && 'seconds' in (val as Record<string, unknown>)) {
    return new Date((val as { seconds: number }).seconds * 1000).toLocaleString('bn-BD');
  }
  return String(val);
}

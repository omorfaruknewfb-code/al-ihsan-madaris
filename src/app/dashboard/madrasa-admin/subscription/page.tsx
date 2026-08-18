'use client';

import { useState, useEffect, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useSubscriptionStatus } from '@/hooks/useSubscriptionStatus';
import {
  CheckCircle, Clock, AlertTriangle, Phone, MessageSquare,
  Mail, Package, Shield, Copy, Check, Smartphone
} from 'lucide-react';

interface PackageInfo {
  id: string;
  name: string;
  nameBangla: string;
  studentLimit: number;
  teacherLimit: number;
  price: number;
  durationMonths: number;
  features: string[];
  websiteCMS: boolean;
}

function formatDate(val: unknown): string {
  if (!val) return '—';
  if (typeof val === 'object' && val !== null && 'seconds' in (val as Record<string, unknown>)) {
    return new Date((val as { seconds: number }).seconds * 1000).toLocaleDateString('bn-BD', {
      year: 'numeric', month: 'long', day: 'numeric'
    });
  }
  if (typeof val === 'string') return new Date(val).toLocaleDateString('bn-BD');
  return '—';
}

export default function SubscriptionPage() {
  const t = useTranslations('subscription');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { madrasa, contact, isTrial, isTrialExpired, remaining } = useSubscriptionStatus();
  const [packages, setPackages] = useState<PackageInfo[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  useEffect(() => {
    const fetchPackages = async () => {
      try {
        const snap = await getDoc(doc(db, 'packages', 'list'));
        if (snap.exists() && snap.data().items) {
          setPackages(snap.data().items);
        } else {
          // Default packages per Blueprint v1.0 M22
          setPackages([
            {
              id: 'basic',
              name: 'Basic',
              nameBangla: t('defaultPkg.basicName'),
              studentLimit: 200,
              teacherLimit: 20,
              price: 500,
              durationMonths: 1,
              features: [t('defaultPkg.featureAllModules'), t('defaultPkg.featurePdfReports'), 'SMS Sandbox', t('defaultPkg.featureOfflineSupport')],
              websiteCMS: false,
            },
            {
              id: 'premium',
              name: 'Premium',
              nameBangla: t('defaultPkg.premiumName'),
              studentLimit: 1000,
              teacherLimit: 100,
              price: 1200,
              durationMonths: 1,
              features: [t('defaultPkg.featureAllModules'), t('defaultPkg.featurePdfReports'), 'SMS Sandbox', t('defaultPkg.featureOfflineSupport'), t('defaultPkg.featureWebsiteCms'), t('defaultPkg.featurePrioritySupport')],
              websiteCMS: true,
            },
          ]);
        }
      } catch (e) { console.error(e); }
    };
    fetchPackages();
  }, [t]);

  const handleCopyId = () => {
    if (madrasa?.id) {
      navigator.clipboard.writeText(madrasa.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const whatsappMsg = encodeURIComponent(
    `আমার মাদ্রাসার নাম: ${madrasa?.nameBangla || madrasa?.name || ''}\nID: ${madrasa?.id || ''}\nআমি একাউন্ট Activate করতে চাই।`
  );
  const emailSubject = encodeURIComponent(`একাউন্ট Activate অনুরোধ — ${madrasa?.nameBangla || madrasa?.name || ''}`);
  const emailBody = encodeURIComponent(
    `আমার মাদ্রাসা: ${madrasa?.nameBangla || madrasa?.name || ''}\nID: ${madrasa?.id || ''}\nযোগাযোগের নম্বর: ${userData?.phone || ''}\nআমি প্যাকেজ Activate করতে চাই।`
  );

  const subscriptionType = madrasa?.subscriptionType || 'trial';
  const subscriptionStatus = madrasa?.status || 'pending_approval';

  const STATUS_INFO = {
    active: { label: t('status.active'), color: 'text-green-600 bg-green-50 border-green-200', icon: <CheckCircle size={16} /> },
    pending_approval: { label: t('status.pending_approval'), color: 'text-yellow-600 bg-yellow-50 border-yellow-200', icon: <Clock size={16} /> },
    expired: { label: t('status.expired'), color: 'text-red-600 bg-red-50 border-red-200', icon: <AlertTriangle size={16} /> },
    inactive: { label: t('status.inactive'), color: 'text-gray-600 bg-gray-50 border-gray-200', icon: <AlertTriangle size={16} /> },
  };
  const si = STATUS_INFO[subscriptionStatus as keyof typeof STATUS_INFO] || STATUS_INFO.inactive;

  // Date.now() render-এর সময় সরাসরি কল করা impure — useMemo-তে সরানো হয়েছে
  const daysLeft = useMemo(() => {
    if (!madrasa?.subscriptionExpiry) return null;
    const expiry = new Date(madrasa.subscriptionExpiry as string);
    return Math.ceil((expiry.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  }, [madrasa?.subscriptionExpiry]);

  if (loading) {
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
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
        </div>

        {/* Current Status Card */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <h2 className="font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Package size={18} className="text-[#1B4F72]" /> {t('currentPackage')}
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <p className="text-xs text-gray-500">{t('packageLabel')}</p>
              <p className="font-semibold text-gray-900 mt-1 capitalize">
                {subscriptionType === 'trial' ? t('trialFree') :
                 subscriptionType === 'basic' ? t('basic') :
                 subscriptionType === 'premium' ? t('premium') : t('custom')}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">{t('statusLabel')}</p>
              <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium border mt-1 ${si.color}`}>
                {si.icon} {si.label}
              </span>
            </div>
            {isTrial && !isTrialExpired && (
              <div>
                <p className="text-xs text-gray-500">{t('trialRemaining')}</p>
                <p className="font-semibold text-orange-600 mt-1">
                  {remaining.days > 0 ? t('daysHoursLeft', { days: remaining.days, hours: remaining.hours }) : t('hoursMinutesLeft', { hours: remaining.hours, minutes: remaining.minutes })}
                </p>
              </div>
            )}
            {!isTrial && madrasa?.subscriptionExpiry && (
              <div>
                <p className="text-xs text-gray-500">{t('expiryDate')}</p>
                <p className="font-semibold text-gray-900 mt-1">{formatDate(madrasa.subscriptionExpiry)}</p>
              </div>
            )}
          </div>

          {/* Madrasa ID */}
          <div className="mt-4 pt-4 border-t border-gray-100">
            <p className="text-xs text-gray-500 mb-1">{t('madrasaIdLabel')}</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono text-gray-700">
                {madrasa?.id || '—'}
              </code>
              <button
                onClick={handleCopyId}
                className="flex items-center gap-1 px-3 py-2 bg-gray-100 rounded-lg text-sm text-gray-600 hover:bg-gray-200"
              >
                {copied ? <Check size={14} className="text-green-500" /> : <Copy size={14} />}
                {copied ? t('copied') : t('copyBtn')}
              </button>
            </div>
          </div>

          {/* Trial limits notice */}
          {isTrial && (
            <div className="mt-4 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <p className="text-sm text-amber-700 font-medium mb-1">{t('trialLimitTitle')}</p>
              <ul className="text-xs text-amber-600 space-y-0.5">
                <li>• {t('trialLimitStudents')}</li>
                <li>• {t('trialLimitTeachers')}</li>
                <li>• {t('trialLimitPdf')}</li>
                <li>• {t('trialLimitSms')}</li>
              </ul>
            </div>
          )}
        </div>

        {/* Expiry Warning — v1.0 §8.8 */}
        {!isTrial && subscriptionStatus === 'active' && daysLeft !== null && daysLeft <= 7 && daysLeft > 0 && (
          <div className="bg-red-50 border border-red-300 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle size={20} className="text-red-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-red-700">{t('expirySoonTitle')}</p>
              <p className="text-sm text-red-600 mt-1">{t('daysLeftMessage', { days: daysLeft })}</p>
            </div>
          </div>
        )}
        {!isTrial && subscriptionStatus === 'active' && daysLeft !== null && daysLeft <= 0 && (
          <div className="bg-red-50 border border-red-400 rounded-xl p-4 flex items-start gap-3">
            <Shield size={20} className="text-red-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-red-700">{t('expiredTitle')}</p>
              <p className="text-sm text-red-600 mt-1">{t('expiredEntryLockedMessage')}</p>
            </div>
          </div>
        )}

        {/* Contact to Activate */}
        <div className="bg-white rounded-xl border border-gray-200 p-5">
          <h2 className="font-semibold text-gray-900 mb-4">
            {isTrial ? t('activateNow') : t('renewNow')}
          </h2>
          <p className="text-sm text-gray-600 mb-4">
            {isTrial
              ? t('activateHint')
              : t('renewHint')}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <a
              href={`https://wa.me/${contact.contactWhatsApp.replace(/[^0-9]/g, '')}?text=${whatsappMsg}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 px-4 py-3 bg-green-500 hover:bg-green-600 text-white rounded-xl font-medium text-sm transition-colors"
            >
              <MessageSquare size={18} /> WhatsApp
            </a>
            <a
              href={`tel:${contact.contactPhone}`}
              className="flex items-center justify-center gap-2 px-4 py-3 bg-[#1B4F72] hover:bg-[#154066] text-white rounded-xl font-medium text-sm transition-colors"
              onClick={(e) => {
                // Desktop: copy number instead
                if (window.innerWidth > 768) {
                  e.preventDefault();
                  navigator.clipboard.writeText(contact.contactPhone);
                }
              }}
            >
              <Phone size={18} /> {t('callBtn')}
            </a>
            <a
              href={`mailto:${contact.contactEmail}?subject=${emailSubject}&body=${emailBody}`}
              className="flex items-center justify-center gap-2 px-4 py-3 bg-[#1B4F72] hover:bg-[#154060] text-white rounded-xl font-medium text-sm transition-colors"
            >
              <Mail size={18} /> {t('emailBtn')}
            </a>
          </div>
          <div className="mt-4 text-xs text-gray-500 text-center space-y-0.5">
            <p className="flex items-center justify-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1"><Smartphone size={12} /> {contact.contactPhone}</span>
              <span>|</span>
              <span className="inline-flex items-center gap-1"><Mail size={12} /> {contact.contactEmail}</span>
            </p>
            <p className="flex items-center justify-center gap-1.5"><Clock size={12} /> {contact.contactOfficeHours}</p>
          </div>
        </div>

        {/* Available Packages */}
        {packages.length > 0 && (
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <h2 className="font-semibold text-gray-900 mb-4">{t('availablePackages')}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {packages.map(pkg => (
                <div
                  key={pkg.id}
                  className={`rounded-xl border-2 p-4 ${
                    subscriptionType === pkg.id
                      ? 'border-[#1B4F72] bg-blue-50'
                      : 'border-gray-200'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-semibold text-gray-900">{pkg.nameBangla}</h3>
                    {subscriptionType === pkg.id && (
                      <span className="text-xs bg-[#1B4F72] text-white px-2 py-0.5 rounded-full">{t('currentBadge')}</span>
                    )}
                  </div>
                  <p className="text-2xl font-bold text-[#1B4F72] mb-3">
                    ৳{pkg.price}<span className="text-sm font-normal text-gray-500">{t('perMonth')}</span>
                  </p>
                  <ul className="space-y-1.5">
                    <li className="text-xs text-gray-600 flex items-center gap-1.5">
                      <CheckCircle size={12} className="text-green-500 flex-shrink-0" />
                      {t('maxStudents', { count: pkg.studentLimit })}
                    </li>
                    <li className="text-xs text-gray-600 flex items-center gap-1.5">
                      <CheckCircle size={12} className="text-green-500 flex-shrink-0" />
                      {t('maxTeachers', { count: pkg.teacherLimit })}
                    </li>
                    {pkg.features.map((f, i) => (
                      <li key={i} className="text-xs text-gray-600 flex items-center gap-1.5">
                        <CheckCircle size={12} className="text-green-500 flex-shrink-0" />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-400 mt-3 text-center">
              {t('customPackageNote')}
            </p>
          </div>
        )}

        {/* Data Safety Notice */}
        <div className="flex items-start gap-3 bg-green-50 border border-green-200 rounded-xl p-4">
          <Shield size={18} className="text-green-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-green-700">
            <strong>{t('dataSafeBold')}</strong> {t('dataSafeMessage')}
          </p>
        </div>
      </div>
    </DashboardLayout>
  );
}

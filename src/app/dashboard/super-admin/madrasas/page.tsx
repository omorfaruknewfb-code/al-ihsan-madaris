'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, updateDoc, doc, addDoc,
  serverTimestamp, Timestamp, deleteDoc
} from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import {
  Building2, Trash2, AlertTriangle,
  CheckCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { PasswordInput } from '@/components/ui/PasswordInput';

interface MadrasaRecord {
  id: string;
  nameBangla: string;
  name: string;
  address: string;
  district: string;
  phoneNumber: string;
  email: string;
  madrasaType: string;
  status: 'pending_approval' | 'active' | 'suspended' | 'expired';
  subscriptionType?: string;
  trialStartDate?: Timestamp;
  trialEndDate?: Timestamp | string;
  subscriptionExpiry?: Timestamp | string;
  packageId?: string;
  eiin?: string;
  approxStudents?: number;
  signupSource?: string;
  createdAt?: Timestamp;
}

const STATUS_COLORS: Record<string, string> = {
  pending_approval: 'bg-yellow-100 text-yellow-700',
  active: 'bg-green-100 text-green-700',
  suspended: 'bg-red-100 text-red-700',
  expired: 'bg-gray-100 text-gray-600',
};

// প্রতিটি জেলার canonical stored value বাংলা (বিদ্যমান Firestore data-র সাথে সামঞ্জস্য রক্ষায়);
// display label ভাষা অনুযায়ী getDistrictLabel() দিয়ে resolve হয়।
const DISTRICT_KEYS: [string, string][] = [
  ['dhaka','ঢাকা'],['chittagong','চট্টগ্রাম'],['rajshahi','রাজশাহী'],['khulna','খুলনা'],
  ['barisal','বরিশাল'],['sylhet','সিলেট'],['rangpur','রংপুর'],['mymensingh','ময়মনসিংহ'],
  ['comilla','কুমিল্লা'],['faridpur','ফরিদপুর'],['tangail','টাঙ্গাইল'],['jamalpur','জামালপুর'],
  ['narsingdi','নরসিংদী'],['gazipur','গাজীপুর'],['shariatpur','শরীয়তপুর'],
  ['narayanganj','নারায়ণগঞ্জ'],['munshiganj','মুন্সিগঞ্জ'],['manikganj','মানিকগঞ্জ'],
  ['madaripur','মাদারীপুর'],['gopalganj','গোপালগঞ্জ'],['kishoreganj','কিশোরগঞ্জ'],
  ['netrokona','নেত্রকোণা'],['brahmanbaria','ব্রাহ্মণবাড়িয়া'],['chandpur','চাঁদপুর'],
  ['noakhali','নোয়াখালী'],['feni','ফেনী'],['lakshmipur','লক্ষ্মীপুর'],
  ['coxsbazar','কক্সবাজার'],['khagrachhari','খাগড়াছড়ি'],['rangamati','রাঙামাটি'],
  ['bandarban','বান্দরবান'],['sunamganj','সুনামগঞ্জ'],['habiganj','হবিগঞ্জ'],
  ['moulvibazar','মৌলভীবাজার'],['natore','নাটোর'],['pabna','পাবনা'],
  ['sirajganj','সিরাজগঞ্জ'],['bogra','বগুড়া'],['joypurhat','জয়পুরহাট'],['chapainawabganj','চাঁপাইনবাবগঞ্জ'],
  ['naogaon','নওগাঁ'],['jashore','যশোর'],['kushtia','কুষ্টিয়া'],['meherpur','মেহেরপুর'],
  ['chuadanga','চুয়াডাঙ্গা'],['jhenaidah','ঝিনাইদহ'],['magura','মাগুরা'],['narail','নড়াইল'],
  ['satkhira','সাতক্ষীরা'],['bagerhat','বাগেরহাট'],['jhalokati','ঝালকাঠি'],['pirojpur','পিরোজপুর'],
  ['bhola','ভোলা'],['patuakhali','পটুয়াখালী'],['barguna','বরগুনা'],
  ['panchagarh','পঞ্চগড়'],['dinajpur','দিনাজপুর'],['thakurgaon','ঠাকুরগাঁও'],['nilphamari','নীলফামারী'],
  ['lalmonirhat','লালমনিরহাট'],['kurigram','কুড়িগ্রাম'],['gaibandha','গাইবান্ধা'],['sherpur','শেরপুর'],
];
const DISTRICTS = DISTRICT_KEYS.map(([, bnName]) => bnName);

function getDistrictLabel(t: (k: string) => string, bnName: string): string {
  const entry = DISTRICT_KEYS.find(([, name]) => name === bnName);
  return entry ? t(`districts.${entry[0]}`) : bnName;
}

function getMadrasaTypeLabel(t: (k: string) => string, bnType: string): string {
  const keys: Record<string, string> = { 'কওমি': 'qawmi', 'আলিয়া': 'aliya', 'হাফেজিয়া': 'hafezia', 'অন্যান্য': 'other' };
  const key = keys[bnType];
  return key ? t(`madrasaTypes.${key}`) : bnType;
}

const emptyForm = {
  nameBangla: '', name: '', address: '', district: '', madrasaType: 'কওমি',
  phoneNumber: '', email: '', password: '', adminName: '', eiin: '', approxStudents: '',
  packageId: 'basic',
};

export default function MadrasasManagementPage() {
  const t = useTranslations('superAdmin.madrasas');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const [madrasas, setMadrasas] = useState<MadrasaRecord[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMadrasa, setSelectedMadrasa] = useState<MadrasaRecord | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formData, setFormData] = useState(emptyForm);
  const [creating, setCreating] = useState(true);
  const [createError, setCreateError] = useState('');
  const [showHardDelete, setShowHardDelete] = useState(false);
  const [showGrace, setShowGrace] = useState(false);
  const [graceDays, setGraceDays] = useState(15);
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const STATUS_LABELS: Record<string, string> = {
    pending_approval: t('statusLabels.pending_approval'),
    active: t('statusLabels.active'),
    suspended: t('statusLabels.suspended'),
    expired: t('statusLabels.expired'),
  };

  useEffect(() => {
    if (!loading && !hasRole('super_admin') && !hasRole('platform_admin')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  const toast = (text: string, type: 'success' | 'warning' | 'danger' = 'success') => {
    setToastMsg({ type, text });
    setTimeout(() => setToastMsg(null), 3000);
  };

  const [madrasasLoaded, setMadrasasLoaded] = useState(false);

  const fetchMadrasas = useCallback(async () => {
    try {
      const snap = await getDocs(collection(db, 'madrasas'));
      const madrasasData = snap.docs.map(d => ({ id: d.id, ...d.data() } as MadrasaRecord));
      setMadrasas(madrasasData);
    } finally {
      setMadrasasLoaded(true);
    }
  }, []);

  useEffect(() => {
    fetchMadrasas().catch(e => console.error(e));
  }, [fetchMadrasas]);

  const approveMadrasa = async (madrasaId: string) => {
    setProcessingId(madrasaId);
    const trialEnd = new Date();
    trialEnd.setDate(trialEnd.getDate() + 3);
    try {
      await updateDoc(doc(db, 'madrasas', madrasaId), {
        status: 'active', subscriptionType: 'trial',
        trialStartDate: serverTimestamp(),
        trialEndDate: Timestamp.fromDate(trialEnd),
        trialStatus: 'active', updatedAt: serverTimestamp(),
      });
      toast(t('toasts.approved'));
      await fetchMadrasas();
      setSelectedMadrasa(null);
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  const activatePaid = async (madrasaId: string, pkg: string) => {
    setProcessingId(madrasaId);
    const expiry = new Date();
    expiry.setMonth(expiry.getMonth() + 12);
    try {
      await updateDoc(doc(db, 'madrasas', madrasaId), {
        status: 'active', subscriptionType: pkg, trialStatus: 'converted',
        subscriptionStartDate: serverTimestamp(),
        subscriptionExpiry: Timestamp.fromDate(expiry),
        packageId: pkg, updatedAt: serverTimestamp(),
      });
      // Audit log
      await addDoc(collection(db, 'platform_audit_logs'), {
        action: 'madrasa_activated', madrasaId, packageId: pkg,
        performedBy: userData?.id || '', performedByRole: 'super_admin',
        timestamp: serverTimestamp(),
      });
      toast(t('toasts.activated', { pkg: pkg === 'premium' ? 'Premium' : 'Basic' }));
      await fetchMadrasas();
      setSelectedMadrasa(null);
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  const suspendMadrasa = async (madrasaId: string) => {
    setProcessingId(madrasaId);
    try {
      await updateDoc(doc(db, 'madrasas', madrasaId), {
        status: 'suspended', updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'platform_audit_logs'), {
        action: 'madrasa_suspended', madrasaId,
        performedBy: userData?.id || '', performedByRole: 'super_admin',
        timestamp: serverTimestamp(),
      });
      toast(t('toasts.suspended'), 'warning');
      await fetchMadrasas();
      setSelectedMadrasa(null);
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  const reactivateMadrasa = async (madrasaId: string) => {
    setProcessingId(madrasaId);
    try {
      await updateDoc(doc(db, 'madrasas', madrasaId), {
        status: 'active', updatedAt: serverTimestamp(),
      });
      toast(t('toasts.reactivated'));
      await fetchMadrasas();
      setSelectedMadrasa(null);
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  // Hard Delete — Super Admin only, logs to T04 + T38 (Blueprint R11 বাধ্যতামূলক)
  const hardDeleteMadrasa = async (madrasaId: string, madrasaName: string) => {
    if (!hasRole('super_admin')) return;
    setProcessingId(madrasaId);
    try {
      const performedBy = userData?.id || '';
      const performedByEmail = userData?.email;
      const timestamp = serverTimestamp();

      // T04 — Platform-level audit (Super Admin-এর platform action হিসেবে)
      await addDoc(collection(db, COLLECTIONS.PLATFORM_AUDIT_LOGS), {
        action: 'hard_delete',
        madrasaId,
        madrasaName,
        performedBy,
        performedByEmail,
        performedByRole: 'super_admin',
        timestamp,
        ipAddress: 'client',
      });

      // SECURITY FIX (T38 gap): আগে এখানে একটা ভুল justification comment ছিল —
      // "T38 সাব-কালেকশন তাই লেখা যাবে না, R03 এতে বাধা দেয়"। এটা ভুল ব্যাখ্যা:
      // T38 audit_logs কখনোই সাব-কালেকশন না, Blueprint-এ এটা অন্য সবকিছুর মতোই
      // top-level কালেকশন (madrasahId field সহ) — R03 শুধু নেস্টেড সাব-কালেকশন
      // নিষিদ্ধ করে, top-level madrasahId-tagged কালেকশনে কোনো বাধা নেই।
      // Blueprint R11/M24 অনুযায়ী madrasa hard delete T38 + T04 উভয়তে log হতে হবে।
      await addDoc(collection(db, COLLECTIONS.AUDIT_LOGS), {
        madrasahId: madrasaId,
        action: 'hard_delete',
        severity: 'critical',
        performedBy,
        performedByEmail,
        performedByRole: 'super_admin',
        targetCollection: COLLECTIONS.MADRASAS,
        targetId: madrasaId,
        details: { madrasaName },
        createdAt: timestamp,
        status: 'active',
      });

      await deleteDoc(doc(db, 'madrasas', madrasaId));
      toast(t('toasts.hardDeleted'), 'danger');
      setShowHardDelete(false);
      setSelectedMadrasa(null);
      await fetchMadrasas();
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  // Grace Period — +15 days extension
  const addGracePeriod = async (madrasaId: string, days: number) => {
    setProcessingId(madrasaId);
    try {
      const m = madrasas.find(x => x.id === madrasaId);
      let baseDate = new Date();
      if (m?.subscriptionExpiry) {
        const exp = typeof m.subscriptionExpiry === 'string'
          ? new Date(m.subscriptionExpiry)
          : new Date((m.subscriptionExpiry as Timestamp).seconds * 1000);
        if (exp > new Date()) baseDate = exp;
      }
      baseDate.setDate(baseDate.getDate() + days);
      await updateDoc(doc(db, 'madrasas', madrasaId), {
        status: 'active',
        subscriptionExpiry: Timestamp.fromDate(baseDate),
        graceExtendedAt: serverTimestamp(),
        graceExtendedDays: days,
        updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'platform_audit_logs'), {
        action: 'grace_period_added', madrasaId, graceDays: days,
        newExpiry: Timestamp.fromDate(baseDate),
        performedBy: userData?.id || '', performedByRole: 'super_admin',
        timestamp: serverTimestamp(),
      });
      toast(t('toasts.graceAdded', { days }));
      setShowGrace(false);
      await fetchMadrasas();
      setSelectedMadrasa(null);
    } catch (e) { console.error(e); } finally { setProcessingId(null); }
  };

  // Admin-Created Madrasa (Path 2 — v1.2 §2.1)
  // Critical #2 Fix: Cloud Function দিয়ে Firebase Auth user তৈরি করা হয়
  const createMadrasa = async () => {
    setCreateError('');
    if (!formData.nameBangla || !formData.name || !formData.phoneNumber || !formData.email || !formData.district) {
      setCreateError(t('errors.requiredFields'));
      return;
    }
    if (!formData.password || formData.password.length < 8) {
      setCreateError(t('errors.passwordLength'));
      return;
    }
    if (!/^01\d{9}$/.test(formData.phoneNumber)) {
      setCreateError(t('errors.phoneFormat'));
      return;
    }
    try {
      // Step 1: Firestore-এ মাদ্রাসা document তৈরি (T03)
      const expiry = new Date();
      expiry.setMonth(expiry.getMonth() + 12);
      const madrasaRef = await addDoc(collection(db, 'madrasas'), {
        id: '',
        nameBangla: formData.nameBangla,
        name: formData.name,
        address: formData.address,
        district: formData.district,
        madrasaType: formData.madrasaType,
        phoneNumber: formData.phoneNumber,
        email: formData.email,
        eiin: formData.eiin || null,
        approxStudents: formData.approxStudents ? parseInt(formData.approxStudents) : null,
        status: 'active',
        subscriptionType: formData.packageId,
        packageId: formData.packageId,
        trialStatus: 'converted',
        subscriptionStartDate: serverTimestamp(),
        subscriptionExpiry: Timestamp.fromDate(expiry),
        signupSource: 'admin_created',
        contactedSuperAdmin: true,
        createdBy: userData?.id || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Step 2: API Route দিয়ে Firebase Auth user + Firestore users doc তৈরি
      // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
      const idToken = await auth.currentUser?.getIdToken();
      const adminRes = await fetch('/api/admin/create-madrasa-admin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          email: formData.email,
          password: formData.password,
          name: formData.adminName || (formData.nameBangla + ' Admin'),
          phoneNumber: formData.phoneNumber,
          madrasahId: madrasaRef.id,
          madrasaNameBangla: formData.nameBangla,
        }),
      });
      if (!adminRes.ok) {
        const errBody = await adminRes.json().catch(() => ({}));
        throw new Error(errBody?.error || t('errors.createFailed'));
      }

      await updateDoc(doc(db, 'madrasas', madrasaRef.id), {
        id: madrasaRef.id,
        updatedAt: serverTimestamp(),
      });
      await fetchMadrasas();

      toast(t('madrasaCreatedSuccess'));
      setFormData(emptyForm);
      setShowCreateForm(false);
      await fetchMadrasas();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      setCreateError(t('errors.createFailed') + ' ' + msg);
    } finally {
      setCreating(false);
    }
  };

  const filtered = madrasas.filter(m => {
    const matchFilter = filter === 'all' || m.status === filter;
    const matchSearch = !searchQuery || m.nameBangla?.includes(searchQuery) || m.name?.includes(searchQuery);
    return matchFilter && matchSearch;
  });

  const counts = {
    all: madrasas.length,
    pending_approval: madrasas.filter(m => m.status === 'pending_approval').length,
    active: madrasas.filter(m => m.status === 'active').length,
    suspended: madrasas.filter(m => m.status === 'suspended').length,
  };

  if (loading) return (
    <DashboardLayout>
      <div className="space-y-3">
        {[...Array(6)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}
      </div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Toast */}
        {toastMsg && (
          <div className="fixed top-4 right-4 z-[100] bg-gray-900 text-white px-5 py-3 rounded-xl shadow-lg text-sm font-medium flex items-center gap-2">
            {toastMsg.type === 'success' && <CheckCircle size={16} className="text-green-400 flex-shrink-0" />}
            {toastMsg.type === 'warning' && <AlertTriangle size={16} className="text-orange-400 flex-shrink-0" />}
            {toastMsg.type === 'danger' && <Trash2 size={16} className="text-red-400 flex-shrink-0" />}
            {toastMsg.text}
          </div>
        )}

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-gray-900">{t('headerTitle')}</h1>
          <span className="bg-blue-100 text-blue-700 text-xs px-2 py-0.5 rounded-full">{madrasas.length}</span>
        </div>
        <button
          onClick={() => setShowCreateForm(true)}
          className="bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] flex items-center gap-2"
        >
          {t('createNew')}
        </button>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-6">
        {/* Filter Tabs */}
        <div className="flex flex-wrap gap-2 mb-4">
          {[
            { key: 'all', label: t('filters.all') },
            { key: 'pending_approval', label: t('filters.pending') },
            { key: 'active', label: t('filters.active') },
            { key: 'suspended', label: t('filters.suspended') },
          ].map(f => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                filter === f.key ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'
              }`}
            >
              {f.label} ({counts[f.key as keyof typeof counts] ?? 0})
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="mb-4">
          <input
            type="text"
            placeholder={t('searchPlaceholder')}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full max-w-md border border-gray-300 rounded-lg px-4 py-2 text-sm"
          />
        </div>

        {/* List */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map(m => (
            <div
              key={m.id}
              className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 cursor-pointer hover:shadow-md transition-shadow"
              onClick={() => setSelectedMadrasa(m)}
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <h3 className="font-semibold text-gray-900">{m.nameBangla || m.name}</h3>
                  <p className="text-xs text-gray-400">{getMadrasaTypeLabel(t, m.madrasaType)} · {getDistrictLabel(t, m.district)}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className={`text-xs px-2 py-1 rounded-full font-medium ${STATUS_COLORS[m.status] || 'bg-gray-100'}`}>
                    {STATUS_LABELS[m.status] || m.status}
                  </span>
                  {m.signupSource === 'admin_created' && (
                    <span className="text-xs bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded">{t('adminCreatedBadge')}</span>
                  )}
                </div>
              </div>
              <div className="text-xs text-gray-500 space-y-0.5">
                <p>📞 {m.phoneNumber}</p>
                <p>✉️ {m.email}</p>
                {m.trialEndDate && (
                  <p className="text-orange-600">
                    {t('trialEndsLabel')} {new Date(
                      typeof m.trialEndDate === 'string' ? m.trialEndDate : (m.trialEndDate as Timestamp).seconds * 1000
                    ).toLocaleDateString('bn-BD')}
                  </p>
                )}
                {m.subscriptionExpiry && m.subscriptionType !== 'trial' && (
                  <p className="text-blue-600">
                    {t('expiryLabel')} {new Date(
                      typeof m.subscriptionExpiry === 'string' ? m.subscriptionExpiry : (m.subscriptionExpiry as Timestamp).seconds * 1000
                    ).toLocaleDateString('bn-BD')}
                  </p>
                )}
              </div>
              {m.status === 'pending_approval' && (
                <button
                  onClick={e => { e.stopPropagation(); approveMadrasa(m.id); }}
                  disabled={processingId === m.id}
                  className="mt-3 w-full bg-[#1B4F72] text-white py-2 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50"
                >
                  {processingId === m.id ? t('approving') : t('approveBtn')}
                </button>
              )}
            </div>
          ))}
        </div>

        {!madrasasLoaded && (
          <div className="space-y-3">
            {[...Array(4)].map((_, i) => <div key={i} className="h-16 skeleton rounded-xl" />)}
          </div>
        )}

        {madrasasLoaded && filtered.length === 0 && (
          <div className="bg-white rounded-xl border border-gray-100">
            <EmptyState icon={Building2} title={t('noResults')} />
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════════════════
          CREATE FORM MODAL — Admin-Created Path (Blueprint §2.1)
          ═══════════════════════════════════════════════════════════ */}
      {showCreateForm && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-center justify-between rounded-t-2xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">{t('createForm.title')}</h2>
                <p className="text-xs text-gray-500">{t('createForm.subtitle')}</p>
              </div>
              <button onClick={() => { setShowCreateForm(false); setCreateError(''); }} className="text-gray-400 hover:text-gray-600 text-2xl leading-none p-2.5 -m-2.5 min-w-11 min-h-11 inline-flex items-center justify-center" aria-label="close">×</button>
            </div>
            <div className="p-6 space-y-5">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-700">
                {t('createForm.infoBanner')}
              </div>

              {createError && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{createError}</div>
              )}

              {/* Step 1 — মাদ্রাসার তথ্য */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-3 pb-1 border-b">{t('createForm.step1Title')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.nameBanglaLabel')}</label>
                    <input type="text" value={formData.nameBangla}
                      onChange={e => setFormData(p => ({ ...p, nameBangla: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                      placeholder={t('createForm.nameBanglaPlaceholder')} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.nameEnglishLabel')}</label>
                    <input type="text" value={formData.name}
                      onChange={e => setFormData(p => ({ ...p, name: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                      placeholder="Al-Islam Madrasa" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.typeLabel')}</label>
                    <select value={formData.madrasaType}
                      onChange={e => setFormData(p => ({ ...p, madrasaType: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                      {['কওমি', 'আলিয়া', 'হাফেজিয়া', 'অন্যান্য'].map(ty => <option key={ty} value={ty}>{getMadrasaTypeLabel(t, ty)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.districtLabel')}</label>
                    <select value={formData.district}
                      onChange={e => setFormData(p => ({ ...p, district: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                      <option value="">{t('createForm.selectDistrict')}</option>
                      {DISTRICTS.map(d => <option key={d} value={d}>{getDistrictLabel(t, d)}</option>)}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.addressLabel')}</label>
                    <input type="text" value={formData.address}
                      onChange={e => setFormData(p => ({ ...p, address: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      placeholder={t('createForm.addressPlaceholder')} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.eiinLabel')}</label>
                    <input type="text" value={formData.eiin}
                      onChange={e => setFormData(p => ({ ...p, eiin: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.approxStudentsLabel')}</label>
                    <input type="number" value={formData.approxStudents}
                      onChange={e => setFormData(p => ({ ...p, approxStudents: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                </div>
              </div>

              {/* Step 2 — Admin তথ্য */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-3 pb-1 border-b">{t('createForm.step2Title')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.adminNameLabel')}</label>
                    <input type="text" value={formData.adminName}
                      onChange={e => setFormData(p => ({ ...p, adminName: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      placeholder={t('createForm.adminNamePlaceholder')} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.phoneLabel')}</label>
                    <input type="tel" value={formData.phoneNumber}
                      onChange={e => setFormData(p => ({ ...p, phoneNumber: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      placeholder="01XXXXXXXXX" maxLength={11} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.emailLabel')}</label>
                    <input type="email" value={formData.email}
                      onChange={e => setFormData(p => ({ ...p, email: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{t('createForm.passwordLabel')}</label>
                    <PasswordInput value={formData.password}
                      onChange={v => setFormData(p => ({ ...p, password: v }))}
                      inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm"
                      placeholder={t('createForm.passwordPlaceholder')} />
                    <p className="text-xs text-gray-500 mt-1">{t('createForm.passwordHint')}</p>
                  </div>
                </div>
                <p className="text-xs text-green-700 mt-2 bg-green-50 border border-green-200 rounded p-2">
                  {t('createForm.autoAccountNote')}
                </p>
              </div>

              {/* Package Selection */}
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-3 pb-1 border-b">{t('createForm.step3Title')}</h3>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { id: 'basic', label: 'Basic', price: t('createForm.packageBasicPrice'), color: 'border-blue-300 bg-blue-50' },
                    { id: 'premium', label: 'Premium', price: t('createForm.packagePremiumPrice'), color: 'border-[#1B4F72] bg-blue-100' },
                  ].map(pkg => (
                    <button
                      key={pkg.id}
                      onClick={() => setFormData(p => ({ ...p, packageId: pkg.id }))}
                      className={`p-4 rounded-xl border-2 text-left transition-all ${
                        formData.packageId === pkg.id ? pkg.color + ' border-opacity-100' : 'border-gray-200 bg-white'
                      }`}
                    >
                      <p className="font-semibold text-gray-900">{pkg.label}</p>
                      <p className="text-xs text-gray-500">{pkg.price}</p>
                      {formData.packageId === pkg.id && <p className="text-xs text-green-600 mt-1">{t('createForm.selected')}</p>}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={createMadrasa}
                  disabled={creating}
                  className="flex-1 bg-[#1B4F72] text-white py-3 rounded-xl font-semibold hover:bg-[#154066] disabled:opacity-50"
                >
                  {creating ? t('createForm.creating') : t('createForm.submit')}
                </button>
                <button
                  onClick={() => { setShowCreateForm(false); setCreateError(''); }}
                  className="flex-1 border border-gray-300 text-gray-700 py-3 rounded-xl hover:bg-gray-50"
                >
                  {tc('cancel')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════
          DETAIL MODAL — with Hard Delete + Grace Period
          ═══════════════════════════════════════════════════════════ */}
      {selectedMadrasa && (
        <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-start justify-between mb-5">
                <div>
                  <h2 className="text-xl font-bold text-gray-900">{selectedMadrasa.nameBangla}</h2>
                  <p className="text-sm text-gray-500">{selectedMadrasa.name}</p>
                </div>
                <button onClick={() => { setSelectedMadrasa(null); setShowHardDelete(false); setShowGrace(false); }}
                  className="text-gray-400 hover:text-gray-600 text-2xl leading-none p-2.5 -m-2.5 min-w-11 min-h-11 inline-flex items-center justify-center" aria-label="close">×</button>
              </div>

              <div className="space-y-3 text-sm text-gray-700">
                <div className="grid grid-cols-2 gap-2">
                  <div><span className="text-gray-400 text-xs">{t('detail.typeLabel')}</span><p>{getMadrasaTypeLabel(t, selectedMadrasa.madrasaType)}</p></div>
                  <div><span className="text-gray-400 text-xs">{t('detail.districtLabel')}</span><p>{getDistrictLabel(t, selectedMadrasa.district)}</p></div>
                  <div><span className="text-gray-400 text-xs">{t('detail.phoneLabel')}</span><p>{selectedMadrasa.phoneNumber}</p></div>
                  <div><span className="text-gray-400 text-xs">{t('detail.emailLabel')}</span><p className="truncate">{selectedMadrasa.email}</p></div>
                  <div><span className="text-gray-400 text-xs">{t('detail.packageLabel')}</span><p className="capitalize">{selectedMadrasa.subscriptionType || '—'}</p></div>
                  <div><span className="text-gray-400 text-xs">{t('detail.statusLabel')}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_COLORS[selectedMadrasa.status]}`}>
                      {STATUS_LABELS[selectedMadrasa.status]}
                    </span>
                  </div>
                  <div><span className="text-gray-400 text-xs">{t('detail.sourceLabel')}</span>
                    <p className="text-xs">{selectedMadrasa.signupSource === 'admin_created' ? t('adminCreatedBadge') : t('selfSignupLabel')}</p>
                  </div>
                </div>

                {selectedMadrasa.address && (
                  <div><span className="text-gray-400 text-xs">{t('detail.addressLabel')}</span><p>{selectedMadrasa.address}</p></div>
                )}

                {selectedMadrasa.trialEndDate && (
                  <div className="bg-orange-50 border border-orange-200 rounded-lg p-3">
                    <p className="text-xs text-orange-700 font-medium">
                      {t('detail.trialEndsFull')} {new Date(
                        typeof selectedMadrasa.trialEndDate === 'string'
                          ? selectedMadrasa.trialEndDate
                          : (selectedMadrasa.trialEndDate as Timestamp).seconds * 1000
                      ).toLocaleDateString('bn-BD')}
                    </p>
                  </div>
                )}

                {selectedMadrasa.subscriptionExpiry && selectedMadrasa.subscriptionType !== 'trial' && (
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                    <p className="text-xs text-blue-700 font-medium">
                      {t('detail.subscriptionExpiryFull')} {new Date(
                        typeof selectedMadrasa.subscriptionExpiry === 'string'
                          ? selectedMadrasa.subscriptionExpiry
                          : (selectedMadrasa.subscriptionExpiry as Timestamp).seconds * 1000
                      ).toLocaleDateString('bn-BD')}
                    </p>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 mt-5">
                {selectedMadrasa.status === 'pending_approval' && (
                  <button
                    onClick={() => approveMadrasa(selectedMadrasa.id)}
                    disabled={processingId === selectedMadrasa.id}
                    className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50"
                  >
                    {t('detail.approve')}
                  </button>
                )}
                {selectedMadrasa.status === 'active' && selectedMadrasa.subscriptionType === 'trial' && (
                  <>
                    <button
                      onClick={() => activatePaid(selectedMadrasa.id, 'basic')}
                      disabled={processingId === selectedMadrasa.id}
                      className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50 text-sm"
                    >
                      {t('detail.basicActivate')}
                    </button>
                    <button
                      onClick={() => activatePaid(selectedMadrasa.id, 'premium')}
                      disabled={processingId === selectedMadrasa.id}
                      className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50 text-sm"
                    >
                      {t('detail.premiumActivate')}
                    </button>
                  </>
                )}
                {selectedMadrasa.status === 'active' && (
                  <button
                    onClick={() => suspendMadrasa(selectedMadrasa.id)}
                    disabled={processingId === selectedMadrasa.id}
                    className="flex-1 bg-orange-500 text-white py-2 rounded-lg font-medium hover:bg-orange-600 disabled:opacity-50 text-sm"
                  >
                    {t('detail.suspend')}
                  </button>
                )}
                {selectedMadrasa.status === 'suspended' && (
                  <button
                    onClick={() => reactivateMadrasa(selectedMadrasa.id)}
                    disabled={processingId === selectedMadrasa.id}
                    className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50 text-sm"
                  >
                    {t('detail.reactivate')}
                  </button>
                )}
              </div>

              {/* Grace Period — Blueprint §8.8 */}
              <div className="mt-3">
                {!showGrace ? (
                  <button
                    onClick={() => setShowGrace(true)}
                    className="w-full border border-blue-300 text-blue-700 py-2 rounded-lg text-sm hover:bg-blue-50"
                  >
                    {t('detail.gracePeriodBtn')}
                  </button>
                ) : (
                  <div className="border border-blue-200 rounded-lg p-4 bg-blue-50">
                    <p className="text-sm font-medium text-blue-800 mb-3">{t('detail.gracePeriodQuestion')}</p>
                    <div className="flex gap-2 mb-3">
                      {[7, 15, 30].map(d => (
                        <button key={d}
                          onClick={() => setGraceDays(d)}
                          className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${
                            graceDays === d ? 'bg-[#1B4F72] text-white border-[#1B4F72]' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          {d} {t('detail.daysUnit')}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => addGracePeriod(selectedMadrasa.id, graceDays)}
                        disabled={processingId === selectedMadrasa.id}
                        className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50"
                      >
                        {processingId === selectedMadrasa.id ? t('detail.adding') : `${graceDays} ${t('detail.daysUnit')} ${t('detail.addDays')}`}
                      </button>
                      <button onClick={() => setShowGrace(false)} className="flex-1 border border-gray-300 text-gray-700 py-2 rounded-lg text-sm hover:bg-gray-50">
                        {tc('cancel')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Hard Delete — Super Admin only — Blueprint R02 */}
              {hasRole('super_admin') && (
                <div className="mt-3 border-t pt-3">
                  {!showHardDelete ? (
                    <button
                      onClick={() => setShowHardDelete(true)}
                      className="w-full flex items-center justify-center gap-1.5 border border-red-300 text-red-600 py-2 rounded-lg text-sm hover:bg-red-50"
                    >
                      <Trash2 size={14} /> {t('detail.hardDeleteBtn')}
                    </button>
                  ) : (
                    <div className="border border-red-300 rounded-lg p-4 bg-red-50">
                      <p className="text-sm font-bold text-red-800 mb-1 flex items-center gap-1.5">
                        <AlertTriangle size={14} /> {t('detail.hardDeleteWarningTitle')}
                      </p>
                      <p className="text-xs text-red-700 mb-3">
                        {t('detail.hardDeleteWarningBody')}
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => hardDeleteMadrasa(selectedMadrasa.id, selectedMadrasa.nameBangla)}
                          disabled={processingId === selectedMadrasa.id}
                          className="flex-1 bg-red-600 text-white py-2 rounded-lg text-sm font-bold hover:bg-red-700 disabled:opacity-50"
                        >
                          {processingId === selectedMadrasa.id ? t('detail.deleting') : t('detail.confirmHardDelete')}
                        </button>
                        <button onClick={() => setShowHardDelete(false)} className="flex-1 border border-gray-300 text-gray-700 py-2 rounded-lg text-sm hover:bg-gray-50">
                          {tc('cancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <button onClick={() => { setSelectedMadrasa(null); setShowHardDelete(false); setShowGrace(false); }}
                className="w-full mt-3 border border-gray-300 text-gray-700 py-2 rounded-lg hover:bg-gray-50 text-sm">
                {t('detail.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  </DashboardLayout>
  );
}

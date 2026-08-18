'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  doc, getDoc, setDoc, serverTimestamp,
  collection, query, where, getDocs, addDoc, updateDoc,
} from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PasswordInput } from '@/components/ui/PasswordInput';
import {
  Building2, GraduationCap, Phone, CheckCircle, AlertCircle, Save,
  Users, BookOpen, Layers, Clock, Plus, Trash2, Edit2, X,
  UserPlus, Wallet, ShoppingCart,
} from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────
interface MadrasaSettings {
  name: string; nameBangla: string; address: string; district: string;
  phoneNumber: string; email: string; eiin?: string; establishedYear?: string;
  madrasaType?: string; principalName?: string;
  attendanceThreshold: number; libraryFineRate: number;
  academicYear: string; timezone: string;
  generalBazaarCategories?: string[];
}

interface AcademicYear { id: string; year: string; label: string; status: 'active' | 'archived'; startDate: string; endDate: string; }
interface ClassItem    { id: string; name: string; nameBn: string; order: number; }
interface SectionItem  { id: string; name: string; classId: string; }
interface SubjectItem  { id: string; name: string; nameBn: string; classId: string; }
interface ShiftItem    { id: string; name: string; startTime: string; endTime: string; }
interface UserItem     { id: string; name: string; email: string; role: string; phone?: string; status: string; }
interface FeeStructureItem {
  id: string; classId: string; feeType: string; feeTypeLabel: string;
  amount: number; frequency: 'monthly' | 'yearly' | 'one_time'; academicYearId?: string;
}

// ── Constants ──────────────────────────────────────────────────────────────
// canonical stored value বাংলা থাকে (বিদ্যমান Firestore data-র সাথে সামঞ্জস্য রক্ষায়);
// display label ভাষা অনুযায়ী নিচের helper function দিয়ে resolve হয়।
const MADRASA_TYPE_KEYS: [string, string][] = [
  ['qawmi','কওমি'], ['aliya','আলিয়া'], ['hafezia','হাফেজিয়া'], ['nurani','নূরানি'],
  ['ebtedayi','ইবতেদায়ি'], ['dakhil','দাখিল'], ['alim','আলিম'], ['fazil','ফাজিল'],
  ['kamil','কামিল'], ['other','অন্যান্য'],
];
const MADRASA_TYPES = MADRASA_TYPE_KEYS.map(([, bn]) => bn);
function getSettingsMadrasaTypeLabel(t: (k: string) => string, bnType: string): string {
  const entry = MADRASA_TYPE_KEYS.find(([, name]) => name === bnType);
  return entry ? t(`madrasaTypes.${entry[0]}`) : bnType;
}

// UsersTab-এ ভূমিকার তালিকার জন্য শুধু id প্রয়োজন — display label 'roles' namespace (troles) থেকে আসে
const ALLOWED_ROLES = [
  'principal', 'teacher', 'accountant', 'auditor', 'hostel_manager', 'library_manager', 'parent', 'student', 'donor',
];

const EMPTY_SETTINGS: MadrasaSettings = {
  name: '', nameBangla: '', address: '', district: '', phoneNumber: '', email: '',
  eiin: '', establishedYear: '', madrasaType: '', principalName: '',
  attendanceThreshold: 75, libraryFineRate: 2,
  academicYear: new Date().getFullYear().toString(), timezone: 'Asia/Dhaka',
  generalBazaarCategories: [],
};

// ⚠️ label ফিল্ড এখানে অপরিবর্তিত (বাংলা) থাকবে — এটাই fee_structures document-এর
// feeTypeLabel field-এ Firestore-এ সরাসরি সংরক্ষিত হয় (নিচে handleAdd দেখুন), অন্য পেজ
// (Fee Collection, Reports) এই stored value read করে। Dropdown-এ UI display-র জন্য
// getFeeTypeUiLabel() ব্যবহার করা হয় — stored data অপরিবর্তিত থাকে।
const FEE_TYPES: Array<{ value: string; label: string }> = [
  { value: 'admission', label: 'ভর্তি ফি' },
  { value: 'monthly',   label: 'মাসিক বেতন' },
  { value: 'exam',      label: 'পরীক্ষার ফি' },
  { value: 'boarding',  label: 'হোস্টেল/আবাসিক ফি' },
  { value: 'session',   label: 'সেশন ফি' },
  { value: 'other',     label: 'অন্যান্য' },
];
function getFeeTypeUiLabel(t: (k: string) => string, value: string): string {
  return t(`feeTypesUi.${value}`);
}

const TAB_ICONS: Record<string, typeof Building2> = {
  general: Building2, academic: GraduationCap, classes: Layers,
  subjects: BookOpen, shifts: Clock, fees: Wallet, users: Users,
};
const TAB_IDS = ['general', 'academic', 'classes', 'subjects', 'shifts', 'fees', 'users'];

// ── Shared input style ─────────────────────────────────────────────────────
const inp = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]';

// ══════════════════════════════════════════════════════════════════════════
function SettingsPageInner() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('settings');
  // Onboarding Checklist থেকে ?tab=academic / ?tab=classes ইত্যাদি দিয়ে সরাসরি লিংক করার জন্য —
  // lazy initializer দিয়ে প্রথম render-এই পড়া হয়
  const [activeTab, setActiveTab] = useState(() => {
    const tabParam = searchParams.get('tab');
    return (tabParam && TAB_IDS.includes(tabParam)) ? tabParam : 'general';
  });
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [userData, loading, hasRole, router]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const showNotice = (type: 'success' | 'error', text: string) => setNotice({ type, text });
  const mid = userData?.madrasahId || '';

  if (loading) return (
    <DashboardLayout>
      <div className="flex items-center justify-center h-64">
        <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
      </div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="max-w-4xl space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('pageTitle')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('pageSubtitle')}</p>
        </div>

        {notice && (
          <div className={`flex items-center gap-2 px-4 py-3 rounded-lg text-sm ${
            notice.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
          }`}>
            {notice.type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
            {notice.text}
          </div>
        )}

        {/* Tab Bar */}
        <div className="flex gap-1 bg-gray-100 p-1 rounded-xl overflow-x-auto">
          {TAB_IDS.map(tabId => {
            const Icon = TAB_ICONS[tabId];
            return (
              <button key={tabId} onClick={() => setActiveTab(tabId)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === tabId ? 'bg-white text-[#1B4F72] shadow-sm' : 'text-gray-600 hover:text-gray-800'
                }`}>
                <Icon size={15} />{t(`tabs.${tabId}`)}
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        {activeTab === 'general'  && <GeneralTab   mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'academic' && <AcademicTab  mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'classes'  && <ClassesTab   mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'subjects' && <SubjectsTab  mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'shifts'   && <ShiftsTab    mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'fees'     && <FeesTab      mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
        {activeTab === 'users'    && <UsersTab     mid={mid} uid={userData?.id || ''} showNotice={showNotice} />}
      </div>
    </DashboardLayout>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 1 — General Settings
// ══════════════════════════════════════════════════════════════════════════
// Module scope-এ hoist করা — GeneralTab-এর render body-র ভেতরে define করলে
// প্রতি render-এ নতুন component তৈরি হতো (react-hooks/static-components)
function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div><label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>{children}</div>
  );
}

function GeneralTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [settings, setSettings] = useState<MadrasaSettings>(EMPTY_SETTINGS);
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(true);
  const [newBazaarCategory, setNewBazaarCategory] = useState('');

  useEffect(() => {
    if (!mid) return;
    (async () => {
      try {
        // ⚠️ CRITICAL FIX: library.tsx/certificates/[id].tsx/hostel.tsx সবাই T06 'settings'
        // (fixed doc ID = madrasahId) থেকে পড়ে — এই ফর্ম আগে শুধু T03 'madrasas' read/write
        // করতো, ফলে Admin-configured নাম/attendance-threshold/library-fine-rate কখনো
        // প্রকৃত consumer পেজে পৌঁছাতো না (certificates-এ ভুল প্রতিষ্ঠানের নাম দেখানোর সহ)।
        const [madrasaSnap, settingsSnap] = await Promise.all([
          getDoc(doc(db, COLLECTIONS.MADRASAS, mid)),
          getDoc(doc(db, COLLECTIONS.SETTINGS, mid)),
        ]);
        let merged = { ...EMPTY_SETTINGS };
        if (madrasaSnap.exists()) merged = { ...merged, ...madrasaSnap.data() };
        // T06 settings-এর মান অগ্রাধিকার পাবে — এটাই আসল consumer পেজগুলোর read করা উৎস
        if (settingsSnap.exists()) {
          const s = settingsSnap.data();
          merged = {
            ...merged, ...s,
            // পুরনো Cloud Function onboarding-এ ভুল field নাম লেখা হয়েছিল (libraryFinePerDay) —
            // libraryFineRate না থাকলে সেটা থেকে fallback নাও
            libraryFineRate: s.libraryFineRate ?? s.libraryFinePerDay ?? merged.libraryFineRate,
          };
        }
        setSettings(merged);
      } catch { /* ignore */ } finally { setFetching(false); }
    })();
  }, [mid]);

  const handleSave = async () => {
    if (!mid) return;
    try {
      const payload = { ...settings, updatedAt: serverTimestamp(), updatedBy: uid };
      await Promise.all([
        setDoc(doc(db, COLLECTIONS.MADRASAS, mid), payload, { merge: true }),
        setDoc(doc(db, COLLECTIONS.SETTINGS, mid), { ...payload, madrasahId: mid }, { merge: true }),
      ]);
      showNotice('success', t('general.savedSuccess'));
    } catch { showNotice('error', t('errorSaveFailed')); } finally { setSaving(false); }
  };

  if (fetching) return <div className="h-32 flex items-center justify-center"><div className="w-8 h-8 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin"/></div>;

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <Building2 size={18} className="text-[#1B4F72]" /> {t('general.heading')}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <F label={t('madrasaName')}><input value={settings.nameBangla} onChange={e => setSettings(p => ({...p, nameBangla: e.target.value}))} className={inp} /></F>
          <F label={t('madrasaNameEn')}><input value={settings.name} onChange={e => setSettings(p => ({...p, name: e.target.value}))} className={inp} /></F>
          <F label={t('general.type')}>
            <select value={settings.madrasaType||''} onChange={e => setSettings(p => ({...p, madrasaType: e.target.value}))} className={inp}>
              <option value="">{t('selectPlaceholder')}</option>
              {MADRASA_TYPES.map(mt => <option key={mt} value={mt}>{getSettingsMadrasaTypeLabel(t, mt)}</option>)}
            </select>
          </F>
          <F label={t('eiin')}><input value={settings.eiin||''} onChange={e => setSettings(p => ({...p, eiin: e.target.value}))} className={inp} placeholder="EIIN" /></F>
          <F label={t('general.establishedYear')}><input value={settings.establishedYear||''} onChange={e => setSettings(p => ({...p, establishedYear: e.target.value}))} className={inp} placeholder={t('general.establishedYearPlaceholder')} /></F>
          <F label={t('general.principalName')}><input value={settings.principalName||''} onChange={e => setSettings(p => ({...p, principalName: e.target.value}))} className={inp} /></F>
          <F label={t('general.district')}><input value={settings.district||''} onChange={e => setSettings(p => ({...p, district: e.target.value}))} className={inp} /></F>
          <F label={t('general.fullAddress')}><input value={settings.address} onChange={e => setSettings(p => ({...p, address: e.target.value}))} className={inp} /></F>
          <F label={t('general.mobile')}><input value={settings.phoneNumber} onChange={e => setSettings(p => ({...p, phoneNumber: e.target.value}))} className={inp} placeholder="01XXXXXXXXX" /></F>
          <F label={t('general.email')}><input type="email" value={settings.email} onChange={e => setSettings(p => ({...p, email: e.target.value}))} className={inp} /></F>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <GraduationCap size={18} className="text-[#1B4F72]" /> {t('general.academicHeading')}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <F label={t('general.attendanceThresholdLabel')}><input type="number" min={0} max={100} value={settings.attendanceThreshold} onChange={e => setSettings(p => ({...p, attendanceThreshold: Number(e.target.value)}))} className={inp} /></F>
          <F label={t('general.libraryFineRateLabel')}><input type="number" min={0} value={settings.libraryFineRate} onChange={e => setSettings(p => ({...p, libraryFineRate: Number(e.target.value)}))} className={inp} /></F>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4 flex items-center gap-2">
          <ShoppingCart size={18} className="text-[#1B4F72]" /> {t('general.bazaarCategoriesHeading')}
        </h2>
        <p className="text-xs text-gray-500 mb-3">{t('general.bazaarCategoriesHint')}</p>
        <div className="flex gap-2 mb-3">
          <input
            className={inp}
            placeholder={t('general.newCategoryPlaceholder')}
            value={newBazaarCategory}
            onChange={e => setNewBazaarCategory(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && newBazaarCategory.trim()) {
                e.preventDefault();
                setSettings(p => ({ ...p, generalBazaarCategories: [...(p.generalBazaarCategories || []), newBazaarCategory.trim()] }));
                setNewBazaarCategory('');
              }
            }}
          />
          <button
            type="button"
            onClick={() => {
              if (!newBazaarCategory.trim()) return;
              setSettings(p => ({ ...p, generalBazaarCategories: [...(p.generalBazaarCategories || []), newBazaarCategory.trim()] }));
              setNewBazaarCategory('');
            }}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154066] whitespace-nowrap"
          >
            {tc('add')}
          </button>
        </div>
        {(settings.generalBazaarCategories || []).length === 0 ? (
          <p className="text-xs text-gray-400">{t('general.noBazaarCategoriesHint')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {(settings.generalBazaarCategories || []).map((cat, idx) => (
              <span key={idx} className="inline-flex items-center gap-1.5 bg-gray-100 text-gray-700 text-xs font-medium px-3 py-1.5 rounded-full">
                {cat}
                <button
                  type="button"
                  onClick={() => setSettings(p => ({ ...p, generalBazaarCategories: (p.generalBazaarCategories || []).filter((_, i) => i !== idx) }))}
                  aria-label={tc('delete')}
                  className="text-gray-400 hover:text-red-500 p-2 -m-2"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="bg-blue-50 border border-blue-100 rounded-xl p-5">
        <h3 className="text-sm font-semibold text-[#1B4F72] mb-3 flex items-center gap-2"><Phone size={15} /> {t('general.supportHeading')}</h3>
        <div className="flex flex-wrap gap-4">
          <a href="tel:+8801752564338" className="text-sm text-[#1B4F72] font-medium hover:underline">01752-564338</a>
          <a href="https://wa.me/8801752564338" target="_blank" rel="noopener noreferrer" className="text-sm text-[#1B4F72] font-medium hover:underline">WhatsApp</a>
        </div>
      </div>

      <div className="flex justify-end pb-6">
        <button onClick={handleSave} disabled={saving} className="flex items-center gap-2 px-8 py-3 bg-[#1B4F72] text-white font-semibold rounded-xl hover:bg-[#154066] disabled:opacity-50 shadow-sm transition-colors">
          <Save size={16} />{saving ? tc('saving') : t('general.saveButton')}
        </button>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 2 — Academic Years (T07)
// ══════════════════════════════════════════════════════════════════════════
function AcademicTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ year: '', label: '', startDate: '', endDate: '' });
  const [saving, setSaving] = useState(true);

  const fetchAcademicYears = useCallback(async () => {
    if (!mid) return;
    try {
      const q = query(collection(db, COLLECTIONS.ACADEMIC_YEARS), where('madrasahId', '==', mid), where('status', 'in', ['active', 'archived']));
      const snap = await getDocs(q);
      setYears(snap.docs.map(d => ({ id: d.id, ...d.data() } as AcademicYear)).sort((a,b) => b.year.localeCompare(a.year)));
    } finally {
      setLoading(false);
    }
  }, [mid]);

  useEffect(() => { fetchAcademicYears().catch(e => console.error(e)); }, [fetchAcademicYears]);

  const handleAdd = async () => {
    if (!form.year || !form.label) { showNotice('error', t('academic.errorYearLabelRequired')); return; }
    try {
      // Check if already an active year exists
      const active = years.find(y => y.status === 'active');
      await addDoc(collection(db, COLLECTIONS.ACADEMIC_YEARS), {
        madrasahId: mid, year: form.year, label: form.label,
        startDate: form.startDate, endDate: form.endDate,
        status: active ? 'archived' : 'active', // Blueprint R07: একটিই active
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        createdBy: uid, updatedBy: uid,
      });
      showNotice('success', t('academic.successAdded'));
      setForm({ year: '', label: '', startDate: '', endDate: '' });
      await fetchAcademicYears();
    } catch { showNotice('error', t('errorAddFailed')); } finally { setSaving(false); }
  };

  const setActive = async (id: string) => {
    // Blueprint R07: একটি মাদ্রাসায় সবসময় একটিই active year
    try {
      for (const y of years) {
        await updateDoc(doc(db, COLLECTIONS.ACADEMIC_YEARS, y.id), {
          status: y.id === id ? 'active' : 'archived', updatedAt: serverTimestamp(), updatedBy: uid,
        });
      }
      showNotice('success', t('academic.successActiveChanged'));
      await fetchAcademicYears();
    } catch { showNotice('error', t('errorUpdateFailed')); }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('academic.addHeading')}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('academic.yearLabel')}</label>
            <input value={form.year} onChange={e => setForm(p => ({...p, year: e.target.value}))} className={inp} placeholder={t('academic.yearPlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('academic.labelLabel')}</label>
            <input value={form.label} onChange={e => setForm(p => ({...p, label: e.target.value}))} className={inp} placeholder={t('academic.labelPlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('academic.startDate')}</label>
            <input type="date" value={form.startDate} onChange={e => setForm(p => ({...p, startDate: e.target.value}))} className={inp} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('academic.endDate')}</label>
            <input type="date" value={form.endDate} onChange={e => setForm(p => ({...p, endDate: e.target.value}))} className={inp} />
          </div>
        </div>
        <button onClick={handleAdd} disabled={saving} className="mt-4 flex items-center gap-2 px-5 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
          <Plus size={15} />{saving ? t('addingInProgress') : t('academic.addButton')}
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('academic.listHeading')}</h2>
        {loading ? <p className="text-sm text-gray-400">{tc('loading')}</p> : years.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center">{t('academic.noYears')}</p>
        ) : (
          <div className="space-y-2">
            {years.map(y => (
              <div key={y.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div>
                  <span className="font-medium text-gray-900 text-sm">{y.label}</span>
                  <span className="text-xs text-gray-500 ml-2">({y.year})</span>
                  {y.startDate && <span className="text-xs text-gray-400 ml-2">{y.startDate} → {y.endDate}</span>}
                </div>
                <div className="flex items-center gap-2">
                  {y.status === 'active' ? (
                    <span className="px-2 py-0.5 bg-green-100 text-green-700 text-xs rounded-full font-medium">{t('academic.activeBadge')}</span>
                  ) : (
                    <button onClick={() => setActive(y.id)} className="px-2 py-0.5 bg-gray-200 text-gray-600 text-xs rounded-full hover:bg-[#1B4F72] hover:text-white transition-colors">
                      {t('academic.setActiveButton')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 3 — Classes & Sections (T08, T09)
// ══════════════════════════════════════════════════════════════════════════
function ClassesTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [classes, setClasses]   = useState<ClassItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [loading, setLoading]   = useState(true);
  const [cForm, setCForm] = useState({ name: '', nameBn: '', order: '' });
  const [sForm, setSForm] = useState({ name: '', classId: '' });
  const [saving, setSaving] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'class' | 'section'; item: ClassItem | SectionItem } | null>(null);
  const [deleting, setDeleting] = useState(true);

  const fetchClasses = useCallback(async () => {
    if (!mid) return;
    try {
      const [cSnap, sSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.CLASSES),  where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.SECTIONS), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);
      setClasses(cSnap.docs.map(d => ({ id: d.id, ...d.data() } as ClassItem)).sort((a,b) => (a.order||0)-(b.order||0)));
      setSections(sSnap.docs.map(d => ({ id: d.id, ...d.data() } as SectionItem)));
    } finally {
      setLoading(false);
    }
  }, [mid]);

  useEffect(() => { fetchClasses().catch(e => console.error(e)); }, [fetchClasses]);

  const addClass = async () => {
    if (!cForm.name) { showNotice('error', t('classes.errorClassNameRequired')); return; }
    try {
      await addDoc(collection(db, COLLECTIONS.CLASSES), {
        madrasahId: mid, name: cForm.name, nameBn: cForm.nameBn || cForm.name,
        order: cForm.order ? parseInt(cForm.order) : classes.length + 1,
        status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid, updatedBy: uid,
      });
      showNotice('success', t('classes.successClassAdded'));
      setCForm({ name: '', nameBn: '', order: '' });
      await fetchClasses();
    } catch { showNotice('error', t('errorAddFailed')); } finally { setSaving(false); }
  };

  const addSection = async () => {
    if (!sForm.name || !sForm.classId) { showNotice('error', t('classes.errorSectionRequired')); return; }
    try {
      await addDoc(collection(db, COLLECTIONS.SECTIONS), {
        madrasahId: mid, name: sForm.name, classId: sForm.classId,
        status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid, updatedBy: uid,
      });
      showNotice('success', t('classes.successSectionAdded'));
      setSForm({ name: '', classId: '' });
      await fetchClasses();
    } catch { showNotice('error', t('errorAddFailed')); } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === 'class') {
        await updateDoc(doc(db, COLLECTIONS.CLASSES, deleteTarget.item.id), { status: 'deleted', updatedAt: serverTimestamp(), updatedBy: uid });
        showNotice('success', t('classes.successClassDeleted'));
      } else {
        await updateDoc(doc(db, COLLECTIONS.SECTIONS, deleteTarget.item.id), { status: 'deleted', updatedAt: serverTimestamp(), updatedBy: uid });
        showNotice('success', t('classes.successSectionDeleted'));
      }
      setDeleteTarget(null);
      await fetchClasses();
    } catch { showNotice('error', t('errorDeleteFailed')); }
    finally { setDeleting(false); }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
      {/* Classes */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('classes.classesHeading')}</h2>
        <div className="space-y-2 mb-4">
          <input value={cForm.name} onChange={e => setCForm(p => ({...p, name: e.target.value}))} className={inp} placeholder={t('classes.namePlaceholderEn')} />
          <input value={cForm.nameBn} onChange={e => setCForm(p => ({...p, nameBn: e.target.value}))} className={inp} placeholder={t('classes.namePlaceholderBn')} />
          <input type="number" value={cForm.order} onChange={e => setCForm(p => ({...p, order: e.target.value}))} className={inp} placeholder={t('classes.orderPlaceholder')} />
          <button onClick={addClass} disabled={saving} className="w-full flex items-center justify-center gap-2 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
            <Plus size={14} /> {t('classes.addClassButton')}
          </button>
        </div>
        {loading ? <p className="text-xs text-gray-400">{tc('loading')}</p> : classes.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-3">{t('classes.noClasses')}</p>
        ) : (
          <div className="space-y-1.5">
            {classes.map(c => (
              <div key={c.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                <div>
                  <span className="text-sm font-medium text-gray-800">{c.nameBn || c.name}</span>
                  <span className="text-xs text-gray-400 ml-1">({c.name})</span>
                </div>
                <button onClick={() => setDeleteTarget({ kind: 'class', item: c })} className="text-gray-400 hover:text-red-500 transition-colors p-2.5 -m-2.5" aria-label={tc('delete')}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sections */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('classes.sectionsHeading')}</h2>
        <div className="space-y-2 mb-4">
          <select value={sForm.classId} onChange={e => setSForm(p => ({...p, classId: e.target.value}))} className={inp}>
            <option value="">{t('classes.selectClassPlaceholder')}</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.nameBn || c.name}</option>)}
          </select>
          <input value={sForm.name} onChange={e => setSForm(p => ({...p, name: e.target.value}))} className={inp} placeholder={t('classes.sectionNamePlaceholder')} />
          <button onClick={addSection} disabled={saving} className="w-full flex items-center justify-center gap-2 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
            <Plus size={14} /> {t('classes.addSectionButton')}
          </button>
        </div>
        {loading ? <p className="text-xs text-gray-400">{tc('loading')}</p> : sections.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-3">{t('classes.noSections')}</p>
        ) : (
          <div className="space-y-1.5">
            {sections.map(s => {
              const cls = classes.find(c => c.id === s.classId);
              return (
                <div key={s.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                  <div>
                    <span className="text-sm font-medium text-gray-800">{s.name}</span>
                    <span className="text-xs text-gray-400 ml-1">({cls?.nameBn || cls?.name || '?'})</span>
                  </div>
                  <button onClick={() => setDeleteTarget({ kind: 'section', item: s })} className="text-gray-400 hover:text-red-500 transition-colors p-2.5 -m-2.5" aria-label={tc('delete')}>
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={tc('confirmDelete')}
        message={
          deleteTarget?.kind === 'class'
            ? t('classes.deleteClassConfirmMessage', { name: (deleteTarget.item as ClassItem).nameBn || deleteTarget.item.name })
            : t('classes.deleteSectionConfirmMessage', { name: deleteTarget?.item.name || '' })
        }
        confirmLabel={deleting ? tc('deleting') : tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB — Fee Structure (T39, M11, R22) — Class-ভিত্তিক Fee, Hardcode নিষিদ্ধ
// ══════════════════════════════════════════════════════════════════════════
function FeesTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [structures, setStructures] = useState<FeeStructureItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterClass, setFilterClass] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<FeeStructureItem | null>(null);
  const [deleting, setDeleting] = useState(true);

  const emptyForm = { classId: '', feeType: 'monthly', amount: '', frequency: 'monthly' as 'monthly' | 'yearly' | 'one_time', academicYearId: '' };
  const [form, setForm] = useState(emptyForm);

  const fetchAll = useCallback(async () => {
    if (!mid) return;
    try {
      const [fSnap, cSnap, ySnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.FEE_STRUCTURES), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.CLASSES), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.ACADEMIC_YEARS), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);
      setStructures(fSnap.docs.map(d => ({ id: d.id, ...d.data() } as FeeStructureItem)));
      setClasses(cSnap.docs.map(d => ({ id: d.id, ...d.data() } as ClassItem)).sort((a,b) => (a.order||0)-(b.order||0)));
      setYears(ySnap.docs.map(d => ({ id: d.id, ...d.data() } as AcademicYear)));
    } finally { setLoading(false); }
  }, [mid]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => { setForm(emptyForm); setEditingId(null); };

  const handleSave = async () => {
    if (!form.classId) { showNotice('error', t('fees.errorClassRequired')); return; }
    const amount = parseFloat(form.amount);
    if (!amount || amount <= 0) { showNotice('error', t('fees.errorAmountInvalid')); return; }
    try {
      const feeTypeLabel = FEE_TYPES.find(f => f.value === form.feeType)?.label || form.feeType;
      const activeYear = years.find(y => y.status === 'active');
      const payload = {
        madrasahId: mid,
        classId: form.classId,
        feeType: form.feeType,
        feeTypeLabel,
        amount,
        frequency: form.frequency,
        academicYearId: form.academicYearId || activeYear?.id || '',
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      };
      if (editingId) {
        await updateDoc(doc(db, COLLECTIONS.FEE_STRUCTURES, editingId), payload);
        showNotice('success', t('fees.successUpdated'));
      } else {
        await addDoc(collection(db, COLLECTIONS.FEE_STRUCTURES), {
          ...payload, status: 'active', createdAt: serverTimestamp(), createdBy: uid,
        });
        showNotice('success', t('fees.successAdded'));
      }
      resetForm();
      await fetchAll();
    } catch { showNotice('error', t('errorSaveFailed')); } finally { setSaving(false); }
  };

  const handleEdit = (f: FeeStructureItem) => {
    setForm({
      classId: f.classId, feeType: f.feeType, amount: String(f.amount || ''),
      frequency: f.frequency || 'monthly', academicYearId: f.academicYearId || '',
    });
    setEditingId(f.id);
  };

  // Soft Delete — Blueprint R02 + v1.1 §6.3 বাধ্যতামূলক Confirmation
  const handleDelete = async () => {
    if (!deleteTarget?.id) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.FEE_STRUCTURES, deleteTarget.id), { status: 'deleted', updatedAt: serverTimestamp(), updatedBy: uid });
      showNotice('success', t('fees.successDeleted'));
      setDeleteTarget(null);
      await fetchAll();
    } catch { showNotice('error', t('errorDeleteFailed')); } finally { setDeleting(false); }
  };

  const filtered = filterClass ? structures.filter(f => f.classId === filterClass) : structures;
  const classLabel = (id: string) => { const c = classes.find(x => x.id === id); return c?.nameBn || c?.name || id; };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
        <h2 className="text-base font-semibold text-gray-900 mb-1">{editingId ? t('fees.editHeading') : t('fees.addHeading')}</h2>
        <p className="text-xs text-gray-400 mb-4">{t('fees.blueprintNote')}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('fees.classLabel')}</label>
            <select value={form.classId} onChange={e => setForm(p => ({ ...p, classId: e.target.value }))} className={inp}>
              <option value="">{t('classes.selectClassPlaceholder')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBn || c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('fees.feeTypeLabel')}</label>
            <select value={form.feeType} onChange={e => setForm(p => ({ ...p, feeType: e.target.value }))} className={inp}>
              {FEE_TYPES.map(ft => <option key={ft.value} value={ft.value}>{getFeeTypeUiLabel(t, ft.value)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('fees.amountLabel')}</label>
            <input type="number" min="1" value={form.amount} onChange={e => setForm(p => ({ ...p, amount: e.target.value }))} className={inp} placeholder={t('fees.amountPlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('fees.frequencyLabel')}</label>
            <select value={form.frequency} onChange={e => setForm(p => ({ ...p, frequency: e.target.value as 'monthly' }))} className={inp}>
              <option value="monthly">{t('fees.frequencyMonthly')}</option>
              <option value="yearly">{t('fees.frequencyYearly')}</option>
              <option value="one_time">{t('fees.frequencyOneTime')}</option>
            </select>
          </div>
          {years.length > 0 && (
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('fees.academicYearOptionalLabel')}</label>
              <select value={form.academicYearId} onChange={e => setForm(p => ({ ...p, academicYearId: e.target.value }))} className={inp}>
                <option value="">{t('fees.activeYearDefaultOption')}</option>
                {years.map(y => <option key={y.id} value={y.id}>{y.label || y.year}</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="flex gap-2 mt-4">
          {editingId && (
            <button onClick={resetForm} className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50">{tc('cancel')}</button>
          )}
          <button onClick={handleSave} disabled={saving} className="flex-1 flex items-center justify-center gap-2 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
            <Plus size={14} /> {saving ? tc('saving') : editingId ? tc('update') : t('fees.addButton')}
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-base font-semibold text-gray-900">{t('fees.listHeading', { count: filtered.length })}</h2>
          {classes.length > 0 && (
            <select value={filterClass} onChange={e => setFilterClass(e.target.value)} className="text-xs border border-gray-300 rounded-lg px-2 py-1.5">
              <option value="">{t('fees.allClassesFilter')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBn || c.name}</option>)}
            </select>
          )}
        </div>
        {loading ? (
          <p className="text-xs text-gray-400 text-center py-6">{tc('loading')}</p>
        ) : filtered.length === 0 ? (
          <div className="text-center py-10">
            <Wallet size={28} className="mx-auto text-gray-300 mb-2" />
            <p className="text-sm text-gray-400">{t('fees.noStructures')}</p>
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b border-gray-100">
                  <th className="px-4 py-2 text-left sticky left-0 z-10 bg-gray-50">{t('fees.colClass')}</th>
                  <th className="px-4 py-2 text-left">{t('fees.colFeeType')}</th>
                  <th className="px-4 py-2 text-left hidden sm:table-cell">{t('fees.colFrequency')}</th>
                  <th className="px-4 py-2 text-right">{t('fees.colAmount')}</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.map(f => (
                  <tr key={f.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-2.5 font-medium text-gray-800 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{classLabel(f.classId)}</td>
                    <td className="px-4 py-2.5 text-gray-700">{f.feeType ? getFeeTypeUiLabel(t, f.feeType) : (f.feeTypeLabel || f.feeType)}</td>
                    <td className="px-4 py-2.5 text-gray-500 hidden sm:table-cell">
                      {f.frequency === 'monthly' ? t('fees.frequencyMonthly') : f.frequency === 'yearly' ? t('fees.frequencyYearly') : t('fees.frequencyOneTime')}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-gray-900">৳{(f.amount || 0).toLocaleString()}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1 justify-end">
                        <button onClick={() => handleEdit(f)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-green-600" title={tc('edit')} aria-label={tc('edit')}><Edit2 size={14} /></button>
                        <button onClick={() => setDeleteTarget(f)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-red-500" title={tc('delete')} aria-label={tc('delete')}><Trash2 size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={tc('confirmDelete')}
        message={t('fees.deleteConfirmMessage', { class: deleteTarget ? classLabel(deleteTarget.classId) : '', type: deleteTarget?.feeType ? getFeeTypeUiLabel(t, deleteTarget.feeType) : (deleteTarget?.feeTypeLabel || deleteTarget?.feeType || '') })}
        confirmLabel={deleting ? tc('deleting') : tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 4 — Subjects (T10)
// ══════════════════════════════════════════════════════════════════════════
function SubjectsTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [classes,  setClasses]  = useState<ClassItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [loading, setLoading]   = useState(true);
  const [form, setForm] = useState({ name: '', nameBn: '', classId: '' });
  const [saving, setSaving] = useState(true);
  const [filterClass, setFilterClass] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<SubjectItem | null>(null);
  const [deleting, setDeleting] = useState(true);

  const fetchSubjects = useCallback(async () => {
    if (!mid) return;
    try {
      const [cSnap, sSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.CLASSES),  where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.SUBJECTS), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);
      setClasses(cSnap.docs.map(d => ({ id: d.id, ...d.data() } as ClassItem)).sort((a,b)=>(a.order||0)-(b.order||0)));
      setSubjects(sSnap.docs.map(d => ({ id: d.id, ...d.data() } as SubjectItem)));
    } finally {
      setLoading(false);
    }
  }, [mid]);

  useEffect(() => { fetchSubjects().catch(e => console.error(e)); }, [fetchSubjects]);

  const addSubject = async () => {
    if (!form.name) { showNotice('error', t('subjects.errorNameRequired')); return; }
    try {
      await addDoc(collection(db, COLLECTIONS.SUBJECTS), {
        madrasahId: mid, name: form.name, nameBn: form.nameBn || form.name,
        classId: form.classId || null,
        status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid, updatedBy: uid,
      });
      showNotice('success', t('subjects.successAdded'));
      setForm({ name: '', nameBn: '', classId: '' });
      await fetchSubjects();
    } catch { showNotice('error', t('errorAddFailed')); } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleteTarget?.id) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.SUBJECTS, deleteTarget.id), { status: 'deleted', updatedAt: serverTimestamp(), updatedBy: uid });
      showNotice('success', t('subjects.successDeleted'));
      setDeleteTarget(null);
      await fetchSubjects();
    } catch { showNotice('error', t('errorDeleteFailed')); } finally { setDeleting(false); }
  };

  const filtered = filterClass ? subjects.filter(s => s.classId === filterClass) : subjects;

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('subjects.addHeading')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('subjects.nameEnLabel')}</label>
            <input value={form.name} onChange={e => setForm(p => ({...p, name: e.target.value}))} className={inp} placeholder={t('subjects.nameEnPlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('subjects.nameBnLabel')}</label>
            <input value={form.nameBn} onChange={e => setForm(p => ({...p, nameBn: e.target.value}))} className={inp} placeholder={t('subjects.nameBnPlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('subjects.classOptionalLabel')}</label>
            <select value={form.classId} onChange={e => setForm(p => ({...p, classId: e.target.value}))} className={inp}>
              <option value="">{t('subjects.allClassesPlaceholder')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBn || c.name}</option>)}
            </select>
          </div>
        </div>
        <button onClick={addSubject} disabled={saving} className="mt-4 flex items-center gap-2 px-5 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
          <Plus size={15} />{saving ? t('addingInProgress') : t('subjects.addButton')}
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-gray-900">{t('subjects.listHeading')}</h2>
          <select value={filterClass} onChange={e => setFilterClass(e.target.value)} className="text-sm border border-gray-300 rounded-lg px-2 py-1">
            <option value="">{t('subjects.allClassesFilter')}</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.nameBn || c.name}</option>)}
          </select>
        </div>
        {loading ? <p className="text-sm text-gray-400">{tc('loading')}</p> : filtered.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-4">{t('subjects.noSubjects')}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {filtered.map(s => {
              const cls = classes.find(c => c.id === s.classId);
              return (
                <div key={s.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                  <div>
                    <span className="text-sm font-medium text-gray-800">{s.nameBn || s.name}</span>
                    {cls && <span className="text-xs text-gray-400 ml-1">({cls.nameBn || cls.name})</span>}
                  </div>
                  <button onClick={() => setDeleteTarget(s)} className="text-gray-400 hover:text-red-500 transition-colors ml-2 p-2 -m-2" aria-label={tc('delete')}>
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={tc('confirmDelete')}
        message={t('subjects.deleteConfirmMessage', { name: deleteTarget?.nameBn || deleteTarget?.name || '' })}
        confirmLabel={deleting ? tc('deleting') : tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 5 — Shifts (T11)
// ══════════════════════════════════════════════════════════════════════════
function ShiftsTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [shifts, setShifts] = useState<ShiftItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: '', startTime: '', endTime: '' });
  const [saving, setSaving] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<ShiftItem | null>(null);
  const [deleting, setDeleting] = useState(true);

  const fetchShifts = useCallback(async () => {
    if (!mid) return;
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.SHIFTS), where('madrasahId', '==', mid), where('status', '==', 'active')));
      setShifts(snap.docs.map(d => ({ id: d.id, ...d.data() } as ShiftItem)));
    } finally {
      setLoading(false);
    }
  }, [mid]);

  useEffect(() => { fetchShifts().catch(e => console.error(e)); }, [fetchShifts]);

  const addShift = async () => {
    if (!form.name) { showNotice('error', t('shifts.errorNameRequired')); return; }
    try {
      await addDoc(collection(db, COLLECTIONS.SHIFTS), {
        madrasahId: mid, name: form.name, startTime: form.startTime, endTime: form.endTime,
        status: 'active', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid, updatedBy: uid,
      });
      showNotice('success', t('shifts.successAdded'));
      setForm({ name: '', startTime: '', endTime: '' });
      await fetchShifts();
    } catch { showNotice('error', t('errorAddFailed')); } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleteTarget?.id) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.SHIFTS, deleteTarget.id), { status: 'deleted', updatedAt: serverTimestamp(), updatedBy: uid });
      showNotice('success', t('shifts.successDeleted'));
      setDeleteTarget(null);
      await fetchShifts();
    } catch { showNotice('error', t('errorDeleteFailed')); } finally { setDeleting(false); }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('shifts.addHeading')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('shifts.nameLabel')}</label>
            <input value={form.name} onChange={e => setForm(p => ({...p, name: e.target.value}))} className={inp} placeholder={t('shifts.namePlaceholder')} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('shifts.startTimeLabel')}</label>
            <input type="time" value={form.startTime} onChange={e => setForm(p => ({...p, startTime: e.target.value}))} className={inp} />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('shifts.endTimeLabel')}</label>
            <input type="time" value={form.endTime} onChange={e => setForm(p => ({...p, endTime: e.target.value}))} className={inp} />
          </div>
        </div>
        <button onClick={addShift} disabled={saving} className="mt-4 flex items-center gap-2 px-5 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] disabled:opacity-50">
          <Plus size={15} />{saving ? t('addingInProgress') : t('shifts.addButton')}
        </button>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('shifts.listHeading')}</h2>
        {loading ? <p className="text-sm text-gray-400">{tc('loading')}</p> : shifts.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-4">{t('shifts.noShifts')}</p>
        ) : (
          <div className="space-y-2">
            {shifts.map(s => (
              <div key={s.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div>
                  <span className="font-medium text-gray-900 text-sm">{s.name}</span>
                  {s.startTime && <span className="text-xs text-gray-500 ml-2">{s.startTime} – {s.endTime}</span>}
                </div>
                <button onClick={() => setDeleteTarget(s)} className="text-gray-400 hover:text-red-500 transition-colors p-2.5 -m-2.5" aria-label={tc('delete')}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={tc('confirmDelete')}
        message={t('shifts.deleteConfirmMessage', { name: deleteTarget?.name || '' })}
        confirmLabel={deleting ? tc('deleting') : tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════
// TAB 6 — User Management (T05) — Blueprint M03
// createMadrasaUser Cloud Function ব্যবহার করে Firebase Auth + Firestore
// Blueprint R12: Admin নিজের Permission নিজে বাড়াতে পারবেন না (server-side enforce)
// ══════════════════════════════════════════════════════════════════════════
function UsersTab({ mid, uid, showNotice }: { mid: string; uid: string; showNotice: (t:'success'|'error', m:string)=>void }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const troles = useTranslations('roles');
  const [users, setUsers]   = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'teacher', phone: '' });
  const [formError, setFormError] = useState('');

  // বাগ ফিক্স (গুরুতর) — এই local callback আগে নাম ছিল "fetch", যা global
  // browser fetch() API-কে shadow করছিল। ফলে নিচে handleCreate-এ
  // "/api/admin/create-user"-এ যে fetch() call হচ্ছিল, সেটা আসলে global fetch
  // নয় — এই local (০ argument) callback-টাই call হচ্ছিল! তাই res সবসময়
  // undefined হতো এবং res.ok পড়তে গিয়ে runtime crash হতো — নতুন User (Teacher/
  // Staff/Accountant) কখনো তৈরিই হতো না। নাম বদলে fetchUsers করে fix করা হলো।
  const fetchUsers = useCallback(async () => {
    if (!mid) return;
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.USERS), where('madrasahId', '==', mid), where('status', '==', 'active')));
      setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() } as UserItem)));
    } finally {
      setLoading(false);
    }
  }, [mid]);

  useEffect(() => { fetchUsers().catch(e => console.error(e)); }, [fetchUsers]);

  const handleCreate = async () => {
    setFormError('');
    if (!form.name || !form.email || !form.password || !form.role) {
      setFormError(t('users.errorRequiredFields'));
      return;
    }
    if (form.password.length < 8) { setFormError(t('users.errorPasswordLength')); return; }
    try {
      // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ email: form.email, password: form.password, name: form.name, role: form.role, phoneNumber: form.phone, madrasahId: mid }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || t('users.errorGeneric'));
      }
      showNotice('success', t('users.accountCreatedSuccess', { role: troles(form.role) }));
      setForm({ name: '', email: '', password: '', role: 'teacher', phone: '' });
      setShowForm(false);
      await fetchUsers();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t('users.errorGeneric');
      setFormError(msg);
    } finally { setSaving(false); }
  };

  const deactivate = async (id: string) => {
    // Soft delete — Blueprint R02
    try {
      await updateDoc(doc(db, COLLECTIONS.USERS, id), { status: 'inactive', updatedAt: serverTimestamp(), updatedBy: uid });
      showNotice('success', t('users.deactivatedSuccess'));
      await fetchUsers();
    } catch { showNotice('error', t('errorUpdateFailed')); }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-900">{t('users.heading')}</h2>
          <p className="text-xs text-gray-500 mt-0.5">{t('users.subheading')}</p>
        </div>
        <button onClick={() => setShowForm(p => !p)} className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white text-sm font-medium rounded-lg hover:bg-[#154066] transition-colors">
          {showForm ? <><X size={15}/> {tc('cancel')}</> : <><UserPlus size={15}/> {t('users.newUserButton')}</>}
        </button>
      </div>

      {showForm && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">{t('users.formHeading')}</h3>
          {formError && (
            <div className="flex items-center gap-2 px-3 py-2 bg-red-50 text-red-700 text-sm rounded-lg mb-4 border border-red-200">
              <AlertCircle size={14}/>{formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('users.fullNameLabel')}</label>
              <input value={form.name} onChange={e => setForm(p=>({...p, name: e.target.value}))} className={inp} placeholder={t('users.fullNamePlaceholder')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('users.roleLabel')}</label>
              <select value={form.role} onChange={e => setForm(p=>({...p, role: e.target.value}))} className={inp}>
                {ALLOWED_ROLES.map(r => <option key={r} value={r}>{troles(r)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('users.emailLabel')}</label>
              <input type="email" value={form.email} onChange={e => setForm(p=>({...p, email: e.target.value}))} className={inp} placeholder={t('users.emailPlaceholder')} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('users.mobileLabel')}</label>
              <input type="tel" value={form.phone} onChange={e => setForm(p=>({...p, phone: e.target.value}))} className={inp} placeholder="01XXXXXXXXX" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-600 mb-1">{t('users.initialPasswordLabel')}</label>
              <PasswordInput
                value={form.password}
                onChange={v => setForm(p => ({ ...p, password: v }))}
                placeholder={t('users.passwordPlaceholder')}
                inputClassName={inp + ' pr-11'}
              />
              <p className="text-xs text-gray-500 mt-1">{t('users.passwordHint')}</p>
            </div>
          </div>
          <div className="flex justify-end mt-5">
            <button onClick={handleCreate} disabled={saving} className="flex items-center gap-2 px-6 py-2.5 bg-[#1B4F72] text-white font-medium text-sm rounded-xl hover:bg-[#154066] disabled:opacity-50">
              <UserPlus size={15}/>{saving ? t('users.creatingAccount') : t('users.createAccountButton')}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">{t('users.listHeading', { count: users.length })}</h2>
        {loading ? <p className="text-sm text-gray-400">{tc('loading')}</p> : users.length === 0 ? (
          <div className="text-center py-10">
            <Users size={32} className="mx-auto text-gray-300 mb-3"/>
            <p className="text-sm text-gray-400">{t('users.noUsers')}</p>
            <p className="text-xs text-gray-400 mt-1">{t('users.noUsersHint')}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {users.map(u => (
              <div key={u.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#1B4F72] text-white flex items-center justify-center text-sm font-bold flex-shrink-0">
                    {u.name?.charAt(0)?.toUpperCase() || '?'}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-gray-900">{u.name}</p>
                    <p className="text-xs text-gray-500">{u.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 ml-2">
                  <span className="px-2 py-0.5 bg-blue-50 text-[#1B4F72] text-xs rounded-full font-medium whitespace-nowrap">
                    {troles(u.role) || u.role}
                  </span>
                  {u.id !== uid && (
                    <button onClick={() => deactivate(u.id)} title={t('users.deactivateTitle')} aria-label={t('users.deactivateTitle')} className="text-gray-400 hover:text-red-500 transition-colors ml-1 p-2.5 -m-2.5">
                      <Trash2 size={14}/>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

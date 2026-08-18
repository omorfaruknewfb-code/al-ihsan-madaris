'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, doc, updateDoc, query, where, orderBy, limit, startAfter,
  serverTimestamp, getCountFromServer, runTransaction, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import { COLLECTIONS } from '@/constants/collections';
import { logAuditEvent } from '@/lib/auditLog';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { Wallet, Printer, Plus, X, Users, UserCog } from 'lucide-react';
import { calculateNetSalary } from '@/lib/formulas';

// ─── Blueprint M06/M07/T21 — Teacher ও Staff Salary Processing ───
// নেট বেতন = মূল বেতন + ভাতাসমূহ − অগ্রিম কর্তন − অননুমোদিত অনুপস্থিতি কর্তন
// Approved Leave-এর দিনে Salary কাটবে না — শুধু অননুমোদিত অনুপস্থিতিতে কাটবে
// Teacher ও Staff উভয়ের জন্য একই Formula — একই T21 collection, personType দিয়ে আলাদা

const PAGE_SIZE = 50;

type PersonType = 'teacher' | 'staff';

interface Person {
  id: string;
  nameBangla: string;
  name: string;
  designation: string;
  salary: number;
  personType: PersonType;
}

interface SalaryRecord {
  id?: string;
  madrasahId: string;
  personId: string;
  personType: PersonType;
  personName: string;
  designation: string;
  month: string; // 'YYYY-MM'
  baseSalary: number;
  bonus: number;
  houseRentAllowance: number;
  otherAllowance: number;
  advanceDeduction: number;
  unapprovedAbsenceDays: number;
  dailyRate: number;
  absenceDeduction: number;
  netSalary: number;
  paymentStatus: 'pending' | 'paid';
  paymentDate?: string;
  remarks?: string;
  madrasahIdCheck?: string;
  status: string;
  createdAt: unknown;
  createdBy: string;
}

const currentMonth = () => new Date().toISOString().slice(0, 7);

export default function SalaryProcessingPage() {
  const t = useTranslations('salary');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const [people, setPeople] = useState<Person[]>([]);
  const [records, setRecords] = useState<SalaryRecord[]>([]);
  const [fetching, setFetching] = useState(true);
  const [monthFilter, setMonthFilter] = useState(currentMonth());
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [confirmPay, setConfirmPay] = useState<SalaryRecord | null>(null);
  const [printSlip, setPrintSlip] = useState<SalaryRecord | null>(null);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  // M2 ফিক্স — এই দুইটা এখন পুরো মাসের উপর server-side aggregate (নিচে fetchMonthTotals),
  // কারণ `records` শুধু বর্তমান পাতার (max ৫০) হয়, "মোট" হিসেবে দেখানো ভুল ছিল
  const [monthTotalNet, setMonthTotalNet] = useState(0);
  const [monthPaidCount, setMonthPaidCount] = useState(0);

  const emptyForm = {
    personId: '', personType: 'teacher' as PersonType,
    bonus: 0, houseRentAllowance: 0, otherAllowance: 0,
    advanceDeduction: 0, unapprovedAbsenceDays: 0,
    remarks: '',
  };
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal', 'accountant')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  // টিচার ও স্টাফ উভয় তালিকা লোড (dropdown-এর জন্য — সংখ্যায় সাধারণত সীমিত)
  const fetchPeople = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const [teacherSnap, staffSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.TEACHERS), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.STAFF), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);
      const teachers: Person[] = teacherSnap.docs.map(d => {
        const data = d.data();
        return { id: d.id, nameBangla: data.nameBangla, name: data.name, designation: data.designation || t('typeTeacher'), salary: data.salary || 0, personType: 'teacher' };
      });
      const staff: Person[] = staffSnap.docs.map(d => {
        const data = d.data();
        return { id: d.id, nameBangla: data.nameBangla, name: data.name, designation: data.designation || t('typeStaff'), salary: data.salary || 0, personType: 'staff' };
      });
      setPeople([...teachers, ...staff]);
    } finally { /* no-op */ }
  }, [userData, t]);

  const fetchRecords = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, COLLECTIONS.TEACHER_SALARY),
        where('madrasahId', '==', mid),
        where('month', '==', monthFilter),
        where('status', '==', 'active'),
        orderBy('personName'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const [snap, countSnap] = await Promise.all([
        getDocs(q),
        getCountFromServer(query(collection(db, COLLECTIONS.TEACHER_SALARY), where('madrasahId', '==', mid), where('month', '==', monthFilter), where('status', '==', 'active'))),
      ]);
      setRecords(snap.docs.map(d => ({ id: d.id, ...d.data() })) as SalaryRecord[]);
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData, monthFilter, pageCursors]);

  // M2 ফিক্স — পুরো মাসের total net salary ও paid count, page-independent
  const fetchMonthTotals = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const [netAgg, paidCnt] = await Promise.all([
        getAggregateSum(db, COLLECTIONS.TEACHER_SALARY, mid, 'netSalary', [where('month', '==', monthFilter)]),
        getAggregateCount(db, COLLECTIONS.TEACHER_SALARY, mid, [where('month', '==', monthFilter), where('paymentStatus', '==', 'paid')]),
      ]);
      setMonthTotalNet(netAgg.total);
      setMonthPaidCount(paidCnt);
    } finally { /* no-op */ }
  }, [userData, monthFilter]);

  useEffect(() => {
    if (userData?.madrasahId) fetchPeople().catch(e => console.error(e));
  }, [userData?.madrasahId, fetchPeople]);
  useEffect(() => {
    if (userData?.madrasahId) fetchRecords(0, [null]).catch(e => { console.error(e); showToast('error', t('loadListError')); });
  }, [userData?.madrasahId, monthFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (userData?.madrasahId) fetchMonthTotals().catch(e => console.error(e));
  }, [userData?.madrasahId, monthFilter, fetchMonthTotals]);

  const goToNextPage = () => hasNextPage && fetchRecords(pageIndex + 1).catch(e => { console.error(e); showToast('error', t('loadListError')); });
  const goToPrevPage = () => pageIndex > 0 && fetchRecords(pageIndex - 1).catch(e => { console.error(e); showToast('error', t('loadListError')); });

  const selectedPerson = useMemo(() => people.find(p => p.id === form.personId && p.personType === form.personType), [people, form.personId, form.personType]);
  const availablePeople = useMemo(() => {
    const alreadyGenerated = new Set(records.map(r => r.personId));
    return people.filter(p => !alreadyGenerated.has(p.id));
  }, [people, records]);

  // Blueprint ৮.১ — Salary Formula (এখন src/lib/formulas.ts-এ extracted ও unit-tested)
  const computed = useMemo(() => calculateNetSalary({
    basicSalary: selectedPerson?.salary || 0,
    bonus: form.bonus,
    houseRentAllowance: form.houseRentAllowance,
    otherAllowance: form.otherAllowance,
    advanceDeduction: form.advanceDeduction,
    unapprovedAbsenceDays: form.unapprovedAbsenceDays,
  }), [selectedPerson, form]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId || !selectedPerson) { showToast('error', t('selectPersonRequired')); return; }
    try {
      // বাগ ফিক্স #৩ — একই ব্যক্তির একই মাসে একাধিক Salary Entry রোধে Deterministic
      // Document ID (personId_personType_month) + Firestore Transaction ব্যবহার —
      // client-side availablePeople filter একা যথেষ্ট নয় (pagination/race condition-এ ফাঁক থাকে)
      const salaryDocId = `SAL_${selectedPerson.id}_${selectedPerson.personType}_${monthFilter}`;
      const salaryRef = doc(db, COLLECTIONS.TEACHER_SALARY, salaryDocId);

      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(salaryRef);
        if (existing.exists() && existing.data().status === 'active') {
          throw new Error('DUPLICATE_SALARY_ENTRY');
        }
        // বাগ ফিক্স #১৩ — Snapshot: baseSalary generate-এর মুহূর্তের মান হিসেবে সংরক্ষণ হচ্ছে,
        // পরে ব্যক্তির salary পরিবর্তন হলেও এই historical রেকর্ড অপরিবর্তিত থাকবে
        transaction.set(salaryRef, {
          madrasahId: userData.madrasahId,
          personId: selectedPerson.id,
          personType: selectedPerson.personType,
          personName: selectedPerson.nameBangla || selectedPerson.name,
          designation: selectedPerson.designation,
          month: monthFilter,
          baseSalary: computed.base,
          bonus: form.bonus || 0,
          houseRentAllowance: form.houseRentAllowance || 0,
          otherAllowance: form.otherAllowance || 0,
          advanceDeduction: form.advanceDeduction || 0,
          unapprovedAbsenceDays: form.unapprovedAbsenceDays || 0,
          dailyRate: Math.round(computed.dailyRate),
          absenceDeduction: Math.round(computed.absenceDeduction),
          netSalary: computed.net,
          paymentStatus: 'pending',
          remarks: form.remarks || '',
          status: 'active',
          createdAt: serverTimestamp(),
          createdBy: userData.id,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
          salarySnapshot: {
            baseSalaryAtGeneration: selectedPerson.salary,
            generatedAt: serverTimestamp(),
          },
        });
      });
      await logAuditEvent({
        madrasahId: userData.madrasahId, action: 'salary_generated', performedBy: userData.id,
        targetCollection: COLLECTIONS.TEACHER_SALARY,
        details: { personName: selectedPerson.nameBangla, month: monthFilter, netSalary: computed.net },
      });
      showToast('success', t('salaryGenerated'));
      setShowForm(false);
      setForm(emptyForm);
      fetchRecords(pageIndex).catch(e => console.error(e));
      fetchMonthTotals().catch(e => console.error(e));
    } catch (e) {
      console.error(e);
      if (e instanceof Error && e.message === 'DUPLICATE_SALARY_ENTRY') {
        showToast('error', t('duplicateSalaryEntry', { month: monthFilter }));
      } else {
        showToast('error', t('saveFailed'));
      }
    } finally { setSaving(false); }
  };

  const handleMarkPaid = async () => {
    if (!confirmPay?.id || !userData) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.TEACHER_SALARY, confirmPay.id), {
        paymentStatus: 'paid',
        paymentDate: new Date().toISOString().split('T')[0],
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      await logAuditEvent({
        madrasahId: userData.madrasahId!, action: 'salary_paid', performedBy: userData.id,
        targetCollection: COLLECTIONS.TEACHER_SALARY, targetId: confirmPay.id,
        details: { personName: confirmPay.personName, netSalary: confirmPay.netSalary },
      });
      showToast('success', t('markedPaid'));
      setConfirmPay(null);
      fetchRecords(pageIndex).catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('failed')); }
  };

  const totalNet = records.reduce((s, r) => s + (r.netSalary || 0), 0);

  if (loading) return <div className="min-h-screen flex items-center justify-center">{tc('loading')}</div>;

  return (
    <DashboardLayout>
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><Wallet size={22} className="text-[#1B4F72]" /> {t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <input type="month" value={monthFilter} onChange={e => setMonthFilter(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm" />
            <button onClick={() => { setForm(emptyForm); setShowForm(true); }}
              className="bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] flex items-center gap-1.5">
              <Plus size={16} /> {t('generateSalary')}
            </button>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs text-gray-500">{t('statTotalEntriesThisMonth')}</p>
            <p className="text-xl font-bold text-gray-900">{totalCount} {t('personsSuffix')}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs text-gray-500">{t('statPaid')}</p>
            <p className="text-xl font-bold text-green-700">{monthPaidCount} / {totalCount}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs text-gray-500">{t('statPageTotalNet')}</p>
            <p className="text-xl font-bold text-[#1B4F72]">৳{totalNet.toLocaleString()}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-sm">
            <p className="text-xs text-gray-500">{t('statMonthTotalNet')}</p>
            <p className="text-xl font-bold text-[#1B4F72]">৳{monthTotalNet.toLocaleString()}</p>
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
                <tr>
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('colName')}</th>
                  <th className="px-4 py-3 text-left hidden md:table-cell">{t('colType')}</th>
                  <th className="px-4 py-3 text-right">{t('colBaseSalary')}</th>
                  <th className="px-4 py-3 text-right hidden md:table-cell">{t('colAllowance')}</th>
                  <th className="px-4 py-3 text-right hidden md:table-cell">{t('colDeduction')}</th>
                  <th className="px-4 py-3 text-right">{t('colNetSalary')}</th>
                  <th className="px-4 py-3 text-center">{t('colStatus')}</th>
                  <th className="px-4 py-3 text-center no-print">{t('colAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {fetching ? (
                  <tr><td colSpan={8} className="text-center py-8 text-gray-400">{tc('loading')}</td></tr>
                ) : records.length === 0 ? (
                  <tr><td colSpan={8} className="p-0"><EmptyState title={t('noEntriesThisMonth')} compact /></td></tr>
                ) : records.map(r => (
                  <tr key={r.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{r.personName}<div className="text-xs text-gray-400">{r.designation}</div></td>
                    <td className="px-4 py-3 hidden md:table-cell">{r.personType === 'teacher' ? t('typeTeacher') : t('typeStaff')}</td>
                    <td className="px-4 py-3 text-right">৳{r.baseSalary?.toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-green-600 hidden md:table-cell">+৳{(r.bonus + r.houseRentAllowance + r.otherAllowance).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-red-500 hidden md:table-cell">−৳{(r.advanceDeduction + r.absenceDeduction).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right font-bold text-gray-900">৳{r.netSalary?.toLocaleString()}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-xs px-2 py-1 rounded-full font-medium ${r.paymentStatus === 'paid' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                        {r.paymentStatus === 'paid' ? t('statusPaid') : t('statusDue')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center no-print">
                      <div className="flex justify-center gap-2">
                        {r.paymentStatus === 'pending' && (
                          <button onClick={() => setConfirmPay(r)} className="text-xs text-green-600 hover:underline">{t('payAction')}</button>
                        )}
                        <button onClick={() => setPrintSlip(r)} className="text-xs text-blue-600 hover:underline flex items-center gap-1"><Printer size={12} /> {t('slipAction')}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination — Blueprint R04 */}
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: records.length, total: totalCount })}</span>
          <div className="flex gap-2">
            <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40">{tc('previous')}</button>
            <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40">{tc('next')}</button>
          </div>
        </div>
      </div>

      {/* Generate Form Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-xl font-bold text-gray-900">{t('generateSalaryFor', { month: monthFilter })}</h2>
                <button onClick={() => setShowForm(false)} aria-label={tc('close')} className="p-3 -m-3"><X size={20} className="text-gray-400" /></button>
              </div>
              <form onSubmit={handleGenerate} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('typeLabel')}</label>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setForm(p => ({ ...p, personType: 'teacher', personId: '' }))}
                      className={`flex-1 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 border ${form.personType === 'teacher' ? 'bg-[#1B4F72] text-white border-[#1B4F72]' : 'border-gray-300 text-gray-600'}`}>
                      <Users size={14} /> {t('typeTeacher')}
                    </button>
                    <button type="button" onClick={() => setForm(p => ({ ...p, personType: 'staff', personId: '' }))}
                      className={`flex-1 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 border ${form.personType === 'staff' ? 'bg-[#1B4F72] text-white border-[#1B4F72]' : 'border-gray-300 text-gray-600'}`}>
                      <UserCog size={14} /> {t('typeStaff')}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('selectNameRequired')}</label>
                  <select required value={form.personId} onChange={e => setForm(p => ({ ...p, personId: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                    <option value="">{t('selectOption')}</option>
                    {availablePeople.filter(p => p.personType === form.personType).map(p => (
                      <option key={p.id} value={p.id}>{p.nameBangla || p.name} — {p.designation} ({t('baseSalaryPrefix')}: ৳{p.salary.toLocaleString()})</option>
                    ))}
                  </select>
                  {availablePeople.filter(p => p.personType === form.personType).length === 0 && (
                    <p className="text-xs text-amber-600 mt-1">{t('allGeneratedThisMonth')}</p>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">{t('bonusLabel')}</label>
                    <input type="number" min="0" value={form.bonus} onChange={e => setForm(p => ({ ...p, bonus: Number(e.target.value) }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">{t('houseRentLabel')}</label>
                    <input type="number" min="0" value={form.houseRentAllowance} onChange={e => setForm(p => ({ ...p, houseRentAllowance: Number(e.target.value) }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">{t('otherAllowanceLabel')}</label>
                    <input type="number" min="0" value={form.otherAllowance} onChange={e => setForm(p => ({ ...p, otherAllowance: Number(e.target.value) }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">{t('advanceDeductionLabel')}</label>
                    <input type="number" min="0" value={form.advanceDeduction} onChange={e => setForm(p => ({ ...p, advanceDeduction: Number(e.target.value) }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">{t('unapprovedAbsenceLabel')}</label>
                    <input type="number" min="0" value={form.unapprovedAbsenceDays} onChange={e => setForm(p => ({ ...p, unapprovedAbsenceDays: Number(e.target.value) }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                    <p className="text-[11px] text-gray-400 mt-1">{t('approvedLeaveNote')}</p>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('remarksOptional')}</label>
                  <input value={form.remarks} onChange={e => setForm(p => ({ ...p, remarks: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>

                {selectedPerson && (
                  <div className="bg-gray-50 rounded-lg p-4 text-sm space-y-1 border border-gray-100">
                    <div className="flex justify-between"><span className="text-gray-500">{t('previewBaseSalary')}</span><span className="font-medium">৳{computed.base.toLocaleString()}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t('previewTotalAllowance')}</span><span className="font-medium text-green-600">+৳{computed.allowances.toLocaleString()}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t('previewAbsenceDeduction', { days: form.unapprovedAbsenceDays, rate: Math.round(computed.dailyRate) })}</span><span className="font-medium text-red-500">−৳{Math.round(computed.absenceDeduction).toLocaleString()}</span></div>
                    <div className="flex justify-between"><span className="text-gray-500">{t('previewAdvanceDeduction')}</span><span className="font-medium text-red-500">−৳{(form.advanceDeduction || 0).toLocaleString()}</span></div>
                    <div className="flex justify-between border-t border-gray-200 pt-2 mt-1"><span className="font-semibold text-gray-800">{t('previewNetSalary')}</span><span className="font-bold text-[#1B4F72] text-lg">৳{computed.net.toLocaleString()}</span></div>
                  </div>
                )}

                <div className="flex gap-3 pt-2">
                  <button type="submit" disabled={saving || !form.personId}
                    className="flex-1 bg-[#1B4F72] text-white py-2.5 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50">
                    {saving ? tc('saving') : t('generateSalary')}
                  </button>
                  <button type="button" onClick={() => setShowForm(false)} className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50">{tc('cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!confirmPay}
        title={t('confirmPayTitle')}
        message={confirmPay ? t('confirmPayMessage', { name: confirmPay.personName, amount: confirmPay.netSalary.toLocaleString() }) : ''}
        confirmLabel={tc('yes') + ', ' + t('statusPaid')}
        variant="info"
        onConfirm={handleMarkPaid}
        onCancel={() => setConfirmPay(null)}
      />

      {/* Salary Slip Print View */}
      {printSlip && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-6" id="salary-slip-print">
              <div className="print-header text-center mb-4 hidden print:block">
                <h2 className="font-bold text-lg">{t('brandFallback')}</h2>
                <p className="text-xs text-gray-500">{t('salarySlip')} — {printSlip.month}</p>
              </div>
              <h3 className="font-bold text-gray-900 text-center mb-1">{t('salarySlip')}</h3>
              <p className="text-center text-xs text-gray-500 mb-4">{printSlip.month}</p>
              <div className="text-sm space-y-1.5 border-t border-b border-gray-200 py-3">
                <div className="flex justify-between"><span className="text-gray-500">{t('colName')}</span><span className="font-medium">{printSlip.personName}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('colDesignation')}</span><span className="font-medium">{printSlip.designation}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('colBaseSalary')}</span><span>৳{printSlip.baseSalary.toLocaleString()}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('colAllowance')}</span><span className="text-green-600">+৳{(printSlip.bonus + printSlip.houseRentAllowance + printSlip.otherAllowance).toLocaleString()}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('colDeduction')}</span><span className="text-red-500">−৳{(printSlip.advanceDeduction + printSlip.absenceDeduction).toLocaleString()}</span></div>
              </div>
              <div className="flex justify-between mt-3">
                <span className="font-semibold">{t('colNetSalary')}</span>
                <span className="font-bold text-lg text-[#1B4F72]">৳{printSlip.netSalary.toLocaleString()}</span>
              </div>
              <p className="text-xs text-gray-400 mt-2 text-center">{t('colStatus')}: {printSlip.paymentStatus === 'paid' ? `${t('statusPaid')} (${printSlip.paymentDate})` : t('statusDue')}</p>
            </div>
            <div className="flex gap-3 p-4 border-t border-gray-100 no-print">
              <button onClick={() => window.print()} className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5"><Printer size={14} /> {t('printBtn')}</button>
              <button onClick={() => setPrintSlip(null)} className="flex-1 border border-gray-300 py-2 rounded-lg text-sm">{t('closeBtn')}</button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

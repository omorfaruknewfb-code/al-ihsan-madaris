'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc, query, where, orderBy, limit, startAfter, serverTimestamp, runTransaction,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import { Plus, HandCoins, CheckCircle2, XCircle, Wallet, Clock, Banknote, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { getLoanApprovalTier, canApproveLoanTier, type LoanApprovalTier as ApprovalTier } from '@/lib/formulas';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page
const PAGE_SIZE = 50;

// Blueprint M16 — Loan & Credit
// ⚠️ শরীয়াহ-সম্মত: সুদ/মুনাফার কোনো Field নেই — শুধু principalAmount, paidAmount, remainingAmount
// ⚠️ Approval Tier: ≤৫,০০০ → Accountant | ৫,০০১–৫০,০০০ → Principal | ৫০,০০১+ → Madrasa Admin
// ⚠️ কিস্তি: Manual Entry প্রতি কিস্তিতে — স্বয়ংক্রিয় কর্তন নেই

type LoanType = 'teacher_advance' | 'student_loan' | 'external_debt';
// ApprovalTier টাইপ এখন src/lib/formulas.ts থেকে import করা হয়েছে (উপরে দেখুন)
type LoanStatus = 'pending' | 'approved' | 'rejected' | 'paid';

interface Person { id: string; name: string; nameBangla?: string; }

interface Installment { date: string; amount: number; recordedBy: string; }

interface Loan {
  id?: string;
  loanType: LoanType;
  teacherId?: string;
  studentId?: string;
  borrowerName: string;
  externalLenderNote?: string;
  principalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  approvalThreshold: ApprovalTier;
  loanStatus: LoanStatus;
  approvedBy?: string;
  approvedByRole?: string;
  rejectReason?: string;
  requestDate: string;
  installments: Installment[];
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

// Blueprint M16 §৮.৫ — Approval Tier logic এখন src/lib/formulas.ts-এ extracted ও unit-tested
// (getLoanApprovalTier, canApproveLoanTier import করা হয়েছে উপরে)

export default function LoansPage() {
  const t = useTranslations('loans');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const LOAN_TYPE_LABELS: Record<LoanType, string> = {
    teacher_advance: t('loanTypeTeacherAdvance'),
    student_loan: t('loanTypeStudentLoan'),
    external_debt: t('loanTypeExternalDebt'),
  };

  const TIER_LABELS: Record<ApprovalTier, string> = {
    accountant: t('tierAccountant'),
    principal: t('tierPrincipal'),
    admin: t('tierAdmin'),
  };

  const STATUS_LABELS: Record<LoanStatus, string> = {
    pending: t('statusPending'),
    approved: t('statusApproved'),
    rejected: t('statusRejected'),
    paid: t('statusPaid'),
  };

  const [loans, setLoans] = useState<Loan[]>([]);
  const [teachers, setTeachers] = useState<Person[]>([]);
  const [students, setStudents] = useState<Person[]>([]);
  const [fetching, setFetching] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'all' | LoanStatus>('all');

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [payLoan, setPayLoan] = useState<Loan | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [rejectLoan, setRejectLoan] = useState<Loan | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const emptyForm = {
    loanType: 'teacher_advance' as LoanType,
    teacherId: '', studentId: '', borrowerName: '', externalLenderNote: '',
    principalAmount: '', requestDate: new Date().toISOString().split('T')[0],
  };
  const [form, setForm] = useState(emptyForm);

  const canRequest = hasRole('madrasa_admin', 'principal', 'accountant');
  const canView = canRequest || hasRole('auditor');

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  // Server-side Aggregation — সম্পূর্ণ Collection-এর উপর সঠিক টোটাল, pagination-নিরপেক্ষ (R04)
  const [aggTotals, setAggTotals] = useState({ totalOutstanding: 0, totalPaid: 0, pendingCount: 0 });

  useEffect(() => {
    if (!loading && !canView) router.push('/dashboard');
  }, [loading, canView, router]);

  const [aggLoaded, setAggLoaded] = useState(false);

  const fetchAggregates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const [outstanding, paid, pending] = await Promise.all([
        getAggregateSum(db, 'loans', mid, 'remainingAmount', [where('loanStatus', '==', 'approved')]),
        getAggregateSum(db, 'loans', mid, 'paidAmount'),
        getAggregateCount(db, 'loans', mid, [where('loanStatus', '==', 'pending')]),
      ]);
      setAggTotals({ totalOutstanding: outstanding.total, totalPaid: paid.total, pendingCount: pending });
    } finally {
      setAggLoaded(true);
    }
  }, [userData]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, status: 'all' | LoanStatus = filterStatus) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const constraints = [
        collection(db, 'loans'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        ...(status !== 'all' ? [where('loanStatus', '==', status)] : []),
        orderBy('requestDate', 'desc'),
      ] as const;
      const q = cursor ? query(...constraints, startAfter(cursor), limit(PAGE_SIZE)) : query(...constraints, limit(PAGE_SIZE));

      const [loanSnap, teacherSnap, studentSnap, countN] = await Promise.all([
        getDocs(q),
        getDocs(query(collection(db, 'teachers'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, 'students'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getAggregateCount(db, 'loans', mid, status !== 'all' ? [where('loanStatus', '==', status)] : []),
      ]);
      setLoans(loanSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Loan[]);
      setTeachers(teacherSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Person[]);
      setStudents(studentSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Person[]);
      setTotalCount(countN);
      setHasNextPage(loanSnap.docs.length === PAGE_SIZE);

      const lastDoc = loanSnap.docs[loanSnap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, filterStatus, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) {
      fetchData(0, [null], filterStatus).catch(e => { console.error(e); showToast('error', t('loadError')); });
      fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
    }
  }, [userData?.madrasahId, filterStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchData(pageIndex + 1, pageCursors, filterStatus).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const goToPrevPage = () => pageIndex > 0 && fetchData(pageIndex - 1, pageCursors, filterStatus).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const changeFilterStatus = (s: 'all' | LoanStatus) => { setFilterStatus(s); setPageCursors([null]); setPageIndex(0); };

  // কোন role বর্তমান user-এর — কোন Tier পর্যন্ত Approve করতে পারবেন (এখন src/lib/formulas.ts-এ extracted ও unit-tested)
  const canApprove = (loan: Loan) => canApproveLoanTier(userData?.role || '', loan.approvalThreshold);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    const amount = parseFloat(form.principalAmount) || 0;
    if (amount <= 0) { showToast('error', t('validAmountRequired')); return; }
    if (form.loanType === 'teacher_advance' && !form.teacherId) { showToast('error', t('selectTeacherStaff')); return; }
    if (form.loanType === 'student_loan' && !form.studentId) { showToast('error', t('selectStudent')); return; }
    if (form.loanType === 'external_debt' && !form.borrowerName.trim()) { showToast('error', t('lenderNameRequiredToast')); return; }
    try {
      let borrowerName = form.borrowerName;
      if (form.loanType === 'teacher_advance') {
        const teacher = teachers.find(x => x.id === form.teacherId);
        borrowerName = teacher?.nameBangla || teacher?.name || '';
      } else if (form.loanType === 'student_loan') {
        const s = students.find(x => x.id === form.studentId);
        borrowerName = s?.nameBangla || s?.name || '';
      }
      await addDoc(collection(db, 'loans'), {
        loanType: form.loanType,
        teacherId: form.loanType === 'teacher_advance' ? form.teacherId : null,
        studentId: form.loanType === 'student_loan' ? form.studentId : null,
        borrowerName,
        externalLenderNote: form.loanType === 'external_debt' ? form.externalLenderNote : null,
        principalAmount: amount,
        paidAmount: 0,
        remainingAmount: amount, // auto calculated — Blueprint §৮.৫
        approvalThreshold: getLoanApprovalTier(amount),
        loanStatus: 'pending',
        requestDate: form.requestDate,
        installments: [],
        // ⚠️ শরীয়াহ-সম্মত — সুদ/মুনাফার কোনো Field নেই
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('loanRequestCreated', { tier: TIER_LABELS[getLoanApprovalTier(amount)] }));
      setShowForm(false);
      setForm(emptyForm);
      fetchData(0, [null], filterStatus).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  const handleApprove = async (loan: Loan) => {
    try {
      await updateDoc(doc(db, 'loans', loan.id!), {
        loanStatus: 'approved',
        approvedBy: userData?.id,
        approvedByRole: userData?.role,
        updatedAt: serverTimestamp(),
        updatedBy: userData?.id,
      });
      showToast('success', t('loanApproved'));
      fetchData(0, [null], filterStatus).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch { showToast('error', t('approveFailed')); }
  };

  const handleReject = async () => {
    if (!rejectLoan) return;
    try {
      await updateDoc(doc(db, 'loans', rejectLoan.id!), {
        loanStatus: 'rejected',
        rejectReason: rejectReason || t('noReasonGiven'),
        approvedBy: userData?.id,
        approvedByRole: userData?.role,
        updatedAt: serverTimestamp(),
        updatedBy: userData?.id,
      });
      showToast('success', t('loanRejected'));
      fetchData(0, [null], filterStatus).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch { showToast('error', t('somethingWentWrong')); }
    finally { setRejectLoan(null); setRejectReason(''); }
  };

  // কিস্তি — Manual Entry প্রতিবার (Blueprint M16, স্বয়ংক্রিয় কর্তন নেই)
  // বাগ ফিক্স #১১ — remainingAmount ক্লায়েন্টের stale state থেকে না বানিয়ে, Firestore
  // Transaction-এর ভেতরে ডকুমেন্ট fresh read করে atomically হিসাব ও আপডেট করা হচ্ছে,
  // যাতে দুইজন একসাথে কিস্তি এন্ট্রি করলে একজনের হিসাব হারিয়ে না যায় (lost update)
  const handleAddInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payLoan || !userData) return;
    const amt = parseFloat(payAmount) || 0;
    if (amt <= 0) { showToast('error', t('validAmountRequired')); return; }
    if (amt > payLoan.remainingAmount) { showToast('error', t('cannotExceedRemaining')); return; }
    try {
      const loanRef = doc(db, 'loans', payLoan.id!);
      const result = await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(loanRef);
        if (!snap.exists()) throw new Error('LOAN_NOT_FOUND');
        const data = snap.data();
        const currentRemaining = data.remainingAmount ?? 0;
        if (amt > currentRemaining) throw new Error('OVER_PAYMENT');

        const newInstallment: Installment = { date: new Date().toISOString().split('T')[0], amount: amt, recordedBy: userData.id };
        const newPaid = (data.paidAmount || 0) + amt;
        const newRemaining = (data.principalAmount || 0) - newPaid;
        const newStatus = newRemaining <= 0 ? 'paid' : data.loanStatus;

        transaction.update(loanRef, {
          installments: [...(data.installments || []), newInstallment],
          paidAmount: newPaid,
          remainingAmount: newRemaining,
          loanStatus: newStatus,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
        return newRemaining;
      });
      showToast('success', result <= 0 ? t('loanFullyPaid') : t('installmentSaved'));
      setPayLoan(null);
      setPayAmount('');
      fetchData(0, [null], filterStatus).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch (e) {
      console.error(e);
      if (e instanceof Error && e.message === 'OVER_PAYMENT') {
        showToast('error', t('cannotExceedRemaining'));
      } else {
        showToast('error', t('saveFailed'));
      }
    } finally { setSaving(false); }
  };

  const filtered = loans; // ইতিমধ্যে filterStatus অনুযায়ী query-তে filter হয়েছে
  const { totalOutstanding, pendingCount, totalPaid } = aggTotals;

  const statusColor: Record<LoanStatus, string> = {
    pending: 'bg-yellow-100 text-yellow-700',
    approved: 'bg-blue-100 text-blue-700',
    rejected: 'bg-red-100 text-red-700',
    paid: 'bg-green-100 text-green-700',
  };

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-4">{[...Array(5)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}</div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3 no-print">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {canRequest && (
            <button onClick={() => { setForm(emptyForm); setShowForm(true); }} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <Plus size={16} /> {t('newLoanRequest')}
            </button>
          )}
          <button onClick={() => window.print()} className="flex items-center gap-2 border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-700 hover:bg-gray-50">
            {t('printLoanStatement')}
          </button>
        </div>

        {/* Print Header — শুধু প্রিন্টে দৃশ্যমান (Blueprint v1.1 §২.৮) */}
        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('brandFallback')}</h2>
          <p className="text-base">{t('printHeaderTitle')}</p>
          <p className="text-sm">{t('printDate', { date: new Date().toLocaleDateString('bn-BD') })}</p>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center"><Wallet size={20} className="text-blue-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statOutstanding')}</p><p className="text-xl font-bold text-blue-700">{aggLoaded ? `৳${totalOutstanding.toLocaleString()}` : '…'}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-yellow-100 rounded-lg flex items-center justify-center"><Clock size={20} className="text-yellow-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statPendingApproval')}</p><p className="text-xl font-bold text-yellow-700">{aggLoaded ? `${pendingCount} ${t('unitCount')}` : '…'}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><Banknote size={20} className="text-green-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statTotalPaid')}</p><p className="text-xl font-bold text-green-700">{aggLoaded ? `৳${totalPaid.toLocaleString()}` : '…'}</p></div>
            </div>
          </div>
        </div>

        {/* Filter */}
        <div className="flex gap-2 flex-wrap no-print">
          {(['all', 'pending', 'approved', 'paid', 'rejected'] as const).map(f => (
            <button key={f} onClick={() => changeFilterStatus(f)} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${filterStatus === f ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>
              {f === 'all' ? t('filterAll') : STATUS_LABELS[f]}
            </button>
          ))}
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colBorrower')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colType')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('colPrincipal')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colRemaining')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('colTier')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colStatus')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.length === 0 ? (
                  <tr><td colSpan={7}><EmptyState icon={HandCoins} title={t('noLoanRecords')} compact /></td></tr>
                ) : filtered.map(l => (
                  <tr key={l.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                      {l.borrowerName}
                      {l.loanType === 'external_debt' && l.externalLenderNote && <p className="text-xs text-gray-400">{l.externalLenderNote}</p>}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{LOAN_TYPE_LABELS[l.loanType]}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">৳{(l.principalAmount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-gray-600 hidden md:table-cell">৳{(l.remainingAmount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-center text-xs text-gray-500 hidden lg:table-cell">{TIER_LABELS[l.approvalThreshold].split(' ')[0]}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${statusColor[l.loanStatus]}`}>{STATUS_LABELS[l.loanStatus]}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        {l.loanStatus === 'pending' && canApprove(l) && (
                          <>
                            <button onClick={() => handleApprove(l)} className="p-3.5 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg" title={t('approveTitle')} aria-label={t('approveTitle')}>
                              <CheckCircle2 size={16} />
                            </button>
                            <button onClick={() => setRejectLoan(l)} className="p-3.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title={t('rejectTitle')} aria-label={t('rejectTitle')}>
                              <XCircle size={16} />
                            </button>
                          </>
                        )}
                        {l.loanStatus === 'approved' && canRequest && (
                          <button onClick={() => { setPayLoan(l); setPayAmount(''); }} className="flex items-center gap-1 text-xs px-2 py-1 bg-[#1B4F72] text-white rounded-lg hover:bg-[#154066]">
                            <Plus size={12} /> {t('installment')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm no-print">
            <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: loans.length, total: totalCount })}</span>
            <div className="flex items-center gap-2">
              <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold text-gray-900">{t('newLoanRequestTitle')}</h2></div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('loanTypeRequired')}</label>
                <select value={form.loanType} onChange={e => setForm(p => ({ ...p, loanType: e.target.value as LoanType, teacherId: '', studentId: '', borrowerName: '' }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  {Object.entries(LOAN_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>

              {form.loanType === 'teacher_advance' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('teacherStaffRequired')}</label>
                  <select required value={form.teacherId} onChange={e => setForm(p => ({ ...p, teacherId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="">{t('selectOption')}</option>
                    {teachers.map(tch => <option key={tch.id} value={tch.id}>{tch.nameBangla || tch.name}</option>)}
                  </select>
                </div>
              )}

              {form.loanType === 'student_loan' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('studentRequired')}</label>
                  <select required value={form.studentId} onChange={e => setForm(p => ({ ...p, studentId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="">{t('selectOption')}</option>
                    {students.map(s => <option key={s.id} value={s.id}>{s.nameBangla || s.name}</option>)}
                  </select>
                </div>
              )}

              {form.loanType === 'external_debt' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('lenderNameRequired')}</label>
                  <input required value={form.borrowerName} onChange={e => setForm(p => ({ ...p, borrowerName: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                  <label className="block text-sm font-medium text-gray-700 mb-1 mt-3">{t('noteLabel')}</label>
                  <input value={form.externalLenderNote} onChange={e => setForm(p => ({ ...p, externalLenderNote: e.target.value }))} placeholder={t('notePlaceholder')} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTakaRequired')}</label>
                  <input type="number" required min="1" value={form.principalAmount} onChange={e => setForm(p => ({ ...p, principalAmount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('dateLabel')}</label>
                  <input type="date" value={form.requestDate} onChange={e => setForm(p => ({ ...p, requestDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>

              {parseFloat(form.principalAmount) > 0 && (
                <p className="text-xs bg-blue-50 text-blue-700 px-3 py-2 rounded-lg">
                  {t('approvalTierForAmount')} <strong>{TIER_LABELS[getLoanApprovalTier(parseFloat(form.principalAmount))]}</strong>
                </p>
              )}
              <p className="text-xs text-gray-400">{t('shariahNote')}</p>

              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : t('submitRequest')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Installment Modal */}
      {payLoan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setPayLoan(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-sm">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">{t('addInstallmentTitle')}</h2>
              <p className="text-xs text-gray-500 mt-1">{payLoan.borrowerName} — {t('remainingLabel')} ৳{payLoan.remainingAmount.toLocaleString()}</p>
            </div>
            <form onSubmit={handleAddInstallment} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('installmentAmountRequired')}</label>
                <input type="number" required min="1" max={payLoan.remainingAmount} value={payAmount} onChange={e => setPayAmount(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setPayLoan(null)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!rejectLoan}
        title={t('rejectLoanTitle')}
        message={t('rejectConfirmMessage')}
        confirmLabel={tc('yes') + ', ' + t('rejectTitle')}
        onConfirm={handleReject}
        onCancel={() => { setRejectLoan(null); setRejectReason(''); }}
        variant="danger"
      />
    </DashboardLayout>
  );
}

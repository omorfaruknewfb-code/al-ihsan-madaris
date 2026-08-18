'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, orderBy } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface FeeRecord {
  id: string;
  studentId: string;
  amount: number;
  paidAmount?: number;
  feeType: string;
  month?: string;
  year?: number;
  paymentDate: string;
  receiptNo?: string;
  collectedBy?: string;
  status: string;
  isPartial?: boolean;
  waiverAmount?: number;
}

interface Student { id: string; nameBangla: string; name: string; studentId: string; classId?: string; fatherName?: string; }

function getFeeTypeLabel(t: (k: string) => string, feeType: string): string {
  const keys: Record<string, string> = {
    monthly:   'pages.fee-history.feeTypeMonthly',
    admission: 'pages.fee-history.feeTypeAdmission',
    exam:      'pages.fee-history.feeTypeExam',
    boarding:  'pages.fee-history.feeTypeBoarding',
    library:   'pages.fee-history.feeTypeLibrary',
    other:     'pages.fee-history.feeTypeOther',
  };
  return keys[feeType] ? t(keys[feeType]) : feeType;
}

function feeHistoryExcelColumns(t: (k: string) => string): ExportColumn<FeeRecord>[] {
  return [
    { header: t('pages.fee-history.colDate'), accessor: r => r.paymentDate },
    { header: t('pages.fee-history.colReceiptNo'), accessor: r => r.receiptNo || '—' },
    { header: t('pages.fee-history.colType'), accessor: r => getFeeTypeLabel(t, r.feeType) },
    { header: t('pages.fee-history.colMonthYear'), accessor: r => (r.month ? `${r.month} ${r.year || ''}` : '—') },
    { header: t('pages.fee-history.colAmount'), accessor: r => r.amount || 0 },
    { header: t('pages.fee-history.colWaiver'), accessor: r => r.waiverAmount || 0 },
    { header: t('pages.fee-history.colPaid'), accessor: r => r.paidAmount || r.amount || 0 },
  ];
}

export default function FeeHistoryReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [selectedStudent, setSelectedStudent] = useState('');
  const [search, setSearch] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([
      getDocs(query(collection(db, COLLECTIONS.STUDENTS), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'))),
      getDocs(query(collection(db, COLLECTIONS.CLASSES), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'))),
      getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
    ]).then(([sSnap, cSnap, setSnap]) => {
      setStudents(sSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
      const cm: Record<string, string> = {};
      cSnap.docs.forEach(d => { const data = d.data() as { nameBangla?: string; name: string }; cm[d.id] = data.nameBangla || data.name; });
      setClasses(cm);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    });
  }, [userData?.madrasahId]);

  const [fetchedFor, setFetchedFor] = useState('');
  const fetching = !!selectedStudent && fetchedFor !== selectedStudent;

  const fetchFees = useCallback(async () => {
    if (!userData?.madrasahId || !selectedStudent) return;
    const key = selectedStudent;
    const mid = userData.madrasahId;
    const sid = selectedStudent;
    await getDocs(query(
      collection(db, COLLECTIONS.STUDENT_FEES),
      where('madrasahId', '==', mid),
      where('studentId', '==', sid),
      where('status', '==', 'active'),
      orderBy('paymentDate', 'desc'),
    ))
      .then(snap => {
        setFees(snap.docs.map(d => ({ id: d.id, ...d.data() })) as FeeRecord[]);
      })
      .catch(async () => {
        // orderBy index নেই হলে fallback — client-side sort
        const snap = await getDocs(query(
          collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', mid),
          where('studentId', '==', sid),
          where('status', '==', 'active'),
        ));
        const data = snap.docs.map(d => ({ id: d.id, ...d.data() })) as FeeRecord[];
        data.sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || ''));
        setFees(data);
      })
      .finally(() => setFetchedFor(key));
  }, [userData, selectedStudent]);

  useEffect(() => {
    if (selectedStudent) fetchFees().catch(e => console.error(e));
  }, [fetchFees, selectedStudent]);

  const filteredStudents = students.filter(s =>
    !search || (s.nameBangla || s.name).toLowerCase().includes(search.toLowerCase()) ||
    s.studentId.toLowerCase().includes(search.toLowerCase())
  );

  const student = students.find(s => s.id === selectedStudent);
  const total = fees.reduce((sum, f) => sum + (f.paidAmount || f.amount || 0), 0);
  const waiver = fees.reduce((sum, f) => sum + (f.waiverAmount || 0), 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.fee-history.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.fee-history.subtitle')}</p>
          </div>
          {fees.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-fee-history"
                filename={`fee-history-${student?.studentId || selectedStudent}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={fees}
                columns={feeHistoryExcelColumns(t)}
              />
            </div>
          )}
        </div>

        {/* Student search */}
        <div className="print:hidden">
          <label className="block text-xs font-medium text-gray-600 mb-1">{t('pages.fee-history.selectStudentLabel')}</label>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.fee-history.searchStudentPlaceholder')}
              className="w-full max-w-sm pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          {search && (
            <div className="mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-40 overflow-y-auto max-w-sm">
              {filteredStudents.slice(0, 10).map(s => (
                <button key={s.id} onClick={() => { setSelectedStudent(s.id); setSearch(''); }}
                  className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-50 last:border-0">
                  <span className="font-medium">{s.nameBangla || s.name}</span>
                  <span className="text-gray-400 ml-2 text-xs">{s.studentId}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {student && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div><span className="text-gray-500">{t('pages.fee-history.infoNameLabel')}</span> <strong>{student.nameBangla || student.name}</strong></div>
              <div><span className="text-gray-500">{t('pages.fee-history.infoIdLabel')}</span> <span className="font-mono text-xs">{student.studentId}</span></div>
              <div><span className="text-gray-500">{t('pages.fee-history.infoClassLabel')}</span> {student.classId ? (classes[student.classId] || '—') : '—'}</div>
              <div><span className="text-gray-500">{t('pages.fee-history.infoFatherLabel')}</span> {student.fatherName || '—'}</div>
            </div>
          </div>
        )}

        {fees.length > 0 && (
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
              <p className="text-xl font-bold text-green-700">৳{total.toLocaleString()}</p>
              <p className="text-xs text-gray-500">{t('pages.fee-history.statTotalPaid')}</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 text-center">
              <p className="text-xl font-bold text-gray-700">{fees.length}</p>
              <p className="text-xs text-gray-500">{t('pages.fee-history.statTotalTransactions')}</p>
            </div>
            <div className="bg-white rounded-xl border border-yellow-200 p-4 text-center">
              <p className="text-xl font-bold text-yellow-700">৳{waiver.toLocaleString()}</p>
              <p className="text-xs text-gray-500">{t('pages.fee-history.statTotalWaiver')}</p>
            </div>
          </div>
        )}

        {fetching ? (
          <SkeletonList count={3} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : !selectedStudent ? (
          <div className="text-center py-12 text-gray-500">{t('pages.fee-history.promptSelectStudent')}</div>
        ) : fees.length === 0 ? (
          <EmptyState title={t('pages.fee-history.noFeeRecords')} />
        ) : (
          <div id="printable-fee-history" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.fee-history.colDate')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fee-history.colReceiptNo')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fee-history.colType')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fee-history.colMonthYear')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.fee-history.colAmount')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.fee-history.colWaiver')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.fee-history.colPaid')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {fees.map((f, i) => (
                  <tr key={f.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 text-gray-700">{f.paymentDate}</td>
                    <td className="px-4 py-3 text-gray-500 font-mono text-xs">{f.receiptNo || '—'}</td>
                    <td className="px-4 py-3 text-gray-700">{getFeeTypeLabel(t, f.feeType)}</td>
                    <td className="px-4 py-3 text-gray-600">{f.month ? `${f.month} ${f.year || ''}` : '—'}</td>
                    <td className="px-4 py-3 text-right text-gray-700">৳{(f.amount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-yellow-600">{f.waiverAmount ? `৳${f.waiverAmount.toLocaleString()}` : '—'}</td>
                    <td className="px-4 py-3 text-right font-medium text-green-700">৳{(f.paidAmount || f.amount || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200">
                  <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50" colSpan={5}>{t('pages.fee-history.totalLabel')}</td>
                  <td className="px-4 py-3 text-right">—</td>
                  <td className="px-4 py-3 text-right text-yellow-600">৳{waiver.toLocaleString()}</td>
                  <td className="px-4 py-3 text-right text-green-700">৳{total.toLocaleString()}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

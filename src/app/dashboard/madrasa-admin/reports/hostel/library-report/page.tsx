'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, BookOpen } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonGrid } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface LibIssue {
  id: string;
  bookId: string;
  bookTitle?: string;
  borrowerId: string;
  borrowerName?: string;
  borrowerType?: 'student' | 'teacher';
  issueDate: string;
  dueDate: string;
  returnDate?: string;
  fineAmount?: number;
  issueStatus: 'issued' | 'returned' | 'overdue';
}

interface LibBook {
  id: string;
  title: string;
  titleBangla?: string;
  author?: string;
  totalCopies?: number;
  availableCopies?: number;
  status: string;
}

interface LibraryExportRow {
  section: string;
  bookTitle: string;
  detail: string;
  date: string;
  amount: string;
  status: string;
}

type Translator = (k: string, values?: Record<string, string | number>) => string;

function libraryExcelColumns(t: Translator): ExportColumn<LibraryExportRow>[] {
  return [
    { header: t('pages.library-report.colSection'), accessor: r => r.section },
    { header: t('pages.library-report.colBookTitle'), accessor: r => r.bookTitle },
    { header: t('pages.library-report.colDetail'), accessor: r => r.detail },
    { header: t('pages.library-report.colDate'), accessor: r => r.date },
    { header: t('pages.library-report.colFineOrCopy'), accessor: r => r.amount },
    { header: t('pages.library-report.colStatus'), accessor: r => r.status },
  ];
}

function buildLibraryExportRows(t: Translator, issues: LibIssue[], books: LibBook[], today: string): LibraryExportRow[] {
  const rows: LibraryExportRow[] = issues.map(iss => {
    const isOvd = iss.issueStatus !== 'returned' && iss.dueDate < today;
    return {
      section: iss.issueStatus === 'returned' ? t('pages.library-report.sectionIssuedReturned') : isOvd ? t('pages.library-report.sectionOverdue') : t('pages.library-report.sectionIssuedOngoing'),
      bookTitle: iss.bookTitle || '—',
      detail: iss.borrowerName || '—',
      date: `${iss.issueDate} → ${iss.returnDate || iss.dueDate}`,
      amount: iss.fineAmount ? `৳${iss.fineAmount}` : '—',
      status: iss.issueStatus === 'returned' ? t('pages.library-report.statusReturned') : isOvd ? t('pages.library-report.statusOverdue') : t('pages.library-report.statusIssued'),
    };
  });
  books.forEach(book => {
    rows.push({
      section: t('pages.library-report.sectionCatalog'),
      bookTitle: book.titleBangla || book.title,
      detail: book.author || '—',
      date: '—',
      amount: t('pages.library-report.copiesLabel', { total: book.totalCopies || 1, available: book.availableCopies || 0 }),
      status: '—',
    });
  });
  return rows;
}

export default function LibraryReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [issues, setIssues] = useState<LibIssue[]>([]);
  const [books, setBooks] = useState<LibBook[]>([]);
  const [fetching, setFetching] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [activeTab, setActiveTab] = useState<'summary' | 'issues' | 'overdue' | 'catalog'>('summary');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const MONTHS = [
    t('pages.library-report.month1'), t('pages.library-report.month2'), t('pages.library-report.month3'), t('pages.library-report.month4'),
    t('pages.library-report.month5'), t('pages.library-report.month6'), t('pages.library-report.month7'), t('pages.library-report.month8'),
    t('pages.library-report.month9'), t('pages.library-report.month10'), t('pages.library-report.month11'), t('pages.library-report.month12'),
  ];

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;
      const mid = userData.madrasahId;

      const [issueSnap, bookSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.LIBRARY_ISSUES),
          where('madrasahId', '==', mid),
          where('issueDate', '>=', startDate),
          where('issueDate', '<=', endDate),
        )),
        getDocs(query(collection(db, COLLECTIONS.LIBRARY_BOOKS),
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
        )),
      ]);

      setIssues(issueSnap.docs.map(d => ({ id: d.id, ...d.data() })) as LibIssue[]);
      setBooks(bookSnap.docs.map(d => ({ id: d.id, ...d.data() })) as LibBook[]);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  const today = new Date().toISOString().slice(0, 10);
  const issued   = issues.filter(i => i.issueStatus === 'issued');
  const returned = issues.filter(i => i.issueStatus === 'returned');
  const overdue  = issues.filter(i => i.issueStatus !== 'returned' && i.dueDate < today);
  const totalFine = issues.reduce((s, i) => s + (i.fineAmount || 0), 0);

  const totalBooks    = books.length;
  const totalCopies   = books.reduce((s, b) => s + (b.totalCopies || 1), 0);
  const availCopies   = books.reduce((s, b) => s + (b.availableCopies || 0), 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.library-report.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.library-report.subtitle')}</p>
          </div>
          {issues.length > 0 && (
            <div className="ml-auto print:hidden">
              <ReportExportBar
                printableElementId="printable-library-report"
                filename={`library-report-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={buildLibraryExportRows(t, issues, books, today)}
                columns={libraryExcelColumns(t)}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-3 print:hidden">
          <select value={selectedMonth} onChange={e => setSelectedMonth(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {MONTHS.map((m, i) => <option key={i} value={i}>{m}</option>)}
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {[2024,2025,2026,2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.library-report.viewReportButton')}
          </button>
        </div>

        {fetching ? (
          <SkeletonGrid count={4} height="h-24" cols="grid-cols-2 sm:grid-cols-4" />
        ) : issues.length === 0 && books.length === 0 ? (
          <EmptyState icon={BookOpen} title={t('pages.library-report.selectMonthPrompt')} />
        ) : (
          <div id="printable-library-report" className="space-y-5">
            {/* Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: t('pages.library-report.statTotalIssue'),   value: issues.length,      color: 'border-blue-200 bg-blue-50 text-blue-700' },
                { label: t('pages.library-report.statReturned'),     value: returned.length,    color: 'border-green-200 bg-green-50 text-green-700' },
                { label: t('pages.library-report.statOverdue'), value: overdue.length,   color: 'border-red-200 bg-red-50 text-red-700' },
                { label: t('pages.library-report.statTotalFine'),    value: `৳${totalFine}`,    color: 'border-yellow-200 bg-yellow-50 text-yellow-700' },
                { label: t('pages.library-report.statTotalBookTypes'),  value: totalBooks,         color: 'border-purple-200 bg-purple-50 text-purple-700' },
                { label: t('pages.library-report.statTotalCopies'),        value: totalCopies,        color: 'border-gray-200 bg-gray-50 text-gray-700' },
                { label: t('pages.library-report.statAvailable'),   value: availCopies,       color: 'border-teal-200 bg-teal-50 text-teal-700' },
                { label: t('pages.library-report.statIssuedOut'),       value: totalCopies - availCopies, color: 'border-orange-200 bg-orange-50 text-orange-700' },
              ].map(item => (
                <div key={item.label} className={`rounded-xl border p-3 text-center ${item.color}`}>
                  <p className="text-xl font-bold">{item.value}</p>
                  <p className="text-xs mt-0.5">{item.label}</p>
                </div>
              ))}
            </div>

            {/* Tabs */}
            <div className="flex border-b border-gray-200 print:hidden">
              {([
                { key: 'summary', label: t('pages.library-report.tabSummary') },
                { key: 'issues',  label: t('pages.library-report.tabIssueList', { count: issued.length }) },
                { key: 'overdue', label: t('pages.library-report.tabOverdue', { count: overdue.length }), alert: overdue.length > 0 },
                { key: 'catalog', label: t('pages.library-report.tabCatalog', { count: books.length }) },
              ] as Array<{ key: string; label: string; alert?: boolean }>).map(tab => (
                <button key={tab.key} onClick={() => setActiveTab(tab.key as typeof activeTab)}
                  className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-1
                    ${activeTab === tab.key ? 'border-[#1B4F72] text-[#1B4F72]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
                  {tab.label}
                  {tab.alert && <span className="w-2 h-2 rounded-full bg-red-500 inline-block" />}
                </button>
              ))}
            </div>

            {/* Tab content */}
            {activeTab === 'summary' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-gray-200 p-4">
                  <h3 className="font-semibold text-gray-800 text-sm mb-3">{t('pages.library-report.issueVsReturnTitle')}</h3>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.totalIssueLabel')}</span> <strong>{issues.length}</strong></div>
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.returnedLabel')}</span> <span className="text-green-700 font-medium">{returned.length}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.stillOutLabel')}</span> <span className="text-blue-700 font-medium">{issued.length}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.overdueLabel')}</span> <span className="text-red-600 font-medium">{overdue.length}</span></div>
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-gray-200 p-4">
                  <h3 className="font-semibold text-gray-800 text-sm mb-3">{t('pages.library-report.fineTitle')}</h3>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.totalFineLabel')}</span> <strong className="text-yellow-700">৳{totalFine.toLocaleString()}</strong></div>
                    <div className="flex justify-between text-sm"><span className="text-gray-500">{t('pages.library-report.finedIssueLabel')}</span> <strong>{issues.filter(i => (i.fineAmount || 0) > 0).length}</strong></div>
                  </div>
                </div>
              </div>
            )}

            {(activeTab === 'issues' || activeTab === 'overdue') && (
              <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                      <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colBookTitle')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colReader')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colIssueDate')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colDueDate')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colReturnDate')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.library-report.colFine')}</th>
                      <th className="px-4 py-3 text-center">{t('pages.library-report.colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(activeTab === 'overdue' ? overdue : issued).map((iss, i) => {
                      const isOvd = iss.issueStatus !== 'returned' && iss.dueDate < today;
                      return (
                        <tr key={iss.id} className={`hover:bg-gray-50 group ${isOvd ? 'bg-red-50' : ''}`}>
                          <td className={`px-4 py-3 text-gray-400 sticky left-0 z-10 group-hover:bg-gray-50 ${isOvd ? 'bg-red-50' : 'bg-white'}`}>{i + 1}</td>
                          <td className="px-4 py-3 font-medium text-gray-900">{iss.bookTitle || '—'}</td>
                          <td className="px-4 py-3 text-gray-600">{iss.borrowerName || '—'}</td>
                          <td className="px-4 py-3 text-gray-600">{iss.issueDate}</td>
                          <td className="px-4 py-3 text-gray-600">{iss.dueDate}</td>
                          <td className="px-4 py-3 text-gray-600">{iss.returnDate || '—'}</td>
                          <td className="px-4 py-3 text-right text-yellow-700 font-medium">
                            {iss.fineAmount ? `৳${iss.fineAmount}` : '—'}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium
                              ${iss.issueStatus === 'returned' ? 'bg-green-100 text-green-700' :
                                isOvd ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}`}>
                              {iss.issueStatus === 'returned' ? t('pages.library-report.statusReturned') : isOvd ? t('pages.library-report.statusOverdue') : t('pages.library-report.statusIssued')}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'catalog' && (
              <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                      <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colBookTitle')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.library-report.colAuthor')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.library-report.colTotalCopies')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.library-report.colAvailableCopies')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {books.map((book, i) => (
                      <tr key={book.id} className="hover:bg-gray-50 group">
                        <td className="px-4 py-3 text-gray-400 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                        <td className="px-4 py-3 font-medium text-gray-900">{book.titleBangla || book.title}</td>
                        <td className="px-4 py-3 text-gray-600">{book.author || '—'}</td>
                        <td className="px-4 py-3 text-right text-gray-700">{book.totalCopies || 1}</td>
                        <td className="px-4 py-3 text-right">
                          <span className={`text-xs font-medium px-2 py-0.5 rounded-full
                            ${(book.availableCopies || 0) > 0 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                            {book.availableCopies || 0}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

'use client';

import { useState } from 'react';
import { Printer, FileDown, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useToast } from '@/components/ui/Toast';
import { exportReportPdf } from '@/lib/export/pdfExport';
import { exportExcel, exportCsv, ExportColumn } from '@/lib/export/tableExport';

interface ReportExportBarProps<T> {
  /** printable HTML ধারণকারী element-এর id */
  printableElementId: string;
  filename: string;
  madrasaNameBangla?: string;
  madrasaAddress?: string;
  logoDataUrl?: string;
  printedBy?: string;
  orientation?: 'portrait' | 'landscape';
  /** Excel/CSV-এর জন্য raw data + column mapping — না দিলে সেই বাটন দেখাবে না */
  rows?: T[];
  columns?: ExportColumn<T>[];
  /** কোনো data না থাকলে বাটন দেখানো হবে না */
  disabled?: boolean;
}

export function ReportExportBar<T>({
  printableElementId,
  filename,
  madrasaNameBangla,
  madrasaAddress,
  logoDataUrl,
  printedBy,
  orientation = 'portrait',
  rows,
  columns,
  disabled,
}: ReportExportBarProps<T>) {
  const tc = useTranslations('common');
  const { showToast } = useToast();
  // false = ready, true = printing চলছে
  const [printing, setPrinting] = useState(false);

  if (disabled) return null;

  const handlePdf = async () => {
    setPrinting(true);
    try {
      await exportReportPdf({
        elementId: printableElementId,
        filename,
        madrasaNameBangla,
        madrasaAddress,
        logoDataUrl,
        printedBy,
        orientation,
      });
    } catch {
      showToast('error', 'PDF তৈরিতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setPrinting(false);
    }
  };

  const btnClass =
    'flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {/* Print — browser native print dialog */}
      <button onClick={() => window.print()} className={btnClass}>
        <Printer size={15} /> {tc('print')}
      </button>

      {/* PDF — window.print() দিয়ে "Save as PDF" — Cloud Function নেই */}
      <button onClick={handlePdf} disabled={printing} className={btnClass}>
        {printing
          ? <Loader2 size={15} className="animate-spin" />
          : <FileDown size={15} />}
        {printing ? 'প্রস্তুত হচ্ছে...' : 'PDF'}
      </button>

      {rows && columns && (
        <>
          <button onClick={() => exportExcel(rows, columns, filename)} className={btnClass}>
            <FileSpreadsheet size={15} /> Excel
          </button>
          <button onClick={() => exportCsv(rows, columns, filename)} className={btnClass}>
            <FileText size={15} /> CSV
          </button>
        </>
      )}
    </div>
  );
}

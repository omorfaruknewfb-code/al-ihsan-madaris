'use client';

import { useState, useCallback, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, query, where, writeBatch, doc, serverTimestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { reserveStudentIdRange } from '@/lib/idCounters';
import { COLLECTIONS } from '@/constants/collections';
import { logAuditEvent } from '@/lib/auditLog';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { UploadCloud, Download, AlertTriangle, CheckCircle2, FileSpreadsheet } from 'lucide-react';

// ─── Blueprint M04 — Bulk Student CSV Import ───
// ⚠️ HARD RULE: একটি Row-এও ভুল থাকলে পুরো CSV বাতিল + Error Report (কোন Row-এ কী ভুল)

const REQUIRED_HEADERS = ['nameBangla', 'name', 'fatherName', 'motherName', 'phone', 'address', 'className', 'rollNo', 'admissionDate', 'gender', 'isOrphan'];

interface ClassOption { id: string; name: string; nameBangla?: string; }

interface ParsedRow {
  rowNum: number;
  nameBangla: string; name: string; fatherName: string; motherName: string;
  phone: string; address: string; className: string; rollNo: string;
  admissionDate: string; gender: string; isOrphan: string;
  classId?: string;
}

interface RowError { rowNum: number; errors: string[]; }

function parseCSV(text: string): string[][] {
  // সাধারণ CSV parser — quoted field ও comma সঠিকভাবে handle করে
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else field += c;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(f => f.trim() !== ''));
}

const PHONE_RE = /^01[0-9]{9}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function BulkStudentImportPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const t = useTranslations('student');
  const ti = useTranslations('student.import');
  const tc = useTranslations('common');

  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [rowErrors, setRowErrors] = useState<RowError[]>([]);
  const [validating, setValidating] = useState(true);
  const [importing, setImporting] = useState(true);
  const [importResult, setImportResult] = useState<{ count: number } | null>(null);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  useEffect(() => {
    (async () => {
      if (!userData?.madrasahId) return;
      const snap = await getDocs(query(collection(db, COLLECTIONS.CLASSES), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active')));
      setClasses(snap.docs.map(d => ({ id: d.id, name: d.data().name, nameBangla: d.data().nameBangla })));
    })();
  }, [userData?.madrasahId]);

  const downloadTemplate = () => {
    const header = REQUIRED_HEADERS.join(',');
    const example = 'মোহাম্মদ রফিক,Mohammad Rafiq,আব্দুল করিম,রাশিদা বেগম,01712345678,"ঢাকা, বাংলাদেশ",ষষ্ঠ শ্রেণি,12,2026-01-15,male,no';
    const csv = header + '\n' + example;
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'student-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const resolveClassId = useCallback((className: string): string | undefined => {
    const target = className.trim().toLowerCase();
    const match = classes.find(c => (c.nameBangla || '').trim().toLowerCase() === target || (c.name || '').trim().toLowerCase() === target);
    return match?.id;
  }, [classes]);

  const validateRows = useCallback((rows: ParsedRow[]): RowError[] => {
    const errors: RowError[] = [];
    const seenRollPerClass = new Map<string, number>(); // 'classId|rollNo' -> rowNum (duplicate-in-file check)
    const seenPhones = new Map<string, number>();

    for (const r of rows) {
      const errs: string[] = [];
      if (!r.nameBangla.trim()) errs.push(ti('errNameBanglaRequired'));
      if (!r.fatherName.trim()) errs.push(ti('errFatherNameRequired'));
      if (!r.motherName.trim()) errs.push(ti('errMotherNameRequired'));
      if (!PHONE_RE.test(r.phone.trim())) errs.push(ti('errPhoneInvalid'));
      if (!r.className.trim()) errs.push(ti('errClassRequired'));
      else {
        const cid = resolveClassId(r.className);
        if (!cid) errs.push(ti('errClassNotFound', { className: r.className }));
        else r.classId = cid;
      }
      if (!r.rollNo.trim()) errs.push(ti('errRollRequired'));
      if (!DATE_RE.test(r.admissionDate.trim())) errs.push(ti('errDateInvalid'));
      const genderVal = r.gender.trim().toLowerCase();
      if (!['male', 'female', 'ছাত্র', 'ছাত্রী'].includes(genderVal)) errs.push(ti('errGenderInvalid'));

      if (r.classId && r.rollNo.trim()) {
        const key = `${r.classId}|${r.rollNo.trim()}`;
        if (seenRollPerClass.has(key)) errs.push(ti('errDuplicateRoll', { roll: r.rollNo, row: seenRollPerClass.get(key)! }));
        else seenRollPerClass.set(key, r.rowNum);
      }
      if (PHONE_RE.test(r.phone.trim())) {
        if (seenPhones.has(r.phone.trim())) errs.push(ti('errDuplicatePhone', { row: seenPhones.get(r.phone.trim())! }));
        else seenPhones.set(r.phone.trim(), r.rowNum);
      }

      if (errs.length > 0) errors.push({ rowNum: r.rowNum, errors: errs });
    }
    return errors;
  }, [resolveClassId, ti]);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setImportResult(null);
    try {
      const text = await file.text();
      const rows = parseCSV(text);
      if (rows.length < 2) { showToast('error', ti('noDataInCsv')); setValidating(false); return; }
      const header = rows[0].map(h => h.trim());
      const missing = REQUIRED_HEADERS.filter(h => !header.includes(h));
      if (missing.length > 0) {
        showToast('error', ti('missingColumns', { columns: missing.join(', ') }));
        setValidating(false);
        return;
      }
      const idx = (name: string) => header.indexOf(name);
      const dataRows: ParsedRow[] = rows.slice(1).map((r, i) => ({
        rowNum: i + 2, // header = row 1
        nameBangla: r[idx('nameBangla')] || '',
        name: r[idx('name')] || '',
        fatherName: r[idx('fatherName')] || '',
        motherName: r[idx('motherName')] || '',
        phone: r[idx('phone')] || '',
        address: r[idx('address')] || '',
        className: r[idx('className')] || '',
        rollNo: r[idx('rollNo')] || '',
        admissionDate: r[idx('admissionDate')] || '',
        gender: r[idx('gender')] || '',
        isOrphan: r[idx('isOrphan')] || 'no',
      }));
      const errors = validateRows(dataRows);
      setParsedRows(dataRows);
      setRowErrors(errors);
      if (errors.length > 0) {
        showToast('error', ti('rowsFoundErrors', { count: errors.length }));
      } else {
        showToast('success', ti('rowsValidated', { count: dataRows.length }));
      }
    } catch (e) {
      console.error(e);
      showToast('error', ti('csvReadError'));
    } finally {
      setValidating(false);
    }
  };

  const handleImport = async () => {
    if (!userData?.madrasahId || parsedRows.length === 0 || rowErrors.length > 0) return;
    try {
      const mid = userData.madrasahId;
      const year = new Date().getFullYear();
      // বাগ ফিক্স — আগে getCountFromServer() দিয়ে শুরুর serial বের করা হতো, কোনো
      // lock ছাড়াই। এই import চলাকালীন অন্য কেউ (single admission বা আরেকটা bulk
      // import) ছাত্র যোগ করলে দুইজনেই একই serial range পেতে পারতেন। এখন পুরো
      // batch-এর জন্য প্রয়োজনীয় range একসাথে atomically reserve করা হচ্ছে।
      let serial = await reserveStudentIdRange(mid, year, parsedRows.length);

      // Firestore Batched Write — max 500 ops per batch (Blueprint R05)
      // বাগ ফিক্স — Blueprint M04: "একটি Row-এও ভুল থাকলে পুরো CSV বাতিল" (all-or-nothing)।
      // আগে ৪৫০+ row-এর CSV একাধিক আলাদা batch.commit()-এ ভাগ হতো — প্রতিটি
      // আলাদা atomic transaction, তাই ২য় chunk ব্যর্থ হলে ১ম chunk-এর ছাত্ররা
      // partial import হিসেবে থেকে যেত, কোনো rollback ছিল না। এখন প্রতিটি
      // chunk-এর committed doc ref ট্র্যাক করা হয় — কোনো chunk ব্যর্থ হলে
      // ইতিমধ্যে তৈরি সব ছাত্র soft-delete করে (R02 — Hard Delete নিষিদ্ধ,
      // status:'deleted' flag দিয়ে) পুরো import বাতিল করা হয়।
      const CHUNK = 450;
      const committedRefs: ReturnType<typeof doc>[] = [];
      let failedAtChunk = false;

      for (let i = 0; i < parsedRows.length; i += CHUNK) {
        const chunk = parsedRows.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        const chunkRefs: ReturnType<typeof doc>[] = [];
        for (const r of chunk) {
          serial += 1;
          const studentId = `STU-${year}-${String(serial).padStart(3, '0')}`;
          const cls = classes.find(c => c.id === r.classId);
          const ref = doc(collection(db, COLLECTIONS.STUDENTS));
          const genderVal = ['male', 'ছাত্র'].includes(r.gender.trim().toLowerCase()) ? 'male' : 'female';
          batch.set(ref, {
            studentId,
            nameBangla: r.nameBangla.trim(),
            name: r.name.trim(),
            fatherName: r.fatherName.trim(),
            motherName: r.motherName.trim(),
            phone: r.phone.trim(),
            address: r.address.trim(),
            classId: r.classId,
            className: cls?.nameBangla || cls?.name || r.className,
            rollNo: r.rollNo.trim(),
            admissionDate: r.admissionDate.trim(),
            gender: genderVal,
            isOrphan: ['yes', 'হ্যাঁ', 'true'].includes(r.isOrphan.trim().toLowerCase()),
            akhlaqRating: 'good',
            madrasahId: mid,
            status: 'active',
            createdAt: serverTimestamp(),
            createdBy: userData.id,
            updatedAt: serverTimestamp(),
            updatedBy: userData.id,
          });
          chunkRefs.push(ref);
        }
        try {
          await batch.commit();
          committedRefs.push(...chunkRefs);
        } catch (chunkError) {
          console.error('Bulk import chunk failed:', chunkError);
          failedAtChunk = true;
          break;
        }
      }

      if (failedAtChunk) {
        // Rollback — ইতিমধ্যে committed সব ছাত্র soft-delete (R02: হার্ড ডিলিট নিষিদ্ধ)
        const ROLLBACK_CHUNK = 450;
        for (let i = 0; i < committedRefs.length; i += ROLLBACK_CHUNK) {
          const rollbackBatch = writeBatch(db);
          for (const ref of committedRefs.slice(i, i + ROLLBACK_CHUNK)) {
            rollbackBatch.update(ref, {
              status: 'deleted',
              rollbackReason: 'bulk_import_partial_failure',
              updatedAt: serverTimestamp(),
              updatedBy: userData.id,
            });
          }
          await rollbackBatch.commit();
        }
        await logAuditEvent({
          madrasahId: mid, action: 'bulk_student_import_rolled_back', severity: 'critical',
          performedBy: userData.id,
          targetCollection: COLLECTIONS.STUDENTS,
          details: { fileName, attemptedCount: parsedRows.length, rolledBackCount: committedRefs.length },
        });
        showToast('error', ti('importRolledBack'));
        return;
      }

      await logAuditEvent({
        madrasahId: mid, action: 'bulk_student_import', performedBy: userData.id,
        targetCollection: COLLECTIONS.STUDENTS,
        details: { fileName, importedCount: parsedRows.length },
      });

      setImportResult({ count: parsedRows.length });
      showToast('success', ti('importSuccess', { count: parsedRows.length }));
      setParsedRows([]);
      setRowErrors([]);
      setFileName('');
    } catch (e) {
      console.error(e);
      showToast('error', ti('importFailed'));
    } finally {
      setImporting(false);
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center">{tc('loading')}</div>;

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto px-4 py-6">
        <div className="mb-6">
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><FileSpreadsheet size={22} className="text-[#1B4F72]" /> {ti('pageTitle')}</h1>
          <p className="text-sm text-gray-500 mt-1">{ti('pageSubtitle')}</p>
        </div>

        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 mb-4">
          <button onClick={downloadTemplate} className="inline-flex items-center gap-2 text-sm text-[#1B4F72] font-medium hover:underline mb-2 py-2.5 min-h-[44px]">
            <Download size={16} /> {ti('downloadTemplate')}
          </button>

          <label className="flex flex-col items-center justify-center border-2 border-dashed border-gray-300 rounded-xl py-10 cursor-pointer hover:border-[#1B4F72] transition-colors">
            <UploadCloud size={32} className="text-gray-400 mb-2" />
            <span className="text-sm text-gray-600">{fileName || ti('dropzoneLabel')}</span>
            <input type="file" accept=".csv" className="hidden" onChange={e => e.target.files?.[0] && handleFile(e.target.files[0])} />
          </label>

          {validating && <p className="text-sm text-gray-500 mt-3">{ti('validating')}</p>}
        </div>

        {rowErrors.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-5 mb-4">
            <div className="flex items-center gap-2 mb-3 text-red-700 font-semibold">
              <AlertTriangle size={18} /> {ti('errorReportTitle', { count: rowErrors.length })}
            </div>
            <div className="table-wrapper max-h-80 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-red-100 text-red-800 sticky top-0">
                  <tr><th className="px-3 py-2 text-left sticky left-0 z-10 bg-red-100">{ti('colRow')}</th><th className="px-3 py-2 text-left">{ti('colIssue')}</th></tr>
                </thead>
                <tbody className="divide-y divide-red-100">
                  {rowErrors.map(re => (
                    <tr key={re.rowNum} className="group">
                      <td className="px-3 py-2 font-mono sticky left-0 z-10 bg-red-50 group-hover:bg-red-100">{re.rowNum}</td>
                      <td className="px-3 py-2">{re.errors.join('; ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-red-600 mt-3">{ti('fixAndReupload')}</p>
          </div>
        )}

        {parsedRows.length > 0 && rowErrors.length === 0 && (
          <div className="bg-green-50 border border-green-200 rounded-xl p-5 mb-4">
            <div className="flex items-center gap-2 mb-3 text-green-700 font-semibold">
              <CheckCircle2 size={18} /> {ti('readySummary', { count: parsedRows.length })}
            </div>
            <div className="table-wrapper max-h-60 overflow-y-auto mb-4">
              <table className="w-full text-xs">
                <thead className="bg-green-100 text-green-800 sticky top-0">
                  <tr><th className="px-3 py-2 text-left sticky left-0 z-10 bg-green-100">{ti('colRow')}</th><th className="px-3 py-2 text-left">{t('name')}</th><th className="px-3 py-2 text-left">{t('class')}</th><th className="px-3 py-2 text-left">{t('rollShort')}</th></tr>
                </thead>
                <tbody className="divide-y divide-green-100">
                  {parsedRows.map(r => (
                    <tr key={r.rowNum} className="group">
                      <td className="px-3 py-2 font-mono sticky left-0 z-10 bg-green-50 group-hover:bg-green-100">{r.rowNum}</td>
                      <td className="px-3 py-2">{r.nameBangla}</td>
                      <td className="px-3 py-2">{r.className}</td>
                      <td className="px-3 py-2">{r.rollNo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button onClick={handleImport} disabled={importing}
              className="w-full bg-[#1B4F72] text-white py-3 min-h-[44px] rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50">
              {importing ? ti('importing') : ti('importButton', { count: parsedRows.length })}
            </button>
          </div>
        )}

        {importResult && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 text-center">
            <CheckCircle2 size={28} className="mx-auto text-blue-600 mb-2" />
            <p className="text-sm text-blue-800 font-medium">{ti('resultSuccess', { count: importResult.count })}</p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

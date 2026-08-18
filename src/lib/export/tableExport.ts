/**
 * Blueprint R09/M21 — Excel ও CSV Export (৩২টি Report)
 * Library: xlsx (SheetJS) — Unicode বাংলা এখানে সরাসরি ঠিকভাবে কাজ করে
 * (Excel/CSV নিজেই টেক্সট রেন্ডার করে না — শুধু ডেটা রাখে, তাই PDF-এর মতো
 * font-shaping সমস্যা এখানে নেই)।
 */
import * as XLSX from 'xlsx';

export interface ExportColumn<T> {
  header: string; // বাংলা column header
  accessor: (row: T) => string | number;
}

function toSheetData<T>(rows: T[], columns: ExportColumn<T>[]): (string | number)[][] {
  const header = columns.map(c => c.header);
  const body = rows.map(row => columns.map(c => c.accessor(row)));
  return [header, ...body];
}

export function exportExcel<T>(rows: T[], columns: ExportColumn<T>[], filename: string, sheetName = 'Report') {
  const data = toSheetData(rows, columns);
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(workbook, `${filename}.xlsx`);
}

export function exportCsv<T>(rows: T[], columns: ExportColumn<T>[], filename: string) {
  const data = toSheetData(rows, columns);
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  // UTF-8 BOM যোগ করা হচ্ছে — Excel-এ বাংলা CSV খোলার সময় mojibake রোধে বাধ্যতামূলক
  const csv = '\uFEFF' + XLSX.utils.sheet_to_csv(worksheet);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

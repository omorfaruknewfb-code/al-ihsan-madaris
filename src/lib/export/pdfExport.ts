/**
 * Blueprint R09/M21 — PDF Export (৩২টি Report)
 *
 * পদ্ধতি: browser-এর native window.print() — Cloud Function বাদ দেওয়া হয়েছে।
 *
 * কারণ:
 *  ১. Firebase Spark Plan-এ Cloud Functions চলে না (শূন্য খরচে deploy-এর জন্য)।
 *  ২. Browser print dialog বাংলা font সঠিকভাবে render করে (Chromium engine)।
 *  ৩. globals.css-এ @media print rules ইতিমধ্যে আছে (sidebar/topbar hide,
 *     print-header show, card shadow remove)।
 *  ৪. "Print to PDF" option সব desktop browser-এ built-in।
 *
 * ব্যবহার: ReportExportBar-এ exportReportPdf() call করলে browser print dialog
 * খুলবে — User "Save as PDF" বা "Microsoft Print to PDF" বেছে নেবেন।
 *
 * orientation: 'landscape' হলে @page CSS rule inject করে print করা হয়।
 */

export interface ExportPdfParams {
  /** printable HTML ধারণকারী element-এর id */
  elementId: string;
  /** ফাইলের নাম — window.print()-এ সরাসরি ব্যবহার হয় না, ভবিষ্যতের জন্য রাখা */
  filename: string;
  madrasaNameBangla?: string;
  madrasaAddress?: string;
  logoDataUrl?: string;
  printedBy?: string;
  orientation?: 'portrait' | 'landscape';
}

/**
 * Printable element verify করে browser print dialog খোলে।
 * orientation='landscape' হলে একটি temporary <style> inject করে
 * @page { size: A4 landscape } — print শেষে সরিয়ে দেওয়া হয়।
 */
export async function exportReportPdf(params: ExportPdfParams): Promise<void> {
  const el = document.getElementById(params.elementId);
  if (!el) {
    throw new Error(`Printable element "${params.elementId}" পাওয়া যায়নি`);
  }

  let styleEl: HTMLStyleElement | null = null;

  if (params.orientation === 'landscape') {
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-print-orientation', 'landscape');
    styleEl.textContent = '@page { size: A4 landscape; margin: 12mm; }';
    document.head.appendChild(styleEl);
  }

  try {
    window.print();
  } finally {
    // print dialog বন্ধ হওয়ার পর temporary style সরানো
    if (styleEl) {
      // setTimeout — print dialog synchronous হওয়ায় finally-তে সরালে
      // কিছু browser-এ print শুরুর আগেই সরে যায়
      setTimeout(() => {
        styleEl?.parentNode?.removeChild(styleEl!);
      }, 1000);
    }
  }
}

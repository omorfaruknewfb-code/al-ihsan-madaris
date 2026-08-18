/**
 * Blueprint R09/M21 — PDF Export (৩২টি Report)
 *
 * সিদ্ধান্ত (২০২৬-০৭, owner-approved): jsPDF + SutonnyMJ/Kalpurush-এর বদলে
 * headless Chromium (Puppeteer) দিয়ে HTML → PDF। কারণ: jsPDF সরাসরি Unicode
 * font বসালে বাংলা conjunct/matra ভেঙে যায় (client-side POC-এ প্রমাণিত —
 * "মাদারিস" → "মাদারসি" ইত্যাদি), কারণ jsPDF-এ কোনো complex-script shaping
 * নেই। ব্রাউজার ইঞ্জিন (Chromium)-এর নিজস্ব শেপিং ইঞ্জিন ব্যবহার করে সঠিক
 * রেন্ডার নিশ্চিত করা হচ্ছে — একই HTML যা ইতিমধ্যে window.print()-এ সঠিকভাবে
 * দেখাচ্ছে, সেটাই এখানে PDF-এ রূপান্তরিত হয় (duplicate layout logic নেই)।
 *
 * Font: Noto Sans Bengali (SIL Open Font License — লাইসেন্স-নিরাপদ,
 * ইতিমধ্যে UI-তে ব্যবহৃত) — SutonnyMJ/Kalpurush-এর লাইসেন্স অস্পষ্ট থাকায়
 * পরিবর্তন করা হয়েছে।
 */
import * as functions from 'firebase-functions';
import puppeteer, { Browser } from 'puppeteer';
import { NOTO_SANS_BENGALI_BASE64 } from './assets/notoSansBengaliFont';
import { withSentryCallable } from './sentry';

const MAX_HTML_LENGTH = 2_000_000; // ~2MB safety cap — Blueprint ৫.৪ বড় রিপোর্ট Cloud Function-এই যাচ্ছে

let cachedBrowser: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (cachedBrowser && cachedBrowser.connected) return cachedBrowser;
  cachedBrowser = await puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });
  return cachedBrowser;
}

/**
 * পাঠানো HTML fragment-কে একটি সম্পূর্ণ, self-contained HTML document-এ মোড়ে
 * — Noto Sans Bengali font embed (base64, নেটওয়ার্ক নির্ভরতা ছাড়াই) সহ,
 * এবং Blueprint v1.1 ২.৮ অনুযায়ী Header (Logo+মাদ্রাসার নাম+ঠিকানা) ও Footer
 * (Page number + Print date/time + Printed by) যোগ করে।
 */
function buildFullHtml(params: {
  bodyHtml: string;
  madrasaNameBangla?: string;
  madrasaAddress?: string;
  logoDataUrl?: string;
  printedBy?: string;
}): string {
  const { bodyHtml, madrasaNameBangla, madrasaAddress, logoDataUrl, printedBy } = params;
  const printDate = new Date().toLocaleString('bn-BD', { dateStyle: 'medium', timeStyle: 'short' });

  return `<!DOCTYPE html>
<html lang="bn">
<head>
<meta charset="UTF-8" />
<style>
  @font-face {
    font-family: 'NotoBengali';
    src: url(data:font/ttf;base64,${NOTO_SANS_BENGALI_BASE64}) format('truetype');
    font-weight: normal;
    font-style: normal;
  }
  * { box-sizing: border-box; }
  body {
    font-family: 'NotoBengali', sans-serif;
    font-size: 12px;
    color: #1A1A2E;
    margin: 0;
    padding: 0 12mm;
  }
  .pdf-header {
    display: flex;
    align-items: center;
    gap: 10px;
    border-bottom: 2px solid #1B4F72;
    padding: 10px 0;
    margin-bottom: 12px;
  }
  .pdf-header img { height: 42px; width: 42px; object-fit: contain; }
  .pdf-header h1 { font-size: 16px; color: #1B4F72; margin: 0; }
  .pdf-header p { font-size: 10px; color: #6C757D; margin: 2px 0 0; }
  .pdf-footer {
    position: fixed;
    bottom: 0; left: 12mm; right: 12mm;
    font-size: 9px; color: #6C757D;
    border-top: 1px solid #E5E7EB;
    padding-top: 4px;
    display: flex; justify-content: space-between;
  }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #D1D5DB; padding: 5px 7px; text-align: left; font-size: 11px; }
  th { background: #1B4F72; color: #fff; }
</style>
</head>
<body>
  ${madrasaNameBangla ? `
  <div class="pdf-header">
    ${logoDataUrl ? `<img src="${logoDataUrl}" />` : ''}
    <div>
      <h1>${madrasaNameBangla}</h1>
      ${madrasaAddress ? `<p>${madrasaAddress}</p>` : ''}
    </div>
  </div>` : ''}
  ${bodyHtml}
  <div class="pdf-footer">
    <span>${printedBy ? `Printed by: ${printedBy}` : ''}</span>
    <span>${printDate}</span>
  </div>
</body>
</html>`;
}

/**
 * Callable Cloud Function — যেকোনো Report page থেকে ডাকা যাবে।
 * madrasahId isolation: শুধু নিজের madrasahId-এর জন্য কল করা যাবে
 * (client নিজের auth token-এর madrasahId ব্যবহার করে — server আলাদা করে
 * data-fetch করে না, শুধু client-rendered HTML → PDF রূপান্তর করে, তাই
 * cross-tenant data-leak ঝুঁকি নেই — data আগেই client-side নিরাপদভাবে
 * fetch হয়ে এসেছে)।
 */
export const generateReportPdf = functions
  .region('asia-south1')
  .runWith({ memory: '1GB', timeoutSeconds: 60 })
  .https.onCall(withSentryCallable('generateReportPdf', async (data: Record<string, unknown>, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
    }

    const bodyHtml = typeof data.html === 'string' ? data.html : '';
    const filename = typeof data.filename === 'string' ? data.filename : 'report';
    const madrasaNameBangla = typeof data.madrasaNameBangla === 'string' ? data.madrasaNameBangla : undefined;
    const madrasaAddress = typeof data.madrasaAddress === 'string' ? data.madrasaAddress : undefined;
    const logoDataUrl = typeof data.logoDataUrl === 'string' ? data.logoDataUrl : undefined;
    const printedBy = typeof data.printedBy === 'string' ? data.printedBy : undefined;
    const orientation = data.orientation === 'landscape' ? 'landscape' : 'portrait';

    if (!bodyHtml) {
      throw new functions.https.HttpsError('invalid-argument', 'html আবশ্যক');
    }
    if (bodyHtml.length > MAX_HTML_LENGTH) {
      throw new functions.https.HttpsError(
        'invalid-argument',
        'রিপোর্ট অনেক বড় — ফিল্টার করে ছোট করুন (Blueprint R04 pagination দেখুন)',
      );
    }

    const fullHtml = buildFullHtml({ bodyHtml, madrasaNameBangla, madrasaAddress, logoDataUrl, printedBy });

    let page;
    try {
      const browser = await getBrowser();
      page = await browser.newPage();
      await page.setContent(fullHtml, { waitUntil: 'load', timeout: 30000 });
      const pdfBuffer = await page.pdf({
        format: 'A4',
        landscape: orientation === 'landscape',
        printBackground: true,
        margin: { top: '10mm', bottom: '14mm', left: '0', right: '0' },
      });
      return { pdfBase64: Buffer.from(pdfBuffer).toString('base64'), filename };
    } catch (error) {
      functions.logger.error('generateReportPdf ব্যর্থ হয়েছে', error);
      throw new functions.https.HttpsError('internal', 'PDF তৈরিতে সমস্যা হয়েছে — আবার চেষ্টা করুন');
    } finally {
      if (page) await page.close();
    }
  }));

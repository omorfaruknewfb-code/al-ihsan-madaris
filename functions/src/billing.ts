/**
 * Blueprint v1.0 M02 — Firebase Cost Monitor Widget-এর জন্য প্রকৃত GCP Billing
 * ডেটা আনার ফাংশন। আগে এই মান সবসময় ০ (placeholder) ছিল।
 *
 * কেন সরাসরি Cloud Billing Budget API না ব্যবহার করে BigQuery Billing Export:
 * Cloud Billing API (billingAccounts.budgets.get) ব্যবহার করতে হলে সার্ভিস
 * অ্যাকাউন্টকে "Billing Account Viewer" role দিতে হয় — এটা organization-level,
 * অত্যন্ত broad permission (পুরো GCP Billing Account-এর সব তথ্য দেখতে পারে,
 * শুধু এই একটা প্রজেক্টের খরচ না)। এর বদলে BigQuery Billing Export পদ্ধতি
 * ব্যবহার করা হয়েছে, যেখানে সার্ভিস অ্যাকাউন্টকে শুধু নির্দিষ্ট BigQuery
 * dataset-এ "BigQuery Data Viewer" access দিলেই যথেষ্ট — least-privilege।
 *
 * ⚠️ SETUP (GCP Console-এ একবার ম্যানুয়ালি করতে হবে — Cloud Function থেকে
 * স্বয়ংক্রিয়ভাবে চালু করা যায় না, এটা Billing Account owner-এর অনুমতি লাগে):
 *   ১. GCP Console → Billing → Billing export → BigQuery export → Enable
 *      "Detailed usage cost" export, একটা dataset বেছে নিন (যেমন: billing_export)
 *   ২. সেই dataset-এ Cloud Function-এর service account
 *      ({project-id}@appspot.gserviceaccount.com)-কে "BigQuery Data Viewer" role দিন
 *   ৩. Firebase Functions config সেট করুন:
 *      firebase functions:config:set billing.project_id="YOUR_GCP_PROJECT_ID" \
 *                                    billing.dataset="billing_export" \
 *                                    billing.table="gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX"
 *      (টেবিলের নাম BigQuery dataset-এ গিয়ে দেখে নিতে হবে — export enable করার
 *      কিছুক্ষণ পর টেবিল তৈরি হয়)
 *
 *   এই কনফিগ সেট না থাকলে ফাংশনটি gracefully placeholder mode-এ fall back করে
 *   (error throw করে না, Cloud Function fail করবে না) — isPlaceholder: true থাকবে।
 */
import * as functions from 'firebase-functions';
import { BigQuery } from '@google-cloud/bigquery';

export interface BillingSnapshot {
  estimatedMonthlyCostUsd: number;
  costByService: Record<string, number>;
  isPlaceholder: boolean;
  billingDataAsOf?: string;
}

function getBillingConfig(): { projectId: string; dataset: string; table: string } | null {
  const cfg = functions.config().billing as { project_id?: string; dataset?: string; table?: string } | undefined;
  const projectId = process.env.BILLING_PROJECT_ID || cfg?.project_id;
  const dataset = process.env.BILLING_DATASET || cfg?.dataset;
  const table = process.env.BILLING_TABLE || cfg?.table;
  if (!projectId || !dataset || !table) return null;
  return { projectId, dataset, table };
}

/**
 * চলতি মাসের এখন পর্যন্ত মোট খরচ (USD) এবং service-ভিত্তিক breakdown আনে।
 * BigQuery Billing Export টেবিলের standard schema ব্যবহার করে
 * (cost, currency, usage_start_time, service.description ফিল্ড)।
 */
export async function fetchGcpBillingSnapshot(): Promise<BillingSnapshot> {
  const config = getBillingConfig();

  if (!config) {
    // Billing export কনফিগার করা নেই — placeholder mode (আগের আচরণ অপরিবর্তিত)
    return { estimatedMonthlyCostUsd: 0, costByService: {}, isPlaceholder: true };
  }

  try {
    const bigquery = new BigQuery({ projectId: config.projectId });

    const query = `
      SELECT
        service.description AS service_name,
        SUM(cost) AS total_cost
      FROM \`${config.projectId}.${config.dataset}.${config.table}\`
      WHERE
        DATE(usage_start_time) >= DATE_TRUNC(CURRENT_DATE(), MONTH)
        AND DATE(usage_start_time) < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)
      GROUP BY service_name
      ORDER BY total_cost DESC
    `;

    const [rows] = await bigquery.query({ query, location: 'US' });

    const costByService: Record<string, number> = {};
    let estimatedMonthlyCostUsd = 0;
    for (const row of rows as Array<{ service_name: string; total_cost: number }>) {
      const cost = Number(row.total_cost) || 0;
      costByService[row.service_name] = Math.round(cost * 100) / 100;
      estimatedMonthlyCostUsd += cost;
    }

    return {
      estimatedMonthlyCostUsd: Math.round(estimatedMonthlyCostUsd * 100) / 100,
      costByService,
      isPlaceholder: false,
      billingDataAsOf: new Date().toISOString(),
    };
  } catch (error) {
    // BigQuery query ব্যর্থ হলে (permission/table না থাকা ইত্যাদি) পুরো Cloud
    // Function fail করা উচিত না — placeholder mode-এ fall back করে, কিন্তু
    // error লগ করে যাতে ধরা পড়ে (Sentry wrapper উপরের স্তরে এটা ধরবে না,
    // তাই এখানে নিজেই লগ করা হচ্ছে)
    functions.logger.error('GCP Billing snapshot ব্যর্থ হয়েছে — placeholder-এ fall back করা হচ্ছে', error);
    return { estimatedMonthlyCostUsd: 0, costByService: {}, isPlaceholder: true };
  }
}

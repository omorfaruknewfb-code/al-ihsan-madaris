/**
 * আল-ইহসান মাদারিস — Firebase Cloud Functions
 * Blueprint v1.0 M24 Security & Backup
 *
 * এই প্রজেক্ট সম্পূর্ণভাবে Firebase Spark (ফ্রি) Plan-এ চলার জন্য ডিজাইন করা —
 * তাই Cloud Functions এখানে ঐচ্ছিক, শুধু Scheduled Function-গুলোই আছে (যেগুলো
 * Blaze Plan activate করলে সক্রিয় হবে)। সব client-facing feature (User তৈরি,
 * SMS notification, ইত্যাদি) Vercel API Route দিয়ে করা — কোনো Blaze লাগে না।
 *
 * Functions:
 *  1. dailyBackup            — রাতে Firebase Export → GCS (Blueprint v1.0 §8.11)
 *  2. checkTrialExpiry       — প্রতি ঘণ্টায় Trial status check (Blueprint v1.2 §3.4)
 *  3. checkSubscription      — প্রতিদিন Subscription expiry check (Blueprint v1.0 §8.8)
 *  4. syncResultsRetry       — Failed result sync retry (Blueprint v1.0 §8.9)
 *  5. collectCostSnapshot    — Firebase ব্যবহার/খরচ Snapshot, দিনে একবার (Blueprint v1.0 M02)
 *  6. cleanupSyncedQueue     — পুরনো synced offline-queue entry পরিষ্কার (Blueprint v1.3)
 *  7. purgeDeletedDocuments  — M20 soft-deleted document-এর Storage ফাইল ৯০ দিন পরে purge (Batch 3 audit #4)
 *
 * নোট: M04 (ভর্তি SMS), M05 (অনুপস্থিতি SMS), M11 (ফি Reminder SMS) — তিনটাই
 * Vercel API Route দিয়ে করা হয়েছে (src/app/api/notify/*, src/app/api/fees/
 * send-reminder), Cloud Function নয় — শূন্য-খরচ (Spark Plan) লক্ষ্য বজায়
 * রাখতে। বিস্তারিত ব্যাখ্যা নিচে ফাইলের শেষে।
 */

import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { withSentryCallable, withSentryScheduled } from './sentry';
import { fetchGcpBillingSnapshot } from './billing';

admin.initializeApp();
const db = admin.firestore();

// Blueprint R09/M21 — PDF Export (headless Chromium — সঠিক বাংলা shaping, দেখুন pdf.ts)
export { generateReportPdf } from './pdf';

// ─────────────────────────────────────────────────────────────────────────────
// 1. DAILY BACKUP — রাত ২টায় (Blueprint v1.0 §8.11)
//    Firebase Firestore Export → Google Cloud Storage
//    Retention: ৩০ দিন (GCS Lifecycle Rule দিয়ে auto-delete)
// ─────────────────────────────────────────────────────────────────────────────
export const dailyBackup = functions
  .region('asia-south1') // Mumbai — Bangladesh-এর কাছে
  .pubsub
  .schedule('0 2 * * *') // রাত ২টা (Bangladesh Standard Time = UTC+6, so 2AM BST = 8PM UTC previous day)
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('dailyBackup', async () => {
    const projectId = process.env.GCLOUD_PROJECT || admin.instanceId().app.options.projectId;
    if (!projectId) {
      console.error('Project ID not found');
      return null;
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const bucket = `gs://${projectId}-backups`;
    const outputPrefix = `backups/${timestamp}`;

    try {
      // Use Firestore Admin to export
      const client = new admin.firestore.v1.FirestoreAdminClient();
      const databaseName = client.databasePath(projectId, '(default)');

      const [operation] = await client.exportDocuments({
        name: databaseName,
        outputUriPrefix: `${bucket}/${outputPrefix}`,
        collectionIds: [], // empty = export ALL collections
      });

      console.log(`✅ Backup started: ${operation.name}`);
      console.log(`📦 Output: ${bucket}/${outputPrefix}`);

      // Log backup to T04 platform_audit_logs
      await db.collection('platform_audit_logs').add({
        action: 'backup',
        collection: 'ALL',
        userId: 'system',
        userName: 'Scheduled Backup',
        userRole: 'system',
        severity: 'info',
        details: {
          outputPrefix,
          bucket,
          operationName: operation.name,
          timestamp,
        },
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
      });

      return null;
    } catch (error) {
      console.error('❌ Backup failed:', error);

      // Log failure
      await db.collection('platform_audit_logs').add({
        action: 'backup_failed',
        collection: 'ALL',
        userId: 'system',
        userName: 'Scheduled Backup',
        userRole: 'system',
        severity: 'critical',
        details: { error: String(error), timestamp },
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
      });

      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 2. TRIAL EXPIRY CHECK — প্রতি ঘণ্টায় (Blueprint v1.2 §3.4)
//    trialEndDate < now হলে: trialStatus → 'expired'
//    Notification পাঠাবে Admin-কে
// ─────────────────────────────────────────────────────────────────────────────
export const checkTrialExpiry = functions
  .region('asia-south1')
  .pubsub
  .schedule('0 * * * *') // প্রতি ঘণ্টার শুরুতে
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('checkTrialExpiry', async () => {
    const now = admin.firestore.Timestamp.now();
    let expiredCount = 0;
    let warningCount = 0;

    try {
      // Find active trials
      const trialsSnap = await db.collection('madrasas')
        .where('subscriptionType', '==', 'trial')
        .where('trialStatus', '==', 'active')
        .get();

      const batch = db.batch();

      for (const madrasaDoc of trialsSnap.docs) {
        const data = madrasaDoc.data();
        const trialEndDate = data.trialEndDate as admin.firestore.Timestamp | null;
        if (!trialEndDate) continue;

        const endMs = trialEndDate.toMillis();
        const nowMs = now.toMillis();
        const hoursLeft = (endMs - nowMs) / (1000 * 60 * 60);

        if (hoursLeft <= 0) {
          // EXPIRED
          batch.update(madrasaDoc.ref, {
            trialStatus: 'expired',
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });

          // Notify Super Admin via T04
          await db.collection('platform_audit_logs').add({
            action: 'trial_expired',
            collection: 'madrasas',
            docId: madrasaDoc.id,
            userId: 'system',
            userName: 'Trial Check',
            userRole: 'system',
            severity: 'warning',
            madrasahId: madrasaDoc.id,
            madrasaName: data.nameBangla || data.name,
            details: { trialEndDate: trialEndDate.toDate().toISOString() },
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            status: 'active',
          });

          // In-app notification for Madrasa Admin
          await sendNotification(madrasaDoc.id, {
            type: 'trial_expired',
            title: 'Trial শেষ হয়েছে',
            body: 'আপনার বিনামূল্যে Trial শেষ হয়েছে। সফটওয়্যার ব্যবহার চালিয়ে যেতে Super Admin-এর সাথে যোগাযোগ করুন।',
            severity: 'critical',
          });

          expiredCount++;
        } else if (hoursLeft <= 6) {
          // 6 hours warning
          await sendNotification(madrasaDoc.id, {
            type: 'trial_warning_6h',
            title: 'Trial শেষ হতে মাত্র ৬ ঘণ্টা বাকি!',
            body: 'আপনার Trial ৬ ঘণ্টারও কম সময়ে শেষ হবে। এখনই Activate করুন।',
            severity: 'urgent',
          });
          warningCount++;
        } else if (hoursLeft <= 24 && hoursLeft > 6) {
          // 24 hours warning (only send once — check lastWarning24h)
          if (!data.lastWarning24h) {
            batch.update(madrasaDoc.ref, {
              lastWarning24h: admin.firestore.FieldValue.serverTimestamp(),
            });
            await sendNotification(madrasaDoc.id, {
              type: 'trial_warning_24h',
              title: 'Trial শেষ হতে ২৪ ঘণ্টা বাকি',
              body: 'আপনার বিনামূল্যে Trial আগামীকাল শেষ হবে। প্যাকেজ Activate করুন।',
              severity: 'warning',
            });
            warningCount++;
          }
        }
      }

      await batch.commit();
      console.log(`✅ Trial check: ${expiredCount} expired, ${warningCount} warnings sent`);
      return null;
    } catch (error) {
      console.error('❌ Trial expiry check failed:', error);
      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 3. SUBSCRIPTION EXPIRY CHECK — প্রতিদিন রাত ১২টায় (Blueprint v1.0 §8.8)
//    ৭ দিন আগে: Red Warning
//    মেয়াদ পরে ১৫ দিন: Entry Lock
// ─────────────────────────────────────────────────────────────────────────────
export const checkSubscriptionExpiry = functions
  .region('asia-south1')
  .pubsub
  .schedule('0 0 * * *') // প্রতিদিন রাত ১২টা
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('checkSubscriptionExpiry', async () => {
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    let processedCount = 0;

    try {
      const snap = await db.collection('madrasas')
        .where('subscriptionType', 'in', ['basic', 'premium', 'custom'])
        .where('status', '==', 'active')
        .get();

      const batch = db.batch();

      for (const madrasaDoc of snap.docs) {
        const data = madrasaDoc.data();
        const expiry = data.subscriptionExpiry as admin.firestore.Timestamp | null;
        if (!expiry) continue;

        const expiryMs = expiry.toMillis();
        const daysUntilExpiry = (expiryMs - now) / DAY_MS;
        const daysSinceExpiry = (now - expiryMs) / DAY_MS;

        if (daysUntilExpiry <= 0 && daysSinceExpiry > 15) {
          // Lock entry after 15-day grace period
          batch.update(madrasaDoc.ref, {
            entryLocked: true,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });

          // Update subscription_locks (T49) — server-side lock
          await db.collection('subscription_locks').doc(madrasaDoc.id).set({
            locked: true,
            reason: 'subscription_expired',
            lockedAt: admin.firestore.FieldValue.serverTimestamp(),
            expiryDate: expiry,
          });

          await sendNotification(madrasaDoc.id, {
            type: 'subscription_locked',
            title: 'নতুন Entry বন্ধ হয়েছে',
            body: 'সাবস্ক্রিপশনের ১৫ দিনের Grace Period শেষ। নবায়নের জন্য যোগাযোগ করুন।',
            severity: 'critical',
          });
        } else if (daysUntilExpiry <= 0 && daysSinceExpiry <= 15) {
          // Grace period — warn
          await sendNotification(madrasaDoc.id, {
            type: 'subscription_grace',
            title: 'সাবস্ক্রিপশনের মেয়াদ শেষ',
            body: `Grace Period চলছে — আরো ${Math.ceil(15 - daysSinceExpiry)} দিন বাকি। নবায়ন করুন।`,
            severity: 'critical',
          });
        } else if (daysUntilExpiry <= 7) {
          // 7-day warning — Red
          await sendNotification(madrasaDoc.id, {
            type: 'subscription_warning',
            title: 'সাবস্ক্রিপশন শীঘ্রই শেষ হবে',
            body: `মাত্র ${Math.ceil(daysUntilExpiry)} দিন বাকি। এখনই নবায়ন করুন।`,
            severity: 'warning',
          });
        }

        processedCount++;
      }

      await batch.commit();
      console.log(`✅ Subscription check: ${processedCount} madrasas processed`);
      return null;
    } catch (error) {
      console.error('❌ Subscription check failed:', error);
      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 4. RESULT SYNC RETRY — Failed exam results (Blueprint v1.0 §8.9)
//    failed_sync_log collection থেকে retry করবে (max 3 attempts)
// ─────────────────────────────────────────────────────────────────────────────
export const retryFailedResultSync = functions
  .region('asia-south1')
  .pubsub
  .schedule('*/30 * * * *') // প্রতি ৩০ মিনিটে
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('retryFailedResultSync', async () => {
    let retried = 0;
    let succeeded = 0;
    let permanentlyFailed = 0;

    try {
      const failedSnap = await db.collection('failed_sync_log')
        .where('status', '==', 'pending')
        .where('retryCount', '<', 3)
        .limit(10) // প্রতিবারে max 10টি
        .get();

      for (const failedDoc of failedSnap.docs) {
        const data = failedDoc.data();
        const { examId, madrasahId, retryCount = 0 } = data;

        try {
          // Get exam marks from T26
          const marksSnap = await db.collection('exam_marks')
            .where('madrasahId', '==', madrasahId)
            .where('examId', '==', examId)
            .where('status', '==', 'approved')
            .get();

          if (marksSnap.empty) {
            await failedDoc.ref.update({
              status: 'no_marks_found',
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            continue;
          }

          // Batch write to T17 student_results
          const BATCH_SIZE = 499;
          const allDocs = marksSnap.docs;

          for (let i = 0; i < allDocs.length; i += BATCH_SIZE) {
            const chunk = allDocs.slice(i, i + BATCH_SIZE);
            const batch = db.batch();

            for (const markDoc of chunk) {
              const mark = markDoc.data();
              const { studentId } = mark;

              // Blueprint v1.0 R05: duplicate check bfore insert
              const existingSnap = await db.collection('student_results')
                .where('madrasahId', '==', madrasahId)
                .where('studentId', '==', studentId)
                .where('examId', '==', examId)
                .limit(1)
                .get();

              if (!existingSnap.empty) continue; // already synced

              const resultRef = db.collection('student_results').doc();
              batch.set(resultRef, {
                ...mark,
                id: resultRef.id,
                status: 'approved',
                syncedFromT26: true,
                syncedAt: admin.firestore.FieldValue.serverTimestamp(),
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
              });
            }

            await batch.commit();
          }

          // Mark as synced
          await failedDoc.ref.update({
            status: 'synced',
            retryCount: retryCount + 1,
            syncedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });

          succeeded++;
        } catch (retryError) {
          const newCount = retryCount + 1;
          if (newCount >= 3) {
            // Permanently failed — Alert admin
            // Blueprint v1.0 §8.9 + R01: madrasahId is MANDATORY in all madrasa-level documents
            await failedDoc.ref.update({
              status: 'permanently_failed',
              retryCount: newCount,
              lastError: String(retryError),
              madrasahId, // BUG FIX: Blueprint v1.0 R01 — madrasahId বাধ্যতামূলক
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });

            // Notify madrasa admin
            await sendNotification(madrasahId, {
              type: 'sync_permanently_failed',
              title: 'Result Sync ব্যর্থ হয়েছে',
              body: `পরীক্ষার ফলাফল (${examId}) ৩ বার চেষ্টার পরেও sync হয়নি। Support-এ যোগাযোগ করুন।`,
              severity: 'critical',
            });

            permanentlyFailed++;
          } else {
            await failedDoc.ref.update({
              retryCount: newCount,
              lastError: String(retryError),
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
          }
        }

        retried++;
      }

      console.log(`✅ Result sync retry: ${retried} tried, ${succeeded} succeeded, ${permanentlyFailed} permanently failed`);
      return null;
    } catch (error) {
      console.error('❌ Result sync retry failed:', error);
      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 5. FIREBASE COST MONITOR — দিনে একবার Snapshot (Blueprint v1.0 M02)
//    নিয়ম: কোনো page visit-এ সরাসরি Billing API call করা হয় না — এই
//    Scheduled Function-ই একমাত্র জায়গা যেখান থেকে ডেটা আসবে এবং
//    cost_snapshots collection-এ লেখা হবে। Dashboard Widget শুধু এই
//    snapshot পড়ে।
//
//    ⚠️ প্রকৃত Cloud Billing API (Cloud Billing Budget API / BigQuery billing
//    export) integrate করার জন্য আলাদা GCP Billing Account সংযুক্ত করতে হবে এবং
//    এই Function-এ google-cloud/billing বা BigQuery client বসাতে হবে। আপাতত
//    Firestore নিজস্ব ব্যবহার পরিসংখ্যান (collection counts ইত্যাদি থেকে আনুমানিক
//    হিসাব) দিয়ে কাঠামোটি প্রস্তুত রাখা হলো, যাতে ভবিষ্যতে শুধু হিসাবের অংশ
//    পরিবর্তন করলেই বাস্তব Billing data যুক্ত হয়ে যায়।
// ─────────────────────────────────────────────────────────────────────────────
export const collectCostSnapshot = functions
  .region('asia-south1')
  .pubsub
  .schedule('0 3 * * *') // প্রতিদিন রাত ৩টায় (Asia/Dhaka) — কম ট্রাফিকের সময়
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('collectCostSnapshot', async () => {
    try {
      // প্রকৃত GCP Cloud Billing ডেটা — BigQuery Billing Export থেকে (functions/src/billing.ts)
      // কনফিগার করা না থাকলে gracefully placeholder mode-এ fall back করে।
      const billing = await fetchGcpBillingSnapshot();

      // আপাতত Firestore collection-গুলোর ডকুমেন্ট সংখ্যা গুনে একটি স্থূল
      // আনুমানিক ব্যবহার-নির্দেশক রাখা হলো (billing data-র পরিপূরক তথ্য)
      const sampleCollections = ['madrasas', 'users', 'students', 'student_attendance'];
      let approxDocCount = 0;
      for (const col of sampleCollections) {
        const snap = await db.collection(col).select().get();
        approxDocCount += snap.size;
      }

      const snapshot = {
        capturedAt: admin.firestore.FieldValue.serverTimestamp(),
        estimatedMonthlyCostUsd: billing.estimatedMonthlyCostUsd,
        costByService: billing.costByService,
        billingDataAsOf: billing.billingDataAsOf || null,
        firestoreReads: 0,
        firestoreWrites: 0,
        firestoreDeletes: 0,
        storageUsedMb: 0,
        functionsInvocations: 0,
        approxDocCount, // শুধুমাত্র কাঠামো যাচাইয়ের জন্য — Billing data নয়
        isPlaceholder: billing.isPlaceholder,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      await db.collection('cost_snapshots').add(snapshot);
      console.log(billing.isPlaceholder ?
        '✅ Cost snapshot saved (placeholder — BigQuery Billing Export কনফিগার করা নেই, functions/src/billing.ts-এর setup নির্দেশনা দেখুন)' :
        `✅ Cost snapshot saved (real GCP Billing data — এই মাসে এখন পর্যন্ত $${billing.estimatedMonthlyCostUsd})`);
      return null;
    } catch (error) {
      console.error('❌ Cost snapshot collection failed:', error);
      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// HELPER: Send in-app notification to madrasa's admin users
// ─────────────────────────────────────────────────────────────────────────────
async function sendNotification(
  madrasahId: string,
  notification: {
    type: string;
    title: string;
    body: string;
    severity: 'info' | 'warning' | 'critical' | 'urgent';
  },
): Promise<void> {
  try {
    await db.collection('notifications').add({
      madrasahId,
      ...notification,
      read: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      status: 'active',
    });
  } catch (e) {
    console.error('Failed to send notification:', e);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Type definitions for function parameters
interface MadrasaInfo {
  nameBangla: string;
  name?: string;
  address?: string;
  district: string;
  madrasaType?: string;
  eiin?: string;
  approxStudents?: string;
}

interface AdminInfo {
  adminName: string;
  email: string;
  phone: string;
  designation?: string;
  mobileVerified: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. SELF SIGNUP COMPLETE — Callable Function (Blueprint v1.2 §2.3)
//
//    SECURITY AUDIT FIX (CR-03 / CR-04): পূর্বে client SDK সরাসরি `madrasas`,
//    `users`, `settings` — তিনটি collection-এ setDoc() করতো, এবং শেষে এই ফাংশন
//    কল করে শুধু Custom Claims সেট করতো। কিন্তু `users` doc create করার সময়
//    ব্যবহারকারীর তখনো কোনো Custom Claim ছিল না (role token খালি), ফলে
//    firestore.rules-এর `users` create rule
//        isMadrasaAdmin(request.resource.data.madrasahId)
//    কখনোই true হতো না — client-side `setDoc(doc(db,'users',uid), ...)` সবসময়
//    PERMISSION_DENIED দিয়ে ব্যর্থ হতো। ফলে Self-Signup ফিচারটাই কাজ করতো না,
//    এবং আংশিক-সম্পন্ন Firebase Auth account "orphan" হয়ে যেত (CR-04) — একই
//    ইমেইল দিয়ে আবার signup করা যেত না।
//
//    FIX: এখন পুরো Signup — madrasas + users + settings তিনটি ডকুমেন্ট এবং
//    Custom Claims — একটি single Admin-SDK Cloud Function-এ, Firestore Batched
//    Write দিয়ে atomically তৈরি হয় (Blueprint v1.0 R05 নীতি অনুসরণ করে — সব
//    সফল বা সব ব্যর্থ)। Client শুধু Firebase Auth account তৈরি করে এই একটি
//    ফাংশন কল করবে। H-06 ফিক্স: madrasahId এখন Firestore auto-generated ID
//    দিয়ে তৈরি হয় (Date.now() নয়) — collision ও predictability ঝুঁকি দূর।
// ─────────────────────────────────────────────────────────────────────────────
export const selfSignupComplete = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('selfSignupComplete', async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
    }

    const uid = context.auth.uid;
    const { madrasaInfo, adminInfo, recaptchaToken } = data || {};
    const madrasa = madrasaInfo as MadrasaInfo;
    const adminData = adminInfo as AdminInfo;

    if (!madrasa || !adminData) {
      throw new functions.https.HttpsError('invalid-argument', 'মাদ্রাসা ও প্রশাসকের তথ্য আবশ্যক');
    }
    if (!madrasa.nameBangla || !madrasa.district) {
      throw new functions.https.HttpsError('invalid-argument', 'মাদ্রাসার নাম (বাংলা) ও জেলা আবশ্যক');
    }
    if (!adminData.phone || !/^01[3-9]\d{8}$/.test(adminData.phone)) {
      throw new functions.https.HttpsError('invalid-argument', 'সঠিক মোবাইল নম্বর আবশ্যক');
    }
    // H-02 ফিক্স (v2 — Batch-42 Review): আগে client-এর পাঠানো `adminData.mobileVerified`
    // বুলিয়ান সরাসরি বিশ্বাস করা হতো — কোনো প্রকৃত server-side proof ছাড়াই। এখন
    // sendSignupOtp/verifySignupOtp দিয়ে server-এ সংরক্ষিত প্রকৃত verification
    // record নিজে যাচাই করা হয় (client কী পাঠালো তা বিবেচ্য নয়)।
    const otpSnap = await db.collection('otp_verifications').doc(adminData.phone).get();
    const otpRecord = otpSnap.exists ? otpSnap.data()! : null;
    const OTP_VALIDITY_WINDOW_MS = 30 * 60 * 1000; // Verify করার ৩০ মিনিটের মধ্যে signup সম্পন্ন করতে হবে
    const verifiedAtMs: number = otpRecord?.verifiedAt?.toMillis ? otpRecord.verifiedAt.toMillis() : 0;
    if (!otpRecord || otpRecord.verified !== true || Date.now() - verifiedAtMs > OTP_VALIDITY_WINDOW_MS) {
      throw new functions.https.HttpsError('failed-precondition', 'মোবাইল নম্বর OTP verify করা হয়নি বা মেয়াদ শেষ হয়ে গেছে — আবার verify করুন');
    }

    // H-03 ফিক্স: reCAPTCHA v3 টোকেন সার্ভার-সাইড যাচাই (Blueprint v1.2 §2.5)।
    // SECURITY FIX (Batch-42 Review): আগে RECAPTCHA_SECRET_KEY কনফিগার করা না
    // থাকলে (যেকোনো environment-এ — এমনকি deployed production-এও) নিঃশব্দে
    // reCAPTCHA যাচাই বাদ দিয়ে এগিয়ে যাওয়া হতো (fail-open) — অর্থাৎ কেউ যদি
    // ভুলে Vercel/Firebase Function config-এ secret set করতে ভুলে যেতেন,
    // Signup bot-protection সম্পূর্ণ নিষ্ক্রিয় হয়ে যেত কোনো সতর্কতা ছাড়াই।
    // এখন শুধু Firebase Emulator-এ (process.env.FUNCTIONS_EMULATOR — Firebase
    // নিজে সেট করে) secret ছাড়া sandbox bypass চলবে। প্রকৃত deploy করা
    // Function-এ (staging/production) secret না থাকলে request reject হবে
    // (fail-closed) — চুপচাপ পাস করানো হবে না।
    if (!recaptchaToken) {
      throw new functions.https.HttpsError('failed-precondition', 'reCAPTCHA যাচাই ব্যর্থ হয়েছে');
    }
    const recaptchaSecret = functions.config().recaptcha?.secret;
    const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
    if (recaptchaSecret) {
      const verifyRes = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `secret=${recaptchaSecret}&response=${recaptchaToken}`,
      });
      const verifyJson = await verifyRes.json() as { success: boolean; score?: number };
      if (!verifyJson.success || (verifyJson.score !== undefined && verifyJson.score < 0.5)) {
        throw new functions.https.HttpsError('permission-denied', 'reCAPTCHA যাচাই ব্যর্থ হয়েছে — bot সন্দেহ');
      }
    } else if (isEmulator) {
      console.warn('⚠️ RECAPTCHA_SECRET_KEY কনফিগার করা নেই — Emulator sandbox mode-এ চলছে।');
    } else {
      console.error('❌ RECAPTCHA_SECRET_KEY deployed environment-এ কনফিগার করা নেই — নিরাপত্তার জন্য signup ব্লক করা হলো। firebase functions:config:set recaptcha.secret="..." চালান।');
      throw new functions.https.HttpsError('failed-precondition', 'সার্ভার কনফিগারেশন সম্পন্ন হয়নি — কিছুক্ষণ পর আবার চেষ্টা করুন অথবা Super Admin-এর সাথে যোগাযোগ করুন');
    }

    // H-03 ফিক্স: Rate limiting — একই IP থেকে ৩০ মিনিটে সর্বোচ্চ ৩টি Signup
    // (Blueprint v1.2 §2.5)। uid প্রতি attempt-এ ভিন্ন হয় বলে IP-ভিত্তিক limit
    // ব্যবহার করা হয়েছে — একটি ছোট Firestore counter collection দিয়ে।
    const callerIp = (context.rawRequest?.ip || 'unknown').toString();
    const rateLimitRef = db.collection('signup_rate_limits').doc(callerIp.replace(/[.:]/g, '_'));
    const nowMs = Date.now();
    await db.runTransaction(async (tx: FirebaseFirestore.Transaction) => {
      const snap = await tx.get(rateLimitRef);
      const windowMs = 30 * 60 * 1000;
      const data = snap.exists ? snap.data()! : { attempts: [] as number[] };
      const recentTimestamps = (data.attempts || []).filter((t: number) => nowMs - t < windowMs);
      if (recentTimestamps.length >= 3) {
        throw new functions.https.HttpsError('resource-exhausted', 'অতিরিক্ত Signup চেষ্টা — ৩০ মিনিট পর আবার চেষ্টা করুন');
      }
      recentTimestamps.push(nowMs);
      tx.set(rateLimitRef, { attempts: recentTimestamps, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });

    // H-04 ফিক্স: একই মোবাইল নম্বর দিয়ে আগেই কোনো madrasa_admin আছে কিনা যাচাই
    const dupPhone = await db.collection('users')
      .where('phone', '==', adminData.phone)
      .where('role', '==', 'madrasa_admin')
      .limit(1)
      .get();
    if (!dupPhone.empty) {
      throw new functions.https.HttpsError('already-exists', 'এই মোবাইল নম্বর দিয়ে আগেই একটি অ্যাকাউন্ট আছে');
    }

    // ইতিমধ্যে এই uid-এর জন্য users doc থাকলে (retry/double-submit) পুনরায় তৈরি করা হবে না
    const existingUser = await db.collection('users').doc(uid).get();
    if (existingUser.exists) {
      throw new functions.https.HttpsError('already-exists', 'এই অ্যাকাউন্ট দিয়ে ইতিমধ্যে একটি মাদ্রাসা নিবন্ধিত আছে');
    }

    // H-06 ফিক্স: Firestore auto-generated ID — Date.now() নয় (collision/predictability এড়াতে)
    const madrasahRef = db.collection('madrasas').doc();
    const madrasahId = madrasahRef.id;
    const now = admin.firestore.FieldValue.serverTimestamp();
    const trialEnd = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const batch = db.batch();

    // T03 — madrasas
    batch.set(madrasahRef, {
      id: madrasahId,
      nameBangla: madrasa.nameBangla,
      name: madrasa.name || '',
      address: madrasa.address || '',
      district: madrasa.district,
      madrasaType: madrasa.madrasaType || 'কওমি',
      eiin: madrasa.eiin || '',
      approxStudents: parseInt(madrasa.approxStudents || '0', 10) || 0,
      status: 'pending_approval',
      subscriptionType: 'trial',
      trialStartDate: now,
      trialEndDate: trialEnd,
      trialStatus: 'active',
      packageId: 'trial_package',
      signupSource: 'self_signup',
      contactedSuperAdmin: false,
      createdAt: now,
      updatedAt: now,
      createdBy: uid,
    });

    // T05 — users (madrasa_admin)
    batch.set(db.collection('users').doc(uid), {
      id: uid,
      name: adminData.adminName,
      email: adminData.email,
      phone: adminData.phone,
      designation: adminData.designation || 'মুহতামিম',
      role: 'madrasa_admin',
      mobileVerified: true,
      madrasahId,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    // T06 — settings
    batch.set(db.collection('settings').doc(madrasahId), {
      madrasahId,
      nameBangla: madrasa.nameBangla,
      name: madrasa.name || '',
      attendanceThreshold: 75,
      libraryFineRate: 5,
      currentAcademicYear: new Date().getFullYear().toString(),
      createdAt: now,
      updatedAt: now,
    });

    await batch.commit();

    // ব্যবহৃত OTP record মুছে ফেলা — replay/reuse রোধে (SECURITY FIX — Batch-42 Review)
    await db.collection('otp_verifications').doc(adminData.phone).delete().catch(() => {
      // মুছতে ব্যর্থ হলেও signup আটকাবে না — record এমনিতেই ৩০ মিনিট পরে অকার্যকর
    });

    // Custom Claims — token refresh করলে role/madrasahId পাওয়া যাবে
    await admin.auth().setCustomUserClaims(uid, { role: 'madrasa_admin', madrasahId });

    // Log to T04
    await db.collection('platform_audit_logs').add({
      action: 'self_signup_claims_set',
      targetUserId: uid,
      madrasahId,
      madrasaName: madrasa.nameBangla || '',
      performedBy: uid,
      performedByRole: 'madrasa_admin',
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
      status: 'active',
    });

    console.log(`✅ Self-signup custom claims set for uid: ${uid}, madrasahId: ${madrasahId}`);

    return {
      success: true,
      message: 'Custom claims সেট হয়েছে। Token refresh করুন।',
    };
  }));

// ─────────────────────────────────────────────────────────────────────────────
// SECURITY FIX (Batch-42 Review) — Mobile OTP Send/Verify — Callable Functions
//    Blueprint v1.2 §৬.১[C]: "Mobile Number Verification (OTP)... Paid
//    Activation-এর আগে mobile verify বাধ্যতামূলক"।
//
//    আগের bug: signup/page.tsx সম্পূর্ণ client-side একটি OTP generate করে
//    client-এই compare করতো এবং শুধু একটি local boolean (`otpVerified`) সত্য
//    হলে `mobileVerified: true` পাঠাতো — যা `selfSignupComplete`-এ
//    যাচাই ছাড়াই বিশ্বাস করা হতো। এর মানে যেকেউ browser DevTools থেকে সরাসরি
//    `selfSignupComplete({ adminInfo: { ..., mobileVerified: true } })` কল
//    করে OTP ধাপ সম্পূর্ণ bypass করতে পারতেন — OTP validation-এর কোনো
//    নিরাপত্তা মূল্যই ছিল না।
//
//    FIX: এখন OTP server-side generate/store/verify হয় (`otp_verifications`
//    collection — firestore.rules-এ client access সম্পূর্ণ নিষিদ্ধ, শুধু Admin
//    SDK)। `selfSignupComplete` client-এর পাঠানো বুলিয়ান নয়, বরং এই
//    collection-এ সংরক্ষিত প্রকৃত verified স্ট্যাটাস নিজে যাচাই করে।
//    এখনো Sandbox Mode (v1.0 §R10) — বাস্তব SMS পাঠানো হয় না; production SMS
//    provider (SSLCOMMERZ/Twilio) কনফিগার হলে (`functions.config().sms`)
//    কোডটি response-এ ফেরত না দিয়ে সত্যিকারের SMS পাঠানো হবে।
// ─────────────────────────────────────────────────────────────────────────────
export const sendSignupOtp = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('sendSignupOtp', async (data, context) => {
    const phone = typeof data?.phone === 'string' ? data.phone.trim() : '';
    if (!/^01[3-9]\d{8}$/.test(phone)) {
      throw new functions.https.HttpsError('invalid-argument', 'সঠিক মোবাইল নম্বর আবশ্যক');
    }

    // Abuse/SMS-bombing protection — একই নম্বরে ৩০ মিনিটে সর্বোচ্চ ৫টি OTP request
    const callerIp = (context.rawRequest?.ip || 'unknown').toString();
    const rlRef = db.collection('otp_send_rate_limits').doc(phone);
    const nowMs = Date.now();
    await db.runTransaction(async (tx: FirebaseFirestore.Transaction) => {
      const snap = await tx.get(rlRef);
      const windowMs = 30 * 60 * 1000;
      const rlData = snap.exists ? snap.data()! : { attempts: [] as number[] };
      const recentTimestamps = (rlData.attempts || []).filter((ts: number) => nowMs - ts < windowMs);
      if (recentTimestamps.length >= 5) {
        throw new functions.https.HttpsError('resource-exhausted', 'অনেকবার OTP চাওয়া হয়েছে — কিছুক্ষণ পর আবার চেষ্টা করুন');
      }
      recentTimestamps.push(nowMs);
      tx.set(rlRef, { attempts: recentTimestamps, lastIp: callerIp, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = nowMs + 5 * 60 * 1000; // ৫ মিনিট — Blueprint v1.2 §৬.১[C]

    await db.collection('otp_verifications').doc(phone).set({
      phone, code, expiresAt, attempts: 0, verified: false,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const smsConfigured = !!functions.config().sms?.apikey;
    if (smsConfigured) {
      // TODO: Production SMS provider (SSLCOMMERZ/Twilio) integrate হলে এখানে
      // বাস্তব SMS পাঠানোর কোড বসবে। কোড response-এ ফেরত যাবে না তখন।
      return { sent: true, sandbox: false };
    }
    console.warn(`⚠️ SMS provider কনফিগার করা নেই — Sandbox mode: OTP (${phone}) response-এ ফেরত দেওয়া হচ্ছে, বাস্তবে SMS পাঠানো হয়নি।`);
    return { sent: true, sandbox: true, sandboxCode: code };
  }));

export const verifySignupOtp = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('verifySignupOtp', async (data) => {
    const phone = typeof data?.phone === 'string' ? data.phone.trim() : '';
    const code = typeof data?.code === 'string' ? data.code.trim() : '';
    if (!phone || !code) {
      throw new functions.https.HttpsError('invalid-argument', 'মোবাইল নম্বর ও OTP কোড আবশ্যক');
    }

    const ref = db.collection('otp_verifications').doc(phone);
    return db.runTransaction(async (tx: FirebaseFirestore.Transaction) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new functions.https.HttpsError('failed-precondition', 'কোনো OTP পাঠানো হয়নি — আগে OTP পাঠান');
      }
      const otpData = snap.data()!;
      if (otpData.verified === true) {
        return { verified: true }; // ইতিমধ্যে verified — idempotent
      }
      if ((otpData.attempts || 0) >= 5) {
        throw new functions.https.HttpsError('resource-exhausted', 'অনেকবার ভুল চেষ্টা হয়েছে — নতুন OTP চান');
      }
      if (Date.now() > otpData.expiresAt) {
        throw new functions.https.HttpsError('deadline-exceeded', 'OTP-এর মেয়াদ শেষ হয়ে গেছে — নতুন OTP চান');
      }
      if (otpData.code !== code) {
        tx.update(ref, { attempts: admin.firestore.FieldValue.increment(1) });
        throw new functions.https.HttpsError('invalid-argument', 'ভুল OTP কোড');
      }
      tx.update(ref, { verified: true, verifiedAt: admin.firestore.FieldValue.serverTimestamp() });
      return { verified: true };
    });
  }));

// ─────────────────────────────────────────────────────────────────────────────
// H-04 (সম্পূর্ণ) — মাদ্রাসার নাম Duplicate Check — Callable Function
//    Blueprint v1.2 §2.5: "মাদ্রাসার নাম: Duplicate check — একই নামে দুটো নয়
//    (warning দেবে, block করবে না)"
//
//    কেন আলাদা Cloud Function দরকার: Signup Step 1 (মাদ্রাসার নাম এন্ট্রি)
//    Firebase Auth account তৈরির আগে ঘটে (Auth account শুধু Step 3 submit-এ
//    তৈরি হয় — signup/page.tsx দেখুন)। তাই client থেকে সরাসরি `madrasas`
//    collection query করা যায় না (firestore.rules-এ unauthenticated read
//    নিষিদ্ধ)। এই function শুধু একটি boolean ফেরত দেয় — অন্য কোনো মাদ্রাসার
//    তথ্য (address, EIIN, ইত্যাদি) leak করে না।
//
//    IP-based rate limit: এই ফাংশন keystroke-এ debounce করে কল হবে, তাই
//    reasonable ঊর্ধ্বসীমা রাখা হয়েছে (নাম enumeration/scraping রোধে) —
//    signup rate-limit-এর চেয়ে বেশি অনুমতিযোগ্য যেহেতু এটা শুধু non-blocking
//    UX hint, সংবেদনশীল কিছু প্রকাশ করে না।
// ─────────────────────────────────────────────────────────────────────────────
export const checkMadrasaNameDuplicate = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('checkMadrasaNameDuplicate', async (data, context) => {
    const nameBangla = typeof data?.nameBangla === 'string' ? data.nameBangla.trim() : '';
    if (!nameBangla || nameBangla.length < 2 || nameBangla.length > 200) {
      return { duplicate: false };
    }

    const callerIp = (context.rawRequest?.ip || 'unknown').toString();
    const rateLimitRef = db.collection('name_check_rate_limits').doc(callerIp.replace(/[.:]/g, '_'));
    const nowMs = Date.now();
    const allowed = await db.runTransaction(async (tx: FirebaseFirestore.Transaction) => {
      const snap = await tx.get(rateLimitRef);
      const windowMs = 10 * 60 * 1000; // ১০ মিনিট
      const rlData = snap.exists ? snap.data()! : { attempts: [] as number[] };
      const recentTimestamps = (rlData.attempts || []).filter((ts: number) => nowMs - ts < windowMs);
      if (recentTimestamps.length >= 30) {
        return false;
      }
      recentTimestamps.push(nowMs);
      tx.set(rateLimitRef, { attempts: recentTimestamps, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      return true;
    });
    if (!allowed) {
      // Rate limit ছাড়িয়ে গেলে চুপচাপ false দেওয়া হয় — এটা non-blocking warning
      // ফিচার, তাই error ছোঁড়ার দরকার নেই (signup আটকে যাবে না)
      return { duplicate: false };
    }

    const dupSnap = await db.collection('madrasas')
      .where('nameBangla', '==', nameBangla)
      .where('status', 'in', ['active', 'pending_approval', 'inactive'])
      .limit(1)
      .get();

    return { duplicate: !dupSnap.empty };
  }));
// ─────────────────────────────────────────────────────────────────────────────
// 6. CLEANUP SYNCED QUEUE — অফলাইন queue পরিষ্কার (Blueprint v1.3)
//    ৭ দিনের পুরনো synced entries মুছে Firestore size ছোট রাখা
// ─────────────────────────────────────────────────────────────────────────────
export const cleanupSyncedQueue = functions
  .region('asia-south1')
  .pubsub
  .schedule('0 3 * * *') // রাত ৩টা — backup-এর পরে
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('cleanupSyncedQueue', async () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const cutoff = admin.firestore.Timestamp.fromDate(sevenDaysAgo);

    try {
      // Note: IndexedDB offline queue lives client-side (Dexie.js)
      // This cleans up any server-side queue collection if used
      const oldSnap = await db.collection('sync_queue')
        .where('status', '==', 'synced')
        .where('syncedAt', '<', cutoff)
        .limit(500)
        .get();

      if (oldSnap.empty) {
        console.log('✅ No old sync queue entries to clean');
        return null;
      }

      const batch = db.batch();
      oldSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();

      console.log(`✅ Cleaned ${oldSnap.docs.length} old sync queue entries`);
      return null;
    } catch (error) {
      console.error('❌ Cleanup failed:', error);
      throw error;
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 7. PURGE DELETED DOCUMENTS — M20 Document Storage soft-delete নীতি (Batch 3 audit #4)
//    documents/page.tsx-এ delete করলে শুধু Firestore status:'deleted' হয় (deletedAt সহ),
//    Storage-এর আসল ফাইল (NID/সনদ ইত্যাদি) সাথে সাথে মোছা হয় না — ভুলে ডিলিট হলে বা
//    ভবিষ্যতে দরকার হলে Restore করা যায়। ৯০ দিন পরে এই function আসল Storage ফাইলটা
//    permanently purge করে, কিন্তু Firestore metadata document কখনো hard-delete করে না
//    (R02 HARD CONSTRAINT-এর চেতনা অনুযায়ী) — শুধু filePurged:true flag বসায়, যাতে
//    "এই document একসময় ছিল ও পরে purge হয়েছে" তথ্যটা চিরস্থায়ী থাকে।
// ─────────────────────────────────────────────────────────────────────────────
export const purgeDeletedDocuments = functions
  .region('asia-south1')
  .pubsub
  .schedule('0 4 * * *') // রাত ৪টা — backup ও queue-cleanup-এর পরে
  .timeZone('Asia/Dhaka')
  .onRun(withSentryScheduled('purgeDeletedDocuments', async () => {
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const cutoff = admin.firestore.Timestamp.fromDate(ninetyDaysAgo);

    try {
      const staleSnap = await db.collection('general_documents')
        .where('status', '==', 'deleted')
        .where('deletedAt', '<', cutoff)
        .limit(200) // প্রতি রানে সর্বোচ্চ ২০০টা — বড় ব্যাচ Cloud Function timeout এড়াতে
        .get();

      if (staleSnap.empty) {
        console.log('✅ Purge করার মতো কোনো পুরনো deleted document নেই');
        return null;
      }

      const bucket = admin.storage().bucket();
      let purgedCount = 0;
      let failedCount = 0;

      for (const docSnap of staleSnap.docs) {
        const data = docSnap.data();
        if (data.filePurged) continue; // ইতিমধ্যে purge হয়ে থাকলে আবার চেষ্টা করার দরকার নেই

        try {
          if (data.storagePath) {
            await bucket.file(data.storagePath).delete({ ignoreNotFound: true });
          }
          await docSnap.ref.update({
            filePurged: true,
            purgedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
          purgedCount++;
        } catch (err) {
          console.error(`❌ Purge ব্যর্থ (${docSnap.id}):`, err);
          failedCount++;
        }
      }

      console.log(`✅ Purge সম্পন্ন — সফল: ${purgedCount}, ব্যর্থ: ${failedCount}`);

      await db.collection('platform_audit_logs').add({
        action: 'purge_deleted_documents',
        collection: 'general_documents',
        userId: 'system',
        userName: 'Scheduled Purge',
        userRole: 'system',
        severity: 'info',
        details: { purgedCount, failedCount, cutoffDays: 90 },
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
      });

      return null;
    } catch (error) {
      console.error('❌ purgeDeletedDocuments ব্যর্থ:', error);
      throw error;
    }
  }));


// ─────────────────────────────────────────────────────────────────────────────
// 6. CREATE MADRASA ADMIN — Callable Function (Blueprint v1.2 Critical #2)
//    Super Admin মাদ্রাসা তৈরির সময় Firebase Auth user ও Firestore users doc তৈরি
//    Client-side Firebase Auth SDK দিয়ে Admin user তৈরি করা সম্ভব নয় —
//    Admin SDK (server-side) বাধ্যতামূলক
// ─────────────────────────────────────────────────────────────────────────────
export const syncUserClaims = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('syncUserClaims', async (data: Record<string, unknown>, context: functions.https.CallableContext) => {
    // CORS is automatically handled by Firebase for callable functions
    // No manual CORS wrapping needed for onCall
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
    }

    const uid = typeof data?.uid === 'string' ? data.uid : context.auth.uid;

    // SECURITY: caller নিজের claims sync করতে পারবেন, অথবা Super/Platform Admin
    // অন্য কারো claims sync করতে পারবেন (role change-এর পরে)। বাকি সবার জন্য
    // arbitrary uid দিয়ে অন্যের claims touch করা নিষিদ্ধ (R12 self-modification নীতি)।
    if (uid !== context.auth.uid) {
      const callerDoc = await db.collection('users').doc(context.auth.uid).get();
      const callerRole = callerDoc.exists ? callerDoc.data()?.role : undefined;
      if (callerRole !== 'super_admin' && callerRole !== 'platform_admin') {
        throw new functions.https.HttpsError(
          'permission-denied',
          'নিজের claims ছাড়া অন্য কারো claims sync করার অনুমতি নেই',
        );
      }
    }

    const userDoc = await db.collection('users').doc(uid).get();

    if (!userDoc.exists) {
      return { success: false, message: 'User doc not found' };
    }

    const userData = userDoc.data() || {};
    const role = typeof userData.role === 'string' ? userData.role : 'guest';
    const madrasahId = typeof userData.madrasahId === 'string' ? userData.madrasahId : undefined;

    const claims: Record<string, unknown> = { role };
    if (madrasahId) claims.madrasahId = madrasahId;

    await admin.auth().setCustomUserClaims(uid, claims);
    return { success: true, role, madrasahId: madrasahId || null };
  }));

export const createMadrasaAdmin = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('createMadrasaAdmin', async (data: Record<string, unknown>, context: functions.https.CallableContext) => {
    // Caller must be authenticated Super Admin
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
    }

    // Verify caller is super_admin
    const callerDoc = await db.collection('users').doc(context.auth.uid).get();
    if (!callerDoc.exists || callerDoc.data()?.role !== 'super_admin') {
      throw new functions.https.HttpsError('permission-denied', 'Only Super Admin can create madrasa accounts');
    }

    const { email, password, name, phoneNumber, madrasahId, madrasaNameBangla } = data;

    // Type casting
    const emailStr = typeof email === 'string' ? email : '';
    const passwordStr = typeof password === 'string' ? password : '';
    const nameStr = typeof name === 'string' ? name : '';
    const phoneNumberStr = typeof phoneNumber === 'string' ? phoneNumber : '';
    const madrasahIdStr = typeof madrasahId === 'string' ? madrasahId : '';

    // Validate required fields
    if (!emailStr || !passwordStr || !nameStr || !madrasahIdStr) {
      throw new functions.https.HttpsError('invalid-argument', 'email, password, name এবং madrasahId আবশ্যক');
    }
    if (passwordStr.length < 8) {
      throw new functions.https.HttpsError('invalid-argument', 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে');
    }

    try {
      // Step 1: Firebase Auth user তৈরি
      const userRecord = await admin.auth().createUser({
        email: emailStr,
        password: passwordStr,
        displayName: nameStr,
        phoneNumber: phoneNumberStr ? `+88${phoneNumberStr.replace(/^0/, '')}` : undefined,
      });

      // Step 2: Firebase Auth Custom Claims (CRITICAL — Blueprint v1.1 §4.2, R12)
      // Firestore Security Rules check request.auth.token.role & request.auth.token.madrasahId
      // Without these claims, ALL read/write operations fail with "Missing or insufficient permissions"
      await admin.auth().setCustomUserClaims(userRecord.uid, {
        role: 'madrasa_admin',
        madrasahId: madrasahIdStr,
      });

      // Step 3: Firestore users collection (T05) — role: madrasa_admin
      await db.collection('users').doc(userRecord.uid).set({
        id: userRecord.uid,
        name: nameStr,
        email: emailStr,
        role: 'madrasa_admin',
        madrasahId: madrasahIdStr,
        phone: phoneNumberStr || null,
        status: 'active',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: context.auth.uid,
        updatedBy: context.auth.uid,
      });

      // Step 3.5: T06 settings — Batch 3+ audit finding: এই doc ছাড়া certificates/[id].tsx
      // ভুল (fallback platform) নাম দেখাতো এবং library fine rate/attendance threshold সবসময়
      // hardcoded default থাকতো (Admin-Created পথে আগে এই doc তৈরিই হতো না)
      const madrasaNameBanglaStr = typeof madrasaNameBangla === 'string' ? madrasaNameBangla : '';
      await db.collection('settings').doc(madrasahIdStr).set({
        madrasahId: madrasahIdStr,
        nameBangla: madrasaNameBanglaStr,
        name: nameStr,
        attendanceThreshold: 75,
        libraryFineRate: 5,
        currentAcademicYear: new Date().getFullYear().toString(),
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });

      // Step 4: Audit log — T04 platform_audit_logs
      await db.collection('platform_audit_logs').add({
        action: 'madrasa_admin_created',
        targetUserId: userRecord.uid,
        targetEmail: email,
        madrasahId,
        madrasaName: madrasaNameBangla || '',
        performedBy: context.auth.uid,
        performedByRole: 'super_admin',
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
      });

      console.log(`✅ Madrasa admin created: ${userRecord.uid} for madrasahId: ${madrasahId}`);

      return {
        success: true,
        uid: userRecord.uid,
        message: 'মাদ্রাসা Admin account সফলভাবে তৈরি হয়েছে',
      };
    } catch (error: unknown) {
      console.error('❌ createMadrasaAdmin error:', error);
      if (error instanceof Error && 'code' in error) {
        const fbError = error as { code: string; message: string };
        if (fbError.code === 'auth/email-already-exists') {
          throw new functions.https.HttpsError('already-exists', 'এই ইমেইল দিয়ে আগেই account আছে');
        }
        if (fbError.code === 'auth/invalid-phone-number') {
          throw new functions.https.HttpsError('invalid-argument', 'মোবাইল নম্বর সঠিক নয়');
        }
      }
      throw new functions.https.HttpsError('internal', 'Account তৈরিতে সমস্যা হয়েছে');
    }
  }));

// ─────────────────────────────────────────────────────────────────────────────
// 7. CREATE MADRASA USER — Callable Function (Blueprint M03 User Management)
//    Madrasa Admin যখন Teacher/Accountant/Parent ইত্যাদি account তৈরি করেন
// ─────────────────────────────────────────────────────────────────────────────
export const createMadrasaUser = functions
  .region('asia-south1')
  .https
  .onCall(withSentryCallable('createMadrasaUser', async (data: Record<string, unknown>, context: functions.https.CallableContext) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
    }

    // Verify caller is madrasa_admin or principal
    const callerDoc = await db.collection('users').doc(context.auth.uid).get();
    const callerData = callerDoc.data();
    if (!callerDoc.exists || !['madrasa_admin', 'principal'].includes(callerData?.role)) {
      throw new functions.https.HttpsError('permission-denied', 'শুধু Madrasa Admin ও Principal user তৈরি করতে পারবেন');
    }

    const { email, password, name, role, phoneNumber, madrasahId } = data;

    // Type casting
    const emailStr = typeof email === 'string' ? email : '';
    const passwordStr = typeof password === 'string' ? password : '';
    const nameStr = typeof name === 'string' ? name : '';
    const roleStr = typeof role === 'string' ? role : '';
    const madrasahIdStr = typeof madrasahId === 'string' ? madrasahId : '';

    // madrasahId isolation — caller must be from same madrasa
    if (callerData?.madrasahId !== madrasahIdStr) {
      throw new functions.https.HttpsError('permission-denied', 'অন্য মাদ্রাসার user তৈরি করা যাবে না');
    }

    const allowedRoles = ['principal', 'teacher', 'accountant', 'auditor', 'hostel_manager', 'library_manager', 'parent', 'student', 'donor'];
    if (!allowedRoles.includes(roleStr)) {
      throw new functions.https.HttpsError('invalid-argument', 'অনুমোদিত role নয়');
    }

    // Self-permission escalation block (Blueprint R12)
    if (roleStr === 'super_admin' || roleStr === 'platform_admin' || roleStr === 'madrasa_admin') {
      throw new functions.https.HttpsError('permission-denied', 'এই role তৈরি করার অনুমতি নেই');
    }

    if (!emailStr || !passwordStr || !nameStr || !madrasahIdStr) {
      throw new functions.https.HttpsError('invalid-argument', 'email, password, name আবশ্যক');
    }

    try {
      // Firebase Auth user তৈরি
      const userRecord = await admin.auth().createUser({
        email: emailStr,
        password: passwordStr,
        displayName: nameStr,
      });

      // Custom Claims — CRITICAL FIX (Blueprint v1.1 §4.2)
      // Security Rules check token.role & token.madrasahId — without this, all ops fail
      await admin.auth().setCustomUserClaims(userRecord.uid, {
        role: roleStr,
        madrasahId: madrasahIdStr,
      });

      // Firestore users doc
      await db.collection('users').doc(userRecord.uid).set({
        id: userRecord.uid,
        name: nameStr,
        email: emailStr,
        role: roleStr,
        madrasahId: madrasahIdStr,
        phone: phoneNumber || null,
        status: 'active',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        createdBy: context.auth.uid,
        updatedBy: context.auth.uid,
      });

      // Audit log — T38
      await db.collection('audit_logs').add({
        madrasahId,
        action: 'user_created',
        targetUserId: userRecord.uid,
        targetEmail: email,
        targetRole: role,
        performedBy: context.auth.uid,
        performedByRole: callerData?.role,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
        status: 'active',
      });

      return {
        success: true,
        uid: userRecord.uid,
        message: 'ব্যবহারকারী account সফলভাবে তৈরি হয়েছে',
      };
    } catch (error: unknown) {
      console.error('❌ createMadrasaUser error:', error);
      if (error instanceof Error && 'code' in error) {
        const fbError = error as { code: string; message: string };
        if (fbError.code === 'auth/email-already-exists') {
          throw new functions.https.HttpsError('already-exists', 'এই ইমেইল দিয়ে আগেই account আছে');
        }
      }
      throw new functions.https.HttpsError('internal', 'Account তৈরিতে সমস্যা হয়েছে');
    }
  }));

// নোট — M04 (ভর্তি Confirmation) ও M05 (অনুপস্থিতি Notification) SMS Cloud
// Function (Firestore Trigger: onStudentAdmitted, onAttendanceRecorded)
// হিসেবে এখানে ছিল, কিন্তু সরিয়ে ফেলা হলো। কারণ: যেকোনো Cloud Function
// (এমনকি কখনো manually call না হওয়া Firestore Trigger-ও) চালাতে Firebase
// Blaze Plan বাধ্যতামূলক — প্রজেক্টের ঘোষিত শূন্য-খরচ (Spark Plan) লক্ষ্যের
// সাথে সরাসরি সাংঘর্ষিক ছিল। এই দুটো কাজ এখন client-triggered Vercel API
// Route দিয়ে করা হচ্ছে (কোনো Blaze Plan লাগে না):
//   - M04: src/app/api/notify/admission/route.ts
//          (students/page.tsx-এর handleSubmit থেকে ভর্তি সফল হওয়ার পরে call হয়)
//   - M05: src/app/api/notify/absence/route.ts
//          (attendance/page.tsx-এর performSave থেকে হাজিরা save সফল হওয়ার
//           পরে call হয়, client-এই before/after diff করে newly-absent
//           ছাত্রদের ID পাঠানো হয়)
// M11 (ফি Reminder) আগেই একই কারণে Vercel API Route হিসেবে ছিল
// (src/app/api/fees/send-reminder/route.ts) — এখন তিনটাই সামঞ্জস্যপূর্ণ,
// প্রজেক্ট সম্পূর্ণভাবে Firebase Spark (ফ্রি) Plan-এ চলতে পারবে।

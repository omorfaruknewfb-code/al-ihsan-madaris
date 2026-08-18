/**
 * Migration Script — সব বিদ্যমান User-এর Firebase Custom Claims (role, madrasahId)
 *                     Firestore users (T05) document অনুযায়ী sync করা
 *
 * প্রেক্ষাপট: AuthContext.tsx-এ syncClaims() ফাংশন আগে dead-code দিয়ে বন্ধ করা
 * ছিল (dead `return` cloud function call-এর আগে) — তাই deploy-পূর্ব যত User
 * তৈরি/role-পরিবর্তন হয়েছে তাদের Custom Claims Firestore doc-এর role-এর সাথে
 * out-of-sync থাকতে পারে। যেহেতু Firestore ও Storage Security Rules সবসময়
 * request.auth.token.role (Custom Claims) থেকে permission check করে, stale
 * claims থাকলে সঠিক Firestore role থাকা সত্ত্বেও ব্যবহারকারী access পাবেন না,
 * অথবা (বেশি বিপজ্জনক) demote করার পরেও পুরনো elevated claims দিয়ে কাজ
 * করতে পারবেন।
 *
 * এই script একবার চালিয়ে সব User-এর claims বর্তমান Firestore role-এর সাথে
 * মিলিয়ে নেবে। AuthContext-এর syncClaims() fix ও functions/syncUserClaims
 * deploy করার পরে, deploy চেকলিস্টের অংশ হিসেবে এটি একবার চালাতে হবে।
 *
 * চালানোর আগে:
 *   1. Firebase Admin SDK Service Account key ডাউনলোড করুন (Project Settings → Service Accounts)
 *   2. GOOGLE_APPLICATION_CREDENTIALS env var সেট করুন (অথবা নিচে path বসান)
 *   3. প্রথমে --dry-run দিয়ে চালিয়ে আউটপুট verify করুন, তারপর আসল রান করুন
 *
 * ব্যবহার:
 *   node scripts/migrate-sync-all-claims.js --dry-run   # শুধু দেখাবে, claims বদলাবে না
 *   node scripts/migrate-sync-all-claims.js             # আসল claims sync চালাবে
 *
 * নিরাপত্তা / নীতি:
 *   - Platform-level user (role: super_admin / platform_admin) — madrasahId claim
 *     সেট হবে না (Blueprint R01 ব্যতিক্রম অনুযায়ী Platform Level-এ madrasahId নেই)
 *   - status='deleted'/'inactive' user-দের claims-ও sync করা হবে (role/madrasahId
 *     ঠিক থাকা দরকার হলে ভবিষ্যতে reactivate হলে যেন আলাদা migration না লাগে) —
 *     কিন্তু disable/active রাখার সিদ্ধান্ত Firebase Auth account নিজে
 *     disable/enable করার মাধ্যমে নেওয়া উচিত, এই script শুধু role/madrasahId claim
 *     নিয়ে কাজ করে, account enable/disable করে না
 *   - কোনো Firestore document পরিবর্তন হয় না — শুধু Firebase Auth Custom Claims set হয়
 *   - Auth uid ও Firestore users doc id একই ধরে নেওয়া হয়েছে (প্রজেক্টের কনভেনশন অনুযায়ী)
 */

const admin = require('firebase-admin');

const DRY_RUN = process.argv.includes('--dry-run');
const BATCH_DELAY_MS = 50; // Firebase Auth rate limit-এর জন্য প্রতি call-এর মাঝে ছোট বিরতি

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();
const auth = admin.auth();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function migrate() {
  console.log(`\n=== Custom Claims Sync — সব User ${DRY_RUN ? '(DRY RUN — কিছু লেখা হবে না)' : '(LIVE)'} ===\n`);

  const usersSnap = await db.collection('users').get();
  console.log(`মোট Firestore user document পাওয়া গেছে: ${usersSnap.size}\n`);

  let syncedCount = 0;
  let skippedCount = 0;
  let alreadyMatchedCount = 0;
  let errorCount = 0;

  for (const userDoc of usersSnap.docs) {
    const uid = userDoc.id;
    const data = userDoc.data();
    const role = data.role;
    const madrasahId = data.madrasahId; // platform-level role (super_admin/platform_admin) হলে undefined থাকতে পারে

    if (!role) {
      console.log(`⏭  স্কিপ: ${uid} — role field নেই Firestore doc-এ`);
      skippedCount++;
      continue;
    }

    try {
      let authUser;
      try {
        authUser = await auth.getUser(uid);
      } catch (e) {
        console.log(`⏭  স্কিপ: ${uid} (${data.name || data.email || 'নাম নেই'}) — Firebase Auth-এ কোনো account পাওয়া যায়নি (${e.code || e.message})`);
        skippedCount++;
        continue;
      }

      const currentClaims = authUser.customClaims || {};
      const targetClaims = madrasahId ? { role, madrasahId } : { role };

      const alreadyMatches =
        currentClaims.role === targetClaims.role &&
        currentClaims.madrasahId === targetClaims.madrasahId;

      if (alreadyMatches) {
        alreadyMatchedCount++;
        continue;
      }

      console.log(
        `➡️  ${uid} (${data.name || data.email || 'নাম নেই'}): ` +
        `[${JSON.stringify(currentClaims)}] → [${JSON.stringify(targetClaims)}]`
      );

      if (!DRY_RUN) {
        await auth.setCustomUserClaims(uid, targetClaims);
        await sleep(BATCH_DELAY_MS);
      }

      syncedCount++;
    } catch (err) {
      console.error(`❌ ব্যর্থ: ${uid} —`, err.message);
      errorCount++;
    }
  }

  console.log(`\n=== সারসংক্ষেপ ===`);
  console.log(`Sync করা হয়েছে (পরিবর্তন প্রয়োজন ছিল): ${syncedCount}`);
  console.log(`ইতিমধ্যে সঠিক ছিল: ${alreadyMatchedCount}`);
  console.log(`স্কিপ করা হয়েছে (role নেই / Auth account নেই): ${skippedCount}`);
  console.log(`ব্যর্থ: ${errorCount}`);
  if (DRY_RUN) {
    console.log(`\nℹ️  এটি DRY RUN ছিল — কোনো claims পরিবর্তন হয়নি। আসল sync চালাতে --dry-run flag ছাড়া চালান।`);
  } else {
    console.log(`\n⚠️  যাদের claims পরিবর্তন হয়েছে, তাদের আবার login করলে (অথবা টোকেন ৫ দিনের মধ্যে auto-refresh হলে) নতুন claims কার্যকর হবে।`);
  }
}

migrate()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration script ব্যর্থ হয়েছে:', err);
    process.exit(1);
  });

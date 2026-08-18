/**
 * Migration Script — settings.boardingCategories (T06 এর ভেতরের array)
 *                     → boarding_categories (T33, প্রতিটি ক্যাটাগরি আলাদা Document)
 *
 * প্রেক্ষাপট: আগে Hostel বাজার ক্যাটাগরি settings ডকুমেন্টের একটি array field
 * হিসেবে রাখা হতো। Blueprint v1.0 অনুযায়ী T33 আলাদা top-level collection হওয়ার
 * কথা (Classes/Sections/Subjects-এর মতো — প্রতিটি entry আলাদা document)।
 * এই স্ক্রিপ্ট প্রতিটি মাদ্রাসার settings.boardingCategories array পড়ে
 * boarding_categories collection-এ migrate করবে।
 *
 * চালানোর আগে:
 *   1. Firebase Admin SDK Service Account key ডাউনলোড করুন (Project Settings → Service Accounts)
 *   2. নিচের GOOGLE_APPLICATION_CREDENTIALS env var সেট করুন, অথবা path সরাসরি বসান
 *   3. প্রথমে --dry-run দিয়ে চালিয়ে আউটপুট verify করুন, তারপর আসল রান করুন
 *
 * ব্যবহার:
 *   node scripts/migrate-boarding-categories.js --dry-run   # শুধু দেখাবে, কিছু লিখবে না
 *   node scripts/migrate-boarding-categories.js             # আসল migration চালাবে
 *
 * নিরাপত্তা:
 *   - যে মাদ্রাসার boarding_categories collection-এ ইতিমধ্যে সক্রিয় (status='active')
 *     ডকুমেন্ট আছে, সেই মাদ্রাসা স্কিপ করা হবে (duplicate migration রোধে — idempotent)
 *   - settings.boardingCategories খালি/না-থাকা মাদ্রাসার জন্য DEFAULT তালিকা বসানো হবে
 *     (hostel/page.tsx-এর DEFAULT_BOARDING_CATEGORIES-এর সাথে মিল রেখে)
 *   - কোনো Firestore document Delete করা হয় না — শুধু নতুন boarding_categories
 *     document তৈরি হয়; settings.boardingCategories field অপরিবর্তিত/অস্পৃশ্য থাকে
 *     (চাইলে migration verify করার পরে ম্যানুয়ালি সরাতে পারেন)
 */

const admin = require('firebase-admin');

const DRY_RUN = process.argv.includes('--dry-run');

const DEFAULT_BOARDING_CATEGORIES = [
  'চাল', 'ডাল', 'তরকারি', 'মাছ', 'মাংস', 'তেল', 'মসলা', 'জ্বালানি', 'অন্যান্য',
];

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
  });
}

const db = admin.firestore();

async function migrate() {
  console.log(`\n=== T33 boarding_categories Migration ${DRY_RUN ? '(DRY RUN — কিছু লেখা হবে না)' : '(LIVE)'} ===\n`);

  const madrasasSnap = await db.collection('madrasas').get();
  console.log(`মোট মাদ্রাসা পাওয়া গেছে: ${madrasasSnap.size}\n`);

  let migratedCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const madrasaDoc of madrasasSnap.docs) {
    const madrasahId = madrasaDoc.id;
    const madrasaName = madrasaDoc.data().nameBangla || madrasaDoc.data().name || madrasahId;

    try {
      // ইতিমধ্যে migrate হয়েছে কিনা check (idempotent — দ্বিতীয়বার চালালে duplicate তৈরি হবে না)
      const existingSnap = await db.collection('boarding_categories')
        .where('madrasahId', '==', madrasahId)
        .where('status', '==', 'active')
        .limit(1)
        .get();

      if (!existingSnap.empty) {
        console.log(`⏭  স্কিপ: ${madrasaName} (${madrasahId}) — ইতিমধ্যে boarding_categories আছে`);
        skippedCount++;
        continue;
      }

      // settings ডকুমেন্ট থেকে legacy array পড়া
      const settingsSnap = await db.collection('settings')
        .where('madrasahId', '==', madrasahId)
        .limit(1)
        .get();

      let categories = DEFAULT_BOARDING_CATEGORIES;
      let source = 'default (settings.boardingCategories পাওয়া যায়নি)';

      if (!settingsSnap.empty) {
        const settingsData = settingsSnap.docs[0].data();
        if (Array.isArray(settingsData.boardingCategories) && settingsData.boardingCategories.length > 0) {
          categories = settingsData.boardingCategories;
          source = 'settings.boardingCategories';
        }
      }

      console.log(`➡️  ${madrasaName} (${madrasahId}): ${categories.length}টি ক্যাটাগরি migrate হবে [source: ${source}]`);
      console.log(`     ${categories.join(', ')}`);

      if (!DRY_RUN) {
        const batch = db.batch();
        const now = admin.firestore.FieldValue.serverTimestamp();
        categories.forEach((name) => {
          const ref = db.collection('boarding_categories').doc();
          batch.set(ref, {
            madrasahId,
            name,
            status: 'active',
            createdAt: now,
            updatedAt: now,
            createdBy: 'migration-script',
            updatedBy: 'migration-script',
          });
        });
        await batch.commit();
      }

      migratedCount++;
    } catch (err) {
      console.error(`❌ ব্যর্থ: ${madrasaName} (${madrasahId}) —`, err.message);
      errorCount++;
    }
  }

  console.log(`\n=== সারসংক্ষেপ ===`);
  console.log(`Migrate করা হয়েছে: ${migratedCount}`);
  console.log(`স্কিপ করা হয়েছে (আগে থেকেই ছিল): ${skippedCount}`);
  console.log(`ব্যর্থ: ${errorCount}`);
  if (DRY_RUN) {
    console.log(`\nℹ️  এটি DRY RUN ছিল — কোনো ডেটা লেখা হয়নি। আসল migration চালাতে --dry-run flag ছাড়া চালান।`);
  }
}

migrate()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Migration script ব্যর্থ হয়েছে:', err);
    process.exit(1);
  });

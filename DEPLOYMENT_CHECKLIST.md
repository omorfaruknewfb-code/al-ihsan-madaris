# Deployment Checklist — ৯.১ Firestore Rules / Functions / Indexes

> এই দলিলটা `DEPLOYMENT_CHECKLIST.md` নামে project root-এ রাখা হলো। Task ৯-এর
> প্রতিটি সাব-টাস্ক শেষে এখানে নতুন সেকশন যোগ হবে।

---

## ৯.১.১ — এই সেশনে যা নতুন যোগ হয়েছে (firestore.rules)

চারটি নতুন collection rules যোগ হয়েছে — deploy করার আগে এগুলো মাথায় রাখুন:

| Collection | কেন যোগ হলো | Access |
|---|---|---|
| `certificate_counters` | TC/সনদ serial number — transaction-safe (race-condition ফিক্স) | madrasa_admin/principal create+update, delete নিষিদ্ধ |
| `student_id_counters` | STU-ID serial — transaction-safe (race-condition ফিক্স) | madrasa_admin/principal create+update, delete নিষিদ্ধ |
| `teacher_gate_status` | Gate Log duplicate-entry server-side guard | teacher (নিজের) / admin+principal create+update, delete নিষিদ্ধ |
| `boarding_categories` | ডুপ্লিকেট match block মার্জ করা হয়েছে (আগে একটা bug-সহ block ছিল যেটা Admin/Principal-কে hard-delete করতে দিত — এখন শুধু Super Admin) | — |

**Composite Index-এর প্রয়োজন নেই** — এই তিনটা নতুন collection-ই শুধু deterministic ID দিয়ে সরাসরি document read/write করে (`doc(db, 'collection', id)`), কোনো `where()`+`orderBy()` query নেই। `firestore.indexes.json`-এ কোনো পরিবর্তন লাগেনি — যাচাই করা হয়েছে।

---

## ৯.১.২ — Deploy করার আগে (Pre-deploy Checklist)

```
[ ] firestore.rules-এর brace/syntax balance যাচাই — এই সেশনে manual ভাবে
    করা হয়েছে (৬১টা match block, ১৮৫টা allow statement, brace depth শূন্যে ফেরত)।
    কিন্তু ⚠️ পূর্ণাঙ্গ semantic validation-এর জন্য Firebase Emulator দিয়ে
    আসলে চালিয়ে দেখা উচিত (এই sandbox-এ storage.googleapis.com ব্লকড থাকায়
    emulator jar download করা যায়নি — তাই সেটা এখনো করা হয়নি)।

[ ] আপনার লোকাল মেশিনে/CI-তে নিচের কমান্ড চালিয়ে rules validate করুন:
      firebase emulators:start --only firestore
    কোনো syntax error থাকলে emulator শুরু হওয়ার সময়ই ধরা পড়বে।

[ ] প্রতিটি নতুন collection-এর জন্য কমপক্ষে একটা manual smoke test করুন
    Emulator-এ (নিচের ৯.১.৩ দেখুন)।

[ ] firestore.indexes.json-এ কিছু বদলায়নি — তাই আলাদা index deploy লাগবে না,
    কিন্তু deploy করার সময় দুটোই একসাথে দেওয়া নিরাপদ (নিচের কমান্ড দেখুন)।

[ ] Cloud Functions (functions/src)-এ এই সেশনে কোনো কোড পরিবর্তন হয়নি —
    তাই functions redeploy বাধ্যতামূলক না, কিন্তু rules-এর সাথে consistency
    থাকার জন্য একসাথে deploy করাই ভালো অভ্যাস (নিচের কমান্ডে অন্তর্ভুক্ত)।

[ ] Deploy করার ঠিক আগে npx tsc --noEmit (main + functions/) এবং npx eslint src
    — দুটোই এই সেশনে ইতিমধ্যে ০ error-এ confirmed।
```

---

## ৯.১.৩ — Emulator-এ Smoke Test (আপনার লোকাল মেশিনে করবেন)

```bash
# টার্মিনাল ১:
firebase emulators:start --import=./emulator-data --export-on-exit

# টার্মিনাল ২ (emulator চলা অবস্থায়):
# Firestore Emulator UI: http://localhost:4000/firestore
```

Emulator UI থেকে ম্যানুয়ালি এই ৩টা document তৈরি করে দেখুন rules ঠিকভাবে কাজ করছে কিনা:

1. `certificate_counters/{madrasahId}_tc_2026` — madrasa_admin role দিয়ে create করার চেষ্টা করুন (সফল হওয়া উচিত), তারপর অন্য madrasahId দিয়ে read করার চেষ্টা করুন (ব্যর্থ হওয়া উচিত — tenant isolation)।
2. `student_id_counters/{madrasahId}_2026` — একই ভাবে।
3. `teacher_gate_status/{teacherId}` — teacher নিজের document লিখতে পারবেন, কিন্তু delete করতে পারবেন না (rules-এ `allow delete: if false`)।

---

## ৯.১.৪ — Deploy Command (চূড়ান্ত)

> **📌 Spark (ফ্রি) Plan-এ শুধু ধাপ ১ যথেষ্ট** — মূল অ্যাপ চালাতে Cloud
> Functions লাগে না (User তৈরি, SMS notification — সব Vercel API Route)।
> ধাপ ২ শুধু তখনই দরকার যদি Blaze Plan activate করে থাকেন এবং automated
> backup/trial-expiry-check/Signup-OTP চান।

```bash
# ধাপ ১ — rules ও indexes (Spark Plan-এ যথেষ্ট, Cloud Functions ছাড়াই):
firebase deploy --only firestore:rules,firestore:indexes,storage --project al-ihsan-madaris

# ধাপ ২ (ঐচ্ছিক — শুধু Blaze Plan activate করলে):
firebase deploy --only functions --project al-ihsan-madaris
```

> ⚠️ **গুরুত্বপূর্ণ:** `firebase deploy --only firestore:rules` কমান্ড নিজেই
> deploy করার আগে server-side-এ rules validate করে — syntax ভুল থাকলে deploy
> ব্যর্থ হবে এবং production-এ কিছু বদলাবে না (আপনার আগের rules-ই সক্রিয় থাকবে)।
> তাই ভুল rules দিয়ে production ভেঙে যাওয়ার ঝুঁকি কম, কিন্তু তারপরও উপরের
> Emulator smoke test করে নেওয়া বাঞ্ছনীয়।

---

## ৯.১.৫ — Deploy-এর পরে যাচাই

```
[ ] Firebase Console → Firestore → Rules ট্যাবে গিয়ে নতুন rules published
    হয়েছে কিনা এবং timestamp সঠিক কিনা দেখুন।
[ ] একটা real madrasa admin account দিয়ে login করে student admission ও
    certificate issue করে দেখুন (নতুন counter logic আসলে কাজ করছে কিনা)।
[ ] Teacher Gate Log-এ পরপর দুইবার "প্রবেশ" চাপার চেষ্টা করুন — দ্বিতীয়বার
    ব্যর্থ হওয়া উচিত (server-side duplicate guard)।
[ ] Firebase Console → Firestore → Data-তে গিয়ে নতুন
    certificate_counters/student_id_counters/teacher_gate_status
    document তৈরি হচ্ছে কিনা visually confirm করুন।
```

---

## ৯.২ — Migration Script Dry-run

### ৯.২.১ — প্রজেক্টে থাকা ২টা migration script (উভয়ই ইতিমধ্যে সঠিকভাবে তৈরি)

| Script | কাজ | Idempotent? | Destructive? |
|---|---|---|---|
| `scripts/migrate-boarding-categories.js` | `settings.boardingCategories` array → `boarding_categories` (T33) আলাদা collection-এ migrate | ✅ হ্যাঁ — যে মাদ্রাসার আগে থেকে active document আছে সেটা skip করে | ❌ না — কোনো document delete হয় না, শুধু নতুন তৈরি হয় |
| `scripts/migrate-sync-all-claims.js` | সব User-এর Firebase Auth Custom Claims (role, madrasahId) Firestore-এর সাথে sync | ✅ হ্যাঁ — বারবার চালালেও ক্ষতি নেই, শুধু claims re-set হয় | ❌ না — কোনো Firestore document পরিবর্তন হয় না |

**✅ কোনো কোড পরিবর্তন লাগেনি** — দুটো script-ই ইতিমধ্যে `--dry-run` flag, per-item try/catch (একটা ব্যর্থ হলে বাকিগুলো থামবে না), এবং clear সারসংক্ষেপ output সহ যথাযথভাবে লেখা আছে। শুধু যাচাই করে দেখেছি (code review) — কোনো bug পাইনি।

### ৯.২.২ — চালানোর ধাপ (আপনার লোকাল মেশিনে বা secure server-এ, browser থেকে নয়)

```bash
# ধাপ ১ — Service Account key প্রস্তুত করুন
#   Firebase Console → Project Settings → Service Accounts → Generate New Private Key
export GOOGLE_APPLICATION_CREDENTIALS="/path/to/serviceAccountKey.json"

# ধাপ ২ — প্রথমে DRY RUN (কিছু লিখবে না, শুধু কী হবে দেখাবে)
node scripts/migrate-boarding-categories.js --dry-run
node scripts/migrate-sync-all-claims.js --dry-run

# ধাপ ৩ — Dry-run output মনোযোগ দিয়ে পড়ুন:
#   - কতগুলো মাদ্রাসা/ইউজার "migrate হবে" দেখাচ্ছে সেটা প্রত্যাশিত সংখ্যার কাছাকাছি কিনা
#   - কোনো "❌ ব্যর্থ" লাইন আছে কিনা (থাকলে migrate করার আগে কারণ বের করুন)
#   - boarding_categories script-এ "default categories" ব্যবহার হচ্ছে এমন
#     মাদ্রাসার সংখ্যা যুক্তিসঙ্গত কিনা (এরা আসলে custom category বসাননি কিনা যাচাই করুন)

# ধাপ ৪ — Dry-run output ঠিক থাকলে আসল migration চালান (flag ছাড়া)
node scripts/migrate-boarding-categories.js
node scripts/migrate-sync-all-claims.js

# ধাপ ৫ — Console-এ summary output সংরক্ষণ করে রাখুন (কপি-পেস্ট করে একটা
#   text file-এ) — migration audit trail হিসেবে কাজ করবে।
```

### ৯.২.৩ — Migration-এর পরে যাচাই

```
[ ] Firebase Console → Firestore → boarding_categories collection-এ গিয়ে
    কয়েকটা মাদ্রাসার document manually spot-check করুন (নাম, madrasahId ঠিক আছে কিনা)
[ ] একটা টেস্ট user দিয়ে login করে দেখুন role/permission ঠিকভাবে কাজ করছে কিনা
    (claims sync সফল হয়েছে কিনা তার প্রমাণ)
[ ] Hostel বাজার পেজে গিয়ে category dropdown-এ migrate হওয়া category-গুলো
    দেখাচ্ছে কিনা যাচাই করুন
```

---

## ৯.৩ — Production Firebase Project (Blaze Plan) Checklist

### ৯.৩.০ — এই ধাপে কোডে যা ঠিক করা হলো

- **🔴 `.gitignore` ফাইলটাই প্রজেক্টে ছিল না** — এটা এই সেশনের সবচেয়ে গুরুত্বপূর্ণ আবিষ্কার।
  Supplement v1.1 §৮.২-এ warning ছিল "Firebase API Key .gitignore-এ থাকলেও zip-এ expose
  হয়ে যাচ্ছে" — কিন্তু আসলে .gitignore-ই কোথাও ছিল না, তার মানে `.env.local`,
  `node_modules`, Service Account key JSON — সব কিছু git commit-এ চলে যাওয়ার ঝুঁকি ছিল।
  একটা সম্পূর্ণ `.gitignore` তৈরি করা হলো (env files, service account keys,
  node_modules, build output, editor/OS files সব কভার করে)।
  ⚠️ **আপনার যদি ইতিমধ্যে git repo থাকে এবং আগে কখনো `.env.local` বা কোনো
  service-account JSON commit হয়ে থাকে, শুধু .gitignore যোগ করলে সেই পুরনো commit
  history থেকে মুছে যাবে না** — সেক্ষেত্রে `git log --all --full-history -- .env.local`
  দিয়ে চেক করুন, থাকলে `git filter-repo` বা BFG Repo-Cleaner দিয়ে history থেকে
  মুছে ফেলুন এবং **সব credential rotate করুন** (নতুন Firebase API key, নতুন Service
  Account key জেনারেট করুন — পুরনোগুলো git history-তে থাকলে leaked ধরে নিতে হবে)।
- **`.env.example` অসম্পূর্ণ ছিল** — কোডে ব্যবহৃত কিন্তু template-এ না থাকা env var পাওয়া গেছে:
  `FIREBASE_SERVICE_ACCOUNT_KEY` (Admin SDK — এটা ছাড়া User তৈরি/Hard Delete API route কাজ করবে না),
  `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` + `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` (এটা ছাড়া ছবি আপলোড ব্যর্থ হবে),
  `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` + `RECAPTCHA_SECRET_KEY` (Signup spam protection)।
  সব যোগ করে দেওয়া হয়েছে, ব্যাখ্যাসহ।
- **`.firebaserc`-এ শুধু `default` alias ছিল** — `staging` ও `production` alias যোগ করা হয়েছে,
  যাতে `firebase use production` দিয়ে সহজে project switch করা যায়। (`production` আপাতত
  `al-ihsan-madaris-prod` placeholder — নিচের ৯.৩.১ ধাপে আসল project তৈরি করে এই ID
  আপডেট করে দিতে হবে।)

### ৯.৩.১ — নতুন Production Firebase Project তৈরি (Firebase Console-এ ম্যানুয়ালি)

> **📌 আপডেট — Blaze Plan এখন সম্পূর্ণ ঐচ্ছিক।** প্রজেক্ট এখন সম্পূর্ণভাবে
> Firebase **Spark (ফ্রি) Plan**-এ চলার জন্য ডিজাইন করা — User তৈরি, SMS
> notification (ভর্তি/অনুপস্থিতি/ফি reminder), সবকিছু Vercel API Route দিয়ে
> হয়, কোনো Cloud Function-এর দরকার নেই মূল অ্যাপ চালাতে। Blaze Plan শুধু
> তখনই লাগবে যদি ভবিষ্যতে চান: (ক) স্বয়ংক্রিয় দৈনিক Backup, (খ) Trial/
> Subscription expiry-র hourly check, (গ) automated Signup OTP verification।
> এই তিনটা ছাড়া বাকি পুরো সফটওয়্যার Spark Plan-এই সম্পূর্ণ কাজ করবে।

```
[ ] Firebase Console → Add Project → নাম: "al-ihsan-madaris-prod" (বা পছন্দমতো)
[ ] Google Analytics: ঐচ্ছিক (না রাখলেও চলবে, খরচ কমে)
[ ] Spark (ফ্রি) Plan-এই থাকুন — কিছু করার দরকার নেই, এটাই ডিফল্ট
[ ] (ঐচ্ছিক, পরে যেকোনো সময়) Settings → Usage and billing → Modify plan → Blaze
    (Pay as you go) — শুধু যদি উপরের ৩টা backup/scheduled feature চান
```

### ৯.৩.২ — প্রয়োজনীয় Service Enable করা

```
[ ] Authentication → Get Started → Sign-in method → Email/Password → Enable
[ ] Firestore Database → Create Database → Production mode → Location: asia-south1
    (firebase.json-এ ইতিমধ্যে asia-south1 নির্ধারিত আছে — ঢাকা থেকে সবচেয়ে কাছের region)
[ ] Storage → Get Started → Production mode → একই region (asia-south1)
[ ] Functions → এই মুহূর্তে দরকার নেই (Spark Plan-এ deploy হবে না, ও লাগবেও না)
```

### ৯.৩.৩ — API Key Restriction (নিরাপত্তা — গুরুত্বপূর্ণ)

```
[ ] Google Cloud Console → APIs & Services → Credentials
[ ] "Browser key (auto created by Firebase)" খুঁজুন → Edit
[ ] Application restrictions → HTTP referrers (web sites) নির্বাচন করুন
[ ] Website restrictions-এ যোগ করুন:
      https://your-production-domain.com/*
      https://*.vercel.app/*   (Vercel preview deployment-এর জন্য, ঐচ্ছিক)
[ ] Save করুন
```

> ⚠️ এই restriction ছাড়া API key public থাকলেও যে কেউ আপনার Firebase API key
> কপি করে অন্য domain থেকে ব্যবহার করতে পারবে (Firebase API key secret নয়,
> কিন্তু referrer-restriction না থাকলে quota abuse সম্ভব)।

### ৯.৩.৪ — Billing Budget Alert সেট করা

```
[ ] Google Cloud Console → Billing → Budgets & alerts → Create Budget
[ ] Scope: শুধু এই project নির্বাচন করুন
[ ] Amount: একটা আনুমানিক মাসিক সীমা দিন (M24 backup + M02 cost monitor-এর হিসাব
    অনুযায়ী ছোট platform-এ ৳৫০-১৫০/মাস ধরা হয়েছে Blueprint-এ — শুরুতে রক্ষণশীল
    একটা alert threshold রাখুন, যেমন $10/মাস)
[ ] Alert threshold: 50%, 90%, 100% — ইমেইল notification
```

### ৯.৩.৫ — Firebase Cost Monitor Widget সক্রিয় করা (M02 — ঐচ্ছিক কিন্তু recommended)

`FirebaseCostMonitorWidget.tsx` এখন পর্যন্ত placeholder mode-এ চলে (কোড এই সেশনে i18n
ঠিক করা হয়েছে, কিন্তু আসল ডেটা দেখাতে GCP-তে ম্যানুয়াল setup লাগবে — `functions/src/billing.ts`
ফাইলেই বিস্তারিত ধাপ কমেন্ট আকারে লেখা আছে):

```
[ ] GCP Console → Billing → Billing export → BigQuery export → Enable
    "Detailed usage cost" export, dataset নাম দিন (যেমন: billing_export)
[ ] সেই dataset-এ Cloud Function service account
    ({project-id}@appspot.gserviceaccount.com)-কে "BigQuery Data Viewer" role দিন
[ ] firebase functions:config:set billing.project_id="YOUR_GCP_PROJECT_ID" \
                                  billing.dataset="billing_export" \
                                  billing.table="gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX"
    (টেবিলের নাম export enable করার কিছুক্ষণ পর BigQuery dataset-এ গিয়ে দেখে নিতে হবে)
[ ] এই config সেট না করলেও অ্যাপ ভাঙবে না — Widget "placeholder data" নোট দেখাবে,
    error দেখাবে না (graceful fallback আগে থেকেই কোডে আছে)।
```

### ৯.৩.৬ — Vercel-এ Environment Variables সেট করা

`.env.example`-এর (এই ধাপে আপডেট করা) প্রতিটা variable Vercel Project Settings →
Environment Variables-এ বসাতে হবে:

```
[ ] NEXT_PUBLIC_FIREBASE_API_KEY, AUTH_DOMAIN, PROJECT_ID, STORAGE_BUCKET,
    MESSAGING_SENDER_ID, APP_ID — production Firebase project থেকে (Project Settings → General → Your apps → Web app config)
[ ] FIREBASE_SERVICE_ACCOUNT_KEY — Service Account JSON পুরোটা এক লাইনে stringify করে বসান
      (Node.js-এ quickly করতে পারেন: node -e "console.log(JSON.stringify(require('./serviceAccountKey.json')))")
[ ] NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET
[ ] NEXT_PUBLIC_RECAPTCHA_SITE_KEY, RECAPTCHA_SECRET_KEY
[ ] NEXT_PUBLIC_SENTRY_DSN, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT
[ ] NEXT_PUBLIC_USE_FIREBASE_EMULATOR=false  (production-এ সবসময় false)
[ ] প্রতিটা variable-এর জন্য "Production" environment scope নির্বাচন করুন
    (Preview/Development-এর জন্য চাইলে staging Firebase project-এর মান আলাদাভাবে দিতে পারেন)
```

### ৯.৩.৭ — Dev vs Production আলাদা রাখার নিশ্চয়তা

```
[ ] .firebaserc-এ এখন staging ও production আলাদা alias আছে (এই ধাপে যোগ করা হলো)
[ ] .env.local (লোকাল development) সবসময় staging/dev Firebase project-এর মান রাখবে —
    কখনো production project-এর credentials লোকাল মেশিনে .env.local-এ রাখবেন না
[ ] Vercel-এ Production ও Preview environment-এর জন্য env var আলাদা scope-এ সেট করুন
    (Vercel নিজেই এই আলাদাকরণ সমর্থন করে — Environment dropdown-এ Production/Preview/Development)
[ ] production Firebase project-এর Service Account key ফাইল local মেশিনে ছাড়া কোথাও
    commit/push করবেন না (.gitignore-এ *.json for service accounts যোগ করে রাখুন, যদি
    আগে থেকে না থাকে)
```

---

*পরবর্তী সেকশন (৯.৪ — Domain ও SMS Provider) পরের ধাপে যোগ হবে।*

---

## ৯.৪ — Domain ও SMS Provider Production Switch

### ৯.৪.১ — Custom Domain কেনা ও Vercel-এ যুক্ত করা

```
[ ] Domain কিনুন (Namecheap/GoDaddy/অথবা বাংলাদেশি রেজিস্ট্রার — .com.bd হলে BTCL/ICANN
    সংশ্লিষ্ট রেজিস্ট্রার থেকে)
[ ] Vercel Project → Settings → Domains → Add Domain → আপনার ডোমেইন লিখুন
[ ] Vercel যে DNS record দেখাবে সেগুলো আপনার domain registrar-এর DNS panel-এ বসান:
      রুট ডোমেইন (example.com):       A record → 76.76.21.21 (Vercel-এর IP, ওরা আসলে দেখাবে)
      www সাব-ডোমেইন (www.example.com): CNAME record → cname.vercel-dns.com
    (ঠিক মান Vercel-এর Domains পেজে automatically দেখাবে — উপরেরটা সাধারণ উদাহরণ)
[ ] DNS propagate হতে ৫ মিনিট থেকে ৪৮ ঘণ্টা লাগতে পারে (সাধারণত ১৫-৩০ মিনিটেই হয়ে যায়)
[ ] Vercel স্বয়ংক্রিয়ভাবে SSL certificate issue করবে (Let's Encrypt) — কিছু করতে হবে না
[ ] Domain active হওয়ার পর যাচাই করুন: https://আপনার-ডোমেইন → landing page লোড হচ্ছে কিনা
```

### ৯.৪.২ — কোডে যেখানে placeholder domain হার্ডকোড করা আছে (আপডেট করতে হবে)

```
[ ] src/app/dashboard/super-admin/platform-settings/page.tsx (লাইন ~34)
    → DEFAULT_CONTACT.platformUrl = 'https://madrasasoft.com'
    এটা শুধু প্রথমবার Platform Settings তৈরি হওয়ার সময় default value —
    কোড পরিবর্তনের দরকার নেই, Super Admin login করে
    Settings → Platform Settings গিয়ে platformUrl field-এ আসল domain বসিয়ে Save করলেই হবে।

[ ] src/app/dashboard/madrasa-admin/website-cms/page.tsx (লাইন ~394)
    → {madrasahId}.madrasasoft.com — এটা M23 Website CMS module-এ madrasa admin-কে
    দেখানো হয় "আপনার subdomain এরকম হবে" বোঝাতে। এটা সত্যিকারের হার্ডকোড —
    আপনার আসল domain ঠিক হওয়ার পর এই ফাইলে madrasasoft.com টা replace করে
    আপনার domain বসাতে হবে (যেমন: {madrasahId}.al-ihsanmadaris.com)।
    ⚠️ এটা M23 Paid Add-on-এর অংশ — এখনই সক্রিয় করার দরকার না থাকলে পরে করলেও চলবে।
```

### ৯.৪.৩ — SMS Provider — বর্তমান বাস্তব অবস্থা (আপডেট — এখন সম্পূর্ণ শূন্য-খরচ)

> **আপডেট নোট (২য়বার):** প্রথমে M04/M05 Cloud Function (Firestore Trigger)
> হিসেবে বানানো হয়েছিল, যেটার জন্য Blaze Plan লাগত — এটা প্রজেক্টের নিজস্ব
> "সম্পূর্ণ ফ্রিতে লাইভ করা" লক্ষ্যের সাথে সাংঘর্ষিক ছিল (owner-এর সরাসরি
> প্রশ্নে ধরা পড়ে)। এখন দুটোই Vercel API Route-এ রূপান্তর করা হয়েছে — পুরো
> SMS feature (M04+M05+M11) এখন সম্পূর্ণভাবে Firebase **Spark (ফ্রি) Plan**-এ
> চলে, কোনো Blaze লাগে না।

| Blueprint অনুযায়ী SMS ব্যবহার | কোডে বাস্তবতা |
|---|---|
| M04 — ভর্তি Confirmation SMS | ✅ **এখনই কার্যকর** — `src/app/api/notify/admission/route.ts` (Vercel API Route) — students/page.tsx-এর ভর্তি সফল হওয়ার পরে client call করে |
| M05 — অনুপস্থিতি Notification SMS | ✅ **এখনই কার্যকর** — `src/app/api/notify/absence/route.ts` (Vercel API Route) — attendance/page.tsx-এর হাজিরা save সফল হওয়ার পরে client before/after diff করে newly-absent ছাত্রদের ID পাঠায় |
| M11 — ফি Reminder SMS | ✅ **এখনই কার্যকর** — `src/app/api/fees/send-reminder/route.ts` + Due Report পেজে checkbox + বাটন |
| Signup — Mobile OTP Verification | ⚠️ Cloud Function (`sendSignupOtp`/`verifySignupOtp`) হিসেবে আছে (Blaze লাগবে), client থেকে ইচ্ছাকৃতভাবে stub — নিচে দেখুন |

**কোনোটার জন্যই এখন Blaze Plan লাগে না** (Signup OTP বাদে, যেটা ইচ্ছাকৃতভাবে অফ রাখা)। তিনটা SMS feature-ই Vercel API Route (Firebase Admin SDK দিয়ে সরাসরি) — Firebase Spark (ফ্রি) Plan-এ পুরোপুরি চলবে।

**গুরুত্বপূর্ণ — actual SMS পাঠানো এখনো sandbox mode-এ:** তিনটাই
`sendSms()` helper ব্যবহার করে (`src/lib/sms.ts` — একটাই ফাইল এখন, যেহেতু
আর কোনো Cloud Function নেই)। এই মুহূর্তে কোনো real SMS provider integrate
করা হয়নি — SMS পাঠানোর "চেষ্টা" console-এ log হয় মাত্র (ফোন নম্বর redact করা
থাকে), বাস্তবে কোনো SMS যায় না। প্রোডাকশনে সত্যিকারের SMS পাঠাতে নিচের
৯.৪.৪ ধাপ অনুসরণ করুন — provider যোগ করলেই তিনটা feature-ই একসাথে সক্রিয়
হয়ে যাবে (কোনো Blaze লাগবে না)।

**Signup OTP-এর বিশেষ অবস্থা:** `functions/src/index.ts`-এ `sendSignupOtp`/`verifySignupOtp`
নামে দুটো সম্পূর্ণ, নিরাপদ (server-side generate/verify, rate-limited, Firestore-এ
`otp_verifications` collection-এ store) Cloud Function আছে (Blaze Plan লাগবে
এটা কাজ করাতে) — কিন্তু `src/app/signup/page.tsx`-এ `handleSendOtp`/`handleVerifyOtp`
ইচ্ছাকৃতভাবে stub করা (এই দুটো ফাংশন শুধু "মোবাইল যাচাই ঐচ্ছিক" মেসেজ দেখায়,
আসলে কল করে না)। Mobile যাচাই এখন Super Admin ম্যানুয়ালি করেন Paid Activation-এর
আগে — এটাও সম্পূর্ণ ফ্রি প্ল্যানে চলার সাথে সামঞ্জস্যপূর্ণ, তাই পরিবর্তনের
দরকার নেই যদি না আপনি ভবিষ্যতে automated OTP verification চান।

### ৯.৪.৪ — SMS Provider সক্রিয় করতে (আসল SMS পাঠাতে) যা করতে হবে

```
[ ] SSLCOMMERZ SMS বা Twilio-তে account খুলুন, API key সংগ্রহ করুন
[ ] Vercel Environment Variables-এ SMS_API_KEY সেট করুন
[ ] src/lib/sms.ts-এর TODO কমেন্টের জায়গায় প্রকৃত provider-এর HTTP API call বসান
[ ] Redeploy করুন — এরপর M04 (ভর্তি), M05 (অনুপস্থিতি), M11 (ফি Reminder)
    তিনটাই একসাথে আসল SMS পাঠাবে, কোনো Blaze Plan লাগবে না
[ ] টেস্ট করুন: একজন টেস্ট ছাত্র ভর্তি করে দেখুন SMS log/পাঠানো হচ্ছে কিনা,
    একজন ছাত্রকে অনুপস্থিত মার্ক করে ও Due Report থেকে reminder পাঠিয়ে একই যাচাই করুন

  Signup OTP (ঐচ্ছিক, চাইলে সক্রিয় করতে পারেন — এটার জন্য Blaze Plan লাগবে):
[ ] প্রথমে Firebase Blaze Plan activate করুন (§৯.৩.১)
[ ] Cloud Functions config সেট করুন:
      firebase functions:config:set sms.apikey="YOUR_API_KEY" sms.provider="sslcommerz"
[ ] functions/src/index.ts-এর sendSignupOtp ফাংশনে TODO কমেন্টের জায়গায়
    প্রকৃত SMS পাঠানোর কোড বসাতে হবে
[ ] src/app/signup/page.tsx-এর handleSendOtp/handleVerifyOtp (লাইন ~138-160) থেকে
    "ঐচ্ছিক" stub সরিয়ে httpsCallable-ভিত্তিক আসল call বসাতে হবে — এটার জন্য
    firebase/functions client SDK আবার যোগ করতে হবে (src/lib/firebase.ts-এ
    এই মুহূর্তে ইচ্ছাকৃতভাবে বাদ দেওয়া আছে, দেখুন সেই ফাইলের কমেন্ট)
```

---

*পরবর্তী সেকশন (৯.৫ — Cross-tenant Security Test) পরের ধাপে যোগ হবে।*

---

## ৯.৫ — Cross-tenant Security Test

### ৯.৫.১ — Automated Rules Unit Test (নতুন — `tests/firestore-rules.test.ts`)

`@firebase/rules-unit-testing` (v5.0.1) devDependency হিসেবে যোগ করা হয়েছে এবং
একটা real, runnable test file লেখা হয়েছে — student data isolation, নতুন counter
collection isolation, Teacher Gate Log immutability, Audit Log immutability, এবং
R12 self-permission-modification block — এই ৫টা category-তে মোট ৭টা test case।

```bash
# টার্মিনাল ১ — Emulator চালু রাখুন:
firebase emulators:start --only firestore

# টার্মিনাল ২:
npm run test:rules
```

> ⚠️ **সততার সাথে জানাচ্ছি:** এই sandbox environment-এ `storage.googleapis.com`
> network-ব্লকড থাকায় Firestore Emulator jar ডাউনলোড করা যায়নি, তাই এই test
> file আমি নিজে চালিয়ে "পাস" নিশ্চিত করতে পারিনি। TypeScript দিয়ে পুরো file
> typecheck করেছি (একটা real API-misuse bug এভাবেই ধরা পড়েছিল —
> `withSecurityRulesDisabled`-এর ভুল ব্যবহার — এবং ঠিক করা হয়েছে), কিন্তু
> logic-level correctness (rules আসলে expected আচরণ করছে কিনা) আপনার লোকাল
> মেশিনে/CI pipeline-এ একবার চালিয়ে verify করা **deploy করার আগে বাধ্যতামূলক**।

### ৯.৫.২ — ম্যানুয়াল Cross-tenant Test প্ল্যান (দুইটা টেস্ট মাদ্রাসা দিয়ে)

Automated test যতই থাকুক, production-এ যাওয়ার আগে একবার সত্যিকারের ব্রাউজার
দিয়ে ম্যানুয়ালি যাচাই করা উচিত — নিচের checklist অনুসরণ করুন:

```
প্রস্তুতি:
[ ] দুটো টেস্ট মাদ্রাসা তৈরি করুন Super Admin দিয়ে — "টেস্ট মাদ্রাসা ক" ও "টেস্ট মাদ্রাসা খ"
[ ] প্রতিটাতে আলাদা Admin account, কয়েকজন করে ছাত্র/শিক্ষক তৈরি করুন
[ ] দুটো আলাদা ব্রাউজার (অথবা একটাতে normal window, আরেকটাতে incognito) দিয়ে
    দুই মাদ্রাসার Admin দিয়ে একইসাথে login করুন

চেক করুন (প্রতিটার জন্য "মাদ্রাসা ক"-এর Admin দিয়ে "মাদ্রাসা খ"-এর data দেখার/এডিট করার চেষ্টা করুন):
[ ] ছাত্র তালিকা — URL-এ সরাসরি student ID বদলে অন্য মাদ্রাসার ছাত্র দেখা যায় কিনা
    (যেমন /dashboard/madrasa-admin/students/[অন্য-মাদ্রাসার-student-id])
[ ] ফি রেকর্ড — অন্য মাদ্রাসার ছাত্রের ফি history URL দিয়ে অ্যাক্সেস করার চেষ্টা
[ ] Report পেজ — কোনো report-এ কি ভুলবশত সব মাদ্রাসার ডেটা একসাথে দেখাচ্ছে
    (madrasahId filter মিস হয়ে গেছে কিনা — বিশেষ করে aggregate/summary report)
[ ] Certificate/TC — অন্য মাদ্রাসার ইস্যু করা certificate নম্বর/ID দিয়ে দেখার চেষ্টা
[ ] Teacher Gate Log — অন্য মাদ্রাসার শিক্ষকের gate history দেখার চেষ্টা
[ ] Settings — অন্য মাদ্রাসার Fee Structure/Class/Academic Year সেটিংস দেখা/বদলানো
[ ] Browser DevTools Console থেকে সরাসরি Firestore SDK call করে (যদি জানেন)
    অন্য মাদ্রাসার collection query করার চেষ্টা — rules ব্লক করছে কিনা
[ ] Network tab-এ API route call (/api/admin/*) monitor করুন — response-এ
    ভুলবশত অন্য মাদ্রাসার তথ্য leak হচ্ছে কিনা
```

**প্রতিটা "চেষ্টা"-র প্রত্যাশিত ফলাফল: ব্যর্থ হওয়া (permission denied বা empty result)।**
যদি কোনো একটাতেও সফল হয় (অন্য মাদ্রাসার data দেখা/এডিট করা গেছে), সেটা একটা
critical security bug — deploy করার আগেই ঠিক করতে হবে।

---

*পরবর্তী সেকশন (৯.৬ — Payment Gateway Activation) পরের ধাপে যোগ হবে।*

---

## ৯.৬ — Payment Gateway Activation

### ৯.৬.১ — বর্তমান বাস্তব অবস্থা (সৎভাবে বলছি — আগের সাব-টাস্কগুলোর মতোই)

কোড খুঁজে দেখেছি — Blueprint M11-এ বলা ছিল "Payment Gateway Structure এখনই
তৈরি: bKash/Nagad/SSLCommerz — ভবিষ্যতে Activate"। বাস্তবে যা পাওয়া গেছে:

| যা আছে | যা নেই |
|---|---|
| `paymentMethod: 'cash' \| 'bkash' \| 'nagad' \| 'bank'` — Fee entry form-এ একটা dropdown, Admin/Accountant ম্যানুয়ালি রেকর্ড করেন ছাত্র/অভিভাবক কীভাবে টাকা দিয়েছেন | কোনো bKash/Nagad/SSLCommerz API integration |
| `T42 payment_transactions` collection constant সংজ্ঞায়িত (`src/constants/collections.ts`) | এই collection-এ কোথাও কোনো read/write নেই — সম্পূর্ণ অব্যবহৃত |
| — | কোনো Checkout/Payment-request flow, webhook handler, transaction verification |

**এক কথায়:** এটা payment gateway "Structure" নয় — এটা শুধু একটা manual
record-keeping label। ছাত্র/অভিভাবক bKash app দিয়ে personal number-এ টাকা
পাঠান, Admin সেটা দেখে "bKash" নির্বাচন করে entry করেন। কোনো automatic
payment/verification হয় না।

### ৯.৬.২ — সত্যিকারের Payment Gateway Activate করতে যা লাগবে (এখনো তৈরি করতে হবে)

এটা "activate" করার মতো existing structure নেই — এটা একটা নতুন feature
হিসেবে **তৈরি** করতে হবে। ধাপগুলো:

```
[ ] bKash/Nagad/SSLCommerz Merchant Account খুলুন (ব্যবসায়িক KYC লাগবে —
    Trade License, TIN ইত্যাদি)
[ ] Sandbox/Test credentials নিয়ে প্রথমে test করুন (তিনটা gateway-ই sandbox
    mode সরবরাহ করে)
[ ] Cloud Function-এ নতুন endpoint তৈরি করতে হবে:
      - initiatePayment — gateway-তে payment request পাঠানো, redirect URL পাওয়া
      - paymentWebhook/IPN — gateway থেকে success/fail callback receive করা
        (⚠️ এটা Cloud Function HTTP endpoint হতে হবে, callable নয় — গেটওয়ে
        সরাসরি HTTP POST করবে)
      - verifyPayment — webhook পাওয়ার পরেও gateway-র নিজস্ব verify API দিয়ে
        double-check করা (স্পুফিং রোধে — শুধু webhook trust করা নিরাপদ না)
[ ] T42 payment_transactions collection-এ প্রতিটা attempt (pending/success/failed)
    record করতে হবে — transaction ID, amount, gateway response সহ
[ ] সফল payment হলে student_fees (T15)-এ atomic transaction দিয়ে link করতে হবে
    (Blueprint R05 — টাকার Entry-তে Transaction/Batched Write বাধ্যতামূলক)
[ ] firestore.rules-এ payment_transactions-এর জন্য rules যোগ করতে হবে —
    client থেকে সরাসরি "success" status লিখতে না পারা উচিত (শুধু Cloud
    Function/Admin SDK-ই status আপডেট করবে, client শুধু read করবে)
[ ] Frontend-এ Checkout UI — fees/page.tsx-এ "bKash দিয়ে পে করুন" বাটন,
    gateway-এর redirect page-এ পাঠানো, ফেরত আসার পর status দেখানো
```

### ৯.৬.৩ — Env Var (feature তৈরি হওয়ার পরে লাগবে)

```
[ ] BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD
[ ] NAGAD_MERCHANT_ID, NAGAD_MERCHANT_PRIVATE_KEY, NAGAD_PG_PUBLIC_KEY
[ ] SSLCOMMERZ_STORE_ID, SSLCOMMERZ_STORE_PASSWORD
    (এগুলো সবই Cloud Functions config/secrets-এ যাবে, কখনো
    NEXT_PUBLIC_* prefix দিয়ে client-এ expose করা যাবে না — এগুলো secret key)
```

### ৯.৬.৪ — সুপারিশ

এটা একটা যথেষ্ট বড় কাজ (নতুন Cloud Function endpoint, security-sensitive webhook
handling, তিনটা আলাদা gateway-র আলাদা API) — এই deployment checklist-এর অংশ
হিসেবে না রেখে **আলাদা development phase হিসেবে পরিকল্পনা করা উচিত।**
এখনকার মতো manual bKash/Nagad personal-number পদ্ধতি (Admin manually verify করে
entry করেন) ছোট পরিসরে (কয়েকটা পাইলট মাদ্রাসা) সম্পূর্ণ কার্যকর এবং নিরাপদ —
তাড়াহুড়া করে payment gateway integrate করার দরকার নেই যতক্ষণ না transaction
volume বাড়ে।

---

## ✅ Task ৯ — সম্পূর্ণ (৯.১ থেকে ৯.৬)

চূড়ান্ত সারসংক্ষেপ রিপোর্ট এই দলিলের বাইরে conversation-এ আলাদাভাবে দেওয়া হয়েছে।

---

## 🔍 Post-completion স্বাধীন Audit — ফলাফল ও ফিক্স

Task ৯ সম্পূর্ণ হওয়ার পর একটা সম্পূর্ণ, স্বাধীন (skeptical) audit করা হয়েছিল —
আগের কোনো দাবি বিশ্বাস না করে সরাসরি কোড পড়ে/কমান্ড চালিয়ে যাচাই। ফলাফল:

- **🟠 High (fix করা হয়েছে):** `hostel/page.tsx`-এ `hostel_bazaar_expenses`
  (একটা financial entry, T40) মুছে ফেলা হতো plain `status:'deleted'` দিয়ে —
  কোনো reversal counter-entry, password confirm ছাড়াই। এখন `fees.tsx`-এর
  একই R08-compliant pattern প্রয়োগ করা হয়েছে (reversal entry, password
  reauth, audit log)।
- **🟡 Medium (fix করা হয়েছে):** `functions/src/sms.ts`-এ sandbox log-এ পুরো
  ফোন নম্বর plaintext log হতো। এখন `[REDACTED]` করা হয়েছে, `src/lib/sms.ts`-এর
  সাথে সামঞ্জস্যপূর্ণ।
- **🟢 Low (fix করা হয়েছে):** `settings.tsx`-এর ৪টা tab component-এ
  `const fetch =` নামকরণ (global fetch shadow করা) ছিল — সব unique নামে
  rename করা হয়েছে (`fetchAcademicYears`, `fetchClasses`, `fetchSubjects`,
  `fetchShifts`)। `signup/page.tsx`-এ ২টা hardcoded বাংলা placeholder ছিল —
  i18n key-তে সরানো হয়েছে।
- **🟢 Low (informational, fix করা হয়নি):** প্রজেক্ট-ব্যাপী ৪০+ জায়গায়
  `eslint-disable-line react-hooks/exhaustive-deps` এবং API route-গুলোতে
  ভাষা-মিশ্র error message — established, pre-existing convention, broad
  refactor ছাড়া ঠিক করা সম্ভব না, blocking নয়।

সব ফিক্সের পরে যাচাই: `tsc --noEmit` (main+functions) ০ error, `eslint`
(main+functions) ০ error/warning, i18n parity ৩৫৯৩=৩৫৯৩।

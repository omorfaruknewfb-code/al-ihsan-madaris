# আল-ইহসান মাদারিস — Security Audit Fix Changelog

## ✅ Session 6 — PDF Export Migration + Cleanup (সম্পন্ন)

### পরিবর্তন ১: `src/lib/export/pdfExport.ts` — Cloud Function → window.print()

**কারণ:** Firebase Spark Plan-এ Cloud Functions চলে না। `generateReportPdf`
Cloud Function (Puppeteer) ব্যবহার করলে সব ৩২টি Report-এর PDF button কাজ করত না।

**সমাধান:** `httpsCallable` সম্পূর্ণ সরিয়ে `window.print()` দিয়ে replace।
- Browser-এর native print dialog খুলবে
- User "Save as PDF" / "Microsoft Print to PDF" বেছে নেবেন
- বাংলা font browser Chromium engine-এ সঠিকভাবে render হয়
- `orientation='landscape'` হলে `@page { size: A4 landscape }` style inject হয়
- globals.css-এ `@media print` rules আগে থেকেই ছিল (sidebar/topbar hide ইত্যাদি)

### পরিবর্তন ২: `src/components/reports/ReportExportBar.tsx` — state bug fix

**bug:** `const [generatingPdf, setGeneratingPdf] = useState(true)` — initial value `true`
ছিল, তাই PDF button সবসময় disabled থাকত এবং "তৈরি হচ্ছে..." দেখাত।

**fix:**
- `useState(true)` → `useState(false)` (`printing` rename করা হয়েছে)
- PDF button এখন সঠিকভাবে enabled থাকে, click করলে print dialog খোলে
- Print ও PDF button দুটোই `window.print()` call করে (একই dialog)

### পরিবর্তন ৩: `src/lib/firebase.ts` — functions সম্পূর্ণ সরানো

- `getFunctions`, `Functions`, `connectFunctionsEmulator` import সরানো
- `functions` constant ও emulator connect সরানো
- `export` থেকে `functions` বাদ দেওয়া হয়েছে
- `firebase/functions` package আর import হচ্ছে না

### যাচাই করা হয়েছে
- `pdfExport.ts` আর `firebase/functions` import করে না ✅
- `ReportExportBar.tsx` PDF button সঠিকভাবে কাজ করবে ✅
- `firebase.ts` clean — শুধু `app, auth, db, storage` export ✅
- Activity Log page (`/dashboard/activity`) আগেই সম্পূর্ণ ছিল ✅

### পরবর্তী করণীয় (deploy-এর আগে)
1. Vercel-এ Environment Variables সেট করুন (PROMPT_2 দেখুন)
2. `firebase deploy --only firestore:rules,firestore:indexes` চালান
3. Super Admin account তৈরি করুন (`node set-custom-claims.mjs`)

---

## 🟢 এই সেশনের কাজ (Continuation 3) — Accounts Page Query Param (ছোট পলিশ, সম্পন্ন)

আগের সেশনে flagged ছিল যে `accounts/page.tsx` `?type=income`/`?type=expense` query param পড়ে না।
এটি এখন ঠিক করা হয়েছে:

- **`src/app/dashboard/madrasa-admin/accounts/page.tsx`:** মূল কম্পোনেন্ট `AccountsPageInner`-এ
  rename করে `useSearchParams()` দিয়ে `?type=` param পড়ে `filterType` state initialize করা হয়।
  App Router-এ `useSearchParams()` ব্যবহার করলে Suspense boundary বাধ্যতামূলক — তাই নতুন
  `export default function AccountsPage()` একটি সাধারণ wrapper যা `<Suspense><AccountsPageInner /></Suspense>`
  render করে। এখন `AccountantDashboard.tsx`-এর Quick Entry শর্টকাট থেকে সরাসরি
  income/expense ট্যাব pre-selected অবস্থায় খোলে।
- এটি নিরাপদ/কম-ঝুঁকির পরিবর্তন (শুধু client-side state initialization, কোনো Security Rule বা
  data-mutation যুক্ত নয়) — তাই emulator testing দরকার নেই, তবে browser-এ manually
  `/dashboard/madrasa-admin/accounts?type=income` visit করে যাচাই করার পরামর্শ দেওয়া হলো।

## ⚠️ গুরুত্বপূর্ণ বিরতি — Subscription Lock আর বাড়ানো হয়নি (কেন)

এই সেশনে বাকি `allow write` (combined create+update+delete) ব্যবহার করা collection-গুলো
(`teacher_attendance`, `staff_tasks`, `donors` ইত্যাদি) split করে lock প্রয়োগ করার চেষ্টা করা
হয়েছিল, কিন্তু বিশ্লেষণ করতে গিয়ে একটি সম্ভাব্য pre-existing edge case পাওয়া গেছে:
`tenantImmutable()` helper `delete` operation-এর সময়ও `request.resource.data.madrasahId` access
করার চেষ্টা করে, কিন্তু Firestore Rules-এ `delete` request-এ `request.resource` আদৌ থাকে না। এটি
মূল কোডে (আমার পরিবর্তনের আগে থেকেই) বিদ্যমান একটি সম্ভাব্য আচরণ, যাচাই ছাড়া নিশ্চিত করা যাচ্ছে না
এটি প্রকৃতপক্ষে কোনো সমস্যা তৈরি করে কিনা। যেহেতু sandbox-এ Firebase Emulator নেই, তাই এই
অনিশ্চিত অবস্থায় `allow write` split করা থেকে বিরত থাকা হয়েছে — ভুল করে delete permission ভেঙে
ফেলার ঝুঁকি না নিয়ে।

**পরামর্শ:** পরবর্তী session-এ Firebase Emulator setup করে প্রথমে যাচাই করুন `tenantImmutable()`
আসলেই delete-এ সঠিকভাবে কাজ করে কিনা (একটি সাধারণ delete করে দেখুন কোনো collection-এ যেখানে
`allow write` ব্যবহৃত হয়েছে)। যদি কাজ করে, তাহলে বাকি collection-গুলোতে নিরাপদে lock প্রয়োগ করা
যাবে।

## 🟠 এই সেশনের কাজ (Continuation 2) — Subscription Lock Coverage বাড়ানো

আগের সেশনে [S4]-এ শুধু ৫টি collection-এ subscription expiry lock প্রয়োগ করা হয়েছিল। এই সেশনে
**আরও ১০টি** collection-এ একই pattern প্রয়োগ করা হয়েছে (মোট এখন **১৫টি**):

`student_results` (T17), `teachers` (T19), `teacher_leave` (T22), `exam_marks` (T26),
`loans` (T32), `library_issues` (T36), `notices` (T37), `hostel_bazaar_expenses` (T40),
`hostel_attendance` (T41), `issued_certificates` (M09) — এই ১০টি সংযোজন করা হয়েছে
`students`, `student_attendance`, `student_fees`, `accounts_income`, `accounts_expense`-এর
সাথে (আগের সেশন)।

**⚠️ ইচ্ছাকৃতভাবে বাদ দেওয়া হয়েছে (এবং কেন):**
- **`allow write` (combined create+update+delete) ব্যবহার করা collection-গুলো** —
  `teacher_attendance`, `teacher_salary`, `staff`, `staff_tasks`, `exams`, `donors`,
  `orphan_sponsors`, `student_documents` ইত্যাদি। এগুলোতে lock প্রয়োগ করতে হলে `allow write`
  ভেঙে আলাদা `allow create`/`allow update`/`allow delete` বানাতে হবে — শুধু নতুন entry ব্লক
  করা উদ্দেশ্য, বিদ্যমান document-এর update/delete না। Emulator টেস্ট ছাড়া এই ধরনের রিফ্যাক্টর
  করা ঝুঁকিপূর্ণ, তাই এই সেশনে করা হয়নি।
- **`cash_closings`** — Blueprint অনুযায়ী "Cash Closing-এর পরে Entry Lock নেই" নীতি এমনিতেই
  আলাদা; দৈনিক Cash Closing lock করলে হিসাবের ধারাবাহিকতা নষ্ট হতে পারে, তাই সাবধানতাবশত বাদ।
- **`payment_transactions`** — subscription পুনরায় সক্রিয় করতে হলে এই collection-এই টাকা দিতে
  হবে; এটি lock করলে madrasa কখনো নিজে থেকে পুনরায় সক্রিয় করতে পারবে না। **কখনোই lock করা যাবে না।**
- **`settings`, `academic_years`, `classes`, `sections`, `subjects`, `shifts`,
  `boarding_categories`, `hostel_rooms`, `library_books`, `fee_structures`,
  `certificate_templates`, `promotion_records`, `general_documents`** — এগুলো মূলত এককালীন
  configuration/setup বা low-frequency অপারেশন, blueprint-এর "দৈনন্দিন Data Entry Lock" নীতির
  মূল উদ্দেশ্য (fee/attendance/admission আটকে দিয়ে payment-এ চাপ দেওয়া) এগুলোতে প্রযোজ্য নয় বলে
  স্কিপ করা হয়েছে।
- **`teacher_gate_log`** — Edit/Delete already সম্পূর্ণ নিষিদ্ধ (Super Admin-ও না); নতুন
  entry (প্রবেশ/বাহির) lock করলে দৈনিক গেট লগের ধারাবাহিকতা নষ্ট হবে, তাই বাদ।

**⚠️ এখনো Untested:** এই ১৫টি rule change-ই Firebase Emulator দিয়ে টেস্ট করা প্রয়োজন — deploy
করার আগে অবশ্যই [S4]-এ দেওয়া ৪টি test scenario প্রতিটি collection-এ (অন্তত ২-৩টি representative
collection-এ) যাচাই করুন।

## 🟣 এই সেশনের কাজ (Continuation) — MEDIUM Priority থেকে

গত সেশনের "MEDIUM — পরের সেশনে" তালিকা যাচাই করে দেখা গেছে ৪টির মধ্যে ২টি **ইতিমধ্যে সম্পন্ন** ছিল:
- ✅ **T14+T41 Batched Write** — `attendance/page.tsx`-এ আগে থেকেই আছে (`writeBatch`, `student_attendance` +
  `hostel_attendance` একসাথে commit)
- ✅ **InstallPWA iOS Safari নির্দেশনা** — `InstallPWA.tsx`-এ আগে থেকেই আছে (Share button → Add to Home Screen ধাপ)

**⚠️ Mobile OTP Verification-এ সিদ্ধান্তের দ্বন্দ্ব:** মূল "পরবর্তী কাজ" তালিকায় এটি MEDIUM ছিল, কিন্তু
একটি পূর্ববর্তী সেশনে (শূন্য-খরচে Live migration) SMS provider খরচ এড়াতে সিদ্ধান্তক্রমে OTP verification
সম্পূর্ণ বাদ দেওয়া হয়েছে (দেখুন উপরের [Z3] সেকশন) — তাই এটি **ইচ্ছাকৃতভাবে বাস্তবায়ন করা হয়নি**। যদি
ভবিষ্যতে paid SMS provider (Twilio/SSLCOMMERZ) যুক্ত করা হয়, তখন এটি পুনরায় সক্রিয় করা যাবে।

### [S5] Activity Log পেজ (Blueprint Supplement v1.2 §৬.২[O])

- **নতুন:** `src/app/dashboard/activity/page.tsx` — ব্যবহারকারীর নিজের সাম্প্রতিক ১০০টি action
  (`audit_logs`/T38 থেকে `performedBy == নিজের uid` ফিল্টার করে, cursor-based pagination,
  ৫০টি করে "আরো দেখুন")।
- **কোনো নতুন Firestore Security Rule লাগেনি** — `audit_logs` collection-এর read rule আগে থেকেই
  same-madrasah-এর যেকোনো authenticated user-কে পড়ার অনুমতি দেয় (`firestore.rules` লাইন
  ৬২৬-৬৩৩ দেখুন); এই পেজ শুধু client-side এ নিজের entry filter করে দেখায়।
- **`firestore.indexes.json`:** নতুন composite index (`audit_logs`: madrasahId + performedBy +
  createdAt desc) — deploy করতে হবে।
- `DashboardLayout.tsx`-এর avatar dropdown ও `profile/page.tsx`-এ Activity Log-এর লিংক যোগ করা
  হয়েছে।
- `src/messages/{bn,en}.json`-এ নতুন `activityLog` namespace (key parity যাচাই করা হয়েছে)।

### বাকি যা এখনো সম্পন্ন হয়নি (আগের সেশন থেকে, এখনো pending)

- Subscription Expiry Lock-এর বাকি ৩৫+ collection-এ প্রয়োগ ([S4]-এ উল্লিখিত)
- `firestore.rules`-এর সব পরিবর্তন Firebase Emulator দিয়ে টেস্ট করা (sandbox-এ network নেই বলে
  এখনো করা যায়নি)
- `accounts/page.tsx`-এ `?type=income`/`?type=expense` query param support (ছোট UX polish,
  স্কিপ করা হয়েছে কারণ App Router-এ `useSearchParams()` ব্যবহার করতে হলে Suspense boundary লাগে
  এবং untested অবস্থায় build ভাঙার ঝুঁকি না নেওয়ার সিদ্ধান্ত নেওয়া হয়েছে)
- Persisted Notification collection (T48) ও write-trigger ([S2]-এ উল্লিখিত)
- `npm install && npx tsc --noEmit && npm run build` — sandbox-এ network না থাকায় এখনো চালানো
  যায়নি; ডাউনলোড করার পরে অবশ্যই লোকালি চালিয়ে verify করুন

## 🔵 এই সেশনের কাজ — Profile, Notification Bell, Accountant Dashboard, Subscription Lock (নতুন)

### [S1] User Profile + Password Change পেজ (Blueprint Supplement v1.2 §৬.২[H])

- **নতুন:** `src/app/dashboard/profile/page.tsx` — নাম, মোবাইল, ছবি (Cloudinary-তে আপলোড, max 2MB)
  পরিবর্তন। Save করলে Firestore `users/{uid}` doc + Firebase Auth `displayName`/`photoURL`
  উভয়ই sync হয়।
- **নতুন:** `src/app/dashboard/profile/password/page.tsx` — বর্তমান/নতুন/নিশ্চিত পাসওয়ার্ড, প্রতিটি
  field-এ eye icon (show/hide), real-time strength indicator (`lib/formulas.ts`-এর
  `getPasswordStrength()` পুনর্ব্যবহার — 0–4 স্কেল)। Re-authenticate করে (`reauthenticateWithCredential`)
  তারপর `updatePassword()` — Firebase Auth security-র প্রয়োজনীয়তা।
- **`src/contexts/AuthContext.tsx`:** `UserData` interface-এ `photoURL?: string` যোগ; নতুন
  `refreshUserData()` ফাংশন এক্সপোর্ট করা হয়েছে — প্রোফাইল আপডেটের পরে পুরো page reload বা token
  refresh ছাড়াই `userData` state সতেজ করতে।
- **`src/components/layout/DashboardLayout.tsx`:** Topbar-এর static avatar circle এখন একটি
  dropdown button — ক্লিক করলে **Profile | Password Change | Logout** মেনু (Supplement v1.2 §৬.২[H]
  অনুযায়ী)।
- `src/messages/{bn,en}.json`-এ নতুন `profile` namespace যোগ (key parity যাচাই করা হয়েছে)।

### [S2] Topbar Notification Bell (Blueprint v1.0 M19, Supplement v1.1 §৮.৬)

- **নতুন:** `src/components/layout/NotificationBell.tsx` — Topbar-এ Bell icon + unread count
  badge + slide-down panel। `DashboardLayout.tsx`-এ wire করা হয়েছে।
- **⚠️ Scope নোট:** Blueprint-এর ৪৭টি Firestore Collection তালিকায় (§৭) প্রকৃত persisted
  "notification item" রাখার কোনো collection নেই — T43 `notification_preferences` শুধু per-user
  *preference settings*, কোনো notification history নয়। তাই এই সংস্করণে notification আইটেমগুলো
  **live query দিয়ে বিদ্যমান collection থেকে on-the-fly গণনা করা হয়** (persisted
  read/unread state নেই, প্রতি ৫ মিনিটে auto-refresh):
  - ফি বকেয়া (`student_fees` aggregate sum — `fees/page.tsx`-এর সাথে সামঞ্জস্যপূর্ণ query, নতুন
    index লাগে না)
  - অনুমোদনের অপেক্ষায় ছুটির আবেদন (`teacher_leave` where `leaveStatus == 'pending'`)
  - সম্প্রতি প্রকাশিত ফলাফল (`exams` where `resultStatus == 'published'`, সর্বশেষ ৩টি)
  - "ভর্তি অনুমোদনের অপেক্ষায়" টাইপটি বাদ দেওয়া হয়েছে কারণ বর্তমান Student Admission flow-এ কোনো
    pending-approval status ব্যবহৃত হয় না (i18n key রাখা আছে ভবিষ্যতের জন্য)।
  - **ভবিষ্যতে persisted per-user notification history দরকার হলে** একটি নতুন collection (যেমন
    `notifications`, T48) ও write-trigger (leave submit, result publish ইত্যাদি স্থানে) যোগ করতে
    হবে — এটি একটি dedicated follow-up session-এর কাজ।
- `src/messages/{bn,en}.json`-এ নতুন `notifications` namespace যোগ।

### [S3] Accountant-specific Dashboard (Blueprint v1.0 §২.৭)

- **নতুন:** `src/components/dashboard/AccountantDashboard.tsx` — আজকের আয়/ব্যয়/নিট (aggregate
  sum, `date` field দিয়ে filter), Cash Closing Status (আজকের তারিখে `cash_closings` doc আছে
  কিনা), বকেয়া ফি Top ১০ (`student_fees` — `paymentStatus in ['unpaid','partial']` orderBy
  `dueAmount desc`), Quick Entry shortcuts (ফি আদায়, আয়/ব্যয় এন্ট্রি, Cash Closing)।
- **`src/app/dashboard/madrasa-admin/page.tsx`:** `role === 'accountant'` হলে generic admin
  dashboard-এর বদলে `<AccountantDashboard />` render করে (এবং admin-only stats fetch স্কিপ করে)।
- **`src/app/login/page.tsx`:** accountant-এর login redirect আগে সরাসরি `/dashboard/madrasa-admin/fees`
  ছিল — এখন `/dashboard/madrasa-admin` (dashboard root, যা রোল অনুযায়ী branch করে)।
- **`src/components/layout/DashboardLayout.tsx`:** dashboard root nav item-এর `roles` array-এ
  `'accountant'` যোগ করা হয়েছে (sidebar/breadcrumb-এ দেখা যাবে)।
- **`firestore.indexes.json`:** Top-১০-বকেয়া query-র জন্য নতুন composite index
  (`student_fees`: madrasahId + status + paymentStatus + dueAmount desc) যোগ — deploy করতে হবে
  (`firebase deploy --only firestore:indexes`); index না থাকলেও dashboard ভাঙবে না (`.catch()`
  দিয়ে গ্রেসফুল ডিগ্রেডেশন, শুধু Top-১০ তালিকা খালি দেখাবে)।
- **⚠️ ছোট সীমাবদ্ধতা:** Quick Entry-এর "আয় এন্ট্রি"/"ব্যয় এন্ট্রি" লিংক `?type=income`/`?type=expense`
  query param পাঠায় কিন্তু `accounts/page.tsx` এখনো এই param পড়ে tab auto-select করে না —
  ব্যবহারকারীকে ম্যানুয়ালি ট্যাব বেছে নিতে হবে। ভবিষ্যতে সহজেই যোগ করা যাবে।
- `src/messages/{bn,en}.json`-এ `dashboard` namespace-এ accountant-related নতুন key যোগ।

### [S4] Subscription Expiry Lock — Server-side (Blueprint v1.0 M22, §৮.৮)

- **`firestore.rules`:** নতুন helper function `isMadrasaWriteLocked(madrasahId)` /
  `isMadrasaWriteAllowed(madrasahId)` — `madrasas/{id}.subscriptionExpiry` (Firestore Timestamp,
  দেখুন `super-admin/madrasas/page.tsx`) + ১৫ দিন Grace Period পার হয়ে গেলে এবং madrasa
  `suspended` না হলে write ব্লক করে। Super Admin/Platform Admin সবসময় exempt। Trial period
  (`trialEndDate`) আলাদা ফ্লো (Trial Expiry Modal) দিয়ে হ্যান্ডল হয় বলে এই lock-এ অন্তর্ভুক্ত নয়।
- **প্রয়োগ করা হয়েছে এই collection-গুলোর `create` rule-এ** (সবচেয়ে গুরুত্বপূর্ণ "নতুন এন্ট্রি" পাথ):
  `students` (T12 — নতুন ভর্তি), `student_attendance` (T14), `student_fees` (T15),
  `accounts_income` (T27), `accounts_expense` (T28)।
- **⚠️ আংশিক rollout — গুরুত্বপূর্ণ:** Blueprint-এ ৪০+ madrasa-level collection আছে। সময়ের
  সীমাবদ্ধতার কারণে এই সেশনে উপরের ৫টি সবচেয়ে সমালোচনামূলক (financial + admission + attendance)
  collection-এ প্রয়োগ করা হয়েছে, প্রমাণ-স্বরূপ একটি consistent pattern হিসেবে। **বাকি সব
  madrasa-level `create` rule-এ same pattern (`&& isMadrasaWriteAllowed(request.resource.data.madrasahId)`
  যোগ করা) প্রয়োগ করতে একটি dedicated follow-up session দরকার** — যাতে ভুলবশত কোনো rule বাদ না
  পড়ে তা নিশ্চিত করতে প্রতিটি `match` ব্লক আলাদাভাবে পরীক্ষা করা উচিত।
- **⚠️ Untested — জরুরি অনুরোধ:** Sandbox-এ Firebase Emulator/network না থাকায় এই rules
  পরিবর্তন Firestore Emulator দিয়ে পরীক্ষা করা যায়নি। Deploy করার আগে অবশ্যই
  `firebase emulators:start` দিয়ে অন্তত এই সাধারণ scenario-গুলো test করুন:
  1. Active subscription থাকা madrasa_admin/accountant দিয়ে নতুন fee entry — সফল হওয়া উচিত
  2. `subscriptionExpiry` কে ১৬ দিন আগের তারিখে manually সেট করে আবার চেষ্টা — ব্যর্থ হওয়া উচিত
     (permission-denied)
  3. একই অবস্থায় Super Admin দিয়ে চেষ্টা — সফল হওয়া উচিত (exempt)
  4. বিদ্যমান data read — lock অবস্থাতেও সবসময় সফল হওয়া উচিত

## 🟢 শূন্য-খরচে Live — Firebase Storage → Cloudinary, Cloud Functions → Vercel API Routes (নতুন — এই ব্যাচে সম্পন্ন)

**উদ্দেশ্য:** পরীক্ষামূলক পর্যায়ে (১-২ জন ব্যবহারকারী) সম্পূর্ণ শূন্য মাসিক খরচে হোস্ট করা —
Firebase-এ শুধু Firestore + Authentication (Spark/Free Plan) রাখা, বাকি সব সেবা বিনামূল্যের
বিকল্প থেকে। বিস্তারিত পরিকল্পনা: `PROMPT_2_শূন্য_খরচে_লাইভ.md`।

### [Z1] Firebase Storage → Cloudinary

- **নতুন:** `src/lib/cloudinary.ts` — `uploadToCloudinary(file, folder, onProgress)` (Unsigned
  Upload Preset দিয়ে সরাসরি browser → Cloudinary আপলোড, XHR দিয়ে progress % সহ) এবং
  `deleteFromCloudinary()` (client-side delete API Secret ছাড়া নিরাপদ নয় বলে শুধু warning log —
  পরীক্ষামূলক পর্যায়ে Cloudinary Dashboard থেকে manually delete)।
- **পরিবর্তিত:** `src/app/dashboard/madrasa-admin/documents/page.tsx` (M20 — general_documents আপলোড)
  ও `src/app/dashboard/madrasa-admin/website-cms/page.tsx` (M23 — CMS page image আপলোড) — উভয়ই
  `ref/uploadBytesResumable/getDownloadURL` (`firebase/storage`) থেকে `uploadToCloudinary()`-তে
  migrate করা হয়েছে। ফলাফল একই ধরনের HTTPS URL (Firestore-এ `fileUrl`/`imageUrl` field অপরিবর্তিত
  থাকে), তাই বাকি কোনো downstream কোড (display, download link) পরিবর্তন লাগেনি।
- **`next.config.ts`:** `images.remotePatterns`-এ `res.cloudinary.com` যোগ করা হয়েছে (next/image
  optimize করতে পারবে)।
- **`src/middleware.ts`:** CSP `img-src`-এ `https://res.cloudinary.com` ও `connect-src`-এ
  `https://api.cloudinary.com` যোগ করা হয়েছে — নইলে CSP আপলোড/ইমেজ লোড ব্লক করত।
- **`src/lib/firebase.ts`:** অপরিবর্তিত রাখা হয়েছে (guide অনুযায়ী) — `storage` export এখনো আছে
  কিন্তু কোথাও ব্যবহার হয় না; ভবিষ্যতে দরকার হলে সহজে ফিরিয়ে আনা যাবে।

### [Z2] Firebase Cloud Functions (Blaze Plan প্রয়োজন) → Vercel API Routes (Hobby Plan-এ ফ্রি)

`functions/src/index.ts`-এর callable functions গুলো এখন আর deploy করা হয় না (Spark Plan-এ Cloud
Functions চলে না)। যেগুলো signup/user-creation flow-এর জন্য অপরিহার্য, সেগুলো Next.js
Route Handler (Node.js runtime, `firebase-admin` দিয়ে) হিসেবে নতুন করে লেখা হয়েছে:

| আগের Cloud Function | নতুন Vercel API Route |
|---|---|
| `syncUserClaims` | `src/app/api/auth/sync-claims/route.ts` |
| `checkMadrasaSuspension` | `src/app/api/auth/check-suspension/route.ts` |
| `checkMadrasaNameDuplicate` | `src/app/api/signup/check-name/route.ts` |
| `selfSignupComplete` | `src/app/api/auth/signup-complete/route.ts` |
| `createMadrasaAdmin` | `src/app/api/admin/create-madrasa-admin/route.ts` |
| `createMadrasaUser` | `src/app/api/admin/create-user/route.ts` |

**নতুন:** `src/lib/firebaseAdmin.ts` — server-only Firebase Admin SDK helper। `FIREBASE_SERVICE_ACCOUNT_KEY`
env var lazily পড়ে (module import-এর সময় নয়, প্রথম ব্যবহারের সময়) যাতে env var ছাড়া
`next build` ভেঙে না যায়। `verifyIdTokenFromRequest(req)` — Authorization: Bearer হেডার থেকে
Firebase ID Token verify করে (Cloud Functions onCall-এর built-in `context.auth`-এর সমতুল্য,
কিন্তু manual)।

**Client-side পরিবর্তন (httpsCallable → fetch):**
- `src/contexts/AuthContext.tsx` — `syncClaims()` ও `signIn()`-এর suspension check
- `src/app/signup/page.tsx` — নাম duplicate check, signup সম্পন্ন করা
- `src/app/dashboard/super-admin/madrasas/page.tsx` — মাদ্রাসা Admin account তৈরি
- `src/app/dashboard/madrasa-admin/settings/page.tsx` — Teacher/Accountant/ইত্যাদি user তৈরি

প্রতিটি ক্ষেত্রে `auth.currentUser.getIdToken()` দিয়ে ID token নিয়ে `Authorization: Bearer <token>`
হেডারে পাঠানো হয় — Route Handler নিজে `verifyIdTokenFromRequest()` দিয়ে caller-এর identity ও
role/tenant isolation (Blueprint R01/R12) যাচাই করে।

**⚠️ পরিবর্তিত নয় (ইচ্ছাকৃতভাবে, scope-এর বাইরে):** `src/lib/export/pdfExport.ts`-এর
`generateReportPdf` callable এখনো `httpsCallable`/`firebase/functions` ব্যবহার করে
(headless-Chromium/Puppeteer PDF — এটা Vercel Hobby Plan-এর ১০ সেকেন্ড execution limit-এ
নিরাপদে চলবে না)। পরীক্ষামূলক পর্যায়ে PDF Export কাজ করবে না যদি না `functions/` deploy করা হয় —
guide অনুযায়ী client-side jsPDF-ভিত্তিক Report ব্যবহার করাই সুপারিশকৃত।

### [Z3] Mobile OTP Verification — সাময়িকভাবে বাদ (Option ২, শূন্য-খরচ)

`sendSignupOtp`/`verifySignupOtp` Cloud Function আর deploy হয় না বলে (SMS provider এমনিতেও টাকা
লাগে), Signup-এর Step 2-এ Mobile OTP verification সম্পূর্ণ ঐচ্ছিক করা হয়েছে —
`validateStep2()`-এ `otpVerified` আবশ্যকতা সরানো হয়েছে। Email verification (Firebase
`sendEmailVerification`) অপরিবর্তিত ও এখনো কার্যকর। `mobileVerified` ফিল্ড এখন সবসময় `false`
সংরক্ষণ হয় (`/api/auth/signup-complete`-এ hardcoded) — Paid Activation-এর আগে Super Admin
manually verify করবেন (Blueprint Supplement v1.2 §৬.১[C])।

### [Z4] প্রয়োজনীয় নতুন Environment Variables (Vercel)

```
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET
FIREBASE_SERVICE_ACCOUNT_KEY     (Route Handler-এ ব্যবহৃত, NEXT_PUBLIC_ প্রিফিক্স নেই — server-only)
RECAPTCHA_SECRET_KEY             (ঐচ্ছিক — না থাকলে signup-complete route reCAPTCHA স্কিপ করে warning log করে)
```

## ✅ Settings পেজের Fee Structure টেবিলে Scroll Wrapper (নতুন — এই ব্যাচে সম্পন্ন)

**[T1] বাগ:** `src/app/dashboard/madrasa-admin/settings/page.tsx`-এর Fee Structure ট্যাবের `<table>`
(লাইন ~৭৮০)-এ কোনো scroll wrapper ছিল না (না `overflow-x-auto`, না `table-wrapper` class) — আগের
M3 ব্যাচে যেহেতু শুধু বিদ্যমান `overflow-x-auto` div খুঁজে migrate করা হয়েছিল, এই টেবিলটা কখনোই কোনো
wrapper পায়নি বলে সেই স্ক্যানে ধরা পড়েনি।

**ফিক্স:** টেবিলটাকে `<div className="table-wrapper">...</div>` দিয়ে wrap করা হয়েছে — `students/page.tsx`
ও অন্য বেশিরভাগ পেজে ব্যবহৃত plain `table-wrapper` variant অনুসরণ করে (এই টেবিলটাও একই রকম
`bg-white rounded-xl border overflow-hidden` container-এর ভেতরে সরাসরি বসানো, কোনো বাড়তি padding
নেই — তাই `library/page.tsx`/`hostel/page.tsx`-এর `-mx-4 px-4` variant প্রযোজ্য না)।

**পুনরায় প্রজেক্ট-ব্যাপী verify:** প্রতিটা `<table` স্ক্রিপ্ট দিয়ে খুঁজে তার সবচেয়ে কাছের enclosing `<div>`
চেক করা হয়েছে — এই একটাই unwrapped instance ছিল। একটা ব্যতিক্রম পাওয়া গেছে
(`accounts/cash-closing/page.tsx` লাইন ৪১২) যেটা সত্যিকারের বাগ না — এটা `hidden print-header`
div-এর ভেতরের print-only টেবিল (স্ক্রিনে কখনো দেখানো হয় না, শুধু প্রিন্ট আউটপুটে), তাই scroll wrapper-এর
প্রয়োজনই নেই।

**যাচাই:** `npx tsc --noEmit` (0 error), `npm test` (27/27 pass), `npm run build` — TypeScript/bundling
ধাপ ক্লিন, শুধু Google Fonts fetch (403) sandbox network restriction-এর কারণে ব্যর্থ হয় (কোডের সমস্যা না)।

---

## ✅ UI Consistency Fixes — Sidebar/Breadcrumb/Primary Color (নতুন — এই ব্যাচে সম্পন্ন)

আগের সেশনে রিপোর্ট হওয়া সমস্যাগুলো একে একে verify করে যেগুলো সত্যিকার সমস্যা ছিল সেগুলো ফিক্স করা হয়েছে।

**যাচাই করে ইতিমধ্যে ঠিক পাওয়া গেছে (এই ব্যাচে কোনো পরিবর্তন লাগেনি):**
- `staff/page.tsx` — `DashboardLayout`-এর ভেতরে সঠিকভাবে আছে, ডুপ্লিকেট `<nav>`/`min-h-screen` নেই — সাইডবার সমস্যা আগেই সমাধান হয়ে ছিল
- `super-admin/madrasas/page.tsx` — ডুপ্লিকেট `<nav>` হেডার নেই — আগেই সমাধান হয়ে ছিল
- `Breadcrumb.tsx` — শুধু ৩২টা report page ও ৫টা নির্দিষ্ট sub-page-এ render হয়, বাকি ~৩০টা single-level module page-এ hidden থাকে — আগে থেকেই সঠিকভাবে implement করা ছিল

**সত্যিকার সমস্যা পাওয়া গেছে ও ফিক্স করা হয়েছে:**

| সমস্যা | ফাইল | ফিক্স |
|---|---|---|
| ভুল সবুজ Primary বাটন (৮টা স্থান — Save/Create/Approve/Reactivate/Submit/Filter-tab/Import) | `staff/page.tsx`, `super-admin/madrasas/page.tsx` (৬টা), `students/import/page.tsx` | `bg-green-600/700` → `bg-[#1B4F72]` (hover: `#154066`) — Blueprint v1.1 §2.2 Primary Brand Color অনুযায়ী |
| ডুপ্লিকেট Back-Navigation (icon/text back-link + নতুন Breadcrumb একসাথে) | `certificates/new`, `certificates/templates`, `certificates/[id]`, `promotion/wizard`, `accounts/cash-closing` | হেডারের পাশে থাকা `ArrowLeft` back-link/button সরানো হয়েছে (Breadcrumb এখন এই navigation দেয়); অব্যবহৃত `ArrowLeft`/`Link` import-ও পরিষ্কার করা হয়েছে |

**ইচ্ছাকৃতভাবে অপরিবর্তিত রাখা হয়েছে (semantic/legitimate — সমস্যা নয়):**
- Status badge-এর সবুজ (`active` = সবুজ) — success/status indicator, primary action নয়
- `staff` পেজের outline-style "সক্রিয় করুন" বাটন — semantic positive action
- `students/import`-এর সবুজ "প্রস্তুত" info box — status indicator, বাটন নয়
- `certificates/[id]` পেজের "not found" empty-state-এর back link — এটা প্রধান content-এর বদলে একমাত্র CTA, header-এর duplicate নয়
- `promotion/wizard`-এর শেষে completion screen-এর "তালিকায় ফিরুন" বাটন — এটা wizard সম্পন্ন হওয়ার পরের CTA, header duplicate নয়

**যাচাই:** `npx tsc --noEmit` (0 error), `npx eslint src --max-warnings=0` (0 warning), `npm test` (27/27 pass), bn/en key parity (3291/3291 match, কোনো key পরিবর্তন হয়নি)। `npm run build` এই sandbox-এ Google Fonts network block-এর কারণে fail করে (পরিচিত sandbox-only সীমাবদ্ধতা, কোড সমস্যা না — দেখুন উপরের "Key learnings")।

**ফলো-আপে আরেকটা সবুজ instance ধরা পড়েছে ও ফিক্স হয়েছে:** `super-admin/madrasas/page.tsx`-এর "নতুন মাদ্রাসা তৈরি" ফর্মের Step-1-এ ৪টা input/select field-এর `focus:ring-green-500` — বাকি পুরো অ্যাপে (teachers, students, ইত্যাদি) সব ফর্ম ইনপুট `focus:ring-blue-200` ব্যবহার করে, তাই এই ৪টাকেও একই কনভেনশনে (`focus:outline-none focus:ring-2 focus:ring-blue-200`) মিলিয়ে দেওয়া হয়েছে।

---


এই ফাইলটি জুলাই ২০২৬-এর সম্পূর্ণ নিরীক্ষা রিপোর্ট (`Al-Ihsan-Madaris-Security-Audit-Report.md`)-এ
চিহ্নিত সমস্যাগুলোর মধ্যে যেগুলো এই আপডেটে ফিক্স করা হয়েছে তার তালিকা।

## ✅ ফিক্স করা হয়েছে (এই জিপে অন্তর্ভুক্ত)

| ID | সমস্যা | ফাইল | ফিক্স সংক্ষেপ |
|---|---|---|---|
| **CR-01** | Cross-Tenant Document Hijack (৩০+ collection) | `firestore.rules` | নতুন `effectiveMadrasahId()` ও `tenantImmutable()` helper — সব update rule এখন বিদ্যমান ডকুমেন্টের আসল tenant যাচাই করে এবং `madrasahId` পরিবর্তন নিষিদ্ধ করে |
| **CR-02** | `madrasas` doc-এ Billing Self-Escalation | `firestore.rules` | নতুন `billingFieldsUnchanged()` — madrasa_admin আর নিজের `status`/`subscriptionType`/`trialEndDate`/`websiteCMS` ইত্যাদি বদলাতে পারবেন না |
| **CR-03** | Self-Signup ভাঙা (client vs rules contradiction) | `functions/src/index.ts`, `src/app/signup/page.tsx` | পুরো Signup এখন একটি atomic Cloud Function (`selfSignupComplete`)-এ, Firestore Batch দিয়ে |
| **CR-04** | Orphaned Auth Account (rollback নেই) | `src/app/signup/page.tsx` | ব্যর্থ হলে এখন `deleteUser()` দিয়ে Auth account rollback হয় |
| **H-01** | `madrasas` create — field validation নেই | `firestore.rules` | create rule-এ `status`, `subscriptionType`, `trialStatus`, `createdBy` বাধ্যতামূলক চেক |
| **H-02** | Mobile OTP signup-এ বাধ্যতামূলক ছিল না | `src/app/signup/page.tsx`, `functions/src/index.ts` | `validateStep2()`-এ client-side চেক + Cloud Function-এ server-side enforce |
| **H-03** | reCAPTCHA v3 ও Rate-Limiting অনুপস্থিত | `src/app/signup/page.tsx`, `functions/src/index.ts`, `firestore.rules` | reCAPTCHA v3 টোকেন + server verify + IP-ভিত্তিক rate limit (৩০ মিনিটে ৩টি) |
| **H-04** (আংশিক) | Phone Uniqueness Check অনুপস্থিত | `functions/src/index.ts` | Cloud Function-এ signup-এর আগে phone duplicate query |
| **H-05** | দুর্বল CSP (`unsafe-inline`/`unsafe-eval`) | `next.config.ts`, `src/middleware.ts` (নতুন) | Nonce-based CSP middleware — `unsafe-inline`/`unsafe-eval` সম্পূর্ণ সরানো হয়েছে |
| **H-06** | `madrasahId` Generation — Date.now() (collision ঝুঁকি) | `functions/src/index.ts` | Firestore auto-generated ID ব্যবহার |
| **H-07** | `cms_pages` rule-এ `get()` null-safety নেই | `firestore.rules` | `exists()` guard যোগ করা হয়েছে |
| **M-01** | `platform_audit_logs` scope-leak (Auditor read করতে পারতেন) | `firestore.rules` | শুধু Super Admin/Platform Admin |

## ⚠️ এই আপডেটে অন্তর্ভুক্ত নয় — পরবর্তী ধাপে করণীয়

যা এখনো সত্যিকারের বাকি:

- **Terms/Privacy কনটেন্ট আইনি রিভিউ** — draft আছে (`src/components/legal/LegalContent.tsx`) কিন্তু এটা আমার জেনেরিক টেক্সট, প্রকাশের আগে আপনার (বা আইনজীবীর) নিজের রিভিউ/চূড়ান্তকরণ দরকার — এটা কোড সমস্যা না, ব্যবসায়িক সিদ্ধান্ত
- **বিদ্যমান কোডবেস Prettier দিয়ে reformat** — tooling বসানো হয়েছে (নিচে দেখুন), কিন্তু ১২২টা ফাইলের mass reformat ইচ্ছাকৃতভাবে করা হয়নি (বিশাল cosmetic diff)
- **GCP Billing Export GCP Console-এ সক্রিয় করা** — কোড বসানো হয়েছে, কিন্তু আসল billing data দেখতে হলে GCP Console-এ ম্যানুয়াল সেটআপ করতে হবে (`functions/src/billing.ts`-এ নির্দেশনা)

**নিচের আইটেমগুলো এই ব্যাচে সম্পন্ন হয়েছে** (আগে এখানে "বাকি" হিসেবে ছিল):
- ✅ H-04 সম্পূর্ণ — মাদ্রাসার নাম duplicate warning (নতুন `checkMadrasaNameDuplicate` Cloud Function)
- ✅ Fee Collection/Cash Closing race-condition audit — ২টা real race condition পাওয়া ও ফিক্স হয়েছে (Fee Void, Cash Closing) + exam_marks archive-policy gap ফিক্স
- ✅ Report Pagination audit — সম্পন্ন (documented decision, উপরে দেখুন)
- ✅ PDF ফন্ট লাইসেন্স — আগেই owner-approved ভাবে সমাধান হয়ে ছিল (Noto Sans Bengali/SIL OFL), verify করা হয়েছে
- ✅ Sentry কনফিগারেশন — Frontend আগে থেকেই ঠিক ছিল; Cloud Functions-এ gap পাওয়া গেছে ও ফিক্স হয়েছে
- ✅ Skeleton/EmptyState/Role-gate audit — ১৪টা পেজে EmptyState rollout + ২টা critical role-gate gap ফিক্স (website-cms, sync-conflicts)
- ✅ `functions/` eslint tooling gap — নতুন কনফিগ + root cause ফিক্স (নিচে দেখুন)
- ✅ Permission Matrix line-by-line role-set যাচাই — ২৬টা পেজ সম্পূর্ণ audit, ২টা আরও gap পাওয়া ও ফিক্স
- ✅ Testing Infrastructure — Jest + RTL, ২৭টা টেস্ট
- ✅ GCP Billing API — placeholder থেকে real BigQuery integration
- ✅ Prettier tooling
- ✅ Firebase Emulator Suite

## ✅ ৪টা High-Risk Report-এর Safety Cap + Accurate Total (নতুন — এই ব্যাচে সম্পন্ন)

আগের "Pagination Audit"-এ চিহ্নিত ৪টা দীর্ঘমেয়াদি-ঝুঁকিতে থাকা report (Inactive Students, Fareegeen List, Alumni Status, Donor Report, Asset Inventory — মোট ৫টা পেজ, যেহেতু Fareegeen ও Alumni আলাদা পেজ) ঠিক করা হয়েছে।

**কেন সম্পূর্ণ cursor-pagination (limit ৫০) না করে এই সমাধান বেছে নেওয়া হলো:** এই সব report-এ client-side substring search (নাম/ID দিয়ে খোঁজা) আছে, যা Firestore সরাসরি সমর্থন করে না — তাই সম্পূর্ণ matching dataset ক্লায়েন্টে আনতেই হয় সঠিক search কাজ করতে। সত্যিকারের cursor pagination বসালে search/filter/export ভেঙে যেত (শুধু loaded page-এর উপর কাজ করত)।

**তাই বাস্তবসম্মত সমাধান করা হয়েছে:**
- **Safety Cap (`limit(1000)`)** — মূল query-তে যোগ করা হয়েছে, যাতে বছরের পর বছর data জমতে থেকে read cost কখনো unbounded না হয়
- **Accurate Total (Aggregation Query)** — `getAggregateCount()` দিয়ে প্রকৃত মোট সংখ্যা আনা হয় (cap-এর বাইরেও নির্ভুল), stat card-এ এটাই দেখানো হয় — `array.length`-এর বদলে
- **সতর্কতা Banner** — cap ছাড়িয়ে গেলে স্পষ্ট বার্তা দেখায় ("সর্বোচ্চ X দেখানো হচ্ছে, মোট Y আছে — Search/Filter ব্যবহার করুন") যাতে ব্যবহারকারী জানেন তালিকা/export সম্পূর্ণ নাও হতে পারে
- **Alumni Status**-এ বিশেষ ব্যতিক্রম: Alumni নির্ধারণ একটা client-side field-existence filter দিয়ে হয় (`fareegeenStatus` আছে কিনা), যা Firestore aggregation সরাসরি replicate করতে পারে না — তাই broader `status=='inactive'` count-কে upper-bound সতর্কতা সংকেত হিসেবে ব্যবহার করা হয়েছে (নির্ভুল না, কিন্তু honest)

**প্রভাব:** আজকের বাস্তবতায় (কয়েকশ-কয়েক হাজার record) কোনো ব্যবহারকারী কিছুই ভিন্ন দেখবেন না — ১০০০-এর নিচে থাকলে সব আগের মতোই কাজ করবে। ভবিষ্যতে data অনেক বড় হলে, সঠিক Total সবসময় দেখাবে (fetch cap-এ আটকাবে না) এবং ব্যবহারকারী সতর্কতা পাবেন যে সম্পূর্ণ তালিকা দেখাচ্ছে না। **কোনো নতুন Firestore Composite Index লাগেনি** — আগের এই ব্যাচেরই index audit-এ যোগ করা index-গুলো (madrasahId+status prefix সহ) এই aggregation query-গুলোর জন্যও যথেষ্ট।




## ✅ Sentry Config Audit (নতুন — এই ব্যাচে সম্পন্ন)

**Frontend (Next.js):** ইতিমধ্যে সঠিকভাবে configured ছিল — `src/sentry.server.config.ts`, `src/sentry.edge.config.ts`, `src/instrumentation-client.ts` তিনটিতেই `scrubSensitiveData` (নাম/ফোন/NID/পাসওয়ার্ড mask করে, `src/lib/sentry-scrub.ts`) `beforeSend`/`beforeBreadcrumb`-এ wire করা আছে, এবং `AuthContext.tsx`-এ `madrasahId` ট্যাগ + `Sentry.setUser({id, role})` (নাম/ফোন ছাড়াই) সেট হচ্ছে। এটা R13-এর সাথে সম্পূর্ণ সামঞ্জস্যপূর্ণ — কোনো পরিবর্তন লাগেনি।

**🔴 প্রকৃত Gap পাওয়া গেছে — Cloud Functions (`functions/src/`):** কোনো Sentry integration ছিলই না। R13 স্পষ্ট করে বলে "Frontend, API, Firebase Function-এর সব Error Sentry-তে" — কিন্তু ১৩টা Cloud Function-এর কোনোটাতেই error Sentry-তে যাচ্ছিল না (শুধু Cloud Logging-এ যেত, centralized alerting/monitoring থেকে বাদ পড়ে যাচ্ছিল)।

**ফিক্স করা হয়েছে:**
- `functions/src/sentry.ts` — নতুন ফাইল: Sentry init (`SENTRY_DSN` env var/functions config থেকে), frontend-এর সাথে সামঞ্জস্যপূর্ণ PII-scrub logic (আলাদা TS project বলে duplicate করতে হয়েছে — import share করা যায় না), এবং দুটো wrapper:
  - `withSentryCallable(name, handler)` — `.onCall()` handler-এর জন্য, `data.madrasahId` থাকলে Sentry tag হিসেবে যায়
  - `withSentryScheduled(name, handler)` — `.onRun()` scheduled handler-এর জন্য
- সবগুলো export (৭টা scheduled + ৬টা callable `index.ts`-এ, `generateReportPdf` `pdf.ts`-এ — মোট ১৩টা) wrap করা হয়েছে — handler-এর ভেতরের কোনো logic স্পর্শ করা হয়নি, শুধু error path-এ scrub + report + rethrow যোগ হয়েছে (client-facing `HttpsError` semantics অপরিবর্তিত)
- `@sentry/node` নতুন dependency যোগ (`functions/package.json`)

> ⚠️ **Deploy করার আগে:** Firebase Functions config বা environment variable-এ `SENTRY_DSN` সেট করতে হবে (`firebase functions:config:set sentry.dsn="..."` অথবা env var)। সেট না থাকলে function চলবে (fail করবে না) কিন্তু error শুধু Cloud Logging-এ যাবে, Sentry-তে যাবে না — একটা console warning দেখাবে।

> 📝 **সীমাবদ্ধতা:** `functions/` directory-র eslint tooling-এ একটা pre-existing gap পাওয়া গেছে (নিজস্ব eslint config ফাইল নেই, root-এর ESLint 9 flat config + functions-এর locally installed ESLint 8 বাইনারি মিলছে না, plugin load করতে গিয়ে crash করছে) — এটা এই ব্যাচে introduce করা কোনো সমস্যা না, এবং আমি এটা fix করিনি (scope বাইরে) কিন্তু `tsc --noEmit` clean pass করেছে যেটা মূল correctness check।

## 📋 ৩২টা Report-এর Pagination Audit (সম্পন্ন — কোনো silent code change ছাড়া, সিদ্ধান্তের জন্য পেশ করছি)

**পদ্ধতি:** প্রতিটা report page-এর actual query ও render/filter/export logic পড়ে classify করা হয়েছে।

**যা পাওয়া গেছে:**

১. **২টা report** (Student Register, Audit Report) — ইতিমধ্যে সঠিক cursor-based pagination (`limit(50)` + `startAfter` + "আরও দেখুন") ব্যবহার করছে। এগুলো pure browsing list — filter/export পুরো dataset-এর উপর নির্ভর করে না।

২. **বাকি ৩০টা report** — ইচ্ছাকৃতভাবে "পুরো matching dataset fetch → client-side filter/sort → সম্পূর্ণ dataset Export" প্যাটার্নে তৈরি (যেমন Admission List, Akhlaq Report, Alumni Status, Fareegeen List, Inactive Students, Donor Report, Asset Inventory, Due Report, Fee Collection, সব Finance aggregate report ইত্যাদি)। এই প্যাটার্নটা deliberate — কারণ:
   - এগুলোর প্রায় সবগুলোতে **client-side filter** আছে (class/gender/orphan/category ইত্যাদি অনুযায়ী) যা পুরো dataset-এর উপর কাজ করে
   - **Total/Sum calculation** (যেমন মোট বকেয়া, মোট আদায়, Balance Sheet) পুরো matching set থেকে আসে — আংশিক page থেকে হিসাব করলে ভুল Total দেখাবে
   - **Excel/PDF Export** পুরো filtered dataset export করে, শুধু প্রথম ৫০টা row নয়

**কেন সরাসরি cursor pagination বসাইনি:**
এই ৩০টাতে সরাসরি `limit(50)` বসালে filter ও export উভয়ই ভেঙে যাবে (শুধু loaded page-এর উপর filter/export হবে, পুরো dataset-এর উপর না) — এটা silent হলে ভুল Total/ভুল Export দেখাবে, যেটা bug fix না বরং নতুন bug তৈরি করা হবে। সঠিক fix করতে হলে প্রতিটাতে **আলাদা** করতে হবে: (ক) Total-এর জন্য `getAggregateFromServer`/`sum()` aggregation query (পুরো docs client-এ না এনেই sum), (খ) Display-এর জন্য পৃথক paginated fetch, (গ) Export-এর জন্য পৃথক "সব fetch করো" call — এটা প্রতিটা report-এর filter/export UX বদলে দেবে (instant client filter থেকে "Apply Filter" বাটনে চলে যেতে পারে) — তাই এটা একটা আলাদা design/UX সিদ্ধান্ত, silent bug-fix না।

**বাস্তব ঝুঁকি মূল্যায়ন (data volume অনুযায়ী):**
- বেশিরভাগ report `madrasahId` দিয়ে single-tenant bound এবং প্রায়ই আরও date/class/year filter দিয়ে bound — বাস্তবে কয়েকশ থেকে কয়েক হাজার row-এর বেশি হওয়ার সম্ভাবনা কম
- **প্রকৃত দীর্ঘমেয়াদি ঝুঁকিতে থাকা ৪টা** (কোনো date bound নেই, বছরের পর বছর জমতে থাকবে): Inactive Students, Fareegeen List/Alumni Status, Donor Report, Asset Inventory
- এই ৪টাও এখনই ভাঙা নয় (single madrasa-র data), কিন্তু ৩-৫ বছর পর row সংখ্যা বড় হতে পারে

**সুপারিশ (পরবর্তী ধাপ হিসেবে, approval-এর অপেক্ষায়):** এই ৪টা report-এ Aggregation Query + আলাদা Paginated Display + আলাদা Export fetch যোগ করা — এটা একটা ছোট কিন্তু UX-touching feature, তাই আলাদাভাবে scope করে করা ভালো।

## ✅ Firestore Composite Index সম্পূর্ণতা যাচাই (সম্পন্ন)

**পদ্ধতি:** `src/` জুড়ে সব `query(...)` কল স্ক্রিপ্ট দিয়ে extract করে (৭০টি ফাইল, ৮৫টি unique pattern) —
প্রতিটির `collection` (COLLECTIONS constant resolve করে), `where()` field+operator, ও `orderBy()` বের করে
`firestore.indexes.json`-এর ৮৮টি বিদ্যমান index-এর সাথে cross-reference করা হয়েছে। শুধু সেই query-গুলো
flag করা হয়েছে যেগুলোর সত্যিকারের Composite Index লাগে (i.e. equality + range/`in` filter একসাথে, বা
`orderBy` এমন field-এ যা equality filter-এর অংশ নয়) — pure multi-equality query বাদ দেওয়া হয়েছে কারণ
সেগুলোর জন্য Firestore স্বয়ংক্রিয়ভাবে single-field index ব্যবহার করতে পারে, composite লাগে না।

**৩টি প্রকৃত gap পাওয়া গেছে ও ফিক্স করা হয়েছে (`firestore.indexes.json`-এ যোগ):**

| Collection | Missing Index | কোন Query-তে ব্যবহৃত |
|---|---|---|
| `academic_years` | `madrasahId, status, createdAt` | `promotion.service.ts` (orderBy createdAt) ও settings page-এর `status in ['active','archived']` |
| `accounts_expense` | `madrasahId, status, category` | R28 Asset Inventory report — `category in ASSET_CATEGORIES` |
| `student_fees` | `madrasahId, feeType, status, paymentDate` | Monthly/Annual Finance ও Hostel Monthly report — Blueprint Hostel Balance Formula (`feeType='boarding'` + তারিখ range) |

মোট index সংখ্যা ৮৮ → ৯১। `firestore.indexes.json` valid JSON হিসেবে যাচাই করা হয়েছে (`JSON.parse` দিয়ে)।
বাকি ৩২টি pattern আগে থেকেই কোনো-না-কোনো বিদ্যমান index-এর দ্বারা covered ছিল।

## ⚠️ Index Audit-এ আরও ৩টা gap পাওয়া গেছে (Claude-এর পুনঃযাচাই — এই zip-এ যোগ করা হলো)

উপরের index audit পুনরায় manually cross-check করার সময় আরও ৩টা প্রকৃত gap পাওয়া গেছে যা মিস হয়ে গিয়েছিল
(কারণ pure multi-equality vs equality+orderBy পার্থক্যটা কিছু জায়গায় ভুলভাবে classify হয়েছিল):

| Collection | Missing Index | কোন Query-তে ব্যবহৃত |
|---|---|---|
| `exams` | `madrasahId, status, createdAt` | `exams/page.tsx` — মূল পরীক্ষার তালিকা (cursor pagination সহ) |
| `orphan_sponsors` | `madrasahId, status, startDate` | `orphan-sponsors/page.tsx` — sponsorship mapping তালিকা |
| `cms_pages` | `madrasahId, status, createdAt` | `website-cms/page.tsx` — page তালিকা (বিদ্যমান `madrasahId+status+slug` index এই ভিন্ন orderBy কভার করে না) |

এই তিনটাতেই দুটো equality filter (`madrasahId`, `status`) এর সাথে তৃতীয় ভিন্ন field-এ `orderBy()` মিলিত হয়েছে —
এটাই ঠিক সেই প্যাটার্ন যেখানে Firestore composite index বাধ্যতামূলক (pure multi-equality-র exception এখানে প্রযোজ্য না,
কারণ orderBy সেই equality field-গুলোর অংশ না)। মোট index সংখ্যা এখন ৯৫।

> ⚠️ এটাও static analysis-ভিত্তিক — deploy-এর পর প্রথম কিছুদিন console-এ "index required" error না আসা পর্যন্ত
> নিশ্চিত ধরা ঠিক না।

> ⚠️ এই যাচাই static code analysis-ভিত্তিক (regex দিয়ে query extract) — dynamic/computed collection reference
> (যেমন runtime-এ constructed collection path) থাকলে miss হতে পারে। Deploy-পরবর্তী production log/console-এ
> "index required" error না আসা পর্যন্ত এটাকে চূড়ান্ত নিশ্চয়তা হিসেবে ধরা ঠিক না — deploy-এর পর কিছুদিন monitor করা ভালো।

## ✅ Skeleton / EmptyState / Role-gate Audit (নতুন — এই ব্যাচে সম্পন্ন)

**EmptyState Rollout:** `EmptyState` shared component (আগের সেশনে তৈরি হয়েছিল, ১৩টা পেজে ব্যবহৃত ছিল) বাকি **১৪টা পেজে** ছিল না — প্রতিটাতে ভিন্ন ভিন্ন ইনলাইন "কোনো data নেই" markup (আলাদা icon/spacing/wording)। সব ১৪টাতে shared component বসানো হয়েছে:
`support-tickets`, `audit-log` (Super Admin), Teacher Dashboard, Attendance Entry (২টা spot), Salary, Exams, Daily/Monthly Attendance report, Due Report, Fee Collection report, Result Sheet, Merit List (২টা spot), Admission List report।
> লোডিং-স্টেট row (`{tc('loading')}`) দুটো (salary, cash-closing) ইচ্ছাকৃতভাবে অপরিবর্তিত রাখা হয়েছে — সেগুলো empty-state না, loading indicator।

**Role-gate Audit:** প্রজেক্টে কোনো layout-level (route-tree-wide) auth/role guard নেই — প্রতিটা page নিজে নিজে `useEffect`-এ `hasRole()` check করে redirect করে। তাই প্রতিটা page আলাদাভাবে audit করা হয়েছে।

- **Super Admin-এর ৬টা পেজ** — সবগুলোতেই সঠিক guard আছে (`super_admin`/`platform_admin`) ✅
- **madrasa-admin route tree-এর ২৬টা পেজ** যাচাই করা হয়েছে — **২টাতে সম্পূর্ণ কোনো role check ছিল না** (🔴 real permission gap — URL সরাসরি জানলে যেকোনো logged-in role ঢুকতে পারতেন):
  - **`website-cms`** (M23) — Blueprint অনুযায়ী "Admin নিজে সব Content Edit করবেন"; শুধু subscription-flag (`websiteCMS` boolean) check ছিল, role check ছিল না। **ফিক্স:** `madrasa_admin`/`principal` guard যোগ করা হয়েছে।
  - **`sync-conflicts`** (v1.3 §৯ Offline Conflict Resolution) — Blueprint অনুযায়ী "Admin বেছে নেবেন কোনটা রাখবেন"। **ফিক্স:** একই guard যোগ করা হয়েছে।
- বাকি ২টা zero-hasRole পেজ (`madrasa-admin/page.tsx` ড্যাশবোর্ড হোম, `reports/page.tsx` রিপোর্ট ইনডেক্স) — এগুলো ইচ্ছাকৃতভাবে সব madrasa-level role-এর জন্য উন্মুক্ত, তাই ঠিক আছে
- অন্যান্য high-risk পেজ (settings, subscription, staff-tasks, accounts, loans ইত্যাদি) spot-check করে সঠিকভাবে scoped পাওয়া গেছে

> 📝 **সীমাবদ্ধতা:** সময়ের কারণে ২৬টা madrasa-admin পেজের প্রতিটার role-set-এর সূক্ষ্ম নির্ভুলতা (যেমন Accountant ঠিক কোন কোন পেজে থাকা উচিত সেটার প্রতিটা case) পুরোপুরি Permission Matrix (Section ৩)-এর সাথে line-by-line মেলানো হয়নি — শুধু "কোনো guard-ই নেই" এমন spot খোঁজা হয়েছে যেটা সবচেয়ে বড় ঝুঁকি। ভবিষ্যতে একটা dedicated pass করে প্রতিটা page-এর role-set Permission Matrix-এর সাথে line-by-line মেলানো যেতে পারে।

## ✅ Tooling, Testing, Permission Matrix ও GCP Billing (নতুন — এই ব্যাচে সম্পন্ন)

**Permission Matrix পূর্ণাঙ্গ audit (২৬টা madrasa-admin পেজ, Blueprint Section ৩-এর সাথে line-by-line):**
- **`students` পেজ** — Blueprint §৩.১ "তালিকা দেখা" row-এ Accountant-এর জন্য ✓ থাকলেও পেজের top-level guard-এ Accountant বাদ পড়েছিল। যোগ করা হয়েছে (Edit/Admit বাটন এখনো শুধু MA/Principal-এর জন্য — এটা আগে থেকেই সঠিক ছিল)।
- **`exams` পেজ** — "নতুন পরীক্ষা" বাটন Teacher-ও দেখতে পেতেন, অথচ Blueprint §৩.৪ অনুযায়ী "পরীক্ষা তৈরি" শুধু SA/MA/Principal-এর কাজ। Backend (`firestore.rules`) আগে থেকেই সঠিকভাবে ব্লক করত (তাই security ঝুঁকি ছিল না), কিন্তু Teacher click করলে সবসময় ব্যর্থ হতো — এখন বাটনই দেখাবে না।
- বাকি ২৪টা পেজ (loans-এর tier-based approval, accounts void, promotion-এর auditor read-only access, ইত্যাদি) পরীক্ষা করে সঠিক পাওয়া গেছে।

**Testing Infrastructure (Supplement v1.1 §৮.৩ — আগে সম্পূর্ণ অনুপস্থিত ছিল):**
- Jest + React Testing Library সেটআপ (`next/jest` দিয়ে zero-config, `jest.config.js` + `jest.setup.ts`)
- `npm test`, `npm run test:watch`, `npm run test:coverage` স্ক্রিপ্ট যোগ
- ৩টা গুরুত্বপূর্ণ business-logic ফাংশন component থেকে বের করে `src/lib/formulas.ts`-এ testable করা হয়েছে (আগে salary/loans/signup পেজের ভেতরে inline ছিল, আলাদাভাবে টেস্ট করা যেত না — যুক্তি অপরিবর্তিত, শুধু স্থান পরিবর্তন):
  - `calculateNetSalary` (Blueprint §৮.১ Salary Formula) — বিশেষভাবে যাচাই করা হয়েছে Approved Leave কখনো কর্তন করে না
  - `getLoanApprovalTier` + `canApproveLoanTier` (Blueprint M16 Approval Tier) — boundary values (৫০০০/৫০০০০) ও privilege-escalation guard যাচাই
  - `getPasswordStrength`, `isValidBangladeshiMobile` (Supplement v1.2)
- **২৭টা টেস্ট লেখা হয়েছে, সবগুলো pass করে** ✅
- salary/loans/signup পেজ এখন এই extracted ফাংশনগুলো import করে ব্যবহার করে (duplicate code সরানো হয়েছে)

**GCP Billing API — প্রকৃত ডেটা (আগে `isPlaceholder: true` সহ সবসময় $0 দেখাত):**
- নতুন `functions/src/billing.ts` — BigQuery Billing Export থেকে প্রকৃত মাসিক খরচ ও service-ভিত্তিক breakdown আনে
- Cloud Billing Budget API-এর বদলে BigQuery Export বেছে নেওয়া হয়েছে ইচ্ছাকৃতভাবে — সার্ভিস অ্যাকাউন্টকে organization-level "Billing Account Viewer" role না দিয়ে শুধু একটা নির্দিষ্ট BigQuery dataset-এ "Data Viewer" access দিলেই যথেষ্ট (least-privilege)
- কনফিগার করা না থাকলে **gracefully placeholder mode-এ fall back করে** — Cloud Function ভাঙবে না
- `FirebaseCostMonitorWidget`-এ service-ভিত্তিক খরচ breakdown দেখানো ও placeholder message-এ স্পষ্ট setup নির্দেশনা যোগ করা হয়েছে
- ⚠️ **সক্রিয় করতে GCP Console-এ ম্যানুয়ালি করণীয় আছে** — বিস্তারিত `functions/src/billing.ts`-এর মন্তব্যে

**`functions/` ESLint কনফিগ ফিক্স (আগে সম্পূর্ণ কনফিগ ছিল না):**
- নতুন `functions/.eslintrc.js` (Google style guide + TypeScript, প্রজেক্টের বিদ্যমান কোড-স্টাইলের সাথে মানানসই করে কিছু নিয়ম শিথিল করা)
- মূল কারণ: ESLint 8.57 স্বয়ংক্রিয়ভাবে root project-এর ESLint 9 flat config detect করে ফেলছিল — `lint` script-এ `ESLINT_USE_FLAT_CONFIG=false` যোগ করে ঠিক করা হয়েছে
- ১৪টা stylistic issue auto-fix করা হয়েছে (quotes, spacing, operator-linebreak)

**Prettier যোগ করা হয়েছে (আগে ছিল না):**
- `.prettierrc.json`, `.prettierignore`, `npm run format` / `format:check` স্ক্রিপ্ট, ESLint-এর সাথে integration (`eslint-config-prettier`)
- ⚠️ বিদ্যমান ১২২টা ফাইল reformat **করা হয়নি** — এটা বিশাল, বিশুদ্ধ cosmetic diff হতো; শুধু tooling বসানো হয়েছে, আপনি চাইলে `npm run format` চালিয়ে reformat করতে পারবেন

**Firebase Emulator Suite যোগ করা হয়েছে (আগে ছিল না):**
- `firebase.json`-এ emulator ports কনফিগার (Auth, Firestore, Functions, Storage, UI)
- `src/lib/firebase.ts`-এ opt-in emulator-connection logic (`NEXT_PUBLIC_USE_FIREBASE_EMULATOR=true` দিয়ে চালু হবে, production build-এ zero impact)
- `npm run emulators` ও `npm run dev:emulators` স্ক্রিপ্ট যোগ



0. **নতুন এই ব্যাচের জন্য:** `firebase deploy --only firestore:indexes` (৩টা নতুন composite index — build হতে সময় লাগবে), `firebase functions:config:set sentry.dsn="YOUR_DSN"` (Cloud Functions Sentry reporting), এবং GCP Billing খরচ real data দেখাতে চাইলে `functions/src/billing.ts`-এর নির্দেশনা অনুযায়ী GCP Console-এ BigQuery Billing Export চালু করে `firebase functions:config:set billing.project_id="..." billing.dataset="..." billing.table="..."` (ঐচ্ছিক — না করলে placeholder mode-এ থাকবে, ভাঙবে না)। এই ব্যাচে `npm test` চালিয়ে ২৭টা নতুন unit test pass নিশ্চিত করুন।
1. `firebase deploy --only firestore:rules` চালানোর আগে **Firebase Emulator Suite**-এ Rules Unit Test দিয়ে
   নতুন `effectiveMadrasahId()`/`tenantImmutable()`/`billingFieldsUnchanged()` লজিক যাচাই করুন —
   বিশেষভাবে cross-tenant update attempt ব্যর্থ হচ্ছে কিনা টেস্ট করুন।
2. `firebase functions:config:set recaptcha.secret="YOUR_SECRET_KEY"` — production-এ reCAPTCHA secret সেট করুন,
   এবং `.env.local`/Vercel-এ `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` পূরণ করুন।
3. `functions/` ফোল্ডারে `npm install && npm run build` (বা প্রজেক্টের নির্ধারিত build কমান্ড) চালিয়ে
   TypeScript compile error নেই তা নিশ্চিত করুন, তারপর `firebase deploy --only functions`।
4. পুরনো `completeSelfSignup` ফাংশন Firebase Console/CLI থেকে delete করুন (নতুন নাম `selfSignupComplete`),
   না হলে dangling/unused Cloud Function থেকে যাবে (`firebase functions:delete completeSelfSignup`)।
5. Production deploy-এর আগে `/signup` flow ম্যানুয়ালি end-to-end টেস্ট করুন (নতুন Cloud Function দিয়ে)।

## ✅ UI Audit Fixes — Batch 3 (এই সেশনে সম্পন্ন)

### [I4] ConfirmDialog Migration

**বিশ্লেষণ:** ৫টি ফাইলের প্রতিটি hand-rolled modal পরীক্ষা করা হয়েছে।

| ফাইল | সিদ্ধান্ত | কারণ |
|---|---|---|
| `documents/page.tsx` | ✅ Migrated | Plain delete confirm — title + message + 2 buttons |
| `fees/page.tsx` | ❌ Skip | Void modal-এ `<textarea>` (reason) — form modal |
| `zakat-fund/page.tsx` | ❌ Skip | Void modal-এ `<textarea>` + `<input type="password">` — form modal |
| `accounts/page.tsx` | ❌ Skip | তিনটো modal-ই form (Add Entry, Edit Entry, Void) |
| `super-admin/madrasas/page.tsx` | ❌ Skip | Hard Delete ও Grace Period = inline expand-panel, overlay modal নয় |

**পরিবর্তিত ফাইল:** `src/app/dashboard/madrasa-admin/documents/page.tsx`
- line ~438: hand-rolled delete confirm div → `<ConfirmDialog isOpen={!!deleteTarget} ... />`
- `ConfirmDialog` import যোগ করা হয়েছে (line ~24)

### [I3] Public/Static Pages i18n

**৭টি নতুন namespace** উভয় message file-এ যোগ করা হয়েছে:
`landing`, `notFoundPage`, `forbiddenPage`, `maintenancePage`, `errorPage`, `terms`, `privacy`

Key parity: BN = EN = 3357 keys — কোনো mismatch নেই।

| ফাইল | পরিবর্তন |
|---|---|
| `src/app/page.tsx` | `useTranslations('landing')` + `<LanguageToggle />` navbar-এ; features/packages hardcoded string → message keys |
| `src/app/not-found.tsx` | `'use client'` + `useTranslations('notFoundPage')` + `<LanguageToggle />` |
| `src/app/403/page.tsx` | `'use client'` + `useTranslations('forbiddenPage')` + `<LanguageToggle />` |
| `src/app/maintenance/page.tsx` | `useTranslations('maintenancePage')` + `<LanguageToggle />` |
| `src/app/terms/page.tsx` | `'use client'` + `useTranslations('terms')` + `<LanguageToggle />` + back link |
| `src/app/privacy/page.tsx` | `'use client'` + `useTranslations('privacy')` + `<LanguageToggle />` + back link |
| `src/app/global-error.tsx` | **self-contained bilingual** — LocaleProvider-এর বাইরে থাকায় next-intl ব্যবহার সম্ভব নয়; `localStorage` key `'al-ihsan-locale'` পড়ে BN/EN switch (LocaleContext-এর সাথে consistent) |

### [M3] .table-wrapper Migration

`overflow-x-auto` → `table-wrapper` — **21টি instance**, **11টি ফাইলে**:

- `super-admin/audit-log/page.tsx` (1)
- `reports/exams/marksheet/page.tsx` (1)
- `reports/attendance/teacher-attendance/page.tsx` (2)
- `reports/attendance/attendance-percentage/page.tsx` (1)
- `reports/attendance/low-attendance/page.tsx` (1)
- `reports/fees/fee-history/page.tsx` (1)
- `reports/fees/monthly-collection/page.tsx` (2)
- `reports/finance/audit-report/page.tsx` (1)
- `reports/finance/asset-inventory/page.tsx` (1)
- `reports/finance/annual-finance/page.tsx` (1)
- `reports/exams/class-summary/page.tsx` (1)
- `reports/exams/subject-result/page.tsx` (1)
- `reports/exams/teacher-result/page.tsx` (1)
- `reports/students/alumni-status/page.tsx` (1)
- `reports/students/akhlaq-report/page.tsx` (1)
- `reports/students/fareegeen-list/page.tsx` (1)
- `reports/students/inactive-students/page.tsx` (1)
- `reports/special/donor-report/page.tsx` (2)
- `reports/hostel/hostel-monthly/page.tsx` (1)
- `reports/hostel/library-report/page.tsx` (2)
- `library/page.tsx` (4)
- `hostel/page.tsx` (2)

**ইচ্ছাকৃতভাবে অপরিবর্তিত (tab nav, table নয়):**
- `library/page.tsx` line 663 (`flex border-b border-gray-100 overflow-x-auto`)
- `settings/page.tsx` line 148 (`flex gap-1 bg-gray-100 p-1 rounded-xl overflow-x-auto`)
- `hostel/page.tsx` line 635 (`flex border-b border-gray-100 overflow-x-auto`)

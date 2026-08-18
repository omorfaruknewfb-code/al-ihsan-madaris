// এই ফাইলটি Browser Console-এ চালানোর জন্য
// Super Admin Dashboard-এ গিয়ে F12 চাপুন, Console tab-এ এই কোডটি paste করুন এবং Enter চাপুন

(async () => {
  try {
    // আপনার firebase config দরকার - এটা .env.local থেকে নিতে হবে
    // কিন্তু browser console-এ সরাসরি চালানো যাবে না কারণ config নেই

    console.log('এই স্ক্রিপ্টটি browser console-এ সরাসরি চালানো যাবে না।');
    console.log('পরিবর্তে, আমাদের React DevTools বা Network tab ব্যবহার করতে হবেॼ');
  } catch (e) {
    console.error('Error:', e);
  }
})();

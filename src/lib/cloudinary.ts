// শূন্য-খরচ Migration — Firebase Storage-এর বদলে Cloudinary (বিনামূল্যে 25GB)
// দেখুন: PROMPT_2_শূন্য_খরচে_লাইভ.md ধাপ ২
//
// ব্যবহার: uploadToCloudinary(file, folder, onProgress) → secure_url (string)
// এই URL Firestore document-এ ঠিক Firebase Storage download URL-এর মতোই
// সংরক্ষণ করা হয় — বাকি কোডে (next/image, <img>, ডাউনলোড লিংক) কোনো
// পরিবর্তন লাগে না।

const CLOUD_NAME = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
const UPLOAD_PRESET = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
}

/**
 * ব্রাউজার থেকে সরাসরি Cloudinary-তে ফাইল আপলোড করে (Unsigned Upload Preset)।
 * XMLHttpRequest ব্যবহার করা হয়েছে যাতে upload progress (%) পাওয়া যায় —
 * fetch() দিয়ে upload progress track করা যায় না।
 */
export async function uploadToCloudinary(
  file: File,
  folder: string, // যেমন: 'al-ihsan/madrasas/madrasa123/documents'
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!CLOUD_NAME || !UPLOAD_PRESET) {
    throw new Error(
      'Cloudinary কনফিগার করা নেই — NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ও ' +
      'NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET environment variable সেট করুন।'
    );
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', UPLOAD_PRESET);
  formData.append('folder', folder);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/auto/upload`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve(data.secure_url as string); // Firebase Storage download URL-এর মতোই HTTPS URL
        } catch {
          reject(new Error('Cloudinary response পার্স করা যায়নি'));
        }
      } else {
        reject(new Error(`Cloudinary upload ব্যর্থ হয়েছে (status ${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('নেটওয়ার্ক সমস্যা — Cloudinary upload ব্যর্থ'));
    xhr.send(formData);
  });
}

/**
 * Cloudinary থেকে ফাইল Delete করতে API Secret লাগে, যা client-side কোডে
 * নিরাপদে রাখা যায় না। তাই এই ফাংশনটি এখন শুধু warning log করে —
 * পরীক্ষামূলক পর্যায়ে Cloudinary Dashboard থেকে manually delete করুন।
 * Production-এ প্রয়োজন হলে এটি একটি Vercel API Route (server-side, API
 * Secret সহ) কল করবে।
 */
export function deleteFromCloudinary(publicId: string): Promise<void> {
  console.warn('Cloudinary থেকে delete করতে হবে (manually):', publicId);
  return Promise.resolve();
}

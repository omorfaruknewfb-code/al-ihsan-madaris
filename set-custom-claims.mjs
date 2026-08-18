import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read service account key
const serviceAccountPath = path.join(__dirname, 'firebase-service-account-key.json');
const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));

// Initialize Firebase Admin
initializeApp({
  credential: cert(serviceAccount)
});

const auth = getAuth();
const db = getFirestore();

async function setMadrasaAdminClaims() {
  const email = process.argv[2];

  if (!email) {
    console.error('Usage: node set-custom-claims.mjs <user-email>');
    console.error('Example: node set-custom-claims.mjs admin@madrasa.com');
    process.exit(1);
  }

  try {
    // Get user by email
    const userRecord = await auth.getUserByEmail(email);
    console.log(`Found user: ${userRecord.email} (UID: ${userRecord.uid})`);

    // Get user's madrasahId from Firestore
    const userDoc = await db.collection('users').doc(userRecord.uid).get();
    if (!userDoc.exists) {
      console.error('User document not found in Firestore');
      process.exit(1);
    }

    const userData = userDoc.data();
    const madrasahId = userData.madrasahId;
    console.log(`User's madrasahId: ${madrasahId}`);

    // Get madrasa status
    const madrasaDoc = await db.collection('madrasas').doc(madrasahId).get();
    if (!madrasaDoc.exists) {
      console.error('Madrasa document not found');
      process.exit(1);
    }

    const madrasaData = madrasaDoc.data();
    console.log(`Madrasa status: ${madrasaData.status}`);

    // Set custom claims with role and madrasahId
    await auth.setCustomUserClaims(userRecord.uid, {
      role: userData.role || 'madrasa_admin',
      madrasahId: madrasahId
    });

    console.log('✅ Custom claims set successfully!');
    console.log('Role:', userData.role || 'madrasa_admin');
    console.log('MadrasahId:', madrasahId);

    // Verify claims
    const updatedUser = await auth.getUser(userRecord.uid);
    console.log('Custom claims (server-side):', updatedUser.customClaims);

    console.log('\n⚠️ IMPORTANT: Now logout from the app and login again to get the updated claims in the client.');
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

setMadrasaAdminClaims();

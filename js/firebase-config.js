/**
 * Firebase Project Configuration
 *
 * Replace the placeholder values below with your own Firebase project's
 * web app configuration from:
 * Firebase Console -> Project Settings -> General -> Your apps -> SDK setup and configuration
 *
 * IMPORTANT: Never commit real private/admin credentials. Web API keys are public
 * client identifiers, protected by Firebase Authentication and Firestore Security Rules.
 */

export const firebaseConfig = {
    apiKey: "AIzaSyApmSYz-9MY1Pf-IIgGeL32j-L9Ww0Ur-c",
    authDomain: "finflow-finance-c27ff.firebaseapp.com",
    projectId: "finflow-finance-c27ff",
    storageBucket: "finflow-finance-c27ff.firebasestorage.app",
    messagingSenderId: "212021236993",
    appId: "1:212021236993:web:2a22feae5a660e7d9cf700",
    measurementId: "G-KTEFLWZ7PE"
  };

/**
 * Region where Firebase Cloud Functions are deployed (default: us-central1).
 * Update this if you deploy functions to another region such as asia-south1.
 */
export const FUNCTIONS_REGION = "us-central1";

/**
 * Checks whether the developer has replaced the placeholder Firebase values.
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  return (
    Boolean(firebaseConfig.apiKey) &&
    !firebaseConfig.apiKey.startsWith("YOUR_") &&
    Boolean(firebaseConfig.projectId) &&
    !firebaseConfig.projectId.startsWith("YOUR_")
  );
}

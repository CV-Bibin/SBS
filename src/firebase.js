import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  setDoc,
  collection,
  query,
  orderBy,
  limit,
  serverTimestamp,
} from 'firebase/firestore';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();

export const loginWithGoogle = () => signInWithPopup(auth, googleProvider);
export const logoutUser = () => signOut(auth);

async function hashUrl(url) {
  const keyInput = `v3:${url}`;
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(keyInput);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < keyInput.length; i++) {
    const ch = keyInput.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${keyInput.length}`;
}

export async function getCachedUrlData(url) {
  const ref = doc(db, 'urlCache', await hashUrl(url));
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const data = snap.data();
  const isExpired = Date.now() - data.cachedAt > 24 * 60 * 60 * 1000;
  return isExpired ? null : data;
}

export async function setCachedUrlData(url, payload) {
  const ref = doc(db, 'urlCache', await hashUrl(url));
  const cleanPayload = JSON.parse(
    JSON.stringify({ ...payload, originalUrl: url, cachedAt: Date.now() })
  );
  await setDoc(ref, cleanPayload);
}

function stripCardForStorage(card) {
  const { rawHtml, scrapedPage, ...rest } = card;
  const inspectionSummary = scrapedPage
    ? {
        source: scrapedPage.source || 'unknown',
        status: scrapedPage.status ?? null,
        isBroken: Boolean(scrapedPage.isBroken),
        isScraperBlocked: Boolean(scrapedPage.isScraperBlocked),
        isSubscriptionPaywall: Boolean(scrapedPage.isSubscriptionPaywall),
        isUserPastedLiveContent: Boolean(scrapedPage.isUserPastedLiveContent),
        snippetPreview: (scrapedPage.markdownSnippet || '').slice(0, 450),
      }
    : card.inspectionSummary || null;

  return { ...rest, inspectionSummary };
}

function sanitizeForFirestore(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      if (item === undefined) continue;
      if (Array.isArray(item)) {
        // Firestore forbids nested arrays -> flatten nested arrays safely
        const flattened = sanitizeForFirestore(item);
        out.push(...flattened);
      } else {
        out.push(sanitizeForFirestore(item));
      }
    }
    return out;
  }

  const cleanObj = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    cleanObj[k] = sanitizeForFirestore(v);
  }
  return cleanObj;
}

export async function saveRatedTask(uid, taskData, queryMeta = {}) {
  const taskId = String(taskData.requestId || taskData.id || `task_${Date.now()}`);
  const ref = doc(collection(db, 'users', uid, 'tasks'), taskId);
  const { missingSideRuleHtml, ...restTask } = taskData;

  const cleanPayload = sanitizeForFirestore(
    JSON.parse(
      JSON.stringify({
        ...restTask,
        leftCards: (taskData.leftCards || []).map(stripCardForStorage),
        rightCards: (taskData.rightCards || []).map(stripCardForStorage),
        queryMeta,
      })
    )
  );

  await setDoc(
    ref,
    { ...cleanPayload, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function getSavedTasks(uid, maxCount = 60) {
  const q = query(
    collection(db, 'users', uid, 'tasks'),
    orderBy('updatedAt', 'desc'),
    limit(maxCount)
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
    };
  });
}
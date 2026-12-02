import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut,
  updateProfile, type User
} from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "./client";

function requireFirebase() {
  if (!auth || !db) throw new Error("Firebase is not configured. Add the web app values to .env.local.");
  return { auth, db };
}

export async function registerUser(name: string, email: string, password: string) {
  const { auth, db } = requireFirebase();
  const credential = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  await updateProfile(credential.user, { displayName: name.trim() });
  await setDoc(doc(db, "users", credential.user.uid), {
    uid: credential.user.uid, displayName: name.trim(),
    email: email.trim().toLowerCase(), createdAt: serverTimestamp(), updatedAt: serverTimestamp()
  });
  await sendEmailVerification(credential.user);
  return credential.user;
}

export async function loginUser(email: string, password: string) {
  const { auth } = requireFirebase();
  return (await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password)).user;
}

export async function resetPassword(email: string) {
  const { auth } = requireFirebase();
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function logoutUser() {
  const { auth } = requireFirebase();
  await signOut(auth);
}

export async function ensureUserProfile(user: User) {
  const { db } = requireFirebase();
  await setDoc(doc(db, "users", user.uid), {
    uid: user.uid,
    displayName: user.displayName || user.email?.split("@")[0] || "User",
    email: user.email || "",
    photoURL: user.photoURL || null,
    updatedAt: serverTimestamp()
  }, { merge: true });
}

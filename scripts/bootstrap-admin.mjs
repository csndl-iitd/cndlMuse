// One-time setup: creates the fixed admin Firebase Auth account used by the admin panel.
// Usage: node scripts/bootstrap-admin.mjs <email> <password>
// Safe to re-run — a pre-existing account is left untouched.
import { initializeApp } from "firebase/app";
import { createUserWithEmailAndPassword, getAuth } from "firebase/auth";

const [, , email, password] = process.argv;
if (!email || !password) {
  console.error("Usage: node scripts/bootstrap-admin.mjs <email> <password>");
  process.exit(1);
}

const res = await fetch("https://cndlmuse.web.app/firebase-config.json");
const config = await res.json();
const app = initializeApp(config);
const auth = getAuth(app);

try {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  console.log("Created admin account:", cred.user.uid);
} catch (err) {
  if (err.code === "auth/email-already-in-use") {
    console.log("Account already exists — nothing to do.");
  } else {
    throw err;
  }
}
process.exit(0);

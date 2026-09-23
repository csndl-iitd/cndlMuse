import type { FirebaseApp } from "firebase/app";
import { type User, deleteUser, getAuth, signInAnonymously } from "firebase/auth";
import { getFirebaseApp } from "./config";

/**
 * Anonymous-identity lifecycle: a fresh anonymous user is minted on every app load, EXCEPT when
 * the previous session ended mid-recording (a crash/refresh, signalled by the same recovery
 * pointer the recording-orphan UI uses) — in that case the identity is kept so a still-pending
 * upload of that orphaned recording stays attributed to the uid that owns it in Storage/Firestore.
 *
 * Called once at boot. If it fails (e.g. the config URL is unreachable), ensureSignedIn() below
 * is what the upload queue actually depends on for every retry attempt, and will happily sign in
 * fresh the next time the config becomes reachable — so a failure here isn't fatal, just delayed.
 */
export async function ensureAuthForBoot(hasOrphanedRecording: boolean): Promise<User> {
  const app = await getFirebaseApp();
  const auth = getAuth(app);
  await auth.authStateReady();

  if (auth.currentUser && !hasOrphanedRecording) {
    try {
      await deleteUser(auth.currentUser);
    } catch {
      // Deletion can fail (e.g. the token is stale enough that Firebase demands a recent
      // sign-in) — ensureSignedIn() below still gets a usable session, just not guaranteed to
      // be a *new* uid in that edge case.
    }
  }

  return ensureSignedIn(app);
}

/** Cheap to call from every retry attempt: returns the current session if one exists (restored
 *  from persistence, or left behind by ensureAuthForBoot), otherwise signs in anonymously. */
export async function ensureSignedIn(app: FirebaseApp): Promise<User> {
  const auth = getAuth(app);
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

import type { FirebaseApp } from "firebase/app";
import { type User, browserSessionPersistence, deleteUser, getAuth, setPersistence, signInAnonymously } from "firebase/auth";
import { getFirebaseApp } from "./config";

/**
 * Anonymous-identity lifecycle: a fresh anonymous user is minted on every app load, EXCEPT when
 * the previous session ended mid-recording (a crash/refresh, signalled by the same recovery
 * pointer the recording-orphan UI uses) — in that case the identity is kept so a still-pending
 * upload of that orphaned recording stays attributed to the uid that owns it in Storage/Firestore.
 *
 * Auth persistence is deliberately tab-scoped (sessionStorage), not the SDK's browser-wide
 * default (shared localStorage/IndexedDB across every tab of the same origin). With the shared
 * default, opening a second tab for a second participant/device would see the FIRST tab's still
 * -active anonymous user as "currentUser" here and delete it out from under it — breaking that
 * tab's Storage/RTDB access the next time its ID token silently refreshes. Session-scoped
 * persistence means each tab only ever sees its own prior identity (from a same-tab reload), so
 * running multiple sessions in multiple tabs on one machine no longer clobbers each other.
 *
 * Called once at boot. If it fails (e.g. the config URL is unreachable), ensureSignedIn() below
 * is what the upload queue actually depends on for every retry attempt, and will happily sign in
 * fresh the next time the config becomes reachable — so a failure here isn't fatal, just delayed.
 */
export async function ensureAuthForBoot(hasOrphanedRecording: boolean): Promise<User> {
  const app = await getFirebaseApp();
  const auth = getAuth(app);
  await setPersistence(auth, browserSessionPersistence);
  await auth.authStateReady();

  // Only ever delete an *anonymous* stale identity. Without this check, refreshing a tab that's
  // logged in as the (non-anonymous) admin account hit this same "clean up the previous session"
  // path and deleted the admin's actual Firebase Auth account outright — logging them out and
  // requiring the account to be recreated from scratch. Every real participant identity this
  // function ever creates is anonymous, so a non-anonymous currentUser here always means "some
  // other kind of session (e.g. admin) is using this tab" — leave it alone.
  if (auth.currentUser?.isAnonymous && !hasOrphanedRecording) {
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

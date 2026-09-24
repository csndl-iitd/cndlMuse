import { type Auth, type User, getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { getFirebaseApp } from "../firebase/config";

export const ADMIN_EMAIL = "admin@cndl.org";

export function isAdminUser(user: User | null): boolean {
  return user?.email === ADMIN_EMAIL;
}

type Unsubscribe = () => void;

/**
 * Same singleton-controller-with-listener-set shape as `uploadManager`/`RecordingController`:
 * lazily resolves the Firebase app/auth once, replays the current user to every new subscriber
 * immediately (starts `null` until that resolution finishes), then pushes every subsequent
 * change. Signing in here shares the app's one Auth instance — it replaces whatever session
 * (anonymous participant or otherwise) was previously active in this tab, which is expected:
 * admin login is meant to convert the current tab into admin mode, not run alongside it.
 */
class AdminAuthController {
  private listeners = new Set<(user: User | null) => void>();
  private currentUser: User | null = null;
  private authPromise: Promise<Auth> | null = null;

  private ensureAuth(): Promise<Auth> {
    if (!this.authPromise) {
      this.authPromise = getFirebaseApp().then((app) => {
        const auth = getAuth(app);
        onAuthStateChanged(auth, (user) => {
          this.currentUser = user;
          for (const fn of this.listeners) fn(user);
        });
        return auth;
      });
    }
    return this.authPromise;
  }

  onChange(fn: (user: User | null) => void): Unsubscribe {
    this.listeners.add(fn);
    fn(this.currentUser);
    void this.ensureAuth();
    return () => this.listeners.delete(fn);
  }

  async signIn(email: string, password: string): Promise<void> {
    const auth = await this.ensureAuth();
    await signInWithEmailAndPassword(auth, email, password);
  }

  async signOut(): Promise<void> {
    const auth = await this.ensureAuth();
    await signOut(auth);
  }
}

export const adminAuth = new AdminAuthController();

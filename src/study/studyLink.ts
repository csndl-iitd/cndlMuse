// The signed-in connection to the study project: a second Firebase app beside cndlMuse's own.
import { getApps, initializeApp, type FirebaseOptions } from "firebase/app";
import { browserSessionPersistence, getAuth, GoogleAuthProvider, setPersistence, signInWithPopup, signOut, type Auth } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { listenToStudy } from "./listen";

const APP_NAME = "study";
const CONFIG_URL_KEY = "cndlmuse.studyConfigUrl";
/** The study project's public web config, served beside this app. */
const DEFAULT_CONFIG_URL = "/study-firebase-config.json";

export interface StudyStatus {
  state: "off" | "connecting" | "connected";
  email: string | null;
  sessionId: string | null;
  error: string | null;
}

const off: StudyStatus = { state: "off", email: null, sessionId: null, error: null };

class StudyLink {
  private current: StudyStatus = off;
  private listeners = new Set<(status: StudyStatus) => void>();
  private auth: Auth | null = null;
  private stop: (() => void) | null = null;

  get status(): StudyStatus {
    return this.current;
  }

  get configUrl(): string {
    return localStorage.getItem(CONFIG_URL_KEY) ?? DEFAULT_CONFIG_URL;
  }

  onStatusChange(fn: (status: StudyStatus) => void): () => void {
    this.listeners.add(fn);
    fn(this.current);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<StudyStatus>): void {
    this.current = { ...this.current, ...patch };
    for (const fn of this.listeners) fn(this.current);
  }

  /** Call from a click, since it opens the Google sign-in popup. */
  async connect(configUrl: string, onTrigger: (label: string) => void): Promise<void> {
    if (this.current.state !== "off") return;
    this.set({ ...off, state: "connecting" });
    try {
      const app = getApps().find((a) => a.name === APP_NAME) ?? (await this.createApp(configUrl));
      this.auth = getAuth(app);
      // Signed in for this tab only: the institute machines share one account.
      await setPersistence(this.auth, browserSessionPersistence);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const { user } = await signInWithPopup(this.auth, provider);
      this.stop = listenToStudy(getDatabase(app), user.uid, {
        onTrigger,
        onSession: (sessionId) => this.set({ sessionId }),
        onError: (error) => this.set({ error }),
      });
      this.set({ state: "connected", email: user.email });
    } catch (err) {
      this.set({ ...off, error: err instanceof Error ? err.message : String(err) });
    }
  }

  async disconnect(): Promise<void> {
    this.stop?.();
    this.stop = null;
    if (this.auth) await signOut(this.auth);
    this.set(off);
  }

  private async createApp(configUrl: string) {
    const res = await fetch(configUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`No study configuration at ${configUrl} (${res.status}).`);
    const options = (await res.json()) as FirebaseOptions;
    localStorage.setItem(CONFIG_URL_KEY, configUrl);
    return initializeApp(options, APP_NAME);
  }
}

export const studyLink = new StudyLink();

import { type FirebaseApp, type FirebaseOptions, getApps, initializeApp } from "firebase/app";

/**
 * The app fetches its Firebase project config from a small JSON file hosted on Firebase Hosting
 * itself, rather than baking it into the bundle — so switching projects (or rotating the config)
 * only ever requires editing one URL, in Settings, not a rebuild+redeploy of the whole app.
 */
const CONFIG_URL_STORAGE_KEY = "cndlmuse.firebaseConfigUrl";
const DEFAULT_CONFIG_URL = "https://cndlmuse.web.app/firebase-config.json";

export function getFirebaseConfigUrl(): string {
  return localStorage.getItem(CONFIG_URL_STORAGE_KEY) ?? DEFAULT_CONFIG_URL;
}

export function setFirebaseConfigUrl(url: string): void {
  localStorage.setItem(CONFIG_URL_STORAGE_KEY, url);
  // Force the next getFirebaseApp() call to fetch+init against the new URL/project.
  appPromise = null;
}

let appPromise: Promise<FirebaseApp> | null = null;

export function getFirebaseApp(): Promise<FirebaseApp> {
  if (!appPromise) {
    appPromise = loadFirebaseApp().catch((err) => {
      // Don't cache a failed attempt — a transient network blip or a not-yet-configured URL
      // shouldn't permanently wedge the app; the next caller gets to try again.
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

async function loadFirebaseApp(): Promise<FirebaseApp> {
  const url = getFirebaseConfigUrl();
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase config from ${url}: ${res.status} ${res.statusText}`);
  }
  const options = (await res.json()) as FirebaseOptions;
  // By name: the study connection adds a second app, which must never stand in for this one.
  const existing = getApps().find((app) => app.name === "[DEFAULT]");
  return existing ?? initializeApp(options);
}

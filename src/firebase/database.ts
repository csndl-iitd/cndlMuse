import type { FirebaseApp } from "firebase/app";
import { getDatabase, type Database } from "firebase/database";

export function getFirebaseDatabase(app: FirebaseApp): Database {
  return getDatabase(app);
}

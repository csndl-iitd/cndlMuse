// Sync triggers from the CNDL Study extension, through the study project's Realtime Database.
// Kept free of app and UI code so that it can be run against the Firebase emulator.
import { type Database, onChildAdded, onValue, orderByChild, query, ref, startAt } from "firebase/database";

const SESSION_REPEAT_MS = 60_000;
/** How far before connecting a trigger may have been sent and still be recorded. */
const BACKLOG_MS = 5_000;

export interface StudyHandlers {
  onTrigger(label: string): void;
  onSession(sessionId: string): void;
  onError(message: string): void;
}

/** "|" separates the fields of a label. */
const field = (value: unknown) => String(value ?? "").replaceAll("|", "_");

/**
 * Labels are study|<type>|<detail>|<eventId>|<sentMs>, with sentMs on this machine's clock, and
 * study-session|<sessionId>|<uid> at the start and then every minute. Returns a function that stops.
 */
export function listenToStudy(db: Database, uid: string, handlers: StudyHandlers): () => void {
  let offsetMs = 0;
  let sessionId: string | null = null;
  const stops: (() => void)[] = [];
  const failed = (error: Error) => handlers.onError(error.message);
  const announce = () => {
    if (sessionId) handlers.onTrigger(`study-session|${field(sessionId)}|${field(uid)}`);
  };

  const listen = () => {
    const since = Date.now() + offsetMs - BACKLOG_MS;
    stops.push(
      onValue(ref(db, `triggers/${uid}/session`), (snap) => {
        const next = snap.val()?.sessionId;
        if (typeof next !== "string" || next === sessionId) return;
        sessionId = next;
        handlers.onSession(next);
        announce();
      }, failed),
      onChildAdded(query(ref(db, `triggers/${uid}/events`), orderByChild("sentAt"), startAt(since)), (snap) => {
        const t = snap.val();
        handlers.onTrigger(
          `study|${field(t.type)}|${field(t.detail)}|${field(t.eventId)}|${Math.round(t.sentAt - offsetMs)}`,
        );
      }, failed),
    );
    const timer = setInterval(announce, SESSION_REPEAT_MS);
    stops.push(() => clearInterval(timer));
  };

  stops.push(onValue(ref(db, ".info/serverTimeOffset"), (snap) => (offsetMs = snap.val() ?? 0)));
  // The offset reads 0 until the first connection, so wait for that before asking for "recent" triggers.
  let listening = false;
  stops.push(
    onValue(ref(db, ".info/connected"), (snap) => {
      if (snap.val() !== true || listening) return;
      listening = true;
      // A tick later, so that the offset from the same handshake has arrived.
      const later = setTimeout(listen, 100);
      stops.push(() => clearTimeout(later));
    }),
  );

  return () => stops.splice(0).forEach((stop) => stop());
}

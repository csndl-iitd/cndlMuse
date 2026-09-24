import { useState } from "react";
import { adminAuth } from "./adminAuth";
import { BroadcastTriggerBar } from "./BroadcastTriggerBar";
import { ExportDashboard } from "./ExportDashboard";
import { SessionsRoster } from "./SessionsRoster";

type Tab = "live" | "export";

export function AdminDashboard() {
  const [tab, setTab] = useState<Tab>("live");

  return (
    <div className="admin-dashboard">
      <header className="admin-header">
        <h1>CndlMuse — Admin</h1>
        <div className="button-row">
          <button className={tab === "live" ? "primary" : undefined} onClick={() => setTab("live")}>
            Live Sessions
          </button>
          <button className={tab === "export" ? "primary" : undefined} onClick={() => setTab("export")}>
            Export &amp; Manage
          </button>
          <button onClick={() => void adminAuth.signOut()}>Log out</button>
        </div>
      </header>
      <main className="admin-main">
        {tab === "live" && (
          <>
            <BroadcastTriggerBar />
            <SessionsRoster />
          </>
        )}
        {tab === "export" ? <ExportDashboard /> : null}
      </main>
    </div>
  );
}

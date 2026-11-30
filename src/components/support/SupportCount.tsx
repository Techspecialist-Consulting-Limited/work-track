"use client";

import { useEffect, useState } from "react";
import { supportFetch, SUPPORT_CHANGED } from "./client";

/** Unread requests, beside Help & Support in the administration menu. */
export function SupportCount() {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const reply = await supportFetch("/api/complaints?summary=1&view=inbox");
      if (reply.ok) setUnread(reply.unread ?? 0);
    };
    const first = window.setTimeout(() => void check(), 0);
    const timer = window.setInterval(() => void check(), 60_000);
    window.addEventListener(SUPPORT_CHANGED, check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener(SUPPORT_CHANGED, check);
      window.removeEventListener("focus", check);
    };
  }, []);
  if (!unread) return null;
  return (
    <span className="wa-count">
      {unread}
      <span className="wa-sr"> unread</span>
    </span>
  );
}

import { useCallback, useState } from "react";

/** Sidebar open or closed and the chat's width, remembered on this device. */
export function usePanelSizes() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("crew.sidebarCollapsed.v1") === "1";
    } catch {
      return false;
    }
  });

  const [chatWidth, setChatWidth] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem("crew.chatWidth.v1"));
      if (Number.isFinite(raw) && raw >= 180 && raw <= 560) return raw;
      return typeof window !== "undefined" && window.innerWidth >= 1200
        ? 460
        : 300;
    } catch {
      return 300;
    }
  });
  const handleChatWidthChange = useCallback((w: number) => {
    setChatWidth(w);
  }, []);
  const handleChatWidthCommit = useCallback((w: number) => {
    setChatWidth(w);
    try {
      localStorage.setItem("crew.chatWidth.v1", String(w));
    } catch {
      // Persistence is best-effort.
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("crew.sidebarCollapsed.v1", next ? "1" : "0");
      } catch {
        // Persistence is best-effort.
      }
      return next;
    });
  }, []);

  return {
    sidebarCollapsed,
    toggleSidebar,
    chatWidth,
    handleChatWidthChange,
    handleChatWidthCommit,
  };
}

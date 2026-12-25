import { useCallback, useState } from "react";

/** Sidebar open or closed, remembered on this device. */
export function useSidebarCollapsed() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("crew.sidebarCollapsed.v1") === "1";
    } catch {
      return false;
    }
  });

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
  };
}

// What the server in front of the UI allows: GET /webui/config.
//
// deploy/serve.py (the CLI-node server) answers {"readOnly": true|false}: read-only unless
// the operator started it with WRITE=1, and in read-only mode it refuses every write to the
// node with 403 {"error":"read_only"}. The UI only mirrors that: it disables the controls and
// says why. The server is the boundary, not this file.
//
// Servers that don't know the endpoint (the DAppNode nginx build, serve.py before 0.1.3)
// answer 404 or fall back to index.html. That means "no read-only mode here", so writable.

import { useEffect, useState } from "react";

import type { WriteMode } from "./capabilities";

export const WEBUI_CONFIG_PATH = "/webui/config";

/** Resolve the write mode from the server. Never throws. */
export async function loadWriteMode(fetchImpl: typeof fetch = fetch): Promise<"on" | "off"> {
  try {
    const res = await fetchImpl(WEBUI_CONFIG_PATH, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return "on";
    const body: unknown = JSON.parse(await res.text());
    if (body && typeof body === "object" && "readOnly" in body) {
      const ro = (body as { readOnly: unknown }).readOnly;
      if (ro === true) return "off";
      if (ro === false) return "on";
    }
    return "on";
  } catch {
    // Network error or a non-JSON body (SPA fallback to index.html): endpoint absent.
    return "on";
  }
}

/** "pending" until the server answers, then "on" or "off". */
export function useWriteMode(fetchImpl?: typeof fetch): WriteMode {
  const [mode, setMode] = useState<WriteMode>("pending");
  useEffect(() => {
    let alive = true;
    void loadWriteMode(fetchImpl).then((m) => {
      if (alive) setMode(m);
    });
    return () => {
      alive = false;
    };
  }, [fetchImpl]);
  return mode;
}

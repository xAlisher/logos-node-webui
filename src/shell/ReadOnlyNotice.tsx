// ReadOnlyNotice — says once, right under the header (so on every tab, next to the
// header's mining button), why send / mine / claim controls are greyed out: the server
// in front of this page is read-only (deploy/serve.py without WRITE=1).
//
// Shown only when the server SAID read-only ("off"). While its answer is pending the
// controls are disabled too, but nothing is claimed, so no notice.

import { useCapabilities } from "../deploy/capabilities";

export const READ_ONLY_TEXT = "Read-only. Start the web UI with WRITE=1 to send, mine or claim.";

export function ReadOnlyNotice() {
  const caps = useCapabilities();
  if (caps.writes !== "off") return null;
  return (
    <div role="status" className="read-only-notice" data-testid="read-only-notice">
      {READ_ONLY_TEXT}
    </div>
  );
}

import { Check, Copy, Download, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { recoveryText, type RecoveryKey } from "../lib/recovery-key.ts";

const FILE_NAME = "veltrin-recovery-key.txt";

/**
 * A recovery key shown once, right after it's made: the text to save, with copy and download. Nothing
 * keeps it after this page closes, so the owner is the only place it lives.
 */
export function RecoveryKeyPanel({ recovery }: { recovery: RecoveryKey }): ReactNode {
  const text = recoveryText(recovery);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = (): void => {
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      (error: unknown) => console.warn("copy failed", error),
    );
  };

  const download = (): void => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = FILE_NAME;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="recovery-key">
      <p className="recovery-warn">
        <TriangleAlert className="i" aria-hidden="true" />
        <span>Save this now. Veltrin keeps no copy, and it isn't shown again. Anyone with it controls your account and can move what your vault holds, so keep it as safe as your passkey.</span>
      </p>
      <pre className="recovery-text" aria-label="Your recovery key">
        {text}
      </pre>
      <div className="form-actions">
        <button type="button" className="btn btn-quiet btn-sm" onClick={copy}>
          {copied ? <Check className="i" aria-hidden="true" /> : <Copy className="i" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={download}>
          <Download className="i" aria-hidden="true" />
          Download as a file
        </button>
      </div>
    </div>
  );
}

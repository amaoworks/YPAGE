"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/modal";

export type ConfirmState = {
  title: string;
  body: string;
  label: string;
  danger?: boolean;
  run: () => Promise<void>;
  onCancel?: () => void;
};

export function ConfirmDialog({
  confirm,
  onClose,
  onError,
}: {
  confirm: ConfirmState;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  function cancel() {
    if (confirming) return;
    const callback = confirm.onCancel;
    onClose();
    callback?.();
  }

  return (
    <Modal onClose={cancel} className="confirm" labelledBy="confirm-title">
      <form
        className="confirm-body"
        onSubmit={(event) => {
          event.preventDefault();
          setConfirming(true);
          void confirm
            .run()
            .then(() => onClose())
            .catch((error: unknown) => {
              onError(error instanceof Error ? error.message : "操作失败");
            })
            .finally(() => setConfirming(false));
        }}
      >
        <h2 id="confirm-title">{confirm.title}</h2>
        <p>{confirm.body}</p>
        <div className="actions">
          <button type="button" className="text-btn" onClick={cancel} disabled={confirming}>
            取消
          </button>
          <button
            type="submit"
            className={confirm.danger ? "inv-btn inv-danger" : "inv-btn"}
            disabled={confirming}
          >
            {confirming ? "处理中…" : confirm.label}
          </button>
        </div>
      </form>
    </Modal>
  );
}

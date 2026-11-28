"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function Modal({
  onClose,
  className,
  labelledBy,
  children,
}: {
  onClose: () => void;
  className?: string;
  labelledBy?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };
    const handleClose = () => onCloseRef.current();
    if (!node.open) node.showModal();
    node.addEventListener("cancel", handleCancel);
    node.addEventListener("close", handleClose);
    // Don't call dialog.close() while unmounting. Strict Mode replays this
    // effect, and that close event can dismiss the dialog that just reopened.
    return () => {
      node.removeEventListener("cancel", handleCancel);
      node.removeEventListener("close", handleClose);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={labelledBy}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      {children}
    </dialog>
  );
}

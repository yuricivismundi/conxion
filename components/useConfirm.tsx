"use client";

import { useCallback, useRef, useState } from "react";
import ConfirmationDialog from "@/components/ConfirmationDialog";

type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  /** The button that backs out ("Cancel" by default; say "Keep class" when the action itself is a cancel). */
  cancelLabel?: string;
  /** Red button (the default), for things that can't be undone. */
  danger?: boolean;
};

/**
 * Ask before something that can't be undone:
 *   const { confirm, confirmDialog } = useConfirm();
 *   if (await confirm({ title: "Remove this class?" })) removeClass();
 * and render {confirmDialog} once in the component.
 */
export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback(
    (next: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOptions(next);
      }),
    []
  );

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOptions(null);
  }, []);

  const confirmDialog = (
    <ConfirmationDialog
      open={Boolean(options)}
      title={options?.title ?? ""}
      description={options?.description}
      confirmLabel={options?.confirmLabel ?? "Delete"}
      cancelLabel={options?.cancelLabel}
      confirmVariant={options?.danger === false ? "primary" : "danger"}
      onCancel={() => finish(false)}
      onConfirm={() => finish(true)}
    />
  );

  return { confirm, confirmDialog };
}

import { useCallback } from "react";
import { toast } from "sonner";

export type ToastType = "success" | "error" | "warning" | "info";

/**
 * Delegates directly to sonner's mounted <Toaster /> so notifications always render.
 */
export function useToast() {
  const addToast = useCallback(
    (message: string, type: ToastType = "info", duration = 3500) => {
      switch (type) {
        case "success":
          return String(toast.success(message, { duration }));
        case "error":
          return String(toast.error(message, { duration }));
        case "warning":
          return String(toast.warning(message, { duration }));
        default:
          return String(toast.info(message, { duration }));
      }
    },
    []
  );

  const removeToast = useCallback((id: string) => {
    toast.dismiss(id);
  }, []);

  const success = useCallback(
    (message: string, duration?: number) => addToast(message, "success", duration),
    [addToast]
  );

  const error = useCallback(
    (message: string, duration?: number) => addToast(message, "error", duration),
    [addToast]
  );

  const warning = useCallback(
    (message: string, duration?: number) => addToast(message, "warning", duration),
    [addToast]
  );

  const info = useCallback(
    (message: string, duration?: number) => addToast(message, "info", duration),
    [addToast]
  );

  return {
    toasts: [] as const,
    addToast,
    removeToast,
    success,
    error,
    warning,
    info,
  };
}

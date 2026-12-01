"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { Check, CircleX, Info } from "lucide-react";

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

type ToastFn = (text: string, kind?: ToastKind) => void;

const ToastContext = createContext<ToastFn>(() => {});

export function useToast(): ToastFn {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const show = useCallback<ToastFn>((text, kind = "success") => {
    const id = nextId.current++;
    setItems((list) => [...list.slice(-2), { id, kind, text }]);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), kind === "error" ? 5000 : 2600);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4 action-bar mb-20 md:mb-24"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={`animate-toast-in pointer-events-auto flex max-w-sm items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium shadow-lg ${
              t.kind === "error" ? "bg-bad text-white dark:text-gray-950" : "bg-fg text-bg"
            }`}
          >
            {t.kind === "success" && <Check size={16} aria-hidden />}
            {t.kind === "error" && <CircleX size={16} aria-hidden />}
            {t.kind === "info" && <Info size={16} aria-hidden />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

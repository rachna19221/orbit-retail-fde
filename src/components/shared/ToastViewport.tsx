import { CheckCircle2, AlertCircle, Info, X, AlertTriangle } from 'lucide-react';
import { useApp } from '../../context/AppContext';

export function ToastViewport() {
  const { toasts, dismissToast } = useApp();

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => {
        const toneStyles =
          toast.tone === 'success'
            ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
            : toast.tone === 'error'
              ? 'bg-red-700 text-white border-red-800'
              : toast.tone === 'warning'
                ? 'bg-amber-700 text-white border-amber-800'
                : 'bg-white text-[#0B1F3A] border-slate-200';

        const Icon =
          toast.tone === 'success'
            ? CheckCircle2
            : toast.tone === 'error'
              ? AlertCircle
              : toast.tone === 'warning'
                ? AlertTriangle
                : Info;

        return (
          <div
            key={toast.id}
            role="status"
            className={`flex items-start gap-3 rounded-xl border p-4 shadow-lg ${toneStyles}`}
          >
            <Icon className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{toast.title}</p>
              {toast.description && (
                <p className={`mt-1 text-xs leading-5 ${toast.tone === 'info' ? 'text-slate-600' : 'text-white/85'}`}>
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className={`rounded p-1 shrink-0 ${toast.tone === 'info' ? 'text-slate-500 hover:bg-slate-100' : 'text-white/80 hover:bg-white/10'}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

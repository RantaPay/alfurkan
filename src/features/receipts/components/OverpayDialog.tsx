"use client";
import { Dialog } from "@/components/ui/dialog";
import { useReceiptForm } from "@/features/receipts/useReceiptForm";
import { formatNaira } from "@/lib/utils";
import { AlertTriangle } from "lucide-react";

type Props = { form: Pick<ReturnType<typeof useReceiptForm>, "overpayWarning" | "setOverpayWarning" | "handleSubmit"> };

/** Shown before issuing when a line pays more than is left on an item or the existing debt. */
export function OverpayDialog({ form }: Props) {
  const { overpayWarning, setOverpayWarning, handleSubmit } = form;
  if (!overpayWarning?.length) return null;
  return (
    <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs animate-in fade-in duration-150">
      <Dialog label="Payment is more than the balance" onClose={() => setOverpayWarning(null)} className="w-full max-w-lg bg-white rounded-xl shadow-lg border-2 border-amber-400 overflow-hidden">
        <div className="bg-amber-500 text-white px-6 py-4 flex items-center gap-3">
          <div className="p-2 bg-white/20 rounded-xl">
            <AlertTriangle className="h-6 w-6 text-white" />
          </div>
          <div>
            <h3 className="text-lg font-semibold tracking-tight">More than the balance</h3>
            <p className="text-xs text-amber-100 font-medium">The receipt has not been issued yet</p>
          </div>
        </div>
        <div className="p-6 space-y-4">
          <ul className="bg-amber-50/70 border border-amber-200 rounded-lg p-4 divide-y divide-amber-200/60 text-sm">
            {overpayWarning.map((line, index) => (
              <li key={`${line.name}-${index}`} className="py-2 first:pt-0 last:pb-0">
                <span className="font-bold text-slate-900">{line.name}</span>: paying <strong className="font-mono">{formatNaira(line.amount)}</strong>, but only <strong className="font-mono">{formatNaira(line.remaining)}</strong> is left.
                <span className="block text-xs text-amber-900">The extra {formatNaira(line.amount - line.remaining)} will be recorded on the receipt but does not pay anything else.</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500 font-medium">Go back to correct the amount, or issue the receipt as it is.</p>
        </div>
        <div className="bg-slate-50 px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => setOverpayWarning(null)}
            className="px-5 py-2.5 rounded-xl text-sm font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            Go back
          </button>
          <button
            type="button"
            onClick={() => {
              setOverpayWarning(null);
              handleSubmit(undefined, false, true);
            }}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 shadow-md transition-all active:translate-y-px cursor-pointer"
          >
            Issue anyway
          </button>
        </div>
      </Dialog>
    </div>
  );
}

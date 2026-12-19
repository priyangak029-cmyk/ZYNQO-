import React, { useState } from 'react';
import { Printer, FileText } from 'lucide-react';
import { formatDateTime, formatINR } from '../lib/format';
import type { Bill, Branch, Shop } from '../lib/types';
import { Modal, btnPrimaryCls, btnSecondaryCls } from './ui/Primitives';

interface ReceiptModalProps {
  open: boolean;
  bill: Bill | null;
  shop: Shop;
  branch?: Branch;
  isDuplicate?: boolean;
  onClose: () => void;
  onPrint?: (format: 'thermal' | 'a4') => void;
}

export function ReceiptModal({
  open,
  bill,
  shop,
  branch,
  isDuplicate = false,
  onClose,
  onPrint,
}: ReceiptModalProps) {
  const [format, setFormat] = useState<'thermal' | 'a4'>('thermal');

  if (!bill) return null;

  const triggerPrint = () => {
    onPrint?.(format);
    setTimeout(() => window.print(), 100);
  };

  return (
    <Modal
      open={open}
      title={`Invoice ${bill.billNumber}`}
      subtitle={
        isDuplicate
          ? `Duplicate Copy #${Math.max(1, bill.reprintCount)}`
          : 'Thermal (80mm) and A4 GST Invoice layout'
      }
      onClose={onClose}
      size={format === 'a4' ? 'lg' : 'sm'}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              onClick={() => setFormat('thermal')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                format === 'thermal'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              80mm Thermal
            </button>
            <button
              onClick={() => setFormat('a4')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                format === 'a4'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              A4 GST Invoice
            </button>
          </div>
          <button onClick={triggerPrint} className={btnPrimaryCls + ' text-xs py-1.5 px-3 min-h-[36px]'}>
            {format === 'thermal' ? <Printer className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
            Print Receipt
          </button>
        </div>

        {/* Printable area */}
        <div
          id="zynqo-print-area"
          className={`bg-white text-slate-900 border border-slate-200 rounded-lg mx-auto font-mono text-xs leading-relaxed ${
            format === 'a4' ? 'a4-invoice p-6 w-full' : 'p-4 max-w-[320px]'
          }`}
        >
          <div className="text-center border-b border-dashed border-slate-400 pb-2.5 mb-2.5">
            <div className="text-base font-bold tracking-tight font-display">{shop.name}</div>
            {branch && <div className="text-[11px]">{branch.name} ({branch.code})</div>}
            {(branch?.address || shop.address) && (
              <div className="text-[10px] text-slate-600 mt-0.5">{branch?.address || shop.address}</div>
            )}
            {(branch?.phone || shop.phone) && (
              <div className="text-[10px] text-slate-600">Ph: {branch?.phone || shop.phone}</div>
            )}
            {shop.gstin && <div className="text-[10px] font-semibold mt-0.5">GSTIN: {shop.gstin}</div>}
          </div>

          {bill.status === 'cancelled' && (
            <div className="border border-red-600 text-red-700 text-center font-bold py-1 mb-2 text-[11px] tracking-wider">
              *** CANCELLED BILL ***
            </div>
          )}
          {(isDuplicate || bill.reprintCount > 0) && (
            <div className="border border-slate-700 text-slate-800 text-center font-bold py-1 mb-2 text-[10px] tracking-wider">
              DUPLICATE COPY #{Math.max(1, bill.reprintCount)}
            </div>
          )}

          <div className="space-y-0.5 text-[11px] border-b border-dashed border-slate-400 pb-2 mb-2">
            <div className="flex justify-between">
              <span>Bill No:</span>
              <span className="font-semibold">{bill.billNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>Date:</span>
              <span>{formatDateTime(bill.createdAt)}</span>
            </div>
            <div className="flex justify-between">
              <span>Cashier:</span>
              <span>{bill.cashierName || 'Staff'}</span>
            </div>
            <div className="flex justify-between">
              <span>Customer:</span>
              <span>{bill.customerName || 'Walk-in'}</span>
            </div>
          </div>

          <table className="w-full text-[11px] border-b border-dashed border-slate-400 pb-2 mb-2">
            <thead>
              <tr className="border-b border-slate-300 text-left">
                <th className="py-1">Item</th>
                <th className="py-1 text-right">Qty</th>
                <th className="py-1 text-right">Rate</th>
                <th className="py-1 text-right">Amt</th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((it, idx) => (
                <tr key={idx} className="align-top">
                  <td className="py-1 pr-1">
                    <div>{it.name}</div>
                    <div className="text-[9px] text-slate-500">
                      Batch: {it.batchNumber} · GST {it.gstRate}%
                      {it.returnedQty > 0 ? ` · Ret: ${it.returnedQty}` : ''}
                    </div>
                  </td>
                  <td className="py-1 text-right tabular-nums whitespace-nowrap">
                    {it.qty} {it.unit}
                  </td>
                  <td className="py-1 text-right tabular-nums whitespace-nowrap">
                    {formatINR(it.unitPrice, false)}
                  </td>
                  <td className="py-1 text-right tabular-nums whitespace-nowrap font-semibold">
                    {formatINR(it.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1 text-[11px] border-b border-dashed border-slate-400 pb-2 mb-2 tabular-nums">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatINR(bill.subtotal)}</span>
            </div>
            {bill.discountAmount > 0 && (
              <div className="flex justify-between">
                <span>Discount</span>
                <span>-{formatINR(bill.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>GST Tax</span>
              <span>{formatINR(bill.taxAmount)}</span>
            </div>
            <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-300">
              <span>TOTAL</span>
              <span>{formatINR(bill.totalAmount)}</span>
            </div>
          </div>

          <div className="space-y-0.5 text-[11px] border-b border-dashed border-slate-400 pb-2 mb-2">
            {(bill.payments ?? []).map((p, idx) => (
              <div key={idx} className="flex justify-between uppercase">
                <span>{p.method}{p.ref ? ` (${p.ref})` : ''}</span>
                <span className="tabular-nums">{formatINR(p.amount)}</span>
              </div>
            ))}
            {bill.creditDue > 0 && (
              <div className="flex justify-between font-semibold text-red-700">
                <span>Credit Due</span>
                <span className="tabular-nums">{formatINR(bill.creditDue)}</span>
              </div>
            )}
          </div>

          {bill.status === 'cancelled' && bill.cancelReason && (
            <div className="text-[10px] text-red-700 pb-2 border-b border-dashed border-slate-400 mb-2">
              Cancelled by {bill.cancelledByName || 'Authorized user'}: {bill.cancelReason}
            </div>
          )}

          <div className="text-center text-[10px] text-slate-600 pt-1">
            <div>{shop.receiptFooter || 'Thank you for shopping with us!'}</div>
            <div className="mt-1">Powered by ZYNQO</div>
          </div>
        </div>

        <div className="flex justify-end no-print">
          <button onClick={onClose} className={btnSecondaryCls}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

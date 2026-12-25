import { formatCurrency, formatShortDate } from '../../domain/metrics';
import type { OrderDetailsSnapshot, RefundStatus } from '../../types/models';
import { RefundStatusLabel } from './StatusText';

interface OrderSummaryPanelProps {
  orderId: string;
  orderDetails: OrderDetailsSnapshot | null;
  showRefund: boolean;
  refundStatusOverride?: RefundStatus | null;
}

export function OrderSummaryPanel({
  orderId,
  orderDetails,
  showRefund,
  refundStatusOverride,
}: OrderSummaryPanelProps) {
  if (!orderDetails || orderId === 'Not Applicable') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-[#0B1F3A]">Order Reference</h3>
        <p className="mt-2 text-sm text-slate-600">Not Applicable for this ticket category.</p>
      </div>
    );
  }

  const effectiveRefundStatus = refundStatusOverride ?? orderDetails.refund?.status ?? null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-3">
        <h3 className="text-sm font-semibold text-[#0B1F3A]">Order Details</h3>
        <span className="font-mono text-xs font-medium text-[#2563EB] tabular-nums">
          {orderDetails.orderId}
        </span>
      </div>

      <dl className="mt-4 space-y-3 text-sm">
        <div className="flex items-start justify-between gap-4">
          <dt className="text-slate-500">Items</dt>
          <dd className="text-right font-medium text-[#0B1F3A]">{orderDetails.itemsSummary}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Order Total</dt>
          <dd className="font-mono font-medium text-[#0B1F3A] tabular-nums">
            {formatCurrency(orderDetails.totalAmount, orderDetails.currency)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Order Date</dt>
          <dd className="text-[#0B1F3A] tabular-nums">{formatShortDate(orderDetails.orderDate)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Delivery Status</dt>
          <dd className="font-medium text-[#0B1F3A]">{orderDetails.deliveryStatus}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Payment</dt>
          <dd className="text-[#0B1F3A]">{orderDetails.paymentStatus}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Destination</dt>
          <dd className="text-[#0B1F3A]">{orderDetails.shippingCity}</dd>
        </div>
        {orderDetails.trackingNumber && (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-slate-500">Tracking</dt>
            <dd className="font-mono text-xs text-slate-700 tabular-nums">{orderDetails.trackingNumber}</dd>
          </div>
        )}
      </dl>

      {showRefund && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-slate-700">Refund Status (Read-only)</span>
            <RefundStatusLabel status={effectiveRefundStatus} />
          </div>
          {orderDetails.refund ? (
            <dl className="mt-3 space-y-2 text-xs text-slate-600">
              <div className="flex items-center justify-between gap-3">
                <dt>Refund ID</dt>
                <dd className="font-mono text-[#0B1F3A]">{orderDetails.refund.id}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt>Amount</dt>
                <dd className="font-mono font-medium text-[#0B1F3A] tabular-nums">
                  {formatCurrency(orderDetails.refund.amount, orderDetails.currency)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt>Method</dt>
                <dd className="text-[#0B1F3A]">{orderDetails.refund.method}</dd>
              </div>
              {orderDetails.refund.expectedBy && (
                <div className="flex items-center justify-between gap-3">
                  <dt>Expected By</dt>
                  <dd className="text-[#0B1F3A] tabular-nums">
                    {formatShortDate(orderDetails.refund.expectedBy)}
                  </dd>
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <dt className="shrink-0">Reason</dt>
                <dd className="text-right text-[#0B1F3A]">{orderDetails.refund.reason}</dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              No refund record is currently attached to this order.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function OrderDetailsCard({
  orderId,
  orderDetails,
}: {
  orderId: string;
  orderDetails: OrderDetailsSnapshot | null;
}) {
  if (!orderDetails || orderId === 'Not Applicable') {
    return (
      <section aria-labelledby="order-details-heading" className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 id="order-details-heading" className="text-sm font-semibold text-[#0B1F3A]">
          Order Details
        </h2>
        <p className="mt-2 text-xs text-slate-600">Not Applicable for this ticket category.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="order-details-heading" className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 id="order-details-heading" className="text-sm font-semibold text-[#0B1F3A]">
          Order Details
        </h2>
        <span className="font-mono text-xs font-medium text-[#2563EB] tabular-nums">
          {orderDetails.orderId}
        </span>
      </div>

      <dl className="mt-3.5 space-y-2.5 text-xs">
        <div className="flex items-start justify-between gap-4">
          <dt className="text-slate-500">Items</dt>
          <dd className="text-right font-medium text-[#0B1F3A]">{orderDetails.itemsSummary}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Order Total</dt>
          <dd className="font-mono font-medium text-[#0B1F3A] tabular-nums">
            {formatCurrency(orderDetails.totalAmount, orderDetails.currency)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Order Date</dt>
          <dd className="text-[#0B1F3A] tabular-nums">{formatShortDate(orderDetails.orderDate)}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Delivery Status</dt>
          <dd className="font-medium text-[#0B1F3A]">{orderDetails.deliveryStatus}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Payment</dt>
          <dd className="text-[#0B1F3A]">{orderDetails.paymentStatus}</dd>
        </div>
        <div className="flex items-center justify-between gap-4">
          <dt className="text-slate-500">Destination</dt>
          <dd className="text-[#0B1F3A]">{orderDetails.shippingCity}</dd>
        </div>
        {orderDetails.trackingNumber && (
          <div className="flex items-center justify-between gap-4">
            <dt className="text-slate-500">Tracking</dt>
            <dd className="font-mono text-slate-700 tabular-nums">{orderDetails.trackingNumber}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export function RefundDetailsCard({
  orderDetails,
  refundStatusOverride,
}: {
  orderDetails: OrderDetailsSnapshot | null;
  refundStatusOverride?: RefundStatus | null;
}) {
  const effectiveRefundStatus = refundStatusOverride ?? orderDetails?.refund?.status ?? null;
  const currency = orderDetails?.currency ?? 'USD';

  return (
    <section aria-labelledby="refund-details-heading" className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 id="refund-details-heading" className="text-sm font-semibold text-[#0B1F3A]">
          Refund Details
        </h2>
        <RefundStatusLabel status={effectiveRefundStatus} />
      </div>

      {orderDetails?.refund ? (
        <dl className="mt-3.5 space-y-2.5 text-xs text-slate-600">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Refund ID</dt>
            <dd className="font-mono text-[#0B1F3A]">{orderDetails.refund.id}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Amount</dt>
            <dd className="font-mono font-medium text-[#0B1F3A] tabular-nums">
              {formatCurrency(orderDetails.refund.amount, currency)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Method</dt>
            <dd className="text-[#0B1F3A]">{orderDetails.refund.method}</dd>
          </div>
          {orderDetails.refund.expectedBy && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-slate-500">Expected By</dt>
              <dd className="text-[#0B1F3A] tabular-nums">
                {formatShortDate(orderDetails.refund.expectedBy)}
              </dd>
            </div>
          )}
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-slate-500">Reason</dt>
            <dd className="text-right text-[#0B1F3A]">{orderDetails.refund.reason}</dd>
          </div>
        </dl>
      ) : (
        <p className="mt-3 text-xs text-slate-500">
          No refund record is currently attached to this order.
        </p>
      )}
    </section>
  );
}


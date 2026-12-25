import {
  Package,
  Truck,
  KeyRound,
  CreditCard,
  RotateCcw,
  Ban,
  ArrowLeftRight,
  Wrench,
  HelpCircle,
} from 'lucide-react';
import type { TicketCategory } from '../../types/models';

export function CategoryIcon({
  category,
  className = 'h-5 w-5',
}: {
  category: TicketCategory;
  className?: string;
}) {
  switch (category) {
    case 'Order Issues':
      return <Package className={className} aria-hidden="true" />;
    case 'Delivery Issues':
      return <Truck className={className} aria-hidden="true" />;
    case 'Login Issues':
      return <KeyRound className={className} aria-hidden="true" />;
    case 'Payment Issues':
      return <CreditCard className={className} aria-hidden="true" />;
    case 'Refund Status':
      return <RotateCcw className={className} aria-hidden="true" />;
    case 'Cancellation':
      return <Ban className={className} aria-hidden="true" />;
    case 'Return and Replacement':
      return <ArrowLeftRight className={className} aria-hidden="true" />;
    case 'Product Issues':
      return <Wrench className={className} aria-hidden="true" />;
    default:
      return <HelpCircle className={className} aria-hidden="true" />;
  }
}

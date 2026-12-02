import { Suspense } from 'react';
import QuotationRequestsView from '@/components/QuotationRequestsView';

// Partner Quotation Requests — its own page again (it was briefly a tab on
// /quotation). The sidebar entry, notification links (?highlight=) and any
// bookmark land here directly. Access is the same as before: the API
// (/api/quotation-requests) decides what each viewer may see.
export default function QuotationRequestsPage() {
  return (
    <Suspense fallback={null}>
      <QuotationRequestsView />
    </Suspense>
  );
}

import { Suspense } from 'react';
import PublishingDashboard from '../../../components/PublishingDashboard';
import LeasingSpecialCard from '../../../components/LeasingSpecialCard';

export const metadata = { title: 'Publishing — Appreciate Dashboard' };

export default function PublishingPage() {
  return (
    <Suspense fallback={null}>
      {/* Current leasing special — drives the website promo banner. */}
      <div className="px-4 md:px-6 pt-4 md:pt-6">
        <LeasingSpecialCard />
      </div>
      <PublishingDashboard />
    </Suspense>
  );
}

import { Suspense } from 'react';
import LeadLifecycleCalendar from '../../../components/LeadLifecycleCalendar';

export const metadata = {
  title: 'Lead Lifecycle — Appreciate Dashboard',
  description: 'Every inbound call on a weekly calendar, scored by response time',
};

export default function LeadLifecyclePage() {
  return (
    <Suspense fallback={null}>
      <LeadLifecycleCalendar />
    </Suspense>
  );
}

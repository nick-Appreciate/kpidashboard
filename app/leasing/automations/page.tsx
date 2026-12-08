import { redirect } from 'next/navigation';

// Leasing Automations was retired (AppFolio runs lead automations again);
// old links and Slack alerts land on Lead Lifecycle.
export default function LeasingAutomationsRedirect() {
  redirect('/leasing/lifecycle');
}

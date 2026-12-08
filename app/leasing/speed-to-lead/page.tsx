import { redirect } from 'next/navigation';

// Old name for what is now Lead Lifecycle; keep bookmarks working.
export default function SpeedToLeadRedirect() {
  redirect('/leasing/lifecycle');
}

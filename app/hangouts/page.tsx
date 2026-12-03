import HangoutsLobbyView from '@/components/hangouts/HangoutsLobbyView';

// Server entry so the lobby (and its h1) can paint in the RSC HTML. The
// view itself stays a client component for auth + room list.
export default function HangoutsPage() {
  return <HangoutsLobbyView />;
}

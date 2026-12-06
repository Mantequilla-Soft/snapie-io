import HangoutsLobbyView from '@/components/hangouts/HangoutsLobbyView';

// The lobby view is a client component and the server has no user, so it
// always takes the guest branch. RoomLobby's own title is inside that
// client tree. This heading is a server element, so it is in the first HTML
// even when that tree bails out of SSR.
export default function HangoutsPage() {
  return (
    <div data-hh-theme="dark">
      <h1
        className="hh-lobby__title"
        style={{ margin: '1rem 1rem 0', fontSize: '1.5rem', fontWeight: 700, color: '#fff' }}
      >
        OpenPods Rooms
      </h1>
      <div className="hh-lobby-body">
        <HangoutsLobbyView />
      </div>
    </div>
  );
}

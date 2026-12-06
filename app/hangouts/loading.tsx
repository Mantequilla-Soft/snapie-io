/** Match RoomLobby's LCP heading while the client lobby mounts. */
export default function HangoutsLoading() {
  return (
    <div data-hh-theme="dark" className="hh-lobby" style={{ padding: '1rem' }}>
      <h1 className="hh-lobby__title" style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: '#fff' }}>
        OpenPods Rooms
      </h1>
    </div>
  );
}

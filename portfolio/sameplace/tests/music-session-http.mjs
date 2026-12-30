// Test-only synthetic HTTP port; never imported by the production application.
export class RoomRequestError extends Error {}
export const roomRequest=(path,body,signal)=>window.sessionFixture.request(path,body,signal);

// The guide: the canvas a new user finds on the first launch, whose cards show what they speak of. It is a document like
// any other, to be changed and deleted; it is known by its id, whatever it is called. What it says is on the server
// (src/server/guide).
export const GUIDE_ID = 'ws_guide';
export const isGuide = (workspaceId: string): boolean => workspaceId === GUIDE_ID;

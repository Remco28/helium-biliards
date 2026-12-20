/**
 * Serverless P2P transport over public Nostr relays + WebRTC data channels via Trystero (`D-008`).
 * Zero backend required — works natively on static GitHub Pages.
 */

import { joinRoom } from 'trystero';
import {
  readCuePlacement,
  readShotMessage,
  readSync,
  type CuePlacement,
  type ShotMessage,
  type Sync,
} from './protocol';

// Bump suffix when message shapes change so old and new builds never collide.
const APP_ID = 'helium-biliards/online-v1';
const MAX_USERS = 6; // 2 active players + up to 4 spectators

export interface OnlineHandlers {
  onSync: (sync: Sync, from: string) => void;
  onShot: (shot: ShotMessage, from: string) => void;
  onPlace: (placement: CuePlacement, from: string) => void;
  onJoin: (userId: string, peerId: string) => void;
  onMembers: (members: string[]) => void;
  onProblem: (message: string) => void;
}

export interface OnlineTable {
  code: string;
  self: string;
  members: () => string[];
  sendSync: (sync: Sync, peerId?: string) => void;
  sendShot: (shot: ShotMessage) => void;
  sendPlace: (placement: CuePlacement) => void;
  leave: () => Promise<void>;
}

export async function openTable(code: string, handlers: OnlineHandlers): Promise<OnlineTable> {
  const room = joinRoom({ appId: APP_ID, password: code, maxUsers: MAX_USERS }, code);
  const { userId: self } = await room.getSelf();
  const sync = room.makeAction<Sync>('sync');
  const shot = room.makeAction<ShotMessage>('shot');
  const place = room.makeAction<CuePlacement>('place');

  const members: string[] = [];
  const changed = () => handlers.onMembers([...members]);
  const known = (from: string) => {
    if (from === self) return false;
    if (!members.includes(from)) {
      members.push(from);
      changed();
    }
    return true;
  };

  sync.onMessage((data, { userId }) => {
    const v = readSync(data);
    if (v && known(userId)) handlers.onSync(v, userId);
  });
  shot.onMessage((data, { userId }) => {
    const v = readShotMessage(data);
    if (v && known(userId)) handlers.onShot(v, userId);
  });
  place.onMessage((data, { userId }) => {
    const v = readCuePlacement(data);
    if (v && known(userId)) handlers.onPlace(v, userId);
  });

  room.onUserJoin(({ userId, peerId }) => {
    if (userId === self) {
      handlers.onProblem('This table is also open in another tab of this browser.');
      return;
    }
    if (!members.includes(userId)) members.push(userId);
    changed();
    handlers.onJoin(userId, peerId);
  });
  room.onUserLeave(({ userId }) => {
    const at = members.indexOf(userId);
    if (at >= 0) members.splice(at, 1);
    changed();
  });
  room.onError((error) => {
    if (error.code === 'room-full') handlers.onProblem('This table is full.');
    else if (error.code === 'relay-failed')
      handlers.onProblem('Could not reach matchmaking relays. Check your connection.');
    else if (error.code === 'peer-connect-failed')
      handlers.onProblem('Could not connect directly to the other player. Try another network.');
  });

  return {
    code,
    self,
    members: () => [...members],
    sendSync: (data, peerId) => {
      void sync.send(data, peerId ? { target: peerId } : undefined);
    },
    sendShot: (data) => {
      void shot.send(data);
    },
    sendPlace: (data) => {
      void place.send(data);
    },
    leave: () => room.leave(),
  };
}

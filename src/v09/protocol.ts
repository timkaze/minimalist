// v0.9（試作）のオンライン対戦：ブラウザ ⇔ サーバー（Durable Object「V09Room」）のメッセージ

import type { Action, State } from './engine';

export interface SeatInfo { name: string; isBot: boolean; botType?: string; connected: boolean }

export interface RoomInfo {
  code: string;
  seats: SeatInfo[];
  /** 自分の席（観戦者は -1） */
  you: number;
  isHost: boolean;
  started: boolean;
}

export type ClientMsg =
  | { t: 'join'; name: string; token: string }
  | { t: 'rename'; name: string }
  | { t: 'addBot' }
  | { t: 'removeSeat'; seat: number }
  | { t: 'start' }
  | { t: 'restart' }
  /** 終了後に待合室へ戻る */
  | { t: 'toLobby' }
  | { t: 'action'; action: Action };

export type ServerMsg =
  | { t: 'room'; room: RoomInfo; state: State | null }
  | { t: 'error'; message: string };

export const MAX_SEATS = 6;

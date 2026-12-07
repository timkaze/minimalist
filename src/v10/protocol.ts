// v0.10案（宣言版・試作）のオンライン対戦：ブラウザ ⇔ サーバー（Durable Object「V10Room」）のメッセージ

import type { Action, Rules, State } from './engine';

export interface SeatInfo { name: string; isBot: boolean; botType?: string; connected: boolean }

export interface RoomInfo {
  code: string;
  seats: SeatInfo[];
  /** 自分の席（観戦者は -1） */
  you: number;
  isHost: boolean;
  started: boolean;
}

/** 開始のときに選べるルール（「仕切り直し」と「壁」のあり・なし） */
export type RoomRules = Pick<Rules, 'regroup' | 'walls'>;

export type ClientMsg =
  | { t: 'join'; name: string; token: string }
  | { t: 'rename'; name: string }
  | { t: 'addBot' }
  | { t: 'removeSeat'; seat: number }
  | { t: 'start'; rules?: Partial<RoomRules> }
  | { t: 'restart'; rules?: Partial<RoomRules> }
  /** 終了後に待合室へ戻る */
  | { t: 'toLobby' }
  | { t: 'action'; action: Action };

export type ServerMsg =
  | { t: 'room'; room: RoomInfo; state: State | null }
  | { t: 'error'; message: string };

export const MAX_SEATS = 6;
/** 部屋の WebSocket の道 */
export const roomPath = (code: string) => `/api/v10/${code}/ws`;

// v0.10案（宣言版・試作）の部屋．1部屋 = 1つの Durable Object．ゲームの正しい状態はここだけが持つ．
// 各プレイヤーには，袋の並びと乱数の種を隠した状態を送る

import { DurableObject } from 'cloudflare:workers';
import { randomSeed } from '../src/engine/rng';
import { RuleError, State, applyAction, newGame } from '../src/v10/engine';
import { BOT_LABELS, DEFAULT_BOT, chooseAction } from '../src/v10/bot';
import { ClientMsg, MAX_SEATS, RoomInfo, ServerMsg } from '../src/v10/protocol';
import type { Env } from './index';

interface Seat { name: string; token?: string; isBot: boolean; botType?: string }
interface RoomData { code: string; hostToken?: string; seats: Seat[]; game: State | null }
interface Attachment { token: string }

const BOT_DELAY_MS = 450;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** 見せてよい状態：袋は種類順，乱数の種は0 */
export function publicState(s: State): State {
  const v: State = structuredClone(s);
  v.rng = 0;
  for (const p of v.players) p.bag = p.bag.map(c => ({ ...c, id: 0 })).sort((a, b) => a.kind.localeCompare(b.kind));
  return v;
}

export class V10Room extends DurableObject<Env> {
  private data: RoomData | null = null;
  private runningBots = false;

  private async load(): Promise<RoomData> {
    if (!this.data) this.data = (await this.ctx.storage.get<RoomData>('room')) ?? { code: '', seats: [], game: null };
    return this.data;
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put('room', this.data);
  }

  async fetch(request: Request): Promise<Response> {
    const data = await this.load();
    if (!data.code) {
      data.code = new URL(request.url).pathname.split('/')[3].toUpperCase();
      await this.save();
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const data = await this.load();
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: 'error', message: '不正なメッセージ' });
    }
    const token = (ws.deserializeAttachment() as Attachment | null)?.token;
    const seat = token ? data.seats.findIndex(s => s.token === token) : -1;
    const isHost = !!token && token === data.hostToken;

    try {
      switch (msg.t) {
        case 'join': {
          if (!msg.token || msg.token.length > 64) throw new RuleError('不正なトークン');
          ws.serializeAttachment({ token: msg.token } satisfies Attachment);
          const existing = data.seats.find(s => s.token === msg.token);
          const name = uniqueName(data.seats, msg.name, existing);
          if (existing) {
            existing.name = name;
            if (data.game) data.game.players[data.seats.indexOf(existing)].name = name;
          } else if (!data.game && data.seats.length < MAX_SEATS) {
            data.seats.push({ name, token: msg.token, isBot: false });
          }
          // 満席・開始後に来た人は観戦者
          if (!data.hostToken) data.hostToken = msg.token;
          break;
        }
        case 'rename': {
          if (seat < 0) throw new RuleError('席がないので名前は変えられません');
          const name = uniqueName(data.seats, msg.name, data.seats[seat]);
          data.seats[seat].name = name;
          if (data.game) data.game.players[seat].name = name;
          break;
        }
        case 'addBot': {
          if (!isHost) throw new RuleError('ボットを追加できるのはホストだけです');
          if (data.game) throw new RuleError('ゲーム中は変更できません');
          if (data.seats.length >= MAX_SEATS) throw new RuleError('満席です');
          const n = data.seats.filter(s => s.isBot).length + 1;
          data.seats.push({ name: `${BOT_LABELS[DEFAULT_BOT]}${n}`, isBot: true, botType: DEFAULT_BOT });
          break;
        }
        case 'removeSeat': {
          if (!isHost) throw new RuleError('席を外せるのはホストだけです');
          if (data.game) throw new RuleError('ゲーム中は変更できません');
          const s = data.seats[msg.seat];
          if (!s || s.token === data.hostToken) throw new RuleError('その席は外せません');
          data.seats.splice(msg.seat, 1);
          break;
        }
        case 'start':
        case 'restart': {
          if (!isHost) throw new RuleError('開始できるのはホストだけです');
          if (msg.t === 'start' && data.game) throw new RuleError('すでに始まっています');
          if (data.seats.length < 2) throw new RuleError('2人以上（ボット含む）必要です');
          // 選べるルールは「仕切り直し」（省いたら，あり）と「壁」（省いたら，なし）だけ
          data.game = newGame(data.seats.map(s => ({ name: s.name, isBot: s.isBot, botType: s.botType })), randomSeed(), { regroup: msg.rules?.regroup !== false, walls: msg.rules?.walls === true });
          break;
        }
        case 'toLobby': {
          if (!isHost) throw new RuleError('待合室へ戻せるのはホストだけです');
          if (data.game && data.game.phase !== 'over') throw new RuleError('ゲーム中は戻れません');
          data.game = null;
          break;
        }
        case 'action': {
          if (!data.game) throw new RuleError('ゲームが始まっていません');
          if (seat < 0) throw new RuleError('観戦中です');
          applyAction(data.game, seat, msg.action);
          break;
        }
        default:
          throw new RuleError('不明なメッセージ');
      }
    } catch (e) {
      if (e instanceof RuleError) return this.send(ws, { t: 'error', message: e.message });
      throw e;
    }
    await this.save();
    this.broadcast();
    void this.runBots();
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try { ws.close(code, reason); } catch { /* すでに閉じている */ }
    await this.load();
    this.broadcast(ws);
  }

  /** ボットの手番を1動作ずつ進め，そのたびに全員へ送る */
  private async runBots(): Promise<void> {
    if (this.runningBots) return;
    this.runningBots = true;
    try {
      const data = await this.load();
      let guard = 0;
      while (data.game && data.game.phase === 'play' && data.game.players[data.game.current].isBot && guard++ < 4000) {
        await sleep(BOT_DELAY_MS);
        const g = data.game;
        applyAction(g, g.current, chooseAction(g));
        await this.save();
        this.broadcast();
      }
    } finally {
      this.runningBots = false;
    }
  }

  private connectedTokens(closing?: WebSocket): Set<string> {
    const set = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.token) set.add(a.token);
    }
    return set;
  }

  private broadcast(closing?: WebSocket): void {
    const data = this.data;
    if (!data) return;
    const connected = this.connectedTokens(closing);
    const state = data.game ? publicState(data.game) : null;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing) continue;
      const token = (ws.deserializeAttachment() as Attachment | null)?.token;
      if (!token) continue;
      const room: RoomInfo = {
        code: data.code,
        you: data.seats.findIndex(s => s.token === token),
        isHost: token === data.hostToken,
        started: !!data.game,
        seats: data.seats.map(s => ({ name: s.name, isBot: s.isBot, botType: s.botType, connected: s.isBot || (!!s.token && connected.has(s.token)) })),
      };
      this.send(ws, { t: 'room', room, state });
    }
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* 切断済み */ }
  }
}

/** 名前を整える：空なら「プレイヤーn」，ほかの席と同じなら番号をつける */
function uniqueName(seats: Seat[], raw: unknown, self?: Seat): string {
  const base = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim().slice(0, 12);
  const taken = new Set(seats.filter(s => s !== self).map(s => s.name));
  const custom = base && base !== 'プレイヤー';
  if (custom && !taken.has(base)) return base;
  const stem = custom ? base : 'プレイヤー';
  for (let i = custom ? 2 : 1; ; i++) if (!taken.has(`${stem}${i}`)) return `${stem}${i}`;
}

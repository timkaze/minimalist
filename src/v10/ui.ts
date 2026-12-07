// オーバーレイ版 v0.10案（宣言版・試作）の画面：ローカル（ボットと）とオンライン（部屋コードで人と）
//   個人盤は両面．物欲の面（値札の黄色・太い文字）で買い，ミニマリスト宣言で裏返して，捨欲の面（余白・細い文字）で手放す
//   数字と文言は engine.ts / tiles.ts のデータから描く（暫定の数字が変わっても画面を直さなくてよいように）

import './ui.css';
import { ARROW, COLORS, COLOR_ORDER, Color, Dir, FAVS, KIND_ORDER, Kind, MARKET_TILES, STARTING_BAG, TILES, dirsText } from './tiles';
import { MAX_SEATS, RoomInfo, ServerMsg, roomPath } from './protocol';
import {
  ALL_OUT_BONUS, Action, BUY_ROW, COUNT_COL, DEFAULT_RULES, Fx, Player, Pos, REMOVE_ROW, SIZE, Side, State, Tile, allOut, applyAction, backUsable, canDraw,
  canDropStopper, canPass, canPickDiscard, favChoices, fxAt, hereFx, inBoard, isInitial, isWall, mustDraw, newGame, openDirs, ownedTiles, printedFx, removable, samePos, seatBonusOf, step,
  wallCells, wallSpot,
} from './engine';
import { BOT_LABELS, DEFAULT_BOT, chooseAction } from './bot';
import { randomSeed } from '../engine/rng';

const app = document.getElementById('app')!;
const VERSION = 'v0.10 試作';
const TITLE = `ミニマリスト ${VERSION}`;
const store = {
  get: (k: string) => { try { return localStorage.getItem(`v10.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`v10.${k}`, v); } catch { /* 保存できなくても遊べる */ } },
};

let s: State | null = null;
let me = 0;
let timer = 0;
const sel = { buy: [] as Kind[], remove: new Set<number>() };
const clearSel = () => { sel.buy = []; sel.remove.clear(); };
/** ★を選ぶ画面を開いているか */
let declaring = false;
/** 壁：パスして取り除く壁を選んでいるか */
let passing = false;
let helpOpen = false;
let localBots = 3;
/** ボットの手番を見せる速さ（?speed=4 で4倍．動作確認用） */
const BOT_SPEED = Math.max(0.25, +(new URLSearchParams(location.search).get('speed') ?? 1) || 1);
const regroupOn = () => store.get('regroup') !== 'off';
/** 壁のルール（既定はなし） */
const wallsOn = () => store.get('walls') === 'on';
/** いまの卓（始まる前は開始画面の切り替え）で壁のルールが有効か */
const wallsActive = () => (s ? s.rules.walls : wallsOn());
const localSetup = (name: string) => [{ name }, ...Array.from({ length: localBots }, (_, i) => ({ name: `${BOT_LABELS[DEFAULT_BOT]}${i + 1}`, isBot: true, botType: DEFAULT_BOT }))];
const startLocal = (name: string, walls = wallsOn()) => { s = newGame(localSetup(name), randomSeed(), { regroup: regroupOn(), walls }); clearSel(); declaring = false; passing = false; };

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// ---- オンライン ----

interface Net { ws: WebSocket | null; code: string; token: string; name: string; room: RoomInfo | null; closed: boolean }
let net: Net | null = null;
let nameDraft: string | null = null;

function token(): string {
  let t = store.get('token');
  if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('token', t); }
  return t;
}

function goOnline(code: string, name: string) {
  code = code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) return alert('部屋コードは英数字4〜8文字です');
  if (name) store.set('name', name);
  clearTimeout(timer);
  s = null;
  net = { ws: null, code, token: token(), name, room: null, closed: false };
  nameDraft = null;
  history.replaceState(null, '', `?room=${code}`);
  connect();
  render();
}

function connect() {
  const n = net;
  if (!n) return;
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${roomPath(n.code)}`);
  n.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name: n.name, token: n.token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data) as ServerMsg;
    if (m.t === 'error') { alert(m.message); return; }
    n.room = m.room;
    s = m.state;
    me = m.room.you;
    render();
  };
  ws.onclose = () => { if (net === n && !n.closed) setTimeout(connect, 1500); };
}

function send(msg: object) {
  if (net?.ws?.readyState === WebSocket.OPEN) net.ws.send(JSON.stringify(msg));
  else alert('接続中です．少し待ってからもう一度');
}

function leaveOnline() {
  if (net) { net.closed = true; net.ws?.close(); }
  net = null;
  history.replaceState(null, '', location.pathname);
}

// ---- ことば ----

const sideName = (side: Side) => (side === 'want' ? '物欲' : '捨欲');
const unitOf = (side: Side) => (side === 'want' ? '額' : '量');
const fxWord = (fx: Fx) => `${fx.kind === 'buy' ? '額' : '量'}${fx.amount}・${fx.count}枚まで`;
const hesLeft = (p: Player) => ownedTiles(p).filter(c => c.kind === 'HES').length;
/** 袋から引いたためらいを置いたら止まるか（決心・勢いが効いていなければ止まる） */
const hesStops = (p: Player) => !p.passAll && p.passLeft <= 0;
/** 壁：START の上も右も壁で，どこにも進めない */
const sealed = (p: Player) => isWall(p, { x: 1, y: 0 }) && isWall(p, { x: 0, y: 1 });
/** マスの呼び方（START から右へ・上へ何マスか） */
const cellName = (pos: Pos) => `${pos.x ? `→${pos.x}` : ''}${pos.x && pos.y ? ' ' : ''}${pos.y ? `↑${pos.y}` : ''}` || 'START';
/** その向きに進めない理由（進めるなら空） */
const blockedBy = (p: Player, from: Pos, dir: Dir) => { const n = step(from, dir); return !inBoard(n) ? '盤の端' : isWall(p, n) ? '壁' : ''; };
/** 壁：いま止まって初期タイルを排除したら，黒いタイルを置くマスの言い方 */
function wallSpotText(p: Player): string {
  const spot = wallSpot(p);
  if (samePos(spot, p.pos)) return '止まったマス';
  return `START の${spot.x ? '右' : '上'}のマス${isWall(p, spot) ? '（すでに壁．重ねる）' : ''}`;
}
/** 最後に置いたタイルが，進めずにその場に残ったときの理由の1行（動かないタイルは除く） */
function stuckNote(p: Player): string {
  const last = p.placed[p.placed.length - 1];
  if (!last || !samePos(last.pos, p.pos)) return '';
  const d = TILES[last.kind];
  if (!d.dirs.length) return '';
  const why = [...new Set(d.dirs.map(dir => blockedBy(p, last.pos, dir)).filter(Boolean))];
  if (!why.length) return '';
  return `${d.name}（${dirsText(d.dirs)}）は，${why.join('と')}に向かうので進めません．置くだけで動きませんでした`;
}
/** 持ち物を派の色ごとに数える（初期のタイルは数えない） */
function colorCounts(p: Player): Record<Color, number> {
  const n: Record<Color, number> = { gray: 0, orange: 0, blue: 0, green: 0, red: 0 };
  for (const c of ownedTiles(p)) if (TILES[c.kind].cost !== null) n[TILES[c.kind].color]++;
  return n;
}

// ---- タイルの見た目 ----

const ARW: Record<Dir, string> = {
  U: '<svg class="arw" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 21 13h-5.5v8.5h-7V13H3z"/></svg>',
  R: '<svg class="arw" viewBox="0 0 24 24" aria-hidden="true"><path d="M21.5 12 11 21v-5.5H2.5v-7H11V3z"/></svg>',
};

/** タイルに大きく書く文字．一番長い行の文字数で大きさを決める（l2〜l4） */
function bigHTML(lines: string[]): string {
  const n = Math.min(4, Math.max(2, ...lines.map(l => [...l].length)));
  return `<span class="lines l${n}">${lines.map(l => `<span>${l}</span>`).join('')}</span>`;
}

interface TileOpt { side?: 'front' | 'back'; cls?: string; attr?: string; seq?: number; count?: number; cost?: boolean; on?: boolean; style?: string }
/**
 * タイル1枚．左の帯＝派の色（上にコスト，盤の上では置いた順／下に重さ）
 * 表：矢印と，表の効果（ためらい・迷い）か裏の効果（紫の枠）．裏（脇に置いたとき）：全面が紫
 */
function tileHTML(kind: Kind, o: TileOpt = {}): string {
  const d = TILES[kind];
  const bb = wallsActive() && isInitial(kind) ? 'bb' : '';
  const common = `data-k="${kind}" ${o.attr ?? ''} ${o.style ? `style="${o.style}"` : ''}`;
  const cnt = (o.count ?? 0) > 1 ? `<span class="cnt">×${o.count}</span>` : '';
  if (d.perm) return `<div class="tile k-perm c-${d.color} ${o.cls ?? ''}" ${common}><span class="star">★</span>${bigHTML(d.face ?? [])}<span class="nm">${d.name}</span>${cnt}</div>`;
  const top = o.seq ? `<i class="seq">${o.seq}</i>` : o.cost && d.cost !== null ? `<i class="cost">${d.cost}</i>` : '<i></i>';
  const band = `<span class="band">${top}<i class="wt"><small>重</small>${d.weight}</i></span>`;
  if (o.side === 'back' && d.back) return `<div class="tile k-back c-${d.color} ${o.cls ?? ''}" ${common}>${band}<span class="body"><i class="ura">裏</i>${bigHTML(d.back.lines)}</span>${cnt}</div>`;
  const arrows = d.dirs.length ? `<span class="arrows n${d.dirs.length}">${d.dirs.map(x => ARW[x]).join('<i class="or">か</i>')}</span>` : '';
  const mid = d.face ? `<span class="fe ${kind === 'HES' ? 'stop' : ''}">${bigHTML(d.face)}</span>` : d.back ? `<span class="bk"><i class="ura">裏</i>${bigHTML(d.back.lines)}</span>` : `<span class="nm">${d.name}</span>`;
  return `<div class="tile k-front c-${d.color} ${d.face || d.back ? '' : 'plain'} ${o.on ? 'on2' : ''} ${bb} ${o.cls ?? ''}" ${common}>${band}<span class="body">${arrows}${mid}</span>${cnt}</div>`;
}

const frontText = (kind: Kind) => {
  const d = TILES[kind];
  if (!d.dirs.length) return '表：その場に置く（動かない）';
  return `表：${dirsText(d.dirs)}へ1マス進む${kind === 'HES' ? '．袋から引いて置いたら，進んだ先で必ず止まる（枚数は1になり，その手番には捨てられない）．手札から出せば止まらない' : ''}`;
};
const tileText = (kind: Kind): string => {
  const d = TILES[kind];
  if (d.perm) return d.note ?? '';
  return `${frontText(kind)}／${d.back ? `裏：${d.back.text}${d.back.purgeOnly ? '（宣言のあとだけ使える）' : ''}` : wallsActive() && isInitial(kind) ? '裏は黒：排除すると，その手番に止まったマスに残って壁になる' : '裏なし'}`;
};

/** 効果つきの説明カード（開始画面・タップで出る説明） */
function infoHTML(kind: Kind, extra = '', count = 0): string {
  const d = TILES[kind];
  const badges = [
    d.perm ? '<span class="badge">宣言のときに選ぶ</span>' : d.cost !== null ? `<span class="badge">コスト${d.cost}</span>` : '<span class="badge">初期の袋</span>',
    !d.perm ? `<span class="badge">重さ${d.weight}</span>` : '',
    d.color !== 'gray' ? `<span class="badge c-${d.color}">${COLORS[d.color].name}・${COLORS[d.color].school}</span>` : '',
  ].join('');
  return `<div class="info">${tileHTML(kind, { count, cost: true })}
    <div class="it"><b>${d.perm ? '★' : ''}${d.name}</b><div class="id">${esc(tileText(kind))}</div><div class="ib">${badges}</div>${extra}</div></div>`;
}

/** タイルを種類ごとにまとめた小さな一覧（袋・捨て山） */
function chipsHTML(tiles: Tile[]): string {
  const counts = new Map<Kind, number>();
  for (const t of tiles) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]))
    .map(([k, n]) => tileHTML(k, { count: n, cls: 'chip' })).join('') || '<span class="muted">なし</span>';
}

/** 持ち物の色の内訳（派ごとの枚数） */
function colorsHTML(p: Player): string {
  const n = colorCounts(p);
  return `<span class="colors" title="持ち物の色（買ったタイルを派ごとに数えたもの）．宣言のときに選ぶ★は1つなので，どの色を多く持っているかが効く">${COLOR_ORDER.filter(c => c !== 'gray').map(c => `<span class="cc c-${c} ${n[c] ? '' : 'zero'}"><i></i>${n[c]}</span>`).join('')}</span>`;
}

const LOGO = [...'ミニマリスト'].map((ch, i) => `<i style="font-weight:${[900, 800, 700, 500, 300, 100][i]}">${ch}</i>`).join('');
const logoHTML = (cls = '') => `<b class="logo ${cls}" aria-label="ミニマリスト">${LOGO}<span>${VERSION}</span></b>`;

function rulesHTML(): string {
  const r = s?.rules ?? { ...DEFAULT_RULES, regroup: regroupOn(), walls: wallsOn() };
  const bag = STARTING_BAG.map(([k, n]) => `${TILES[k].name}${n}`).join('・');
  const bonus = [2, 3].map(i => seatBonusOf(i, 4));
  return `<div class="rulebox">
    <p class="motto">合言葉は「ためらいを手放せ」</p>
    <ol class="rules">
      <li>物が多すぎる人が，ミニマリストを目指します．はじめの袋は${STARTING_BAG.reduce((a, x) => a + x[1], 0)}枚（${bag}）．<b>持ち物を0枚にした人の勝ち</b>です</li>
      <li>手番は左下の START から．袋からタイルを引き，<b>表</b>なら盤に置いて矢印（↑か→）へ1マス進み，<b>裏</b>なら脇に置いて効果を使います（動かない．その手番は捨てられない）．好きなところで止めます</li>
      <li>盤は両面です．<b>縦の段</b>が「どれだけ」，<b>横の列</b>が「何枚まで」．はじめは<b class="t-want">物欲の面</b>：止まった段の額まで，列の枚数まで，市場から取得します（袋に入る）</li>
      <li>自分の手番の初め（引く前）に<b>ミニマリスト宣言</b>ができます．盤を<b class="t-purge">捨欲の面</b>に裏返し，残っている★を1つ選びます．宣言のあとは取得できず，この手番に盤へ置いたタイルを，段の量（重さの合計）まで，列の枚数まで排除します．宣言の前は排除できません</li>
      <li><b>ためらい</b>は，置いて進んだ先で必ず止まります．止められると枚数は1になり，<b>そのためらいはその手番には捨てられません</b>．手放し方は4つの派（色）：
        <ul>${COLOR_ORDER.filter(c => c !== 'gray').map(c => `<li><b class="tc c-${c}">${COLORS[c].name}・${COLORS[c].school}</b>　${COLORS[c].how}</li>`).join('')}</ul></li>
      <li><b>全部出し</b>：止めたときに袋も捨て山も空（持ち物を全部並べた手番）なら，量 +${ALL_OUT_BONUS}．止められたためらいも捨てられます</li>
      <li><b>仕切り直し</b>${r.regroup ? '' : '（この卓では無し）'}：何も取得も排除もしなかった手番のあと，次の手番の初めに袋から1枚引いて手札に持ちます．手札は手番中いつでも出せて，手札から出したためらいでは止まりません</li>
      ${r.walls ? `<li><b>壁</b>（この卓ではあり）：初期のタイル（${STARTING_BAG.map(x => TILES[x[0]].name).join('・')}）は裏が黒．排除すると，黒い面にして<b>その手番に止まったマス</b>に置きます．そのマスは<b>壁</b>になり，次の手番から入れません（盤の端と同じ．壁に向かうタイルは置くだけで動かない）
        <ul><li>同じ手番に排除した初期タイルは，同じマスに重ねます（手放すで捨て山から排除した分も）．買ったタイルは壁になりません</li>
        <li>START で止まって排除したら，START の右のマスに置きます（すでに壁なら上．両方壁なら右に重ねる）</li>
        <li>自分の手番の初め（引く前）に<b>パス</b>すると，壁のタイルを1枚取り除けます．その手番はそれで終わりです</li></ul></li>` : ''}
      <li>手番の終わりに，盤・脇・手札のタイルは捨て山へ．袋が空になったら捨て山を袋に戻します</li>
      <li>だれかが片付けを終えたら，そのラウンドの終わりで終了．同じラウンドに複数いたら，排除した枚数が多い人．${r.maxRounds}ラウンド目の終わりまでにだれも終えなければ，残りの枚数が少ない人の勝ち</li>
      ${bonus.some(Boolean) ? `<li>4人で遊ぶときは，後手の初手のおまけがあります：3番手は額 +${bonus[0]}，4番手は額 +${bonus[1]}（最初の手番だけ）</li>` : ''}
    </ol></div>`;
}

const tileListHTML = () => `<div class="grid">${[...STARTING_BAG.map(x => x[0]), ...MARKET_TILES, ...FAVS].map(k => infoHTML(k, '', STARTING_BAG.find(x => x[0] === k)?.[1] ?? 0)).join('')}</div>`;

const regroupToggleHTML = (id: string) => `<label class="toggle" title="何も取得も排除もしなかった手番のあと，次の手番の初めに袋から1枚引いて手札に持つ（この試作で足した保証）．あり・なしを比べられます">
  <input type="checkbox" id="${id}" ${regroupOn() ? 'checked' : ''}><span><b>仕切り直し</b>　何も得られなかった手番のあと，次の手番は手札+1</span></label>
  <label class="toggle" title="排除した初期タイルを，黒い面にして，その手番に止まったマスに置く．そのマスは壁になって入れなくなる．手番をパスすると壁のタイルを1枚取り除ける（試しのルール）">
  <input type="checkbox" id="walls" ${wallsOn() ? 'checked' : ''}><span><b>壁</b>　捨てた初期タイルが，止まったマスに壁として残る</span></label>`;

// ---- 待合室 ----

function lobby() {
  const room = net!.room;
  if (!room) { app.innerHTML = `<main class="setup"><p>部屋 ${esc(net!.code)} に接続しています…</p><button id="back">戻る</button></main>`; bindBack(); return; }
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  const prev = document.activeElement as HTMLInputElement | null;
  const caret = prev?.id === 'myname' ? prev.selectionStart : null;
  const named = !!store.get('name');
  app.innerHTML = `
  <main class="setup">
    <h1>${logoHTML()}</h1>
    <h2 class="roomcode">部屋 <span>${esc(room.code)}</span></h2>
    <p>この URL を送ると一緒に遊べます<br><input class="link" readonly value="${esc(link)}"> <button id="copy">コピー</button></p>
    ${room.you >= 0 ? `<section class="box ${named ? '' : 'attn'}"><div class="myname"><label>あなたの名前 <input id="myname" maxlength="12" value="${esc(nameDraft ?? (named ? room.seats[room.you].name : ''))}" placeholder="名前を入力"></label>
      <button id="rename" class="primary">${named ? '変更' : '決定'}</button>${named ? '' : '<span class="hint">名前を決めてください</span>'}</div></section>` : ''}
    <h3>参加者（${room.seats.length}/${MAX_SEATS}）</h3>
    <ul class="seatlist">${room.seats.map((x, i) => `<li class="${i === room.you ? 'you' : ''}"><span class="dot p${i}"></span>${esc(x.name)}${i === room.you ? '（あなた）' : ''}${x.isBot || x.connected ? '' : ' <span class="muted">（切断中）</span>'}
      ${room.isHost && i !== room.you ? `<button data-remove="${i}">外す</button>` : ''}</li>`).join('')}</ul>
    ${room.you < 0 ? '<p class="muted">満席か，すでに始まっているため観戦になります</p>' : ''}
    ${room.isHost ? `
      <p><button id="addBot" ${room.seats.length >= MAX_SEATS ? 'disabled' : ''}>ボットを追加</button></p>
      ${regroupToggleHTML('regroup')}
      <button id="start" class="primary big wide" ${room.seats.length < 2 ? 'disabled' : ''}>ゲーム開始</button>
      ${room.seats.length < 2 ? '<p class="muted">2人以上（ボットを含む）で始められます</p>' : ''}`
    : '<p class="muted">ホストが開始するのを待っています…</p>'}
    <p><button id="back">部屋を出る</button></p>
    <details class="fold" open><summary>遊び方</summary>${rulesHTML()}</details>
    <details class="fold"><summary>タイルの効果</summary>${tileListHTML()}</details>
  </main>`;
  bindBack();
  const nameIn = app.querySelector<HTMLInputElement>('#myname');
  if (nameIn) {
    if (caret !== null) { nameIn.focus(); nameIn.setSelectionRange(caret, caret); }
    nameIn.oninput = () => { nameDraft = nameIn.value; };
    const rename = () => {
      const name = nameIn.value.trim();
      if (!name) return nameIn.focus();
      store.set('name', name);
      net!.name = name;
      nameDraft = null;
      send({ t: 'rename', name });
    };
    nameIn.onkeydown = e => { if (e.key === 'Enter') rename(); };
    app.querySelector<HTMLButtonElement>('#rename')!.onclick = rename;
  }
  bindRegroup();
  app.querySelector<HTMLButtonElement>('#copy')?.addEventListener('click', () => navigator.clipboard?.writeText(link));
  app.querySelector<HTMLButtonElement>('#addBot')?.addEventListener('click', () => send({ t: 'addBot' }));
  app.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(b => b.onclick = () => send({ t: 'removeSeat', seat: +b.dataset.remove! }));
  app.querySelector<HTMLButtonElement>('#start')?.addEventListener('click', () => send({ t: 'start', rules: { regroup: regroupOn(), walls: wallsOn() } }));
}

function bindBack() {
  app.querySelector<HTMLButtonElement>('#back')?.addEventListener('click', () => { leaveOnline(); render(); });
}
function bindRegroup() {
  const el = app.querySelector<HTMLInputElement>('#regroup');
  if (el) el.onchange = () => store.set('regroup', el.checked ? 'on' : 'off');
  const w = app.querySelector<HTMLInputElement>('#walls');
  if (w) w.onchange = () => {
    store.set('walls', w.checked ? 'on' : 'off');
    // 遊び方とタイルの一覧（初期タイルの黒い印）だけ描き直す．名前の入力などはそのまま
    app.querySelectorAll('.setup .rulebox').forEach(el => { el.outerHTML = rulesHTML(); });
    app.querySelectorAll('.setup .fold > .grid').forEach(el => { el.outerHTML = tileListHTML(); });
  };
}

// ---- 開始画面 ----

function setup() {
  clearTimeout(timer);
  me = 0;
  document.title = TITLE;
  const savedBots = Math.min(5, Math.max(1, +(store.get('bots') ?? '3') || 3));
  app.innerHTML = `
  <main class="setup">
    <h1>${logoHTML()}</h1>
    <p class="lead">前半は<b class="t-want">物欲の面</b>で，片付けの道具を買い集める．
      好きなときに「ミニマリスト宣言」をして盤を裏返したら，あとは<b class="t-purge">捨欲の面</b>で手放すだけ．
      持ち物を0枚にした人の勝ち．合言葉は「ためらいを手放せ」．</p>
    <section class="box"><label>あなたの名前 <input id="name" value="${esc(store.get('name') ?? '')}" maxlength="12" placeholder="名前を入力"></label></section>
    <section class="box">
      <h3>ボットと遊ぶ（この端末だけ）</h3>
      <label>人数 <select id="nplayers">${[2, 3, 4, 5, 6].map(n => `<option value="${n}" ${n === savedBots + 1 ? 'selected' : ''}>${n}人（ボット${n - 1}）</option>`).join('')}</select></label>
      ${regroupToggleHTML('regroup')}
      <button id="start" class="primary big wide">はじめる</button>
    </section>
    <section class="box">
      <h3>人と遊ぶ（オンライン）</h3>
      <p class="muted">部屋を作って URL を送るか，教えてもらった部屋コードで入ります</p>
      <button id="create" class="primary">部屋を作る</button>
      <span class="join"><input id="code" maxlength="8" placeholder="部屋コード" value="${esc(new URLSearchParams(location.search).get('room') ?? '')}"> <button id="join">入る</button></span>
    </section>
    <details class="fold" open><summary>遊び方</summary>${rulesHTML()}</details>
    <details class="fold"><summary>タイルの効果（初期の袋・市場・★お気に入り）</summary>${tileListHTML()}</details>
  </main>`;
  const rawName = () => app.querySelector<HTMLInputElement>('#name')!.value.trim();
  bindRegroup();
  app.querySelector<HTMLButtonElement>('#create')!.onclick = () => {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    goOnline(Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''), rawName());
  };
  app.querySelector<HTMLButtonElement>('#join')!.onclick = () => goOnline(app.querySelector<HTMLInputElement>('#code')!.value, rawName());
  app.querySelector<HTMLButtonElement>('#start')!.onclick = () => {
    const name = rawName() || 'あなた';
    localBots = +app.querySelector<HTMLSelectElement>('#nplayers')!.value - 1;
    store.set('name', name);
    store.set('bots', String(localBots));
    startLocal(name);
    render();
  };
}

// ---- ゲーム画面 ----

const cur = () => s!.players[s!.current];
const stackAt = (p: Player, pos: Pos) => p.placed.filter(c => samePos(c.pos, pos));
const isPhone = () => window.matchMedia('(max-width: 640px)').matches;

let lastTopId = 0;

/** 盤：縦の段＝額（物欲の面）・量（捨欲の面），横の列＝枚数．今いる段と列を帯で示す */
function boardHTML(p: Player, mine: boolean, flip: boolean): string {
  const st = s!;
  const active = st.phase === 'play';
  const picks: { pos: Pos; dir: Dir }[] = [];
  if (mine && st.turn === 'face' && p.pending) for (const d of openDirs(p, p.pending.kind)) picks.push({ pos: step(p.pos, d), dir: d });
  const stopsThere = !!p.pending && p.pending.kind === 'HES' && !p.pending.fromHand && hesStops(p);
  const newest = p.placed[p.placed.length - 1];
  const isNew = !!newest && newest.id !== lastTopId;
  lastTopId = newest?.id ?? 0;
  const unit = unitOf(p.side);
  const rows = p.side === 'want' ? BUY_ROW : REMOVE_ROW;
  // 壁（捨欲の面だけ）：黒いタイルのあるマス．止まったあとは，これから壁になるマスを予告する．パスのときは取り除く壁を選べる
  const walls = st.rules.walls && p.side === 'purge' ? wallCells(p) : [];
  const newWalls = mine && st.turn === 'resolve' ? pendingWalls(p) : 0;
  const spot = newWalls ? wallSpot(p) : null;
  const passPick = mine && passing;
  let h = `<div class="board ${p.side} ${flip ? 'flipin' : ''} ${passPick ? 'passing' : ''}">`;
  for (let y = SIZE - 1; y >= 0; y--) {
    h += `<div class="rowh ${active && p.pos.y === y ? 'on' : ''}" title="${sideName(p.side)}${y}の段：ここで止まると${unit}${rows[y]}"><small>${unit}</small><b>${rows[y]}</b></div>`;
    for (let x = 0; x < SIZE; x++) {
      const pos = { x, y };
      const stack = stackAt(p, pos);
      const here = active && samePos(p.pos, pos);
      const pick = picks.find(c => samePos(c.pos, pos));
      const band = active && !here && (p.pos.x === x || p.pos.y === y);
      const pf = printedFx(p.side, pos);
      const wall = walls.find(w => samePos(w.pos, pos));
      const pv = !!spot && samePos(spot, pos);
      const cls = ['cell', here ? 'here' : '', pick ? 'pick' : '', band ? 'band' : '', x === 0 && y === 0 ? 'start' : '', wall ? 'wall' : '', pv ? 'wallpv' : '', wall && passPick ? 'passpick' : ''].join(' ');
      const wallNames = wall ? p.walls.filter(w => samePos(w.pos, pos)).map(w => TILES[w.kind].name).join('・') : '';
      const title = wall ? `壁：排除した初期タイル（${wallNames}）が黒い面で残っている．ここには入れない（盤の端と同じ）．手番の初めにパスすると，1枚取り除ける`
        : `${x === 0 && y === 0 ? 'START：毎手番ここから．' : ''}ここで止まると${fxWord(pf)}`;
      const tiles = stack.slice(-3).map((c, i, a) => tileHTML(c.kind, {
        seq: p.placed.indexOf(c) + 1, on: c.on, style: `--d:${a.length - 1 - i}`,
        cls: `${isNew && c === newest ? 'new' : ''} ${c.id === p.stoppedBy ? 'stopper' : ''} ${c.fromHand ? 'fromhand' : ''}`,
      })).join('');
      const dest = pick ? fxAt(p, pick.pos) : null;
      h += `<div class="${cls}" style="--v:${((x + y) / (2 * (SIZE - 1))).toFixed(2)}" ${pick ? `data-dir="${pick.dir}"` : ''} ${wall && passPick ? `data-pass="${x},${y}"` : ''} ${stack.length ? '' : `title="${title}"`}>
        ${x === 0 && y === 0 && !stack.length ? '<span class="st">START</span>' : ''}${tiles}
        ${wall ? `<span class="walltile"><i>壁</i>${wall.n > 1 ? `<b>×${wall.n}</b>` : ''}</span>` : ''}
        ${stack.length > 1 ? `<span class="stk">${stack.length}枚</span>` : ''}
        ${here ? `<span class="herebadge">${st.turn === 'resolve' ? '止まった' : 'いまここ'}</span>` : ''}
        ${pv ? `<span class="wallpvtag">壁になる${newWalls > 1 ? ` ×${newWalls}` : ''}</span>` : ''}
        ${pick && dest ? `<span class="pickpv"><b>${ARROW[pick.dir]}</b>${unit}${dest.amount}・${stopsThere ? 1 : dest.count}枚</span>` : ''}</div>`;
    }
  }
  h += `<div class="corner"><span>${sideName(p.side)}↑</span><span>${p.side === 'want' ? '衝動' : '理性'}→</span></div>`;
  for (let x = 0; x < SIZE; x++) h += `<div class="colh ${active && p.pos.x === x ? 'on' : ''}" title="${p.side === 'want' ? '衝動' : '理性'}${x}の列：ここで止まると${COUNT_COL[x]}枚まで"><b>${COUNT_COL[x]}</b><small>枚</small></div>`;
  return h + '</div>';
}

/** 壁：いまの選び方で手番を終えると，黒い面で置くことになる枚数（手放すで排除した分＋選んでいる初期タイル） */
function pendingWalls(p: Player): number {
  if (!s!.rules.walls || p.side !== 'purge') return 0;
  return p.wallDebt.length + [...p.placed, ...p.discard].filter(c => sel.remove.has(c.id) && isInitial(c.kind)).length;
}

/** この手番に効いている効果 */
function effectsHTML(p: Player): string {
  const e: string[] = [];
  if (p.passAll) e.push('<span class="ef ura" title="勢い：この手番は，ためらいで止まらない">ためらい全部無効</span>');
  else if (p.passLeft > 0) e.push(`<span class="ef ura" title="決心：ためらいをあと${p.passLeft}枚，止まらずに通り抜ける">ためらい無効 あと${p.passLeft}</span>`);
  if (p.plus) e.push(`<span class="ef ura" title="断捨離：止まったマスの数字に足す">${unitOf(p.side)}+${p.plus}</span>`);
  if (p.bold) e.push('<span class="ef ura" title="思い切り：この手番，ためらいで止まっても，そのためらいを捨てられる">止めても捨てる</span>');
  if (canPickDiscard(p)) e.push(`<span class="ef ura" title="${p.trashDay ? 'ゴミの日' : '★大容量ゴミ袋'}：排除で捨て山のタイルも選べる">捨て山も排除</span>`);
  if (allOut(p)) e.push(`<span class="ef all" title="全部出し：袋も捨て山も空（持ち物を全部並べた）．量 +${ALL_OUT_BONUS}，止められたためらいも捨てられる">全部出し 量+${ALL_OUT_BONUS}</span>`);
  if (p.side === 'want' && p.firstBonus) e.push(`<span class="ef" title="後手の初手のおまけ：最初の手番だけ，止まったマスの額に足す">初手 額+${p.firstBonus}</span>`);
  return e.join('');
}

/** 盤の下：脇に置いたタイル（裏）と手札 */
function trayHTML(p: Player, mine: boolean): string {
  const st = s!;
  const canPlay = mine && st.turn === 'move';
  const aside = p.aside.map(c => tileHTML(c.kind, { side: 'back', cls: 'chip' })).join('') || '<span class="muted">なし</span>';
  const hand = p.hand.map(c => tileHTML(c.kind, { cls: 'chip', attr: canPlay ? `data-play="${c.id}"` : '' })).join('') || '<span class="muted">なし</span>';
  return `<div class="tray ${p.aside.length || p.hand.length ? '' : 'empty'}"><div class="trayrow"><span class="tl">脇<small>この手番は捨てられない</small></span><div class="chips">${aside}</div></div>
    <div class="trayrow ${canPlay && p.hand.length ? 'pickable' : ''}"><span class="tl">手札<small>${canPlay && p.hand.length ? 'タップで出す' : 'ためらいも止まらずに出せる'}</small></span><div class="chips">${hand}</div></div></div>`;
}

/** 「いま止めると何が得られるか」をいつも出す */
function hereHTML(p: Player): string {
  const st = s!;
  const fx = hereFx(p), pf = printedFx(p.side, p.pos);
  const unit = unitOf(p.side);
  const extra = fx.amount - pf.amount;
  const stopped = p.stoppedBy !== null;
  return `<div class="here ${fx.kind} ${stopped ? 'stopped' : ''}"><span class="hl">${st.turn === 'resolve' ? (stopped ? 'ためらいで止まった' : '止まったマス') : 'いま止めると'}</span>
    <span class="hv"><span class="hn"><small>${unit}</small><b>${pf.amount}</b>${extra ? `<em>+${extra}</em>` : ''}</span><span class="hn ${stopped ? 'cut' : ''}"><b>${fx.count}</b><small>枚まで</small>${stopped && pf.count > 1 ? `<s>${pf.count}</s>` : ''}</span></span>
    <span class="efs">${effectsHTML(p)}</span></div>`;
}

const pipsHTML = (used: number, max: number) => `<span class="pips">${Array.from({ length: Math.max(max, used) }, (_, i) => `<i class="${i < used ? (i < max ? 'on' : 'ov') : ''}"></i>`).join('')}</span>`;
const meterHTML = (label: string, used: number, max: number) => `<span class="meter ${used > max ? 'over' : ''}"><small>${label}</small>${pipsHTML(used, max)}<b>${used}</b><small>/ ${max}</small></span>`;

/** 市場：派（色）ごとにまとめる．buying のときは選ぶボタンつき */
function marketHTML(buying: boolean, fx?: Fx): string {
  const st = s!;
  const total = sel.buy.reduce((n, k) => n + (TILES[k].cost ?? 0), 0);
  const leftAmt = fx ? fx.amount - total : Infinity, leftCnt = fx ? fx.count - sel.buy.length : Infinity;
  return COLOR_ORDER.map(c => {
    const kinds = MARKET_TILES.filter(k => TILES[k].color === c);
    if (!kinds.length) return '';
    const fav = FAVS.find(k => TILES[k].color === c);
    const rows = kinds.map(kind => {
      const d = TILES[kind], n = st.market[kind] ?? 0;
      const chosen = sel.buy.filter(y => y === kind).length;
      const ok = n - chosen > 0 && (d.cost ?? 99) <= leftAmt && leftCnt > 0;
      const ctl = buying ? `<span class="pm"><button data-sub="${kind}" ${chosen ? '' : 'disabled'} aria-label="${d.name}を減らす">−</button><b>${chosen}</b><button data-add="${kind}" ${ok ? '' : 'disabled'} aria-label="${d.name}を足す">＋</button></span>` : '';
      const never = !!fx && (n <= 0 || (d.cost ?? 99) > fx.amount);
      return `<div class="mk ${chosen ? 'on' : ''} ${n <= 0 ? 'out' : ''} ${buying && !ok && !chosen ? 'no' : ''} ${never ? 'never' : ''}">${tileHTML(kind, { cost: true })}
        <div class="mt"><b>${d.name}</b><span class="md">${esc(d.back ? `裏：${d.back.text}` : frontText(kind))}</span></div>
        <div class="ms"><small>${n > 0 ? `残り${n}` : '売り切れ'}</small>${ctl}</div></div>`;
    }).join('');
    const favLeft = fav ? st.favLeft[fav] ?? 0 : 0;
    return `<div class="mkgroup c-${c}"><div class="mkhead"><i class="sw"></i><b>${COLORS[c].school}</b><span>${COLORS[c].how}</span>
      ${fav ? `<span class="mkfav ${favLeft ? '' : 'gone'}" title="★${TILES[fav].name}（${COLORS[c].school}の完成形．宣言のときに選ぶ）：${TILES[fav].note ?? ''}${favLeft ? `／残り${favLeft}` : '／もう残っていない'}">★${TILES[fav].name}${favLeft ? '' : '（済）'}</span>` : ''}</div>${rows}</div>`;
  }).join('');
}

const TURN_TEXT: Record<State['turn'], string> = { move: 'タイルを引くか，止める', face: '表か裏か，向きを選ぶ', letgo: '捨て山から排除する1枚を選ぶ', resolve: '止まったマスの効果を使う' };

function turnLine(): string {
  const st = s!;
  const last = st.log.length > 1 ? `<span class="last" title="${esc(st.log[st.log.length - 1])}">${esc(st.log[st.log.length - 1])}</span>` : '';
  if (st.phase === 'over') return `<div class="turnline over"><b>ゲーム終了</b>${last}</div>`;
  const p = cur();
  const face = `<span class="facetag ${p.side}">${sideName(p.side)}の面</span>`;
  if (st.current === me) return `<div class="turnline mine"><b>あなたの番</b>${face}<small>${passing ? '取り除く壁を選ぶ' : p.canDeclare ? '宣言するか，タイルを引く' : canPass(st, p) ? 'タイルを引くか，パスして壁を取り除く' : TURN_TEXT[st.turn]}</small>${last}</div>`;
  return `<div class="turnline"><b><span class="dot p${st.current}"></span>${esc(p.name)}の番</b>${face}<small>${me >= 0 ? `あなたの番まであと${(me - st.current + st.players.length) % st.players.length}人` : '観戦中'}</small>${last}</div>`;
}

function seatsHTML(): string {
  const st = s!;
  return `<div class="seats">${st.players.map((q, i) => `<div class="seat ${q.side} ${i === st.current && st.phase === 'play' ? 'now' : ''} ${i === me ? 'you' : ''}" data-seat="${i}">
    <div class="s1"><span class="dot p${i}"></span><b>${esc(q.name)}</b>${q.finished ? '<i class="fin">片付いた</i>' : ''}${st.winners.includes(i) ? '<i class="fin win">勝ち</i>' : ''}
      <span class="facetag ${q.side}">${sideName(q.side)}${q.perms.length ? `<i>★${q.perms.map(k => TILES[k].name).join('・')}</i>` : ''}</span></div>
    <div class="s2"><span data-s="持"><i>持ち物</i><b>${ownedTiles(q).length}</b></span><span class="hes" data-s="た"><i>ためらい</i><b>${hesLeft(q)}</b></span>${q.side === 'purge' ? `<span data-s="除"><i>排除</i><b>${q.removed}</b></span>` : ''}${st.rules.walls && q.walls.length ? `<span class="wl ${sealed(q) ? 'sealed' : ''}" data-s="壁" title="壁：排除した初期タイルが残って，入れなくなったマスの数${sealed(q) ? '．START の上も右も壁で，どこにも進めない' : ''}"><i>壁</i><b>${wallCells(q).length}</b></span>` : ''}${q.regroup ? '<span class="rg" title="仕切り直し：前の手番に何も得られなかったので，次の手番の初めに1枚引いて手札に持つ">次 手札+1</span>' : ''}</div></div>`).join('')}</div>`;
}

let scrollKey = '';
/** 自分の手番が来たときだけ，盤が見える位置へ戻す（それ以外は勝手に動かさない） */
function autoScroll(st: State, mine: boolean) {
  const key = mine ? `${st.round}-${st.current}` : '';
  if (key === scrollKey) return;
  scrollKey = key;
  if (mine && isPhone() && window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'smooth' });
}

let sheetMin = false;
let lastScene = '';
const secOpen: Record<string, boolean> = {};

// ---- タップで説明 ----

let tipEl: HTMLElement | null = null;
let tipKey = '';
const closeTip = () => { tipEl?.remove(); tipEl = null; tipKey = ''; };

function seatTipHTML(i: number): string {
  const st = s!, q = st.players[i];
  return `<div class="th"><span class="dot p${i}"></span><b>${esc(q.name)}</b>${i === me ? '（あなた）' : ''}　<span class="facetag ${q.side}">${sideName(q.side)}の面</span>${q.declaredRound ? `　${q.declaredRound}ラウンド目に宣言` : ''}</div>
    <div>持ち物 <b>${ownedTiles(q).length}</b>枚（ためらい ${hesLeft(q)}）・排除 <b>${q.removed}</b>枚${st.rules.walls && q.side === 'purge' ? `・壁 <b>${wallCells(q).length}</b>マス（${q.walls.length}枚）` : ''}　${colorsHTML(q)}</div>
    ${st.rules.walls && q.walls.length ? `<div class="tl"><b>壁のマス</b>：${wallCells(q).map(w => `${cellName(w.pos)}${w.n > 1 ? `（${w.n}枚）` : ''}`).join('／')}${sealed(q) ? '　<b class="warn">START の上も右も壁</b>' : ''}</div>` : ''}
    <div class="chips">${chipsHTML(ownedTiles(q))}</div>
    ${q.regroup ? '<div class="tl"><b>仕切り直し</b>：前の手番に何も得られなかったので，次の手番の初めに1枚引いて手札に持つ</div>' : ''}
    ${q.perms.map(k => `<div class="tl"><b class="tc c-${TILES[k].color}">★${TILES[k].name}</b>：${esc(TILES[k].note ?? '')}</div>`).join('')}`;
}

function tipFor(target: Element): { key: string; html: string } | null {
  if (target.closest('button, a, input, select, summary, label, [data-dir], [data-rm], [data-play], [data-letgo], [data-fav], [data-pass], .tip, .modal')) return null;
  const tile = target.closest<HTMLElement>('.tile[data-k]');
  if (tile) {
    const kind = tile.dataset.k as Kind;
    const why = tile.dataset.why ? `<div class="tl warn">${esc(tile.dataset.why)}</div>` : '';
    return { key: `tile:${kind}:${tile.dataset.why ?? ''}`, html: `${infoHTML(kind)}${why}<div class="muted tl">${TILES[kind].perm ? '★お気に入り：宣言のときに1つ選ぶ．袋に入らず，効果がずっと続く' : 'タイルの左の帯：派の色．上＝コスト（盤の上では置いた順）／下＝捨てる重さ'}</div>` };
  }
  const seat = target.closest<HTMLElement>('[data-seat]');
  if (seat && s) return { key: `seat:${seat.dataset.seat}`, html: seatTipHTML(+seat.dataset.seat!) };
  const titled = target.closest<HTMLElement>('#app [title]');
  if (titled?.title) return { key: `t:${titled.title}`, html: esc(titled.title) };
  return null;
}

document.addEventListener('click', e => {
  const was = tipKey;
  closeTip();
  const tip = e.target instanceof Element ? tipFor(e.target) : null;
  if (!tip || was === tip.key) return;
  tipEl = document.createElement('div');
  tipEl.className = `tip ${e.clientY < window.innerHeight / 2 ? 'low' : 'high'}`;
  tipEl.innerHTML = tip.html;
  document.body.appendChild(tipEl);
  tipKey = tip.key;
}, true);

// ---- 宣言の知らせ ----

let prevSides: Side[] = [];
/** 前に描いたときから宣言した人（その人の盤を裏返して見せる） */
function newlyDeclared(st: State): number[] {
  const now = st.players.map(q => q.side);
  const fresh = prevSides.length !== now.length || now.every(x => x === 'want');
  const out = fresh ? [] : now.flatMap((x, i) => (x === 'purge' && prevSides[i] === 'want' ? [i] : []));
  prevSides = now;
  return out;
}

function announceDeclare(st: State, i: number) {
  const q = st.players[i];
  const el = document.createElement('div');
  el.className = 'declared';
  el.innerHTML = `<div class="dc"><small>${esc(q.name)}${i === me ? '（あなた）' : ''}</small><b>ミニマリスト宣言</b>${q.perms.length ? `<span class="tc c-${TILES[q.perms[0]].color}">★${TILES[q.perms[0]].name}</span>` : ''}</div>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1900);
}

// ---- 描く ----

function render() {
  if (!s) notifyTurn(false);
  if (net && !s) return lobby();
  if (!s) return setup();
  const st = s;
  const p = cur();
  const over = st.phase === 'over';
  const mine = st.current === me && !over;
  const human = me >= 0 ? st.players[me] : null;
  notifyTurn(mine);
  const scene = `${st.round}-${st.current}-${st.turn}-${st.phase}`;
  if (scene !== lastScene) { sheetMin = false; clearSel(); }
  if (!(mine && st.turn === 'move' && p.canDeclare)) declaring = false;
  if (!(mine && canPass(st, p))) passing = false;
  const declared = newlyDeclared(st);
  // スマホ：引く・止める・面と向きの選択は盤の下．一覧から選ぶ場面（★選び・手放す・止まったあと）は下から出るパネル
  const sheet = mine && (declaring || st.turn === 'letgo' || st.turn === 'resolve');
  const KEEP = ['.panel', '.panel .market'];
  const kept = scene === lastScene ? KEEP.map(q => app.querySelector(q)?.scrollTop ?? 0) : [];
  lastScene = scene;
  const marketOpen = secOpen.market ?? (!isPhone() && (human ? human.side === 'want' : true));
  const sec = (id: string, title: string, body: string, open = secOpen[id] ?? !isPhone()) => `<details class="sec" data-sec="${id}" ${open ? 'open' : ''}><summary><h3>${title}</h3></summary>${body}</details>`;
  app.innerHTML = `
  <div class="screen side-${p.side} ${mine ? 'myturn' : ''} ${over ? 'over' : ''} ${sheet ? 'sheeting' : ''}">
    <div class="first">
      <header class="top">${logoHTML('sm')}
        <span class="round" title="全員が1回ずつ手番をすると1ラウンド．${st.rules.maxRounds}ラウンド目の終わりまでにだれも終えなければ，残りの枚数が少ない人の勝ち"><b>${st.round}</b><small>/ ${st.rules.maxRounds}<i> ラウンド</i></small></span>
        ${net ? `<span class="muted roomtag">部屋 ${esc(net.code)}</span>` : ''}
        <span class="sp"></span>
        <button id="help">遊び方</button>
        <button id="sound" title="自分の番の合図音">${soundOn() ? '音あり' : '音なし'}</button>
        <button id="quit">${net ? '出る' : 'やめる'}</button></header>
      ${seatsHTML()}
      <section class="stage">
        ${turnLine()}
        ${over ? resultHTML() : `<div class="boardwrap">${declared.includes(st.current) ? '<div class="oldface"></div>' : ''}${boardHTML(p, mine, declared.includes(st.current))}</div>${trayHTML(p, mine)}`}
      </section>
      <section class="deck">
        <div class="panel ${mine ? 'mine' : ''} ${sheet ? 'sheet' : ''} ${sheet && sheetMin ? 'min' : ''}">${over ? '' : `<div class="panelhead">${hereHTML(p)}${sheet ? `<button id="sheetToggle">${sheetMin ? '開く' : '盤を見る'}</button>` : ''}</div>`}${controlsHTML()}</div>
      </section>
    </div>
    <section class="more">
      ${human ? `${sec('bag', `あなたの袋 <small>${human.bag.length}枚（引く順番はわからない）</small>${colorsHTML(human)}`, `<div class="chips">${chipsHTML(human.bag)}</div>`)}
        ${sec('discard', `あなたの捨て山 <small>${human.discard.length}枚</small>`, `<div class="chips">${chipsHTML(human.discard)}</div>`)}
        ${human.perms.length ? sec('favs', 'あなたの★お気に入り', `<div class="grid">${human.perms.map(k => infoHTML(k)).join('')}</div>`) : ''}` : ''}
      ${!mine && !over ? sec('other', `${esc(p.name)}の袋 <small>${p.bag.length}枚</small>`, `<div class="chips">${chipsHTML(p.bag)}</div>`) : ''}
      ${sec('market', `市場 <small>${human && human.side === 'purge' ? '宣言したので，もう取得できない' : '派（色）ごと'}</small>`, `<div class="market">${marketHTML(false)}</div>`, marketOpen)}
      ${sec('log', '記録', `<ol class="log">${st.log.slice(-16).reverse().map(l => `<li>${esc(l)}</li>`).join('')}</ol>`)}
    </section>
  </div>
  ${helpOpen ? `<div class="modal" id="helpModal"><div class="sheetbox"><div class="mh"><b>遊び方</b><button id="helpClose">閉じる</button></div>${rulesHTML()}<details class="fold"><summary>タイルの効果</summary>${tileListHTML()}</details></div></div>` : ''}`;
  app.querySelector<HTMLButtonElement>('#quit')!.onclick = () => { if (s?.phase === 'over' || confirm(net ? '部屋を出ますか？（あとで同じ URL から戻れます）' : 'ゲームをやめますか？')) { leaveOnline(); s = null; render(); } };
  app.querySelector<HTMLButtonElement>('#sound')!.onclick = () => { store.set('sound', soundOn() ? 'off' : 'on'); render(); };
  app.querySelector<HTMLButtonElement>('#help')!.onclick = () => { helpOpen = true; render(); };
  app.querySelector<HTMLButtonElement>('#helpClose')?.addEventListener('click', () => { helpOpen = false; render(); });
  app.querySelector<HTMLElement>('#helpModal')?.addEventListener('click', e => { if (e.target === e.currentTarget) { helpOpen = false; render(); } });
  bindControls();
  kept.forEach((y, i) => { const el = app.querySelector(KEEP[i]); if (el && y) el.scrollTop = y; });
  app.querySelector<HTMLButtonElement>('#sheetToggle')?.addEventListener('click', () => { sheetMin = !sheetMin; render(); });
  app.querySelectorAll<HTMLDetailsElement>('details.sec').forEach(d => d.addEventListener('toggle', () => { secOpen[d.dataset.sec!] = d.open; }));
  if (declared.length) announceDeclare(st, declared[declared.length - 1]);
  autoScroll(st, mine);
  // 席の並びが横にあふれるとき（スマホの5〜6人）：手番の人が見える位置へ
  const seats = app.querySelector<HTMLElement>('.seats'), nowSeat = seats?.querySelector<HTMLElement>('.seat.now');
  if (seats && nowSeat && seats.scrollWidth > seats.clientWidth) seats.scrollLeft = Math.max(0, nowSeat.offsetLeft - seats.offsetLeft - (seats.clientWidth - nowSeat.offsetWidth) / 2);
  if (!net && !over && cur().isBot) {
    clearTimeout(timer);
    timer = window.setTimeout(botStep, (declared.length ? 1900 : st.turn === 'resolve' ? 1100 : st.turn === 'face' ? 700 : 600) / BOT_SPEED);
  }
}

/** 終了画面：勝者と，各自の残り・排除した枚数・宣言したラウンド・★ */
function resultHTML(): string {
  const st = s!;
  const order = st.players.map((q, i) => ({ q, i })).sort((a, b) => +st.winners.includes(b.i) - +st.winners.includes(a.i) || ownedTiles(a.q).length - ownedTiles(b.q).length || b.q.removed - a.q.removed);
  return `<div class="result">
    <p class="winner">${st.winners.map(i => esc(st.players[i].name)).join('・')}の${st.winners.length > 1 ? '共同勝利' : '勝ち'}</p>
    <p class="muted">${st.round}ラウンドで終了${st.players.some(q => q.finished) ? '' : `（${st.rules.maxRounds}ラウンドでだれも終えなかったので，残りの枚数で決めた）`}</p>
    <div class="finalall">${order.map(({ q, i }) => `<div class="fin ${st.winners.includes(i) ? 'win' : ''}">
      <div class="fh"><span class="dot p${i}"></span><b>${esc(q.name)}</b>${i === me ? '（あなた）' : ''}${q.finished ? '<i class="fin-tag">片付いた</i>' : ''}
        <span class="fnum"><small>残り</small><b>${ownedTiles(q).length}</b></span><span class="fnum"><small>排除</small><b>${q.removed}</b></span><span class="fnum"><small>取得</small><b>${q.bought}</b></span>
        <span class="fnum"><small>宣言</small><b>${q.declaredRound ?? '—'}</b><small>${q.declaredRound ? 'ラウンド目' : ''}</small></span>
        ${st.rules.walls ? `<span class="fnum"><small>壁</small><b>${wallCells(q).length}</b><small>マス</small></span>` : ''}</div>
      ${q.perms.map(k => `<div class="fl"><span class="muted">★</span><div class="favrow">${tileHTML(k)}<span class="fnote"><b class="tc c-${TILES[k].color}">★${TILES[k].name}</b>　${esc(TILES[k].note ?? '')}</span></div></div>`).join('')}
      ${ownedTiles(q).length ? `<div class="fl"><span class="muted">残り</span><div class="chips">${chipsHTML(ownedTiles(q))}</div></div>` : ''}
      <div class="fl"><span class="muted">排除</span><div class="chips">${chipsHTML(q.gone)}</div></div></div>`).join('')}</div></div>`;
}

/** ★を選ぶ画面（宣言） */
function declareHTML(p: Player): string {
  const st = s!;
  const choices = favChoices(st), n = colorCounts(p);
  const tools = COLOR_ORDER.filter(c => c !== 'gray').reduce((a, c) => a + n[c], 0);
  const list = (c: Color) => { const m = new Map<Kind, number>(); for (const t of ownedTiles(p)) if (TILES[t.kind].color === c && TILES[t.kind].cost !== null) m.set(t.kind, (m.get(t.kind) ?? 0) + 1); return [...m].map(([k, x]) => `${TILES[k].name}${x > 1 ? `×${x}` : ''}`).join('・'); };
  return `<div class="declarebox">
    <p class="dlead"><b class="dt">ミニマリスト宣言</b>　盤を捨欲の面に裏返します．このあとは<b>取得できません</b>．★を1つ選んでください</p>
    ${tools ? '' : '<p class="warn">色つきのタイルを1枚も持っていません．ためらいを手放す手段が無いと，片付けが終わりません</p>'}
    <div class="favs">${choices.map(k => { const d = TILES[k]; return `<button class="fav c-${d.color}" data-fav="${k}">${tileHTML(k)}
      <span class="ft"><b>★${d.name}</b><small class="tc c-${d.color}">${COLORS[d.color].name}・${COLORS[d.color].school}</small><span>${esc(d.note ?? '')}</span>
      <em>${n[d.color] ? `この色の持ち物：${list(d.color)}` : 'この色のタイルは持っていない'}</em></span></button>`; }).join('')}
      ${choices.length ? '' : '<button class="fav" data-fav="">★はもう残っていません．このまま宣言する</button>'}</div>
    <button id="declareCancel">やめる（まだ買い物を続ける）</button></div>`;
}

/** 壁：パスして取り除く壁を選ぶ画面（盤の壁のマスをタップしても選べる） */
function passHTML(p: Player): string {
  const cells = wallCells(p);
  const shut = sealed(p);
  const opens = (pos: Pos) => (shut && pos.x + pos.y === 1 ? '　START から出られるようになる' : '');
  return `<div class="passbox">
    <p class="plead"><b>パス</b>　壁のタイルを1枚取り除いて，<b>この手番を終えます</b>（タイルは引かない）${cells.length > 1 ? '．取り除く壁を，盤か下のボタンで選んでください' : ''}</p>
    <div class="passlist">${cells.map(w => `<button class="passcell" data-pass="${w.pos.x},${w.pos.y}"><i class="wsw"></i><b>${cellName(w.pos)}</b><small>${w.n > 1 ? `${w.n}枚重なっている．1枚取り除いても壁のまま` : `取り除くとマスが空く${opens(w.pos)}`}</small></button>`).join('')}</div>
    <button id="passCancel">やめる（タイルを引く）</button></div>`;
}

function controlsHTML(): string {
  const st = s!;
  if (st.phase === 'over') {
    const host = !net || net.room?.isHost;
    return `<div class="overbtns">${host ? `<button id="again" class="primary big">もう一度</button> <button id="tolobby" class="big">${net ? '待合室へ' : '最初の画面へ'}</button>` : '<p class="muted">ホストが再戦を選べます</p>'}</div>`;
  }
  const p = cur();
  if (st.current !== me) return `<p class="wait">${esc(p.name)}が${st.turn === 'resolve' ? '止まりました' : p.canDeclare ? '宣言するか考えています' : '考えています'}…</p>`;
  if (declaring) return declareHTML(p);
  if (passing) return passHTML(p);
  const here = hereFx(p);
  const stuck = stuckNote(p);
  switch (st.turn) {
    case 'move': {
      const can = canDraw(p), must = mustDraw(p);
      const lastPlaced = p.placed[p.placed.length - 1];
      const frontOnly = lastPlaced && p.side === 'want' && TILES[lastPlaced.kind].back?.purgeOnly ? `<p class="hint show">${TILES[lastPlaced.kind].name}の裏（${TILES[lastPlaced.kind].back!.short}）は宣言のあとで使えます．いまは表で置きました</p>` : '';
      const pass = canPass(st, p), shut = pass && sealed(p);
      return `${p.canDeclare ? `<button id="declare" class="declare"><b>ミニマリスト宣言</b><small>盤を裏返して，手放しはじめる（★を1つ選ぶ）</small></button>` : ''}
        ${shut ? '<p class="why sealedmsg">START の上も右も壁で，どこにも進めません．パスすると壁を1枚取り除けます</p>' : ''}
        ${pass ? `<button id="pass" class="passbtn ${shut ? 'attn' : ''}"><b>パスして壁を1枚取り除く</b><small>タイルは引かない．この手番はそれで終わり</small></button>` : ''}
        <div class="actrow"><button id="draw" class="primary big" ${can ? '' : 'disabled'}><b>タイルを引く</b><small>袋 ${p.bag.length}${p.bag.length ? '' : can ? '（捨て山を戻す）' : '（もう引けない）'}・ためらい ${p.bag.filter(c => c.kind === 'HES').length}</small></button>
        <button id="stop" class="big stopbtn" ${must ? 'disabled' : ''}><b>ここで止める</b><small>${must ? 'まず1枚引く' : fxWord(here)}</small></button></div>
        ${frontOnly}${stuck ? `<p class="hint show stuck">${stuck}</p>` : ''}${p.hand.length ? '<p class="hint">手札は盤の下からタップで出せます（ためらいも止まらない）</p>' : ''}`;
    }
    case 'face': {
      const tile = p.pending!, d = TILES[tile.kind];
      const open = openDirs(p, tile.kind);
      const stops = tile.kind === 'HES' && !tile.fromHand && hesStops(p);
      const dest = (dir: Dir) => { const f = fxAt(p, step(p.pos, dir)); return `${unitOf(p.side)}${f.amount}・${stops ? 1 : f.count}枚`; };
      const dirBtns = (attr: string) => (open.length
        ? open.map(dir => `<button ${attr}="${dir}" class="dirbtn"><b>${ARROW[dir]}</b><small>${dest(dir)}</small></button>`).join('')
        : `<button ${attr}="" class="dirbtn"><b>置く</b><small>${d.dirs.length ? `${[...new Set(d.dirs.map(dir => blockedBy(p, p.pos, dir)).filter(Boolean))].join('と')}で進めない` : '動かない'}</small></button>`);
      const shutDirs = open.length ? d.dirs.filter(dir => !open.includes(dir)).map(dir => `${ARROW[dir]}は${blockedBy(p, p.pos, dir)}で進めない`).join('．') : '';
      const note = tile.kind !== 'HES' ? '' : tile.fromHand ? '手札から出すので止まらない' : !stops ? (p.passAll ? '勢いで通り抜ける' : '決心で通り抜ける') : `進んだ先で止まる（1枚まで${p.side === 'purge' && !canDropStopper(p) ? '．このためらいは捨てられない' : ''}）`;
      const usable = backUsable(p, tile.kind);
      return `<div class="facebox"><div class="pend">${tileHTML(tile.kind)}<span><b>${d.name}</b>${tile.fromHand ? '<small>手札から</small>' : ''}${note ? `<em class="${stops ? 'warn' : ''}">${note}</em>` : ''}${shutDirs ? `<em class="blk">${shutDirs}</em>` : ''}</span></div>
        <div class="faceopts"><div class="fo"><span class="fl">表：盤に置いて進む</span><div class="dirs">${dirBtns('data-dir')}</div></div>
        ${d.back ? `<div class="fo"><span class="fl">裏：脇に置く（動かない）</span><button id="useBack" class="backbtn" ${usable ? '' : 'disabled'}><b>${d.back.short}</b><small>${usable ? esc(d.back.text) : '排除にしか関わらない効果なので，宣言のあとで使えます'}</small></button></div>` : ''}
        ${d.back && usable && p.perms.includes('BOTH') ? `<div class="fo both"><span class="fl">★一石二鳥：裏（${d.back.short}）を使ってから，表で置いて進む</span><div class="dirs">${dirBtns('data-both')}</div></div>` : ''}</div></div>`;
    }
    case 'letgo':
      return `<p><b>手放す</b>　捨て山から排除する1枚を選んでください（重さ・枚数は数えない）</p>
        ${st.rules.walls ? '<p class="wallnote"><i class="wsw"></i>初期タイル（角が黒いタイル）を選ぶと，この手番に止まったマスに壁として残ります</p>' : ''}
        <div class="chips pickable">${p.discard.map(c => tileHTML(c.kind, { attr: `data-letgo="${c.id}"` })).join('')}</div>
        <button id="letgoSkip" class="big">排除しない</button>`;
    case 'resolve': {
      if (here.kind === 'buy') {
        const total = sel.buy.reduce((n, k) => n + (TILES[k].cost ?? 0), 0);
        const bad = total > here.amount || sel.buy.length > here.count;
        return `<p class="rlead"><b>取得</b>するタイルを選んでください（袋に入ります）</p>
          <div class="meters">${meterHTML('額', total, here.amount)}${meterHTML('枚数', sel.buy.length, here.count)}</div>
          <div class="market buying">${marketHTML(true, here)}${MARKET_TILES.some(k => (st.market[k] ?? 0) <= 0 || (TILES[k].cost ?? 99) > here.amount) ? `<p class="mknote">額${here.amount}で買えないタイル・売り切れのタイルは出していません（下の「市場」で見られます）</p>` : ''}</div>
          <button id="resolve" class="primary big wide" ${bad ? 'disabled' : ''}>${sel.buy.length ? `${sel.buy.map(k => TILES[k].name).join('・')}を取得して手番を終える` : `何も取らずに手番を終える${st.rules.regroup ? '（次の手番 手札+1）' : ''}`}</button>`;
      }
      const pool = removable(p);
      const chosen = [...p.placed, ...p.discard].filter(c => sel.remove.has(c.id));
      const load = chosen.reduce((n, c) => n + TILES[c.kind].weight, 0);
      const bad = load > here.amount || chosen.length > here.count;
      const pick = (c: Tile) => (pool.some(x => x.id === c.id)
        ? tileHTML(c.kind, { attr: `data-rm="${c.id}"`, cls: sel.remove.has(c.id) ? 'on' : '' })
        : tileHTML(c.kind, { cls: 'no', attr: 'data-why="止められたためらいは，この手番には捨てられません（思い切り・全部出しがあれば捨てられる）"' }));
      const stopperBlocked = p.stoppedBy !== null && !canDropStopper(p);
      const nothing = !pool.length;
      const willRegroup = st.rules.regroup && !p.gained && !sel.remove.size;
      const nw = pendingWalls(p), where = wallSpotText(p);
      const wallLine = !st.rules.walls ? '' : nw
        ? `<p class="wallnote on"><i class="wsw"></i><b>壁 ${nw}枚</b>　${where}が壁になります（次の手番から入れない）${p.wallDebt.length ? `<br><small>手放すで排除した初期タイル ${p.wallDebt.length}枚は，何も選ばなくても置かれます</small>` : ''}</p>`
        : `<p class="wallnote"><i class="wsw"></i>初期タイル（角が黒いタイル）を捨てると，${where}が壁になります．買ったタイルは壁になりません</p>`;
      return `<p class="rlead"><b>排除</b>するタイルを選んでください（この手番に盤へ置いたタイルから）</p>
        <div class="meters">${meterHTML('重さ', load, here.amount)}${meterHTML('枚数', chosen.length, here.count)}</div>
        ${stuck ? `<p class="hint show stuck">${stuck}</p>` : ''}
        <div class="chips pickable">${p.placed.map(pick).join('') || '<span class="muted">盤に置いたタイルがありません</span>'}</div>
        ${wallLine}
        ${stopperBlocked ? '<p class="why">止められたためらいは，この手番には捨てられません</p>' : ''}
        ${p.aside.length ? `<p class="muted small">脇のタイル（${p.aside.map(c => TILES[c.kind].name).join('・')}）は，この手番には排除できません</p>` : ''}
        ${canPickDiscard(p) ? `<p class="small"><b>捨て山からも選べます</b>（${p.trashDay ? 'ゴミの日' : '★大容量ゴミ袋'}．重さ・枚数はふつうどおり）</p><div class="chips pickable">${p.discard.map(pick).join('') || '<span class="muted">捨て山は空です</span>'}</div>` : ''}
        <button id="resolve" class="primary big wide" ${bad ? 'disabled' : ''}>${sel.remove.size ? `${sel.remove.size}枚排除して手番を終える${nw ? `（壁 ${nw}枚）` : ''}` : `${nothing ? '捨てられるものが無い．' : '何も捨てずに'}手番を終える${nw ? `（壁 ${nw}枚）` : ''}${willRegroup ? '（次の手番 手札+1）' : ''}`}</button>`;
    }
  }
}

function act(a: Action) {
  if (net) return send({ t: 'action', action: a });
  try { applyAction(s!, me, a); } catch (e) { alert((e as Error).message); }
  render();
}

function bindControls() {
  const q = <T extends HTMLElement>(x: string) => app.querySelector<T>(x);
  const each = (x: string, f: (el: HTMLElement) => void) => app.querySelectorAll<HTMLElement>(x).forEach(el => { el.onclick = () => f(el); });
  const dirOf = (v: string | undefined): Dir | null => (v === 'U' || v === 'R' ? v : null);
  q('#again')?.addEventListener('click', () => {
    if (net) return send({ t: 'restart', rules: { regroup: s?.rules.regroup ?? regroupOn(), walls: s?.rules.walls ?? wallsOn() } });
    startLocal(s!.players[0].name, s!.rules.walls);
    render();
  });
  q('#tolobby')?.addEventListener('click', () => {
    if (net) return send({ t: 'toLobby' });
    s = null;
    render();
  });
  q('#declare')?.addEventListener('click', () => { declaring = true; sheetMin = false; render(); });
  q('#declareCancel')?.addEventListener('click', () => { declaring = false; render(); });
  q('#pass')?.addEventListener('click', () => { passing = true; render(); });
  q('#passCancel')?.addEventListener('click', () => { passing = false; render(); });
  each('[data-pass]', b => { const [x, y] = b.dataset.pass!.split(',').map(Number); passing = false; act({ type: 'pass', x, y }); });
  each('[data-fav]', b => { declaring = false; act({ type: 'declare', fav: (b.dataset.fav || null) as Kind | null }); });
  q('#draw')?.addEventListener('click', () => act({ type: 'draw' }));
  q('#stop')?.addEventListener('click', () => act({ type: 'stop' }));
  q('#useBack')?.addEventListener('click', () => act({ type: 'face', side: 'back' }));
  q('#letgoSkip')?.addEventListener('click', () => act({ type: 'letgo', id: null }));
  each('[data-dir]', b => act({ type: 'face', side: 'front', dir: dirOf(b.dataset.dir) }));
  each('[data-both]', b => act({ type: 'face', side: 'both', dir: dirOf(b.dataset.both) }));
  each('[data-play]', b => act({ type: 'play', id: +b.dataset.play! }));
  each('[data-letgo]', b => act({ type: 'letgo', id: +b.dataset.letgo! }));
  each('[data-add]', b => { sel.buy.push(b.dataset.add as Kind); render(); });
  each('[data-sub]', b => { const i = sel.buy.lastIndexOf(b.dataset.sub as Kind); if (i >= 0) sel.buy.splice(i, 1); render(); });
  each('[data-rm]', el => { const id = +el.dataset.rm!; if (sel.remove.has(id)) sel.remove.delete(id); else sel.remove.add(id); render(); });
  q('#resolve')?.addEventListener('click', () => act({ type: 'resolve', buy: [...sel.buy], remove: [...sel.remove] }));
}

function botStep() {
  if (!s || s.phase !== 'play' || !cur().isBot) return;
  try { applyAction(s, s.current, chooseAction(s)); } catch (e) { console.error('ボットの手が規則に合いません', e); return; }
  render();
}

// ---- 自分の番の合図（タブの題名・大きな表示・音・振動） ----

const soundOn = () => store.get('sound') !== 'off';
let wasMine = false;
let actx: AudioContext | null = null;

function notifyTurn(mine: boolean) {
  document.title = mine ? `あなたの番です｜${TITLE}` : s?.phase === 'over' ? `ゲーム終了｜${TITLE}` : TITLE;
  if (mine && !wasMine) {
    const el = document.createElement('div');
    el.className = 'splash';
    el.textContent = 'あなたの番';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1100);
    try { navigator.vibrate?.(120); } catch { /* 対応していない端末 */ }
    if (soundOn()) {
      try {
        actx ??= new AudioContext();
        const t0 = actx.currentTime;
        [660, 880].forEach((f, i) => {
          const o = actx!.createOscillator(), g = actx!.createGain();
          o.frequency.value = f; o.type = 'sine';
          g.gain.setValueAtTime(0.0001, t0 + i * 0.13);
          g.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.13 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.13 + 0.22);
          o.connect(g).connect(actx!.destination);
          o.start(t0 + i * 0.13); o.stop(t0 + i * 0.13 + 0.25);
        });
      } catch { /* 音が出せなくても遊べる */ }
    }
  }
  wasMine = mine;
}

// 開発中だけ：ブラウザのコンソールや確認用のスクリプトから場面を作れるようにする
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__v10 = { get s() { return s; }, set s(v: State | null) { s = v; }, render, newGame, applyAction };

// ?room=XXXX で開かれたら，そのまま部屋に入る（名前は待合室で決める）
const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom) goOnline(initialRoom, store.get('name') ?? '');
else render();

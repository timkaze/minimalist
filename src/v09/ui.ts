// オーバーレイ版 v0.9（試作）の画面：ローカル（ボットと）とオンライン（部屋コードで人と）
//   引いたタイルは「表で盤に置く（矢印で動く）」か「裏で脇に置く（効果を使う）」を選ぶ．盤の下に，脇のタイルと手札を並べる

import '../overlay/ui.css';
import './ui.css';
import { ARROW, Dir, FAVS, KIND_ORDER, Kind, MARKET_TILES, STARTING_BAG, TILES, dirsText } from './tiles';
import { MAX_SEATS, RoomInfo, ServerMsg } from './protocol';
import {
  Action, FLUSH_COST, Fx, Player, Pos, State, Tile, X_MAX, X_MIN, Y_MAX, Y_MIN, applyAction, asideCount, asideSum, canBuyAt, canDraw, canDropAt,
  discardLimit, favCost, freeDiscards, fxAt, hereFx, inBoard, isSpecial, mustDraw, newGame, ownedTiles, printedFx, removeLoad, samePos, step,
} from './engine';
import { BOT_LABELS, DEFAULT_BOT, chooseAction } from './bot';
import { randomSeed } from '../engine/rng';

const app = document.getElementById('app')!;
const TITLE = 'ミニマリスト v0.9 試作';
const store = {
  get: (k: string) => { try { return localStorage.getItem(`v09.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`v09.${k}`, v); } catch { /* 保存できなくても遊べる */ } },
};

let s: State | null = null;
let me = 0;
let timer = 0;
const sel = { buy: [] as Kind[], remove: new Set<number>() };
const clearSel = () => { sel.buy = []; sel.remove.clear(); };
let localBots = 2;
const localSetup = (name: string) => [{ name }, ...Array.from({ length: localBots }, (_, i) => ({ name: `${BOT_LABELS[DEFAULT_BOT]}${i + 1}`, isBot: true, botType: DEFAULT_BOT }))];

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
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v09/${n.code}/ws`);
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

// ---- タイルの見た目 ----

/**
 * タイル1枚．表：辺に矢印，中央に「裏」の効果の短い名前（裏があるとき）．裏（脇に置いたとき）：効果の短い名前だけ
 * 四隅：左上＝コスト（盤の上では置いた順），右上＝枚数，左下＝捨てる重さ，右下＝排除の条件（理n）
 */
function tileHTML(kind: Kind, o: { side?: 'front' | 'back'; cls?: string; attr?: string; seq?: number; stack?: number; count?: number; cost?: boolean } = {}): string {
  const d = TILES[kind];
  const cost = o.cost && d.cost !== null ? `<span class="c-cost" title="取得コスト">${d.cost}</span>` : '';
  if (d.perm) {
    const need = o.cost && d.buyNeed ? `<span class="c-imp" title="衝動${d.buyNeed}以上の列で取得">衝${d.buyNeed}</span>` : o.cost && d.calmNeed ? `<span class="c-imp calm" title="理性${d.calmNeed}以上の列で取得">理${d.calmNeed}</span>` : '';
    return `<div class="tile v9 k-perm ${o.cls ?? ''}" ${o.attr ?? ''} data-k="${kind}"><span class="star">★</span>${bigHTML(d.face ?? [])}<span class="nm">${d.name}</span>${cost}${need}</div>`;
  }
  const back = o.side === 'back' && !!d.back;
  const tl = o.seq ? `<span class="seq">${o.seq}</span>` : cost;
  const tr = (o.stack ?? 0) > 1 ? `<span class="stk">${o.stack}枚</span>` : (o.count ?? 0) > 1 ? `<span class="cnt">×${o.count}</span>` : '';
  const bl = `<span class="c-w" title="捨てる重さ">重${d.weight}</span>`;
  const br = d.dropNeed ? `<span class="c-calm" title="理性${d.dropNeed}以上の列で排除">理${d.dropNeed}</span>` : '';
  // 脇に置いた裏：全面が紫で，効果だけを大きく
  if (back) return `<div class="tile v9 k-back ${o.cls ?? ''}" ${o.attr ?? ''} data-k="${kind}">${bigHTML(d.back!.lines)}${tl}${tr}${bl}${br}</div>`;
  // 表：辺に矢印．中央は，表の効果（ためらい）／裏の効果（紫の枠）／どちらも無ければ名前を小さく
  const center = (d.face ? `<span class="fe">${bigHTML(d.face)}</span>` : '') + (d.back ? `<span class="bk"><i>裏</i>${bigHTML(d.back.lines)}</span>` : '') || `<span class="nm">${d.name}</span>`;
  const arrows = d.dirs.map(x => `<i class="ar ${x}"></i>`).join('');
  return `<div class="tile v9 k-front ${d.dirs.map(x => `a${x}`).join(' ')} ${o.cls ?? ''}" ${o.attr ?? ''} data-k="${kind}">${arrows}${center}${tl}${tr}${bl}${br}</div>`;
}

/** タイルに大きく書く文字．一番長い行の文字数で大きさを決める（l2〜l4） */
function bigHTML(lines: string[]): string {
  const n = Math.min(4, Math.max(2, ...lines.map(l => [...l].length)));
  return `<span class="lines l${n}">${lines.map(l => `<span>${l}</span>`).join('')}</span>`;
}

const tileText = (kind: Kind): string => {
  const d = TILES[kind];
  if (d.perm) return d.note ?? '';
  const front = `表：${dirsText(d.dirs)}へ1マス${kind === 'HES' ? '．出た先で必ず止まる' : ''}`;
  return `${front}／${d.back ? `裏：${d.back.text}` : '裏なし'}`;
};

/** 効果つきの説明カード（市場・開始画面・タップで出る説明） */
function infoHTML(kind: Kind, extra = '', count = 0): string {
  const d = TILES[kind];
  const badges = [
    d.cost !== null ? `<span class="badge bc">コスト${d.cost}</span>` : '<span class="badge">初期</span>',
    !d.perm ? `<span class="badge w">重さ${d.weight}</span>` : '',
    d.buyNeed ? `<span class="badge imp">衝動${d.buyNeed}で取得</span>` : '',
    d.calmNeed ? `<span class="badge calm">理性${d.calmNeed}で取得</span>` : '',
    d.dropNeed ? `<span class="badge calm">理性${d.dropNeed}で排除</span>` : '',
  ].join('');
  return `<div class="info ${d.perm ? 'perm' : ''}">${tileHTML(kind, { count, cost: true })}
    <div class="it"><div class="in"><b>${d.perm ? '★' : ''}${d.name}</b></div>
      <div class="id">${esc(tileText(kind))}</div><div class="ib">${badges}</div>${extra}</div></div>`;
}

/** タイルを種類ごとにまとめた小さな一覧（袋・捨て山） */
function chipsHTML(tiles: Tile[]): string {
  const counts = new Map<Kind, number>();
  for (const t of tiles) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]))
    .map(([k, n]) => tileHTML(k, { count: n, cls: 'chip' })).join('') || '<span class="muted">なし</span>';
}

function rulesHTML() {
  return `<ul class="rules">
    <li>手番は START から．袋からタイルを1枚引きます（少なくとも1枚は袋から引く）</li>
    <li>引いたタイルは<b>表</b>か<b>裏</b>で使います．<b>表</b>：今いるマスに置いて，矢印の向きへ1マス出る．<b>裏</b>：盤の脇に置いて，効果を使う（動かない．その手番は排除できない）．裏の無いタイルは表だけ</li>
    <li>好きなところで止めます．止まったマスが<b class="cb">額</b>なら，その額まで市場から取得（取得したタイルは<b>袋</b>に入る）．<b class="cr">量</b>なら，重さの合計がその量まで，<b>この手番に盤へ置いたタイル</b>を排除</li>
    <li><b>自分が置いたタイルの上で止まったら効果なし</b>（引き返したり，盤の端で動けなかったりすると起きます）</li>
    <li><b>ためらい</b>を置いたら，出た先で必ず止まります．<b>決心</b>を裏で脇に置いてあれば，1枚だけ止まらずに通り抜けられます</li>
    <li>排除の条件「理n」：理性n以上の列で止まらないと排除できません（ためらい・ガラクタは理1）</li>
    <li>一番下の行の量のマスでは，捨て山からも1枚排除できます（重さは数えない．条件はかかる）．★大容量ゴミ袋があれば，量のマスならどこでも，捨て山のタイルを盤のタイルと同じように排除できます（重さは数える）</li>
    <li><b>手札</b>：「寄り道」「冷静」の裏や★とっておきで持ったタイルは，手番中いつでも出せます．残った手札は手番の終わりに捨て山へ</li>
    <li>手番の終わりに，盤・脇・手札のタイルは捨て山へ．袋が空になったら捨て山を袋に戻します</li>
    <li>★お気に入りは，はじめから全部並んでいます（各1枚．先に取った人のもの）．取得したら自分の前に置き，効果がずっと続きます（袋に入らない）</li>
    <li>4人で遊ぶときは，後手の初手のおまけがあります：3番手は額 +1，4番手は額 +2（最初の手番で額のマスに止まったときだけ）</li>
    <li>タイルが0枚になったら達成．そのラウンドの最後まで遊び，排除した枚数が多い人の勝ち（同じならお気に入りのコストの合計）</li>
    <li>v0.8 との違い：決心チップ・目標・福袋・運試し・動かないタイル・置いたマスの効果はありません</li>
  </ul>`;
}

const tileListHTML = () => `<div class="grid">${[...STARTING_BAG.map(x => x[0]), ...MARKET_TILES, ...FAVS].map(k => infoHTML(k, '', STARTING_BAG.find(x => x[0] === k)?.[1] ?? 0)).join('')}</div>`;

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
    <h1 class="logo">部屋 <span>${esc(room.code)}</span></h1>
    <p>この URL を送ると一緒に遊べます<br><input class="link" readonly value="${esc(link)}"> <button id="copy">コピー</button></p>
    ${room.you >= 0 ? `<section class="box ${named ? '' : 'attn'}"><div class="myname"><label>あなたの名前 <input id="myname" maxlength="12" value="${esc(nameDraft ?? (named ? room.seats[room.you].name : ''))}" placeholder="名前を入力"></label>
      <button id="rename" class="primary">${named ? '変更' : '決定'}</button>${named ? '' : '<span class="hint">名前を決めてください</span>'}</div></section>` : ''}
    <h3>参加者（${room.seats.length}/${MAX_SEATS}）</h3>
    <ul class="seats">${room.seats.map((x, i) => `<li class="${i === room.you ? 'you' : ''}"><span class="dot p${i}"></span>${esc(x.name)}${i === room.you ? '（あなた）' : ''}${x.isBot || x.connected ? '' : ' <span class="muted">（切断中）</span>'}
      ${room.isHost && i !== room.you ? `<button data-remove="${i}">外す</button>` : ''}</li>`).join('')}</ul>
    ${room.you < 0 ? '<p class="muted">満席か，すでに始まっているため観戦になります</p>' : ''}
    ${room.isHost ? `
      <p><button id="addBot" ${room.seats.length >= MAX_SEATS ? 'disabled' : ''}>ボットを追加</button></p>
      <button id="start" class="primary big" ${room.seats.length < 2 ? 'disabled' : ''}>ゲーム開始</button>
      ${room.seats.length < 2 ? '<p class="muted">2人以上（ボットを含む）で始められます</p>' : ''}`
    : '<p class="muted">ホストが開始するのを待っています…</p>'}
    <p><button id="back">部屋を出る</button></p>
    <details class="fold" open><summary>タイルの効果</summary>${tileListHTML()}</details>
    <details class="fold"><summary>ルールの要約</summary>${rulesHTML()}</details>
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
  app.querySelector<HTMLButtonElement>('#copy')?.addEventListener('click', () => navigator.clipboard?.writeText(link));
  app.querySelector<HTMLButtonElement>('#addBot')?.addEventListener('click', () => send({ t: 'addBot' }));
  app.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(b => b.onclick = () => send({ t: 'removeSeat', seat: +b.dataset.remove! }));
  app.querySelector<HTMLButtonElement>('#start')?.addEventListener('click', () => send({ t: 'start' }));
}

function bindBack() {
  app.querySelector<HTMLButtonElement>('#back')?.addEventListener('click', () => { leaveOnline(); render(); });
}

// ---- 開始画面 ----

function setup() {
  clearTimeout(timer);
  me = 0;
  document.title = TITLE;
  const savedBots = +(store.get('bots') ?? '2') || 2;
  app.innerHTML = `
  <main class="setup">
    <h1 class="logo">ミニマリスト <span>v0.9 試作</span></h1>
    <p class="lead">邪魔なタイルに縛られる窮屈さを，袋の中身の工夫で乗り越える．
      引いたタイルは<b>表</b>で盤に置いて進むか，<b>裏</b>で脇に置いて効果を使うか．
      <b class="cb">額</b>のマスで取得，<b class="cr">量</b>のマスで排除．タイルを0枚にしたら達成．</p>
    <section class="box"><label>あなたの名前 <input id="name" value="${esc(store.get('name') ?? '')}" maxlength="12" placeholder="名前を入力"></label></section>
    <section class="box">
      <h3>ボットと遊ぶ（この端末だけ）</h3>
      <label>ボットの数 <select id="nbots">${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === savedBots ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <button id="start" class="primary big">はじめる</button>
    </section>
    <section class="box">
      <h3>人と遊ぶ（オンライン）</h3>
      <p class="muted">部屋を作って URL を送るか，教えてもらった部屋コードで入ります</p>
      <button id="create" class="primary">部屋を作る</button>
      <span class="join"><input id="code" maxlength="8" placeholder="部屋コード" value="${esc(new URLSearchParams(location.search).get('room') ?? '')}"> <button id="join">入る</button></span>
    </section>
    <details class="fold" open><summary>ルールの要約</summary>${rulesHTML()}</details>
    <details class="fold"><summary>タイルの効果（初期の袋・市場・お気に入り）</summary>${tileListHTML()}</details>
  </main>`;
  const rawName = () => app.querySelector<HTMLInputElement>('#name')!.value.trim();
  app.querySelector<HTMLButtonElement>('#create')!.onclick = () => {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    goOnline(Array.from({ length: 5 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''), rawName());
  };
  app.querySelector<HTMLButtonElement>('#join')!.onclick = () => goOnline(app.querySelector<HTMLInputElement>('#code')!.value, rawName());
  app.querySelector<HTMLButtonElement>('#start')!.onclick = () => {
    const name = rawName() || 'あなた';
    localBots = +app.querySelector<HTMLSelectElement>('#nbots')!.value;
    store.set('name', name);
    store.set('bots', String(localBots));
    s = newGame(localSetup(name), randomSeed());
    clearSel();
    render();
  };
}

// ---- ゲーム画面 ----

const cur = () => s!.players[s!.current];
const colLabel = (x: number) => (x < 0 ? `理性${-x}` : x > 0 ? `衝動${x}` : '中');
const rowLabel = (y: number) => (y > 0 ? `物欲${y}` : y < 0 ? `捨欲${-y}` : '中央');
const fxWord = (fx: Fx) => (fx.kind === 'buy' ? `額${fx.amount}で取得` : fx.kind === 'remove' ? `量${fx.amount}で排除` : '効果なし');
const stackAt = (p: Player, pos: Pos) => p.placed.filter(c => samePos(c.pos, pos));

let lastTopId = 0;

function boardHTML(p: Player, mine: boolean): string {
  const st = s!;
  const active = st.phase === 'play';
  const picks: { pos: Pos; dir: Dir }[] = [];
  if (mine && st.turn === 'face' && p.pending) for (const d of TILES[p.pending.kind].dirs) { const n = step(p.pos, d); if (inBoard(n)) picks.push({ pos: n, dir: d }); }
  const newest = p.placed[p.placed.length - 1];
  const isNew = !!newest && newest.id !== lastTopId;
  lastTopId = newest?.id ?? 0;
  let h = `<div class="board ${mine ? 'mine' : ''}" style="--rows:${Y_MAX - Y_MIN + 1}"><div class="corner"></div>`;
  for (let x = X_MIN; x <= X_MAX; x++) h += `<div class="colh ${x < 0 ? 'calm' : x > 0 ? 'imp' : ''}" style="--a:${Math.abs(x) / 3}">${colLabel(x)}</div>`;
  for (let y = Y_MAX; y >= Y_MIN; y--) {
    h += `<div class="rowh ${y > 0 ? 'buy' : y < 0 ? 'remove' : ''}" ${y === Y_MIN ? 'title="一番下の行：捨て山からも1枚排除できる"' : ''}>${y === 0 ? '' : y > 0 ? '物欲' : '捨欲'}</div>`;
    for (let x = X_MIN; x <= X_MAX; x++) {
      const pos = { x, y };
      const pf = printedFx(pos);
      const stack = stackAt(p, pos);
      const top = stack[stack.length - 1];
      const here = active && samePos(p.pos, pos);
      const pick = picks.find(c => samePos(c.pos, pos));
      const cls = ['cell', pf.kind, here ? 'here' : '', pick ? 'pick' : '', x === 0 && y === 0 ? 'start' : '', isSpecial(pos) ? 'special' : ''].join(' ');
      const printed = x === 0 && y === 0 ? '<span class="pf st">START</span>' : pf.kind === 'none' ? '' : `<span class="pf"><small>${pf.kind === 'buy' ? '額' : '量'}</small>${pf.amount}</span>`;
      const tile = top ? tileHTML(top.kind, { seq: p.placed.indexOf(top) + 1, stack: stack.length, cls: `${stack.length > 1 ? 'stacked' : ''} ${isNew && top === newest ? 'new' : ''} ${top.on ? 'on2' : ''}` }) : '';
      h += `<div class="${cls}" style="--a:${Math.min(1, 0.16 + pf.amount * 0.12)}" ${pick ? `data-dir="${pick.dir}"` : ''}>${printed}${tile}
        ${here ? `<span class="herebadge">${st.turn === 'face' ? '出る向きを選ぶ' : 'いまここ'}</span>` : ''}${pick ? `<span class="pickar">${ARROW[pick.dir]}</span>` : ''}</div>`;
    }
  }
  return h + '</div>';
}

/** 盤の下：脇に置いたタイル（裏）と手札 */
function trayHTML(p: Player, mine: boolean): string {
  const st = s!;
  const canPlay = mine && st.turn === 'move';
  const aside = p.aside.map(c => tileHTML(c.kind, { side: 'back', cls: 'chip' })).join('') || '<span class="muted">なし</span>';
  const hand = p.hand.map(c => tileHTML(c.kind, { cls: 'chip', attr: canPlay ? `data-play="${c.id}"` : '' })).join('') || '<span class="muted">なし</span>';
  return `<div class="tray"><div class="trayrow"><span class="tl">脇<small>この手番は捨てられない</small></span><div class="chips">${aside}</div></div>
    <div class="trayrow ${canPlay && p.hand.length ? 'pickable' : ''}"><span class="tl">手札<small>${canPlay && p.hand.length ? 'タップで出す' : '手番中いつでも出せる'}</small></span><div class="chips">${hand}</div></div></div>`;
}

/** 「今止めるとどのマスの効果か」をいつも出す */
function hereHTML(p: Player): string {
  const st = s!;
  const fx = hereFx(p);
  const onOwn = p.placed.some(c => samePos(c.pos, p.pos));
  const add = fx.kind === 'buy' ? asideSum(p, 'buy') : fx.kind === 'remove' ? asideSum(p, 'rem') : 0;
  const first = fx.kind === 'buy' ? p.firstBonus : 0;
  const src = onOwn ? '自分のタイルの上' : p.pos.x === 0 && p.pos.y === 0 ? 'START' : `盤の印刷${add ? `＋脇 ${add}` : ''}${first ? `＋初手のおまけ ${first}` : ''}`;
  const extra = asideCount(p, 'hes') ? '決心あり' : '';
  return `<div class="herebox ${fx.kind}"><span class="hl">${st.turn === 'resolve' ? '止まったマス' : 'いま止めると'}</span>
    <span class="hv">${fxWord(fx)}</span><span class="hs">${colLabel(p.pos.x)}・${rowLabel(p.pos.y)}／${src}${extra ? `／${extra}` : ''}</span></div>`;
}

/** left：取得フェイズで残っている額（これより高いタイルは暗くする） */
function marketHTML(buying: boolean, x = 0, left = Infinity): string {
  const st = s!;
  const row = (kind: Kind, n: number, label: string) => {
    const chosen = sel.buy.filter(y => y === kind).length;
    const d = TILES[kind];
    const ok = canBuyAt(kind, x) && !(d.perm && (cur().perms.includes(kind) || chosen > 0)) && (d.cost ?? 99) <= left;
    const ctl = buying ? `<span class="pm"><button data-sub="${kind}" ${chosen ? '' : 'disabled'}>−</button><b>${chosen}</b><button data-add="${kind}" ${n - chosen <= 0 || !ok ? 'disabled' : ''}>＋</button></span>` : '';
    return `<div class="mk ${chosen ? 'on' : ''} ${n <= 0 ? 'out' : ''} ${buying && !ok && !chosen ? 'no' : ''}">${infoHTML(kind, `<div class="stock">${label}${ctl}</div>`)}</div>`;
  };
  return `${st.favShown.map(k => row(k, 1, st.favQueue.length ? `並び（山 ${st.favQueue.length}枚）` : '残り1')).join('')}${MARKET_TILES.map(k => row(k, st.market[k] ?? 0, `残り${st.market[k] ?? 0}`)).join('')}`;
}

/** 向きの選択：十字キーの並び */
function dpadHTML(dirs: Dir[], sub: (d: Dir) => string, attr = 'data-dir'): string {
  const rows = (['U', 'LR', 'D'] as const).map(r => dirs.filter(d => r.includes(d))).filter(r => r.length);
  const col: Record<Dir, number> = { U: 2, D: 2, L: 1, R: 3 };
  return `<div class="dpad">${rows.map((r, i) => r.map(d => `<button ${attr}="${d}" class="dirbtn" style="grid-row:${i + 1};grid-column:${col[d]}"><b>${ARROW[d]}</b><small>${esc(sub(d))}</small></button>`).join('')).join('')}</div>`;
}

const TURN_TEXT: Record<State['turn'], string> = { dig: '掘り出し物を選ぶ', move: 'タイルを引くか，止める', face: '表か裏かを選ぶ', compare: '使う1枚を選ぶ', letgo: '捨て山から排除する1枚を選ぶ', resolve: '止まったマスの効果を使う' };

function turnBanner(): string {
  const st = s!;
  if (st.phase === 'over') return `<div class="banner over">ゲーム終了</div>`;
  const p = cur();
  if (st.current === me) return `<div class="banner mine"><span class="tri">▶</span> あなたの番です <small class="lap">${st.round}周目</small><small>${TURN_TEXT[st.turn]}</small></div>`;
  return `<div class="banner"><span class="dot p${st.current}"></span>${esc(p.name)}の番 <small class="lap">${st.round}周目</small><small>${me >= 0 ? `あなたの番まであと${(me - st.current + st.players.length) % st.players.length}人` : '観戦中'}</small></div>`;
}

const wn = (wide: string, narrow: string) => `<span class="on-wide">${wide}</span><span class="on-narrow">${narrow}</span>`;
const turnsText = (st: State, i: number) => (st.phase === 'over' ? `${st.round}回手番` : i === st.current ? `${st.round}回目の手番中` : `手番${st.round - 1 + (i < st.current ? 1 : 0)}回済`);
const isPhone = () => window.matchMedia('(max-width: 600px)').matches;
/** スマホで盤の上と下に取られる高さ（盤はこれを引いた残りに収める．overlay/ui.css） */
const chromePx = (st: State) => 34 + (st.log.length > 1 ? 21 : 0) + 6 + Math.ceil(st.players.length / 4) * 44 + 30 + 102 + 74;

let scrollKey = '';
function autoScroll(st: State, mine: boolean) {
  const key = mine ? `${st.round}-${st.current}` : '';
  if (key === scrollKey) return;
  scrollKey = key;
  const header = app.querySelector<HTMLElement>('header');
  if (mine && isPhone() && header) window.scrollTo({ top: header.offsetHeight, behavior: 'smooth' });
}

let sheetMin = false;
let lastScene = '';
const secOpen: Record<string, boolean> = {};
const secIsOpen = (id: string) => !isPhone() || (secOpen[id] ?? (id !== 'market' && id !== 'log'));

// ---- タップで説明 ----

let tipEl: HTMLElement | null = null;
let tipKey = '';
const closeTip = () => { tipEl?.remove(); tipEl = null; tipKey = ''; };

function seatTipHTML(i: number): string {
  const st = s!, q = st.players[i];
  return `<div class="th"><span class="dot p${i}"></span><b>${esc(q.name)}</b>${i === me ? '（あなた）' : ''}${q.finished ? ' ✓達成' : ''}　<span class="muted">${turnsText(st, i)}</span></div>
    <div>持ち物 <b>${ownedTiles(q).length}</b>枚・排除 <b>${q.removed}</b>枚</div>
    <div class="chips">${chipsHTML(ownedTiles(q))}</div>
    ${q.perms.map(k => `<div class="tl"><b class="cg">★${TILES[k].name}</b>：${esc(TILES[k].note ?? '')}</div>`).join('')}`;
}

function tipFor(target: Element): { key: string; html: string } | null {
  if (target.closest('button, a, input, select, summary, [data-dir], [data-both], [data-rm], [data-play], [data-dig], [data-pick], [data-letgo], .tip')) return null;
  const tile = target.closest<HTMLElement>('.tile[data-k]');
  if (tile) {
    const kind = tile.dataset.k as Kind;
    return { key: `tile:${kind}:${tile.closest('.cell') ? 'board' : ''}`, html: `${infoHTML(kind)}<div class="muted tl">${TILES[kind].perm ? 'お気に入り：取得したら自分の前に置き，効果がずっと続く' : 'タイルの四隅：左上＝コスト（盤の上では置いた順）／左下＝捨てる重さ／右下＝排除の条件'}</div>` };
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

function render() {
  if (!s) notifyTurn(false);
  if (net && !s) return lobby();
  if (!s) return setup();
  const st = s;
  const p = cur();
  const mine = st.current === me && st.phase === 'play';
  const human = me >= 0 ? st.players[me] : null;
  notifyTurn(mine);
  // スマホ：引く・止める・面と向きの選択は画面の下に固定．一覧から選ぶ場面と，止まったあとは下から出るパネル
  const acting = mine && (st.turn === 'move' || st.turn === 'face');
  const sheet = mine && !acting;
  const scene = `${st.round}-${st.current}-${st.turn}-${st.phase}`;
  if (scene !== lastScene) {
    sheetMin = false;
    clearSel();
  }
  const KEEP = ['.panel', '.panel .market'];
  const kept = scene === lastScene ? KEEP.map(q => app.querySelector(q)?.scrollTop ?? 0) : [];
  lastScene = scene;
  const sec = (id: string, title: string, body: string) => `<details class="sec" data-sec="${id}" ${secIsOpen(id) ? 'open' : ''}><summary><h3>${title}</h3></summary>${body}</details>`;
  app.innerHTML = `
  <header><b class="logo sm">ミニマリスト <span>v0.9 試作</span></b> <span class="round" title="全員が1回ずつ手番をすると1周">${st.round}周目</span>
    ${net ? `<span class="muted">部屋 ${esc(net.code)}</span>` : ''}
    <button id="sound" title="自分の番の合図音">${soundOn() ? '🔔 音あり' : '🔕 音なし'}</button>
    <button id="quit">${net ? '部屋を出る' : 'やめる'}</button></header>
  ${turnBanner()}
  ${st.log.length > 1 ? `<div class="lastlog" title="${esc(st.log[st.log.length - 1])}">直前：${esc(st.log[st.log.length - 1])}</div>` : ''}
  <div class="seatsbar">${st.players.map((q, i) => `<div class="seat ${i === st.current && st.phase === 'play' ? 'now' : ''} ${i === me ? 'you' : ''}" data-seat="${i}">
      <span class="dot p${i}"></span><b>${esc(q.name)}</b>${i === me ? '<em>あなた</em>' : ''}${q.finished ? ' ✓' : ''}${st.winners.includes(i) ? ' 🏆' : ''}
      <small class="tn">${turnsText(st, i)}</small>
      <small>${q.firstBonus ? `<span class="cb" title="後手の初手のおまけ：最初の手番だけ，止まった額のマスの額 +${q.firstBonus}">初手 額+${q.firstBonus}</span>・` : ''}${wn('持ち物', '持')}${ownedTiles(q).length}・${wn('排除', '除')}${q.removed}${q.perms.length ? `・★${wn(q.perms.map(k => TILES[k].name).join('・'), String(q.perms.length))}` : ''}</small></div>`).join('')}</div>
  <main class="game ${mine ? 'myturn' : ''} ${acting ? 'acting' : ''} ${sheet ? 'sheeting' : ''} ${st.phase === 'over' ? 'over' : ''}" style="--chrome:${chromePx(st)}px">
    <section class="left">
      <div class="who"><span class="dot p${st.current}"></span>${st.phase === 'over' ? '最後の盤' : mine ? 'あなたの盤' : `${esc(p.name)}の盤`}　<span class="bagline">袋 <b>${p.bag.length}</b>　捨て山 <b>${p.discard.length}</b>　盤 <b>${p.placed.length}</b>　脇 <b>${p.aside.length}</b>　手札 <b>${p.hand.length}</b></span></div>
      ${boardHTML(p, mine)}
      ${st.phase === 'play' ? trayHTML(p, mine) + hereHTML(p) : ''}
    </section>
    <section class="right">
      <div class="panel ${mine ? 'mine' : ''} ${acting ? 'act' : ''} ${sheet ? 'sheet' : ''} ${sheet && sheetMin ? 'min' : ''}">${mine ? `<div class="sheethead">${hereHTML(p)}${sheet ? `<button id="sheetToggle">${sheetMin ? '▲ 開く' : '▼ 盤を見る'}</button>` : ''}</div>` : ''}${controlsHTML()}</div>
      ${human ? `${sec('bag', `あなたの袋 <small>${human.bag.length}枚（引く順番はわからない）</small>`, `<div class="chips">${chipsHTML(human.bag)}</div>`)}
        ${sec('discard', `あなたの捨て山 <small>${human.discard.length}枚</small>`, `<div class="chips">${chipsHTML(human.discard)}</div>`)}
        ${human.perms.length ? sec('favs', 'あなたのお気に入り', `<div class="grid">${human.perms.map(k => infoHTML(k)).join('')}</div>`) : ''}` : ''}
      ${!mine && st.phase === 'play' ? sec('other', `${esc(p.name)}の袋 <small>${p.bag.length}枚</small>`, `<div class="chips">${chipsHTML(p.bag)}</div>`) : ''}
      ${sec('market', '市場', `<div class="market">${marketHTML(false)}</div>`)}
      ${sec('log', '記録', `<ol class="log">${st.log.slice(-14).reverse().map(l => `<li>${esc(l)}</li>`).join('')}</ol>`)}
      <details class="fold"><summary>ルールの要約</summary>${rulesHTML()}</details>
    </section>
  </main>`;
  app.querySelector<HTMLButtonElement>('#quit')!.onclick = () => { if (s?.phase === 'over' || confirm(net ? '部屋を出ますか？（あとで同じ URL から戻れます）' : 'ゲームをやめますか？')) { leaveOnline(); s = null; render(); } };
  app.querySelector<HTMLButtonElement>('#sound')!.onclick = () => { store.set('sound', soundOn() ? 'off' : 'on'); render(); };
  bindControls();
  kept.forEach((y, i) => { const el = app.querySelector(KEEP[i]); if (el && y) el.scrollTop = y; });
  app.querySelector<HTMLButtonElement>('#sheetToggle')?.addEventListener('click', () => { sheetMin = !sheetMin; render(); });
  app.querySelectorAll<HTMLDetailsElement>('details.sec').forEach(d => d.addEventListener('toggle', () => { if (isPhone()) secOpen[d.dataset.sec!] = d.open; }));
  autoScroll(st, mine);
  if (!net && st.phase === 'play' && cur().isBot) {
    clearTimeout(timer);
    timer = window.setTimeout(botStep, st.turn === 'resolve' ? 900 : 500);
  }
}

function controlsHTML(): string {
  const st = s!;
  if (st.phase === 'over') {
    const host = !net || net.room?.isHost;
    return `<p class="big">${st.winners.length ? `${st.winners.map(i => esc(st.players[i].name)).join('・')}の${st.winners.length > 1 ? '共同勝利' : '勝利'}！` : '引き分け（60周で終わらず）'}</p>
      <div class="finalall">${st.players.map((q, i) => `<div class="fin ${st.winners.includes(i) ? 'win' : ''}">
        <div class="fh"><span class="dot p${i}"></span><b>${esc(q.name)}</b>${st.winners.includes(i) ? ' 🏆' : ''}　排除${q.removed}枚・お気に入り${favCost(q)}</div>
        <div class="fl"><span class="muted">残り${ownedTiles(q).length}枚</span><div class="chips">${chipsHTML(ownedTiles(q))}</div></div>
        <div class="fl"><span class="muted">排除${q.gone.length}枚</span><div class="chips">${chipsHTML(q.gone)}</div></div>
        ${q.perms.length ? `<div class="fl"><span class="muted">お気に入り</span><div class="chips">${q.perms.map(k => tileHTML(k, { cls: 'chip' })).join('')}</div></div>` : ''}</div>`).join('')}</div>
      ${host ? `<button id="again" class="primary">もう一度</button> <button id="tolobby">${net ? '待合室へ' : '最初の画面へ'}</button>` : '<p class="muted">ホストが再戦を選べます</p>'}`;
  }
  const p = cur();
  if (st.current !== me) return `<p class="wait">${esc(p.name)}が${st.turn === 'resolve' ? '止まりました' : '考えています'}…</p>`;
  const here = hereFx(p);
  switch (st.turn) {
    case 'dig':
      return `<p>★<b>掘り出し物</b>：捨て山から1枚を選んで袋に戻せます</p>
        <div class="chips pickable">${p.discard.map(c => tileHTML(c.kind, { attr: `data-dig="${c.id}"` })).join('')}</div>
        <button id="digSkip" class="big">戻さない</button>`;
    case 'move': {
      const can = canDraw(p), must = mustDraw(p);
      return `<p class="msg hint">${must ? '少なくとも1枚は袋から引きます' : `止めると<b>${fxWord(here)}</b>`}${p.hand.length ? '　手札は盤の下からタップで出せます' : ''}</p>
        <div class="actrow"><div class="btns"><button id="draw" class="primary big" ${can ? '' : 'disabled'}>タイルを引く<small>袋 ${p.bag.length}${p.bag.length ? '' : can ? '（捨て山を戻す）' : ''}</small></button></div>
        <div class="stopzone"><span class="muted">引かずに手番を切り上げる場合：</span><button id="stop" class="big stopbtn" ${must ? 'disabled' : ''}>ここで止める<small>${fxWord(here)}</small></button></div></div>`;
    }
    case 'face': {
      const tile = p.pending!, d = TILES[tile.kind];
      const dest = (dir: Dir) => { const n = step(p.pos, dir); return inBoard(n) ? fxWord(fxAt(p, n)) : '出られない（ここに残る）'; };
      const hes = tile.kind === 'HES' ? (asideCount(p, 'hes') ? '（決心で通り抜ける）' : '（出た先で止まる）') : '';
      return `<div class="facebox"><div class="pend">${tileHTML(tile.kind)}<span><b>${d.name}</b>${hes}</span></div>
        <div class="faceopts"><div class="fo"><span class="fl">表：盤に置いて出る</span>${dpadHTML(d.dirs, dest)}</div>
        ${d.back ? `<div class="fo"><span class="fl">裏：脇に置く</span><button id="useBack" class="backbtn"><b>${d.back.short}</b><small>${esc(d.back.text)}</small></button></div>` : ''}
        ${d.back && p.perms.includes('BOTH') ? `<div class="fo both"><span class="fl">★一石二鳥：裏（${d.back.short}）を使ってから，表で置いて出る</span>${dpadHTML(d.dirs, dest, 'data-both')}</div>` : ''}</div></div>`;
    }
    case 'compare':
      return `<p><b>見比べる</b>：使う1枚を選んでください（もう1枚は捨て山へ）</p>
        <div class="chips pickable">${p.reveal.map(c => tileHTML(c.kind, { attr: `data-pick="${c.id}"` })).join('')}</div>`;
    case 'letgo': {
      return `<p><b>手放す</b>：捨て山から排除する1枚を選んでください（重さは数えない．条件は今いる列＝${colLabel(p.pos.x)}で見る）</p>
        <div class="chips pickable">${p.discard.map(c => (canDropAt(c.kind, p.pos.x) ? tileHTML(c.kind, { attr: `data-letgo="${c.id}"` }) : tileHTML(c.kind, { cls: 'no' }))).join('')}</div>
        <button id="letgoSkip" class="big">排除しない</button>`;
    }
    case 'resolve': {
      if (here.kind === 'buy') {
        const total = sel.buy.reduce((n, k) => n + (TILES[k].cost ?? 0), 0) + p.flushSpent;
        const canFlush = st.favQueue.length > 0 && total + FLUSH_COST <= here.amount;
        return `<p><b class="cb">額 ${here.amount}</b>：取得するタイルを選んでください（袋に入ります）　<span class="meter ${total > here.amount ? 'over' : ''}">使用 ${total} / ${here.amount}${p.flushSpent ? `（流す ${p.flushSpent}）` : ''}</span></p>
          ${st.favQueue.length ? `<p class="flushbox">★お気に入りの並びを流す（並んだものを山の底へ，次を並べる）：<button id="flush" ${canFlush ? '' : 'disabled'}>額${FLUSH_COST}で流す</button></p>` : ''}
          <div class="market buying">${marketHTML(true, p.pos.x, here.amount - total)}</div>
          <button id="resolve" class="primary big" ${total > here.amount ? 'disabled' : ''}>${sel.buy.length ? '取得して手番を終える' : '何も取らずに手番を終える'}</button>`;
      }
      if (here.kind === 'remove') {
        const boardSel = p.placed.filter(c => sel.remove.has(c.id));
        const discSel = p.discard.filter(c => sel.remove.has(c.id));
        const free = freeDiscards(p, here), dn = discardLimit(p, here);
        const load = removeLoad(boardSel, discSel, free);
        const pick = (c: Tile) => (canDropAt(c.kind, p.pos.x) ? tileHTML(c.kind, { attr: `data-rm="${c.id}"`, cls: sel.remove.has(c.id) ? 'on' : '' }) : tileHTML(c.kind, { cls: 'no' }));
        const discText = dn === Infinity ? `★大容量ゴミ袋：捨て山のタイルも排除できます（重さは数える${free ? '．一番下の行なので，重い1枚は数えない' : ''}）` : `捨て山からも${dn}枚まで（重さは数えない）　<span class="meter ${discSel.length > dn ? 'over' : ''}">${discSel.length} / ${dn}</span>`;
        return `<p><b class="cr">量 ${here.amount}</b>：この手番に盤へ置いたタイルから排除するものを選んでください　<span class="meter ${load > here.amount ? 'over' : ''}">重さ ${load} / ${here.amount}</span></p>
          <div class="chips pickable">${p.placed.map(pick).join('') || '<span class="muted">盤に置いたタイルがありません</span>'}</div>
          ${p.aside.length ? `<p class="muted">脇のタイル（${p.aside.map(c => TILES[c.kind].name).join('・')}）は，この手番には排除できません</p>` : ''}
          ${dn ? `<p>${discText}</p><div class="chips pickable">${p.discard.map(pick).join('') || '<span class="muted">捨て山は空です</span>'}</div>` : ''}
          <button id="resolve" class="primary big" ${load > here.amount || discSel.length > dn ? 'disabled' : ''}>${sel.remove.size ? `${sel.remove.size}枚排除して手番を終える` : '何も捨てずに手番を終える'}</button>`;
      }
      return `<p>効果のないマスで止まりました${p.placed.some(c => samePos(c.pos, p.pos)) ? '（自分のタイルの上）' : ''}</p><button id="resolve" class="primary big" >手番を終える</button>`;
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
  q('#again')?.addEventListener('click', () => {
    if (net) return send({ t: 'restart' });
    s = newGame(localSetup(s!.players[0].name), randomSeed());
    clearSel();
    render();
  });
  q('#tolobby')?.addEventListener('click', () => {
    if (net) return send({ t: 'toLobby' });
    s = null;
    render();
  });
  q('#draw')?.addEventListener('click', () => act({ type: 'draw' }));
  q('#stop')?.addEventListener('click', () => act({ type: 'stop' }));
  q('#useBack')?.addEventListener('click', () => act({ type: 'face', side: 'back' }));
  q('#digSkip')?.addEventListener('click', () => act({ type: 'dig', id: null }));
  q('#letgoSkip')?.addEventListener('click', () => act({ type: 'letgo', id: null }));
  q('#flush')?.addEventListener('click', () => { sel.buy = []; act({ type: 'flush' }); });
  each('[data-dir]', b => act({ type: 'face', side: 'front', dir: b.dataset.dir as Dir }));
  each('[data-both]', b => act({ type: 'face', side: 'both', dir: b.dataset.both as Dir }));
  each('[data-play]', b => act({ type: 'play', id: +b.dataset.play! }));
  each('[data-dig]', b => act({ type: 'dig', id: +b.dataset.dig! }));
  each('[data-pick]', b => act({ type: 'pick', id: +b.dataset.pick! }));
  each('[data-letgo]', b => act({ type: 'letgo', id: +b.dataset.letgo! }));
  each('[data-add]', b => { sel.buy.push(b.dataset.add as Kind); render(); });
  each('[data-sub]', b => { const i = sel.buy.lastIndexOf(b.dataset.sub as Kind); if (i >= 0) sel.buy.splice(i, 1); render(); });
  const toggle = (set: Set<number>, id: number) => { if (set.has(id)) set.delete(id); else set.add(id); render(); };
  each('[data-rm]', el => toggle(sel.remove, +el.dataset.rm!));
  q('#resolve')?.addEventListener('click', () => act({ type: 'resolve', buy: [...sel.buy], remove: [...sel.remove] }));
}

function botStep() {
  if (!s || s.phase !== 'play' || !cur().isBot) return;
  applyAction(s, s.current, chooseAction(s));
  render();
}

// ---- 自分の番の合図（画面の帯・タブの題名・大きな表示・音・振動） ----

const soundOn = () => store.get('sound') !== 'off';
let wasMine = false;
let actx: AudioContext | null = null;

function notifyTurn(mine: boolean) {
  document.title = mine ? '▶ あなたの番です — ミニマリスト' : s?.phase === 'over' ? 'ゲーム終了 — ミニマリスト' : TITLE;
  document.body.classList.toggle('myturn', mine);
  if (mine && !wasMine) {
    const el = document.createElement('div');
    el.className = 'splash';
    el.textContent = 'あなたの番';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1500);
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

// ?room=XXXX で開かれたら，そのまま部屋に入る（名前は待合室で決める）
const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom) goOnline(initialRoom, store.get('name') ?? '');
else render();

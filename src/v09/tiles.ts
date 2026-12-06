// オーバーレイ版 v0.9（試作）のタイル．仕様：Memories/01_BoardGames/ミニマリスト_オーバーレイ版_ルール原本_v0.9_下書き.md
//   買うタイルは両面．表＝盤に置く（矢印で1マス動く．その手番に排除できる），裏＝脇に置く（効果を使う．動かない．その手番は排除できない）
//   初期のタイルと一部のタイルは裏が無い（表だけ）
//   コスト・数字・名前はどれも仮

export type Dir = 'U' | 'D' | 'L' | 'R';
export const DIRS: Dir[] = ['U', 'D', 'L', 'R'];
export const DELTA: Record<Dir, [number, number]> = { U: [0, 1], D: [0, -1], L: [-1, 0], R: [1, 0] };
export const ARROW: Record<Dir, string> = { U: '↑', D: '↓', L: '←', R: '→' };

export type Kind =
  | 'WANT' | 'DOUBT' | 'JUNK' | 'HES'                                   // 初期の袋（裏なし）
  | 'DOWN' | 'BREATH' | 'STRETCH' | 'FREE'                              // 裏なし（向きだけ）
  | 'RESOLVE' | 'TREAT' | 'DANSHARI' | 'CALM' | 'COMPARE' | 'MEMO' | 'LETGO' | 'DETOUR' // 両面
  | 'KEEP' | 'DIG' | 'BAG' | 'BOTH';                          // お気に入り（永続．袋に入らない）

/**
 * 裏（脇に置く）の効果
 *   hes：次のためらい1枚で止まらない（使ったらこのタイルを捨て山へ）
 *   buy / rem：止まったマスの額 / 量 +n
 *   draw1：袋から1枚引いて手札に持つ
 *   compare：袋から2枚めくり，1枚を使い，もう1枚は捨て山へ
 *   letgo：捨て山から1枚を排除（重さは数えない．条件は今いる列で見る）
 *   detour：袋から2枚引いて手札に持つ
 */
export type BackType = 'hes' | 'buy' | 'rem' | 'draw1' | 'compare' | 'letgo' | 'detour';
/** short：1行の短い言い方．lines：タイルに大きく書く文字（1行4文字まで・2行まで）．text：くわしい説明 */
export interface Back { type: BackType; n?: number; short: string; lines: string[]; text: string }

export interface TileDef {
  kind: Kind;
  name: string;
  /** 表：出られる向き（複数なら選ぶ） */
  dirs: Dir[];
  /** 裏：脇に置いたときの効果（無ければ表だけ） */
  back?: Back;
  /** タイルに大きく書く文字（表の効果．お気に入りは効果の要約）．1行4文字まで・2行まで */
  face?: string[];
  /** 取得コスト（null は市場に無い） */
  cost: number | null;
  /** 捨てる重さ */
  weight: number;
  /** 排除するには理性がこの値以上の列にいる */
  dropNeed?: number;
  /** お気に入り */
  perm?: boolean;
  /** 取得するには衝動 / 理性がこの値以上の列で止まる（お気に入りだけ） */
  buyNeed?: number;
  calmNeed?: number;
  /** お気に入りの効果の文 */
  note?: string;
}

const t = (kind: Kind, name: string, dirs: Dir[], cost: number | null, o: Partial<TileDef> = {}): TileDef => ({ kind, name, dirs, cost, weight: 1, ...o });
const back = (type: BackType, short: string, text: string, n?: number, lines: string[] = [short]): Back => ({ type, short, lines, text, n });

export const TILES: Record<Kind, TileDef> = {
  WANT:    t('WANT', '欲しい', ['U'], null, { weight: 2 }),
  DOUBT:   t('DOUBT', '迷い', ['L'], null),
  JUNK:    t('JUNK', 'ガラクタ', ['R'], null, { weight: 2, dropNeed: 1 }),
  HES:     t('HES', 'ためらい', ['R', 'L'], null, { weight: 2, dropNeed: 1, face: ['必ず', '止まる'] }),
  DOWN:    t('DOWN', '片付けたい', ['D'], 1),
  // 2026-12-06：決心の表を↓から→へ（一番強い裏と安い↓を1枚で兼ねていたため）
  RESOLVE: t('RESOLVE', '決心', ['R'], 2, { back: back('hes', 'ためらい無効', '脇にあるあいだ，ためらい1枚で止まらない．使ったら決心を捨て山へ送る', undefined, ['ためらい', '無効']) }),
  TREAT:   t('TREAT', 'ご褒美', ['U'], 2, { back: back('buy', '額+2', '止まったマスの額 +2', 2) }),
  BREATH:  t('BREATH', '深呼吸', ['L', 'D'], 2),
  STRETCH: t('STRETCH', '背伸び', ['R', 'U'], 2),
  DANSHARI: t('DANSHARI', '断捨離', ['D'], 3, { back: back('rem', '量+1', '止まったマスの量 +1', 1) }),
  // 2026-12-05：冷静の裏は「理性の条件を無視」だったが，あまり使わないので「1枚を手札に」へ．道連れ袋（1枚の重さを0に）は断捨離の上位互換なので外した
  CALM:    t('CALM', '冷静', ['L'], 3, { back: back('draw1', '手札+1', '袋から1枚引いて手札に持つ．手札は手番中いつでも置ける', undefined, ['手札', '+1']) }),
  FREE:    t('FREE', '気まま', ['U', 'D', 'L', 'R'], 3),
  COMPARE: t('COMPARE', '見比べる', ['R'], 3, { back: back('compare', '2枚から1枚選ぶ', '袋から2枚めくり，1枚を引いたタイルとして使い，もう1枚は捨て山へ送る', undefined, ['2枚から', '1枚選ぶ']) }),
  MEMO:    t('MEMO', '思い出の品', ['U'], 3, { weight: 2, dropNeed: 2, back: back('rem', '量+2', '止まったマスの量 +2', 2) }),
  LETGO:   t('LETGO', '手放す', ['L'], 4, { back: back('letgo', '捨て山から1枚排除', '捨て山から1枚を排除する．重さは数えない．排除の条件は今いる列で見る', undefined, ['捨て山', '1枚排除']) }),
  DETOUR:  t('DETOUR', '寄り道', ['D'], 4, { back: back('detour', '手札+2', '袋から2枚引いて手札に持つ．手札は手番中いつでも置ける', undefined, ['手札', '+2']) }),
  // ---- お気に入り：構築を伸ばす型だけ（単体では働かない／邪魔なタイルの性質を消さない） ----
  // 2026-12-06（2回目）：とっておき「手札を2枚まで持ち越す」→「手番の初めに1枚引いて手札に持つ」．すぐ使う → こだわり（コスト5）．
  //   掘り出し物「捨て山から1枚を手札へ」→「袋へ戻す」（持つと 3.1 手番早く，飛び抜けて強かった）．大容量ゴミ袋 コスト4・衝動2 → コスト3・衝動1
  KEEP:    t('KEEP', 'とっておき', [], 4, { perm: true, weight: 0, buyNeed: 1, face: ['毎手番', '手札+1'], note: '手番の初めに，袋から1枚引いて手札に持つ（手札は手番中いつでも置ける．置かなければ手番の終わりに捨て山へ）' }),
  DIG:     t('DIG', '掘り出し物', [], 5, { perm: true, weight: 0, buyNeed: 1, face: ['捨て山', '→袋'], note: '手番の初めに，捨て山から1枚を選んで袋に戻せる' }),
  BAG:     t('BAG', '大容量ゴミ袋', [], 3, { perm: true, weight: 0, buyNeed: 1, face: ['捨て山', 'も排除'], note: '量のマスで止まったら，盤に置いたタイルだけでなく，捨て山のタイルも排除できる（重さと条件はふつうどおり）' }),
  // 2026-12-06（3回目）：こだわり（持つと 5.0 手番早く，取った人が 77% 勝った）と定位置（持つと 1.8 手番遅くなった）を外し，一石二鳥を足した
  // コスト5・条件なし：4人戦の 48% で取られる（平均 7.7 ラウンド目）．3・理性1 だと 17% しか取られなかった（理性の列で額3に届くのは一番上の2マスだけ）
  BOTH:    t('BOTH', '一石二鳥', [], 5, { perm: true, weight: 0, face: ['裏→表', '両方'], note: '両面のタイルを，裏の効果を使ってから表で盤に置ける（動けて，その手番に排除もできる）' }),
};

export const isPerm = (k: Kind) => !!TILES[k].perm;
/** 初期の袋（1人7枚） */
export const STARTING_BAG: [Kind, number][] = [['WANT', 2], ['DOUBT', 1], ['JUNK', 1], ['HES', 3]];
/** 市場のふつうのタイル（12種．在庫は人数ぶん） */
export const MARKET_TILES: Kind[] = ['DOWN', 'RESOLVE', 'TREAT', 'BREATH', 'STRETCH', 'DANSHARI', 'CALM', 'FREE', 'COMPARE', 'MEMO', 'LETGO', 'DETOUR'];
/** お気に入り（4種．各1枚．はじめから全部並べる） */
export const FAVS: Kind[] = ['KEEP', 'DIG', 'BAG', 'BOTH'];
/** 並び順（袋・捨て山の一覧） */
export const KIND_ORDER = Object.keys(TILES) as Kind[];

export const dirsText = (dirs: Dir[]) => dirs.map(d => ARROW[d]).join('か');

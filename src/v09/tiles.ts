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
  | 'RESOLVE' | 'TREAT' | 'DANSHARI' | 'CALM' | 'DRAG' | 'COMPARE' | 'MEMO' | 'LETGO' | 'DETOUR' // 両面
  | 'KEEP' | 'QUICK' | 'DIG' | 'HOME' | 'BAG';                          // お気に入り（永続．袋に入らない）

/**
 * 裏（脇に置く）の効果
 *   hes：次のためらい1枚で止まらない（使ったらこのタイルを捨て山へ）
 *   buy / rem：止まったマスの額 / 量 +n
 *   calm：この手番の排除で，理性の条件を無視
 *   drag：この手番に排除する1枚の重さを0にする
 *   compare：袋から2枚めくり，1枚を使い，もう1枚は捨て山へ
 *   letgo：捨て山から1枚を排除（重さは数えない．条件は今いる列で見る）
 *   detour：袋から2枚引いて手札に持つ
 */
export type BackType = 'hes' | 'buy' | 'rem' | 'calm' | 'drag' | 'compare' | 'letgo' | 'detour';
export interface Back { type: BackType; n?: number; short: string; text: string }

export interface TileDef {
  kind: Kind;
  name: string;
  /** 表：出られる向き（複数なら選ぶ） */
  dirs: Dir[];
  /** 裏：脇に置いたときの効果（無ければ表だけ） */
  back?: Back;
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
const back = (type: BackType, short: string, text: string, n?: number): Back => ({ type, short, text, n });

export const TILES: Record<Kind, TileDef> = {
  WANT:    t('WANT', '欲しい', ['U'], null, { weight: 2 }),
  DOUBT:   t('DOUBT', '迷い', ['L'], null),
  JUNK:    t('JUNK', 'ガラクタ', ['R'], null, { weight: 2, dropNeed: 1 }),
  HES:     t('HES', 'ためらい', ['R', 'L'], null, { weight: 2, dropNeed: 1 }),
  DOWN:    t('DOWN', '片付けたい', ['D'], 1),
  RESOLVE: t('RESOLVE', '決心', ['D'], 2, { back: back('hes', '止まらない', '脇にあるあいだ，ためらい1枚で止まらない．使ったら決心を捨て山へ送る') }),
  TREAT:   t('TREAT', 'ご褒美', ['U'], 2, { back: back('buy', '額+2', '止まったマスの額 +2', 2) }),
  BREATH:  t('BREATH', '深呼吸', ['L', 'D'], 2),
  STRETCH: t('STRETCH', '背伸び', ['R', 'U'], 2),
  DANSHARI: t('DANSHARI', '断捨離', ['D'], 3, { back: back('rem', '量+1', '止まったマスの量 +1', 1) }),
  CALM:    t('CALM', '冷静', ['L'], 3, { back: back('calm', '条件なし', 'この手番の排除で，理性の条件を無視する') }),
  DRAG:    t('DRAG', '道連れ袋', ['D'], 3, { back: back('drag', '1枚重さ0', 'この手番に排除する1枚の重さを0にする') }),
  FREE:    t('FREE', '気まま', ['U', 'D', 'L', 'R'], 3),
  COMPARE: t('COMPARE', '見比べる', ['R'], 3, { back: back('compare', '2枚から1枚', '袋から2枚めくり，1枚を引いたタイルとして使い，もう1枚は捨て山へ送る') }),
  MEMO:    t('MEMO', '思い出の品', ['U'], 3, { weight: 2, dropNeed: 2, back: back('rem', '量+2', '止まったマスの量 +2', 2) }),
  LETGO:   t('LETGO', '手放す', ['L'], 4, { back: back('letgo', '捨て山から排除', '捨て山から1枚を排除する．重さは数えない．排除の条件は今いる列で見る') }),
  DETOUR:  t('DETOUR', '寄り道', ['D'], 4, { back: back('detour', '2枚を手札に', '袋から2枚引いて手札に持つ．手札は手番中いつでも置ける') }),
  // ---- お気に入り：構築を伸ばす型だけ（単体では働かない／邪魔なタイルの性質を消さない） ----
  KEEP:    t('KEEP', 'とっておき', [], 4, { perm: true, weight: 0, buyNeed: 1, note: '手番の終わりに，手札を捨て山へ送らず持ち越せる（2枚まで）' }),
  QUICK:   t('QUICK', 'すぐ使う', [], 3, { perm: true, weight: 0, note: '取得したふつうのタイルを，袋ではなく手札に入れる（次の自分の手番の終わりまで持てる）' }),
  DIG:     t('DIG', '掘り出し物', [], 5, { perm: true, weight: 0, buyNeed: 1, note: '手番の初めに，捨て山から1枚を選んで手札に入れる' }),
  HOME:    t('HOME', '定位置', [], 4, { perm: true, weight: 0, calmNeed: 1, note: '脇に置いたタイルは，手番の終わりに捨て山ではなく袋へ戻る' }),
  BAG:     t('BAG', '大容量ゴミ袋', [], 4, { perm: true, weight: 0, buyNeed: 2, note: '量のマスで止まったら，捨て山からも量と同じ枚数まで排除できる（重さは数えない．条件はかかる）' }),
};

export const isPerm = (k: Kind) => !!TILES[k].perm;
/** 初期の袋（1人7枚） */
export const STARTING_BAG: [Kind, number][] = [['WANT', 2], ['DOUBT', 1], ['JUNK', 1], ['HES', 3]];
/** 市場のふつうのタイル（13種．在庫は人数ぶん） */
export const MARKET_TILES: Kind[] = ['DOWN', 'RESOLVE', 'TREAT', 'BREATH', 'STRETCH', 'DANSHARI', 'CALM', 'DRAG', 'FREE', 'COMPARE', 'MEMO', 'LETGO', 'DETOUR'];
/** お気に入り（5種．各1枚．山から2枚だけ並べる） */
export const FAVS: Kind[] = ['KEEP', 'QUICK', 'DIG', 'HOME', 'BAG'];
/** 並び順（袋・捨て山の一覧） */
export const KIND_ORDER = Object.keys(TILES) as Kind[];

export const dirsText = (dirs: Dir[]) => dirs.map(d => ARROW[d]).join('か');

// オーバーレイ版 v0.10案（宣言版・試作）のタイル．設計図：Memories/01_BoardGames/ミニマリスト_オーバーレイ版_設計図_v0.10案_宣言版.md
//   進む向きは ↑ と → だけ．買うタイルは両面（表＝盤に置いて進む／裏＝脇に置いて効果を使う）
//   色＝派（ためらいの手放し方）．どの色にも ↑ のタイルと → のタイルがある
//   種類・名前・色・矢印・コスト・効果は，どれも暫定

export type Dir = 'U' | 'R';
export const DIRS: Dir[] = ['U', 'R'];
export const DELTA: Record<Dir, [number, number]> = { U: [0, 1], R: [1, 0] };
export const ARROW: Record<Dir, string> = { U: '↑', R: '→' };

export type Color = 'gray' | 'orange' | 'blue' | 'green' | 'red';
/** 派：name＝色の名前，school＝派の名前，how＝ためらいの手放し方 */
export const COLORS: Record<Color, { name: string; school: string; how: string }> = {
  gray:   { name: '灰', school: 'ふつう', how: '向きと数を整える' },
  orange: { name: '橙', school: '決心派', how: '止まらずに通り抜けて，その手番に捨てる' },
  blue:   { name: '青', school: '段取り派', how: '手札に持って，止まらずに出す' },
  green:  { name: '緑', school: '手放し派', how: '止められても，あとで捨て山から捨てる' },
  red:    { name: '赤', school: '一気派', how: '止められても，その場で捨てる．数字を足して一気に捨てる' },
};
export const COLOR_ORDER: Color[] = ['gray', 'orange', 'blue', 'green', 'red'];

export type Kind =
  | 'WANT' | 'JUNK' | 'DOUBT' | 'HES'          // 初期の袋（裏なし）
  | 'DOWN' | 'BREATH' | 'FREE'                 // 灰（裏なし）
  | 'RESOLVE' | 'MOMENTUM'                     // 橙
  | 'CALM' | 'DETOUR'                          // 青
  | 'TRASHDAY' | 'LETGO'                       // 緑
  | 'DANSHARI' | 'BOLD'                        // 赤
  | 'KAKUGO' | 'KEEP' | 'BAG' | 'BOTH';        // ★お気に入り（宣言のときに1つ選ぶ．袋に入らない）

/**
 * 裏（脇に置く）の効果
 *   pass1：ためらい1枚では止まらない（1回でおしまい．★覚悟があれば2枚まで）
 *   passAll：この手番は，ためらいで止まらない（何枚でも）
 *   draw：袋から n 枚引いて手札に持つ
 *   trashday：この手番の排除で，捨て山のタイルも選べる（重さ・枚数はふつうどおり）
 *   letgo：捨て山から1枚を排除する（重さ・枚数は数えない）
 *   plus：止まったマスの数字 +n（物欲の面では額，捨欲の面では量．枚数には足さない）
 *   bold：この手番，ためらいで止まっても，そのためらいを捨てられる
 */
export type BackType = 'pass1' | 'passAll' | 'draw' | 'trashday' | 'letgo' | 'plus' | 'bold';
/**
 * short：1行の短い言い方．lines：タイルに大きく書く文字（1行4文字まで・2行まで）．text：くわしい説明
 * purgeOnly：排除にしか関わらないので，宣言の前は裏で使えない（表で置く）
 */
export interface Back { type: BackType; n?: number; short: string; lines: string[]; text: string; purgeOnly?: boolean }

export interface TileDef {
  kind: Kind;
  name: string;
  color: Color;
  /** 表：出られる向き（複数なら選ぶ．空なら動かない） */
  dirs: Dir[];
  /** 裏：脇に置いたときの効果（無ければ表だけ） */
  back?: Back;
  /** タイルに大きく書く文字（表の効果．お気に入りは効果の要約）．1行4文字まで・2行まで */
  face?: string[];
  /** 取得コスト（null は市場に無い） */
  cost: number | null;
  /** 捨てる重さ */
  weight: number;
  /** ★お気に入り */
  perm?: boolean;
  /** ★お気に入りの効果の文 */
  note?: string;
}

const t = (kind: Kind, name: string, color: Color, dirs: Dir[], cost: number | null, o: Partial<TileDef> = {}): TileDef => ({ kind, name, color, dirs, cost, weight: 1, ...o });
const back = (type: BackType, short: string, lines: string[], text: string, o: Partial<Back> = {}): Back => ({ type, short, lines, text, ...o });

export const TILES: Record<Kind, TileDef> = {
  // ---- 初期の袋（1人12枚．裏なし） ----
  // 2026-12-07：ためらいの重さ 2 → 3（ボットで測ると，重さ2では★と仕切り直しだけで片付き，ほぼ何も買わない宣言が勝った）
  WANT:  t('WANT', '欲しい', 'gray', ['U'], null, { weight: 2 }),
  JUNK:  t('JUNK', 'ガラクタ', 'gray', ['R'], null, { weight: 2 }),
  DOUBT: t('DOUBT', '迷い', 'gray', [], null, { face: ['動か', 'ない'] }),
  // 2026-12-07：ためらいは進まない（↑か→に進んで止まる → 動かずに，その場で止まる）．通り抜けたためらいが「進むタイル」になるのをやめ，登るには進むタイルが要るようにした
  HES:   t('HES', 'ためらい', 'gray', [], null, { weight: 3, face: ['必ず', '止まる'] }),
  // ---- 灰：向きと数を整える（裏なし） ----
  DOWN:   t('DOWN', '片付けたい', 'gray', ['U'], 1),
  BREATH: t('BREATH', '深呼吸', 'gray', ['R'], 1),
  FREE:   t('FREE', '気まま', 'gray', ['U', 'R'], 2),
  // ---- 橙：決心派（止まらずに通り抜ける） ----
  RESOLVE:  t('RESOLVE', '決心', 'orange', ['R'], 2, { back: back('pass1', 'ためらい1枚無効', ['ためらい', '1枚無効'], '脇にあるあいだ，ためらい1枚では止まらない（1回でおしまい）') }),
  MOMENTUM: t('MOMENTUM', '勢い', 'orange', ['U'], 4, { back: back('passAll', 'ためらい全部無効', ['ためらい', '全部無効'], 'この手番は，ためらいで止まらない（何枚でも）') }),
  // ---- 青：段取り派（手札に持って，止まらずに出す） ----
  // 2026-12-07：冷静 手札+1 → +2，寄り道 コスト4・手札+2 → コスト3・手札+3（ボットがまったく買わなかった）
  CALM:   t('CALM', '冷静', 'blue', ['R'], 2, { back: back('draw', '手札+2', ['手札', '+2'], '袋から2枚引いて手札に持つ．手札は手番中いつでも置ける．手札から出したためらいでは止まらない', { n: 2 }) }),
  DETOUR: t('DETOUR', '寄り道', 'blue', ['U'], 3, { back: back('draw', '手札+3', ['手札', '+3'], '袋から3枚引いて手札に持つ．手札は手番中いつでも置ける．手札から出したためらいでは止まらない', { n: 3 }) }),
  // ---- 緑：手放し派（あとで捨て山から捨てる） ----
  TRASHDAY: t('TRASHDAY', 'ゴミの日', 'green', ['U'], 2, { back: back('trashday', '捨て山も排除', ['捨て山', 'も排除'], 'この手番の排除で，捨て山のタイルも選べる（重さ・枚数はふつうどおり）', { purgeOnly: true }) }),
  LETGO:    t('LETGO', '手放す', 'green', ['R'], 3, { back: back('letgo', '捨て山から1枚排除', ['捨て山', '1枚排除'], '捨て山から1枚を排除する（重さ・枚数は数えない）', { purgeOnly: true }) }),
  // ---- 赤：一気派（その場で捨てる．数字を足す） ----
  DANSHARI: t('DANSHARI', '断捨離', 'red', ['U'], 2, { back: back('plus', '数字+2', ['額・量', '+2'], '止まったマスの数字 +2（物欲の面では額，捨欲の面では量．枚数には足さない）', { n: 2 }) }),
  // 2026-12-07：思い切り コスト2 → 1（決心と同じ値段だと，ボットがまったく買わなかった）
  BOLD:     t('BOLD', '思い切り', 'red', ['R'], 1, { back: back('bold', '止めたためらいも捨てる', ['止めても', '捨てる'], 'この手番，ためらいで止まっても，そのためらいを捨てられる', { purgeOnly: true }) }),
  // ---- ★お気に入り：派の完成形．宣言のときに1つ選ぶ．効果は捨欲の面でだけ使う ----
  KAKUGO: t('KAKUGO', '覚悟', 'orange', [], null, { perm: true, weight: 0, face: ['決心1枚', 'で2回'], note: '脇の決心1枚で，ためらい2枚まで止まらない' }),
  KEEP:   t('KEEP', 'とっておき', 'blue', [], null, { perm: true, weight: 0, face: ['毎手番', '手札+1'], note: '手番の初めに，袋から1枚引いて手札に持つ（手札は手番中いつでも置ける．置かなければ手番の終わりに捨て山へ）' }),
  BAG:    t('BAG', '大容量ゴミ袋', 'green', [], null, { perm: true, weight: 0, face: ['捨て山', 'も排除'], note: '排除するとき，捨て山のタイルも選べる（重さ・枚数はふつうどおり）' }),
  BOTH:   t('BOTH', '一石二鳥', 'red', [], null, { perm: true, weight: 0, face: ['裏→表', '両方'], note: '両面のタイルを，裏の効果を使ってから表で置ける（動けて，その手番に排除もできる）' }),
};

export const isPerm = (k: Kind) => !!TILES[k].perm;
/** 初期の袋（1人12枚）．2026-12-07：8枚（欲しい2・ガラクタ1・迷い1・ためらい4）から増やした（ボット同士の4人戦が7ラウンドで終わったため） */
export const STARTING_BAG: [Kind, number][] = [['WANT', 3], ['JUNK', 3], ['DOUBT', 2], ['HES', 4]];
/** 市場のタイル（11種．在庫は人数ぶん）．並びは色の順 */
export const MARKET_TILES: Kind[] = ['DOWN', 'BREATH', 'FREE', 'RESOLVE', 'MOMENTUM', 'CALM', 'DETOUR', 'TRASHDAY', 'LETGO', 'DANSHARI', 'BOLD'];
/** ★お気に入り（4種．4人までは各1枚，5〜6人は各2枚） */
export const FAVS: Kind[] = ['KAKUGO', 'KEEP', 'BAG', 'BOTH'];
/** 並び順（袋・捨て山の一覧） */
export const KIND_ORDER = Object.keys(TILES) as Kind[];

/** 表の向きの書き方（動かないタイルは「動かない」） */
export const dirsText = (dirs: Dir[]) => (dirs.length ? dirs.map(d => ARROW[d]).join('か') : '動かない');

// 子ども向けの文言はすべてここに集める（CLAUDE.md ルール5）。
// ひらがな中心。漢字は使わない（例文以外）。
import type { Issue, TraceResult } from '@kd/judge';
import type { KidText } from '@kd/item-types';
import type { GameEvent } from '../api';

const POS: Record<string, string> = {
  left: 'ひだりがわ',
  right: 'みぎがわ',
  top: 'うえの ところ',
  bottom: 'したの ところ',
  kamae: 'そとがわ',
  kamaec: 'そとがわ',
  tare: 'たれの ところ',
  tarec: 'たれの ところ',
  nyo: 'にょうの ところ',
  nyoc: 'にょうの ところ',
};
const DIR: Record<string, string> = { left: 'ひだり', right: 'みぎ', up: 'うえ', down: 'した' };

export const kidText: KidText = {
  check: 'こたえあわせ',
  undo: 'けす',
  clearAll: 'ぜんぶけす',
  dontKnow: 'わからない',
  hint: 'ヒント',
  next: 'つぎへ',
  nextBox: 'つぎの マス',
  again: 'もういちど みる',
  correct: 'せいかい！',
  wrong: 'おしい！',
  watchModel: 'ただしい かきかたを みてみよう',
  traceModel: 'おてほんを なぞって かこう',
  copyModel: 'おてほんを みながら かこう',
  writeAlone: 'こんどは じぶんで かこう',
  practiceTrace: 'まずは なぞって みよう',
  practiceCopy: 'おてほんを みながら かいてみよう（かけたら つぎへ）',
  practiceNow: 'こんどは おてほん なしで かこう！',
  learnWatch: '① みる',
  learnTrace: '② なぞる',
  learnWrite: '③ かく',
  readingsOn: 'おんよみ',
  readingsKun: 'くんよみ',
  traceOops: (r: TraceResult, n: number) =>
    r.reason === 'direction'
      ? `${n}かくめは あかい てんから かこう`
      : r.reason === 'start'
        ? `${n}かくめは あかい てんから かきはじめるよ`
        : `${n}かくめを よく みて なぞろう`,
  issue: (i: Issue, char: string) => {
    const p = i.params;
    switch (i.code) {
      case 'count':
        return `「${char}」は ${p.expected}かく だよ（${p.actual}かく かいたね）`;
      case 'shape':
        return `${p.stroke}かくめの かたちを よく みてね`;
      case 'length-relation':
        return `${p.long}かくめは ${p.short}かくめより ながく かこう`;
      case 'order':
        return `かきじゅんに ちゅうい！ ${p.stroke}かくめは ${p.position}ばんめに かくよ`;
      case 'direction':
        return `${p.stroke}かくめは かく むきが はんたいだよ`;
      case 'group-size':
        return `${POS[String(p.position)] ?? 'その ぶぶん'}が ${p.is === 'big' ? 'おおきすぎる' : 'ちいさすぎる'}よ`;
      case 'group-position':
        return `${POS[String(p.position)] ?? 'その ぶぶん'}が ${DIR[String(p.dir)]}に ずれているよ`;
      case 'stroke-length':
        return `${p.stroke}かくめを もうすこし ${p.want === 'longer' ? 'ながく' : 'みじかく'} かこう`;
      case 'stroke-position':
        return `${p.stroke}かくめを もうすこし ${DIR[String(p.dir)]}に かこう`;
      case 'too-small':
        return 'マスいっぱいに おおきく かこう';
      case 'off-center':
        return 'マスの まんなかに かこう';
      case 'aspect':
        return p.is === 'wide' ? 'すこし よこに ひろがりすぎ。ほっそり かこう' : 'すこし たてに のびすぎ。ずんぐり かこう';
      default:
        return 'よく みて かこう';
    }
  },
  praise: (stars: number) => (stars >= 3 ? 'とっても きれい！ はなまる！' : stars === 2 ? 'いいね！ このちょうし！' : 'よく がんばったね！'),
  strokeCount: (n: number) => `${n}かく`,
};

export const slotBanner: Record<string, string> = {
  review: 'ふくしゅう',
  nigate: 'にげた カードを つかまえろ！',
  wake: 'さびおとし',
  new: 'あたらしい カードを みつけた！',
  retry: 'もういちど チャレンジ',
  boss: 'さいごの いちげき！',
  test: 'テスト たいさく',
  extra: 'おまけ れんしゅう',
  preview: 'さきどり れんしゅう',
};

export const typeName: Record<string, string> = { moku: 'もく', hi: 'ひ', do: 'ど', kin: 'きん', sui: 'すい' };

export const reasonText: Record<string, string> = {
  study_time_up: 'きょうの べんきょうじかんは おしまい！ また あした ね',
  fun_time_up: 'きょうの あそびじかんは おしまい！ また あした あそぼう',
  fun_locked: 'きょうの クエストを クリアすると あそべるよ',
  outside_hours: 'いまは つかえない じかんだよ。また あとでね',
};

export const partnerLines = {
  correct: ['やったね！', 'すごい！', 'そのちょうし！', 'かっこいい！', 'さすが！'],
  wrong: ['いっしょに れんしゅうしよう', 'だいじょうぶ！ つぎは できるよ', 'おしい！ もうすこし！'],
  idle: ['がんばろう！', 'ゆっくりで いいよ', 'ていねいに かこうね'],
};

export function eventText(e: GameEvent): string | null {
  const p = (e.params ?? {}) as Record<string, string | number | boolean>;
  switch (e.type) {
    case 'new_card':
      return `あたらしい カード「${p.char}」を ゲット！`;
    case 'card_gold':
      return `「${p.char}」が ゴールドカードに なった！`;
    case 'rust_removed':
      return `「${p.char}」の さびが とれた！ ピカピカ！`;
    case 'card_fled':
      return `「${p.char}」の カードが にげだした！ いっしょに つかまえよう`;
    case 'card_caught':
      return `「${p.char}」を つかまえた！ ニガテ こくふく！`;
    case 'egg':
      return `${p.rare ? 'キラキラの ' : ''}${typeName[String(p.type)] ?? ''}タイプの タマゴを もらった！`;
    case 'egg_ready':
      return 'タマゴが うまれそう！ ホームで かえそう';
    case 'level_up':
      return `あいぼうが レベル ${p.level} に なった！`;
    case 'evolve':
      return 'モンスターが しんかした！';
    case 'boss_win':
      return 'ニガテンを やっつけた！';
    case 'perfect':
      return 'パーフェクト！ ぜんぶ せいかい！';
    case 'quota_achieved':
      return 'きょうの クエスト クリア！';
    case 'streak':
      return `${p.days}にち れんぞく クリア！`;
    case 'ticket_used':
      return 'おやすみチケットで れんぞくを まもったよ';
    case 'deepest':
      return `${p.floor}かいまで すすんだ！`;
    default:
      return null;
  }
}

export const ui = {
  appName: 'かんじダンジョン',
  whoAreYou: 'だれが あそぶ？',
  pin: 'ひみつの ばんごう',
  pinWrong: 'ばんごうが ちがうよ',
  pinLocked: 'すこし まってから もういちど',
  parentLink: 'おうちの ひと',
  home: 'ホーム',
  quest: 'きょうの クエスト',
  questStart: 'クエストに いく',
  questMore: 'もっと べんきょうする',
  questDone: 'クリア！',
  dungeon: 'ダンジョン',
  cards: 'かんじずかん',
  monsters: 'モンスターごや',
  shop: 'おみせ',
  coins: 'コイン',
  mana: 'マナ',
  streak: 'れんぞく',
  tickets: 'おやすみチケット',
  studyLeft: 'べんきょう のこり',
  funLeft: 'あそび のこり',
  special: 'きょうは とくべつ！',
  warn3min: 'あと 3ぷんで おわりだよ。きりの いい ところまで やろう',
  breakTitle: 'めを やすめよう',
  breakBody: 'まどの そとや とおくを みて、めを やすめてね',
  breakDone: 'つづける',
  timeUpStudy: 'きょうの べんきょうは ここまで！',
  timeUpFun: 'きょうは ここまで！ つづきは また あした',
  celebrateTitle: 'きょうの クエスト クリア！',
  funUnlocked: (min: number) => `ダンジョンで ${min}ぷん あそべるよ！`,
  allDone: 'きょうの べんきょうは ぜんぶ おわり！ よく がんばったね',
  backHome: 'ホームへ もどる',
  eggs: 'タマゴ',
  hatch: 'かえす！',
  hatched: (name: string) => `${name}が うまれた！`,
  eggSteps: (s: number, n: number) => `あと ${n - s}もん せいかいで うまれる`,
  chooseStarter: 'さいしょの あいぼうを えらんでね',
  partner: 'あいぼう',
  party: 'パーティ',
  setPartner: 'あいぼうに する',
  inParty: 'パーティに いれる',
  outParty: 'パーティから はずす',
  feed: 'エサを あげる',
  nickname: 'なまえを つける',
  level: 'レベル',
  buy: 'かう',
  notEnough: 'コインが たりないよ',
  bought: 'かったよ！',
  have: 'もっている',
  start: 'しゅっぱつ！',
  startFrom: (f: number) => `${f}かい から`,
  resumeFrom: (f: number) => `つづき（${f}かい）から`,
  floor: (f: number) => `ちか ${f}かい`,
  attack: 'たたかう',
  skill: 'わざ',
  magic: 'かんじまほう',
  swap: 'こうたい',
  run: 'にげる',
  win: 'かった！',
  lost: 'みんな つかれちゃった… まちに もどろう',
  fled: 'うまく にげた！',
  stairs: 'つぎの かいへ',
  treasure: 'たからばこ！',
  spring: 'かいふくの いずみ',
  empty: 'なにも ない へや',
  toTown: 'まちへ もどる',
  logout: 'おわる',
  cardLocked: 'まだ みつけていない',
  cardFled: 'にげだした！',
  cardRusty: 'さびている',
  bestWriting: 'いちばん きれいに かけた じ',
  examples: 'れいぶん',
  sound: 'おと',
  bossName: 'ニガテン',
  bossCritical: 'かいしんの いちげき！',
  bossHit: 'こうげき！',
  loading: 'よみこみちゅう…',
  error: 'うまく いかなかったよ。もういちど ためしてね',
  about: 'このアプリについて',
};

// 子ども向けの文言はすべてここに集める（CLAUDE.md ルール5）。
// 漢字を使う語は `{漢字|かな}` で書く。子どもの学年までに習う字だけでできた語は漢字で、
// それ以外はかなで表示される（script.ts）。画面では useKidText() で取り出す。
import type { Issue, TraceResult } from '@kd/judge';
import type { KidText, MusicText } from '@kd/item-types';
import type { GameEvent } from '../api';
import { resolveTexts, type ScriptOpts } from './script';

const POS: Record<string, string> = {
  left: '{左|ひだり}がわ',
  right: '{右|みぎ}がわ',
  top: '{上|うえ}の ところ',
  bottom: '{下|した}の ところ',
  kamae: '{外|そと}がわ',
  kamaec: '{外|そと}がわ',
  tare: 'たれの ところ',
  tarec: 'たれの ところ',
  nyo: 'にょうの ところ',
  nyoc: 'にょうの ところ',
};
const DIR: Record<string, string> = { left: '{左|ひだり}', right: '{右|みぎ}', up: '{上|うえ}', down: '{下|した}' };

const NOTE_NAME = { C: 'ド', D: 'レ', E: 'ミ', F: 'ファ', G: 'ソ', A: 'ラ', B: 'シ' };

const music: MusicText = {
  note: (n) => NOTE_NAME[n.letter] + (n.acc === '#' ? '♯' : n.acc === 'b' ? '♭' : ''),
  tapKey: (n) => (n === 1 ? 'この {音|おと}は どこかな？ けんばんを おそう' : `${n}つの {音|おと}を ぜんぶ {選|えら}ぼう`),
  findKey: (name) => `「${name}」は どこかな？ けんばんを おそう`,
  whatName: (n) => (n === 1 ? 'この {音|おと}の {名前|なまえ}は どれ？' : `この ${n}つの {音|おと}は どれ？（{下|した}から {読|よ}もう）`),
  whichStaff: (name) => `「${name}」の がくふは どれ？`,
  staffOfKey: (n) => (n === 1 ? '{光|ひか}っている けんばんの がくふは どれ？' : `{光|ひか}っている ${n}つの けんばんの がくふは どれ？`),
  more: (n) => `あと ${n}つ {選|えら}ぼう`,
  fixKey: (n) => (n === 1 ? 'ここだよ！ {光|ひか}っている けんばんを おしてみよう' : 'ここだよ！ {光|ひか}っている けんばんを ぜんぶ おしてみよう'),
  fixChoice: 'こたえは みどりの わくだよ！ おしてみよう',
  octave: '{名前|なまえ}は あってるよ！ {高|たか}さが ちがうから {光|ひか}っている ほうを おそう',
  learnTap: (n) => (n === 1 ? '{新|あたら}しい {音|おと}だよ！ {光|ひか}っている けんばんを おしてね' : '{新|あたら}しい {音|おと}だよ！ {光|ひか}っている けんばんを ぜんぶ おしてね'),
  learned: (name) => `「${name}」を おぼえたね！`,
  tip: (clef, notes) => {
    if (notes.length > 1) return '{下|した}の {音|おと}から じゅんばんに {読|よ}もう';
    const n = notes[0];
    const base = NOTE_NAME[n[0] as keyof typeof NOTE_NAME];
    if (n[1] === '#') return `♯（シャープ）は ${base}の すぐ {右|みぎ}どなり`;
    if (n[1] === 'b') return `♭（フラット）は ${base}の すぐ {左|ひだり}どなり`;
    if (n === 'C4') return clef ? '{五線|ごせん}の {外|そと}に みじかい {線|せん}が つくよ。まんなかの ド！' : '{黒|くろ}い けんばん 2つの {左|ひだり}どなり';
    if (!clef) return n === 'F4' ? '{黒|くろ}い けんばん 3つの {左|ひだり}どなり' : 'ドから {右|みぎ}へ じゅんばんに かぞえよう';
    if (clef === 'treble') return n === 'G4' ? 'ト{音|おん}{記号|きごう}の ぐるぐるの まんなかが ソの {線|せん}' : 'ソの {線|せん}（ぐるぐるの まんなか）から かぞえよう';
    return n === 'F3' ? 'ヘ{音|おん}{記号|きごう}の 2つの {点|てん}の {間|あいだ}が ファの {線|せん}' : 'ファの {線|せん}（2つの {点|てん}の {間|あいだ}）から かぞえよう';
  },
  seconds: (sec) => `⏱ ${sec.toFixed(1)}{秒|びょう}`,
  listen: '{音|おと}を {聞|き}く',
  middleC: 'まんなか',
  keyboard: 'けんばん',
  staffLabel: 'がくふ',
  choices: 'えらぶ',
};

const kidText: KidText = {
  music,
  check: '{答|こた}え{合|あ}わせ',
  undo: '{消|け}す',
  clearAll: '{全部|ぜんぶ}{消|け}す',
  dontKnow: 'わからない',
  hint: 'ヒント',
  next: '{次|つぎ}へ',
  nextBox: '{次|つぎ}の マス',
  again: 'もう{一|いち}ど {見|み}る',
  correct: '{正解|せいかい}！',
  wrong: 'おしい！',
  watchModel: '{正|ただ}しい {書|か}き{方|かた}を {見|み}てみよう',
  traceModel: 'お{手本|てほん}を なぞって {書|か}こう',
  copyModel: 'お{手本|てほん}を {見|み}ながら {書|か}こう',
  writeAlone: 'こんどは {自分|じぶん}で {書|か}こう',
  practiceTrace: 'まずは なぞって みよう',
  practiceCopy: 'お{手本|てほん}を {見|み}ながら {書|か}いてみよう（{書|か}けたら {次|つぎ}へ）',
  practiceNow: 'こんどは お{手本|てほん} なしで {書|か}こう！',
  learnWatch: '① {見|み}る',
  learnTrace: '② なぞる',
  learnWrite: '③ {書|か}く',
  readingsOn: '{音読|おんよ}み',
  readingsKun: '{訓読|くんよ}み',
  yojiWriteQ: 'この いみに あう {四字熟語|よじじゅくご}を {書|か}こう',
  yojiFillQ: 'ぬけている {字|じ}を {書|か}いて {四字熟語|よじじゅくご}を かんせいさせよう',
  yojiChoiceQ: 'この {四字熟語|よじじゅくご}の いみは どれ？',
  yojiReading: 'よみ',
  yojiMeaning: 'いみ',
  yojiRemember: 'おぼえた！',
  yojiAnswer: 'こたえ',
  traceOops: (r: TraceResult, n: number) =>
    r.reason === 'direction'
      ? `${n}{画目|かくめ}は {赤|あか}い {点|てん}から {書|か}こう`
      : r.reason === 'start'
        ? `${n}{画目|かくめ}は {赤|あか}い {点|てん}から {書|か}き{始|はじ}めるよ`
        : `${n}{画目|かくめ}を よく {見|み}て なぞろう`,
  issue: (i: Issue, char: string) => {
    const p = i.params;
    switch (i.code) {
      case 'count':
        return `「${char}」は ${p.expected}{画|かく} だよ（${p.actual}{画|かく} {書|か}いたね）`;
      case 'shape':
        return `${p.stroke}{画目|かくめ}の {形|かたち}を よく {見|み}てね`;
      case 'length-relation':
        return `${p.long}{画目|かくめ}は ${p.short}{画目|かくめ}より {長|なが}く {書|か}こう`;
      case 'order':
        return `{書|か}き{順|じゅん}に {注意|ちゅうい}！ ${p.stroke}{画目|かくめ}は ${p.position}{番目|ばんめ}に {書|か}くよ`;
      case 'direction':
        return `${p.stroke}{画目|かくめ}は {書|か}く {向|む}きが {反対|はんたい}だよ`;
      case 'group-size':
        return `${POS[String(p.position)] ?? 'その {部分|ぶぶん}'}が ${p.is === 'big' ? '{大|おお}きすぎる' : '{小|ちい}さすぎる'}よ`;
      case 'group-position':
        return `${POS[String(p.position)] ?? 'その {部分|ぶぶん}'}が ${DIR[String(p.dir)]}に ずれているよ`;
      case 'stroke-length':
        return `${p.stroke}{画目|かくめ}を もう{少|すこ}し ${p.want === 'longer' ? '{長|なが}く' : '{短|みじか}く'} {書|か}こう`;
      case 'stroke-position':
        return `${p.stroke}{画目|かくめ}を もう{少|すこ}し ${DIR[String(p.dir)]}に {書|か}こう`;
      case 'too-small':
        return 'マスいっぱいに {大|おお}きく {書|か}こう';
      case 'off-center':
        return 'マスの まん{中|なか}に {書|か}こう';
      case 'aspect':
        return p.is === 'wide' ? '{少|すこ}し {横|よこ}に {広|ひろ}がりすぎ。ほっそり {書|か}こう' : '{少|すこ}し たてに のびすぎ。ずんぐり {書|か}こう';
      default:
        return 'よく {見|み}て {書|か}こう';
    }
  },
  praise: (stars: number) => (stars >= 3 ? 'とっても きれい！ はなまる！' : stars === 2 ? 'いいね！ このちょうし！' : 'よく がんばったね！'),
  strokeCount: (n: number) => `${n}{画|かく}`,
};

const slotBanner: Record<string, string> = {
  review: '{復習|ふくしゅう}',
  nigate: 'にげた カードを つかまえろ！',
  wake: 'さびおとし',
  new: '{新|あたら}しい カードを {見|み}つけた！',
  retry: 'もう{一|いち}ど チャレンジ',
  boss: 'さいごの {一|いち}げき！',
  test: 'テスト たいさく',
  extra: 'おまけ {練習|れんしゅう}',
  preview: '{先|さき}どり {練習|れんしゅう}',
};

/** 音楽の問題の見出し（ない種類は review と同じ） */
const musicBanner: Record<string, string> = {
  review: '🎵 おんぷ クイズ',
  new: '🎵 {新|あたら}しい {音|おと}を {見|み}つけた！',
  nigate: '🎵 にがてな {音|おと}を やっつけろ！',
  retry: '🎵 もう{一|いち}ど チャレンジ',
  boss: 'さいごの {一|いち}げき！',
};

const typeName: Record<string, string> = { moku: '{木|もく}', hi: '{火|ひ}', do: '{土|ど}', kin: '{金|きん}', sui: '{水|すい}' };

const reasonText: Record<string, string> = {
  study_time_up: '{今日|きょう}の {勉強|べんきょう}{時間|じかん}は おしまい！ また {明日|あした} ね',
  fun_time_up: '{今日|きょう}の {遊|あそ}び{時間|じかん}は おしまい！ また {明日|あした} {遊|あそ}ぼう',
  fun_locked: '{今日|きょう}の クエストを クリアすると {遊|あそ}べるよ',
  outside_hours: '{今|いま}は {使|つか}えない {時間|じかん}だよ。また あとでね',
};

const partnerLines = {
  correct: ['やったね！', 'すごい！', 'そのちょうし！', 'かっこいい！', 'さすが！'],
  wrong: ['いっしょに {練習|れんしゅう}しよう', 'だいじょうぶ！ {次|つぎ}は できるよ', 'おしい！ もう{少|すこ}し！'],
  idle: ['がんばろう！', 'ゆっくりで いいよ', 'ていねいに {書|か}こうね'],
  idleMusic: ['がんばろう！', 'ゆっくりで いいよ', '{音|おと}を {聞|き}いて みよう'],
};

function eventText(e: GameEvent): string | null {
  const p = (e.params ?? {}) as Record<string, string | number | boolean>;
  if (p.subject === 'music') {
    // 音楽の音は カードずかんに ないので、カードとは よばない
    switch (e.type) {
      case 'card_gold':
        return `「${p.char}」は もう かんぺき！`;
      case 'card_caught':
        return `「${p.char}」の ニガテ こくふく！`;
      default:
        return null;
    }
  }
  switch (e.type) {
    case 'new_card':
      return `{新|あたら}しい カード「${p.char}」を ゲット！`;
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
      return 'タマゴが {生|う}まれそう！ ホームで かえそう';
    case 'level_up':
      return `あいぼうが レベル ${p.level} に なった！`;
    case 'evolve':
      return 'モンスターが しんかした！';
    case 'boss_win':
      return 'ニガテンを やっつけた！';
    case 'perfect':
      return 'パーフェクト！ {全部|ぜんぶ} {正解|せいかい}！';
    case 'quota_achieved':
      return '{今日|きょう}の クエスト クリア！';
    case 'streak':
      return `${p.days}{日|にち} {連続|れんぞく} クリア！`;
    case 'ticket_used':
      return 'おやすみチケットで {連続|れんぞく}を まもったよ';
    case 'deepest':
      return `${p.floor}{階|かい}まで すすんだ！`;
    default:
      return null;
  }
}

const ui = {
  appName: 'かんじダンジョン',
  whoAreYou: 'だれが {遊|あそ}ぶ？',
  noChildren: 'お{家|うち}の {人|ひと}に {登録|とうろく}して もらってね',
  pin: 'ひみつの {番号|ばんごう}',
  pinWrong: '{番号|ばんごう}が ちがうよ',
  pinLocked: '{少|すこ}し まってから もう{一|いち}ど',
  back: 'もどる',
  parentLink: 'お{家|うち}の {人|ひと}',
  home: 'ホーム',
  quest: '{今日|きょう}の クエスト',
  questStart: 'クエストに {行|い}く',
  questMore: 'もっと {勉強|べんきょう}する',
  questDone: 'クリア！',
  play: '{遊|あそ}ぶ',
  dungeon: 'ダンジョン',
  cards: '{漢字|かんじ}ずかん',
  openCards: '{漢字|かんじ}ずかんを ひらく',
  cardStats: (gold: number, review: number) => `ゴールド ${gold}まい ・ {復習中|ふくしゅうちゅう} ${review}まい`,
  cardsFound: (found: number, all: number) => `${found} / ${all} まい {見|み}つけた`,
  monsters: 'モンスター{小屋|ごや}',
  shop: 'お{店|みせ}',
  coins: 'コイン',
  mana: 'マナ',
  streak: '{連続|れんぞく}',
  tickets: 'おやすみチケット',
  studyLeft: '{勉強|べんきょう} {残|のこ}り',
  funLeft: '{遊|あそ}び {残|のこ}り',
  special: '{今日|きょう}は {特別|とくべつ}！',
  warn3min: 'あと 3{分|ぷん}で おわりだよ。きりの いい ところまで やろう',
  breakTitle: '{目|め}を {休|やす}めよう',
  breakBody: '{窓|まど}の {外|そと}や {遠|とお}くを {見|み}て、{目|め}を {休|やす}めてね',
  breakDone: '{続|つづ}ける',
  timeUpStudy: '{今日|きょう}の {勉強|べんきょう}は ここまで！',
  timeUpFun: '{今日|きょう}は ここまで！ {続|つづ}きは また {明日|あした}',
  celebrateTitle: '{今日|きょう}の クエスト クリア！',
  funUnlocked: (min: number) => `ダンジョンで ${min}{分|ぷん} {遊|あそ}べるよ！`,
  funMinGain: (min: number) => `+${min}{分|ぷん}`,
  hooray: 'やったー！',
  allDone: '{今日|きょう}の {勉強|べんきょう}は {全部|ぜんぶ} おわり！ よく がんばったね',
  backHome: 'ホームへ もどる',
  rustyCard: 'さびた カード',
  eggs: 'タマゴ',
  hatch: 'かえす！',
  hatched: (name: string) => `${name}が {生|う}まれた！`,
  eggSteps: (s: number, n: number) => `あと ${n - s}{問|もん} {正解|せいかい}で {生|う}まれる`,
  chooseStarter: 'さいしょの あいぼうを {選|えら}んでね',
  partner: 'あいぼう',
  party: 'パーティ',
  setPartner: 'あいぼうに する',
  inParty: 'パーティに {入|い}れる',
  outParty: 'パーティから {外|はず}す',
  feed: 'エサを あげる',
  nickname: '{名前|なまえ}を つける',
  nameCancel: 'やめる',
  nameErase: '{消|け}す',
  nameOk: 'けってい',
  level: 'レベル',
  statAtk: 'こうげき',
  statDef: 'ぼうぎょ',
  statSpd: 'すばやさ',
  skillOf: (name: string) => `わざ: ${name}`,
  goldBonus: (label: string, n: number, pct: number) => `${label}の ゴールドカード ${n}まいで +${pct}%`,
  buy: '{買|か}う',
  notEnough: 'コインが たりないよ',
  bought: '{買|か}ったよ！',
  have: '{持|も}っている',
  needParty: 'で パーティを きめてね',
  deepest: (f: number, mana: number) => `さいこう ${f}{階|かい} ・ ✨マナ ${mana}`,
  start: '{出発|しゅっぱつ}！',
  startFrom: (f: number) => `${f}{階|かい} から`,
  resumeFrom: (f: number) => `{続|つづ}き（${f}{階|かい}）から`,
  floor: (f: number) => `{地下|ちか} ${f}{階|かい}`,
  advance: 'すすむ ▶',
  attack: 'たたかう',
  aim: 'ねらう',
  skill: 'わざ',
  magic: '{漢字|かんじ}まほう',
  swap: 'こうたい',
  run: 'にげる',
  cooldown: (n: number) => `（あと${n}）`,
  win: '{勝|か}った！',
  winBig: 'しょうり！',
  effStrong: 'こうかは ばつぐん！',
  effWeak: 'いまひとつ…',
  missText: 'ミス！',
  magicCast: (char: string) => `{漢字|かんじ}まほう「${char}」！`,
  skillCast: (name: string) => `${name}！`,
  runFail: 'にげられなかった！',
  bgm: 'おんがく',
  lost: 'みんな つかれちゃった… {町|まち}に もどろう',
  fled: 'うまく にげた！',
  seeYou: 'またね！',
  enemyAppears: 'モンスターが あらわれた！',
  bossAppears: 'ボスが あらわれた！',
  springHealed: (spring: string) => `${spring}で {元気|げんき}に なった！`,
  stairs: '{次|つぎ}の {階|かい}へ',
  treasure: '{宝|たから}{箱|ばこ}！',
  spring: '{回復|かいふく}の いずみ',
  empty: '{何|なに}も ない {部屋|へや}',
  toTown: '{町|まち}へ もどる',
  leaveTitle: '{町|まち}へ もどる？',
  leaveBody: 'あつめた ものは なくならないよ。この {階|かい}は さいしょから やりなおしに なるよ',
  leaveStay: '{続|つづ}ける',
  logout: 'おわる',
  cardLocked: 'まだ {見|み}つけていない',
  cardFled: 'にげだした！',
  cardRusty: 'さびている',
  bestWriting: '{一番|いちばん} きれいに {書|か}けた {字|じ}',
  examples: '{例文|れいぶん}',
  sound: '{音|おと}',
  bossName: 'ニガテン',
  bossCritical: 'かいしんの {一|いち}げき！',
  bossHit: 'こうげき！',
  setGoal: (n: number) => `${n}{問|もん}で 1セット`,
  setMeter: (done: number, size: number) => `おんぷ ${done} / ${size}`,
  setAll: '{全部|ぜんぶ} {正解|せいかい}！ ボーナス！',
  loading: '{読|よ}みこみ{中|ちゅう}…',
  error: 'うまく いかなかったよ。もう{一|いち}ど ためしてね',
  about: 'このアプリについて',
  newVersion: 'アプリが {新|あたら}しく なったよ！',
  reload: 'よみこみなおす',
};

interface LogLine {
  action: string;
  who: string;
  target?: string;
  damage?: number;
  miss?: boolean;
  effective?: string;
  fainted?: string | null;
}

function battleLine(l: LogLine): string {
  if (l.action === 'switch') return `${l.who} が でてきた！`;
  if (l.action === 'run') return l.miss ? 'にげられなかった！' : 'うまく にげた！';
  if (l.miss) return `${l.who} の わざは はずれた`;
  const what = l.action === 'magic' ? ui.magic : l.action === 'skill' ? ui.skill : 'こうげき';
  let s = `${l.who} の ${what}！ ${l.target} に ${l.damage}`;
  if (l.effective === 'strong') s += ' こうかは ばつぐん！';
  if (l.effective === 'weak') s += ' いまひとつ…';
  if (l.fainted) s += ` ${l.fainted} は たおれた`;
  return s;
}

const RAW = { kidText, slotBanner, musicBanner, typeName, reasonText, partnerLines, eventText, battleLine, ui };

export type KidTexts = typeof RAW;

/** 学年（と出題中に隠す字）に合わせて文言を作る。 */
export function makeKidTexts(o: ScriptOpts): KidTexts {
  return resolveTexts(RAW, o);
}

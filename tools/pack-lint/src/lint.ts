// Validation rules for content packs (6.3).
import { keyboardRange, midiOf, parseMusicSkill, sameNames, staffPosition, type MusicData } from '../../../web/packages/item-types/src/music/theory.ts';

export interface KanjiMeta {
  char: string;
  grade: number;
  on: string[];
  kun: string[];
}

export interface PackSkill {
  id: string;
  char?: string;
  grade: number;
  radical?: string;
  readings?: { on?: string[]; kun?: string[] };
  stroke_data?: string;
}

export interface PackItem {
  id: string;
  type: string;
  skills: string[];
  prompt: string;
  answer: string[];
  reviewed?: boolean;
  disabled?: boolean;
  data?: Record<string, unknown>;
}

export interface Pack {
  pack: string;
  version: number;
  subject: string;
  course: { id: string; grade: number; title: string };
  radical_types?: Record<string, string>;
  units: { id: string; title: string; skills: string[] }[];
  skills: PackSkill[];
  items: PackItem[];
}

export interface Finding {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

export const MAX_SENTENCE_CHARS = 20;
export const MIN_ITEMS_PER_SKILL = 3;
export const ITEM_TYPES = ['kanji.write', 'kanji.learn', 'kanji.read', 'yoji.learn', 'yoji.write', 'yoji.fill', 'yoji.meaning', 'music.learn', 'music.key', 'music.name', 'music.staff'];
export const MAX_MEANING_CHARS = 45;
export const MIN_DISTRACTORS = 2;
export const MONSTER_TYPES = ['moku', 'hi', 'do', 'kin', 'sui'];

const KANJI_RE = /[一-鿿々]/u;

export function kataToHira(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

const VOICED: Record<string, string[]> = {
  か: ['が'], き: ['ぎ'], く: ['ぐ'], け: ['げ'], こ: ['ご'],
  さ: ['ざ'], し: ['じ'], す: ['ず'], せ: ['ぜ'], そ: ['ぞ'],
  た: ['だ'], ち: ['ぢ'], つ: ['づ'], て: ['で'], と: ['ど'],
  は: ['ば', 'ぱ'], ひ: ['び', 'ぴ'], ふ: ['ぶ', 'ぷ'], へ: ['べ', 'ぺ'], ほ: ['ぼ', 'ぽ'],
};

/** Base readings of a kanji in hiragana: on-readings and kun stems (before okurigana). */
export function baseReadings(k: { on: string[]; kun: string[] }): string[] {
  const out = new Set<string>();
  for (const o of k.on) out.add(kataToHira(o));
  for (const raw of k.kun) {
    const r = raw.replace(/^-|-$/g, '');
    const [stem] = r.split('.');
    if (stem) out.add(stem);
    out.add(r.replace('.', ''));
  }
  return [...out].filter(Boolean);
}

/** Readings with sound changes in compounds: rendaku (連濁) and sokuon (促音). */
export function readingVariants(base: string[]): Set<string> {
  const out = new Set<string>();
  for (const r of base) {
    const forms = [r];
    const first = r[0];
    for (const v of VOICED[first] ?? []) forms.push(v + r.slice(1));
    for (const f of forms) {
      out.add(f);
      if (f.length >= 2 && 'つくちき'.includes(f[f.length - 1])) out.add(f.slice(0, -1) + 'っ');
    }
  }
  return out;
}

/** Can `reading` be split into consecutive readings of `chars`? */
export function matchesReading(reading: string, chars: string[], readingsOf: (ch: string) => Set<string>): boolean {
  if (chars.length === 0) return reading.length === 0;
  const vs = readingsOf(chars[0]);
  for (const v of vs) {
    if (reading.startsWith(v) && matchesReading(reading.slice(v.length), chars.slice(1), readingsOf)) return true;
  }
  return false;
}

export interface Segment {
  reading: string;
  start: number;
}

/** Split "お{{ゆ}}が わく" into plain text and {{segments}}. */
export function parsePrompt(prompt: string): { text: string; segments: Segment[] } {
  const segments: Segment[] = [];
  let text = '';
  const re = /\{\{([^}]*)\}\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt)) !== null) {
    text += prompt.slice(last, m.index);
    segments.push({ reading: m[1], start: text.length });
    text += m[1];
    last = m.index + m[0].length;
  }
  text += prompt.slice(last);
  return { text, segments };
}

/** 四字熟語パック: 熟語1つ = 1スキル。学年は「熟語として習う学年」（漢字の学年ではない）。 */
export function lintYoji(pack: Pack, kanji: Map<string, KanjiMeta>): Finding[] {
  const f: Finding[] = [];
  const err = (where: string, message: string) => f.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => f.push({ level: 'warning', where, message });
  const grade = pack.course?.grade;
  if (!pack.pack || !pack.version || !pack.subject || !pack.course?.id) err(pack.pack ?? '?', 'pack/version/subject/course are required');
  const readingsOf = (ch: string): Set<string> => {
    const k = kanji.get(ch);
    return k ? readingVariants(baseReadings(k)) : new Set();
  };
  const readable = (where: string, text: string, own: string) => {
    for (const ch of text) {
      if (!KANJI_RE.test(ch)) continue;
      const k = kanji.get(ch);
      if (!k) err(where, `「${ch}」は小学校で習わない字です（ひらがなにする）`);
      else if (k.grade > grade) err(where, `「${ch}」は${k.grade}年生の字です（ひらがなにする）`);
      else if (own.includes(ch)) err(where, `「${ch}」は答えの熟語に入っている字です（答えが見えてしまう）`);
    }
  };

  const idiomOf = new Map<string, string>();
  for (const s of pack.skills ?? []) {
    if (idiomOf.has(s.id)) err(s.id, 'duplicate skill id');
    const idiom = s.char ?? '';
    idiomOf.set(s.id, idiom);
    if (s.id !== `yoji:${idiom}`) err(s.id, 'yoji skill id must be yoji:<idiom>');
    if ([...idiom].length !== 4) err(s.id, '四字熟語は4文字');
    if (s.grade !== grade) err(s.id, `skill grade ${s.grade} != course grade ${grade}`);
    for (const ch of idiom) {
      const k = kanji.get(ch);
      if (!k) err(s.id, `「${ch}」は小学校で習う漢字ではありません（書き取りにできない）`);
      else if (k.grade > grade) err(s.id, `「${ch}」は${k.grade}年生の字: 熟語の学年(${grade})より後に習う字は使えない`);
    }
  }
  const inUnit = new Set<string>();
  for (const u of pack.units ?? []) {
    for (const s of u.skills) {
      if (!idiomOf.has(s)) err(u.id, `unknown skill ${s}`);
      if (inUnit.has(s)) err(u.id, `skill ${s} is in two units`);
      inUnit.add(s);
    }
  }
  for (const s of idiomOf.keys()) if (!inUnit.has(s)) warn(s, 'skill is not in any unit');

  const itemIds = new Set<string>();
  const kinds = new Map<string, Map<string, number>>();
  for (const it of pack.items ?? []) {
    const where = it.id;
    if (itemIds.has(it.id)) err(where, 'duplicate item id');
    itemIds.add(it.id);
    if (!ITEM_TYPES.includes(it.type)) err(where, `unknown type ${it.type}`);
    const idiom = it.answer?.[0] ?? '';
    if (it.skills?.length !== 1 || it.skills[0] !== `yoji:${idiom}` || it.answer.length !== 1) {
      err(where, `skills must be [yoji:${idiom}] and answer must be the idiom`);
      continue;
    }
    if (!idiomOf.has(it.skills[0])) {
      err(where, `unknown skill ${it.skills[0]}`);
      continue;
    }
    const k = kinds.get(it.skills[0]) ?? new Map<string, number>();
    k.set(it.type, (k.get(it.type) ?? 0) + 1);
    kinds.set(it.skills[0], k);
    const data = it.data ?? {};
    const reading = String(data.reading ?? '');
    if (!reading || /[^ぁ-ゖー]/.test(reading)) err(where, `data.reading は ひらがなで書く（「${reading}」）`);
    else if (!matchesReading(reading, [...idiom], readingsOf)) warn(where, `よみ「${reading}」が「${idiom}」の字の読みで割り切れない（特別な読みなら無視）`);
    if (it.type === 'yoji.write' || it.type === 'yoji.fill') {
      if (!it.prompt) err(where, '意味(prompt)がない');
      readable(where, it.prompt, idiom);
      if (it.prompt.replace(/\s/g, '').length > MAX_MEANING_CHARS) err(where, `意味が長すぎる (> ${MAX_MEANING_CHARS}文字)`);
    }
    if (it.type === 'yoji.fill') {
      const b = (data.blanks as unknown[]) ?? [];
      if (!Array.isArray(b) || b.length < 1 || b.length > 2 || b.some((x) => !Number.isInteger(x) || (x as number) < 0 || (x as number) > 3) || new Set(b).size !== b.length) {
        err(where, 'data.blanks は 0〜3 の重ならない整数を 1〜2 個');
      }
    }
    if (it.type === 'yoji.learn' || it.type === 'yoji.meaning') {
      const meaning = String(data.meaning ?? '');
      if (!meaning) err(where, 'data.meaning がない');
      readable(where, meaning, '');
      if (it.type === 'yoji.learn' && data.example) readable(where, String(data.example).split(idiom).join(''), '');
      if (it.type === 'yoji.meaning') {
        const d = (data.distractors as string[]) ?? [];
        if (d.length < MIN_DISTRACTORS) err(where, `まちがいの選択肢が ${d.length} 個しかない（${MIN_DISTRACTORS}個以上）`);
        if (d.includes(meaning) || new Set(d).size !== d.length) err(where, '選択肢が重複している');
        for (const x of d) readable(where, x, '');
      }
    }
  }
  for (const s of idiomOf.keys()) {
    const k = kinds.get(s) ?? new Map<string, number>();
    for (const t of ['yoji.learn', 'yoji.write', 'yoji.fill', 'yoji.meaning']) if (!k.get(t)) err(s, `${t} の問題がない`);
  }
  return f;
}

/** 五線から大きくはみ出さない範囲（下の線 = 0、上の線 = 8）。 */
const STAFF_RANGE = [-3, 11];

/** 音楽パック: スキル ID から記号と音が決まり、問題のデータと一致していること。 */
export function lintMusic(pack: Pack): Finding[] {
  const f: Finding[] = [];
  const err = (where: string, message: string) => f.push({ level: 'error', where, message });
  if (!pack.pack || !pack.version || !pack.course?.id) err(pack.pack ?? '?', 'pack/version/course are required');
  const ids = new Set<string>();
  for (const s of pack.skills ?? []) {
    if (ids.has(s.id)) err(s.id, 'duplicate skill id');
    ids.add(s.id);
    if (!s.char) err(s.id, 'char（表示名）がない');
    const p = parseMusicSkill(s.id);
    if (!p) err(s.id, 'skill id must be music:<k|t|b>:<notes>');
    else if (p.notes.length > 3) err(s.id, '音は 3 つまで');
  }
  const inUnit = new Set<string>();
  for (const u of pack.units ?? []) {
    for (const s of u.skills) {
      if (!ids.has(s)) err(u.id, `unknown skill ${s}`);
      if (inUnit.has(s)) err(u.id, `skill ${s} is in two units`);
      inUnit.add(s);
    }
  }
  for (const s of ids) if (!inUnit.has(s)) err(s, 'skill is not in any unit');
  const itemIds = new Set<string>();
  const kinds = new Map<string, Set<string>>();
  for (const it of pack.items ?? []) {
    const where = it.id;
    if (itemIds.has(it.id)) err(where, 'duplicate item id');
    itemIds.add(it.id);
    if (!it.type.startsWith('music.') || !ITEM_TYPES.includes(it.type)) err(where, `unknown type ${it.type}`);
    const skill = it.skills?.length === 1 && ids.has(it.skills[0]) ? parseMusicSkill(it.skills[0]) : null;
    if (!skill) {
      err(where, 'item needs exactly one known skill');
      continue;
    }
    kinds.set(it.skills[0], (kinds.get(it.skills[0]) ?? new Set()).add(it.type));
    const d = it.data as unknown as MusicData;
    try {
      if (d.clef !== skill.clef || !(skill.clef ? d.notes.join() === skill.notes.join() : sameNames(d.notes, skill.notes))) err(where, 'data の記号・音がスキルと違う');
      if (d.show === 'staff' && !d.clef) err(where, '楽譜を見せる問題には clef が必要');
      const [lo, hi] = keyboardRange(d.clef);
      for (const m of d.notes.map(midiOf)) if (m < lo || m > hi) err(where, '鍵盤の範囲の外の音');
      if (it.type === 'music.staff' && (!d.clef || !d.choices)) err(where, 'music.staff には clef と choices が必要');
      if (d.choices) {
        if (d.choices.length < 3) err(where, '選択肢が少ない');
        if (d.choices.filter((c) => sameNames(c, d.notes)).length !== 1) err(where, '正解の選択肢が 1 つではない');
        d.choices.forEach((c, i) => d.choices!.slice(i + 1).forEach((x) => sameNames(c, x) && err(where, `選択肢が重複: ${c.join('-')}`)));
      }
      if (it.type === 'music.staff' && d.show === 'key') {
        // 鍵盤を見せる問題では、同じ鍵盤になる選択肢（ファ♯ と ソ♭）があると正解が 2 つになる
        const keys = (d.choices ?? []).map((c) => c.map(midiOf).join());
        if (new Set(keys).size !== keys.length) err(where, '同じ鍵盤になる選択肢がある');
      }
      if (d.clef) {
        for (const n of [d.notes, ...(d.choices ?? [])].flat()) {
          const pos = staffPosition(n, d.clef);
          if (pos < STAFF_RANGE[0] || pos > STAFF_RANGE[1]) err(where, `${n} は五線から離れすぎ`);
        }
      }
    } catch (e) {
      err(where, String(e));
    }
  }
  for (const s of ids) {
    const need = parseMusicSkill(s)?.clef ? ['music.learn', 'music.key', 'music.name', 'music.staff'] : ['music.learn', 'music.key', 'music.name'];
    for (const t of need) if (!kinds.get(s)?.has(t)) err(s, `${t} の問題がない`);
  }
  return f;
}

export function lintPack(pack: Pack, kanji: Map<string, KanjiMeta>): Finding[] {
  if (pack.subject === 'yoji') return lintYoji(pack, kanji);
  if (pack.subject === 'music') return lintMusic(pack);
  const f: Finding[] = [];
  const err = (where: string, message: string) => f.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => f.push({ level: 'warning', where, message });
  const grade = pack.course?.grade;
  if (!pack.pack || !pack.version || !pack.subject || !pack.course?.id) err(pack.pack ?? '?', 'pack/version/subject/course are required');

  const skillIds = new Set<string>();
  const skillByChar = new Map<string, PackSkill>();
  for (const s of pack.skills ?? []) {
    if (skillIds.has(s.id)) err(s.id, 'duplicate skill id');
    skillIds.add(s.id);
    if (s.char) {
      skillByChar.set(s.char, s);
      const k = kanji.get(s.char);
      if (!k) err(s.id, `${s.char} is not an education kanji`);
      else if (k.grade !== s.grade) err(s.id, `grade ${s.grade} but 配当表 says ${k.grade}`);
      if (s.id !== `kanji:${s.char}`) err(s.id, 'kanji skill id must be kanji:<char>');
      if (!s.stroke_data) err(s.id, 'stroke_data missing');
    }
  }
  for (const [rad, t] of Object.entries(pack.radical_types ?? {})) {
    if (!MONSTER_TYPES.includes(t)) err(`radical_types.${rad}`, `unknown monster type ${t}`);
  }
  const inUnit = new Set<string>();
  for (const u of pack.units ?? []) {
    for (const s of u.skills) {
      if (!skillIds.has(s)) err(u.id, `unknown skill ${s}`);
      if (inUnit.has(s)) err(u.id, `skill ${s} is in two units`);
      inUnit.add(s);
    }
  }
  for (const s of skillIds) if (!inUnit.has(s)) warn(s, 'skill is not in any unit');

  // readings of every education kanji, for compounds and homophone checks
  const variantCache = new Map<string, Set<string>>();
  const readingsOf = (ch: string): Set<string> => {
    let v = variantCache.get(ch);
    if (!v) {
      const k = kanji.get(ch);
      v = k ? readingVariants(baseReadings(k)) : new Set();
      variantCache.set(ch, v);
    }
    return v;
  };
  const homophones = new Map<string, string[]>(); // base reading → pack chars
  for (const s of pack.skills ?? []) {
    if (!s.char || !kanji.get(s.char)) continue;
    for (const r of baseReadings(kanji.get(s.char)!)) homophones.set(r, [...(homophones.get(r) ?? []), s.char]);
  }

  const itemIds = new Set<string>();
  const writeCount = new Map<string, number>();
  const learn = new Set<string>();
  for (const it of pack.items ?? []) {
    const where = it.id;
    if (itemIds.has(it.id)) err(where, 'duplicate item id');
    itemIds.add(it.id);
    if (!ITEM_TYPES.includes(it.type)) err(where, `unknown type ${it.type}`);
    for (const s of it.skills ?? []) if (!skillIds.has(s)) err(where, `unknown skill ${s}`);
    if (!it.skills?.length) err(where, 'item has no skills');
    if (it.type === 'kanji.learn') {
      it.skills.forEach((s) => learn.add(s));
      continue;
    }
    if (it.type !== 'kanji.write') continue;
    const { text, segments } = parsePrompt(it.prompt);
    if (segments.length !== it.answer.length) {
      err(where, `${segments.length} {{}} parts but ${it.answer.length} answers`);
      continue;
    }
    const answerChars = it.answer.join('');
    const expectedSkills = [...answerChars].map((c) => `kanji:${c}`);
    if (expectedSkills.join(',') !== it.skills.join(',')) err(where, `skills must be the answer characters in order (${expectedSkills.join(',')})`);
    for (const s of it.skills) writeCount.set(s, (writeCount.get(s) ?? 0) + 1);

    // 1) kanji outside the answer must be learned by this grade
    const plain = text
      .split('')
      .filter((_, i) => !segments.some((sg) => i >= sg.start && i < sg.start + sg.reading.length))
      .join('');
    for (const ch of plain) {
      if (!KANJI_RE.test(ch)) continue;
      const k = kanji.get(ch);
      if (!k) err(where, `「${ch}」は小学校で習わない字です（ひらがなにする）`);
      else if (k.grade > grade) err(where, `「${ch}」は${k.grade}年生の字です（ひらがなにする）`);
      else if (k.grade === grade && !answerChars.includes(ch)) warn(where, `「${ch}」はこの学年で習う字です（まだ習っていないかも）`);
    }
    // 2) the reading must match a reading of the answer
    segments.forEach((sg, i) => {
      const ans = it.answer[i];
      if (/[^ぁ-ゖー]/.test(sg.reading)) err(where, `よみ「${sg.reading}」はひらがなで書く`);
      if (!matchesReading(sg.reading, [...ans], readingsOf)) err(where, `よみ「${sg.reading}」が「${ans}」の読みと合わない`);
      // 3) uniqueness: other single kanji with the same reading
      if (ans.length === 1) {
        const others = (homophones.get(sg.reading) ?? []).filter((c) => c !== ans);
        if (others.length) warn(where, `「${sg.reading}」は ${others.join('・')} とも読める（文で答えが決まるか確認）`);
      }
    });
    // 4) length and spacing
    const visible = text.replace(/\s/g, '');
    if (visible.length > MAX_SENTENCE_CHARS) err(where, `文が長すぎる (${visible.length}文字 > ${MAX_SENTENCE_CHARS})`);
    if (visible.length >= 9 && !/\s/.test(text)) warn(where, '文節の間を空ける');
  }
  for (const s of skillIds) {
    if ((writeCount.get(s) ?? 0) < MIN_ITEMS_PER_SKILL) err(s, `例文が ${writeCount.get(s) ?? 0} 件しかない（${MIN_ITEMS_PER_SKILL}件以上必要）`);
    if (!learn.has(s)) warn(s, 'kanji.learn item missing');
  }
  return f;
}

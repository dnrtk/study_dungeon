// Validation rules for content packs (6.3).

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
export const ITEM_TYPES = ['kanji.write', 'kanji.learn', 'kanji.read'];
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

export function lintPack(pack: Pack, kanji: Map<string, KanjiMeta>): Finding[] {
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

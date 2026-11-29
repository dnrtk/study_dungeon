// Monster art: SVG built from parts (body, eyes, horns, wings, tail ...). Each species has a
// fixed part set per evolution stage (content/game/species.json); colors come from the type palette.
// Framework-agnostic: returns SVG markup strings.

export interface Parts {
  body: string;
  eyes: string;
  mouth: string;
  horns: string;
  ears: string;
  wings: string;
  tail: string;
  pattern: string;
  feet: string;
  extra: string;
}

/** [main, dark, light, outline, accent] */
export type Palette = [string, string, string, string, string];

interface Anchor {
  cx: number;
  top: number;
  eyeY: number;
  left: number;
  right: number;
  bottom: number;
  body: (p: Palette) => string;
}

const OUT = 'stroke-width="3" stroke-linejoin="round"';

const BODIES: Record<string, Anchor> = {
  round: { cx: 100, top: 62, eyeY: 108, left: 44, right: 156, bottom: 170, body: (p) => `<ellipse cx="100" cy="117" rx="57" ry="53" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>` },
  blob: {
    cx: 100, top: 64, eyeY: 110, left: 42, right: 158, bottom: 170,
    body: (p) => `<path d="M100 64 C138 62 160 90 158 122 C157 152 135 170 100 170 C64 170 41 154 42 122 C43 88 64 66 100 64 Z" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>`,
  },
  tall: { cx: 100, top: 50, eyeY: 96, left: 56, right: 144, bottom: 172, body: (p) => `<ellipse cx="100" cy="111" rx="44" ry="61" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>` },
  drop: {
    cx: 100, top: 52, eyeY: 112, left: 46, right: 154, bottom: 170,
    body: (p) => `<path d="M100 52 C112 78 154 100 154 128 C154 154 130 170 100 170 C70 170 46 154 46 128 C46 100 88 78 100 52 Z" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>`,
  },
  square: { cx: 100, top: 66, eyeY: 106, left: 46, right: 154, bottom: 168, body: (p) => `<rect x="46" y="66" width="108" height="102" rx="28" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>` },
  long: { cx: 100, top: 76, eyeY: 112, left: 32, right: 168, bottom: 164, body: (p) => `<ellipse cx="100" cy="120" rx="68" ry="44" fill="${p[0]}" stroke="${p[3]}" ${OUT}/>` },
};

function eyes(kind: string, a: Anchor, p: Palette): string {
  const y = a.eyeY;
  const lx = a.cx - 20;
  const rx = a.cx + 20;
  const pupil = (x: number, r = 7) =>
    `<circle cx="${x}" cy="${y}" r="${r + 5}" fill="#fff" stroke="${p[3]}" stroke-width="2"/><circle cx="${x + 1}" cy="${y + 1}" r="${r}" fill="#2b2b3a"/><circle cx="${x + 3}" cy="${y - 3}" r="2.6" fill="#fff"/>`;
  switch (kind) {
    case 'big':
      return pupil(lx) + pupil(rx);
    case 'sleepy':
      return `<path d="M${lx - 9} ${y} q9 7 18 0 M${rx - 9} ${y} q9 7 18 0" fill="none" stroke="#2b2b3a" stroke-width="4" stroke-linecap="round"/>`;
    case 'sparkle':
      return pupil(lx, 8) + pupil(rx, 8) + `<path d="M${lx - 4} ${y + 4} l2 -2 l2 2 l-2 2z M${rx - 4} ${y + 4} l2 -2 l2 2 l-2 2z" fill="#fff"/>`;
    case 'wink':
      return pupil(lx) + `<path d="M${rx - 9} ${y + 1} q9 -8 18 0" fill="none" stroke="#2b2b3a" stroke-width="4" stroke-linecap="round"/>`;
    default:
      return `<circle cx="${lx}" cy="${y}" r="6" fill="#2b2b3a"/><circle cx="${rx}" cy="${y}" r="6" fill="#2b2b3a"/><circle cx="${lx + 2}" cy="${y - 2}" r="2" fill="#fff"/><circle cx="${rx + 2}" cy="${y - 2}" r="2" fill="#fff"/>`;
  }
}

function mouth(kind: string, a: Anchor): string {
  const y = a.eyeY + 22;
  const x = a.cx;
  switch (kind) {
    case 'fang':
      return `<path d="M${x - 12} ${y} q12 12 24 0" fill="none" stroke="#2b2b3a" stroke-width="3.5" stroke-linecap="round"/><path d="M${x - 7} ${y + 3} l3 6 l3 -5z" fill="#fff" stroke="#2b2b3a" stroke-width="1.5"/>`;
    case 'open':
      return `<ellipse cx="${x}" cy="${y + 3}" rx="9" ry="7" fill="#b33a3a" stroke="#2b2b3a" stroke-width="2.5"/><ellipse cx="${x}" cy="${y + 6}" rx="5" ry="3" fill="#ff8f8f"/>`;
    case 'cat':
      return `<path d="M${x - 11} ${y} q5.5 7 11 0 q5.5 7 11 0" fill="none" stroke="#2b2b3a" stroke-width="3" stroke-linecap="round"/>`;
    case 'tiny':
      return `<path d="M${x - 5} ${y + 1} q5 5 10 0" fill="none" stroke="#2b2b3a" stroke-width="3" stroke-linecap="round"/>`;
    default:
      return `<path d="M${x - 13} ${y - 2} q13 14 26 0" fill="none" stroke="#2b2b3a" stroke-width="3.5" stroke-linecap="round"/>`;
  }
}

function horns(kind: string, a: Anchor, p: Palette): string {
  const t = a.top + 6;
  const x = a.cx;
  const st = `stroke="${p[3]}" ${OUT}`;
  switch (kind) {
    case 'one':
      return `<path d="M${x - 9} ${t + 4} L${x} ${t - 26} L${x + 9} ${t + 4} Z" fill="${p[4]}" ${st}/>`;
    case 'two':
      return `<path d="M${x - 30} ${t + 10} L${x - 34} ${t - 20} L${x - 14} ${t + 2} Z M${x + 30} ${t + 10} L${x + 34} ${t - 20} L${x + 14} ${t + 2} Z" fill="${p[4]}" ${st}/>`;
    case 'antler':
      return `<path d="M${x - 20} ${t + 4} l-6 -24 m3 12 l-12 -8 M${x + 20} ${t + 4} l6 -24 m-3 12 l12 -8" fill="none" stroke="${p[1]}" stroke-width="6" stroke-linecap="round"/>`;
    case 'leaf':
      return `<path d="M${x} ${t + 2} C${x - 22} ${t - 10} ${x - 14} ${t - 34} ${x} ${t - 34} C${x + 14} ${t - 34} ${x + 22} ${t - 10} ${x} ${t + 2} Z" fill="${p[2]}" ${st}/><path d="M${x} ${t} L${x} ${t - 28}" stroke="${p[1]}" stroke-width="2.5"/>`;
    case 'flame':
      return `<path d="M${x} ${t + 4} C${x - 20} ${t - 6} ${x - 6} ${t - 22} ${x - 2} ${t - 36} C${x + 8} ${t - 22} ${x + 22} ${t - 12} ${x} ${t + 4} Z" fill="#ffb347" ${st}/><path d="M${x} ${t} C${x - 7} ${t - 6} ${x - 2} ${t - 14} ${x} ${t - 20} C${x + 4} ${t - 12} ${x + 8} ${t - 6} ${x} ${t} Z" fill="#fff3a0"/>`;
    case 'crown':
      return `<path d="M${x - 24} ${t + 6} L${x - 26} ${t - 16} L${x - 12} ${t - 4} L${x} ${t - 22} L${x + 12} ${t - 4} L${x + 26} ${t - 16} L${x + 24} ${t + 6} Z" fill="#ffd34d" ${st}/><circle cx="${x}" cy="${t - 2}" r="4" fill="#e4572e"/>`;
    case 'crystal':
      return `<path d="M${x} ${t + 6} L${x - 12} ${t - 10} L${x} ${t - 34} L${x + 12} ${t - 10} Z" fill="#bfe8ff" ${st}/><path d="M${x} ${t - 30} L${x} ${t + 2}" stroke="#fff" stroke-width="2"/>`;
    default:
      return '';
  }
}

function ears(kind: string, a: Anchor, p: Palette): string {
  const t = a.top + 14;
  const st = `stroke="${p[3]}" ${OUT}`;
  switch (kind) {
    case 'cat':
      return `<path d="M${a.left + 12} ${t + 14} L${a.left + 8} ${t - 22} L${a.left + 40} ${t} Z M${a.right - 12} ${t + 14} L${a.right - 8} ${t - 22} L${a.right - 40} ${t} Z" fill="${p[0]}" ${st}/>`;
    case 'long':
      return `<ellipse cx="${a.cx - 22}" cy="${t - 22}" rx="10" ry="30" fill="${p[0]}" ${st} transform="rotate(-12 ${a.cx - 22} ${t - 22})"/><ellipse cx="${a.cx + 22}" cy="${t - 22}" rx="10" ry="30" fill="${p[0]}" ${st} transform="rotate(12 ${a.cx + 22} ${t - 22})"/>`;
    case 'round':
      return `<circle cx="${a.left + 16}" cy="${t - 2}" r="15" fill="${p[1]}" ${st}/><circle cx="${a.right - 16}" cy="${t - 2}" r="15" fill="${p[1]}" ${st}/>`;
    case 'fin':
      return `<path d="M${a.left + 4} ${a.eyeY} L${a.left - 22} ${a.eyeY - 18} L${a.left - 14} ${a.eyeY + 12} Z M${a.right - 4} ${a.eyeY} L${a.right + 22} ${a.eyeY - 18} L${a.right + 14} ${a.eyeY + 12} Z" fill="${p[2]}" ${st}/>`;
    default:
      return '';
  }
}

function wings(kind: string, a: Anchor, p: Palette): string {
  const y = a.eyeY + 14;
  const st = `stroke="${p[3]}" ${OUT}`;
  const L = a.left + 6;
  const R = a.right - 6;
  switch (kind) {
    case 'small':
      return `<path d="M${L} ${y} C${L - 26} ${y - 28} ${L - 34} ${y + 4} ${L - 4} ${y + 16} Z M${R} ${y} C${R + 26} ${y - 28} ${R + 34} ${y + 4} ${R + 4} ${y + 16} Z" fill="${p[2]}" ${st}/>`;
    case 'bat':
      return `<path d="M${L} ${y - 6} L${L - 40} ${y - 34} L${L - 34} ${y - 4} L${L - 46} ${y + 6} L${L - 22} ${y + 10} L${L - 26} ${y + 24} Z M${R} ${y - 6} L${R + 40} ${y - 34} L${R + 34} ${y - 4} L${R + 46} ${y + 6} L${R + 22} ${y + 10} L${R + 26} ${y + 24} Z" fill="${p[1]}" ${st}/>`;
    case 'feather':
      return `<path d="M${L} ${y - 10} C${L - 50} ${y - 50} ${L - 60} ${y + 10} ${L - 6} ${y + 22} Z M${R} ${y - 10} C${R + 50} ${y - 50} ${R + 60} ${y + 10} ${R + 6} ${y + 22} Z" fill="#fff" ${st}/><path d="M${L - 12} ${y} l-22 -10 M${L - 10} ${y + 8} l-26 -2 M${R + 12} ${y} l22 -10 M${R + 10} ${y + 8} l26 -2" stroke="${p[2]}" stroke-width="3" stroke-linecap="round"/>`;
    case 'leaf':
      return `<path d="M${L} ${y} C${L - 30} ${y - 30} ${L - 50} ${y - 6} ${L - 44} ${y + 8} C${L - 30} ${y + 14} ${L - 12} ${y + 12} ${L} ${y} Z M${R} ${y} C${R + 30} ${y - 30} ${R + 50} ${y - 6} ${R + 44} ${y + 8} C${R + 30} ${y + 14} ${R + 12} ${y + 12} ${R} ${y} Z" fill="#7cc96b" ${st}/>`;
    default:
      return '';
  }
}

function tail(kind: string, a: Anchor, p: Palette): string {
  const x = a.right - 8;
  const y = a.bottom - 22;
  const st = `stroke="${p[3]}" ${OUT}`;
  switch (kind) {
    case 'short':
      return `<circle cx="${x + 8}" cy="${y}" r="12" fill="${p[1]}" ${st}/>`;
    case 'long':
      return `<path d="M${x - 6} ${y} C${x + 30} ${y + 4} ${x + 30} ${y - 40} ${x + 46} ${y - 44}" fill="none" stroke="${p[3]}" stroke-width="12" stroke-linecap="round"/><path d="M${x - 6} ${y} C${x + 30} ${y + 4} ${x + 30} ${y - 40} ${x + 46} ${y - 44}" fill="none" stroke="${p[1]}" stroke-width="7" stroke-linecap="round"/>`;
    case 'flame':
      return `<path d="M${x - 4} ${y} C${x + 20} ${y + 6} ${x + 30} ${y - 16} ${x + 26} ${y - 40} C${x + 44} ${y - 24} ${x + 46} ${y + 10} ${x - 4} ${y + 12} Z" fill="#ff8a3d" ${st}/>`;
    case 'fish':
      return `<path d="M${x - 4} ${y} L${x + 30} ${y - 22} L${x + 24} ${y + 2} L${x + 32} ${y + 24} Z" fill="${p[2]}" ${st}/>`;
    case 'leaf':
      return `<path d="M${x - 4} ${y} C${x + 18} ${y - 26} ${x + 44} ${y - 20} ${x + 44} ${y - 20} C${x + 40} ${y + 6} ${x + 16} ${y + 12} ${x - 4} ${y} Z" fill="#7cc96b" ${st}/>`;
    case 'curl':
      return `<path d="M${x - 4} ${y} C${x + 30} ${y} ${x + 36} ${y - 30} ${x + 20} ${y - 32} C${x + 8} ${y - 32} ${x + 10} ${y - 18} ${x + 20} ${y - 20}" fill="none" stroke="${p[1]}" stroke-width="8" stroke-linecap="round"/>`;
    default:
      return '';
  }
}

function pattern(kind: string, a: Anchor, p: Palette): string {
  const cx = a.cx;
  const by = a.bottom - 30;
  switch (kind) {
    case 'spots':
      return `<circle cx="${a.left + 22}" cy="${by - 6}" r="7" fill="${p[1]}" opacity=".55"/><circle cx="${a.right - 20}" cy="${by - 14}" r="9" fill="${p[1]}" opacity=".55"/><circle cx="${a.right - 34}" cy="${by + 8}" r="5" fill="${p[1]}" opacity=".55"/>`;
    case 'stripes':
      return `<path d="M${a.left + 10} ${by - 12} q12 -6 22 2 M${a.left + 6} ${by + 4} q14 -6 24 2 M${a.right - 10} ${by - 12} q-12 -6 -22 2 M${a.right - 6} ${by + 4} q-14 -6 -24 2" fill="none" stroke="${p[1]}" stroke-width="4" stroke-linecap="round" opacity=".7"/>`;
    case 'belly':
      return `<ellipse cx="${cx}" cy="${by + 2}" rx="30" ry="20" fill="${p[2]}" opacity=".9"/>`;
    case 'star':
      return `<ellipse cx="${cx}" cy="${by + 2}" rx="28" ry="19" fill="${p[2]}" opacity=".9"/><path d="M${cx} ${by - 10} l4 8 9 1 -7 6 2 9 -8 -5 -8 5 2 -9 -7 -6 9 -1z" fill="${p[4]}"/>`;
    default:
      return '';
  }
}

function feet(kind: string, a: Anchor, p: Palette): string {
  const y = a.bottom - 2;
  const st = `stroke="${p[3]}" stroke-width="3"`;
  switch (kind) {
    case 'two':
      return `<ellipse cx="${a.cx - 24}" cy="${y}" rx="15" ry="9" fill="${p[1]}" ${st}/><ellipse cx="${a.cx + 24}" cy="${y}" rx="15" ry="9" fill="${p[1]}" ${st}/>`;
    case 'four':
      return [-42, -16, 16, 42].map((dx) => `<ellipse cx="${a.cx + dx}" cy="${y}" rx="11" ry="8" fill="${p[1]}" ${st}/>`).join('');
    default:
      return '';
  }
}

function extra(kind: string, a: Anchor, p: Palette): string {
  const t = a.top;
  const x = a.cx;
  const st = `stroke="${p[3]}" stroke-width="2.5"`;
  switch (kind) {
    case 'sprout':
      return `<path d="M${x} ${t + 2} L${x} ${t - 14}" stroke="#4f9a45" stroke-width="4"/><path d="M${x} ${t - 12} C${x - 18} ${t - 26} ${x - 26} ${t - 10} ${x - 22} ${t - 6} C${x - 12} ${t - 2} ${x - 4} ${t - 6} ${x} ${t - 12} Z M${x} ${t - 12} C${x + 18} ${t - 26} ${x + 26} ${t - 10} ${x + 22} ${t - 6} C${x + 12} ${t - 2} ${x + 4} ${t - 6} ${x} ${t - 12} Z" fill="#9be07a" ${st}/>`;
    case 'tuft':
      return `<path d="M${x - 14} ${t + 6} C${x - 18} ${t - 10} ${x - 4} ${t - 8} ${x - 6} ${t - 22} C${x + 6} ${t - 12} ${x + 4} ${t - 4} ${x + 12} ${t - 14} C${x + 18} ${t - 2} ${x + 16} ${t + 4} ${x + 12} ${t + 6} Z" fill="#ffb347" ${st}/>`;
    case 'rock':
      return `<path d="M${x - 16} ${t + 8} l6 -16 l14 -2 l8 14 z" fill="#a8a29e" ${st}/>`;
    case 'bolt':
      return `<path d="M${x + 4} ${t - 22} L${x - 8} ${t} L${x} ${t} L${x - 4} ${t + 14} L${x + 10} ${t - 8} L${x + 2} ${t - 8} Z" fill="#ffd34d" ${st}/>`;
    case 'bubbles':
      return `<circle cx="${a.right + 6}" cy="${t + 10}" r="8" fill="#fff" opacity=".7" ${st}/><circle cx="${a.right + 18}" cy="${t - 6}" r="5" fill="#fff" opacity=".7" ${st}/><circle cx="${a.left - 4}" cy="${t + 2}" r="6" fill="#fff" opacity=".7" ${st}/>`;
    case 'cap':
      return `<path d="M${x - 40} ${t + 16} C${x - 40} ${t - 14} ${x + 40} ${t - 14} ${x + 40} ${t + 16} Z" fill="#9a6b43" ${st}/><path d="M${x - 34} ${t + 4} l68 0 M${x - 26} ${t - 4} l52 0" stroke="#5e3d22" stroke-width="2"/><path d="M${x} ${t - 8} l0 -10" stroke="#5e3d22" stroke-width="4"/>`;
    case 'vine':
      return `<path d="M${a.left} ${a.eyeY + 20} C${x - 20} ${a.eyeY + 44} ${x + 20} ${a.eyeY + 8} ${a.right} ${a.eyeY + 30}" fill="none" stroke="#4f9a45" stroke-width="5" stroke-linecap="round"/><circle cx="${x}" cy="${a.eyeY + 27}" r="5" fill="#9be07a"/>`;
    case 'mushroom':
      return `<path d="M${x - 46} ${t + 18} C${x - 44} ${t - 26} ${x + 44} ${t - 26} ${x + 46} ${t + 18} Z" fill="#e4572e" ${st}/><circle cx="${x - 18}" cy="${t - 2}" r="6" fill="#fff"/><circle cx="${x + 14}" cy="${t - 8}" r="7" fill="#fff"/><circle cx="${x + 30}" cy="${t + 8}" r="4" fill="#fff"/>`;
    case 'candle':
      return `<rect x="${x - 4}" y="${t - 14}" width="8" height="16" fill="#fff8e1" ${st}/><path d="M${x} ${t - 14} C${x - 9} ${t - 22} ${x - 2} ${t - 30} ${x} ${t - 36} C${x + 3} ${t - 30} ${x + 9} ${t - 22} ${x} ${t - 14} Z" fill="#ffb347"/>`;
    case 'sunrays':
      return Array.from({ length: 8 }, (_, i) => {
        const ang = (i / 8) * Math.PI * 2;
        const r1 = 70;
        const r2 = 84;
        return `<path d="M${(100 + Math.cos(ang) * r1).toFixed(1)} ${(117 + Math.sin(ang) * r1).toFixed(1)} L${(100 + Math.cos(ang) * r2).toFixed(1)} ${(117 + Math.sin(ang) * r2).toFixed(1)}" stroke="#ffd34d" stroke-width="6" stroke-linecap="round"/>`;
      }).join('');
    case 'sand':
      return `<circle cx="${a.left - 6}" cy="${a.bottom - 10}" r="3" fill="#d6b98c"/><circle cx="${a.right + 8}" cy="${a.bottom - 18}" r="4" fill="#d6b98c"/><circle cx="${a.right + 2}" cy="${a.bottom - 2}" r="2.5" fill="#d6b98c"/>`;
    case 'clay':
      return `<circle cx="${x - 30}" cy="${a.eyeY + 34}" r="4" fill="${p[1]}"/><circle cx="${x + 30}" cy="${a.eyeY + 34}" r="4" fill="${p[1]}"/>`;
    case 'mountain':
      return `<path d="M${x - 26} ${t + 8} L${x} ${t - 24} L${x + 26} ${t + 8} Z" fill="#8d9e6a" ${st}/><path d="M${x - 8} ${t - 12} L${x} ${t - 24} L${x + 8} ${t - 12} Z" fill="#fff"/>`;
    case 'bell':
      return `<path d="M${x - 10} ${a.eyeY + 44} C${x - 10} ${a.eyeY + 30} ${x + 10} ${a.eyeY + 30} ${x + 10} ${a.eyeY + 44} Z" fill="#ffd34d" ${st}/><circle cx="${x}" cy="${a.eyeY + 46}" r="3" fill="#b7791f"/>`;
    case 'shine':
      return `<path d="M${a.right + 4} ${t} l3 -9 l3 9 l9 3 l-9 3 l-3 9 l-3 -9 l-9 -3z" fill="#fff8b0" ${st}/><path d="M${a.left - 4} ${t + 20} l2 -6 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2z" fill="#fff8b0"/>`;
    case 'gear':
      return `<circle cx="${x}" cy="${a.bottom - 34}" r="14" fill="${p[2]}" ${st}/><circle cx="${x}" cy="${a.bottom - 34}" r="5" fill="${p[3]}"/>` +
        Array.from({ length: 6 }, (_, i) => {
          const ang = (i / 6) * Math.PI * 2;
          return `<rect x="${(x + Math.cos(ang) * 16 - 3).toFixed(1)}" y="${(a.bottom - 34 + Math.sin(ang) * 16 - 3).toFixed(1)}" width="6" height="6" fill="${p[2]}" ${st}/>`;
        }).join('');
    case 'coin':
      return `<circle cx="${x}" cy="${t + 16}" r="11" fill="#ffd34d" ${st}/><rect x="${x - 3}" y="${t + 11}" width="6" height="10" fill="none" stroke="#b7791f" stroke-width="2"/>`;
    case 'armor':
      return `<path d="M${x - 30} ${a.eyeY + 34} L${x + 30} ${a.eyeY + 34} L${x + 22} ${a.bottom - 12} L${x - 22} ${a.bottom - 12} Z" fill="${p[2]}" ${st}/><path d="M${x} ${a.eyeY + 38} L${x} ${a.bottom - 16}" stroke="${p[1]}" stroke-width="3"/>`;
    case 'droplet':
      return `<path d="M${x} ${t - 26} C${x + 8} ${t - 12} ${x + 10} ${t - 4} ${x} ${t + 2} C${x - 10} ${t - 4} ${x - 8} ${t - 12} ${x} ${t - 26} Z" fill="#bfe8ff" ${st}/>`;
    case 'tentacles':
      return [-30, -10, 10, 30].map((dx) => `<path d="M${x + dx} ${a.bottom - 6} q-6 14 0 22 q6 8 0 14" fill="none" stroke="${p[1]}" stroke-width="5" stroke-linecap="round"/>`).join('');
    case 'wave':
      return `<path d="M${x - 30} ${t + 6} C${x - 30} ${t - 24} ${x + 10} ${t - 28} ${x + 20} ${t - 10} C${x + 8} ${t - 16} ${x - 4} ${t - 6} ${x + 4} ${t + 6} Z" fill="#c4ecff" ${st}/>`;
    case 'snow':
      return `<path d="M${a.right + 8} ${t - 4} l0 18 M${a.right - 1} ${t + 5} l18 0 M${a.right + 2} ${t - 1} l12 12 M${a.right + 14} ${t - 1} l-12 12" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
    default:
      return '';
  }
}

export interface MonsterOptions {
  size?: number;
  flip?: boolean;
  /** 0, 1, 2 — evolution stage; later stages are drawn bigger with an aura */
  stage?: number;
  title?: string;
  /** dim (e.g. fainted) */
  faded?: boolean;
}

/** Render a monster from its parts and palette. */
export function monsterSvg(parts: Parts, palette: Palette, opts: MonsterOptions = {}): string {
  const a = BODIES[parts.body] ?? BODIES.round;
  const size = opts.size ?? 160;
  const stage = opts.stage ?? 0;
  const scale = [0.82, 0.92, 1][Math.max(0, Math.min(2, stage))];
  const aura = stage >= 2 ? `<circle cx="100" cy="112" r="92" fill="${palette[4]}" opacity=".18"/>` : '';
  const inner = [
    aura,
    tail(parts.tail, a, palette),
    wings(parts.wings, a, palette),
    feet(parts.feet, a, palette),
    ears(parts.ears === 'fin' ? 'none' : parts.ears, a, palette),
    a.body(palette),
    pattern(parts.pattern, a, palette),
    parts.ears === 'fin' ? ears('fin', a, palette) : '',
    horns(parts.horns, a, palette),
    extra(parts.extra, a, palette),
    eyes(parts.eyes, a, palette),
    mouth(parts.mouth, a),
    `<ellipse cx="${a.cx - 34}" cy="${a.eyeY + 18}" rx="7" ry="4" fill="#ff8fa3" opacity=".5"/><ellipse cx="${a.cx + 34}" cy="${a.eyeY + 18}" rx="7" ry="4" fill="#ff8fa3" opacity=".5"/>`,
  ].join('');
  const tf = `translate(100 115) scale(${opts.flip ? -scale : scale} ${scale}) translate(-100 -115)`;
  const title = opts.title ? `<title>${escapeXml(opts.title)}</title>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -10 220 210" width="${size}" height="${size}" role="img"${opts.faded ? ' opacity="0.4"' : ''}>${title}<g transform="${tf}">${inner}</g></svg>`;
}

/** An egg of a type (the type is visible from the start: no gacha). */
export function eggSvg(palette: Palette, opts: { size?: number; rare?: boolean; progress?: number; title?: string } = {}): string {
  const size = opts.size ?? 120;
  const p = Math.max(0, Math.min(1, opts.progress ?? 0));
  const cracks = p >= 1 ? `<path d="M62 92 l10 -10 l8 10 l10 -12 l8 10 l10 -8 l8 10" fill="none" stroke="${palette[3]}" stroke-width="3" stroke-linejoin="round"/>` : '';
  const rare = opts.rare
    ? `<path d="M40 40 l3 -9 l3 9 l9 3 l-9 3 l-3 9 l-3 -9 l-9 -3z M150 60 l2 -6 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2z" fill="#ffd34d"/>`
    : '';
  const title = opts.title ? `<title>${escapeXml(opts.title)}</title>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}" role="img">${title}
<path d="M100 22 C146 22 168 98 168 126 C168 164 138 186 100 186 C62 186 32 164 32 126 C32 98 54 22 100 22 Z" fill="${palette[2]}" stroke="${opts.rare ? '#d4a017' : palette[3]}" stroke-width="${opts.rare ? 6 : 4}"/>
<circle cx="76" cy="84" r="12" fill="${palette[0]}"/><circle cx="128" cy="120" r="16" fill="${palette[0]}"/><circle cx="84" cy="146" r="9" fill="${palette[1]}"/><circle cx="122" cy="64" r="7" fill="${palette[1]}"/>
${cracks}${rare}</svg>`;
}

/** さいごの いちげき boss "ニガテン": a grumpy-but-cute cloud. */
export function bossSvg(opts: { size?: number; hurt?: boolean } = {}): string {
  const size = opts.size ?? 180;
  const eyes = opts.hurt
    ? `<path d="M70 96 l14 10 M84 96 l-14 10 M116 96 l14 10 M130 96 l-14 10" stroke="#fff" stroke-width="5" stroke-linecap="round"/>`
    : `<path d="M66 90 l22 8 M134 90 l-22 8" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="78" cy="106" r="7" fill="#fff"/><circle cx="122" cy="106" r="7" fill="#fff"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}" role="img"><title>ニガテン</title>
<path d="M50 150 C20 150 18 112 42 104 C34 72 66 52 88 66 C98 40 140 40 148 70 C176 68 186 104 166 118 C186 140 166 162 144 152 C130 172 76 172 50 150 Z" fill="#5b4b8a" stroke="#2d2350" stroke-width="5"/>
<path d="M76 134 q24 -16 48 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
${eyes}<path d="M150 46 l8 -16 M160 52 l14 -8 M44 60 l-12 -10" stroke="#ffd34d" stroke-width="4" stroke-linecap="round"/></svg>`;
}

function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] as string);
}

export const PART_KINDS = {
  body: Object.keys(BODIES),
};

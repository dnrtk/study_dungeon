import { useQueries } from '@tanstack/react-query';
import type { KanjiTemplate } from '@kd/judge';

export async function fetchTemplate(code: string): Promise<KanjiTemplate> {
  const res = await fetch(`/content/kanjivg/${code}.json`);
  if (!res.ok) throw new Error(`template ${code}: ${res.status}`);
  return res.json();
}

export function codeOf(ch: string): string {
  return ch.codePointAt(0)!.toString(16).padStart(5, '0');
}

/** Load KanjiVG templates for some characters; returns null until all are ready. */
export function useTemplates(chars: string[]): Record<string, KanjiTemplate> | null {
  const qs = useQueries({
    queries: chars.map((ch) => ({ queryKey: ['tpl', ch], queryFn: () => fetchTemplate(codeOf(ch)), staleTime: Infinity, gcTime: Infinity })),
  });
  if (qs.some((q) => !q.data)) return null;
  return Object.fromEntries(chars.map((ch, i) => [ch, qs[i].data!]));
}

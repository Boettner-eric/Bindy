// Fuzzy matching for the command palette.
//
// Each space-separated word of the query must appear in the text as a
// subsequence. A letter may skip ahead within a word, but moving on to a
// later word it must match that word's first letter, so "ct" finds
// "Close tab" while "top" doesn't find "Switch to the other side of the
// split". Matches score higher at word starts and in runs. Returns
// { score, positions } or null when the text doesn't match.

const SEPARATOR = /[\s\-_/.:([]/;
const isWordStart = (text, i) =>
  i === 0 || SEPARATOR.test(text[i - 1]) || (/[a-z]/.test(text[i - 1]) && /[A-Z]/.test(text[i]));

// The next place letter ch can match after position at.
function nextMatch(text, lower, ch, at) {
  for (let i = lower.indexOf(ch, at + 1); i !== -1; i = lower.indexOf(ch, i + 1)) {
    const sameWord = !SEPARATOR.test(text.slice(at + 1, i));
    if (sameWord || isWordStart(text, i)) return i;
  }
  return -1;
}

// Best match of one word starting the search at each possible first letter.
function matchWord(word, text, lower) {
  let best = null;
  for (let start = lower.indexOf(word[0]); start !== -1; start = lower.indexOf(word[0], start + 1)) {
    const positions = [start];
    let score = isWordStart(text, start) ? 8 : 1;
    if (start === 0) score += 4;
    let at = start;
    for (let k = 1; k < word.length; k++) {
      const next = nextMatch(text, lower, word[k], at);
      if (next === -1) {
        score = -1;
        break;
      }
      if (next === at + 1) score += 5;
      else if (isWordStart(text, next)) score += 6;
      else score += 1 - Math.min((next - at) / 10, 0.9);
      positions.push(next);
      at = next;
    }
    if (score >= 0 && (!best || score > best.score)) best = { score, positions };
  }
  return best;
}

export function fuzzyMatch(query, text) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { score: 0, positions: [] };
  const lower = text.toLowerCase();
  let score = 0;
  const positions = new Set();
  for (const word of words) {
    const m = matchWord(word, text, lower);
    if (!m) return null;
    score += m.score;
    for (const p of m.positions) positions.add(p);
  }
  // Shorter texts with the same match are tighter matches.
  score -= text.length / 100;
  return { score, positions: [...positions].sort((a, b) => a - b) };
}

// Every word of the query appears in the text as is. For keywords, groups
// and URLs, where letters scattered across words would match nearly anything.
export function wordsMatch(query, text) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  if (!words.length || !words.every((w) => lower.includes(w))) return null;
  return { score: words.reduce((n, w) => n + w.length * 4, 0) };
}

// Rank items by the best of a fuzzy match on their label and a plain match
// on extra search text (keywords, group, URL; half weight). Keeps the
// original order for ties and for an empty query.
export function rankItems(query, items, { label = (x) => x.label, extra = () => "" } = {}) {
  if (!query.trim()) return items.map((item) => ({ item, positions: [] }));
  const out = [];
  items.forEach((item, index) => {
    const main = fuzzyMatch(query, label(item));
    const more = extra(item) ? wordsMatch(query, `${label(item)} ${extra(item)}`) : null;
    const score = Math.max(main ? main.score : -Infinity, more ? more.score / 2 : -Infinity);
    if (score === -Infinity) return;
    out.push({ item, score, index, positions: main ? main.positions : [] });
  });
  out.sort((a, b) => b.score - a.score || a.index - b.index);
  return out;
}

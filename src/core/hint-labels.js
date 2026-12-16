// Labels for quick-bind hints.

// Home-row first, like Vimium.
export const HINT_ALPHABET = "sadfjklewcmpgh";

// n labels, all the same length, so none is a prefix of another.
export function hintLabels(n, alphabet = HINT_ALPHABET) {
  if (n <= 0) return [];
  let len = 1;
  while (alphabet.length ** len < n) len++;
  const labels = [];
  for (let i = 0; i < n; i++) {
    let label = "";
    for (let k = len - 1, x = i; k >= 0; k--) {
      label = alphabet[x % alphabet.length] + label;
      x = Math.floor(x / alphabet.length);
    }
    labels.push(label);
  }
  return labels;
}

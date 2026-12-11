export type DiffMark = { start: number; end: number; exact: boolean };

export function readDiffPreview(diff: string, limit: number, countChanges = false) {
  const lines: string[] = [];
  let start = 0, additions = 0, deletions = 0, truncated = false;
  while (start < diff.length) {
    if (lines.length === limit) {
      truncated = true;
      if (!countChanges) break;
    }
    const newline = diff.indexOf("\n", start);
    const end = newline < 0 ? diff.length : newline;
    if (lines.length < limit) lines.push(diff.slice(start, end));
    if (countChanges) {
      if (diff[start] === "+") additions++;
      if (diff[start] === "-") deletions++;
    }
    start = end + 1;
  }
  return { lines, truncated, additions, deletions };
}

export type DiffRowData = {
  kind: "add" | "del" | "ctx" | "hunk" | "meta";
  oldNo: number | null; newNo: number | null; text: string;
  marks?: DiffMark[];
  hunkIndex?: number;
  skippedLines?: number;
};

// Parse unified-diff lines into rows carrying old/new line numbers, taken from
// each `@@ -a,b +c,d @@` hunk header. Line numbers start at 1 so a header-less
// diff (an untracked file's synthetic all-additions preview) numbers correctly.
export function parseDiffRows(lines: string[]): DiffRowData[] {
  let oldNo = 1, newNo = 1;
  let hunkIndex = 0;
  let previousHunkEnd: { old: number; new: number } | null = null;
  const rows: DiffRowData[] = [];
  for (const line of lines) {
    if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      let skippedLines: number | undefined;
      if (m) {
        oldNo = Number(m[1]); newNo = Number(m[3]);
        const oldCount = m[2] === undefined ? 1 : Number(m[2]);
        const newCount = m[4] === undefined ? 1 : Number(m[4]);
        // Empty ranges point after their line; nonempty ranges start at it.
        const oldStart = oldNo - (oldCount === 0 ? 0 : 1);
        const newStart = newNo - (newCount === 0 ? 0 : 1);
        if (previousHunkEnd) {
          const oldGap = oldStart - previousHunkEnd.old;
          const newGap = newStart - previousHunkEnd.new;
          if (oldGap > 0 && oldGap === newGap) skippedLines = oldGap;
        }
        previousHunkEnd = { old: oldStart + oldCount, new: newStart + newCount };
      } else {
        previousHunkEnd = null;
      }
      rows.push({ kind: "hunk", oldNo: null, newNo: null, text: line, hunkIndex: hunkIndex++, skippedLines });
    } else if (line.startsWith("\\")) {           // "\ No newline at end of file"
      rows.push({ kind: "meta", oldNo: null, newNo: null, text: line });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", oldNo: null, newNo, text: line.slice(1) });
      newNo++;
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", oldNo, newNo: null, text: line.slice(1) });
      oldNo++;
    } else {
      const text = line.startsWith(" ") ? line.slice(1) : line;
      rows.push({ kind: "ctx", oldNo, newNo, text });
      oldNo++; newNo++;
    }
  }
  return rows;
}

// Row indices always refer to the original patch, including its metadata.
export type DiffPair = { left: number | null; right: number | null };
type Range = { start: number; end: number };
type HighlightBudget = { cells: number; marks: number; pairCells: number };

function markTokens(text: string, edits: Range[]): DiffMark[] {
  if (!edits.length) return [];
  const mask = new Uint8Array(text.length);
  for (const { start, end } of edits) mask.fill(2, start, end);
  // Keep a short identifier or format placeholder recognizable around a small edit.
  for (const match of text.matchAll(/[%$@#]?[\p{L}\p{N}_]+/gu)) {
    const word = match[0], start = match.index!;
    if (word.length > 32 || !mask.subarray(start, start + word.length).includes(2)) continue;
    for (let i = start; i < start + word.length; i++) if (!mask[i]) mask[i] = 1;
  }
  const marks: DiffMark[] = [];
  for (let i = 0; i < mask.length;) {
    const start = i, strength = mask[i++];
    while (i < mask.length && mask[i] === strength) i++;
    if (strength) marks.push({ start, end: i, exact: strength === 2 });
  }
  return marks;
}

function compareCharacters(before: string, after: string, budget: HighlightBudget): [DiffMark[], DiffMark[]] {
  if (!budget.marks || !budget.cells || before === after || Math.max(before.length, after.length) > 4096) return [[], []];
  const left = Array.from(before), right = Array.from(after);
  let start = 0, l = left.length, r = right.length;
  while (start < l && start < r && left[start] === right[start]) start++;
  while (l > start && r > start && left[l - 1] === right[r - 1]) { l--; r--; }
  const stride = r - start + 1;
  const cells = (l - start + 1) * stride;
  if (cells > 32768 || cells > budget.cells) return [[], []];
  budget.cells -= cells;
  const offsets = (chars: string[]) => {
    const values = [0];
    for (const char of chars) values.push(values[values.length - 1] + char.length);
    return values;
  };
  const a = offsets(left), b = offsets(right);
  const oldEdits: Range[] = [], newEdits: Range[] = [];
  const runs = new Uint16Array(cells);
  for (let i = l - 1; i >= start; i--) {
    for (let j = r - 1; j >= start; j--) {
      const k = (i - start) * stride + j - start;
      if (left[i] === right[j]) runs[k] = 1 + runs[k + stride + 1];
    }
  }

  // Anchor on contiguous unchanged text. Matching isolated letters across an
  // entire rewritten sentence would scatter the highlight over unrelated words.
  const collect = (lo: number, hi: number, from: number, to: number) => {
    const size = (hi - lo) * (to - from);
    let length = 0, oldMatch = lo, newMatch = from;
    if (size && size <= budget.cells) {
      budget.cells -= size;
      for (let i = lo; i < hi; i++) {
        for (let j = from; j < to; j++) {
          const run = Math.min(runs[(i - start) * stride + j - start], hi - i, to - j);
          if (run > length) { length = run; oldMatch = i; newMatch = j; }
        }
      }
    }
    const threshold = Math.max(hi - lo, to - from) > 12 ? 3 : 1;
    if (length >= threshold) {
      collect(lo, oldMatch, from, newMatch);
      collect(oldMatch + length, hi, newMatch + length, to);
    } else {
      if (lo < hi) oldEdits.push({ start: a[lo], end: a[hi] });
      if (from < to) newEdits.push({ start: b[from], end: b[to] });
    }
  };
  collect(start, l, start, r);
  const marks: [DiffMark[], DiffMark[]] = [markTokens(before, oldEdits), markTokens(after, newEdits)];
  const count = marks[0].length + marks[1].length;
  if (count > budget.marks) { budget.marks = 0; return [[], []]; }
  budget.marks -= count;
  return marks;
}

function lineSignature(text: string) {
  const trimmed = text.trim();
  const sample = (trimmed.length > 256 ? trimmed.slice(0, 144) + trimmed.slice(-112) : trimmed).replace(/\s+/g, " ");
  const grams = new Set<number>();
  for (let i = 1; i < sample.length; i++) grams.add(sample.charCodeAt(i - 1) * 65536 + sample.charCodeAt(i));
  return { sample, grams };
}

type Signature = ReturnType<typeof lineSignature>;

function similarity(a: Signature, b: Signature, shared?: number) {
  if (a.sample === b.sample) return 1;
  if (shared === undefined) {
    shared = 0;
    for (const gram of a.grams) if (b.grams.has(gram)) shared++;
  }
  const dice = 2 * shared / Math.max(1, a.grams.size + b.grams.size);
  const shortest = Math.min(a.sample.length, b.sample.length);
  let prefix = 0;
  while (prefix < shortest && a.sample[prefix] === b.sample[prefix]) prefix++;
  // A field declaration can keep its entire prefix while its comment is rewritten.
  return prefix < 10 ? dice : Math.max(dice, Math.sqrt(prefix / Math.max(a.sample.length, b.sample.length)));
}

// Index each bigram once instead of testing every character against every line.
function sharedBigrams(left: Signature[], right: Signature[]) {
  const byGram = new Map<number, number[]>();
  right.forEach(({ grams }, j) => {
    for (const gram of grams) {
      const list = byGram.get(gram);
      if (list) list.push(j);
      else byGram.set(gram, [j]);
    }
  });
  const counts = new Uint16Array(left.length * right.length);
  left.forEach(({ grams }, i) => {
    const offset = i * right.length;
    for (const gram of grams) {
      const matches = byGram.get(gram);
      if (matches) for (const j of matches) counts[offset + j]++;
    }
  });
  return counts;
}

function pairReplacement(rows: DiffRowData[], start: number, mid: number, end: number, pairs: DiffPair[], budget: HighlightBudget) {
  const n = mid - start, m = end - mid;
  const append = (left: number | null, right: number | null) => {
    if (left !== null && right !== null) {
      [rows[left].marks, rows[right].marks] = compareCharacters(rows[left].text, rows[right].text, budget);
    }
    pairs.push({ left, right });
  };
  const cells = n * m;
  if (cells > 4096 || (cells > 32 && cells > budget.pairCells)) {
    // For large rewrites only align unambiguous positional matches.
    if (n === m) {
      for (let i = 0; i < n; i++) {
        if (similarity(lineSignature(rows[start + i].text), lineSignature(rows[mid + i].text)) >= 0.55) append(start + i, mid + i);
        else { append(start + i, null); append(null, mid + i); }
      }
    } else {
      for (let i = start; i < mid; i++) append(i, null);
      for (let j = mid; j < end; j++) append(null, j);
    }
    return;
  }
  budget.pairCells = Math.max(0, budget.pairCells - cells);
  const a = rows.slice(start, mid).map(row => lineSignature(row.text));
  const b = rows.slice(mid, end).map(row => lineSignature(row.text));
  const common = cells >= 128 ? sharedBigrams(a, b) : undefined;
  const stride = m + 1;
  const scores = new Float32Array((n + 1) * stride);
  const moves = new Uint8Array(scores.length);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const k = i * stride + j, match = similarity(a[i], b[j], common?.[i * m + j]);
      const paired = match >= 0.4 ? match + scores[k + stride + 1] : -1;
      const nextLeft = scores[k + stride], nextRight = scores[k + 1];
      if (paired >= Math.max(nextLeft, nextRight)) { scores[k] = paired; moves[k] = 2; }
      else if (nextRight > nextLeft) { scores[k] = nextRight; moves[k] = 1; }
      else scores[k] = nextLeft;
    }
  }
  let i = 0, j = 0;
  while (i < n || j < m) {
    const move = moves[i * stride + j];
    if (i === n || (j < m && move === 1)) append(null, mid + j++);
    else if (j === m || move === 0) append(start + i++, null);
    else append(start + i++, mid + j++);
  }
}

export function buildDiffView(lines: string[]) {
  const rows = parseDiffRows(lines);
  const pairs: DiffPair[] = [];
  // A bounded patch can still contain thousands of tiny edits on every line.
  const budget = { cells: 1_000_000, marks: 4096, pairCells: 4096 };
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind === "del") {
      const start = i;
      while (i < rows.length && rows[i].kind === "del") i++;
      const mid = i;
      while (i < rows.length && rows[i].kind === "add") i++;
      if (i > mid) pairReplacement(rows, start, mid, i, pairs, budget);
      else for (let j = start; j < mid; j++) pairs.push({ left: j, right: null });
    } else {
      pairs.push({ left: rows[i].kind === "add" ? null : i, right: i });
      i++;
    }
  }
  const maxLine = rows.reduce((max, row) => Math.max(max, row.oldNo ?? 0, row.newNo ?? 0), 0);
  return { rows, pairs, digits: Math.max(2, String(maxLine).length), hunks: rows.filter(row => row.kind === "hunk").length };
}


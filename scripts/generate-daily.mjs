import fs from 'node:fs';
import { generateDailyPuzzle, verifyPuzzleMove } from '../js/puzzle_solver.js';

function getTaiwanDateKey(nowMs = Date.now()) {
  const twMs = nowMs + 8 * 3_600_000;
  const d = new Date(twMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const dateKey = getTaiwanDateKey();
const puzzle = generateDailyPuzzle(dateKey, 12_000);

if (!puzzle) {
  console.error('[DailyPuzzle] Failed to generate valid >= 3-step puzzle.');
  process.exit(1);
}

// 寫檔前做最終首步驗證，100% 確保題目可解
const sanity = verifyPuzzleMove(puzzle.state, puzzle.bestFirstMove, puzzle.plies);
if (!sanity.validMove || sanity.blunder) {
  console.error('[DailyPuzzle] Sanity check failed for bestFirstMove.');
  process.exit(1);
}

const output = {
  id: puzzle.id,
  dateKey: puzzle.dateKey,
  targetStars: puzzle.targetStars,
  title: puzzle.title,
  stars: puzzle.stars,
  stepsToWin: puzzle.stepsToWin,
  plies: puzzle.plies,
  bestFirstMove: puzzle.bestFirstMove,
  setupMoves: puzzle.setupMoves,
  generatedAt: new Date().toISOString()
};

fs.writeFileSync('daily_puzzle.json', JSON.stringify(output, null, 2) + '\n', 'utf8');
console.log(
  `[DailyPuzzle] Saved ${dateKey}: ${output.title} (${output.stars}★ / target ${output.targetStars}★, ` +
  `${output.stepsToWin} steps, ${output.plies} plies) in ${puzzle.elapsedMs}ms (${puzzle.scanned} boards)`
);

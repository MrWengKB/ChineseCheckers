// Pure JS heuristic AI engine for Chinese Checkers
// Reuses rules.js legal move generation (100% compliant with Classic/Super jump & neutral-stop rules)

import {
  CELLS,
  DIST_TO_TIP,
  EMPTY,
  HOME_SET,
  LATERAL_OFFSET,
  TARGET_IDS,
  TARGET_SET,
  hexDistance,
  opponentOf,
} from './board-data.js';
import {
  applyMoveInPlace,
  countInTarget,
  getAllLegalMoves,
  isCampBlocked,
  undoMoveInPlace,
} from './rules.js';

export const AI_LEVELS = {
  easy: {
    id: 'easy',
    name: '入门',
    desc: 'depth 1 · 轻度随机，适合休闲热身',
    depth: 1,
    beamWidths: [14],
    timeBudgetMs: 120,
    noise: 26,
  },
  standard: {
    id: 'standard',
    name: '标准',
    desc: 'depth 2 Alpha-Beta · 兼顾推进与卡位',
    depth: 2,
    beamWidths: [16, 12],
    timeBudgetMs: 280,
    noise: 0,
  },
  advanced: {
    id: 'advanced',
    name: '进阶',
    desc: 'depth 3 Alpha-Beta · 寻找长连跳与积极阻挡',
    depth: 3,
    beamWidths: [14, 10, 8],
    timeBudgetMs: 440,
    noise: 0,
  },
};

const WIN_SCORE = 100000;

/**
 * Evaluate a single player's board state (higher is better for `player`).
 */
function evaluatePlayer(board, player) {
  const opp = opponentOf(player);
  const distTable = DIST_TO_TIP[player];
  const targetSet = TARGET_SET[player];
  const homeSet = HOME_SET[player];
  const targetIds = TARGET_IDS[player];

  let inTarget = 0;
  let totalDist = 0;
  let lateralPenalty = 0;
  let targetDepthBonus = 0;
  let ownInOwnHome = 0;
  let max1 = 0;
  let max2 = 0;

  const outsidePieces = [];

  for (let id = 0; id < CELLS.length; id++) {
    if (board[id] !== player) continue;
    const d = distTable[id];
    totalDist += d;

    if (d > max1) {
      max2 = max1;
      max1 = d;
    } else if (d > max2) {
      max2 = d;
    }

    if (targetSet.has(id)) {
      inTarget++;
      // Reward filling deeper target slots first so entrance stays open
      targetDepthBonus += (4 - d) * 6;
    } else {
      outsidePieces.push(id);
      lateralPenalty += LATERAL_OFFSET[id] * 2.1;
      if (homeSet.has(id)) {
        ownInOwnHome++;
      }
    }
  }

  if (inTarget === 10) return WIN_SCORE;

  // Endgame precision: when 6+ pieces are already in target, guide remaining pieces to empty target slots
  let endgameSlotPenalty = 0;
  if (inTarget >= 6 && outsidePieces.length > 0) {
    const emptyTargets = [];
    for (let i = 0; i < targetIds.length; i++) {
      const tid = targetIds[i];
      if (board[tid] === EMPTY) emptyTargets.push(tid);
    }
    if (emptyTargets.length > 0) {
      for (let i = 0; i < outsidePieces.length; i++) {
        const pid = outsidePieces[i];
        let bestD = 99;
        for (let j = 0; j < emptyTargets.length; j++) {
          const d = hexDistance(pid, emptyTargets[j]);
          if (d < bestD) bestD = d;
        }
        endgameSlotPenalty += bestD * 14;
      }
    }
  }

  // Anti-camp-block: if opponent is filling our home triangle, strongly discourage leaving pieces behind there
  let campPenalty = 0;
  if (ownInOwnHome > 0) {
    const oppInOurHome = countInTarget(board, opp);
    if (oppInOurHome >= 7) {
      campPenalty = ownInOwnHome * (oppInOurHome >= 9 ? 480 : 120);
    }
  }

  // Straggler penalty (掉队惩罚)
  const stragglerPenalty = max1 * 9.5 + max2 * 4.5;

  return (
    -totalDist * 18 -
    stragglerPenalty -
    lateralPenalty -
    endgameSlotPenalty -
    campPenalty +
    inTarget * 28 +
    targetDepthBonus
  );
}

/**
 * Evaluate board from `rootPlayer`'s perspective.
 */
function evaluateBoard(board, rootPlayer) {
  const opp = opponentOf(rootPlayer);
  const myScore = evaluatePlayer(board, rootPlayer);
  if (myScore >= WIN_SCORE) return WIN_SCORE;
  const oppScore = evaluatePlayer(board, opp);
  if (oppScore >= WIN_SCORE) return -WIN_SCORE;

  // Slightly prioritize own advancement while accounting for opponent progress & blocking
  return myScore - oppScore * 0.85;
}

/**
 * Fast move ordering score (higher = search first).
 */
function quickMoveScore(board, move, player, lastMoveToAvoid) {
  const distTable = DIST_TO_TIP[player];
  const targetSet = TARGET_SET[player];
  const homeSet = HOME_SET[player];

  const dFrom = distTable[move.from];
  const dTo = distTable[move.to];
  let score = (dFrom - dTo) * 20;

  // Favor multi-hops and entering target
  if (move.type === 'jump') {
    score += (move.path.length - 1) * 3.5;
  }
  if (!targetSet.has(move.from) && targetSet.has(move.to)) {
    score += 36;
  } else if (targetSet.has(move.from) && !targetSet.has(move.to)) {
    score -= 40;
  }

  // Favor pulling stragglers out of home
  if (homeSet.has(move.from) && !homeSet.has(move.to)) {
    score += 14;
  }

  // Keep pieces near the central corridor
  score += (LATERAL_OFFSET[move.from] - LATERAL_OFFSET[move.to]) * 2.5;

  // Penalize immediate reversal of previous move
  if (
    lastMoveToAvoid &&
    move.from === lastMoveToAvoid.to &&
    move.to === lastMoveToAvoid.from
  ) {
    score -= 60;
  }

  return score;
}

function orderAndPruneMoves(board, moves, player, beamWidth, lastMoveToAvoid) {
  const scored = moves.map((m) => ({
    move: m,
    qScore: quickMoveScore(board, m, player, lastMoveToAvoid),
  }));
  scored.sort((a, b) => b.qScore - a.qScore);
  if (beamWidth && scored.length > beamWidth) {
    return scored.slice(0, beamWidth).map((s) => s.move);
  }
  return scored.map((s) => s.move);
}

/**
 * Choose the best legal move for `aiPlayer`.
 * Returns a move object { from, to, type, path } or null if no legal move exists.
 */
export function chooseAIMove(board, aiPlayer, rules, levelId = 'standard', options = {}) {
  const config = AI_LEVELS[levelId] || AI_LEVELS.standard;
  const allMoves = getAllLegalMoves(board, aiPlayer, rules);
  if (allMoves.length === 0) return null;
  if (allMoves.length === 1) return allMoves[0];

  const opp = opponentOf(aiPlayer);
  const lastMoveToAvoid = options.lastAiMove || null;

  // Immediate winning move check (10 pieces in target)
  for (let i = 0; i < allMoves.length; i++) {
    const m = allMoves[i];
    applyMoveInPlace(board, m);
    const won = countInTarget(board, aiPlayer) === 10;
    undoMoveInPlace(board, m);
    if (won) return m;
  }

  // If opponent is currently camp-blocked by us (9 of opp + 1 of us in our home),
  // prioritize vacating our home immediately so we don't forfeit via 3-turn rule
  if (isCampBlocked(board, opp)) {
    const homeSet = HOME_SET[aiPlayer];
    const vacateMoves = allMoves.filter(
      (m) => homeSet.has(m.from) && !homeSet.has(m.to)
    );
    if (vacateMoves.length > 0) {
      const orderedVacate = orderAndPruneMoves(board, vacateMoves, aiPlayer, 6, null);
      return orderedVacate[0];
    }
  }

  const deadline = performance.now() + config.timeBudgetMs;
  const rootMoves = orderAndPruneMoves(
    board,
    allMoves,
    aiPlayer,
    config.beamWidths[0],
    lastMoveToAvoid
  );

  // Depth 1 (Easy): evaluate 1-ply with mild random jitter
  if (config.depth <= 1) {
    let bestMove = rootMoves[0];
    let bestScore = -Infinity;
    for (let i = 0; i < rootMoves.length; i++) {
      const m = rootMoves[i];
      applyMoveInPlace(board, m);
      let sc = evaluateBoard(board, aiPlayer);
      undoMoveInPlace(board, m);

      if (
        lastMoveToAvoid &&
        m.from === lastMoveToAvoid.to &&
        m.to === lastMoveToAvoid.from
      ) {
        sc -= 50;
      }
      if (config.noise > 0) {
        sc += (Math.random() - 0.5) * config.noise;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = m;
      }
    }
    return bestMove;
  }

  // Alpha-Beta Minimax for depth 2 / 3
  let timedOut = false;

  function alphaBeta(depth, ply, currentPlayer, alpha, beta) {
    if (performance.now() > deadline) {
      timedOut = true;
      return evaluateBoard(board, aiPlayer);
    }

    if (depth === 0) {
      return evaluateBoard(board, aiPlayer);
    }

    if (countInTarget(board, aiPlayer) === 10) return WIN_SCORE - ply;
    if (countInTarget(board, opp) === 10) return -WIN_SCORE + ply;

    const moves = getAllLegalMoves(board, currentPlayer, rules);
    if (moves.length === 0) {
      return evaluateBoard(board, aiPlayer);
    }

    const beam = config.beamWidths[ply] || 8;
    const ordered = orderAndPruneMoves(board, moves, currentPlayer, beam, null);
    const maximizing = currentPlayer === aiPlayer;
    const nextPlayer = opponentOf(currentPlayer);

    if (maximizing) {
      let value = -Infinity;
      for (let i = 0; i < ordered.length; i++) {
        const m = ordered[i];
        applyMoveInPlace(board, m);
        const childVal = alphaBeta(depth - 1, ply + 1, nextPlayer, alpha, beta);
        undoMoveInPlace(board, m);
        if (childVal > value) value = childVal;
        if (value > alpha) alpha = value;
        if (alpha >= beta || timedOut) break;
      }
      return value;
    } else {
      let value = Infinity;
      for (let i = 0; i < ordered.length; i++) {
        const m = ordered[i];
        applyMoveInPlace(board, m);
        const childVal = alphaBeta(depth - 1, ply + 1, nextPlayer, alpha, beta);
        undoMoveInPlace(board, m);
        if (childVal < value) value = childVal;
        if (value < beta) beta = value;
        if (alpha >= beta || timedOut) break;
      }
      return value;
    }
  }

  let bestMove = rootMoves[0];
  let bestVal = -Infinity;
  let alpha = -Infinity;
  const beta = Infinity;

  for (let i = 0; i < rootMoves.length; i++) {
    const m = rootMoves[i];
    applyMoveInPlace(board, m);
    let val = alphaBeta(config.depth - 1, 1, opp, alpha, beta);
    undoMoveInPlace(board, m);

    if (
      lastMoveToAvoid &&
      m.from === lastMoveToAvoid.to &&
      m.to === lastMoveToAvoid.from
    ) {
      val -= 45;
    }

    if (val > bestVal) {
      bestVal = val;
      bestMove = m;
    }
    if (val > alpha) alpha = val;
    if (timedOut) break;
  }

  return bestMove;
}

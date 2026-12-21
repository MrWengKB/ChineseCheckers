// Core Chinese Checkers rules engine:
// - Classic adjacent jump vs Super symmetric long jump
// - Forbid stopping in neutral triangles (passing through mid-jump is allowed)
// - Standard 10-piece win + 3-turn camp-blocking anti-stall win rule

import {
  CELLS,
  EMPTY,
  P1,
  P2,
  TARGET_IDS,
  opponentOf,
} from './board-data.js';

export const DEFAULT_RULES = {
  jumpMode: 'classic', // 'classic' | 'super'
  forbidNeutralStop: true,
};

/**
 * Find all single-hop jump landing cells from `curId`,
 * treating `originId` as empty (since the moving piece lifted off `originId`).
 */
export function getSingleJumpTargets(board, curId, originId, jumpMode) {
  const landings = [];
  const isOccupied = (id) => id !== originId && board[id] !== EMPTY;

  if (jumpMode === 'classic') {
    const neighbors = CELLS[curId].neighbors;
    for (let d = 0; d < 6; d++) {
      const mid = neighbors[d];
      if (mid === -1 || !isOccupied(mid)) continue;
      const land = CELLS[mid].neighbors[d];
      if (land === -1 || isOccupied(land)) continue;
      landings.push(land);
    }
    return landings;
  }

  // Super jump (symmetric long jump):
  // Walk along direction `d` until the FIRST occupied cell at step `k` (k - 1 empty holes before pivot).
  // Landing is at step `2 * k`, and all cells from `k + 1` to `2 * k` must exist and be empty.
  for (let d = 0; d < 6; d++) {
    let k = 0;
    let cursor = curId;
    let pivot = -1;

    while (true) {
      const next = CELLS[cursor].neighbors[d];
      if (next === -1) break;
      k++;
      cursor = next;
      if (isOccupied(cursor)) {
        pivot = cursor;
        break;
      }
    }

    if (pivot === -1) continue;

    // Walk `k` empty steps past the pivot
    let valid = true;
    let landCursor = pivot;
    for (let step = 0; step < k; step++) {
      const next = CELLS[landCursor].neighbors[d];
      if (next === -1 || isOccupied(next)) {
        valid = false;
        break;
      }
      landCursor = next;
    }

    if (valid) {
      landings.push(landCursor);
    }
  }

  return landings;
}

/**
 * Return all legal moves for the piece currently at `fromId`.
 * Each move: { from, to, type: 'step' | 'jump', path: number[] }
 * - Stopping at `fromId` (zero-displacement cycle) is strictly forbidden.
 * - If `rules.forbidNeutralStop` is true, stopping in a neutral triangle is forbidden,
 *   but hopping THROUGH neutral triangles during a multi-jump is explicitly allowed.
 */
export function getLegalMovesForPiece(board, fromId, rules = DEFAULT_RULES) {
  if (board[fromId] === EMPTY) return [];

  const moves = [];
  const { jumpMode = 'classic', forbidNeutralStop = true } = rules;

  // 1. Adjacent 1-step moves (mutually exclusive with jumps)
  const neighbors = CELLS[fromId].neighbors;
  for (let d = 0; d < 6; d++) {
    const nid = neighbors[d];
    if (nid === -1 || board[nid] !== EMPTY) continue;
    if (forbidNeutralStop && CELLS[nid].zone === 'neutral') continue;
    moves.push({
      from: fromId,
      to: nid,
      type: 'step',
      path: [fromId, nid],
    });
  }

  // 2. Multi-jump BFS (explore through ALL reachable cells including neutral ones)
  const visited = new Uint8Array(CELLS.length);
  const parent = new Int16Array(CELLS.length);
  parent.fill(-1);
  visited[fromId] = 1;

  const queue = [fromId];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    const landings = getSingleJumpTargets(board, cur, fromId, jumpMode);
    for (let i = 0; i < landings.length; i++) {
      const land = landings[i];
      if (!visited[land]) {
        visited[land] = 1;
        parent[land] = cur;
        queue.push(land);
      }
    }
  }

  // Collect all valid jump destinations (excluding `fromId` and forbidden neutral stops)
  for (let i = 1; i < queue.length; i++) {
    const dest = queue[i];
    if (forbidNeutralStop && CELLS[dest].zone === 'neutral') continue;

    // Reconstruct shortest hop-by-hop path
    const revPath = [];
    let cur = dest;
    while (cur !== -1) {
      revPath.push(cur);
      if (cur === fromId) break;
      cur = parent[cur];
    }
    revPath.reverse();

    moves.push({
      from: fromId,
      to: dest,
      type: 'jump',
      path: revPath,
    });
  }

  return moves;
}

/**
 * Return all legal moves for `player` on `board`.
 */
export function getAllLegalMoves(board, player, rules = DEFAULT_RULES) {
  const allMoves = [];
  for (let id = 0; id < CELLS.length; id++) {
    if (board[id] === player) {
      const pieceMoves = getLegalMovesForPiece(board, id, rules);
      for (let i = 0; i < pieceMoves.length; i++) {
        allMoves.push(pieceMoves[i]);
      }
    }
  }
  return allMoves;
}

/**
 * Apply move in-place (for fast AI search) or on a cloned board.
 */
export function applyMoveInPlace(board, move) {
  const piece = board[move.from];
  board[move.from] = EMPTY;
  board[move.to] = piece;
}

export function undoMoveInPlace(board, move) {
  const piece = board[move.to];
  board[move.to] = EMPTY;
  board[move.from] = piece;
}

/**
 * Count how many of `player`'s pieces and opponent's pieces are in `player`'s target triangle.
 */
export function getTargetOccupancy(board, player) {
  const opp = opponentOf(player);
  const ids = TARGET_IDS[player];
  let own = 0;
  let opponent = 0;
  for (let i = 0; i < ids.length; i++) {
    const v = board[ids[i]];
    if (v === player) own++;
    else if (v === opp) opponent++;
  }
  return { own, opponent };
}

export function countInTarget(board, player) {
  return getTargetOccupancy(board, player).own;
}

/**
 * Check if `player` is currently being camp-blocked by opponent:
 * `player` has 9 pieces in their target triangle and opponent still has 1 piece sitting there.
 */
export function isCampBlocked(board, player) {
  const { own, opponent } = getTargetOccupancy(board, player);
  return own === 9 && opponent === 1;
}

/**
 * Evaluate win conditions and update camp-block counters right after `movedPlayer` completes a turn.
 *
 * Anti-stall (占坑三回合判胜) rule:
 * - If player A has 9 pieces in A's target triangle and B has 1 piece remaining in A's target triangle,
 *   then every time B finishes a turn without vacating A's target triangle, A's camp-block counter increments.
 * - If it reaches 3 consecutive turns, A wins immediately.
 * - If B moves the piece out, or A drops below 9 pieces in target, the counter resets to 0.
 */
export function evaluateTurnOutcome(board, movedPlayer, prevCampBlockCount) {
  const campBlockCount = {
    [P1]: prevCampBlockCount ? prevCampBlockCount[P1] : 0,
    [P2]: prevCampBlockCount ? prevCampBlockCount[P2] : 0,
  };

  // 1. Standard win: all 10 pieces in target triangle
  if (countInTarget(board, movedPlayer) === 10) {
    return {
      winner: movedPlayer,
      winReason: 'filled',
      campBlockCount,
      campBlockActive: {
        [P1]: isCampBlocked(board, P1),
        [P2]: isCampBlocked(board, P2),
      },
    };
  }

  // 2. Camp-blocking check
  const other = opponentOf(movedPlayer);

  // `movedPlayer` just had a turn; if they are still blocking `other` (who has 9 in target), increment `other`'s counter
  if (isCampBlocked(board, other)) {
    campBlockCount[other] += 1;
    if (campBlockCount[other] >= 3) {
      return {
        winner: other,
        winReason: 'camp_block',
        campBlockCount,
        campBlockActive: {
          [P1]: isCampBlocked(board, P1),
          [P2]: isCampBlocked(board, P2),
        },
      };
    }
  } else {
    campBlockCount[other] = 0;
  }

  // If `movedPlayer` no longer meets the 9-in-target + 1-opponent condition, reset their counter
  if (!isCampBlocked(board, movedPlayer)) {
    campBlockCount[movedPlayer] = 0;
  }

  return {
    winner: 0,
    winReason: null,
    campBlockCount,
    campBlockActive: {
      [P1]: isCampBlocked(board, P1),
      [P2]: isCampBlocked(board, P2),
    },
  };
}

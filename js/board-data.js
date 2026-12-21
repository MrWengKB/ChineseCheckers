// 121-hole Chinese Checkers hexagonal star board in axial coordinates (q, r, s)
// q + r + s = 0; South (bottom) = P1 (Red) home, North (top) = P2 (Blue) home.

export const EMPTY = 0;
export const P1 = 1; // Red — starts at South (r >= 5), targets North (r <= -5)
export const P2 = 2; // Blue — starts at North (r <= -5), targets South (r >= 5)

export const DIRECTIONS = [
  { dq: 1, dr: 0 },   // 0: East
  { dq: -1, dr: 0 },  // 1: West
  { dq: 0, dr: 1 },   // 2: South-East
  { dq: 0, dr: -1 },  // 3: North-West
  { dq: 1, dr: -1 },  // 4: North-East
  { dq: -1, dr: 1 },  // 5: South-West
];

const SQRT3 = Math.sqrt(3);

export function opponentOf(player) {
  return player === P1 ? P2 : P1;
}

function classifyZone(q, r, s) {
  if (r > 4) return { zone: 'home_p1', subzone: 'home_p1' };
  if (r < -4) return { zone: 'home_p2', subzone: 'home_p2' };
  if (q > 4) return { zone: 'neutral', subzone: 'neutral_ne' };
  if (q < -4) return { zone: 'neutral', subzone: 'neutral_sw' };
  if (s < -4) return { zone: 'neutral', subzone: 'neutral_se' };
  if (s > 4) return { zone: 'neutral', subzone: 'neutral_nw' };
  return { zone: 'center', subzone: 'center' };
}

function isOnStarBoard(q, r, s) {
  const aq = Math.abs(q);
  const ar = Math.abs(r);
  const as = Math.abs(s);
  if (aq > 8 || ar > 8 || as > 8) return false;
  let le4 = 0;
  if (aq <= 4) le4++;
  if (ar <= 4) le4++;
  if (as <= 4) le4++;
  return le4 >= 2;
}

// Generate all 121 cells, sorted top-to-bottom (r ascending), left-to-right (q ascending)
const rawCells = [];
for (let r = -8; r <= 8; r++) {
  for (let q = -8; q <= 8; q++) {
    const s = -q - r;
    if (!isOnStarBoard(q, r, s)) continue;
    const { zone, subzone } = classifyZone(q, r, s);
    rawCells.push({
      q,
      r,
      s,
      key: `${q},${r}`,
      zone,
      subzone,
      x: SQRT3 * (q + r * 0.5),
      y: 1.5 * r,
    });
  }
}

// Assign IDs and readable labels (row 1..17 from top, col letter A..M left-to-right)
const rowCounters = new Map();
export const CELLS = rawCells.map((c, idx) => {
  const rowNum = c.r + 9; // 1 (North tip) .. 17 (South tip)
  const colIdx = rowCounters.get(rowNum) || 0;
  rowCounters.set(rowNum, colIdx + 1);
  const colLetter = String.fromCharCode(65 + colIdx);
  return {
    id: idx,
    ...c,
    rowNum,
    label: `${rowNum}${colLetter}`,
    neighbors: [-1, -1, -1, -1, -1, -1],
  };
});

export const CELL_BY_KEY = new Map();
for (const cell of CELLS) {
  CELL_BY_KEY.set(cell.key, cell);
}

// Precompute 6-direction neighbor table
for (const cell of CELLS) {
  for (let d = 0; d < 6; d++) {
    const nq = cell.q + DIRECTIONS[d].dq;
    const nr = cell.r + DIRECTIONS[d].dr;
    const neighbor = CELL_BY_KEY.get(`${nq},${nr}`);
    cell.neighbors[d] = neighbor ? neighbor.id : -1;
  }
}

export const HOME_P1_IDS = CELLS.filter((c) => c.zone === 'home_p1').map((c) => c.id);
export const HOME_P2_IDS = CELLS.filter((c) => c.zone === 'home_p2').map((c) => c.id);
export const NEUTRAL_IDS = CELLS.filter((c) => c.zone === 'neutral').map((c) => c.id);
export const CENTER_IDS = CELLS.filter((c) => c.zone === 'center').map((c) => c.id);

export const HOME_IDS = {
  [P1]: HOME_P1_IDS,
  [P2]: HOME_P2_IDS,
};

export const TARGET_IDS = {
  [P1]: HOME_P2_IDS,
  [P2]: HOME_P1_IDS,
};

export const TARGET_SET = {
  [P1]: new Set(HOME_P2_IDS),
  [P2]: new Set(HOME_P1_IDS),
};

export const HOME_SET = {
  [P1]: new Set(HOME_P1_IDS),
  [P2]: new Set(HOME_P2_IDS),
};

// Target tip cells: North tip (q=4, r=-8) for P1; South tip (q=-4, r=8) for P2
export const TIP_ID = {
  [P1]: CELL_BY_KEY.get('4,-8').id,
  [P2]: CELL_BY_KEY.get('-4,8').id,
};

export function hexDistance(idA, idB) {
  const a = CELLS[idA];
  const b = CELLS[idB];
  return (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.s - b.s)) >> 1;
}

// Precomputed axial distance from every cell to each player's target tip
export const DIST_TO_TIP = {
  [P1]: CELLS.map((c) => hexDistance(c.id, TIP_ID[P1])),
  [P2]: CELLS.map((c) => hexDistance(c.id, TIP_ID[P2])),
};

// Precomputed lateral offset from the vertical central axis (x = 0)
export const LATERAL_OFFSET = CELLS.map((c) => Math.abs(c.q + c.r * 0.5));

export function createInitialBoard() {
  const board = new Uint8Array(CELLS.length);
  for (const id of HOME_P1_IDS) board[id] = P1;
  for (const id of HOME_P2_IDS) board[id] = P2;
  return board;
}

export function cloneBoard(board) {
  return new Uint8Array(board);
}

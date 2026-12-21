// Application entry point, state management, localStorage persistence, and UI event bindings

import {
  CELLS,
  P1,
  P2,
  cloneBoard,
  createInitialBoard,
  opponentOf,
} from './board-data.js';
import {
  countInTarget,
  evaluateTurnOutcome,
  getLegalMovesForPiece,
} from './rules.js';
import { AI_LEVELS, chooseAIMove } from './ai.js';
import { BoardView } from './board-view.js';
import { sound } from './sound.js';

const STORAGE_KEY = 'cc_pure_settings_v1';

const DEFAULT_SETTINGS = {
  mode: '1p', // '1p' | '2p'
  jumpMode: 'classic', // 'classic' | 'super'
  forbidNeutralStop: true,
  showHints: true,
  aiLevel: 'standard', // 'easy' | 'standard' | 'advanced'
  humanSide: P1, // P1 (Red, first) | P2 (Blue, second)
  soundEnabled: true,
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === '2p' ? '2p' : '1p',
      jumpMode: parsed.jumpMode === 'super' ? 'super' : 'classic',
      forbidNeutralStop:
        typeof parsed.forbidNeutralStop === 'boolean'
          ? parsed.forbidNeutralStop
          : true,
      showHints:
        typeof parsed.showHints === 'boolean' ? parsed.showHints : true,
      aiLevel: AI_LEVELS[parsed.aiLevel] ? parsed.aiLevel : 'standard',
      humanSide: parsed.humanSide === P2 ? P2 : P1,
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function playerName(p) {
  return p === P1 ? '红方' : '蓝方';
}

// Application state
const settings = loadSettings();
sound.setEnabled(settings.soundEnabled);

let board = createInitialBoard();
let currentPlayer = P1; // Red always moves first
let selectedId = -1;
let selectedMoves = [];
let winner = 0;
let winReason = null;
let campBlockCount = { [P1]: 0, [P2]: 0 };
let campBlockActive = { [P1]: false, [P2]: false };
let history = []; // snapshots for undo & move log
let isAnimating = false;
let isAIThinking = false;
let aiTimerId = null;
let lastAiMove = null;

// DOM references
const dom = {
  boardContainer: document.getElementById('boardContainer'),
  modeTabs: document.querySelectorAll('.mode-tab'),
  btnSound: document.getElementById('btnSound'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  btnExitFullscreen: document.getElementById('btnExitFullscreen'),
  btnMobileDrawer: document.getElementById('btnMobileDrawer'),
  btnCloseDrawer: document.getElementById('btnCloseDrawer'),
  sidePanel: document.getElementById('sidePanel'),

  // Status indicators
  leftTurnChip: document.getElementById('leftTurnChip'),
  leftTurnText: document.getElementById('leftTurnText'),
  leftSubText: document.getElementById('leftSubText'),
  turnDot: document.getElementById('turnDot'),
  turnLabel: document.getElementById('turnLabel'),
  engineStatus: document.getElementById('engineStatus'),
  ruleBadge: document.getElementById('ruleBadge'),
  modeBadge: document.getElementById('modeBadge'),

  // Progress counters
  p1Count: document.getElementById('p1Count'),
  p2Count: document.getElementById('p2Count'),
  p1Bar: document.getElementById('p1Bar'),
  p2Bar: document.getElementById('p2Bar'),

  // Camp-block banner
  campBanner: document.getElementById('campBanner'),
  campBannerText: document.getElementById('campBannerText'),

  // Settings controls
  jumpSelector: document.getElementById('jumpSelector'),
  neutralSelector: document.getElementById('neutralSelector'),
  hintSelector: document.getElementById('hintSelector'),
  legendSection: document.getElementById('legendSection'),
  difficultyRow: document.getElementById('difficultyRow'),
  selectDifficulty: document.getElementById('selectDifficulty'),
  difficultyDesc: document.getElementById('difficultyDesc'),
  sideRow: document.getElementById('sideRow'),
  sideSelector: document.getElementById('sideSelector'),
  ruleSummaryText: document.getElementById('ruleSummaryText'),

  // Action buttons
  btnUndo: document.getElementById('btnUndo'),
  btnRestart: document.getElementById('btnRestart'),

  // Move history
  moveCountBadge: document.getElementById('moveCountBadge'),
  moveHistoryList: document.getElementById('moveHistoryList'),

  // Modal & toast
  gameOverModal: document.getElementById('gameOverModal'),
  modalTitle: document.getElementById('modalTitle'),
  modalDesc: document.getElementById('modalDesc'),
  btnModalReview: document.getElementById('btnModalReview'),
  btnModalRestart: document.getElementById('btnModalRestart'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg) {
  dom.toast.textContent = msg;
  dom.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
  }, 2200);
}

function getActiveRules() {
  return {
    jumpMode: settings.jumpMode,
    forbidNeutralStop: settings.forbidNeutralStop,
  };
}

function isAITurn() {
  return settings.mode === '1p' && currentPlayer !== settings.humanSide && !winner;
}

function cancelPendingAI() {
  if (aiTimerId) {
    clearTimeout(aiTimerId);
    aiTimerId = null;
  }
  isAIThinking = false;
}

// Initialize SVG BoardView
const boardView = new BoardView(dom.boardContainer, {
  onCellClick: handleCellClick,
  onCellHover: handleCellHover,
});

function handleCellHover(cellId) {
  if (!settings.showHints || isAnimating || isAIThinking || winner || selectedId === -1) {
    boardView.renderHoverPreview(null);
    return;
  }
  const move = selectedMoves.find((m) => m.to === cellId);
  boardView.renderHoverPreview(move || null);
}

function handleCellClick(cellId) {
  if (isAnimating || isAIThinking || winner) return;
  if (isAITurn()) return;

  const clickedPiece = board[cellId];

  // If a piece is already selected and user clicked a legal destination -> execute move
  if (selectedId !== -1) {
    const move = selectedMoves.find((m) => m.to === cellId);
    if (move) {
      executeMove(move);
      return;
    }
    // Clicking the same piece deselects it
    if (cellId === selectedId) {
      selectedId = -1;
      selectedMoves = [];
      boardView.renderHoverPreview(null);
      renderAll();
      return;
    }
  }

  // Selecting own piece
  if (clickedPiece === currentPlayer) {
    selectedId = cellId;
    selectedMoves = getLegalMovesForPiece(board, cellId, getActiveRules());
    sound.playSelect();
    boardView.renderHoverPreview(null);
    renderAll();
  } else if (selectedId !== -1) {
    if (!settings.showHints && clickedPiece === 0) {
      sound.playInvalid();
      if (settings.forbidNeutralStop && CELLS[cellId].zone === 'neutral') {
        showToast('闲置三角禁止停留');
      } else {
        showToast('该位置不可达');
      }
      return;
    }
    // Clicked empty non-legal cell -> deselect
    selectedId = -1;
    selectedMoves = [];
    boardView.renderHoverPreview(null);
    renderAll();
  }
}

async function executeMove(move) {
  if (isAnimating || winner) return;
  isAnimating = true;

  const movingPlayer = currentPlayer;
  const prevBoard = cloneBoard(board);
  const prevCampBlockCount = { ...campBlockCount };
  const prevCampBlockActive = { ...campBlockActive };
  const prevLastAiMove = lastAiMove;

  // Clear selection & hover preview during animation
  selectedId = -1;
  selectedMoves = [];
  boardView.renderHoverPreview(null);

  // Hide the piece at its starting cell while animating
  boardView.render({
    board,
    selectedId: -1,
    legalMoves: [],
    lastMove: history.length > 0 ? history[history.length - 1].move : null,
    forbidNeutralStop: settings.forbidNeutralStop,
    hiddenPieceId: move.from,
  });

  await boardView.animateMove(movingPlayer, move.path, (hopIdx) => {
    if (move.type === 'step') {
      sound.playStep();
    } else {
      sound.playHop(hopIdx);
    }
  });

  // Commit board mutation
  board[move.from] = 0;
  board[move.to] = movingPlayer;

  const moveRecord = {
    player: movingPlayer,
    from: move.from,
    to: move.to,
    type: move.type,
    path: move.path,
  };

  if (settings.mode === '1p' && movingPlayer !== settings.humanSide) {
    lastAiMove = { from: move.from, to: move.to };
  }

  // Evaluate win & camp-block counter
  const outcome = evaluateTurnOutcome(board, movingPlayer, prevCampBlockCount);
  campBlockCount = outcome.campBlockCount;
  campBlockActive = outcome.campBlockActive;
  winner = outcome.winner;
  winReason = outcome.winReason;

  // Push history snapshot for Undo
  history.push({
    prevBoard,
    prevPlayer: movingPlayer,
    prevCampBlockCount,
    prevCampBlockActive,
    prevLastAiMove,
    move: moveRecord,
  });

  if (!winner) {
    currentPlayer = opponentOf(movingPlayer);
  }

  isAnimating = false;
  renderAll();

  if (winner) {
    sound.playWin();
    openGameOverModal();
  } else if (isAITurn()) {
    scheduleAIMove();
  }
}

function scheduleAIMove() {
  cancelPendingAI();
  if (!isAITurn()) return;

  isAIThinking = true;
  renderStatus();

  aiTimerId = setTimeout(() => {
    aiTimerId = null;
    if (!isAITurn() || winner) {
      isAIThinking = false;
      renderStatus();
      return;
    }

    const aiPlayer = currentPlayer;
    const move = chooseAIMove(
      cloneBoard(board),
      aiPlayer,
      getActiveRules(),
      settings.aiLevel,
      { lastAiMove }
    );

    isAIThinking = false;
    if (!move) {
      showToast('AI 无合法着法');
      renderStatus();
      return;
    }

    executeMove(move);
  }, 180);
}

function handleUndo() {
  if (history.length === 0) return;

  cancelPendingAI();
  boardView.cancelAnimation();
  isAnimating = false;
  closeGameOverModal();

  // In 1P mode, undo back to human's turn if possible
  let stepsToUndo = 1;
  if (settings.mode === '1p') {
    const lastEntry = history[history.length - 1];
    // If last move was AI's move and there is a preceding human move, undo both plies
    if (lastEntry.prevPlayer !== settings.humanSide && history.length >= 2) {
      stepsToUndo = 2;
    }
  }

  let snapshot = null;
  for (let i = 0; i < stepsToUndo && history.length > 0; i++) {
    snapshot = history.pop();
  }

  if (snapshot) {
    board = cloneBoard(snapshot.prevBoard);
    currentPlayer = snapshot.prevPlayer;
    campBlockCount = { ...snapshot.prevCampBlockCount };
    campBlockActive = { ...snapshot.prevCampBlockActive };
    lastAiMove = snapshot.prevLastAiMove;
    winner = 0;
    winReason = null;
    selectedId = -1;
    selectedMoves = [];
    boardView.renderHoverPreview(null);
  }

  renderAll();

  // If after undoing in 1P mode it's AI's turn (e.g. human plays second and undid to move 0)
  if (isAITurn()) {
    scheduleAIMove();
  }
}

function resetGame() {
  cancelPendingAI();
  boardView.cancelAnimation();
  isAnimating = false;
  closeGameOverModal();

  board = createInitialBoard();
  currentPlayer = P1;
  selectedId = -1;
  selectedMoves = [];
  winner = 0;
  winReason = null;
  campBlockCount = { [P1]: 0, [P2]: 0 };
  campBlockActive = { [P1]: false, [P2]: false };
  history = [];
  lastAiMove = null;
  boardView.renderHoverPreview(null);

  renderAll();

  if (isAITurn()) {
    scheduleAIMove();
  }
}

function openGameOverModal() {
  const winColor = playerName(winner);
  dom.modalTitle.textContent = `${winColor}获胜`;
  if (winReason === 'camp_block') {
    const loser = playerName(opponentOf(winner));
    dom.modalDesc.textContent = `${loser}连续 3 回合滞留 1 颗棋子在${winColor}目标三角内未移出，依「占坑三回合判胜」规则直接判定${winColor}获胜！共弈 ${history.length} 手。`;
  } else {
    dom.modalDesc.textContent = `${winColor}率先将全部 10 颗棋子移入对面目标三角区，共弈 ${history.length} 手。`;
  }
  dom.gameOverModal.classList.remove('hidden');
}

function closeGameOverModal() {
  dom.gameOverModal.classList.add('hidden');
}

function renderStatus() {
  const turnColor = playerName(currentPlayer);
  const chipClass = currentPlayer === P1 ? 'red' : 'blue';

  dom.leftTurnChip.className = `piece-chip ${chipClass}`;
  dom.turnDot.className = `piece-chip ${chipClass} sm`;

  if (winner) {
    const winChip = winner === P1 ? 'red' : 'blue';
    dom.leftTurnChip.className = `piece-chip ${winChip}`;
    dom.turnDot.className = `piece-chip ${winChip} sm`;
    dom.leftTurnText.textContent = `${playerName(winner)}获胜`;
    dom.turnLabel.textContent = `${playerName(winner)}获胜`;
    dom.leftSubText.textContent =
      winReason === 'camp_block'
        ? `占坑三回合判胜 · 共 ${history.length} 手`
        : `10 子全部入窝 · 共 ${history.length} 手`;
    dom.engineStatus.textContent = '对局已结束';
  } else {
    const isAi = isAITurn();
    dom.leftTurnText.textContent = `${turnColor}行棋`;
    dom.turnLabel.textContent = `${turnColor}行棋`;
    if (isAIThinking) {
      dom.leftSubText.textContent = `第 ${history.length + 1} 手 · AI 正在思考…`;
      dom.engineStatus.textContent = 'AI 思考中…';
    } else if (settings.mode === '1p') {
      dom.leftSubText.textContent = isAi
        ? `第 ${history.length + 1} 手 · 等待 AI`
        : `第 ${history.length + 1} 手 · 轮到你行棋`;
      dom.engineStatus.textContent = `AI：${AI_LEVELS[settings.aiLevel].name}`;
    } else {
      dom.leftSubText.textContent = `第 ${history.length + 1} 手 · 双人同屏对弈`;
      dom.engineStatus.textContent = '2P 同屏模式';
    }
  }

  // Progress counts
  const p1In = countInTarget(board, P1);
  const p2In = countInTarget(board, P2);
  dom.p1Count.textContent = `${p1In} / 10`;
  dom.p2Count.textContent = `${p2In} / 10`;
  dom.p1Bar.style.width = `${p1In * 10}%`;
  dom.p2Bar.style.width = `${p2In * 10}%`;

  // Camp-block warning banner
  let bannerMsg = '';
  if (!winner) {
    if (campBlockActive[P1]) {
      bannerMsg = `占坑计数：${campBlockCount[P1]}/3（蓝方仍有 1 子留在红方目标区，连续 3 回合未移出将判红方胜）`;
    } else if (campBlockActive[P2]) {
      bannerMsg = `占坑计数：${campBlockCount[P2]}/3（红方仍有 1 子留在蓝方目标区，连续 3 回合未移出将判蓝方胜）`;
    }
  }
  if (bannerMsg) {
    dom.campBannerText.textContent = bannerMsg;
    dom.campBanner.classList.remove('hidden');
  } else {
    dom.campBanner.classList.add('hidden');
  }

  // Badges & Rule summary
  const jumpLabel = settings.jumpMode === 'super' ? '远距对称跳' : '标准相邻跳';
  const neutralLabel = settings.forbidNeutralStop ? '闲置角禁停' : '闲置角可停';
  dom.ruleBadge.textContent = jumpLabel;
  dom.modeBadge.textContent = settings.mode === '1p' ? '1P 人机' : '2P 双人';

  dom.ruleSummaryText.innerHTML =
    `<strong>${jumpLabel}</strong>：${
      settings.jumpMode === 'super'
        ? '可沿 6 方向隔空以唯一棋子为对称中心等距跳跃，支持连跳。'
        : '仅可跳过紧邻的 1 颗棋子并落于其正后方空位，支持连跳。'
    }<br />` +
    `<strong>${neutralLabel}</strong>：${
      settings.forbidNeutralStop
        ? '回合结束不可停在四个闲置三角内，但连跳借道经过允许。'
        : '四个闲置三角视为普通区域，可自由停留与中转。'
    }`;

  // Undo button state
  dom.btnUndo.disabled = history.length === 0;
}

function renderMoveHistory() {
  dom.moveCountBadge.textContent = `(${history.length} 手)`;
  if (history.length === 0) {
    dom.moveHistoryList.innerHTML =
      '<div class="empty-history">尚未行棋，点击己方棋子开始对弈</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    const m = entry.move;
    const row = document.createElement('div');
    row.className = 'move-item';

    const num = document.createElement('span');
    num.className = 'move-num';
    num.textContent = `#${i + 1}`;

    const dot = document.createElement('span');
    dot.className = `piece-chip xs ${m.player === P1 ? 'red' : 'blue'}`;

    const text = document.createElement('span');
    text.className = 'move-coord';
    const hops = m.path.length - 1;
    const tag = m.type === 'step' ? '单步' : hops > 1 ? `${hops}连跳` : '跳';
    text.textContent = `${CELLS[m.from].label} → ${CELLS[m.to].label}`;

    const badge = document.createElement('span');
    badge.className = `move-tag ${m.type}`;
    badge.textContent = tag;

    row.appendChild(num);
    row.appendChild(dot);
    row.appendChild(text);
    row.appendChild(badge);
    frag.appendChild(row);
  }

  dom.moveHistoryList.innerHTML = '';
  dom.moveHistoryList.appendChild(frag);
}

function renderAll() {
  const lastMove = history.length > 0 ? history[history.length - 1].move : null;
  boardView.render({
    board,
    selectedId,
    legalMoves: settings.showHints ? selectedMoves : [],
    lastMove,
    forbidNeutralStop: settings.forbidNeutralStop,
  });
  renderStatus();
  renderMoveHistory();
}

function syncSettingsUI() {
  // Mode tabs
  dom.modeTabs.forEach((btn) => {
    const active = btn.dataset.mode === settings.mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  // Jump mode segmented buttons
  dom.jumpSelector.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.jump === settings.jumpMode);
  });

  // Neutral stop segmented buttons
  dom.neutralSelector.querySelectorAll('.seg-btn').forEach((btn) => {
    const val = btn.dataset.neutral === 'forbid';
    btn.classList.toggle('active', val === settings.forbidNeutralStop);
  });

  // Hint toggle segmented buttons
  dom.hintSelector.querySelectorAll('.seg-btn').forEach((btn) => {
    const val = btn.dataset.hint === 'on';
    btn.classList.toggle('active', val === settings.showHints);
  });
  if (dom.legendSection) {
    dom.legendSection.classList.toggle('hidden', !settings.showHints);
  }

  // 1P-only controls
  const is1P = settings.mode === '1p';
  dom.difficultyRow.classList.toggle('hidden', !is1P);
  dom.difficultyDesc.classList.toggle('hidden', !is1P);
  dom.sideRow.classList.toggle('hidden', !is1P);

  // Difficulty dropdown & description
  dom.selectDifficulty.value = settings.aiLevel;
  dom.difficultyDesc.textContent = AI_LEVELS[settings.aiLevel].desc;

  // Human side segmented buttons
  dom.sideSelector.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.side) === settings.humanSide);
  });

  // Sound button
  dom.btnSound.textContent = settings.soundEnabled ? '🔊' : '🔇';
  dom.btnSound.title = settings.soundEnabled ? '关闭音效' : '开启音效';
}

function bindEvents() {
  // Populate AI difficulty select
  dom.selectDifficulty.innerHTML = '';
  for (const level of Object.values(AI_LEVELS)) {
    const opt = document.createElement('option');
    opt.value = level.id;
    opt.textContent = level.name;
    dom.selectDifficulty.appendChild(opt);
  }

  // Mode tabs (1P / 2P)
  dom.modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.mode;
      if (nextMode === settings.mode) return;
      settings.mode = nextMode;
      saveSettings(settings);
      syncSettingsUI();
      resetGame();
      showToast(nextMode === '1p' ? '已切换至 1P 人机对弈' : '已切换至 2P 本地双人');
    });
  });

  // Jump mode toggle
  dom.jumpSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const nextJump = btn.dataset.jump;
    if (nextJump === settings.jumpMode) return;
    settings.jumpMode = nextJump;
    saveSettings(settings);
    if (selectedId !== -1) {
      selectedMoves = getLegalMovesForPiece(board, selectedId, getActiveRules());
      boardView.renderHoverPreview(null);
    }
    syncSettingsUI();
    renderAll();
    showToast(nextJump === 'super' ? '已切换：远距对称跳（超级跳）' : '已切换：标准相邻跳');
  });

  // Neutral corner stop toggle
  dom.neutralSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const nextForbid = btn.dataset.neutral === 'forbid';
    if (nextForbid === settings.forbidNeutralStop) return;
    settings.forbidNeutralStop = nextForbid;
    saveSettings(settings);
    if (selectedId !== -1) {
      selectedMoves = getLegalMovesForPiece(board, selectedId, getActiveRules());
      boardView.renderHoverPreview(null);
    }
    syncSettingsUI();
    renderAll();
    showToast(nextForbid ? '闲置四角已设为：禁止停留（可连跳借道）' : '闲置四角已设为：允许停留');
  });

  // Reachable destinations & jump path hints toggle
  dom.hintSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const nextShow = btn.dataset.hint === 'on';
    if (nextShow === settings.showHints) return;
    settings.showHints = nextShow;
    saveSettings(settings);
    boardView.renderHoverPreview(null);
    syncSettingsUI();
    renderAll();
    showToast(nextShow ? '已开启路线与可达位置提示' : '已关闭提示：纯粹自主思考模式');
  });

  // AI difficulty
  dom.selectDifficulty.addEventListener('change', () => {
    settings.aiLevel = dom.selectDifficulty.value;
    saveSettings(settings);
    syncSettingsUI();
    renderStatus();
    showToast(`AI 难度已切换为：${AI_LEVELS[settings.aiLevel].name}`);
  });

  // Human side (P1 Red first / P2 Blue second)
  dom.sideSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const nextSide = Number(btn.dataset.side);
    if (nextSide === settings.humanSide) return;
    settings.humanSide = nextSide;
    saveSettings(settings);
    syncSettingsUI();
    resetGame();
    showToast(nextSide === P1 ? '已切换：执红先手' : '已切换：执蓝后手');
  });

  // Sound toggle
  dom.btnSound.addEventListener('click', () => {
    settings.soundEnabled = !settings.soundEnabled;
    sound.setEnabled(settings.soundEnabled);
    saveSettings(settings);
    syncSettingsUI();
    if (settings.soundEnabled) sound.playSelect();
  });

  // Fullscreen toggle (native Fullscreen API + CSS full-viewport fallback for iOS Safari)
  let cssFullscreen = false;
  const setFullscreenUI = (active) => {
    cssFullscreen = active;
    document.body.classList.toggle('is-fullscreen', active);
    dom.btnExitFullscreen.classList.toggle('hidden', !active);
    dom.btnFullscreen.title = active ? '退出全屏' : '全屏模式';
  };

  const enterFullscreen = () => {
    setFullscreenUI(true);
    const root = document.documentElement;
    if (root.requestFullscreen) {
      root.requestFullscreen().catch(() => {});
    } else if (root.webkitRequestFullscreen) {
      root.webkitRequestFullscreen();
    }
  };

  const exitFullscreen = () => {
    setFullscreenUI(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  };

  dom.btnFullscreen.addEventListener('click', () => {
    if (cssFullscreen) exitFullscreen();
    else enterFullscreen();
  });
  dom.btnExitFullscreen.addEventListener('click', exitFullscreen);

  const onNativeFsChange = () => {
    const isNativeFs = Boolean(
      document.fullscreenElement || document.webkitFullscreenElement
    );
    if (!isNativeFs && cssFullscreen) {
      setFullscreenUI(false);
    }
  };
  document.addEventListener('fullscreenchange', onNativeFsChange);
  document.addEventListener('webkitfullscreenchange', onNativeFsChange);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cssFullscreen) {
      exitFullscreen();
    }
  });

  // Undo & Restart
  dom.btnUndo.addEventListener('click', handleUndo);
  dom.btnRestart.addEventListener('click', () => {
    resetGame();
    showToast('已重新开始对局');
  });

  // Modal actions
  dom.btnModalReview.addEventListener('click', closeGameOverModal);
  dom.btnModalRestart.addEventListener('click', resetGame);
  dom.gameOverModal.addEventListener('click', (e) => {
    if (e.target === dom.gameOverModal) closeGameOverModal();
  });

  // Mobile drawer
  dom.btnMobileDrawer.addEventListener('click', () => {
    dom.sidePanel.classList.add('open');
  });
  dom.btnCloseDrawer.addEventListener('click', () => {
    dom.sidePanel.classList.remove('open');
  });
}

// Boot
bindEvents();
syncSettingsUI();
renderAll();
if (isAITurn()) {
  scheduleAIMove();
}

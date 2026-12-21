// SVG renderer, hop-by-hop animation, and pointer interaction for the 121-hole Chinese Checkers star board

import { CELLS, EMPTY, P1, P2 } from './board-data.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 600;
const VIEW_H = 660;
const CENTER_X = 300;
const CENTER_Y = 330;
const SCALE = 23.5;

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function cellXY(id) {
  const c = CELLS[id];
  return {
    x: CENTER_X + c.x * SCALE,
    y: CENTER_Y + c.y * SCALE,
  };
}

// Precompute screen coordinates for all 121 cells
const POS = CELLS.map((c) => ({
  x: CENTER_X + c.x * SCALE,
  y: CENTER_Y + c.y * SCALE,
}));

// Compute exact 12-vertex hexagram star polygon enclosing the 121 holes with padding
function buildStarPolygonPoints(outerRadius, innerRadius) {
  const pts = [];
  for (let i = 0; i < 12; i++) {
    // Start at -90 deg (North tip) and go clockwise every 30 deg
    const angle = (-90 + i * 30) * (Math.PI / 180);
    const r = i % 2 === 0 ? outerRadius : innerRadius;
    const x = CENTER_X + Math.cos(angle) * r;
    const y = CENTER_Y + Math.sin(angle) * r;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

// Compute triangle polygon points for each of the 6 star points
function buildPointTrianglePoints(tipIndex, outerR, innerR) {
  const tipAngle = (-90 + tipIndex * 60) * (Math.PI / 180);
  const leftAngle = (-90 + tipIndex * 60 - 30) * (Math.PI / 180);
  const rightAngle = (-90 + tipIndex * 60 + 30) * (Math.PI / 180);
  const pTip = [CENTER_X + Math.cos(tipAngle) * outerR, CENTER_Y + Math.sin(tipAngle) * outerR];
  const pLeft = [CENTER_X + Math.cos(leftAngle) * innerR, CENTER_Y + Math.sin(leftAngle) * innerR];
  const pRight = [CENTER_X + Math.cos(rightAngle) * innerR, CENTER_Y + Math.sin(rightAngle) * innerR];
  return [pTip, pLeft, pRight].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

export class BoardView {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.onCellClick = callbacks.onCellClick || (() => {});
    this.onCellHover = callbacks.onCellHover || (() => {});

    this.svg = null;
    this.neutralPolys = [];
    this.holeCircles = new Array(CELLS.length);
    this.lastMoveLayer = null;
    this.previewLayer = null;
    this.legalLayer = null;
    this.piecesLayer = null;
    this.animLayer = null;
    this.hitLayer = null;

    this.animCancel = null;
    this._buildSVG();
  }

  _buildSVG() {
    this.container.innerHTML = '';
    const svg = el('svg', {
      viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
      class: 'cc-board-svg',
      role: 'img',
      'aria-label': '中国跳棋 121 孔六角星棋盘',
    });

    // Defs: gradients & shadows
    const defs = el('defs');

    // Board wood gradient
    const woodGrad = el('linearGradient', { id: 'woodBg', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    woodGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#f3e3c6' }));
    woodGrad.appendChild(el('stop', { offset: '55%', 'stop-color': '#ebd3ab' }));
    woodGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#dfc091' }));
    defs.appendChild(woodGrad);

    // Hole recessed gradient
    const holeGrad = el('radialGradient', { id: 'holeGrad', cx: '40%', cy: '38%', r: '62%' });
    holeGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#cdb38a' }));
    holeGrad.appendChild(el('stop', { offset: '75%', 'stop-color': '#bfa176' }));
    holeGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#a8885c' }));
    defs.appendChild(holeGrad);

    // Neutral forbidden hole gradient
    const holeNeutralGrad = el('radialGradient', { id: 'holeNeutralGrad', cx: '40%', cy: '38%', r: '62%' });
    holeNeutralGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#d8ccb8' }));
    holeNeutralGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#bfb098' }));
    defs.appendChild(holeNeutralGrad);

    // P1 Ruby Glass Marble gradients
    const redGrad = el('radialGradient', { id: 'pieceRed', cx: '36%', cy: '32%', r: '66%' });
    redGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#ff8a80', 'stop-opacity': '0.94' }));
    redGrad.appendChild(el('stop', { offset: '38%', 'stop-color': '#d62828', 'stop-opacity': '0.92' }));
    redGrad.appendChild(el('stop', { offset: '76%', 'stop-color': '#9b111e', 'stop-opacity': '0.96' }));
    redGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#5c0710', 'stop-opacity': '0.99' }));
    defs.appendChild(redGrad);

    const redCaustic = el('radialGradient', { id: 'causticRed', cx: '62%', cy: '68%', r: '48%' });
    redCaustic.appendChild(el('stop', { offset: '0%', 'stop-color': '#ff9e80', 'stop-opacity': '0.78' }));
    redCaustic.appendChild(el('stop', { offset: '55%', 'stop-color': '#ff5252', 'stop-opacity': '0.28' }));
    redCaustic.appendChild(el('stop', { offset: '100%', 'stop-color': '#ff5252', 'stop-opacity': '0' }));
    defs.appendChild(redCaustic);

    const redSwirl = el('linearGradient', { id: 'swirlRed', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    redSwirl.appendChild(el('stop', { offset: '0%', 'stop-color': '#fff1f0', 'stop-opacity': '0.72' }));
    redSwirl.appendChild(el('stop', { offset: '50%', 'stop-color': '#ff6b6b', 'stop-opacity': '0.52' }));
    redSwirl.appendChild(el('stop', { offset: '100%', 'stop-color': '#ffd6d6', 'stop-opacity': '0.18' }));
    defs.appendChild(redSwirl);

    // P2 Sapphire Glass Marble gradients
    const blueGrad = el('radialGradient', { id: 'pieceBlue', cx: '36%', cy: '32%', r: '66%' });
    blueGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#7dd3fc', 'stop-opacity': '0.94' }));
    blueGrad.appendChild(el('stop', { offset: '38%', 'stop-color': '#2563eb', 'stop-opacity': '0.92' }));
    blueGrad.appendChild(el('stop', { offset: '76%', 'stop-color': '#1d4ed8', 'stop-opacity': '0.96' }));
    blueGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#0f2263', 'stop-opacity': '0.99' }));
    defs.appendChild(blueGrad);

    const blueCaustic = el('radialGradient', { id: 'causticBlue', cx: '62%', cy: '68%', r: '48%' });
    blueCaustic.appendChild(el('stop', { offset: '0%', 'stop-color': '#93c5fd', 'stop-opacity': '0.82' }));
    blueCaustic.appendChild(el('stop', { offset: '55%', 'stop-color': '#38bdf8', 'stop-opacity': '0.3' }));
    blueCaustic.appendChild(el('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0' }));
    defs.appendChild(blueCaustic);

    const blueSwirl = el('linearGradient', { id: 'swirlBlue', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    blueSwirl.appendChild(el('stop', { offset: '0%', 'stop-color': '#e0f2fe', 'stop-opacity': '0.76' }));
    blueSwirl.appendChild(el('stop', { offset: '50%', 'stop-color': '#60a5fa', 'stop-opacity': '0.52' }));
    blueSwirl.appendChild(el('stop', { offset: '100%', 'stop-color': '#bae6fd', 'stop-opacity': '0.18' }));
    defs.appendChild(blueSwirl);

    // Specular gloss gradient
    const glossGrad = el('linearGradient', { id: 'marbleGloss', x1: '0%', y1: '0%', x2: '0%', y2: '100%' });
    glossGrad.appendChild(el('stop', { offset: '0%', 'stop-color': '#ffffff', 'stop-opacity': '0.92' }));
    glossGrad.appendChild(el('stop', { offset: '100%', 'stop-color': '#ffffff', 'stop-opacity': '0.08' }));
    defs.appendChild(glossGrad);

    // Clip path for interior marble swirl
    const marbleClip = el('clipPath', { id: 'marbleClip' });
    marbleClip.appendChild(el('circle', { cx: '0', cy: '0', r: '13.9' }));
    defs.appendChild(marbleClip);

    // Subtle board drop shadow
    const boardShadow = el('filter', { id: 'boardShadow', x: '-10%', y: '-10%', width: '120%', height: '120%' });
    boardShadow.appendChild(el('feDropShadow', { dx: '0', dy: '6', stdDeviation: '8', 'flood-color': '#3d2912', 'flood-opacity': '0.16' }));
    defs.appendChild(boardShadow);

    // Glass marble drop shadow
    const pieceShadow = el('filter', { id: 'pieceShadow', x: '-35%', y: '-35%', width: '170%', height: '170%' });
    pieceShadow.appendChild(el('feDropShadow', { dx: '1.2', dy: '3.2', stdDeviation: '2.2', 'flood-color': '#1f1208', 'flood-opacity': '0.38' }));
    defs.appendChild(pieceShadow);

    svg.appendChild(defs);

    // 1. Star board base
    const baseLayer = el('g', { class: 'board-base-layer' });
    const outerR = 312;
    const innerR = 180;

    // Outer wooden star frame
    baseLayer.appendChild(
      el('polygon', {
        points: buildStarPolygonPoints(outerR, innerR),
        fill: 'url(#woodBg)',
        stroke: '#c29e6d',
        'stroke-width': '3',
        'stroke-linejoin': 'round',
        filter: 'url(#boardShadow)',
      })
    );

    // Inner decorative border
    baseLayer.appendChild(
      el('polygon', {
        points: buildStarPolygonPoints(outerR - 8, innerR - 5),
        fill: 'none',
        stroke: 'rgba(138, 100, 52, 0.22)',
        'stroke-width': '1.2',
        'stroke-linejoin': 'round',
      })
    );

    // 6 triangular corner overlays:
    // tipIndex: 0=North(P2 home), 1=NE(neutral), 2=SE(neutral), 3=South(P1 home), 4=SW(neutral), 5=NW(neutral)
    const triOuter = outerR - 10;
    const triInner = innerR - 6;

    // North (P2 Blue home / P1 target)
    baseLayer.appendChild(
      el('polygon', {
        points: buildPointTrianglePoints(0, triOuter, triInner),
        fill: 'rgba(37, 99, 235, 0.12)',
        stroke: 'rgba(37, 99, 235, 0.28)',
        'stroke-width': '1.2',
        'stroke-linejoin': 'round',
      })
    );

    // South (P1 Red home / P2 target)
    baseLayer.appendChild(
      el('polygon', {
        points: buildPointTrianglePoints(3, triOuter, triInner),
        fill: 'rgba(192, 57, 43, 0.12)',
        stroke: 'rgba(192, 57, 43, 0.28)',
        'stroke-width': '1.2',
        'stroke-linejoin': 'round',
      })
    );

    // 4 Neutral triangles
    this.neutralPolys = [];
    for (const tipIdx of [1, 2, 4, 5]) {
      const poly = el('polygon', {
        points: buildPointTrianglePoints(tipIdx, triOuter, triInner),
        class: 'neutral-triangle',
        'stroke-linejoin': 'round',
      });
      baseLayer.appendChild(poly);
      this.neutralPolys.push(poly);
    }

    // Subtle connecting grid lines between adjacent holes
    const gridGroup = el('g', { class: 'grid-lines', stroke: 'rgba(132, 98, 56, 0.24)', 'stroke-width': '1.2' });
    for (let i = 0; i < CELLS.length; i++) {
      const cell = CELLS[i];
      const p1 = POS[i];
      for (let d = 0; d < 6; d++) {
        const nid = cell.neighbors[d];
        if (nid > i) {
          const p2 = POS[nid];
          gridGroup.appendChild(
            el('line', {
              x1: p1.x.toFixed(1),
              y1: p1.y.toFixed(1),
              x2: p2.x.toFixed(1),
              y2: p2.y.toFixed(1),
            })
          );
        }
      }
    }
    baseLayer.appendChild(gridGroup);
    svg.appendChild(baseLayer);

    // 2. Holes layer
    const holesLayer = el('g', { class: 'holes-layer' });
    for (let i = 0; i < CELLS.length; i++) {
      const c = CELLS[i];
      const p = POS[i];
      const hole = el('circle', {
        cx: p.x.toFixed(1),
        cy: p.y.toFixed(1),
        r: '12.2',
        class: `board-hole zone-${c.zone}`,
        fill: 'url(#holeGrad)',
        stroke: 'rgba(116, 84, 44, 0.45)',
        'stroke-width': '1',
      });
      holesLayer.appendChild(hole);
      this.holeCircles[i] = hole;
    }
    svg.appendChild(holesLayer);

    // 3. Dynamic layers
    this.lastMoveLayer = el('g', { class: 'last-move-layer' });
    this.previewLayer = el('g', { class: 'preview-layer' });
    this.legalLayer = el('g', { class: 'legal-layer' });
    this.piecesLayer = el('g', { class: 'pieces-layer' });
    this.animLayer = el('g', { class: 'anim-layer' });
    this.hitLayer = el('g', { class: 'hit-layer' });

    svg.appendChild(this.lastMoveLayer);
    svg.appendChild(this.previewLayer);
    svg.appendChild(this.legalLayer);
    svg.appendChild(this.piecesLayer);
    svg.appendChild(this.animLayer);

    // 4. Hit targets (generous r=19.5 for crisp mobile touch)
    for (let i = 0; i < CELLS.length; i++) {
      const p = POS[i];
      const hit = el('circle', {
        cx: p.x.toFixed(1),
        cy: p.y.toFixed(1),
        r: '19.5',
        fill: 'transparent',
        class: 'cell-hit',
        'data-id': i,
      });
      hit.addEventListener('click', () => this.onCellClick(i));
      hit.addEventListener('mouseenter', () => this.onCellHover(i));
      hit.addEventListener('mouseleave', () => this.onCellHover(-1));
      this.hitLayer.appendChild(hit);
    }
    svg.appendChild(this.hitLayer);

    this.svg = svg;
    this.container.appendChild(svg);
  }

  _createPieceNode(player, x, y, options = {}) {
    const isP1 = player === P1;
    const g = el('g', {
      transform: `translate(${x.toFixed(1)}, ${y.toFixed(1)})`,
      class: `piece-group player-${player}${options.selected ? ' selected' : ''}`,
    });

    if (options.selected) {
      g.appendChild(
        el('circle', {
          cx: '0',
          cy: '0',
          r: '18.6',
          fill: 'none',
          stroke: '#f59e0b',
          'stroke-width': '3',
          class: 'selected-halo',
        })
      );
    }

    // Subtle colored caustic light cast on the board to the bottom-right of the marble
    g.appendChild(
      el('ellipse', {
        cx: '3.2',
        cy: '4.6',
        rx: '11.5',
        ry: '9.5',
        fill: isP1 ? 'rgba(239, 68, 68, 0.22)' : 'rgba(59, 130, 246, 0.24)',
      })
    );

    // Main translucent glass sphere
    g.appendChild(
      el('circle', {
        cx: '0',
        cy: '0',
        r: '14.5',
        fill: isP1 ? 'url(#pieceRed)' : 'url(#pieceBlue)',
        stroke: isP1 ? 'rgba(92, 7, 16, 0.65)' : 'rgba(15, 34, 99, 0.65)',
        'stroke-width': '0.9',
        filter: 'url(#pieceShadow)',
      })
    );

    // Internal cat's-eye glass ribbon / swirl (clipped inside sphere)
    const inner = el('g', { 'clip-path': 'url(#marbleClip)' });
    inner.appendChild(
      el('path', {
        d: isP1
          ? 'M -11,-4 C -4,-10 5,-2 11,-5 C 7,4 -2,10 -10,5 C -6,1 -2,-1 -11,-4 Z'
          : 'M -10,5 C -3,10 6,3 11,-4 C 5,-9 -4,-3 -11,-5 C -5,0 -3,2 -10,5 Z',
        fill: isP1 ? 'url(#swirlRed)' : 'url(#swirlBlue)',
      })
    );
    inner.appendChild(
      el('path', {
        d: isP1
          ? 'M -9,1 C -3,-5 4,0 9,-2'
          : 'M -9,-1 C -2,5 5,0 9,-2',
        fill: 'none',
        stroke: 'rgba(255, 255, 255, 0.5)',
        'stroke-width': '1.6',
        'stroke-linecap': 'round',
      })
    );

    // Bottom-right internal refraction glow (transmitted light)
    inner.appendChild(
      el('circle', {
        cx: '0',
        cy: '0',
        r: '14.2',
        fill: isP1 ? 'url(#causticRed)' : 'url(#causticBlue)',
      })
    );
    g.appendChild(inner);

    // Crisp top-left glass specular crescent
    g.appendChild(
      el('ellipse', {
        cx: '-4.8',
        cy: '-5.8',
        rx: '5.4',
        ry: '3.1',
        transform: 'rotate(-34 -4.8 -5.8)',
        fill: 'url(#marbleGloss)',
      })
    );

    // Tiny pinpoint sparkle
    g.appendChild(
      el('circle', {
        cx: '-7.6',
        cy: '-2.6',
        r: '1.35',
        fill: 'rgba(255, 255, 255, 0.85)',
      })
    );

    // Subtle glass inner rim reflection
    g.appendChild(
      el('circle', {
        cx: '0',
        cy: '0',
        r: '13.6',
        fill: 'none',
        stroke: 'rgba(255, 255, 255, 0.24)',
        'stroke-width': '0.9',
      })
    );

    return g;
  }

  /**
   * Render full board state.
   */
  render({
    board,
    selectedId = -1,
    legalMoves = [],
    lastMove = null,
    forbidNeutralStop = true,
    hiddenPieceId = -1,
  }) {
    // Update neutral corner styling based on rule toggle
    for (const poly of this.neutralPolys) {
      if (forbidNeutralStop) {
        poly.setAttribute('fill', 'rgba(110, 96, 78, 0.14)');
        poly.setAttribute('stroke', 'rgba(110, 96, 78, 0.34)');
        poly.setAttribute('stroke-width', '1.2');
        poly.setAttribute('stroke-dasharray', '5 4');
      } else {
        poly.setAttribute('fill', 'rgba(110, 96, 78, 0.04)');
        poly.setAttribute('stroke', 'rgba(138, 100, 52, 0.18)');
        poly.setAttribute('stroke-width', '1');
        poly.removeAttribute('stroke-dasharray');
      }
    }

    for (let i = 0; i < CELLS.length; i++) {
      const c = CELLS[i];
      if (c.zone === 'neutral') {
        this.holeCircles[i].setAttribute(
          'fill',
          forbidNeutralStop ? 'url(#holeNeutralGrad)' : 'url(#holeGrad)'
        );
        this.holeCircles[i].setAttribute('opacity', forbidNeutralStop ? '0.68' : '1');
      }
    }

    // 1. Last move trail
    this.lastMoveLayer.innerHTML = '';
    if (lastMove && lastMove.path && lastMove.path.length >= 2) {
      const pathPts = lastMove.path.map((id) => `${POS[id].x.toFixed(1)},${POS[id].y.toFixed(1)}`).join(' ');
      const color = lastMove.player === P1 ? 'rgba(192, 57, 43, 0.45)' : 'rgba(37, 99, 235, 0.45)';
      this.lastMoveLayer.appendChild(
        el('polyline', {
          points: pathPts,
          fill: 'none',
          stroke: color,
          'stroke-width': '3',
          'stroke-dasharray': '6 5',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );

      const startPos = POS[lastMove.from];
      this.lastMoveLayer.appendChild(
        el('circle', {
          cx: startPos.x.toFixed(1),
          cy: startPos.y.toFixed(1),
          r: '7',
          fill: 'none',
          stroke: color,
          'stroke-width': '2.2',
        })
      );
    }

    // 2. Legal destination highlights (differentiating step vs jump cleanly without tactical hints)
    this.legalLayer.innerHTML = '';
    for (let i = 0; i < legalMoves.length; i++) {
      const m = legalMoves[i];
      const p = POS[m.to];
      if (m.type === 'step') {
        this.legalLayer.appendChild(
          el('circle', {
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            r: '13.5',
            fill: 'rgba(16, 185, 129, 0.18)',
            stroke: '#059669',
            'stroke-width': '2.2',
          })
        );
        this.legalLayer.appendChild(
          el('circle', {
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            r: '4.2',
            fill: '#059669',
          })
        );
      } else {
        // Jump destination: distinct double/dashed ring
        this.legalLayer.appendChild(
          el('circle', {
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            r: '15.2',
            fill: 'rgba(217, 119, 6, 0.16)',
            stroke: '#d97706',
            'stroke-width': '2.4',
            'stroke-dasharray': '5 3',
          })
        );
        this.legalLayer.appendChild(
          el('circle', {
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            r: '4.6',
            fill: '#d97706',
          })
        );
      }
    }

    // 3. Pieces
    this.piecesLayer.innerHTML = '';
    for (let i = 0; i < CELLS.length; i++) {
      const v = board[i];
      if (v === EMPTY || i === hiddenPieceId) continue;
      const p = POS[i];
      const isSelected = i === selectedId;
      const node = this._createPieceNode(v, p.x, p.y, { selected: isSelected });
      this.piecesLayer.appendChild(node);
    }
  }

  /**
   * Show hover preview polyline for a multi-hop jump path.
   */
  renderHoverPreview(move) {
    this.previewLayer.innerHTML = '';
    if (!move || !move.path || move.path.length < 2) return;

    const pts = move.path.map((id) => `${POS[id].x.toFixed(1)},${POS[id].y.toFixed(1)}`).join(' ');
    const stroke = move.type === 'jump' ? '#d97706' : '#059669';

    this.previewLayer.appendChild(
      el('polyline', {
        points: pts,
        fill: 'none',
        stroke,
        'stroke-width': '3.5',
        'stroke-dasharray': move.type === 'jump' ? '7 4' : 'none',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: '0.85',
      })
    );

    // Draw intermediate hop dots
    for (let i = 1; i < move.path.length - 1; i++) {
      const p = POS[move.path[i]];
      this.previewLayer.appendChild(
        el('circle', {
          cx: p.x.toFixed(1),
          cy: p.y.toFixed(1),
          r: '5',
          fill: '#fffdf8',
          stroke: '#d97706',
          'stroke-width': '2.2',
        })
      );
    }
  }

  cancelAnimation() {
    if (this.animCancel) {
      this.animCancel();
      this.animCancel = null;
    }
    this.animLayer.innerHTML = '';
  }

  /**
   * Animate a piece hop-by-hop along `path` with a crisp arc lift on each hop.
   * Resolves when animation completes (or immediately if cancelled).
   */
  animateMove(player, path, onHopLand) {
    this.cancelAnimation();
    if (!path || path.length < 2) return Promise.resolve();

    return new Promise((resolve) => {
      let cancelled = false;
      let rafId = 0;

      this.animCancel = () => {
        cancelled = true;
        if (rafId) cancelAnimationFrame(rafId);
        this.animLayer.innerHTML = '';
        resolve();
      };

      const startPos = cellXY(path[0]);
      const pieceNode = this._createPieceNode(player, startPos.x, startPos.y);
      this.animLayer.innerHTML = '';
      this.animLayer.appendChild(pieceNode);

      const totalHops = path.length - 1;
      // Shorter duration per hop when there are many hops so long chains feel snappy
      const hopDuration = totalHops === 1 ? 190 : Math.max(135, 200 - totalHops * 10);
      let hopIdx = 0;
      let hopStart = performance.now();

      const stepFrame = (now) => {
        if (cancelled) return;
        const t = Math.min(1, (now - hopStart) / hopDuration);
        // Smooth ease-in-out cubic
        const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        const fromP = POS[path[hopIdx]];
        const toP = POS[path[hopIdx + 1]];
        const x = fromP.x + (toP.x - fromP.x) * ease;
        const yBase = fromP.y + (toP.y - fromP.y) * ease;

        // Subtle parabolic jump lift
        const arcHeight = totalHops === 1 && Math.hypot(toP.x - fromP.x, toP.y - fromP.y) < 46 ? 5 : 13;
        const lift = Math.sin(t * Math.PI) * arcHeight;
        const scale = 1 + Math.sin(t * Math.PI) * 0.14;

        pieceNode.setAttribute(
          'transform',
          `translate(${x.toFixed(1)}, ${(yBase - lift).toFixed(1)}) scale(${scale.toFixed(3)})`
        );

        if (t < 1) {
          rafId = requestAnimationFrame(stepFrame);
        } else {
          if (onHopLand) onHopLand(hopIdx, totalHops);
          hopIdx++;
          if (hopIdx < totalHops) {
            hopStart = performance.now();
            rafId = requestAnimationFrame(stepFrame);
          } else {
            this.animLayer.innerHTML = '';
            this.animCancel = null;
            resolve();
          }
        }
      };

      rafId = requestAnimationFrame(stepFrame);
    });
  }
}

import { nodes } from './stock.mjs';

export const boardColors = {
  tension: '#245e9b',
  compression: '#a53e2c',
  zero: '#7d7771',
  fixture: '#4b5665',
  load: '#423474',
};

export function boardTransform(canvas) {
  return {
    sx: x => 142 + 64 * x,
    sy: y => 242 - 57 * y,
    width: canvas.width,
    height: canvas.height,
  };
}

function drawArrow(ctx, sx, sy, origin, force, color) {
  const size = Math.hypot(...force);
  if (!size) return;
  const d = force.map(value => value / size);
  const magnitude = 0.099 * size;
  const tip = origin.map((value, i) => value + magnitude * d[i]);
  const root = tip.map((value, i) => value - 0.15 * d[i]);
  const normal = [-d[1], d[0]];
  const segment = (a, b, width = 3) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(sx(a[0]), sy(a[1])); ctx.lineTo(sx(b[0]), sy(b[1])); ctx.stroke();
  };
  segment(origin, tip);
  segment(tip, root.map((value, i) => value + 0.075 * normal[i]));
  segment(tip, root.map((value, i) => value - 0.075 * normal[i]));
}

/**
 * Draw the shared test-bay board.
 * scene: { bars: [{a,b,area,kind,axial?}], plate: {load:[x,y], A:[x,y], B:[x,y]},
 *          labelForces?: boolean, lockBX?: number|null }
 * mode: 'bars' | 'feet'
 */
export function drawBoard(canvas, scene, mode = 'bars', nodeSet = nodes) {
  const ctx = canvas.getContext('2d');
  const { sx, sy } = boardTransform(canvas);
  const segment = (a, b, color, width = 1) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(sx(a[0]), sy(a[1])); ctx.lineTo(sx(b[0]), sy(b[1])); ctx.stroke();
  };
  ctx.lineCap = 'butt';
  ctx.fillStyle = '#f5f3ea';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let x = -1; x <= 5; x++) segment([x, -0.65], [x, 3.65], '#dedbd0');
  for (let y = 0; y <= 3; y++) segment([-1.3, y], [5.3, y], '#dedbd0');
  segment([-0.38, -0.10], [0.38, -0.10], '#403936', 3); // A anchor hatch
  segment([3.64, -0.16], [4.36, -0.16], '#403936', 3); // B roller hatch

  if (scene.lockBX !== null && scene.lockBX !== undefined) {
    // New receiving-station horizontal clamp at B: draw a guide bracket and reading.
    const bx = 4;
    segment([bx - 0.18, -0.30], [bx - 0.18, 0.30], boardColors.fixture, 4);
    segment([bx + 0.18, -0.30], [bx + 0.18, 0.30], boardColors.fixture, 4);
    ctx.fillStyle = boardColors.fixture;
    ctx.font = 'bold 11px system-ui';
    ctx.fillText(`Bx 锁 ${scene.lockBX >= 0 ? '+' : ''}${Number(scene.lockBX).toFixed(2)}`, sx(bx) - 52, sy(-0.42));
  }

  const drawBars = mode === 'bars' || mode === 'both';
  const drawFeet = mode === 'feet' || mode === 'both';

  if (drawBars) {
    for (const bar of scene.bars) {
      segment(nodeSet[bar.a], nodeSet[bar.b], boardColors[bar.kind] ?? boardColors.zero, bar.area === 2 ? 9 : 5);
    }
    if (scene.labelForces) {
      ctx.font = 'bold 11px ui-monospace,monospace';
      ctx.textAlign = 'center';
      for (const bar of scene.bars) {
        const [ax, ay] = nodeSet[bar.a];
        const [bx2, by2] = nodeSet[bar.b];
        const mx = (ax + bx2) / 2;
        const my = (ay + by2) / 2;
        const text = `${bar.axial > 0 ? '+' : ''}${Number(bar.axial).toFixed(2)}`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(245,243,234,0.92)';
        ctx.strokeText(text, sx(mx), sy(my) - 7);
        ctx.fillStyle = boardColors[bar.kind] ?? boardColors.zero;
        ctx.fillText(text, sx(mx), sy(my) - 7);
      }
      ctx.textAlign = 'left';
    }
  }

  ctx.fillStyle = '#25282a';
  ctx.font = 'bold 14px system-ui';
  for (const [id, [x, y]] of Object.entries(nodeSet)) {
    ctx.beginPath();
    ctx.arc(sx(x), sy(y), 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText(id, sx(x) + 10, sy(y) - 10);
  }

  drawArrow(ctx, sx, sy, nodeSet.D, scene.plate.load, boardColors.load);
  if (drawFeet) {
    drawArrow(ctx, sx, sy, nodeSet.A, scene.plate.A, boardColors.fixture);
    drawArrow(ctx, sx, sy, nodeSet.B, scene.plate.B, boardColors.fixture);
  }
}

export function downloadBlob(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

export function downloadText(filename, text, mime = 'application/json') {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

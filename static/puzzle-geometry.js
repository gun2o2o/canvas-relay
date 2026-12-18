/* Pure geometry shared by the collection, diary canvas and reveal animation. */
(function (root) {
  'use strict';
  const paintingSize = Object.freeze({ cols: 48, rows: 32 });
  function layout(board) {
    const cols = board.cols || board.size || paintingSize.cols,
      rows = board.rows || board.size || paintingSize.rows;
    return {
      cols,
      rows,
      count: cols * rows,
      width: 900,
      height: (900 * rows) / cols,
      step: 900 / cols,
    };
  }
  function path(index, cols, rows = cols) {
    const step = 900 / cols,
      x = (index % cols) * step,
      y = Math.floor(index / cols) * step,
      tab = step * 0.18;
    let d = `M${x} ${y}`,
      x0 = x,
      y0 = y;
    function side(dx, dy, bump) {
      const sx = x0,
        sy = y0,
        at = (t) => [sx + dx * t, sy + dy * t],
        a = at(0.35),
        b = at(0.65);
      const nx = (dy / step) * tab * bump,
        ny = (-dx / step) * tab * bump;
      d += ` L${a} C${a[0] + nx} ${a[1] + ny} ${b[0] + nx} ${b[1] + ny} ${b} L${sx + dx} ${sy + dy}`;
      x0 += dx;
      y0 += dy;
    }
    side(step, 0, index >= cols ? 1 : 0);
    side(0, step, index % cols < cols - 1 ? 1 : 0);
    side(-step, 0, index < cols * (rows - 1) ? -1 : 0);
    side(0, -step, index % cols > 0 ? -1 : 0);
    return d + ' Z';
  }
  function sceneBounds(grid, box, imageRatio) {
    const width = Math.min(box.width * grid.width, box.height * grid.height * imageRatio);
    const height = width / imageRatio;
    return {
      x: box.x * grid.width - width / 2,
      y: box.y * grid.height - height / 2,
      width,
      height,
    };
  }
  // Test painted samples against the same interlocking paths used by the reveal animation.
  function paintedTiles(grid, box, mask, insideTile) {
    const { step, cols, rows } = grid,
      tab = step * 0.18;
    const dx = box.width / mask.width,
      dy = box.height / mask.height;
    const left = Math.max(0, Math.floor((box.x - tab) / step));
    const right = Math.min(cols - 1, Math.floor((box.x + box.width + tab) / step));
    const top = Math.max(0, Math.floor((box.y - tab) / step));
    const bottom = Math.min(rows - 1, Math.floor((box.y + box.height + tab) / step));
    function hasPaint(tile, x, y) {
      const x0 = Math.max(0, Math.floor((x - tab - box.x) / dx));
      const x1 = Math.min(mask.width, Math.ceil((x + step + tab - box.x) / dx));
      const y0 = Math.max(0, Math.floor((y - tab - box.y) / dy));
      const y1 = Math.min(mask.height, Math.ceil((y + step + tab - box.y) / dy));
      for (let v = y0; v < y1; v++) {
        const py = box.y + (v + 0.5) * dy;
        for (let u = x0; u < x1; u++) {
          // Keep fine brush strokes and disregard near-invisible noise, as in fragment_image.
          if (
            mask.data[4 * (v * mask.width + u) + 3] >= 16 &&
            insideTile(tile, box.x + (u + 0.5) * dx, py)
          )
            return true;
        }
      }
      return false;
    }
    const tiles = [];
    for (let row = top; row <= bottom; row++)
      for (let col = left; col <= right; col++) {
        const tile = row * cols + col;
        if (hasPaint(tile, col * step, row * step)) tiles.push(tile);
      }
    return tiles;
  }
  function fragments(pieces) {
    return pieces
      .filter((p) => p.image)
      .flatMap((p, i) => {
        const cols = p.fragment_layout?.cols || 6,
          rows = p.fragment_layout?.rows || 6;
        const indices =
          p.fragment_layout?.indices || Array.from({ length: cols * rows }, (_, n) => n);
        return indices.map((fragment) => ({
          ...p,
          fragment,
          fragmentCols: cols,
          fragmentRows: rows,
          fragmentKey: `${p.id || p.ordinal || i}:${p.image}:${fragment}`,
        }));
      });
  }
  // Walk each diagonal from top to bottom, starting at the upper left.
  function diagonalTiles({ cols, rows }) {
    const tiles = [];
    for (let diagonal = 0; diagonal < cols + rows - 1; diagonal++) {
      const first = Math.max(0, diagonal - cols + 1),
        last = Math.min(rows - 1, diagonal);
      for (let row = first; row <= last; row++) tiles.push(row * cols + (diagonal - row));
    }
    return tiles;
  }
  function assemblyGroups(board) {
    const g = layout(board),
      used = new Set(),
      groups = [];
    for (const item of board.plan?.assembly_groups || []) {
      if (item.id === 'background') continue;
      // Old paintings stored 12×8 region IDs. Subdivide their cells without moving a motif.
      const sc = item.grid_cols || 12,
        sr = item.grid_rows || 8;
      const source = new Set(
        (item.tiles || []).filter((i) => Number.isInteger(i) && i >= 0 && i < sc * sr)
      );
      const tiles = Array.from({ length: g.count }, (_, i) => i).filter(
        (i) =>
          !used.has(i) &&
          source.has(
            Math.floor(((Math.floor(i / g.cols) + 0.5) * sr) / g.rows) * sc +
              Math.floor((((i % g.cols) + 0.5) * sc) / g.cols)
          )
      );

      tiles.forEach((i) => used.add(i));
      if (!tiles.length) continue;
      const cx = (item.bounds?.x || 0.5) * g.cols,
        cy = (item.bounds?.y || 0.5) * g.rows;
      tiles.sort(
        (a, b) =>
          Math.hypot((a % g.cols) + 0.5 - cx, Math.floor(a / g.cols) + 0.5 - cy) -
          Math.hypot((b % g.cols) + 0.5 - cx, Math.floor(b / g.cols) + 0.5 - cy)
      );
      groups.push({ ...item, tiles });
    }
    const rest = diagonalTiles(g).filter((tile) => !used.has(tile));
    if (rest.length) groups.push({ id: 'background', label: '주변 풍경', tiles: rest });
    return groups;
  }
  const api = {
    paintingSize,
    layout,
    path,
    sceneBounds,
    paintedTiles,
    diagonalTiles,
    fragments,
    assemblyGroups,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PuzzleGeometry = api;
})(globalThis);

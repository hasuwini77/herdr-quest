"use strict";
// Cell-grid terminal surface with a half-block pixel layer on top.
//
// Every cell is (char, fg, bg, attr). A "pixel" is half a cell: writing pixel
// row 2n sets the cell's fg and forces the char to U+2580 UPPER HALF BLOCK,
// writing 2n+1 sets its bg. So the drawable pixel grid is cols x (rows*2) and
// text and pixel art share one diffing back buffer - no separate compositing
// pass, and text written after pixels simply wins the whole cell.

const HALF = "▀"; // ▀
const A_BOLD = 1, A_DIM = 2;

const ESC = "\x1b[";
const sgrFg = (c) => `${ESC}38;2;${(c >> 16) & 255};${(c >> 8) & 255};${c & 255}m`;
const sgrBg = (c) => `${ESC}48;2;${(c >> 16) & 255};${(c >> 8) & 255};${c & 255}m`;

class Screen {
  constructor(cols, rows) {
    this.resize(cols, rows);
  }

  resize(cols, rows) {
    this.cols = Math.max(20, cols | 0);
    this.rows = Math.max(8, rows | 0);
    this.pxH = this.rows * 2;
    const n = this.cols * this.rows;
    this.ch = new Array(n).fill(" ");
    this.fg = new Int32Array(n);
    this.bg = new Int32Array(n);
    this.at = new Uint8Array(n);
    // Front buffer starts impossible so the first flush paints everything.
    this.fch = new Array(n).fill(null);
    this.ffg = new Int32Array(n).fill(-2);
    this.fbg = new Int32Array(n).fill(-2);
    this.fat = new Uint8Array(n);
  }

  clear(bg, fg) {
    const n = this.cols * this.rows;
    for (let i = 0; i < n; i++) {
      this.ch[i] = " ";
      this.fg[i] = fg === undefined ? 0xcdd6f4 : fg;
      this.bg[i] = bg;
      this.at[i] = 0;
    }
  }

  // --- text layer -----------------------------------------------------------

  setCell(x, y, ch, fg, bg, at) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    this.ch[i] = ch;
    if (fg !== undefined && fg !== null) this.fg[i] = fg;
    if (bg !== undefined && bg !== null) this.bg[i] = bg;
    this.at[i] = at || 0;
  }

  // Returns the x just past the string, so callers can chain runs.
  text(x, y, str, fg, bg, at) {
    if (y < 0 || y >= this.rows) return x;
    const chars = Array.from(String(str));
    for (let k = 0; k < chars.length; k++) {
      const cx = x + k;
      if (cx < 0) continue;
      if (cx >= this.cols) break;
      this.setCell(cx, y, chars[k], fg, bg, at);
    }
    return x + chars.length;
  }

  // Right-aligned text ending at x (exclusive).
  textRight(x, y, str, fg, bg, at) {
    const len = Array.from(String(str)).length;
    this.text(x - len, y, str, fg, bg, at);
    return x - len;
  }

  fillRow(y, x0, x1, bg) {
    for (let x = x0; x < x1; x++) this.setCell(x, y, " ", undefined, bg, 0);
  }

  // --- pixel layer ----------------------------------------------------------

  px(x, py, color) {
    if (x < 0 || py < 0 || x >= this.cols || py >= this.pxH) return;
    const y = py >> 1;
    const i = y * this.cols + x;
    if (this.ch[i] !== HALF) {
      // Converting a text cell: keep whatever colour was under it for the
      // half we are not writing, so a lone pixel never drags a stale glyph
      // colour with it.
      const under = this.bg[i];
      this.ch[i] = HALF;
      this.fg[i] = under;
      this.at[i] = 0;
    }
    if (py & 1) this.bg[i] = color;
    else this.fg[i] = color;
  }

  // Read a pixel back, so effects like drop shadows can blend with whatever
  // is already under them instead of guessing the ground colour.
  getPx(x, py) {
    if (x < 0 || py < 0 || x >= this.cols || py >= this.pxH) return null;
    const i = (py >> 1) * this.cols + x;
    return (py & 1) ? this.bg[i] : this.fg[i];
  }

  pxRect(x0, py0, w, h, color) {
    for (let py = py0; py < py0 + h; py++)
      for (let x = x0; x < x0 + w; x++) this.px(x, py, color);
  }

  pxHLine(x0, x1, py, color) {
    for (let x = x0; x < x1; x++) this.px(x, py, color);
  }

  pxVLine(x, py0, py1, color) {
    for (let py = py0; py < py1; py++) this.px(x, py, color);
  }

  // --- output ---------------------------------------------------------------

  // Emit only the cells that changed since the last flush. Runs are batched:
  // one cursor move per contiguous dirty span. SGR state is terminal-global
  // and survives a cursor move, so the colour state is tracked across the
  // whole flush rather than reset per run - that alone cut a scrolling frame
  // from 142KB to a fraction of it.
  //
  // A camera scroll dirties the whole screen, but that costs one frame per
  // deliberate jump because the camera snaps rather than glides for those -
  // so there is no dirty-count pre-pass here; it would cost more every frame
  // than it saves on the rare one.
  flush() {
    const { cols, rows } = this;
    let out = "";
    let lfg = -2, lbg = -2, lat = 255;
    for (let y = 0; y < rows; y++) {
      let x = 0;
      while (x < cols) {
        const i = y * cols + x;
        if (this.ch[i] === this.fch[i] && this.fg[i] === this.ffg[i] &&
            this.bg[i] === this.fbg[i] && this.at[i] === this.fat[i]) { x++; continue; }
        let end = x, clean = 0;
        for (let j = x; j < cols; j++) {
          const k = y * cols + j;
          const same = this.ch[k] === this.fch[k] && this.fg[k] === this.ffg[k] &&
            this.bg[k] === this.fbg[k] && this.at[k] === this.fat[k];
          // Tolerate short clean gaps: re-emitting a few cells beats a second
          // cursor move.
          if (same) { if (++clean > 3) break; }
          else { clean = 0; end = j; }
        }
        out += `${ESC}${y + 1};${x + 1}H`;
        for (let j = x; j <= end; j++) {
          const k = y * cols + j;
          if (this.at[k] !== lat) {
            out += `${ESC}0m`;
            lfg = -2; lbg = -2;
            if (this.at[k] & A_BOLD) out += `${ESC}1m`;
            if (this.at[k] & A_DIM) out += `${ESC}2m`;
            lat = this.at[k];
          }
          if (this.fg[k] !== lfg) { out += sgrFg(this.fg[k]); lfg = this.fg[k]; }
          if (this.bg[k] !== lbg) { out += sgrBg(this.bg[k]); lbg = this.bg[k]; }
          out += this.ch[k];
          this.fch[k] = this.ch[k]; this.ffg[k] = this.fg[k];
          this.fbg[k] = this.bg[k]; this.fat[k] = this.at[k];
        }
        x = end + 1;
      }
    }
    return out + `${ESC}0m`;
  }

  // Full repaint, SGR state carried throughout. Used after a resize.
  repaint() {
    let out = `${ESC}1;1H`;
    let lfg = -2, lbg = -2, lat = 255;
    for (let y = 0; y < this.rows; y++) {
      if (y) out += `${ESC}${y + 1};1H`;
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        if (this.at[i] !== lat) {
          out += `${ESC}0m`; lfg = -2; lbg = -2;
          if (this.at[i] & A_BOLD) out += `${ESC}1m`;
          if (this.at[i] & A_DIM) out += `${ESC}2m`;
          lat = this.at[i];
        }
        if (this.fg[i] !== lfg) { out += sgrFg(this.fg[i]); lfg = this.fg[i]; }
        if (this.bg[i] !== lbg) { out += sgrBg(this.bg[i]); lbg = this.bg[i]; }
        out += this.ch[i];
        this.fch[i] = this.ch[i]; this.ffg[i] = this.fg[i];
        this.fbg[i] = this.bg[i]; this.fat[i] = this.at[i];
      }
    }
    return out + `${ESC}0m`;
  }

  // Whole frame, no diffing, newline separated. Used by --snapshot so the
  // output can be piped into tools/ansi2png.py or a file.
  full() {
    let out = "";
    for (let y = 0; y < this.rows; y++) {
      let lfg = -2, lbg = -2, lat = 255;
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        if (this.at[i] !== lat) {
          out += `${ESC}0m`; lfg = -2; lbg = -2;
          if (this.at[i] & A_BOLD) out += `${ESC}1m`;
          if (this.at[i] & A_DIM) out += `${ESC}2m`;
          lat = this.at[i];
        }
        if (this.fg[i] !== lfg) { out += sgrFg(this.fg[i]); lfg = this.fg[i]; }
        if (this.bg[i] !== lbg) { out += sgrBg(this.bg[i]); lbg = this.bg[i]; }
        out += this.ch[i];
      }
      out += `${ESC}0m\n`;
    }
    return out;
  }

  markAllDirty() {
    this.ffg.fill(-2);
    this.fbg.fill(-2);
    this.fch.fill(null);
  }
}

module.exports = { Screen, HALF, A_BOLD, A_DIM, sgrFg, sgrBg, ESC };

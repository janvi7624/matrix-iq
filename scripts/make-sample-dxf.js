#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CLI (CommonJS) */

// Writes public/samples/interior-2bhk-sample.dxf: the made-up 2BHK plan behind
// "Try a sample drawing" in Interior Designs → Import CAD. Block names are
// deliberately mixed: some equal the catalogue's CAD block name, some are the
// abbreviations drafters use, and one (BLOCK_17) says nothing.
//
//   node scripts/make-sample-dxf.js

const fs = require('fs');
const path = require('path');

const out = [];
const g = (code, value) => out.push(String(code), String(value));
const line = (layer, x1, y1, x2, y2) => { g(0, 'LINE'); g(8, layer); g(10, x1); g(20, y1); g(11, x2); g(21, y2); };
const poly = (layer, pts, closed = true) => {
  g(0, 'LWPOLYLINE'); g(8, layer); g(90, pts.length); g(70, closed ? 1 : 0);
  for (const [x, y] of pts) { g(10, x); g(20, y); }
};
const rect = (layer, x, y, w, h) => poly(layer, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const circle = (layer, x, y, r) => { g(0, 'CIRCLE'); g(8, layer); g(10, x); g(20, y); g(40, r); };
const text = (layer, x, y, h, s) => { g(0, 'TEXT'); g(8, layer); g(10, x); g(20, y); g(40, h); g(1, s); };

// name → footprint and inner lines, drawn around the block's centre.
const seat = (w, d, n) => () => {
  rect('0', -w / 2, -d / 2, w, d);
  rect('0', -w / 2, d / 2 - 200, w, 200);
  rect('0', -w / 2, -d / 2, 150, d - 200);
  rect('0', w / 2 - 150, -d / 2, 150, d - 200);
  for (let i = 1; i < n; i++) { const x = -w / 2 + 150 + ((w - 300) * i) / n; line('0', x, -d / 2, x, d / 2 - 200); }
};
const chair = () => { rect('0', -225, -250, 450, 420); rect('0', -225, 180, 450, 70); };
const table = (w, d) => () => { rect('0', -w / 2, -d / 2, w, d); rect('0', -w / 2 + 40, -d / 2 + 40, w - 80, d - 80); };
const bed = (w, d) => () => {
  rect('0', -w / 2, -d / 2, w, d); line('0', -w / 2, d / 2 - 550, w / 2, d / 2 - 550);
  rect('0', -w / 2 + 100, d / 2 - 480, w / 2 - 150, 380); rect('0', 50, d / 2 - 480, w / 2 - 150, 380);
};
const doors = (w, d, n) => () => {
  rect('0', -w / 2, -d / 2, w, d);
  for (let i = 0; i < n; i++) { const x = -w / 2 + (w * i) / n; line('0', x, -d / 2, x + w / n, d / 2); line('0', x + w / n, -d / 2, x + w / n, d / 2); }
};
const BLOCKS = {
  SOFA_3S: seat(2100, 900, 3), ARMCHAIR: seat(800, 850, 1), CENTRE_TBL: table(1100, 600), 'TV UNIT 8FT': table(2400, 400),
  DINING_TABLE_6S: table(1800, 900), CHAIR_01: chair, 'CROCKERY-1200': doors(1200, 450, 2),
  KING_BED: bed(1950, 2150), NIGHTSTAND: table(450, 400), ALMIRAH_4D: doors(2000, 600, 4), DRESSING: table(900, 450),
  'BED-DBL': bed(1650, 2150), BLOCK_17: table(1200, 600), WARDROBE_3D: doors(1500, 600, 3),
  DOOR_900: () => { line('0', 0, 0, 0, 900); g(0, 'ARC'); g(8, '0'); g(10, 0); g(20, 0); g(40, 900); g(50, 0); g(51, 90); },
  BASIN: () => { rect('0', -250, -200, 500, 400); circle('0', 0, 0, 140); }
};
const insert = (name, x, y, rot = 0) => { g(0, 'INSERT'); g(8, name === 'DOOR_900' ? 'DOORS' : 'FURNITURE'); g(2, name); g(10, x); g(20, y); g(50, rot); };

g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$ACADVER'); g(1, 'AC1015'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); g(70, 5);
for (const [n, c] of [['0', 7], ['WALLS', 7], ['ROOMS', 8], ['DOORS', 3], ['FURNITURE', 5], ['TEXT', 2]]) { g(0, 'LAYER'); g(2, n); g(70, 0); g(62, c); g(6, 'CONTINUOUS'); }
g(0, 'ENDTAB'); g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'BLOCKS');
for (const [name, draw] of Object.entries(BLOCKS)) {
  g(0, 'BLOCK'); g(8, '0'); g(2, name); g(70, 0); g(10, 0); g(20, 0); g(3, name); g(1, '');
  draw();
  g(0, 'ENDBLK'); g(8, '0');
}
g(0, 'ENDSEC');

g(0, 'SECTION'); g(2, 'ENTITIES');
const ROOMS = [
  // name, x, y, w, h (inner faces, mm)
  ['LIVING ROOM', 0, 0, 4800, 3600], ['DINING', 4950, 0, 3000, 3600], ['KITCHEN', 8100, 0, 2700, 3600],
  ['MASTER BEDROOM', 0, 3750, 3900, 3900], ['BEDROOM 2', 4050, 3750, 3900, 3900], ['TOILET', 8100, 3750, 2700, 3900]
];
rect('WALLS', -230, -230, 11260, 8110);
for (const [name, x, y, w, h] of ROOMS) { rect('ROOMS', x, y, w, h); text('TEXT', x + w / 2 - 600, y + h / 2, 180, name); }

insert('SOFA_3S', 2400, 3100); insert('ARMCHAIR', 550, 1500, 90); insert('ARMCHAIR', 4250, 1500, -90);
insert('CENTRE_TBL', 2400, 1350); insert('TV UNIT 8FT', 2400, 250);
insert('DINING_TABLE_6S', 6450, 1500);
for (const x of [5850, 6450, 7050]) { insert('CHAIR_01', x, 2250); insert('CHAIR_01', x, 750, 180); }
insert('CROCKERY-1200', 6450, 3300);
insert('KING_BED', 1950, 6500); insert('NIGHTSTAND', 700, 7400); insert('NIGHTSTAND', 3200, 7400);
insert('ALMIRAH_4D', 1100, 4100); insert('DRESSING', 3300, 4050);
insert('BED-DBL', 6000, 6500); insert('NIGHTSTAND', 4900, 7400); insert('WARDROBE_3D', 4900, 4100); insert('BLOCK_17', 7100, 4100);
insert('DOOR_900', 3850, 0); insert('DOOR_900', 100, 3650); insert('DOOR_900', 6900, 3650); insert('DOOR_900', 8200, 3650);
insert('BASIN', 10400, 4200, 90);
g(0, 'ENDSEC'); g(0, 'EOF');

const file = path.join(__dirname, '..', 'public', 'samples', 'interior-2bhk-sample.dxf');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${out.join('\r\n')}\r\n`);
console.log(`${path.relative(process.cwd(), file)}: ${Math.round(fs.statSync(file).size / 1024)} KB`);

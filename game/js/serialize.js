// La Kurwa - turning data back into the editable .js files (used by the editor and the in-game map export)
'use strict';

LK.ser = {
  // compact JS object literal: { name: "x", price: 3 }
  obj(v) {
    if (Array.isArray(v)) return '[' + v.map(x => LK.ser.obj(x)).join(', ') + ']';
    if (v && typeof v === 'object') {
      const keys = Object.keys(v).filter(k => v[k] !== undefined && v[k] !== null && v[k] !== '');
      return '{ ' + keys.map(k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + LK.ser.obj(v[k])).join(', ') + ' }';
    }
    return JSON.stringify(v);
  },
  // like obj, but null stays (in a map's own furniture / items blocks null = removed on that map, core.js LK.mergeData)
  objN(v) {
    if (Array.isArray(v)) return '[' + v.map(x => LK.ser.objN(x)).join(', ') + ']';
    if (v && typeof v === 'object') {
      const keys = Object.keys(v).filter(k => v[k] !== undefined && k !== 'ownName');
      return '{ ' + keys.map(k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + LK.ser.objN(v[k])).join(', ') + ' }';
    }
    return v === null ? 'null' : JSON.stringify(v);
  },
  // a map's own block (furniture / ingredients / goods), one item per line, inside the map literal
  block(name, tbl) {
    const keys = Object.keys(tbl || {});
    if (!keys.length) return '';
    return '  ' + name + ': {\n' + keys.map(k => '    ' + (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + LK.ser.objN(tbl[k])).join(',\n') + '\n  },\n';
  },
  table(name, tbl) {
    return name + ' = {\n' + Object.keys(tbl).map(k => '  ' + (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ': ' + LK.ser.obj(tbl[k])).join(',\n') + '\n};\n';
  },
  furnitureFile(furn) {
    return '// La Kurwa - furniture & devices. Edit here or with editor.html (Furniture tab).\n' +
      '// sprite: graphics base name (see data/sprites.js), dirs: one suffix per rotation, block: blocks walking,\n' +
      '// tags: seat|counter|table|cook|fresh|aid|light|decor|music|flat|toilet|storage|usable (a working device, e.g. well - no decor bonus), tech: skill to build/repair,\n' +
      '// anchor: auto|tile|bottom, scale (bottom-anchored), big (tile-anchored), dx/dy: pixel offsets, icon: item icon overlay,\n' +
      '// light: light radius in tiles, speed: cooking speed, vendor: merchant vendor skill needed, nosell: world decoration only,\n' +
      '// placement: furniture goes only inside the bar (B/K/S rooms); outdoor: only outside the bar instead, anywhere: inside or outside (latrine). tag rent: a tent guests can rent when it stands outside the bar, rentQuality: how good it is (1 = rental tent; price and appeal, js/tents.js). tag ratAltar: js/rats.js. tag dropBox: a box of dropped goods (js/boxes.js).\n' +
      '// produce: makes things over time (staff: maintenance collects it), actions: special actions (gather...) - js/produce.js. still: a station that makes drinks from ingredients (recipes: { id: { in, out, time s } }) - js/stills.js.\n' +
      '// harvest: { tool: chop|break|hand, work: s, yield: { goods or ingredient: [min, max] }, after: remove|regrow|respawn, leaves: furniture left behind, hours: regrow / respawn time, hide: unseen while regrowing, staff: staff pick it too (hand) } - js/harvest.js (editor: Harvesting).\n' +
      '// craft: own crafting recipe - js/craft.js.\n' +
      LK.ser.table('LK.FURNITURE', furn);
  },
  itemsFile(ing, goods) {
    return '// La Kurwa - ingredients and other goods. Edit here or with editor.html (Items tab). Prices in Mariuszki.\n' +
      '// kind: drink|food, type: what clients like (free text), alcohol: drunkenness per unit, vendor: vendor skill to unlock, icon: item icon key,\n' +
      '// raw: made in the bar (well, water gatherer…) - the merchant doesn\'t sell it, staff don\'t invent recipes with it\n' +
      LK.ser.table('LK.INGREDIENTS', ing) + '\n' +
      '// weapon: damage bonus, desc: shop description, craftMat: a crafting material for the workbench (js/craft.js),\n' +
      '// tool: chop|break - harvests trees / rocks / walls when carried as the weapon (js/harvest.js), toolSpeed: how fast (1 = normal)\n' +
      LK.ser.table('LK.GOODS', goods);
  },
  mapFile(def, id) {
    const doors = [], windows = [], eo = {};
    for (const [k, v] of Object.entries(def.edgeOverride || {})) {
      const [x, y, side] = k.split(',');
      if (v === 'door') doors.push({ x: +x, y: +y, side });
      else if (v === 'window') windows.push({ x: +x, y: +y, side });
      else eo[k] = v;
    }
    (def.doors || []).forEach(d => doors.push(d));
    (def.windows || []).forEach(d => windows.push(d));
    const rows = a => a.map(r => "    '" + String(r).replace(/[^A-Za-z0-9.,=~#^ \-]/g, '.') + "'").join(',\n');   // legend characters only: nothing can end the string
    const list = a => a.length ? '\n    ' + a.map(o => LK.ser.obj(o)).join(',\n    ') + '\n  ' : '';
    return '// =====================================================================\n' +
      '//  La Kurwa map "' + String(def.name || id).replace(/[\r\n\u2028\u2029]/g, ' ') + '"  (edit by hand or with editor.html)\n' +
      '//  Every row of `ground` and `rooms` must have the same length.\n' +
      '//  ground:  ' + Object.entries(LK.GROUND_NAMES || {}).map(([k, n]) => k + ' ' + n).join(',  ') + '\n' +
      '//  rooms:   . outside   B bar room   K kitchen   S storage (required!)   X ruin\n' +
      '//  floors (optional, inside rooms): . room default   ' + Object.entries(LK.FLOORS).map(([k, f]) => k + ' ' + f.name.toLowerCase()).join(', ') + '\n' +
      '//  doors / windows: { x, y, side }  side = N | W (S/E also accepted)\n' +
      '//  edgeOverride: { "x,y,N|W": "wall" | "none" | "door" | "window" | a wall piece sprite, e.g. "stoneWallArchway" (LK.WALL_PIECES) }\n' +
      '//  objects: { type (data/furniture.js), x, y, rot (0-3) }\n' +
      '//  road (optional, same size as ground): # road tile   . no road - NPCs travel along the road and leave it only where it pays\n' +
      '//  gates: { x, y, type }  type = entry | exit | both - where NPCs come onto the map and leave it (they leave by the nearest exit)\n' +
      '//  (older maps: route = road rows, with entry / exit points at both ends of each)\n' +
      '//  furniture / ingredients / goods (optional): this map\'s own items over the default data files - a new key adds one,\n' +
      '//    an existing key changes only the fields it names (field: null removes the field), key: null removes the item here\n' +
      '// =====================================================================\n' +
      'LK.MAPS = LK.MAPS || {};\n' +
      'LK.MAPS[' + JSON.stringify(id) + '] = {\n' +
      '  name: ' + JSON.stringify(def.name || id) + ',\n' +
      '  ground: [\n' + rows(def.ground) + '\n  ],\n' +
      '  rooms: [\n' + rows(def.rooms) + '\n  ],\n' +
      (def.floors && def.floors.some(r => /[^.]/.test(r)) ? '  floors: [\n' + rows(def.floors) + '\n  ],\n' : '') +
      '  doors: [' + list(doors) + '],\n' +
      '  windows: [' + list(windows) + '],\n' +
      '  edgeOverride: ' + LK.ser.obj(eo) + ',\n' +
      '  objects: [' + list((def.objects || []).map(o => ({ type: o.type, x: o.x, y: o.y, rot: o.rot || undefined }))) + '],\n' +
      LK.ser.block('furniture', def.furniture) + LK.ser.block('ingredients', def.ingredients) + LK.ser.block('goods', def.goods) +
      (def.road ? '  road: [\n' + rows(def.road) + '\n  ],\n' : '') +
      (def.gates ? '  gates: [' + list(def.gates) + '],\n' : '') +
      (!def.road && def.route ? '  route: ' + LK.ser.obj(def.route) + ',\n' : '') +
      '  playerStart: ' + LK.ser.obj(def.playerStart) + ',\n' +
      '  merchantSpot: ' + LK.ser.obj(def.merchantSpot) + '\n' +
      '};\n';
  },
  mapIndexFile(ids) {
    return '// List of map files in this folder (maps/<id>.js). Maintained by editor.html.\nLK.MAP_FILES = ' + JSON.stringify(ids) + ';\n';
  },
  spritesFile(sprites, atlas) {
    return '// GENERATED by tools/make_sprite_index.py (or the editor). Graphics in gfx/Isometric, gfx/custom and fallback folders.\n' +
      'LK.SPRITES = {\n' + Object.keys(sprites).sort().map(k => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(sprites[k])).join(',\n') + '\n};\n' +
      'LK.ICON_ATLAS = ' + JSON.stringify(atlas) + ';\n';
  }
};

// a JavaScript object / array literal read as DATA - never run: strings ('…' "…"), numbers, true / false / null /
// undefined, [ … ], { key: … } (bare, quoted or numeric keys), trailing commas, // and /* */ comments.
// Anything else (a call, a variable, a function…) is an error. Returns [value, index after it].
LK.parseLiteral = function (src, i) {
  i = i || 0;
  const err = m => { throw new Error(m + ' at character ' + i); };
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith('//', i)) { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e + 1; }
      else if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2); if (e < 0) err('unclosed comment'); i = e + 2; }
      else return;
    }
  };
  const str = () => {
    const q = src[i++]; let out = '';
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\n') err('line break in a string');
      if (src[i] === '\\') {
        const c = src[++i];
        if (c === 'u') { const h = src.substr(i + 1, 4); if (!/^[0-9a-fA-F]{4}$/.test(h)) err('bad \\u escape'); out += String.fromCharCode(parseInt(h, 16)); i += 5; continue; }
        out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[c] != null ? { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }[c] : c; i++; continue;
      }
      out += src[i++];
    }
    if (src[i] !== q) err('unclosed string');
    i++; return out;
  };
  const val = () => {
    ws();
    const c = src[i];
    if (c === '{') {
      i++; const o = {};
      for (;;) {
        ws();
        if (src[i] === '}') { i++; return o; }
        let k;
        if (src[i] === '"' || src[i] === "'") k = str();
        else { const m = /^[A-Za-z_$][\w$]*|^\d+/.exec(src.slice(i, i + 200)); if (!m) err('bad key'); k = m[0]; i += k.length; }
        if (k === '__proto__') err('bad key');
        ws(); if (src[i] !== ':') err('":" expected'); i++;
        o[k] = val(); ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === '}') { i++; return o; }
        err('"," or "}" expected');
      }
    }
    if (c === '[') {
      i++; const a = [];
      for (;;) {
        ws();
        if (src[i] === ']') { i++; return a; }
        a.push(val()); ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === ']') { i++; return a; }
        err('"," or "]" expected');
      }
    }
    if (c === '"' || c === "'") return str();
    const num = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i, i + 40));
    if (num) { i += num[0].length; return +num[0]; }
    for (const [w, v] of [['true', true], ['false', false], ['null', null], ['undefined', undefined]])
      if (src.startsWith(w, i) && !/[\w$]/.test(src[i + w.length] || '')) { i += w.length; return v; }
    err('only data is allowed in a map file');
  };
  const v = val();
  return [v, i];
};
// read a map from text: either a maps/*.js file (LK.MAPS['id'] = {...}) or plain JSON. The text is only READ as
// data (LK.parseLiteral) - a map file can't run code.
LK.parseMapText = function (txt) {
  let def = null;
  const m = /LK\.MAPS\s*\[\s*(['"])([^'"]*)\1\s*\]\s*=\s*/.exec(txt);
  if (m) {
    const [v, end] = LK.parseLiteral(txt, m.index + m[0].length);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('the map is not an object');
    if (/\S/.test(txt.slice(end).replace(/^\s*;/, '').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''))) throw new Error('unexpected text after the map');
    def = v; def._id = m[2];
  } else if (/LK\.MAPS/.test(txt.replace(/\/\/[^\n]*/g, '').replace(/LK\.MAPS\s*=\s*LK\.MAPS\s*\|\|\s*\{\}\s*;?/, ''))) {
    throw new Error('no LK.MAPS["id"] = { … } entry found');
  } else def = JSON.parse(txt.replace(/^[^{]*/, '').replace(/;?\s*$/, ''));
  if (!def || !Array.isArray(def.ground) || !Array.isArray(def.rooms)) throw new Error('missing ground/rooms');
  const id = def._id;
  def = LK.cleanMapDef(def);                                // a file somebody sent: plain keys, typed fields, no markup (core.js)
  if (!def) throw new Error('missing ground/rooms');
  if (typeof id === 'string') def._id = id.replace(/[^\w-]/g, '_').slice(0, 40);
  return def;
};

// ---------- minimal ZIP writer (stored, no compression) ----------
// entries: [{ name: 'game/data/items.js', bytes: Uint8Array }] -> Uint8Array of a valid .zip file
LK.crc32 = (() => {
  const T = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  return bytes => { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = T[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
})();
LK.zipFiles = function (entries, date) {
  const enc = new TextEncoder(), d = date || new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), data = e.bytes, crc = LK.crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);   // UTF-8 names
    local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true); cen.setUint16(12, dosTime, true); cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  const all = parts.concat(central, [new Uint8Array(end.buffer)]);
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
};

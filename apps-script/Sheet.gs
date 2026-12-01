/**
 * Shared helpers for every .gs file in this project (CONTRACT: other files rely on these names and behaviours).
 * The script is bound to the JobHunter Sheet. Tabs and columns are defined in src/sheet/schema.ts (TypeScript side);
 * columns are always found by HEADER NAME and rows by the UUID in column A (`id`, or `key` in config) — never by
 * remembered row numbers.
 *
 * Times: ISO 8601 strings in Tunis time (UTC+01:00, no DST), e.g. 2026-12-01T14:20:26+01:00, same as the pipeline.
 */

var TUNIS_OFFSET_MS_ = 60 * 60 * 1000;

/** Date -> "2026-12-01T14:20:26+01:00" */
function toTunisIso_(date) {
  return new Date(date.getTime() + TUNIS_OFFSET_MS_).toISOString().replace(/\.\d{3}Z$/, '+01:00');
}

function nowTunisIso_() {
  return toTunisIso_(new Date());
}

/** ISO string (any offset) or '' -> Date or null */
function parseIso_(s) {
  if (!s) return null;
  var d = new Date(String(s));
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Reads a whole tab. Returns { sheet, header, rows } where each row is an object keyed by header name with values
 * as displayed strings (booleans as true/false), plus _row (1-based sheet row, valid only until rows are added/removed).
 * Rows with an empty column A (unchecked-checkbox filler rows) are skipped.
 */
function readTable_(tabName) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(tabName);
  if (!sheet) throw new Error('Tab not found: ' + tabName);
  var values = sheet.getDataRange().getValues();
  var header = (values[0] || []).map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0] === null || values[r][0] === undefined ? '' : values[r][0]).trim() === '') continue;
    var obj = { _row: r + 1 };
    for (var c = 0; c < header.length; c++) {
      var v = values[r][c];
      obj[header[c]] = typeof v === 'boolean' ? v : v instanceof Date ? toTunisIso_(v) : String(v === null || v === undefined ? '' : v);
    }
    rows.push(obj);
  }
  return { sheet: sheet, header: header, rows: rows };
}

/**
 * Writes only the given cells, finding rows by id (column A) at call time.
 * updates: { "<id>": { column: value, ... }, ... }. Unknown columns throw. Returns the number of rows updated.
 */
function updateById_(tabName, updates) {
  var ids = Object.keys(updates);
  if (ids.length === 0) return 0;
  var sheet = SpreadsheetApp.getActive().getSheetByName(tabName);
  if (!sheet) throw new Error('Tab not found: ' + tabName);
  var lastRow = sheet.getLastRow();
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var idCol = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 1).getValues() : [];
  var rowOf = {};
  for (var i = 0; i < idCol.length; i++) rowOf[String(idCol[i][0])] = i + 2;
  var count = 0;
  ids.forEach(function (id) {
    var row = rowOf[id];
    if (!row) return;
    var cells = updates[id];
    Object.keys(cells).forEach(function (col) {
      var c = header.indexOf(col);
      if (c < 0) throw new Error('Unknown column ' + tabName + '.' + col);
      sheet.getRange(row, c + 1).setValue(cells[col]);
    });
    count++;
  });
  return count;
}

/** Appends rows (objects keyed by column name). Every row must have column A (id) filled. */
function appendRows_(tabName, objects) {
  if (!objects || objects.length === 0) return;
  var sheet = SpreadsheetApp.getActive().getSheetByName(tabName);
  if (!sheet) throw new Error('Tab not found: ' + tabName);
  var header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var values = objects.map(function (o) {
    Object.keys(o).forEach(function (k) {
      if (header.indexOf(k) < 0) throw new Error('Unknown column ' + tabName + '.' + k);
    });
    if (!String(o[header[0]] || '').trim()) throw new Error(tabName + ': every row needs ' + header[0]);
    return header.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; });
  });
  // Find the end of the data from column A only (filler rows hold unchecked checkboxes).
  var colA = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getValues();
  var last = colA.length;
  while (last > 1 && String(colA[last - 1][0]).trim() === '') last--;
  if (sheet.getMaxRows() < last + values.length) sheet.insertRowsAfter(sheet.getMaxRows(), last + values.length - sheet.getMaxRows());
  sheet.getRange(last + 1, 1, values.length, header.length).setValues(values);
}

/** New UUID for appended rows. */
function uuid_() {
  return Utilities.getUuid();
}

/** Config tab as a typed reader. Missing/invalid values fall back to the given default. */
function getConfig_() {
  var map = {};
  readTable_('config').rows.forEach(function (r) { map[String(r.key).trim()] = String(r.value); });
  return {
    raw: map,
    string: function (k, d) { return map[k] !== undefined && map[k] !== '' ? String(map[k]).trim() : d; },
    number: function (k, d) { var n = Number(map[k]); return map[k] !== undefined && map[k] !== '' && isFinite(n) ? n : d; },
    bool: function (k, d) { var v = String(map[k] || '').trim().toUpperCase(); return v === 'TRUE' ? true : v === 'FALSE' ? false : d; },
    list: function (k, d) { return map[k] !== undefined ? String(map[k]).split(',').map(function (s) { return s.trim(); }).filter(String) : d || []; },
  };
}

/** Drive file id from a Drive link ("https://drive.google.com/file/d/<id>/view…") or a bare id. */
function driveIdFromLink_(link) {
  var m = /\/d\/([\w-]{20,})/.exec(String(link || '')) || /[?&]id=([\w-]{20,})/.exec(String(link || ''));
  return m ? m[1] : /^[\w-]{20,}$/.test(String(link || '')) ? String(link) : '';
}

/** Runs fn while holding the script lock (triggers and web requests never write the Sheet at the same time). */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    console.warn('Another run holds the lock; skipping this run.');
    return null;
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/**
 * ============================================================================
 * BAILAC OTR v3.0 - GOOGLE APPS SCRIPT BACKEND (Code.gs)
 * ============================================================================
 * Servidor Web App para lectura y escritura en la planilla consolidada BD_PLANTA.
 * Incluye endpoints existentes (doGet, create, update, delete, update_invoice)
 * y el endpoint por lotes "import_batch" para sincronización desde Excel.
 *
 * INSTRUCCIONES DE DESPLIEGUE:
 * 1. En tu Google Sheets con la base de datos de neumáticos OTR:
 *    Menú superior -> Extensiones -> Apps Script.
 * 2. Borra el código existente y pega este archivo completo.
 * 3. Haz clic en "Implementar" (arriba a la derecha) -> "Administrar implementaciones" ->
 *    Editar (lápiz) -> Nueva versión -> "Implementar".
 *    (O "Nueva implementación" -> Tipo: "Aplicación web" -> Ejecutar como: "Yo" ->
 *     Quién tiene acceso: "Cualquier usuario" / Anyone).
 * ============================================================================
 */

// Nombre de la pestaña unificada. Si se deja vacío (""), leerá la primera hoja del archivo (getSheets()[0]).
var HOJA_NOMBRE = "";

// Columnas de fecha sometidas a validación estricta en import_batch
var SERVER_DATE_FIELDS = [
  "FECHA_INGRESO",
  "FECHA_COMPROMETIDA",
  "FECHA_TT",
  "FECHA_RETIRO",
  "FECHA_FACTURA",
  "FIT"
];

// Whitelist de textos válidos permitidos en columnas de fecha
var SERVER_DATE_TEXT_TOKENS = ["BAJA", "SINFECHA", "ATEN."];

/**
 * Obtiene la hoja principal de datos, garantizando preferencia por HOJA_NOMBRE o getSheets()[0].
 */
function getDataSheet_(ss) {
  var sheet = null;
  if (HOJA_NOMBRE && HOJA_NOMBRE.trim() !== "") {
    sheet = ss.getSheetByName(HOJA_NOMBRE.trim());
  }
  if (!sheet) {
    sheet = ss.getSheets()[0];
  }
  return sheet;
}

/**
 * Endpoint principal GET para la Web App (lectura completa de BD_PLANTA)
 */
function doGet(e) {
  try {
    var output = getOtrDataJson();
    return ContentService.createTextOutput(JSON.stringify(output))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      success: false,
      error: error.message || error.toString(),
      timestamp: new Date().toISOString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Endpoint principal POST para mutaciones unitarias y sincronización por lotes (import_batch)
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error("No se recibieron datos en la petición POST.");
    }

    var payload = JSON.parse(e.postData.contents);
    var action = payload.action || "update";
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = getDataSheet_(ss);

    // 0. SINCRONIZACIÓN POR LOTES DESDE EXCEL
    if (action === "import_batch") {
      var batchResult = handleImportBatch_(ss, sheet, payload);
      return jsonResponse(batchResult);
    }

    var data = payload.data || payload.record || {};
    var values = sheet.getDataRange().getValues();
    if (!values || values.length === 0) {
      throw new Error("La hoja de cálculo no contiene encabezados.");
    }

    var headers = values[0].map(function(h) { return normalizeHeader(h); });

    // 1. ALTA DE NUEVO REGISTRO
    if (action === "create") {
      var newRow = headers.map(function(key) {
        return key && data[key] !== undefined ? data[key] : "";
      });
      sheet.appendRow(newRow);
      var newRowNum = sheet.getLastRow();
      return jsonResponse({
        success: true,
        action: "create",
        id: "row-" + newRowNum,
        rowNumber: newRowNum
      });
    }

    // Localizar fila objetivo por rowNumber ("row-X") o por SERIE + CLIENTE
    var targetRow = findTargetRow(values, headers, payload, data);
    if (!targetRow || targetRow < 2) {
      throw new Error("No se encontró el registro en Google Sheets para actualizar.");
    }

    // 2. ELIMINAR REGISTRO
    if (action === "delete") {
      sheet.deleteRow(targetRow);
      return jsonResponse({
        success: true,
        action: "delete",
        deletedRow: targetRow
      });
    }

    // 3. CARGA RÁPIDA DE FACTURA
    if (action === "update_invoice") {
      var facIdx = headers.indexOf("FACTURA");
      var fechaFacIdx = headers.indexOf("FECHA_FACTURA");
      if (facIdx === -1) {
        throw new Error("No se encontró la columna FACTURA en la hoja.");
      }
      sheet.getRange(targetRow, facIdx + 1).setValue(payload.factura || data.FACTURA || "");
      if (fechaFacIdx !== -1 && (payload.fechaFactura || data.FECHA_FACTURA)) {
        sheet.getRange(targetRow, fechaFacIdx + 1).setValue(payload.fechaFactura || data.FECHA_FACTURA);
      }
      return jsonResponse({
        success: true,
        action: "update_invoice",
        id: "row-" + targetRow,
        rowNumber: targetRow
      });
    }

    // 4. EDICIÓN COMPLETA DE REGISTRO EXISTENTE
    var currentRowValues = sheet.getRange(targetRow, 1, 1, headers.length).getValues()[0];
    var updatedRow = headers.map(function(key, colIdx) {
      if (key && data[key] !== undefined) {
        return data[key];
      }
      return currentRowValues[colIdx];
    });
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([updatedRow]);

    return jsonResponse({
      success: true,
      action: "update",
      id: "row-" + targetRow,
      rowNumber: targetRow
    });
  } catch (error) {
    return jsonResponse({
      success: false,
      error: error.message || error.toString()
    });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

/**
 * ============================================================================
 * IMPORTACIÓN POR LOTES ("import_batch")
 * ============================================================================
 */
function handleImportBatch_(ss, sheet, payload) {
  var items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    return {
      success: true,
      action: "import_batch",
      backupSheetName: null,
      summary: { created: 0, updated: 0, errors: 0 },
      results: []
    };
  }

  // 1. Copia de seguridad automática antes de escribir (máx 5 backups, hoja de datos en getSheets()[0])
  var backupSheetName = null;
  if (payload.skipBackup !== true) {
    backupSheetName = createBackupBeforeImport_(ss, sheet);
  }

  // 2. Leer hoja completa UNA sola vez en memoria
  var values = sheet.getDataRange().getValues();
  if (!values || values.length === 0) {
    throw new Error("La hoja de cálculo no contiene encabezados.");
  }

  var headers = values[0].map(function(h) { return normalizeHeader(h); });
  var colMap = {};
  for (var c = 0; c < headers.length; c++) {
    if (headers[c] && colMap[headers[c]] === undefined) {
      colMap[headers[c]] = c;
    }
  }

  if (colMap["CLIENTE"] === undefined || colMap["SERIE"] === undefined || colMap["FECHA_INGRESO"] === undefined) {
    throw new Error("La hoja BD_PLANTA debe tener columnas CLIENTE, SERIE y FECHA_INGRESO.");
  }

  // 3. Construir índices en memoria por clave nueva: CLIENTE|SERIE|REMITO_INGRESO y fallback por FECHA_INGRESO
  var remitoIndex = {};              // CLIENTE|SERIE|REMITO_NORM -> [rowNumber, ...]
  var fallbackEmptyRemitoIndex = {}; // CLIENTE|SERIE|FECHA_ISO (solo BD con REMITO vacío) -> [rowNumber, ...]
  var fallbackAnyDateIndex = {};     // CLIENTE|SERIE|FECHA_ISO (todas las filas BD) -> [rowNumber, ...]
  var hasRemitoCol = colMap["REMITO_INGRESO"] !== undefined;

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var rCliente = normalizeKeyPart_(row[colMap["CLIENTE"]]);
    var rSerie = normalizeKeyPart_(row[colMap["SERIE"]]);
    if (!rCliente || !rSerie) continue;

    var rRemito = hasRemitoCol ? normalizeRemitoKey_(row[colMap["REMITO_INGRESO"]]) : "";
    var rFechaIso = normalizeSheetCellDateToIso_(row[colMap["FECHA_INGRESO"]]);
    var rowNum1 = r + 1;

    if (rRemito) {
      pushRowIndex_(remitoIndex, rCliente + "|" + rSerie + "|" + rRemito, rowNum1);
    } else if (rFechaIso) {
      pushRowIndex_(fallbackEmptyRemitoIndex, rCliente + "|" + rSerie + "|" + rFechaIso, rowNum1);
    }

    if (rFechaIso) {
      pushRowIndex_(fallbackAnyDateIndex, rCliente + "|" + rSerie + "|" + rFechaIso, rowNum1);
    }
  }

  var results = [];
  var createdCount = 0;
  var updatedCount = 0;
  var errorCount = 0;

  var updatedRowIdxMap = {}; // 0-based index in values -> true
  var rowsToAppend = [];
  var appendStartRow = values.length + 1;
  var tokenCellsToPrepare = []; // Celdas de fecha que reciben tokens textuales ("BAJA", "SINFECHA", "ATEN.")

  for (var i = 0; i < items.length; i++) {
    var item = items[i] || {};
    var op = String(item.op || "").toLowerCase();
    var itemKeyObj = item.key || {};
    var itemData = item.data || {};

    if (op !== "create" && op !== "update") {
      errorCount++;
      results.push({
        index: i,
        status: "error",
        rowNumber: null,
        code: "OPERACION_INVALIDA",
        message: "Operación no soportada: " + op
      });
      continue;
    }

    var kCliente = normalizeKeyPart_(itemKeyObj.cliente !== undefined ? itemKeyObj.cliente : itemData.CLIENTE);
    var kSerie = normalizeKeyPart_(itemKeyObj.serie !== undefined ? itemKeyObj.serie : itemData.SERIE);
    var kRemito = normalizeRemitoKey_(itemKeyObj.remitoIngreso !== undefined ? itemKeyObj.remitoIngreso : itemData.REMITO_INGRESO);
    var kFechaIso = normalizeClientIsoKey_(itemKeyObj.fechaIngreso !== undefined ? itemKeyObj.fechaIngreso : itemData.FECHA_INGRESO);

    if (!kCliente || !kSerie || (!kRemito && !kFechaIso)) {
      errorCount++;
      results.push({
        index: i,
        status: "error",
        rowNumber: null,
        code: "CLAVE_INCOMPLETA",
        message: "Falta CLIENTE, SERIE o (REMITO_INGRESO / FECHA_INGRESO) en la clave del ítem."
      });
      continue;
    }

    var keyLookup = resolveRowForBatchKey_(
      remitoIndex,
      fallbackEmptyRemitoIndex,
      fallbackAnyDateIndex,
      kCliente,
      kSerie,
      kRemito,
      kFechaIso
    );

    // Validar y convertir todos los campos de itemData antes de mutar
    var sanitizedData = {};
    var validationError = null;
    var dataKeys = Object.keys(itemData);

    for (var dk = 0; dk < dataKeys.length; dk++) {
      var field = dataKeys[dk];
      var rawVal = itemData[field];

      if (SERVER_DATE_FIELDS.indexOf(field) !== -1) {
        var parsedDate = parseServerDateValue_(rawVal, field);
        if (!parsedDate.ok) {
          validationError = parsedDate;
          break;
        }
        sanitizedData[field] = parsedDate.value;
      } else if (field === "PRECIO") {
        if (rawVal === "" || rawVal === null || rawVal === undefined) {
          sanitizedData[field] = "";
        } else if (typeof rawVal === "number" && !isNaN(rawVal)) {
          sanitizedData[field] = rawVal;
        } else {
          var numVal = Number(rawVal);
          sanitizedData[field] = !isNaN(numVal) ? numVal : String(rawVal).trim();
        }
      } else {
        sanitizedData[field] = rawVal === null || rawVal === undefined ? "" : rawVal;
      }
    }

    if (validationError) {
      errorCount++;
      results.push({
        index: i,
        status: "error",
        rowNumber: null,
        code: validationError.code,
        message: validationError.message
      });
      continue;
    }

    if (op === "update") {
      if (keyLookup.status === "ambiguous") {
        errorCount++;
        results.push({
          index: i,
          status: "error",
          rowNumber: null,
          code: "AMBIGUO",
          message: keyLookup.message
        });
        continue;
      }
      if (keyLookup.status !== "found") {
        errorCount++;
        results.push({
          index: i,
          status: "error",
          rowNumber: null,
          code: "REGISTRO_NO_ENCONTRADO",
          message: "No existe registro para " + kCliente + " / " + kSerie + " / " + (kRemito || kFechaIso)
        });
        continue;
      }

      var targetRowNumber = keyLookup.rowNumber;
      var targetRowIdx = targetRowNumber - 1;
      var rowValues = values[targetRowIdx];
      for (var uk = 0; uk < dataKeys.length; uk++) {
        var uField = dataKeys[uk];
        var colIdx = colMap[uField];
        if (colIdx !== undefined) {
          rowValues[colIdx] = sanitizedData[uField];
          if (
            SERVER_DATE_FIELDS.indexOf(uField) !== -1 &&
            typeof sanitizedData[uField] === "string" &&
            SERVER_DATE_TEXT_TOKENS.indexOf(sanitizedData[uField]) !== -1
          ) {
            tokenCellsToPrepare.push({ rowNumber: targetRowNumber, colIdx: colIdx });
          }
        }
      }
      updatedRowIdxMap[targetRowIdx] = true;
      updatedCount++;
      results.push({
        index: i,
        status: "ok",
        rowNumber: targetRowNumber,
        code: "UPDATED",
        message: "Registro actualizado"
      });
    } else {
      // op === "create"
      if (keyLookup.status === "ambiguous") {
        errorCount++;
        results.push({
          index: i,
          status: "error",
          rowNumber: null,
          code: "AMBIGUO",
          message: keyLookup.message
        });
        continue;
      }
      if (keyLookup.status === "found") {
        errorCount++;
        results.push({
          index: i,
          status: "error",
          rowNumber: keyLookup.rowNumber,
          code: "YA_EXISTE",
          message: "Ya existe un registro en la fila " + keyLookup.rowNumber + " para " + kCliente + " / " + kSerie + " / " + (kRemito || kFechaIso)
        });
        continue;
      }

      var newRowArr = [];
      for (var hc = 0; hc < headers.length; hc++) {
        var headerKey = headers[hc];
        if (headerKey && Object.prototype.hasOwnProperty.call(sanitizedData, headerKey)) {
          newRowArr.push(sanitizedData[headerKey]);
        } else {
          newRowArr.push("");
        }
      }

      var assignedRowNumber = appendStartRow + rowsToAppend.length;
      for (var hc2 = 0; hc2 < headers.length; hc2++) {
        var hKey2 = headers[hc2];
        if (
          hKey2 &&
          SERVER_DATE_FIELDS.indexOf(hKey2) !== -1 &&
          typeof sanitizedData[hKey2] === "string" &&
          SERVER_DATE_TEXT_TOKENS.indexOf(sanitizedData[hKey2]) !== -1
        ) {
          tokenCellsToPrepare.push({ rowNumber: assignedRowNumber, colIdx: hc2 });
        }
      }
      rowsToAppend.push(newRowArr);
      if (kRemito) {
        pushRowIndex_(remitoIndex, kCliente + "|" + kSerie + "|" + kRemito, assignedRowNumber);
      } else if (kFechaIso) {
        pushRowIndex_(fallbackEmptyRemitoIndex, kCliente + "|" + kSerie + "|" + kFechaIso, assignedRowNumber);
      }
      if (kFechaIso) {
        pushRowIndex_(fallbackAnyDateIndex, kCliente + "|" + kSerie + "|" + kFechaIso, assignedRowNumber);
      }
      createdCount++;
      results.push({
        index: i,
        status: "ok",
        rowNumber: assignedRowNumber,
        code: "CREATED",
        message: "Registro creado"
      });
    }
  }

  // 3b. Preparar celdas de fecha que reciben tokens válidos ("BAJA", "SINFECHA", "ATEN.")
  // para evitar bloqueos por reglas de validación de fecha en Google Sheets
  for (var tc = 0; tc < tokenCellsToPrepare.length; tc++) {
    try {
      var tokenCell = sheet.getRange(tokenCellsToPrepare[tc].rowNumber, tokenCellsToPrepare[tc].colIdx + 1);
      tokenCell.clearDataValidations();
      tokenCell.setNumberFormat("@");
    } catch (ignoreTokenCellErr) {}
  }

  // 4. Aplicar escrituras por bloque (sin setValue celda a celda)
  var updatedIndices = Object.keys(updatedRowIdxMap)
    .map(function(k) { return Number(k); })
    .sort(function(a, b) { return a - b; });

  if (updatedIndices.length > 0) {
    var blockStart = updatedIndices[0];
    var blockRows = [values[blockStart]];

    for (var u = 1; u < updatedIndices.length; u++) {
      var idx = updatedIndices[u];
      if (idx === updatedIndices[u - 1] + 1) {
        blockRows.push(values[idx]);
      } else {
        sheet.getRange(blockStart + 1, 1, blockRows.length, headers.length).setValues(blockRows);
        blockStart = idx;
        blockRows = [values[idx]];
      }
    }
    sheet.getRange(blockStart + 1, 1, blockRows.length, headers.length).setValues(blockRows);
  }

  if (rowsToAppend.length > 0) {
    sheet.getRange(appendStartRow, 1, rowsToAppend.length, headers.length).setValues(rowsToAppend);
  }

  // 5. Registrar auditoría en pestaña IMPORT_LOG
  appendImportLog_(ss, sheet, payload, {
    created: createdCount,
    updated: updatedCount,
    errors: errorCount,
    total: items.length,
    backupSheetName: backupSheetName
  });

  return {
    success: true,
    action: "import_batch",
    backupSheetName: backupSheetName,
    summary: {
      created: createdCount,
      updated: updatedCount,
      errors: errorCount
    },
    results: results
  };
}

/**
 * Crea copia automática BKP_yyyyMMdd_HHmm, conserva los últimos 5 backups y mantiene BD_PLANTA en getSheets()[0].
 */
function createBackupBeforeImport_(ss, dataSheet) {
  var tz = ss.getSpreadsheetTimeZone();
  var baseName = "BKP_" + Utilities.formatDate(new Date(), tz, "yyyyMMdd_HHmm");
  var backupName = baseName;

  if (ss.getSheetByName(backupName)) {
    backupName = baseName + "_" + Utilities.formatDate(new Date(), tz, "ss");
    var suffix = 2;
    while (ss.getSheetByName(backupName)) {
      backupName = baseName + "_" + suffix;
      suffix++;
    }
  }

  var copy = dataSheet.copyTo(ss);
  copy.setName(backupName);

  // Asegurar que la hoja de datos siempre permanezca en la posición 1 (getSheets()[0])
  if (dataSheet.getIndex() !== 1) {
    ss.setActiveSheet(dataSheet);
    ss.moveActiveSheet(1);
  }

  // Mantener únicamente los 5 backups más recientes
  var allSheets = ss.getSheets();
  var backupSheets = [];
  for (var i = 0; i < allSheets.length; i++) {
    var name = allSheets[i].getName();
    if (/^BKP_\d{8}_\d{4}/.test(name)) {
      backupSheets.push(allSheets[i]);
    }
  }

  backupSheets.sort(function(a, b) {
    var na = a.getName();
    var nb = b.getName();
    return na < nb ? -1 : (na > nb ? 1 : 0);
  });

  while (backupSheets.length > 5) {
    var oldest = backupSheets.shift();
    if (oldest && oldest.getSheetId() !== dataSheet.getSheetId()) {
      ss.deleteSheet(oldest);
    }
  }

  return backupName;
}

/**
 * Registra una fila de auditoría en la pestaña IMPORT_LOG (creándola al final si no existe).
 */
function appendImportLog_(ss, dataSheet, payload, stats) {
  try {
    var logSheet = ss.getSheetByName("IMPORT_LOG");
    if (!logSheet) {
      logSheet = ss.insertSheet("IMPORT_LOG", ss.getSheets().length);
      logSheet.appendRow([
        "TIMESTAMP",
        "USUARIO",
        "CREADOS",
        "ACTUALIZADOS",
        "ERRORES",
        "TOTAL_ITEMS",
        "BACKUP"
      ]);
      if (dataSheet.getIndex() !== 1) {
        ss.setActiveSheet(dataSheet);
        ss.moveActiveSheet(1);
      }
    }

    var userEmail = "";
    try {
      userEmail = Session.getActiveUser().getEmail() || "";
    } catch (ignore) {}
    if (!userEmail && payload && payload.user) {
      userEmail = String(payload.user).trim();
    }
    if (!userEmail) {
      userEmail = "WebApp";
    }

    logSheet.appendRow([
      new Date(),
      userEmail,
      stats.created,
      stats.updated,
      stats.errors,
      stats.total,
      stats.backupSheetName || ""
    ]);
  } catch (ignoreLogErr) {
    // No abortar la sincronización si falla solo el log
  }
}

/**
 * Valida estrictamente un campo de fecha enviado en import_batch:
 * - Vacío -> ""
 * - ISO yyyy-mm-dd -> Date(y, m - 1, d)
 * - Token en SERVER_DATE_TEXT_TOKENS -> string mayúsculas
 * - Cualquier otro texto -> error (nunca llama a new Date(texto))
 */
function parseServerDateValue_(rawVal, fieldName) {
  if (rawVal === null || rawVal === undefined) {
    return { ok: true, value: "" };
  }
  var s = String(rawVal).trim();
  if (s === "") {
    return { ok: true, value: "" };
  }

  var isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    var y = parseInt(isoMatch[1], 10);
    var m = parseInt(isoMatch[2], 10);
    var d = parseInt(isoMatch[3], 10);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      var dt = new Date(y, m - 1, d);
      if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
        return { ok: true, value: dt };
      }
    }
    return {
      ok: false,
      code: "FECHA_INVALIDA",
      message: "Fecha fuera de rango o inexistente en " + fieldName + ": " + s
    };
  }

  var tokenNorm = s.toUpperCase().replace(/\s+/g, " ");
  if (SERVER_DATE_TEXT_TOKENS.indexOf(tokenNorm) !== -1) {
    return { ok: true, value: tokenNorm };
  }

  return {
    ok: false,
    code: "FECHA_INVALIDA",
    message: "Texto no permitido en columna de fecha " + fieldName + ": \"" + s + "\""
  };
}

function normalizeKeyPart_(val) {
  if (val === null || val === undefined) return "";
  var s = String(val).trim().toUpperCase();
  if (!s) return "";
  if (typeof s.normalize === "function") {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return s.replace(/\s+/g, " ").trim();
}

function normalizeRemitoKey_(val) {
  if (val === null || val === undefined) return "";
  var s = String(val).trim();
  if (!s) return "";
  var collapsedUpper = s.toUpperCase().replace(/\s+/g, " ");
  if (
    collapsedUpper === "-" ||
    collapsedUpper === "—" ||
    collapsedUpper === "S/R" ||
    collapsedUpper === "S/N" ||
    collapsedUpper === "SIN REMITO"
  ) {
    return "";
  }
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, "");
  }
  s = s.replace(/\s+/g, "").toUpperCase();
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, "");
  }
  if (/^\d+$/.test(s)) {
    s = s.replace(/^0+(?=\d)/, "");
  }
  return s;
}

function pushRowIndex_(map, key, rowNum) {
  if (!map[key]) {
    map[key] = [];
  }
  map[key].push(rowNum);
}

function resolveRowForBatchKey_(
  remitoIndex,
  fallbackEmptyRemitoIndex,
  fallbackAnyDateIndex,
  kCliente,
  kSerie,
  kRemito,
  kFechaIso
) {
  if (kRemito) {
    var rKey = kCliente + "|" + kSerie + "|" + kRemito;
    var rMatches = remitoIndex[rKey] || [];
    if (rMatches.length > 1) {
      return {
        status: "ambiguous",
        message: "AMBIGUO: múltiples filas en BD_PLANTA para (" + kCliente + ", " + kSerie + ", REMITO " + kRemito + "): filas " + rMatches.join(", ")
      };
    }
    if (rMatches.length === 1) {
      return { status: "found", rowNumber: rMatches[0] };
    }
    if (kFechaIso) {
      var fbKey = kCliente + "|" + kSerie + "|" + kFechaIso;
      var fbMatches = fallbackEmptyRemitoIndex[fbKey] || [];
      if (fbMatches.length > 1) {
        return {
          status: "ambiguous",
          message: "AMBIGUO: múltiples filas sin remito en BD_PLANTA para (" + kCliente + ", " + kSerie + ", FECHA " + kFechaIso + "): filas " + fbMatches.join(", ")
        };
      }
      if (fbMatches.length === 1) {
        return { status: "found", rowNumber: fbMatches[0] };
      }
    }
    return { status: "not_found" };
  }

  if (kFechaIso) {
    var dKey = kCliente + "|" + kSerie + "|" + kFechaIso;
    var dMatches = fallbackAnyDateIndex[dKey] || [];
    if (dMatches.length > 1) {
      return {
        status: "ambiguous",
        message: "AMBIGUO: múltiples filas en BD_PLANTA para fallback (" + kCliente + ", " + kSerie + ", FECHA " + kFechaIso + "): filas " + dMatches.join(", ")
      };
    }
    if (dMatches.length === 1) {
      return { status: "found", rowNumber: dMatches[0] };
    }
  }
  return { status: "not_found" };
}

function pad2_(n) {
  return n < 10 ? "0" + n : String(n);
}

function normalizeClientIsoKey_(val) {
  if (val === null || val === undefined) return "";
  var s = String(val).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? s : "";
}

function normalizeSheetCellDateToIso_(cellVal) {
  if (cellVal === null || cellVal === undefined || cellVal === "") return "";
  if (cellVal instanceof Date && !isNaN(cellVal.getTime())) {
    return cellVal.getFullYear() + "-" + pad2_(cellVal.getMonth() + 1) + "-" + pad2_(cellVal.getDate());
  }
  var s = String(cellVal).trim();
  if (!s) return "";

  var isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return isoMatch[1] + "-" + pad2_(parseInt(isoMatch[2], 10)) + "-" + pad2_(parseInt(isoMatch[3], 10));
  }

  var slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch) {
    var s1 = slashMatch[1];
    var s2 = slashMatch[2];
    var p1 = parseInt(s1, 10);
    var p2 = parseInt(s2, 10);
    var yRaw = parseInt(slashMatch[3], 10);
    var y = yRaw < 100 ? 2000 + yRaw : yRaw;
    var day;
    var month;
    if (p1 > 12) {
      day = p1;
      month = p2;
    } else if (p2 > 12) {
      month = p1;
      day = p2;
    } else if (s1.length === 2 && s2.length === 2) {
      day = p1;
      month = p2;
    } else {
      month = p1;
      day = p2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return y + "-" + pad2_(month) + "-" + pad2_(day);
    }
  }

  return "";
}

function findTargetRow(values, headers, payload, data) {
  var rowNum = Number(payload.rowNumber);
  var serieIdx = headers.indexOf("SERIE");
  var clienteIdx = headers.indexOf("CLIENTE");
  var targetSerie = String(payload.serie || data.SERIE || "").trim().toUpperCase();

  // Verificar primero la fila directa si coincide la serie (o si no tenía serie)
  if (rowNum >= 2 && rowNum <= values.length) {
    if (!targetSerie || serieIdx === -1) return rowNum;
    var rowSerie = String(values[rowNum - 1][serieIdx] || "").trim().toUpperCase();
    if (rowSerie === targetSerie || !rowSerie) return rowNum;
  }

  // Búsqueda de respaldo por SERIE (+ CLIENTE)
  if (targetSerie && serieIdx !== -1) {
    var targetCliente = String(payload.cliente || data.CLIENTE || "").trim().toUpperCase();
    for (var i = values.length - 1; i >= 1; i--) {
      var s = String(values[i][serieIdx] || "").trim().toUpperCase();
      if (s === targetSerie) {
        if (!targetCliente || clienteIdx === -1) return i + 1;
        var c = String(values[i][clienteIdx] || "").trim().toUpperCase();
        if (c === targetCliente) return i + 1;
      }
    }
  }

  return rowNum >= 2 && rowNum <= values.length ? rowNum : null;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Lectura de hoja completa en JSON para doGet (mantiene formato M/D/YYYY existente)
 */
function getOtrDataJson() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = getDataSheet_(ss);
  var values = sheet.getDataRange().getValues();

  if (!values || values.length <= 1) {
    return { success: true, count: 0, data: [], timestamp: new Date().toISOString() };
  }

  var rawHeaders = values[0];
  var headers = rawHeaders.map(function(h) {
    return normalizeHeader(h);
  });

  var records = [];

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var hasContent = row.some(function(c) { return c !== "" && c !== null && c !== undefined; });
    if (!hasContent) continue;

    var record = { id: "row-" + (i + 1) };
    for (var j = 0; j < headers.length; j++) {
      var key = headers[j];
      if (!key) continue;
      var cellVal = row[j];
      if (cellVal instanceof Date) {
        var m = cellVal.getMonth() + 1;
        var d = cellVal.getDate();
        var y = cellVal.getFullYear();
        record[key] = m + "/" + d + "/" + y;
      } else {
        record[key] = cellVal !== null && cellVal !== undefined ? String(cellVal).trim() : "";
      }
    }
    records.push(record);
  }

  return {
    success: true,
    sheetName: sheet.getName(),
    count: records.length,
    data: records,
    timestamp: new Date().toISOString()
  };
}

/**
 * Normaliza encabezados de BD_PLANTA de forma consistente entre lectura y escritura.
 */
function normalizeHeader(header) {
  if (!header) return "";
  var str = String(header).trim().toUpperCase();
  if (typeof str.normalize === "function") {
    str = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  // 1. Enlaces digitales primero
  if (str.indexOf("LINK") !== -1 || str.indexOf("URL") !== -1 || str.indexOf("ENLACE") !== -1) {
    if (str.indexOf("FAC") !== -1) return "LINK_FACTURA";
    if (str.indexOf("OC") !== -1 || str.indexOf("COMPRA") !== -1 || str.indexOf("ORDEN") !== -1) return "LINK_OC";
    if (str.indexOf("COT") !== -1) return "LINK_COTIZACION";
    if (str.indexOf("REM") !== -1 || str.indexOf("SALIDA") !== -1 || str.indexOf("ENTREGA") !== -1) return "LINK_REMITO";
  }

  // 2. Columnas operativas estándar
  if (str.indexOf("CLIENTE") !== -1) return "CLIENTE";
  if (str.indexOf("ENVIO") !== -1) return "ENVIO";
  if (str.indexOf("FECHA") !== -1 && str.indexOf("INGRESO") !== -1) return "FECHA_INGRESO";
  if (str.indexOf("REMITO") !== -1 && str.indexOf("INGRESO") !== -1) return "REMITO_INGRESO";
  if (str.indexOf("MARCA") !== -1) return "MARCA";
  if (str.indexOf("MEDIDA") !== -1) return "MEDIDA";
  if (str.indexOf("SERIE") !== -1) return "SERIE";
  if (str.indexOf("SOLPED") !== -1) return "SOLPED";
  if (str.indexOf("RECAUCHAJE") !== -1) return "DISENIO_RECAUCHAJE";
  if (str.indexOf("NEUMATICO") !== -1) return "DISENIO_NEUMATICO";
  if (str.indexOf("TIPO") !== -1) return "TIPO";
  if (str.indexOf("LOTE") !== -1) return "CANT_LOTE";
  if (str.indexOf("INTERNO") !== -1 || str.indexOf("HOJA DE RUTA") !== -1) return "NRO_INTERNO";
  if (str.indexOf("COTIZACION") !== -1) return "N_COTIZACION";
  if (str === "FIT" || str === "F.I.T." || str.indexOf("INICIO") !== -1 || str.indexOf("F.I.T") !== -1) return "FIT";
  if (str.indexOf("TRABAJO") !== -1) return "TRABAJO_A_REALIZAR";
  if (str.indexOf("ESTADO") !== -1) return "ESTADO";
  if (str.indexOf("COMPROMETIDA") !== -1) return "FECHA_COMPROMETIDA";
  if (str.indexOf("TT") !== -1) return "FECHA_TT";
  if (str.indexOf("CONTROL") !== -1) return "CONTROL_ENTREGA";
  if (str.indexOf("REMITO") !== -1 && (str.indexOf("SALIDA") !== -1 || str.indexOf("ENTREGA") !== -1)) return "REMITO_SALIDA";
  if (str.indexOf("RETIRO") !== -1) return "FECHA_RETIRO";
  if (str.indexOf("PRECIO") !== -1) return "PRECIO";
  if (/\bO\.?\s*C\.?\b/.test(str) || str.indexOf("ORDEN DE COMPRA") !== -1 || str.indexOf("O.C") !== -1) return "OC";
  if (str.indexOf("FECHA") !== -1 && str.indexOf("FACTURA") !== -1) return "FECHA_FACTURA";
  if (str.indexOf("FACTURA") !== -1) return "FACTURA";
  if (str.indexOf("HES") !== -1) return "HESS";

  return str.replace(/[^A-Z0-9_]/g, "_");
}

/*
 * YouTube 播放請求地區
 *
 * 只修改 player / get_watch 請求入面 context.client.gl，
 * 出口 IP 不變，亦唔會影響去廣告。揀 original（或者無效地區）就原樣放行。
 * 任何解析失敗都會原樣放行，唔會阻住播放。
 */

(function () {
  var REGIONS = ["CN", "HK", "TW", "US", "JP", "KR", "SG", "GB", "DE", "RU"];

  function parseArguments() {
    if (typeof $argument === "string") {
      try {
        return JSON.parse($argument || "{}");
      } catch (e) {
        return {};
      }
    }
    return $argument && typeof $argument === "object" ? $argument : {};
  }

  var args = parseArguments();
  var region = String(args.playbackRegion || "original").trim().toUpperCase();
  var logEnabled = args.enableLog === true || args.enableLog === "true";

  function log(message) {
    if (logEnabled && typeof console !== "undefined") {
      console.log("[YouTube 播放請求地區] " + message);
    }
  }

  if (REGIONS.indexOf(region) < 0) {
    $done({});
    return;
  }

  var url = String(($request && $request.url) || "");
  var match = /\/youtubei\/v1\/(player|get_watch)(?:\?[^#]*)?$/i.exec(url);
  if (!match || !$request || $request.body == null) {
    $done({});
    return;
  }
  var endpoint = match[1].toLowerCase();

  function cleanHeaders(headers) {
    var result = {};
    Object.keys(headers || {}).forEach(function (name) {
      var lower = name.toLowerCase();
      if (lower !== "content-length" && lower !== "content-encoding") {
        result[name] = headers[name];
      }
    });
    return result;
  }

  /* ---------- JSON 請求 ---------- */

  function setJsonRegion(context) {
    if (!context || typeof context !== "object" || Array.isArray(context)) return false;
    if (!context.client || typeof context.client !== "object" || Array.isArray(context.client)) return false;
    if (context.client.gl === region) return false;
    context.client.gl = region;
    return true;
  }

  function handleJson(text) {
    var data = JSON.parse(text);
    var changed = false;
    if (endpoint === "get_watch") {
      changed = setJsonRegion(data.context) || changed;
      if (data.playerRequest) changed = setJsonRegion(data.playerRequest.context) || changed;
    } else {
      changed = setJsonRegion(data.context) || changed;
    }
    return changed ? JSON.stringify(data) : null;
  }

  /* ---------- Protobuf 請求 ----------
   * player:    field 1 -> field 1 -> field 2 = gl
   * get_watch: field 1 -> field 1 -> field 2 = gl
   *            field 2（playerRequest）-> field 1 -> field 1 -> field 2 = gl
   */

  function readVarint(bytes, state) {
    var value = 0;
    var scale = 1;
    for (var i = 0; i < 10; i++) {
      if (state.pos >= bytes.length) throw new Error("truncated varint");
      var byte = bytes[state.pos++];
      value += (byte & 127) * scale;
      if (!(byte & 128)) {
        if (!Number.isSafeInteger(value)) throw new Error("unsafe varint");
        return value;
      }
      scale *= 128;
    }
    throw new Error("invalid varint");
  }

  function writeVarint(value) {
    var bytes = [];
    do {
      bytes.push((value % 128) | (value > 127 ? 128 : 0));
      value = Math.floor(value / 128);
    } while (value);
    return new Uint8Array(bytes);
  }

  function parseFields(bytes) {
    var fields = [];
    var state = { pos: 0 };
    while (state.pos < bytes.length) {
      var start = state.pos;
      var tag = readVarint(bytes, state);
      var no = Math.floor(tag / 8);
      var wire = tag % 8;
      if (!no) throw new Error("invalid field");
      var dataStart;
      if (wire === 0) {
        readVarint(bytes, state);
        dataStart = state.pos;
      } else if (wire === 1) {
        state.pos += 8;
        dataStart = state.pos;
      } else if (wire === 5) {
        state.pos += 4;
        dataStart = state.pos;
      } else if (wire === 2) {
        var length = readVarint(bytes, state);
        if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - state.pos) {
          throw new Error("truncated field");
        }
        dataStart = state.pos;
        state.pos += length;
      } else {
        throw new Error("unsupported wire type");
      }
      if (state.pos > bytes.length) throw new Error("truncated field");
      fields.push({
        no: no,
        wire: wire,
        start: start,
        end: state.pos,
        dataStart: dataStart,
        dataEnd: state.pos,
      });
    }
    return fields;
  }

  function concat(chunks) {
    var total = chunks.reduce(function (sum, chunk) { return sum + chunk.length; }, 0);
    var result = new Uint8Array(total);
    var offset = 0;
    chunks.forEach(function (chunk) {
      result.set(chunk, offset);
      offset += chunk.length;
    });
    return result;
  }

  function bytesField(no, data) {
    return concat([writeVarint(no * 8 + 2), writeVarint(data.length), data]);
  }

  // 最入層：field 2 就係 gl，冇就補上。
  function setClientRegion(bytes) {
    var fields = parseFields(bytes);
    var chunks = [];
    var seen = false;
    var changed = false;
    var regionBytes = new Uint8Array([region.charCodeAt(0), region.charCodeAt(1)]);
    fields.forEach(function (field) {
      if (field.no === 2) {
        if (seen || field.wire !== 2) throw new Error("region schema mismatch");
        seen = true;
        var current = bytes.subarray(field.dataStart, field.dataEnd);
        if (current.length === 2 && current[0] === regionBytes[0] && current[1] === regionBytes[1]) {
          chunks.push(bytes.subarray(field.start, field.end));
        } else {
          chunks.push(bytesField(2, regionBytes));
          changed = true;
        }
      } else {
        chunks.push(bytes.subarray(field.start, field.end));
      }
    });
    if (!seen) {
      chunks.push(bytesField(2, regionBytes));
      changed = true;
    }
    return { body: changed ? concat(chunks) : bytes, changed: changed };
  }

  // 中層：field 1 入面先係 client。
  function setContextRegion(bytes) {
    var fields = parseFields(bytes);
    var chunks = [];
    var seen = false;
    var changed = false;
    fields.forEach(function (field) {
      if (field.no === 1 && field.wire === 2 && !seen) {
        seen = true;
        var inner = setClientRegion(bytes.subarray(field.dataStart, field.dataEnd));
        if (inner.changed) {
          chunks.push(bytesField(1, inner.body));
          changed = true;
        } else {
          chunks.push(bytes.subarray(field.start, field.end));
        }
      } else {
        chunks.push(bytes.subarray(field.start, field.end));
      }
    });
    return { body: changed ? concat(chunks) : bytes, changed: changed };
  }

  function handleProtobuf(bytes) {
    var fields = parseFields(bytes);
    var chunks = [];
    var changed = false;
    fields.forEach(function (field) {
      var inner = null;
      if (field.wire === 2 && field.no === 1) {
        inner = setContextRegion(bytes.subarray(field.dataStart, field.dataEnd));
      } else if (endpoint === "get_watch" && field.wire === 2 && field.no === 2) {
        // playerRequest 本身就係一個 player 請求結構，再入一層。
        var sub = parseFields(bytes.subarray(field.dataStart, field.dataEnd));
        var subChunks = [];
        var subChanged = false;
        sub.forEach(function (subField) {
          if (subField.wire === 2 && subField.no === 1) {
            var result = setContextRegion(
              bytes.subarray(field.dataStart + subField.dataStart, field.dataStart + subField.dataEnd)
            );
            if (result.changed) {
              subChunks.push(bytesField(1, result.body));
              subChanged = true;
              return;
            }
          }
          subChunks.push(
            bytes.subarray(field.dataStart + subField.start, field.dataStart + subField.end)
          );
        });
        inner = {
          body: subChanged ? concat(subChunks) : bytes.subarray(field.dataStart, field.dataEnd),
          changed: subChanged,
        };
      }
      if (inner && inner.changed) {
        chunks.push(bytesField(field.no, inner.body));
        changed = true;
      } else {
        chunks.push(bytes.subarray(field.start, field.end));
      }
    });
    return changed ? concat(chunks) : null;
  }

  /* ---------- 主流程 ---------- */

  try {
    var body = $request.body;
    var headers = $request.headers || {};
    var contentType = String(headers["Content-Type"] || headers["content-type"] || "").toLowerCase();

    if (typeof body === "string" && (contentType.indexOf("json") >= 0 || /^\s*[\[{]/.test(body))) {
      var jsonBody = handleJson(body);
      if (jsonBody != null) {
        log(endpoint + " gl -> " + region);
        $done({ headers: cleanHeaders(headers), body: jsonBody });
        return;
      }
      $done({});
      return;
    }

    var bytes = null;
    if (body instanceof Uint8Array) bytes = body;
    else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body);
    else if (ArrayBuffer.isView(body)) bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);

    if (!bytes || !bytes.length || bytes.length > 2097152) {
      $done({});
      return;
    }

    var protobufBody = handleProtobuf(bytes);
    if (protobufBody) {
      log(endpoint + " gl -> " + region);
      $done({ headers: cleanHeaders(headers), body: protobufBody });
      return;
    }
    $done({});
  } catch (e) {
    log("原樣放行：" + (e && e.message ? e.message : e));
    $done({});
  }
})();

/* Egern env_schema toggles: merge env vars (if exposed) into $argument, env wins. */
(function () {
  try {
    var __env = (typeof $env !== "undefined" && $env) ||
      (typeof Egern !== "undefined" && Egern && Egern.env) ||
      (typeof ctx !== "undefined" && ctx && ctx.env) || null;
    if (!__env || typeof __env !== "object") return;
    var __arg = {};
    try { __arg = JSON.parse(typeof $argument === "string" ? $argument : "{}") || {}; } catch (e) { __arg = {}; }
    ["autoHd","blockAi","blockGames","blockShorts","blockStore","blockUpload","blockVerticalLive","jumpAhead","onTheGo","homeFeedPatch","captionLang","captionAutoShow","lyricLang","enableLog"].forEach(function (k) {
      if (__env[k] !== undefined && __env[k] !== "") {
        __arg[k] = __env[k] === "true" ? true : __env[k] === "false" ? false : __env[k];
      }
    });
    $argument = JSON.stringify(__arg);
  } catch (e) {}
})();

/* YouTube timedtext XML subtitle translator: Cantonese (yue) via Google
 * Translate, every other language via DeepL oneshot (no API key), with
 * Google as fallback when DeepL fails.
 * Stash response script.
 *
 * Uses the same response strategy that the device diagnostics proved safe:
 * keep the original srv3 XML structure, replace text nodes in place, return a
 * string body, and remove the stale Content-Length/Content-Encoding headers.
 * Translations are cached per source line; a bounded response budget fills
 * the remaining lines on later caption loads.
 */
(function () {
  var TAG = "[YTGT-X-3f7a]";
  var realDone = $done;
  var realConsole = console;
  var finished = false;

  function done(value) {
    if (finished) return;
    finished = true;
    realDone(value === undefined ? {} : value);
  }

  function log(message) {
    try { var a = parseArgument(); var v = a && a.enableLog; if (!(v === true || v === "true" || v === 1 || v === "1")) return; realConsole.log(TAG + " " + message); } catch (error) {}
  }

  function safe(value) {
    return String(value == null ? "" : value).replace(/[^A-Za-z0-9_.\/;=+,-]/g, "_").slice(0, 100);
  }

  function parseArgument() {
    try {
      if (typeof $argument === "string") {
        try { return JSON.parse($argument); }
        catch (jsonError) { return { captionLang: $argument }; }
      }
      return $argument || {};
    } catch (error) {
      return {};
    }
  }

  function normalizeLanguage(value) {
    var text = String(value == null ? "" : value).trim();
    var map = {
      "关闭翻译": "off", "关闭": "off", "off": "off",
      "简体中文": "zh-Hans", "简中": "zh-Hans", "zh-Hans": "zh-Hans", "zh-CN": "zh-Hans",
      "繁體中文": "zh-Hant", "繁体中文": "zh-Hant", "繁中": "zh-Hant", "zh-Hant": "zh-Hant", "zh-TW": "zh-Hant",
      "英语": "en", "英文": "en", "en": "en",
      "日语": "ja", "日文": "ja", "ja": "ja",
      "韩语": "ko", "韩文": "ko", "ko": "ko",
      "粵語": "yue", "粤语": "yue", "廣東話": "yue", "广东话": "yue", "yue": "yue"
    };
    return map[text] || text || "off";
  }

  function targetCode(language) {
    if (language === "zh-Hans") return "zh-CN";
    if (language === "zh-Hant") return "zh-TW";
    return language || "zh-CN";
  }

  // Some script runtimes (JavaScriptCore-based) may not provide
  // TextEncoder/TextDecoder; fall back to manual UTF-8 handling.
  var encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : {
    encode: function (text) {
      var utf8 = unescape(encodeURIComponent(String(text)));
      var bytes = new Uint8Array(utf8.length);
      for (var i = 0; i < utf8.length; i++) bytes[i] = utf8.charCodeAt(i);
      return bytes;
    }
  };
  var decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: false }) : {
    decode: function (bytes) {
      var binary = "";
      for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      try { return decodeURIComponent(escape(binary)); }
      catch (error) { return binary; }
    }
  };

  function textOf(value) {
    if (typeof value === "string") return value;
    if (!value) return null;
    try {
      if (value instanceof Uint8Array) return decoder.decode(value);
      if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value)) {
        return decoder.decode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      }
      if (typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) {
        return decoder.decode(new Uint8Array(value));
      }
    } catch (error) {}
    return null;
  }

  function header(headers, name) {
    if (!headers) return "";
    var lower = String(name).toLowerCase();
    for (var key in headers) {
      if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
      if (String(key).toLowerCase() === lower) {
        return String(headers[key] == null ? "" : headers[key]);
      }
    }
    return "";
  }

  function cleanHeaders() {
    var headers = ($response && $response.headers) || {};
    var out = {};
    for (var key in headers) {
      if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
      var lower = String(key).toLowerCase();
      if (
        lower === "content-length" ||
        lower === "content-encoding" ||
        lower === "transfer-encoding" ||
        lower === "connection" ||
        lower === "content-md5" ||
        lower === "digest" ||
        lower === "etag"
      ) continue;
      var value = headers[key];
      if (value === undefined || value === null) continue;
      out[key] = String(value);
    }
    return out;
  }

  function xmlDecode(text) {
    return String(text)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (all, hex) {
        try { return String.fromCodePoint(parseInt(hex, 16)); } catch (error) { return all; }
      })
      .replace(/&#(\d+);/g, function (all, decimal) {
        try { return String.fromCodePoint(parseInt(decimal, 10)); } catch (error) { return all; }
      })
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&");
  }

  function xmlEscape(text) {
    return String(text)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function looksLikeXmlText(text) {
    var value = String(text).replace(/^\s+|\s+$/g, "");
    if (!value) return false;
    if (/^[\d\s.,:;!?-]+$/.test(value)) return false;
    if (!/[^\s\d]/.test(value)) return false;
    return true;
  }

  function postForm(url, headers, body, timeoutSeconds) {
    var httpClient = typeof $httpClient === "undefined" ? null : $httpClient;
    return new Promise(function (resolve) {
      if (!httpClient || typeof httpClient.post !== "function") return resolve({ ok: false, reason: "no-http" });
      var settled = false;
      var timer = 0;
      if (typeof setTimeout === "function") {
        timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          resolve({ ok: false, reason: "timeout" });
        }, (timeoutSeconds + 2) * 1000);
      }
      try {
        // Loon $httpClient timeout is in milliseconds; Egern/Stash use seconds.
        // On Loon, do not pass PROXY as a node name: the plugin rule for the
        // translate domains exposes the policy-group picker, and the request
        // follows the group chosen there.
        var isLoon = typeof $loon === "string";
        var translateNode = (typeof globalThis !== "undefined" && globalThis.__ytTranslateNode) ? globalThis.__ytTranslateNode : "PROXY";
        var requestOptions = {
          url: url,
          headers: headers,
          body: body,
          timeout: isLoon ? timeoutSeconds * 1000 : timeoutSeconds
        };
        if (isLoon) if (translateNode && translateNode !== "DIRECT" && translateNode !== "PROXY") requestOptions.node = translateNode;
        httpClient.post(requestOptions, function (error, httpResponse, data) {
          if (settled) return;
          settled = true;
          if (timer && typeof clearTimeout === "function") clearTimeout(timer);
          var code = httpResponse ? Number(httpResponse.status || httpResponse.statusCode || 200) : 200;
          if (error) return resolve({ ok: false, reason: "error", status: code });
          if (code < 200 || code >= 300) return resolve({ ok: false, reason: "status", status: code });
          var text = null;
          if (typeof data === "string") text = data;
          else if (data && typeof data === "object" && data.body !== undefined) text = textOf(data.body);
          else if (data && typeof data === "object") {
            try { text = JSON.stringify(data); } catch (jsonError) { text = null; }
          }
          if (!text) return resolve({ ok: false, reason: "empty", status: code });
          resolve({ ok: true, status: code, text: text });
        });
      } catch (error) {
        if (settled) return;
        settled = true;
        if (timer && typeof clearTimeout === "function") clearTimeout(timer);
        resolve({ ok: false, reason: "exception" });
      }
    });
  }

  function parseGoogle(text, lines) {
    var data;
    try { data = JSON.parse(text); } catch (error) { return null; }
    if (typeof data === "string") data = [data];
    if (!Array.isArray(data) || data.length !== lines.length) return null;
    var out = [];
    for (var i = 0; i < data.length; i++) {
      var item = data[i];
      var value = "";
      if (typeof item === "string") value = item;
      else if (Array.isArray(item) && typeof item[0] === "string") value = item[0];
      value = String(value).replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
      if (!value && lines[i].replace(/^\s+|\s+$/g, "")) return null;
      out.push(value);
    }
    return out;
  }

  function requestGoogle(lines, config, stats) {
    var body = lines.map(function (line) { return "q=" + encodeURIComponent(line); }).join("&");
    var url = config.endpoint + "?client=gtx&sl=auto&tl=" + encodeURIComponent(config.targetCode);
    return postForm(url, config.headers, body, config.timeout).then(function (result) {
      if (!result.ok) {
        stats.fail++;
        stats.lastStatus = result.status || result.reason;
        return null;
      }
      var parsed = parseGoogle(result.text, lines);
      if (!parsed) {
        stats.bad++;
        return null;
      }
      stats.ok++;
      return parsed;
    });
  }

  function deeplTarget(language) {
    var map = { "zh-Hans": "zh-Hans", "zh-Hant": "zh-Hant", "en": "en", "ja": "ja", "ko": "ko" };
    return map[language] || language;
  }

  function requestDeepL(lines, config, stats) {
    var payload = {
      text: lines,
      target_lang: deeplTarget(config.target),
      source_lang: "auto",
      usage_type: "Translate",
      app_information: {
        os: "Chrome",
        os_version: "120",
        app_version: "1.0",
        app_build: "1",
        instance_id: "123e4567-e89b-42d3-a456-426614174000"
      }
    };
    return postForm(
      "https://oneshot-free.www.deepl.com/v1/translate",
      {
        "Content-Type": "application/json",
        "Authorization": "None",
        "Origin": "chrome-extension://cofdbpoegempjloogbagkncekinflcnj",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
      },
      JSON.stringify(payload),
      config.timeout
    ).then(function (result) {
      if (!result.ok) {
        stats.fail++;
        stats.lastStatus = result.status || result.reason;
        return null;
      }
      var data;
      try { data = JSON.parse(result.text); } catch (error) { stats.bad++; return null; }
      var translations = data && data.translations;
      if (!Array.isArray(translations) || translations.length !== lines.length) { stats.bad++; return null; }
      var out = [];
      for (var i = 0; i < translations.length; i++) {
        var value = translations[i] && typeof translations[i].text === "string" ? translations[i].text : "";
        value = value.replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
        if (!value && lines[i].replace(/^\s+|\s+$/g, "")) { stats.bad++; return null; }
        out.push(value);
      }
      stats.ok++;
      return out;
    });
  }

  async function mapLimit(items, limit, worker) {
    var results = new Array(items.length);
    var next = 0;
    async function runner() {
      while (true) {
        var index = next++;
        if (index >= items.length) return;
        results[index] = await worker(items[index], index);
      }
    }
    var runners = [];
    var count = Math.min(limit, items.length);
    for (var i = 0; i < count; i++) runners.push(runner());
    await Promise.all(runners);
    return results;
  }

  async function translateMisses(lines, config, stats) {
    if (!lines.length) return [];
    var batches = [];
    for (var i = 0; i < lines.length; i += config.batchSize) {
      batches.push({ offset: i, lines: lines.slice(i, i + config.batchSize) });
    }
    var results = await mapLimit(batches, config.concurrency, async function (batch) {
      if (Date.now() > config.deadline) {
        stats.skipped++;
        return null;
      }
      if (config.provider === "deepl") {
        var viaDeepL = await requestDeepL(batch.lines, config, stats);
        if (viaDeepL) return viaDeepL;
        if (Date.now() > config.deadline) return null;
      }
      return await requestGoogle(batch.lines, config, stats);
    });
    var output = new Array(lines.length);
    for (var j = 0; j < batches.length; j++) {
      var batch = batches[j];
      var translated = results[j];
      if (!translated || translated.length !== batch.lines.length) continue;
      for (var k = 0; k < batch.lines.length; k++) {
        if (typeof translated[k] === "string" && translated[k].replace(/^\s+|\s+$/g, "")) {
          output[batch.offset + k] = translated[k];
        }
      }
    }
    return output;
  }

  var CACHE_PREFIX = "YouTube.Stash.translate.xml.v3.";
  var CACHE_MAX = 3000;

  function loadCache(key) {
    if (typeof $persistentStore === "undefined" || !$persistentStore) return {};
    try {
      var raw = $persistentStore.read(key);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function saveCache(key, cache) {
    if (typeof $persistentStore === "undefined" || !$persistentStore) return;
    try {
      var keys = Object.keys(cache);
      if (keys.length > CACHE_MAX) {
        for (var i = 0; i < keys.length - CACHE_MAX; i++) delete cache[keys[i]];
      }
      $persistentStore.write(JSON.stringify(cache), key);
    } catch (error) {}
  }

  function cleanCaption(probe) {
    var cleaned = String(probe || "")
      .replace(/[\[\(（【]\s*(music|音樂|音乐)\s*[\]\)）】]/gi, "")
      .replace(/[♪♫]+/g, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^\s+|\s+$/g, "");
    var sentences = cleaned.match(/[^。！？.!?]+[。！？.!?]?/g) || [];
    sentences = sentences.map(function (x) { return x.trim(); }).filter(Boolean);
    if (sentences.length > 1 && cleaned.length > 18) {
      cleaned = sentences[sentences.length - 1];
    }
    return cleaned;
  }

  async function translateXml(body, config, stats, cache) {
    // srv3 auto-captions split one line into many <s> word fragments.
    // Translate the whole <p> line at once, never fragment by fragment,
    // otherwise the result is garbled mixed-language pieces.
    var blocks = [];
    var pPattern = /<p(\s[^>]*)?>([\s\S]*?)<\/p>/g;
    var pm;
    while ((pm = pPattern.exec(body))) {
      var inner = pm[2];
      var text = xmlDecode(inner.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, ""));
      text = text.replace(/\s+/g, " ").trim();
      blocks.push({ full: pm[0], attrs: pm[1] || "", inner: inner, text: text });
    }
    if (!blocks.length) return { body: body, lines: 0, translated: 0, cacheHits: 0, misses: 0 };
    var texts = blocks.map(function (b) { return b.text; }).filter(function (x) { return looksLikeXmlText(x); });
    if (!texts.length) return { body: body, lines: 0, translated: 0, cacheHits: 0, misses: 0 };
    var mapped = {};
    var missTexts = [];
    var seen = {};
    texts.forEach(function (text) {
      if (seen[text]) return;
      seen[text] = true;
      var cached = Object.prototype.hasOwnProperty.call(cache, text) ? cache[text] : undefined;
      if (typeof cached === "string" && cached) { mapped[text] = cached; stats.cacheHits++; }
      else missTexts.push(text);
    });
    stats.misses = missTexts.length;
    if (missTexts.length) {
      var translated = await translateMisses(missTexts, config, stats);
      missTexts.forEach(function (text, j) {
        if (translated[j]) { mapped[text] = translated[j]; cache[text] = translated[j]; }
      });
      saveCache(config.cacheKey, cache);
    }
    var changed = 0;
    var index = 0;
    var output = body.replace(/<p(\s[^>]*)?>([\s\S]*?)<\/p>/g, function (all, attrs, inner) {
      var block = blocks[index++];
      if (!block || !looksLikeXmlText(block.text)) return all;
      var replacement = mapped[block.text];
      var cleaned = cleanCaption(replacement || block.text);
      if (!cleaned) return "<p" + (attrs || "") + "></p>";
      if (cleaned === block.text) return all;
      changed++;
      return "<p" + (attrs || "") + ">" + xmlEscape(cleaned) + "</p>";
    });
    return { body: output, lines: texts.length, translated: changed, cacheHits: stats.cacheHits, misses: missTexts.length };
  }

  (async function main() {
    var started = Date.now();
    var stats = { ok: 0, fail: 0, bad: 0, skipped: 0, lastStatus: "", cacheHits: 0, misses: 0 };
    var options = parseArgument();
    // Default to traditional Chinese if the plugin argument did not arrive.
    var target = normalizeLanguage(options.captionLang || "zh-Hant");
    try { globalThis.__ytTranslateNode = options.translateNode || "PROXY"; } catch (e) {}
    var response = typeof $response === "undefined" ? {} : ($response || {});
    var originalBody = response.body;
    var body = textOf(originalBody);
    var contentType = header(response.headers || {}, "content-type");
    var contentEncoding = header(response.headers || {}, "content-encoding");
    var originalLength = body ? encoder.encode(body).length : -1;

    if (target === "off" || !body || !body.replace(/^\s+|\s+$/g, "")) {
      log("script=timedtext target=" + target + " result=pass reason=" + (target === "off" ? "off" : "empty") + " bodyLen=" + originalLength + "|done");
      return done({});
    }

    var config = {
      endpoint: "https://translate.googleapis.com/translate_a/t",
      target: target,
      provider: target === "yue" ? "google" : "deepl",
      targetCode: targetCode(target),
      batchSize: target === "yue" ? 80 : 20,
      concurrency: 3,
      timeout: 8,
      deadline: started + 18000,
      cacheKey: CACHE_PREFIX + target,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "Mozilla/5.0"
      }
    };

    try {
      var cache = loadCache(config.cacheKey);
      var result = await translateXml(body, config, stats, cache);
      if (!result || !result.translated || !result.body || result.body === body) {
        log(
          "script=timedtext target=" + target + " result=pass reason=nochange" +
          " lines=" + (result ? result.lines : 0) +
          " translated=" + (result ? result.translated : 0) +
          " cache_hit=" + stats.cacheHits + " cache_miss=" + stats.misses +
          " gt_ok=" + stats.ok + " gt_fail=" + stats.fail + " gt_bad=" + stats.bad +
          " gt_skip=" + stats.skipped + " gt_status=" + safe(stats.lastStatus) +
          " bodyLen=" + originalLength + "|done"
        );
        return done({});
      }
      var outputBytes = encoder.encode(result.body);
      log(
        "script=timedtext target=" + target + " result=ok format=xml" +
        " lines=" + result.lines + " translated=" + result.translated +
        " cache_hit=" + stats.cacheHits + " cache_miss=" + stats.misses +
        " gt_ok=" + stats.ok + " gt_fail=" + stats.fail + " gt_bad=" + stats.bad +
        " gt_skip=" + stats.skipped + " gt_status=" + safe(stats.lastStatus) +
        " bodyLen=" + originalLength + " outLen=" + outputBytes.length +
        " cl=removed ct=" + safe(contentType) + " ce=" + safe(contentEncoding) +
        " ms=" + (Date.now() - started) + "|done"
      );
      done({ body: result.body, headers: cleanHeaders() });
    } catch (error) {
      log("script=timedtext target=" + target + " result=pass reason=error detail=" + safe(error && error.message ? error.message : error) + "|done");
      done({});
    }
  })();
})();

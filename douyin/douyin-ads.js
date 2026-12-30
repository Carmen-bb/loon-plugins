// 抖音去廣告：過濾 feed 入面標記為廣告嘅項目，失敗就原樣放行
(function () {
  try {
    var body = $response.body;
    if (!body) return $done({});
    var obj = JSON.parse(body);
    var changed = false;
    function isAd(item) {
      if (!item || typeof item !== "object") return false;
      if (item.is_ads === true || item.is_ad === true) return true;
      var aweme = item.aweme || item;
      if (aweme && (aweme.is_ads === true || aweme.is_ad === true)) return true;
      if (aweme && aweme.raw_ad_data) return true;
      if (item.ad_info || item.ad_data) return true;
      return false;
    }
    ["aweme_list", "feed_list", "data", "list"].forEach(function (key) {
      if (Array.isArray(obj[key])) {
        var before = obj[key].length;
        obj[key] = obj[key].filter(function (item) { return !isAd(item); });
        if (obj[key].length !== before) changed = true;
      }
    });
    if (!changed) return $done({});
    $done({ body: JSON.stringify(obj) });
  } catch (e) {
    $done({});
  }
})();

// Pornhub 網頁去廣告：注入 CSS 隱藏廣告容器
const headers = $response.headers || {};
const ct = headers["Content-Type"] || headers["content-type"] || "";
let body = $response.body;
if (!body || typeof body !== "string" || !/text\/html/i.test(ct)) {
  $done({});
} else {
  const css = `<style id="bb-ph-ads">[class*="adContainer"],[class*="AdContainer"],.adsbytrafficjunky,.trafficjunky,.ad-link,.topAdContainter,.bottomAdContainter,iframe[src*="trafficjunky"],iframe[src*="exoclick"],iframe[src*="exosrv"],iframe[src*="juicyads"],div[id^="ads-"],div[id^="ad-"]{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important;margin:0!important;padding:0!important}</style>`;
  if (!body.includes("bb-ph-ads")) {
    body = body.includes("</head>") ? body.replace("</head>", css + "</head>") : css + body;
  }
  $done({ body });
}

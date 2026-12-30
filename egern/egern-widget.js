// Egern 小組件：訂閱剩餘流量 + 出口 IP（bb為老公專屬製作）
function fmt(bytes) {
  if (!isFinite(bytes) || bytes < 0) return "--";
  var units = ["B", "KB", "MB", "GB", "TB"];
  var i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return (i === 0 ? bytes : bytes.toFixed(bytes >= 100 ? 0 : 1)) + units[i];
}
function text(t, size, weight, color) {
  return { type: "text", text: t, font: { size: size, weight: weight || "regular" }, textColor: color || "#1C1C1E", maxLines: 1, minScale: 0.6 };
}
function card(label, value, bg, color) {
  return { type: "stack", direction: "column", alignItems: "start", gap: 2, flex: 1, padding: [8, 10, 8, 10], backgroundColor: bg, borderRadius: 12,
    children: [text(label, 11, "medium", color), text(value, 16, "bold", "#1C1C1E")] };
}
export default async function (ctx) {
  var subUrl = (ctx.env && ctx.env.SUB_URL) || "";
  var used = null, total = null, expire = null, ip = "--", latency = "--";
  if (subUrl) {
    try {
      var resp = await ctx.http.get(subUrl, { headers: { "User-Agent": "clash.meta" }, timeout: 10 });
      var info = "";
      try { info = (resp.headers && (resp.headers["subscription-userinfo"] || resp.headers["Subscription-Userinfo"])) || ""; } catch (e) {}
      var m = {};
      info.split(";").forEach(function (part) {
        var kv = part.split("=");
        if (kv.length === 2) m[kv[0].trim()] = Number(kv[1].trim());
      });
      if (isFinite(m.total)) { total = m.total; used = (m.upload || 0) + (m.download || 0); }
      if (isFinite(m.expire) && m.expire > 0) expire = new Date(m.expire * 1000);
    } catch (e) {}
  }
  try {
    var start = Date.now();
    var ipResp = await ctx.http.get("https://api.ipify.org?format=json", { timeout: 10 });
    latency = (Date.now() - start) + "ms";
    var data = await ipResp.json();
    if (data && data.ip) ip = data.ip;
  } catch (e) {}
  var remain = (total !== null && used !== null) ? Math.max(0, total - used) : null;
  var pct = (total && used !== null) ? Math.min(1, used / total) : 0;
  var barWidth = Math.round(pct * 100);
  var bar = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 6'><rect width='100' height='6' rx='3' fill='#E5E5EA'/><rect width='" + barWidth + "' height='6' rx='3' fill='#FF9500'/></svg>";
  var children = [
    { type: "stack", direction: "row", alignItems: "center", gap: 6, children: [
      { type: "image", src: "sf-symbol:paperplane.fill", width: 18, height: 18, color: "#FF9500" },
      text("Egern 運行中", 17, "bold"),
      { type: "spacer" },
      text(latency, 12, "medium", "#8E8E93")
    ]},
    { type: "stack", direction: "row", gap: 8, children: [
      card("剩餘流量", remain !== null ? fmt(remain) : "未設定訂閱", "#FFF3E0", "#FF9500"),
      card("已用", used !== null ? fmt(used) : "--", "#E8F5E9", "#34C759")
    ]}
  ];
  if (ctx.widgetFamily !== "systemSmall") {
    children.push({ type: "image", src: "data:image/svg+xml," + bar, height: 6 });
    children.push({ type: "stack", direction: "row", gap: 8, children: [
      card("出口 IP", ip, "#E3F2FD", "#007AFF"),
      card("到期", expire ? (expire.getFullYear() + "-" + (expire.getMonth() + 1) + "-" + expire.getDate()) : "--", "#F3E5F5", "#AF52DE")
    ]});
  }
  return { type: "widget", gap: 8, padding: 14, backgroundColor: { light: "#FFFFFF", dark: "#1C1C1E" },
    refreshAfter: new Date(Date.now() + 30 * 60 * 1000).toISOString(), children: children };
}

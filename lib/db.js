// SQLite 데이터베이스 (Node 내장 node:sqlite, 파일: data/eternal.db)
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

// 데이터 폴더: DATA_DIR 환경변수 → Railway 볼륨 → 프로젝트의 data/
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, "..", "data");
for (const dir of ["uploads", "uploads/lessons", "uploads/files", "uploads/members", "uploads/sigs", "uploads/site"]) fs.mkdirSync(path.join(DATA_DIR, dir), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "eternal.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nickname TEXT NOT NULL,
    pw_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',        -- admin | member
    status TEXT NOT NULL DEFAULT 'pending',     -- pending | approved | rejected
    code TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS codes (
    code TEXT PRIMARY KEY,
    memo TEXT NOT NULL DEFAULT '',
    max_uses INTEGER,                           -- NULL = 무제한
    uses INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS crews (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );

  -- 멤버 (유튜브 채널 · SOOP 방송국은 member_id 로 멤버에 연결)
  CREATE TABLE IF NOT EXISTS members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    crew_id TEXT REFERENCES crews(id) ON DELETE SET NULL,
    role_title TEXT NOT NULL DEFAULT '',        -- 직책
    quote TEXT NOT NULL DEFAULT '',             -- 한마디
    photo TEXT,                                 -- data/uploads/members/ 안의 파일 이름
    instagram TEXT NOT NULL DEFAULT '',
    kakao TEXT NOT NULL DEFAULT '',
    profile_text TEXT NOT NULL DEFAULT '',
    promise_text TEXT NOT NULL DEFAULT '',
    promise_image TEXT,                         -- data/uploads/members/ 안의 파일 이름
    sig_ids TEXT NOT NULL DEFAULT '[]',         -- 대표 시그 (sigs.id 목록, JSON)
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,                        -- 유튜브 채널 ID (UC...)
    title TEXT NOT NULL,
    handle TEXT,
    thumb TEXT,
    name TEXT NOT NULL DEFAULT '',              -- 사이트에 표시할 멤버 이름
    crew_id TEXT REFERENCES crews(id) ON DELETE SET NULL,
    uploads TEXT NOT NULL,                      -- 업로드 재생목록 ID (UU...)
    created_at INTEGER NOT NULL,
    synced_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'post',          -- post | short
    live TEXT NOT NULL DEFAULT 'none',          -- none | live | upcoming
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    thumb TEXT,
    published_at INTEGER NOT NULL,
    duration INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    viewers INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS videos_list ON videos(type, live, published_at DESC);
  CREATE INDEX IF NOT EXISTS videos_channel ON videos(channel_id, published_at DESC);

  CREATE TABLE IF NOT EXISTS sigs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT '',          -- 엑셀시그 | 첼린지 | 아이돌 시그 | 아웃송 ...
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    ref_url TEXT NOT NULL DEFAULT '',           -- 유튜브 레퍼런스
    hidden INTEGER NOT NULL DEFAULT 0,          -- 엑셀 "제외" 칸에 x
    sort INTEGER NOT NULL DEFAULT 0,            -- 엑셀 행 순서
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sigs_crew ON sigs(crew_id, sort);

  CREATE TABLE IF NOT EXISTS lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sig_id INTEGER NOT NULL REFERENCES sigs(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,                         -- youtube | drive | link | file | pending(파일 업로드 대기)
    url TEXT NOT NULL DEFAULT '',
    file TEXT,                                  -- data/uploads/lessons/ 안의 파일 이름
    size INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS lessons_sig ON lessons(sig_id);

  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    file TEXT NOT NULL,                         -- data/uploads/files/ 안의 파일 이름
    orig_name TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- SOOP 방송국 (youtube_id 를 넣으면 그 유튜브 멤버와 같은 사람으로 합쳐서 집계)
  CREATE TABLE IF NOT EXISTS soop_channels (
    id TEXT PRIMARY KEY,                        -- SOOP 아이디
    nick TEXT NOT NULL DEFAULT '',
    thumb TEXT,
    name TEXT NOT NULL DEFAULT '',              -- 사이트에 표시할 멤버 이름
    crew_id TEXT REFERENCES crews(id) ON DELETE SET NULL,
    youtube_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
    live INTEGER NOT NULL DEFAULT 0,
    broad_no TEXT,
    title TEXT NOT NULL DEFAULT '',
    viewers INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    checked_at INTEGER
  );

  -- 방송 기록 (유튜브 라이브 + SOOP). 채널을 지워도 기록은 남김
  CREATE TABLE IF NOT EXISTS broadcasts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,                     -- youtube | soop
    channel_id TEXT NOT NULL,                   -- 유튜브 채널 ID 또는 SOOP 아이디
    broad_id TEXT NOT NULL,                     -- 유튜브 영상 ID 또는 SOOP 방송 번호
    title TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    ended_at INTEGER,                           -- NULL = 방송 중
    last_seen INTEGER NOT NULL,
    UNIQUE (platform, broad_id)
  );
  CREATE INDEX IF NOT EXISTS broadcasts_time ON broadcasts(started_at);

  -- SOOP 방송국 글(공지) · VOD (방송국 홈에서 자동으로 가져옴)
  CREATE TABLE IF NOT EXISTS soop_posts (
    id TEXT PRIMARY KEY,                        -- 글/VOD 번호 (title_no)
    kind TEXT NOT NULL,                         -- post | vod
    station_id TEXT NOT NULL,                   -- SOOP 아이디
    title TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    thumb TEXT,
    duration INTEGER NOT NULL DEFAULT 0,        -- VOD 길이 (초)
    views INTEGER NOT NULL DEFAULT 0,
    is_notice INTEGER NOT NULL DEFAULT 0,
    posted_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS soop_posts_time ON soop_posts(kind, posted_at);

  -- 팔로워(구독자) 수 하루 1줄 (그날 마지막으로 본 값)
  CREATE TABLE IF NOT EXISTS follower_daily (
    platform TEXT NOT NULL,                     -- youtube | soop
    channel_id TEXT NOT NULL,
    day TEXT NOT NULL,                          -- KST YYYY-MM-DD
    count INTEGER NOT NULL,
    PRIMARY KEY (platform, channel_id, day)
  );

  -- 후원 (SOOP 별풍선 등). 한 번 쏠 때마다 1줄
  CREATE TABLE IF NOT EXISTS donations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,                     -- soop | youtube
    channel_id TEXT NOT NULL,                   -- 받은 방송국 (SOOP 아이디 / 유튜브 채널 ID)
    broad_id TEXT,                              -- 방송 번호
    donor_id TEXT NOT NULL,                     -- 후원자 아이디 (플랫폼 기준)
    donor_nick TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL,                    -- SOOP: 별풍선 개수 / 유튜브: 원
    kind TEXT NOT NULL DEFAULT 'balloon',
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS donations_time ON donations(at);
  CREATE INDEX IF NOT EXISTS donations_donor ON donations(platform, donor_id, at);

  -- 사이트 꾸미기 (로고 · 배너 · 유튜브/SOOP 링크)
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,                         -- recommend | backwall
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    data TEXT NOT NULL,
    image TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`);

// 예전 DB 에 없는 칸 추가
function addColumn(table, column, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
for (const t of ["channels", "soop_channels"]) addColumn(t, "member_id", "INTEGER REFERENCES members(id) ON DELETE SET NULL");
// 방송마다 카테고리 · 시청자 (최고 / 평균 = 합 ÷ 확인 횟수)
addColumn("broadcasts", "category", "TEXT");          // game | talk | music | art | sports | travel | virtual | etc
addColumn("broadcasts", "category_name", "TEXT");     // 플랫폼에서 쓰는 이름 (예: 리그 오브 레전드)
addColumn("broadcasts", "peak_viewers", "INTEGER NOT NULL DEFAULT 0");
addColumn("broadcasts", "viewer_sum", "INTEGER NOT NULL DEFAULT 0");
addColumn("broadcasts", "viewer_samples", "INTEGER NOT NULL DEFAULT 0");
// 크루별 구글 시트 자동 반영
addColumn("donations", "ext_id", "TEXT");             // 플랫폼 메시지 ID (유튜브 슈퍼챗 중복 저장 방지)
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS donations_ext ON donations(platform, ext_id) WHERE ext_id IS NOT NULL");
addColumn("crews", "sheet_url", "TEXT");
addColumn("crews", "sheet_prune", "INTEGER NOT NULL DEFAULT 1");   // 시트에서 지운 시그는 사이트에서도 지움
addColumn("crews", "sheet_hash", "TEXT");                          // 마지막으로 반영한 내용 (바뀐 게 없으면 건너뜀)
addColumn("crews", "sheet_synced_at", "INTEGER");
addColumn("crews", "sheet_result", "TEXT");                        // 마지막 결과 (JSON)
// 시그 음원 · 시그 이미지 (data/uploads/sigs/, crc 는 한 번에 받기 zip 용)
for (const k of ["image", "audio"]) {
  addColumn("sigs", k, "TEXT");
  addColumn("sigs", `${k}_name`, "TEXT");
  addColumn("sigs", `${k}_size`, "INTEGER NOT NULL DEFAULT 0");
  addColumn("sigs", `${k}_crc`, "INTEGER NOT NULL DEFAULT 0");
}

// 회원가입 정보 (본명 · 가명 · 전화번호 · 계좌) + 연결된 멤버 (그 멤버의 프로필 · 정산을 본인이 봄)
for (const k of ["real_name", "alias", "phone", "bank", "account"]) addColumn("users", k, "TEXT NOT NULL DEFAULT ''");
addColumn("users", "member_id", "INTEGER REFERENCES members(id) ON DELETE SET NULL");
// 멤버별 정산 조건 (JSON, 비어 있으면 기본 조건)
addColumn("members", "settle_terms", "TEXT");
// 투네이션 통합 알림창 키 (유튜브 웹후원 자동 기록, lib/toonation.js)
addColumn("members", "toonation_key", "TEXT");

db.exec(`
  -- 엑셀 방송 회차 (시즌 안에 1회차 ~ n회차)
  CREATE TABLE IF NOT EXISTS excel_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    season INTEGER NOT NULL,
    round INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    held_on TEXT NOT NULL,                      -- YYYY-MM-DD (이 날짜의 달로 월별 정산에 들어감)
    created_at INTEGER NOT NULL,
    UNIQUE (season, round)
  );

  -- 정산 금액 (멤버 × 엑셀 회차 또는 개인방송 달). 금액 단위: 원
  CREATE TABLE IF NOT EXISTS settle_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                         -- excel | personal
    round_id INTEGER REFERENCES excel_rounds(id) ON DELETE CASCADE,
    month TEXT NOT NULL,                        -- YYYY-MM
    soop INTEGER NOT NULL DEFAULT 0,            -- SOOP 후원
    yt_account INTEGER NOT NULL DEFAULT 0,      -- 유튜브 계좌후원
    yt_web INTEGER NOT NULL DEFAULT 0,          -- 유튜브 웹후원
    memo TEXT NOT NULL DEFAULT '',
    terms TEXT,                                 -- 지급 완료할 때의 조건 (JSON, 그 뒤로 조건을 바꿔도 그대로)
    paid_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS settle_excel ON settle_entries(member_id, round_id) WHERE kind = 'excel';
  CREATE UNIQUE INDEX IF NOT EXISTS settle_personal ON settle_entries(member_id, month) WHERE kind = 'personal';
  CREATE INDEX IF NOT EXISTS settle_month ON settle_entries(month);
`);

// 멤버에 연결되지 않은 채널 · 방송국에 멤버 만들어 주기 (예전 데이터, 예전 백업 복원 후)
function linkMembers() {
  const now = Date.now();
  const add = db.prepare("INSERT INTO members (name, crew_id, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?)");
  const nextSort = () => (db.prepare("SELECT MAX(sort) AS m FROM members").get().m ?? 0) + 1;
  const exists = (id) => id != null && db.prepare("SELECT 1 FROM members WHERE id = ?").get(id);
  tx(() => {
    for (const c of db.prepare("SELECT id, title, name, crew_id, member_id FROM channels ORDER BY created_at").all()) {
      if (exists(c.member_id)) continue;
      const id = Number(add.run(c.name || c.title, c.crew_id, nextSort(), now, now).lastInsertRowid);
      db.prepare("UPDATE channels SET member_id = ? WHERE id = ?").run(id, c.id);
    }
    for (const s of db.prepare("SELECT id, nick, name, crew_id, youtube_id, member_id FROM soop_channels ORDER BY created_at").all()) {
      if (exists(s.member_id)) continue;
      let id = s.youtube_id && db.prepare("SELECT member_id FROM channels WHERE id = ?").get(s.youtube_id)?.member_id;
      if (!exists(id)) id = Number(add.run(s.name || s.nick || s.id, s.crew_id, nextSort(), now, now).lastInsertRowid);
      db.prepare("UPDATE soop_channels SET member_id = ? WHERE id = ?").run(id, s.id);
    }
  });
}

if (!db.prepare("SELECT 1 FROM crews LIMIT 1").get()) {
  const add = db.prepare("INSERT INTO crews (id, name, sort) VALUES (?, ?, ?)");
  add.run("crew-a", "THE 인플루언서", 1);
}
// 예전 기본 이름이 그대로 남아 있으면 새 이름으로 변경
db.prepare("UPDATE crews SET name = 'THE 인플루언서' WHERE id = 'crew-a' AND name = '크루 A'").run();
db.prepare("UPDATE crews SET name = '아티스트' WHERE id = 'crew-b' AND name = '크루 B'").run();

function tx(fn) {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

linkMembers();

module.exports = { db, tx, DATA_DIR, linkMembers };

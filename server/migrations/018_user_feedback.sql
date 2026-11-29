-- ความเห็นผู้ใช้สำหรับปรับปรุงระบบ (ปัญหา / ข้อเสนอ / คำถาม)
-- ไม่ผูกกับใบงาน คะแนน หรือ OpenProject writeback

CREATE TABLE IF NOT EXISTS user_feedback (
  id           text PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('problem', 'suggestion', 'question')),
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'closed')),
  message      text NOT NULL,
  route        text NOT NULL,
  person_id    text NOT NULL,
  person_name  text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_feedback_created_idx ON user_feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS user_feedback_status_kind_idx ON user_feedback (status, kind);

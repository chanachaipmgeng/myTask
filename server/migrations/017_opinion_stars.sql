-- ความเห็นของผู้ยื่นคำขอทบทวนคะแนน (1–5 ดาว) ไม่ใช่ดัชนีที่คำนวณ
ALTER TABLE ticket_disputes
  ADD COLUMN IF NOT EXISTS opinion_stars smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ticket_disputes_opinion_stars_range'
  ) THEN
    ALTER TABLE ticket_disputes
      ADD CONSTRAINT ticket_disputes_opinion_stars_range
      CHECK (opinion_stars IS NULL OR (opinion_stars BETWEEN 1 AND 5));
  END IF;
END $$;

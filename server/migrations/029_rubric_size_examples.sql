-- Migration 029: default ticket examples for the size rubrics (P22-5)
--
-- The sizing guide on /admin/rubrics used to show example tickets hard-coded in the page
-- (TRACK_SIZING_GUIDELINES). They now live in params.examples of RUB-SIZE-*, so the team can
-- edit them from the rubric form. Same list as DEFAULT_SIZING_EXAMPLES in
-- shared/domain/rubrics.ts (a unit test keeps the two equal).
--
-- Only rubrics without any examples are filled: lists the team already edited stay as they are.
-- examples are not a scoring parameter (score-ledger NON_SCORING_PARAM_KEYS), so the rubric
-- version does not change.

UPDATE rubric_registry
   SET params = params || jsonb_build_object('examples', '[{"title":"แก้งานจุดเล็กๆ ปรับ Config หรือแก้คำผิด ใช้เวลาไม่เกิน 1.5 ชม."},{"title":"แก้ไข Custom Report เล็กน้อย, ปรับแก้ Script Query ในรายงานลูกค้า","track":"IMP"},{"title":"แก้ไข SQL Index/Query, ปรับแก้ Config ระบบ หรือ Refactor โค้ดจุดเล็ก","track":"RND"},{"title":"Re-test ตรวจสอบการแก้ไขบั๊ก 1-2 จุด และบันทึกผลปิดเคส","track":"QA"},{"title":"ปรับแก้ Copywriting หรือ Asset Icon ใน Design System","track":"UXBA"},{"title":"ตอบเคส Support ทั่วไป, ตรวจสอบสิทธิ์ผู้ใช้ และ Reset ข้อมูลเบื้องต้น","track":"SUP"},{"title":"อัปเดต Environment Variable, ปรับเพิ่มโควตา Memory หรือ CPU บนคอนเทนเนอร์","track":"INFRA"}]'::jsonb)
 WHERE rubric_id = 'RUB-SIZE-XS'
   AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(params->'examples') = 'array' THEN params->'examples' END), 0) = 0;

UPDATE rubric_registry
   SET params = params || jsonb_build_object('examples', '[{"title":"สร้าง Component ย่อย 1 ตัว หรือทำฟังก์ชันย่อย ใช้เวลาประมาณครึ่งวัน"},{"title":"พัฒนาฟอร์มกรอกข้อมูลย่อย 1 หน้า หรือปรับแต่งตารางตามข้อตกลงเฉพาะของลูกค้า","track":"IMP"},{"title":"สร้าง Micro-component หรือพัฒนา RESTful API Endpoint ใหม่ 1 เส้น","track":"RND"},{"title":"ออกแบบ Test Case และจัดทำคู่มือทดสอบมาตรฐาน 3-5 รายการ","track":"QA"},{"title":"วาด Wireframe สำหรับหน้าจอ Form 1-2 หน้า พร้อม Interaction States","track":"UXBA"},{"title":"วิเคราะห์และแก้ไขปัญหาข้อมูลผิดพลาด (Data Inconsistency) เฉพาะจุด","track":"SUP"},{"title":"เขียน Dockerfile สำหรับ Service ใหม่ หรือปรับแก้ Nginx Reverse Proxy Config","track":"INFRA"}]'::jsonb)
 WHERE rubric_id = 'RUB-SIZE-S'
   AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(params->'examples') = 'array' THEN params->'examples' END), 0) = 0;

UPDATE rubric_registry
   SET params = params || jsonb_build_object('examples', '[{"title":"พัฒนา 1 หน้าจอใหม่พร้อมฟังก์ชันหลัก หรือทำ API + Database 1 ชุดเต็มวัน"},{"title":"พัฒนาโมดูลปรับแต่งเฉพาะทาง (Custom Feature) พร้อมเชื่อมโยงกับฐานข้อมูล","track":"IMP"},{"title":"พัฒนา Feature Screen ใหม่พร้อม Reactive State และ Business Logic ครบวงจร","track":"RND"},{"title":"ดำเนินการ Regression Test รอบใหญ่สำหรับ 1 โมดูลหลัก และรายงานผลบั๊ก","track":"QA"},{"title":"จัดทำ User Journey, PRD, และ High-Fidelity Prototype สำหรับ 1 Feature","track":"UXBA"},{"title":"ดำเนินการ Root Cause Analysis (RCA) ของปัญหาพร้อมจัดทำ Data Patch","track":"SUP"},{"title":"จัดทำและทดสอบ Automated CI/CD Pipeline สำหรับไมโครเซอร์วิสใหม่","track":"INFRA"}]'::jsonb)
 WHERE rubric_id = 'RUB-SIZE-M'
   AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(params->'examples') = 'array' THEN params->'examples' END), 0) = 0;

UPDATE rubric_registry
   SET params = params || jsonb_build_object('examples', '[{"title":"โมดูลขนาดใหญ่ เชื่อมต่อหลายระบบ หรือทำรายงานวิเคราะห์ซับซ้อน (2 วันทำการ)"},{"title":"ติดตั้งและเชื่อมต่อระบบ ERP ภายนอก หรือปรับปรุงโครงสร้างข้อมูลสำหรับลูกค้ารายใหญ่","track":"IMP"},{"title":"ออกแบบสถาปัตยกรรมเชื่อมโยงข้ามโมดูล (Cross-Domain Integration) และ State กลาง","track":"RND"},{"title":"พัฒนา Automation Test Suite ครอบคลุมการทำงาน End-to-End ทั้งระบบ","track":"QA"},{"title":"ทำ Product Discovery รอบใหญ่ + วิจัยผู้ใช้ข้ามแผนก และ User Journey Map","track":"UXBA"},{"title":"แก้ไขปัญหา Incident ระดับรุนแรงที่กระทบหลายระบบ พร้อมคู่มือป้องกันปัญหาซ้ำ","track":"SUP"},{"title":"ติดตั้งและตั้งค่า Kubernetes Cluster หรือทำ Database High Availability (HA)","track":"INFRA"}]'::jsonb)
 WHERE rubric_id = 'RUB-SIZE-L'
   AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(params->'examples') = 'array' THEN params->'examples' END), 0) = 0;

UPDATE rubric_registry
   SET params = params || jsonb_build_object('examples', '[{"title":"งานวิจัยค้นคว้า Spike หรือ Major Refactor ขนานใหญ่ที่ต้องควบคุมด้วย Timebox (3+ วัน)"},{"title":"โครงการขึ้นระบบสาขาใหญ่ (Major Go-Live) หรือ Customization ระดับ Core Workflow","track":"IMP"},{"title":"ทำงานวิจัย Architecture Spike, ค้นคว้า POC ระบบใหม่ที่ควบคุมด้วย Timebox เข้มงวด","track":"RND"},{"title":"ดำเนินการ Security Penetration Testing หรือ Performance Stress Testing ขนานใหญ่","track":"QA"},{"title":"ออกแบบสถาปัตยกรรม UX/UI โครงสร้างหลักของแอปพลิเคชันใหม่ทั้งระบบ (Design Revamp)","track":"UXBA"},{"title":"ปรับปรุงกระบวนการสนับสนุนและการเฝ้าระวังระบบแบบยกเครื่อง หลังเกิด Major Outage","track":"SUP"},{"title":"วางแผนและซ้อมแผนกู้คืนระบบจากภัยพิบัติ (Disaster Recovery Drill) และ Zero-Downtime Migration","track":"INFRA"}]'::jsonb)
 WHERE rubric_id = 'RUB-SIZE-XL'
   AND COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(params->'examples') = 'array' THEN params->'examples' END), 0) = 0;

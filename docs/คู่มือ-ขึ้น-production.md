# คู่มือขึ้นระบบบนเครื่อง Linux (UAT และ PRD)

> ใช้กับเวอร์ชันหลัง v3.1.0 · ซ้อมบน Docker ในเครื่องพัฒนาแล้วเมื่อ 23 ธ.ค. 2026 ด้วยข้อมูลจริงทั้งชุด · ชุด UAT รันบนเครื่อง Linux จริงแล้วในวันเดียวกัน (Oracle Linux 9 เปิดด้วย IP)
> เอกสารที่เกี่ยวข้อง: [คู่มือ.md](คู่มือ.md) (ติดตั้ง/ตั้งค่า) · [คู่มือ-สำรองและกู้คืน.md](คู่มือ-สำรองและกู้คืน.md) · [คู่มือ-secrets.md](คู่มือ-secrets.md)

ทุกอย่างทำผ่านสคริปต์เดียวคือ `scripts/mytask.sh` ตอนนี้สั่งเอง ต่อไป GitLab CI เรียกสคริปต์เดียวกัน

```
ผู้ใช้ ── https 443 ── nginx ด้านหน้า ─┬─ โดเมนจริง   ── PRD (web · API · worker · DB · redis · สำรองข้อมูล)
                    (mytask-edge)    └─ โดเมนทดสอบ ── UAT (ชุดเดียวกัน แยก DB รหัส และคีย์)
```

- **PRD และ UAT แยกขาดจากกัน** คนละเครือข่าย UAT มองไม่เห็นฐานข้อมูลของ PRD และถูกจำกัด RAM/CPU
- **UAT อ่าน myProject ได้แต่เขียนกลับไม่ได้** สคริปต์ปิดให้เสมอแม้ไฟล์ตั้งค่าจะเปิดไว้ และไม่ใช้ webhook ของ Teams จากไฟล์ตั้งค่า
- **PRD รับเฉพาะ image ที่ผ่าน UAT แล้ว** ตรวจจากรหัสของ image ไม่ใช่แค่ชื่อเวอร์ชัน
- หลังช่วงทดสอบให้ปิด UAT ไว้ ข้อมูลยังอยู่ เปิดใหม่เมื่อจะอัปเดตรอบถัดไป

---

## 1. สิ่งที่ต้องเตรียม

| รายการ | ค่าที่ต้องมี |
|---|---|
| เครื่อง | Linux x86_64 · RAM 8 GB · 4 CPU · ดิสก์ 60 GB (UAT และ PRD อยู่ด้วยกัน) |
| โปรแกรม | Docker Engine + Compose **≥ 2.24** · `git` · `curl` · `openssl` · `rsync` |
| โดเมน | 2 ชื่อชี้มาที่เครื่องนี้ ชื่อจริงและชื่อทดสอบ |
| ใบรับรอง HTTPS | ของทั้งสองชื่อ เป็นไฟล์ `.crt` (รวม chain) และ `.key` · เข้าผ่าน http ไม่ได้ เพราะคุกกี้เข้าระบบใช้กับ https เท่านั้น |
| พอร์ตขาเข้า | 443 และ 80 เท่านั้น (80 พาไป https) · ชุด UAT/PRD ไม่เปิดพอร์ตเอง |
| ขาออก | myProject · GitLab · HRPlus · `login.microsoftonline.com` · Teams · Docker Hub และ npm (ตอน build) |
| ที่เก็บสำรองนอกเครื่อง | เครื่องอื่นที่เข้าด้วย ssh หรือโฟลเดอร์แชร์ที่ mount ไว้ |

**Microsoft Entra ID** ใช้ app registration เดิมได้ เพิ่ม Redirect URI (Web) สองรายการ:
`https://<โดเมนจริง>/api/auth/oidc/callback` และ `https://<โดเมนทดสอบ>/api/auth/oidc/callback` · จดวันหมดอายุของ client secret ลงปฏิทินทีม ถ้าหมดอายุทุกคนจะเข้าระบบไม่ได้

## 2. วางโค้ดและสร้างไฟล์ตั้งค่า

```sh
sudo mkdir -p /opt/mytask && sudo chown "$USER" /opt/mytask
git clone <ที่อยู่ repo> /opt/mytask/app && cd /opt/mytask/app
sh scripts/mytask.sh init uat <โดเมนทดสอบ>
sh scripts/mytask.sh init prd <โดเมนจริง>
```

| ที่อยู่ | มีอะไร |
|---|---|
| `/opt/mytask/uat.env` · `prd.env` | ค่าของแต่ละชุด รหัสฐานข้อมูลและคีย์สุ่มมาให้แล้ว |
| `/opt/mytask/server.env` | ค่าร่วมของเครื่อง: `SYNCFUSION_LICENSE` `OFFSITE_TARGET` `FRONT_PROXY` พอร์ต |
| `/opt/mytask/certs/` | `<โดเมน>.crt` และ `<โดเมน>.key` |
| `/opt/mytask/backups/<ชุด>/` | ไฟล์สำรองตามรอบ และ `releases/` ก่อนอัปเดตทุกครั้ง |

**เก็บสำเนา `prd.env` ไว้นอกเครื่อง** ถ้า `TOKEN_ENC_KEY` หาย จะอ่าน token ที่บันทึกในฐานข้อมูลไม่ได้

ถ้าวางไว้ที่อื่นที่ไม่ใช่ `/opt/mytask` ให้สั่ง `export MYTASK_HOME=<ที่อยู่>` ก่อนใช้สคริปต์ทุกครั้ง · ตรวจด้วยว่า Docker เปิดเองหลังรีสตาร์ตเครื่อง: `systemctl is-enabled docker` ต้องได้ `enabled`

ค่าที่ต้องกรอกเอง (คัดจาก `.env` ของเครื่องเดิมได้):

| ตัวแปร | หมายเหตุ |
|---|---|
| `OIDC_ISSUER_URL` `OIDC_CLIENT_ID` `OIDC_CLIENT_SECRET` `OIDC_ALLOWED_EMAIL_DOMAINS` | บังคับ ไม่มีแล้วเข้าระบบไม่ได้ |
| `OIDC_BOOTSTRAP_ADMIN_EMAILS` | ใช้เฉพาะตอนเริ่มจากฐานข้อมูลว่าง (ข้อ 7) |
| `OPENPROJECT_URL` `OPENPROJECT_API_TOKEN` | PRD ควรใช้บัญชีกลาง เพราะการเขียนกลับขึ้นชื่อเจ้าของ token |
| `OPENPROJECT_TEAM_STAGING` | `rd` = เปิดเฉพาะทีม R&D เหมือนเครื่องเดิม · `all` = ทุกทีม ค่านี้มีผลตอนซิงก์รายชื่อพนักงาน |
| `OPENPROJECT_WRITEBACK` | เริ่มที่ `false` เสมอ เปิดเฉพาะ PRD ในข้อ 6 |
| `GITLAB_*` `HRPLUS_TOKEN` `TEAMS_WEBHOOK_URL` | ตามที่ใช้อยู่ · UAT ไม่ต้องใส่ Teams |

ห้ามคัด `TOKEN_ENC_KEY` และ `DATABASE_URL` จากเครื่องเดิมมาทับค่าที่สุ่มให้

## 3. เปิด UAT

```sh
git fetch --tags && git checkout v<เวอร์ชัน>
sh scripts/mytask.sh build <เวอร์ชัน>
sh scripts/mytask.sh deploy uat <เวอร์ชัน>
```

วางใบรับรอง แล้วเปิด nginx ด้านหน้า (อ่านกุญแจด้วยผู้ใช้หมายเลข 101):

```sh
sudo chown 101 /opt/mytask/certs/* && sudo chmod 400 /opt/mytask/certs/*.key
sh scripts/mytask.sh edge
```

**ยังไม่มีโดเมน** ใช้ IP ของเครื่องแทนชื่อได้ชั่วคราว: `init uat 10.0.0.5` (หรือแก้ `APP_URL=https://10.0.0.5` ใน `uat.env`) แล้วสร้างใบรับรองเอง

```sh
cd /opt/mytask/certs && openssl req -x509 -newkey rsa:2048 -nodes -days 397 -subj "/CN=10.0.0.5" \
  -addext "subjectAltName=IP:10.0.0.5" -keyout 10.0.0.5.key -out 10.0.0.5.crt
```

- เบราว์เซอร์จะเตือนว่าใบรับรองไม่น่าเชื่อถือ เพราะสร้างเอง
- IP ภายใน (10.x · 172.16–31.x · 192.168.x) เปิดได้เฉพาะจากเครือข่ายภายใน แม้พอร์ต 443 จะถูกส่งต่อมาจากอินเทอร์เน็ต
- เพิ่ม Redirect URI ของ IP นั้นใน Entra ด้วย · ได้โดเมนแล้วให้แก้ `APP_URL` วางใบรับรองจริง แล้ว `start uat` และ `edge`

**โดเมนผ่าน proxy ของบริษัทก่อน** (proxy ถือใบรับรอง แล้วส่งต่อมาที่พอร์ต 80 ของเครื่องนี้) ใส่ IP ของ proxy ใน `server.env` แล้วสั่ง `edge`

```sh
FRONT_PROXY=10.0.0.2
```

- โดเมนไม่ต้องมีไฟล์ใบรับรองในเครื่องนี้ · ชุดที่เปิดด้วย IP ยังใช้ใบรับรองของตัวเองเหมือนเดิม และเปิดผ่าน proxy ไม่ได้
- ตอบเฉพาะคำขอที่มาจาก proxy นั้น คนที่เข้าพอร์ต 80 ตรงๆ ถูกพาไปที่โดเมน
- proxy ต้องส่งชื่อโดเมนเดิม (`Host`) และต่อ IP ผู้ใช้ท้าย `X-Forwarded-For` · รับไฟล์อย่างน้อย 2 MB · รอคำตอบได้ 120 วินาที
- ถ้า proxy ใส่ `Content-Security-Policy` เอง ต้องยอม `script-src-elem` และ `style-src-elem` แบบ `'unsafe-inline'` และ `img-src` แบบ `data:`

**เปลี่ยนโดเมนของชุดที่ใช้งานอยู่** ชื่อโดเมนอยู่ที่ `APP_URL` จุดเดียว nginx และลิงก์เข้าระบบอ่านจากค่านี้

1. เพิ่ม `https://<โดเมนใหม่>/api/auth/oidc/callback` ใน Entra ก่อน
2. ให้โดเมนใหม่ชี้มาที่เครื่องนี้หรือที่ proxy แล้วแก้ `APP_URL` ใน `prd.env`
3. `sh scripts/mytask.sh edge` แล้ว `sh scripts/mytask.sh deploy prd <รุ่นเดิม> --yes`
4. เปิด `/api/health` ที่โดเมนใหม่ และลองเข้าด้วย Microsoft · ทุกคนต้องเข้าระบบใหม่หนึ่งครั้ง
5. ลบ Redirect URI ของโดเมนเดิมใน Entra โดยเฉพาะเมื่อโดเมนนั้นถูกนำไปใช้กับระบบอื่น

**ยังเพิ่ม Redirect URI ไม่ได้** เปิดทางเข้าทดสอบที่ UAT ไว้ก่อนได้ ใส่ `AUTH_TEST_PASSWORD=<รหัส 12 ตัวขึ้นไป>` ใน `uat.env` แล้ว `sh scripts/mytask.sh start uat` หน้าเข้าระบบจะมีช่องชื่อผู้ใช้และรหัสทดสอบ

- คนที่รู้รหัสเข้าเป็นใครก็ได้ รวมถึงผู้ดูแล และเห็นข้อมูลทั้งหมดของคนนั้น ให้เฉพาะผู้ทดสอบ
- ใช้ได้เฉพาะ UAT ชุดอื่นไม่สนใจค่านี้ · เข้าแล้วอยู่ได้ 12 ชั่วโมง · ทุกการเข้าและการใส่รหัสผิดอยู่ใน audit log
- เข้าด้วย Microsoft ได้แล้วให้ลบค่านี้ออก แล้ว `start uat` อีกครั้ง

ถ้ายังมีใบรับรองแค่ของ UAT ก็เปิดได้ คำสั่งจะเตือนว่าข้ามโดเมนจริงไปก่อน · เมื่อ PRD ใช้งานแล้ว ถ้าไฟล์ของ PRD หาย คำสั่งจะหยุดและไม่แตะ nginx ที่เปิดอยู่

## 4. นำข้อมูลจริงมาลงที่ UAT

ขั้นนี้คือการซ้อมย้ายจริง ทำบนเครื่องเดิมก่อน (ไม่ต้องหยุดระบบ):

```sh
docker exec manday-db pg_dump -Fc -U manday -d manday -f /tmp/mytask.dump
docker cp manday-db:/tmp/mytask.dump .
```

คัดไฟล์ไปที่เครื่องใหม่ แล้ว:

1. ใส่คีย์เดิม (`TOKEN_ENC_KEY` ใน `.env` ของเครื่องเดิม) ที่ `TOKEN_ENC_KEY_PREV` ใน `uat.env`
2. `sh scripts/mytask.sh restore uat mytask.dump`
3. ดูบรรทัด `rotated … failed 0` แล้วลบค่า `TOKEN_ENC_KEY_PREV` ออก ตามด้วย `sh scripts/mytask.sh start uat`

ตอนลงข้อมูลที่ UAT สคริปต์จะตัดทุกคนออกจากระบบ ลบ webhook ของ Teams และข้อความที่ค้างส่ง เพื่อไม่ให้ชุดทดสอบส่งข้อความถึงคนจริง · ฐานข้อมูลเดิมไม่ถูกลบ แค่เปลี่ยนชื่อเป็น `manday_before_…`

## 5. ตรวจ UAT ก่อนขึ้น PRD

- [ ] หน้าเข้าระบบบอกว่า「นี่คือ UAT」 และแถบบนมีป้าย UAT ทุกหน้า
- [ ] เข้าด้วยบัญชี Microsoft ได้ทั้ง 3 สิทธิ์: ผู้ดูแล หัวหน้า พนักงาน · อีเมลนอกโดเมนถูกปฏิเสธ
- [ ] จำนวนพนักงาน ใบงาน และคะแนนรวมตรงกับเครื่องเดิม
- [ ] ปุ่ม「ตรวจ audit chain」ที่ `/admin` ผ่าน · `/admin/snapshot-check` ผ่านทุกด่าน
- [ ] ซิงก์ myProject รอบถัดไปสำเร็จ (ทุก 15 นาที หรือตามที่ตั้งใน `OPENPROJECT_SYNC_CRON` · ดูที่ `/integrations`)
- [ ] พนักงานไม่เห็นคะแนนเพื่อนบน `/team`
- [ ] ปุ่มที่แก้ใบงานใน myProject ใช้ไม่ได้บน UAT
- [ ] `BACKUP_DIR=/opt/mytask/backups/uat sh scripts/db-restore-drill.sh` ขึ้น `DRILL PASSED`

สิ่งที่ต่างจากเครื่องเดิม เพราะรันแบบ production เป็นครั้งแรก:

- แก้สูตรคะแนนต้องมีผู้อนุมัติคนที่สอง (`RUBRIC_REQUIRE_APPROVAL` เปิดเอง)
- ไม่มีทางเข้าแบบนักพัฒนา
- งานตามเวลาอยู่ใน container `worker` แยกจาก API

## 6. ย้าย PRD

แนะนำให้ทำหลังล็อกคะแนนวันที่ 1 เสร็จและตรวจแล้ว เลือกช่วงที่ไม่มีคนใช้

1. `sh scripts/mytask.sh deploy prd <เวอร์ชันที่ผ่าน UAT>`
2. **หยุดเครื่องเดิมก่อนสำรอง** เพื่อไม่ให้มีข้อมูลเข้าหลังจากนั้น: `docker stop manday-web manday-api` แล้วสร้างไฟล์แบบข้อ 4 (ฐานข้อมูลยังเปิดอยู่)
3. ใส่คีย์เดิมที่ `TOKEN_ENC_KEY_PREV` ใน `prd.env` แล้ว `sh scripts/mytask.sh restore prd mytask.dump`
4. เห็น `failed 0` แล้วลบ `TOKEN_ENC_KEY_PREV` · ตั้ง `OPENPROJECT_WRITEBACK=true` ถ้าจะให้แก้ใบใน myProject ได้เหมือนเดิม · `sh scripts/mytask.sh start prd`
5. ตรวจรายการข้อ 5 อีกครั้งบนโดเมนจริง (ไม่ควรมีป้าย UAT)
6. ตั้งสำเนาสำรองออกนอกเครื่อง (ข้อ 9)

**ห้ามเปิดเครื่องเดิมพร้อม PRD** ทั้งสองจะซิงก์และเขียนกลับ myProject ซ้ำกัน · ถ้าต้องถอย ให้ `stop prd` แล้ว `docker start manday-api manday-web` ที่เครื่องเดิม ข้อมูลเดิมยังอยู่ครบ

## 7. ถ้าเริ่มจากฐานข้อมูลว่าง

ใช้เมื่อไม่ย้ายข้อมูลเดิมเท่านั้น

1. ให้แอดมินคนแรก (อีเมลใน `OIDC_BOOTSTRAP_ADMIN_EMAILS`) เข้าระบบ **ก่อน** ซิงก์รายชื่อพนักงาน ระบบจะสร้างบัญชี `sso-…` สิทธิ์ผู้ดูแล ถ้าซิงก์ก่อน อีเมลนั้นจะผูกกับพนักงานที่ซิงก์มาและได้สิทธิ์ตามข้อมูลนั้น
2. ซิงก์ตามลำดับ รอแต่ละข้อจบก่อน:

| # | ทำที่ | ปุ่ม | ตรวจผล |
|---|---|---|---|
| 1 | `/integrations` | 「ซิงค์รายชื่อพนักงานจาก MyProject」 | จำนวนพนักงานตรงกับ myProject |
| 2 | `/admin/master-data` แท็บบทบาท | 「ใช้สิทธิ์ตาม myProject (n คน)」 · ตั้ง role 98/00/10/11 = member | สิทธิ์ของหัวหน้าแต่ละทีมถูก |
| 3 | `/integrations` | 「ซิงก์ myProject」 (รอบแรกนาน) | ไม่มี error · `/work` มีใบงาน |
| 4 | `/admin/projects` | 「ซิงก์โปรเจกต์จาก myProject」 · เปิด/ปิดและผูกทีม | โปรเจกต์ที่ใช้งานเปิดครบ |
| 5 | `/admin/holidays` | 「ซิงก์จาก HRPlus」 | วันหยุดปีนี้ครบ |
| 6 | `/admin/data-integration` | เพิ่มแหล่งวันลา → ทดสอบ → ซิงก์ | 「รอจับคู่」เหลือเฉพาะคนที่ไม่ได้ใช้ระบบ |
| 7 | `/integrations` แท็บ GitLab | 「ซิงก์ MR ตอนนี้」 · webhook ชี้ `<APP_URL>/api/integrations/gitlab/webhook` | `/mygit` มี MR |
| 8 | `/teams` | ใส่ webhook รายทีม · ทดสอบส่ง | ข้อความเข้า Teams |

## 8. อัปเดตเวอร์ชัน

```sh
cd /opt/mytask/app && git fetch --tags && git checkout v<เวอร์ชันใหม่>
sh scripts/mytask.sh build <เวอร์ชันใหม่>
sh scripts/mytask.sh start uat                    # ถ้าปิดไว้
sh scripts/mytask.sh deploy uat <เวอร์ชันใหม่>      # แล้วทดสอบ
sh scripts/mytask.sh deploy prd <เวอร์ชันใหม่>
sh scripts/mytask.sh stop uat
```

`deploy` ทำตามลำดับนี้ให้เอง: สำรองฐานข้อมูลและตรวจว่าไฟล์อ่านได้ → ปรับโครงสร้างฐานข้อมูล → เปิดชุดใหม่ → รอจน web API และ worker พร้อมครบ · ระหว่างเปลี่ยนชุดผู้ใช้จะเห็นหน้า「ระบบกำลังอัปเดต」ไม่กี่สิบวินาที

| เกิดอะไร | ผล |
|---|---|
| ชุดใหม่เปิดไม่ขึ้น | กลับไปเวอร์ชันเดิมเอง ถ้าปรับโครงสร้างฐานข้อมูลไปแล้วจะโหลดไฟล์สำรองก่อนอัปเดตกลับมาด้วย |
| เปิดขึ้นแต่ใช้แล้วพบปัญหา | `sh scripts/mytask.sh rollback prd` |
| เวอร์ชันนั้นปรับโครงสร้างฐานข้อมูลไปแล้ว | `rollback` จะหยุดและบอกก่อน ต้องใส่ `--with-database` ข้อมูลที่กรอกหลังอัปเดตจะหาย ยกเว้นใบงานที่ซิงก์จาก myProject ใหม่ได้ |
| ต้องขึ้น PRD โดยไม่ผ่าน UAT | `deploy prd <เวอร์ชัน> --skip-uat` ใช้เมื่อฉุกเฉินเท่านั้น |

## 9. งานประจำ

| ทำอะไร | คำสั่ง |
|---|---|
| ดูสถานะ เวอร์ชัน ไฟล์สำรองล่าสุด และดิสก์ | `sh scripts/mytask.sh status` |
| สำรองทันที | `sh scripts/mytask.sh backup prd` |
| คัดไฟล์สำรองออกนอกเครื่อง | `sh scripts/mytask.sh offsite` |
| ต่ออายุใบรับรอง | วางไฟล์ทับ ตั้งสิทธิ์ตามข้อ 3 แล้ว `sh scripts/mytask.sh edge` · คำสั่งนี้เตือนเมื่อเหลือไม่ถึง 30 วัน |
| ปิด/เปิด UAT | `sh scripts/mytask.sh stop uat` · `start uat` |
| ดู log | `docker logs --since 1h mytask-prd-api` (หรือ `-worker` · `mytask-edge`) |

ตั้ง `OFFSITE_TARGET` ใน `server.env` แล้วให้เครื่องคัดเองทุกชั่วโมง (`crontab -e`):

```
20 * * * * sh /opt/mytask/app/scripts/mytask.sh offsite >> /opt/mytask/state/offsite.log 2>&1
```

PRD สำรองทุกชั่วโมง UAT วันละครั้ง · งานตามเวลาทั้งหมดใช้เวลาไทย เช่น ล็อกคะแนนวันที่ 1 เวลา 02:00 น.

ฐานข้อมูลที่เก็บไว้จากการกู้แต่ละครั้งใช้ดิสก์ราว 220 MB `status` แสดงชื่อให้ เมื่อแน่ใจว่าไม่ใช้แล้วลบได้ด้วย
`docker exec mytask-prd-db psql -U manday -d postgres -c 'DROP DATABASE "<ชื่อ>"'`

### เริ่มปีใหม่

สถิติและดัชนีนับใบที่ปิดตั้งแต่ 1 ม.ค. ของปีนั้น ตัวเลขจึงเริ่มใหม่ทุกปี

| เมื่อไร | อะไรเกิดขึ้น | ต้องทำอะไร |
|---|---|---|
| 1 ม.ค. 02:00 | ล็อกคะแนนเดือน ธ.ค. และไตรมาส 4 เอง (งวดที่ล็อกแล้วไม่ถูกเขียนทับ) | เปิด `/reports` ดูว่ามีงวด ธ.ค. และ Q4 |
| หลังล็อก | ไฟล์สำรองรอบถัดไปมีคะแนนที่ล็อกแล้ว | คัดไฟล์สำรองออกนอกเครื่อง |
| วันทำงานแรก | รอบประเมินยังเป็นของปีก่อน | `/admin/cycles` →「+ เปิดรอบประเมินใหม่」ของปีใหม่ แล้วเปิดเป็นรอบระบบ |
| วันทำงานแรก | ดัชนีและอัตราส่งตรงเวลาขึ้น「—」จนกว่าจะมีใบปิดในปีใหม่ | แจ้งทีมว่าเป็นปกติ · คะแนนปีก่อนดูที่ `/reports` |
| ก่อนสิ้นปี | วันหยุดปีถัดไปมาจาก HRPlus เดือนละครั้ง | ตรวจที่ `/admin/holidays` ว่าครบ |

### หลังรีสตาร์ตเครื่อง

ระบบเปิดเองพร้อม Docker · ตรวจด้วย `sh scripts/mytask.sh status` แล้วเปิดหน้าเว็บ · ถ้ามีโปรแกรมอื่นใช้เครื่องเดียวกัน ให้นัดเวลาก่อน

## 10. แก้ปัญหา

| อาการ | สาเหตุและวิธีแก้ |
|---|---|
| หน้า「ระบบกำลังอัปเดต」ค้าง | ชุดนั้นปิดอยู่หรือยังไม่พร้อม ดู `status` แล้ว `start <ชุด>` |
| กดเข้าระบบแล้ว Microsoft แจ้ง redirect URI ไม่ตรง | เพิ่ม `https://<โดเมน>/api/auth/oidc/callback` ใน Entra และตรวจ `APP_URL` |
| API ไม่ขึ้นและแจ้งเรื่อง `TOKEN_ENC_KEY` | คีย์ว่าง สั้นกว่า 32 ตัว หรือเป็นค่าตัวอย่าง |
| `stored tokens could not be read` หลังกู้ข้อมูล | ใส่คีย์ของเครื่องที่สร้างไฟล์ไว้ที่ `TOKEN_ENC_KEY_PREV` แล้ว `sh scripts/mytask.sh rotate-keys <ชุด>` |
| เบราว์เซอร์แจ้งว่าเปลี่ยนเส้นทางหลายครั้งเกินไป (too many redirects) | โดเมนผ่าน proxy แต่ยังไม่ได้ใส่ `FRONT_PROXY` ใน `server.env` ใส่แล้วสั่ง `edge` · ถ้าใส่แล้ว ให้ตรวจว่า `APP_URL` เป็นโดเมนที่เปิดอยู่ nginx ไม่รู้จักชื่ออื่น |
| `nginx cannot read the certificates` | ตั้งเจ้าของและสิทธิ์ไฟล์ตามข้อ 3 |
| `has not run on UAT (or was rebuilt since)` | build ใหม่หลังทดสอบ ต้อง `deploy uat` อีกครั้ง |
| `another mytask.sh is running` | มีคำสั่งอื่นทำงานอยู่ รอให้จบก่อน |

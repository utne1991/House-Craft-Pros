# Sprint 03 — Báo cáo QA độc lập

**Ngày:** 14/12/2026 · **QA:** độc lập với ba worker thực thi · **Phạm vi:**
repo local `sprint-03/verify-route` (base `main` c390297), DB local
`housecraftpros` (Postgres 16.16). QA không sửa code, không commit/push/
merge/deploy, không ghi DB thật (chỉ SELECT; test suite chạy trên scratch DB
theo thiết kế của chúng), không quyết cluster nào.

**Chuẩn áp dụng:** AGENTS.md (đặc biệt §3 hard rules, §6.4 — verdict mặc định
NEEDS WORK trừ khi bằng chứng áp đảo), spec v2 §5/§6.1/§6.2.1/§6.5,
`docs/specs/sprint-02/verify-contract.md`.

## Verdict: NEEDS WORK → re-read 14/12/2026: PASS (mục 8)

Không có blocker cho phạm vi local, và **hầu như mọi claim số liệu của ba
worker đều kiểm chứng đúng bằng bằng chứng tự chạy** (bảng dưới). Verdict
chưa PASS vì route `/verify/` còn 4 khiếm khuyết chưa được ghi nhận trong
known gaps, trong đó một lỗi hiển thị sai sự thật trên mọi kết quả tra cứu
hôm nay (F-M1) và một cơ chế bảo vệ PII bị bypass trong code (F-M2). Danh
sách điều kiện để PASS ở cuối báo cáo — đều là sửa nhỏ, không đổi kiến trúc.

Tóm tắt tự chạy lại: **etl test 84/84 pass, app test 15/15 pass,
`etl/src/verify.ts` 13/13, `next build` PASS**, smoke curl 6 ca + rate limit
+ publication gate trên dev server tự khởi động rồi tắt.

## 1. Việc 1 — Rebuild Postgres + ETL dry-run

| Claim | Bằng chứng QA tự chạy | Kết quả |
|---|---|---|
| SHA-256 CSV gốc khớp 25361ca7… / b19ee4a3… / 34dda03e… | `sha256sum` 3 file ở `~/workspace/trades-directory/research/`: `25361ca79fde…`, `b19ee4a3f68c…`, `34dda03e5db6…`; dòng file 14.068/20.498/9.417 (trừ header = 14.067/20.497/9.416) | ✅ Khớp |
| 43.980 giấy phép (điện 14.067 / HVAC 20.497 / RMP 9.416) | SELECT count theo `trade` và theo `data_sources.code`: 14.067/20.497/9.416, tổng 43.980 | ✅ Khớp |
| 43.841 businesses | `count(*) FROM businesses` = 43.841 | ✅ Khớp |
| Dedupe 1.490 (merged 135 = 78 + 57 reuse, held 992, rejected 363) | Theo decision: held 992, merged 135, rejected 363, tổng 1.490; merged theo rationale: 57 cross-source reuse + 59 same-phone + 18 same-address + 1 shared-evidence = 135 | ✅ Khớp |
| Active 39.436 / expired 4.544 | Theo `license_status`: 39.436/4.544; theo nghề: điện 12.052+2.015, HVAC 18.641+1.856, plumbing 8.743+673 | ✅ Khớp |
| Authority-confirmed 9.416 / inferred 34.564 | Theo `verification_level`: 9.416/34.564; authority-confirmed = đúng toàn bộ plumbing, inferred = điện+HVAC (I1 không vi phạm) | ✅ Khớp |
| Publishable 38.580 | Đếm lại theo thin-page rule Sprint 01 (điện/plumbing cần phone hoặc address; HVAC cần county): 14.063 + 19.705 + 4.812 = 38.580 | ✅ Khớp |
| Orphan 0 | Licenses `business_id IS NULL` = 0; LEFT JOIN businesses không khớp = 0 | ✅ Khớp |
| Hàng đợi review 965 cụm / 2.348 giấy phép | CTE latest-decision (tie-break held) + đếm live qua `normalized_name`: 965 cụm / 2.348 giấy phép / 2.342 businesses (chi tiết §3) | ✅ Khớp |
| `verify.ts` 13/13 | Tự chạy `node src/verify.ts`: 13/13 PASS (reconciliation 3 nguồn, I1, duplicate, orphan, history, contract_version, publication gates = 0…) | ✅ Khớp |
| Crosscheck 100/100 sau sửa bug hardcode as-of | Evidence `etl/evidence/crosscheck-2026-12-14.json`: summary pass 100/fail 0, `as_of_by_source` cả 3 nguồn 2026-12-14; đọc diff `etl/src/crosscheck.ts`: as-of/file-date lấy từ DB, throw nếu một nguồn có >1 `status_as_of` phân biệt — sửa đúng nguyên nhân, không nới lỏng so sánh field nào | ✅ Khớp |
| Evidence Sprint 02 nguyên trạng | `git diff HEAD -- etl/evidence/crosscheck-2026-11-25.json` rỗng | ✅ Khớp |
| Evidence mới không PII | Quét JSON: samples chỉ có license_number/type/trade/status + boolean từng field; 0 chuỗi dạng số điện thoại | ✅ Khớp |
| Sửa tie-break `etl/src/review.ts`, hàng đợi 962 → 965 | Đọc diff: cả 2 chỗ latest-decision (`listHeldClusters`, `showCluster`) thêm `(decision = 'held_ambiguous') DESC` trước `id DESC`; chạy cả hai quy tắc trên DB thật: cũ 962 held/131 merged, mới 965/128, rejected 353 không đổi. Lý do đúng: split cluster sinh merged + held cùng transaction nên trùng `decided_at`; human decision ở transaction sau nên vẫn thắng. Grep toàn repo: không còn chỗ latest-decision nào khác chưa sửa | ✅ Khớp, sửa đúng |
| Coordinator sửa 1 dòng test hardcode ngày, etl 84/84 | Diff `etl/tests/db.test.ts:305`: ngày cố định 2026-11-25 → ngày chạy test; assert vẫn `existsSync` đúng tên file dump, **không làm yếu assert**. Tự chạy `cd etl && npm test`: **84/84 pass** | ✅ Khớp |
| Backup 14/14 | Không chạy lại backup/restore trên DB thật (lệnh ghi — ngoài quyền QA). Bằng chứng gián tiếp: dump `/tmp/hcp-etl/backup/housecraftpros-2026-12-14.dump` tồn tại (11,2 MB, 14/12 16:00); test backup/restore 14/14 trên scratch DB nằm trong 84/84 tự chạy | ⚠️ Gián tiếp |
| Idempotency `duplicate_noop` | Không chạy lại ETL trên DB thật (lệnh ghi). `ingestion_runs` chỉ có đúng 3 run `succeeded`, SHA trong DB khớp CSV gốc; 2 test re-run no-op trong `db.test.ts` nằm trong 84/84 tự chạy | ⚠️ Gián tiếp |
| Role `hcp_verify_ro` SELECT-only BYPASSRLS local-only; connection file chmod 600 ngoài repo | `pg_roles`: login=true, bypassrls=true, superuser=false, **không** thừa kế role nào; grants chỉ SELECT trên 5 bảng (`businesses`, `data_sources`, `license_holders`, `licenses`, `locations`) + 3 view public; `listen_addresses=localhost`; `/tmp/hcp-db-connection.txt` chmod 600, ngoài repo; `.env.local` chmod 600 | ✅ Khớp (nhưng docs mô tả sai cơ chế — F-m1) |
| Postgres 16.16 | `version()` = PostgreSQL 16.16; `status_as_of` toàn bộ 43.980 giấy phép = 2026-12-14; `file_date` cả 3 run = NULL (load từ file local) | ✅ Khớp (hệ quả hiển thị: F-M1) |

## 2. Việc 2 — Route `/verify/` Next.js

| Claim | Bằng chứng QA tự chạy | Kết quả |
|---|---|---|
| Next 16.5.1 / React 19.3.1 / pg 8.23.1 | Đọc `node_modules/*/package.json`: next 16.5.1, react/react-dom 19.3.1, pg 8.23.1 (`package.json` dùng range `^`, lockfile chốt bản) | ✅ Khớp |
| `tests/verify.test.ts` 15/15 | Tự chạy `npm test` ở gốc: **15/15 pass** | ✅ Khớp |
| Không từ "Verified" ở bất kỳ trang nào | Grep `app/`+`lib/`: chỉ có trong comment `lib/verify.ts:7,149` (phủ định) và tên class CSS `.verdict-unverified`; HTML SSR 7 trang smoke không chứa từ "Verified" | ✅ Khớp (lưu ý F-m4) |
| Ambiguous hiện tất cả cap 20 + total thật | Smoke `q=TDINDUSTRIES INC`: 200, "22 matching licenses", "22 businesses match", đúng 20 card, guidance "first 20 of 22", có match expired hiện rõ | ✅ Khớp |
| Expired nổi bật, không phải not-found | Smoke `q=17019&trade=electrical`: "Expired — expired on 2026-07-02", 1 card | ✅ Khớp |
| Active/inferred + display_note + link .gov | Smoke `q=17000&trade=electrical`: "Status inferred from expiration date", display_note inferred kèm cảnh báo suspended/revoked + link TDLR | ✅ Khớp (nhưng ngày trong note sai — F-M1) |
| RMP authority-confirmed | Smoke `q=35508&trade=plumbing`: "Authority-confirmed status", display_note TSBPE + link tsbpe.texas.gov, không nhãn Verified | ✅ Khớp |
| Not-found guidance trung thực | Smoke `q=99999`: "does not prove the contractor is unlicensed" + link .gov | ✅ Khớp |
| Thiếu trade khi tra số | Smoke `q=17000`: nhắc chọn trade, không query DB | ✅ Khớp |
| Rate limit 30/10 phút/IP, chặn lượt 31 | Tự bắn: 30 lượt được tính, lượt 31 trả "Too many lookups". **Nhưng** thêm header `X-Forwarded-For` giả là qua được ngay (F-M5) | ⚠️ Một phần |
| Log count-only | Đọc `lib/rate-limit.ts`: chỉ đếm tổng + log JSON count; query/IP không log (IP chỉ là key bộ nhớ tạm) | ✅ Khớp |
| Cổng `data_published_at` sau `HCP_ENFORCE_PUBLICATION_GATE`, mặc định tắt | Đọc `lib/lookup.ts:52-58`; tự smoke server riêng với gate=1: tra 17000 → not found (0 bản ghi published, đã SELECT xác nhận cả licenses lẫn businesses). Thiết kế mặc định tắt là fail-open — F-M6 | ✅ Wire đúng |
| `next build` PASS | Tự chạy: build PASS, `/` static, `/verify` ƒ dynamic SSR, TypeScript sạch | ✅ Khớp |
| `node_modules`/`.next`/`.env.local` bị gitignore chặn | `git check-ignore -v`: cả ba khớp rule; `.env.example` được whitelist đúng | ✅ Khớp |
| `.env.example` không secret thật | Chỉ placeholder USER/PASSWORD @127.0.0.1; mật khẩu placeholder khác mật khẩu thật trong `.env.local` (so sánh boolean, không in giá trị) | ✅ Khớp |
| App không import `etl/` và ngược lại | Grep import: app→lib/next/react, lib→pg; `etl/` không import Next/app/lib (chỉ nhắc trong comment) | ✅ Khớp |
| Parameterized queries, LIKE-escape | Đọc `lib/lookup.ts`: mọi input qua `$1/$2`, `escapeLike` + `ESCAPE '\'`; smoke `q=%` → "A business name is required", `q=17000' OR '1'='1` → not found, không lỗi SQL | ✅ Khớp |
| DATA REQUIRED khi thiếu, tiếng Anh Mỹ | Smoke thấy DATA REQUIRED ở field thiếu; copy trang tiếng Anh, không AggregateRating | ✅ Khớp |
| Docs `verify-route.md` khớp code | Bảng smoke trong docs khớp số QA tự đo; kiến trúc/known gaps khớp code, **trừ** mô tả role DB (F-m1) và 4 khiếm khuyết chưa ghi vào known gaps (F-M1/M2/M4/M5) | ⚠️ Một phần |

## 3. Việc 3 — Triage cluster

| Claim | Bằng chứng QA tự chạy | Kết quả |
|---|---|---|
| Latest: held 965/2.348/2.342, rejected 353/874/873, merged 128/338/206 | Chạy lại CTE trong báo cáo §7 + đếm live qua `normalized_name`: đúng cả 9 số; tổng 1.446 cluster = số `cluster_key` phân biệt | ✅ Khớp |
| Decision rows held 992 / rejected 363 / merged 135 = 1.490 | SELECT trực tiếp; license_ids trong rows: 2.239/861/274 cũng khớp | ✅ Khớp |
| Phân bố kích thước | Đếm lại: size 2/3/4/5/6/7/8/11/12/13 = 715/165/45/26/5/4/1/2/1/1 cluster, tổng 965/2.348 | ✅ Khớp |
| Tầng ưu tiên P1–P7 | Đếm lại theo tiêu chí §4.1: 40/122/62/26/559/150/6 cluster, giấy phép và active khớp từng tầng | ✅ Khớp |
| 712/965 cụm không business nào có phone/address | Query độc lập: 712; business có phone 262, address 266, county 2.318/2.342 — khớp §2.5 | ✅ Khớp |
| Đối chiếu 1.355 vs 965, giải thích ±2 | Số per-run tự đo: điện rejected 256/held 0, HVAC held 773, RMP held 219/rejected 107 → held+rejected = 1.355; phân rã −2 HVAC/+2 RMP nhất quán với số dòng file từng mốc; giới hạn "không có snapshot Sprint 01/02" ghi rõ trong báo cáo | ✅ Khớp trong giới hạn bằng chứng đã nêu |
| Top 30 | Spot-check: `johnson controls inc` 13 giấy phép/13 businesses khớp dòng 1; thứ tự và số còn lại nhất quán với phân bố P1 | ✅ Khớp (spot-check) |
| Ước lượng công sức ghi rõ là ước lượng | §5 ghi giả định phút/cluster + độ nhạy, cảnh báo 712 cụm thiếu bằng chứng | ✅ Khớp |
| 0 decision `human:*`, không SĐT/địa chỉ trong báo cáo | DB: `decided_by LIKE 'human:%'` = 0, toàn bộ 1.490 row `etl`; `audit_logs` action `review%` = 0; grep pattern SĐT/địa chỉ đường phố trên báo cáo: 0 hit | ✅ Khớp |

## 4. Kiểm tra chung

- `git status`: 5 file sửa (`.gitignore`, `README.md`, `etl/src/crosscheck.ts`,
  `etl/src/review.ts`, `etl/tests/db.test.ts`) + 17 file mới (app/lib/tests/
  config/docs/evidence) — đúng phạm vi Sprint 03, không file ngoài phạm vi
  bị đụng; `AGENTS.md` không bị sửa (diff rỗng).
- Quét PII/secret trên 22 file mới/sửa (trừ `package-lock.json`): 0 số điện
  thoại thật, 0 địa chỉ thật, 0 API key/mật khẩu thật; hit duy nhất là
  placeholder `USER:PASSWORD@127.0.0.1` trong docs. `package-lock.json`:
  108 package, mọi `resolved` từ registry.npmjs.org.
- Không CSV thật nào lọt vào repo: chỉ 5 fixture CSV test có từ Sprint
  01/02 (tracked ở HEAD, không bị sửa trong sprint này).
- Server dev QA tự khởi động (cổng 3100/3101) đã tắt sau smoke.

## 5. Findings

### Blocker
Không có (trong phạm vi local $0, chưa deploy).

### Major

**F-M1 — `display_note` ghi sai ngày của file nguồn (sai sự thật trên mọi
kết quả).** `lib/verify.ts:131-145` viết "License status as reported in the
TDLR license file **dated 2026-12-14**" / "as reported by TSBPE … **on
2026-12-14**", nhưng CSV gốc là file 24/11/2026; 2026-12-14 là ngày load
(`status_as_of`, vì `ingestion_runs.file_date` NULL khi load từ file local —
`etl/src/run.ts:216,240`). Hệ quả đo được: **714 giấy phép inferred** hết hạn
trong khoảng 24/11–14/12 bị lật sang expired theo ngày load, trong khi trang
nói đó là trạng thái "trong file ngày 14/12" — file đó không tồn tại. Vi
phạm spec §5 ("theo dữ liệu CSV ngày X") và §6.2.1 (sự thật cụ thể, nguồn +
ngày kiểm chứng). *Sửa:* hoặc ghi `file_date` thật khi load từ file local và
hiển thị cả hai ngày, hoặc đổi wording thành dạng trung thực với dữ liệu
hiện có, vd "…in our copy of the TDLR license file (loaded 2026-12-14;
status inferred as of that date)…". Thêm test cho wording này.

**F-M2 — Cờ `phone_withheld_for_legal_review` bị bypass.** Migration
`db/migrations/0005_rls_views.sql:116,149` che phone khi cờ này TRUE ("hides
the phone from every public view", spec §6.5), nhưng `lib/lookup.ts:38-49`
đọc thẳng `b.phone` từ base table, không xét cờ. Hiện 0 business bật cờ nên
chưa lộ dữ liệu, nhưng ngày luật sư/Owner bật cờ cho sole proprietor, trang
vẫn hiện số. *Sửa:* `CASE WHEN b.phone_withheld_for_legal_review THEN NULL
ELSE b.phone END AS business_phone` (một dòng, khớp view) + test.

**F-M3 — Tên holder + địa chỉ đường phố: contract và view public mâu thuẫn
chưa được quyết.** Trang hiện "License holder" (`app/verify/page.tsx:114`)
và địa chỉ đầy đủ theo contract Sprint 02 §3, trong khi
`v_public_licenses` (Sprint 01) cố ý **không** expose holder name và
address_line1/2 ("Holder personal names are NOT exposed"). Sprint 03 biến
data layer thành trang web nên mâu thuẫn này thành bề mặt công khai tiềm
năng; known gaps trong docs chỉ nhắc phone/address, không nhắc holder.
*Sửa:* Owner/luật sư quyết một chuẩn (giữ theo contract hay theo view),
ghi vào docs + known gaps; nếu theo view thì bỏ holder/street khỏi
`MATCH_COLUMNS` và trang. Chưa quyết thì không launch.

**F-M4 — Giấy phép disappeared không được đánh dấu.** Migration
`0003_core.sql:197`: "Verify must still be able to return it (**marked
disappeared**)"; view public expose cờ này. `lib/lookup.ts` không select
`disappeared_from_source`, trang không hiển thị — giấy phép biến mất khỏi
file nguồn sẽ hiện như bản ghi bình thường với `status_as_of` cũ. Hiện 0
dòng disappeared nên chưa ảnh hưởng. *Sửa:* select cờ + dòng cảnh báo trên
card ("No longer listed in the latest state file…") + test logic thuần.

**F-M5 — Rate limit bypass bằng `X-Forwarded-For` giả.**
`app/verify/page.tsx:183-185` lấy phần tử đầu của header làm key mà không
xác thực proxy tin cậy. QA chứng minh: sau khi IP thật bị chặn ở lượt 31,
một request kèm header giả được phục vụ ngay. Claim "30/10 phút/IP" vì vậy
chỉ đúng với client không giả header. Known gap hiện tại chỉ nói in-memory,
không nói XFF. *Sửa:* chỉ tin XFF khi đứng sau proxy đã cấu hình (biến môi
trường trusted-proxy), mặc định dùng IP kết nối; ghi vào known gaps trước
launch cùng việc thay store dùng chung.

**F-M6 — Cổng publication mặc định tắt là fail-open.** `lib/lookup.ts:52-58`:
quên đặt `HCP_ENFORCE_PUBLICATION_GATE=1` khi deploy là toàn bộ dữ liệu chưa
publish (kèm phone/địa chỉ/holder) hiện công khai, cộng role đọc
BYPASSRLS trên base table. Docs đã ghi "bắt buộc bật trước launch" nhưng
thiết kế an toàn phải ngược lại. *Sửa:* mặc định **bật**, chỉ tắt bằng biến
tường minh cho local (vd `HCP_DISABLE_PUBLICATION_GATE=1`), hoặc ít nhất
chặn khởi động ở `NODE_ENV=production` khi cổng tắt.

### Minor

- **F-m1 — Docs mô tả sai role DB.** `docs/specs/sprint-03/verify-route.md`
  (mục Chạy local + known gap 3) nói role "kế thừa `app_admin`, GRANT SELECT
  4 bảng"; thực tế role không thừa kế role nào, đi đường BYPASSRLS, SELECT
  5 bảng + 3 view. Sửa docs cho khớp, vì người deploy sau sẽ dựa vào đây để
  rà RLS.
- **F-m2 — Tìm tên 1 ký tự trả 33.961 kết quả.** `q=a` → "33961 matching
  licenses", 20 card, ~0,6 giây/query (LIKE substring không dùng được index
  btree `normalized_name`). Kết hợp F-M5 là đường enumerate/scrape + tốn DB.
  *Sửa:* độ dài tối thiểu cho name search (vd ≥3 ký tự sau normalize) +
  guidance; cân nhắc trigram index khi lên Supabase.
- **F-m3 — Tra theo số không bao giờ ambiguous.** `buildResult` với
  `kind="license"` luôn `ambiguous=false` kể cả khi nhiều business/trade
  type trùng số (hiện 0 trùng trong DB nên chưa lộ). Thêm guidance khi
  `distinctBusinesses > 1` cho nhất quán contract §4.
- **F-m4 — Claim "không từ Verified" cần nói chính xác.** Đúng với nhãn
  hiển thị; nhưng tiêu đề README repo vẫn là "Verified Trades Directory"
  (có từ trước Sprint 03, không phải trang web) và CSS có class
  `.verdict-unverified`. Không vi phạm hard rule 3, chỉ nên tránh claim
  tuyệt đối trong docs/PR.
- **F-m5 — Ngày UTC trong tên file backup/evidence.** `etl/src/backup.ts:64`,
  `crosscheck.ts:373`, test `db.test.ts:307` đều dùng `toISOString()` (UTC)
  nhất quán với nhau; chỉ còn race quanh nửa đêm UTC giữa lúc chạy backup
  và assert. Không cần sửa ngay.

### Info

- `dedupe_decisions.rationale` trong DB chứa số điện thoại thật ở các row
  merged same-phone (thiết kế từ Sprint 01/02, không nằm trong repo). Nếu
  bảng này từng được export/hiển thị công khai thì thành rò PII — ghi nhận
  để không expose, không yêu cầu sửa trong sprint này.
- `crosscheck.ts` vẫn truyền `sha256: "0".repeat(64)` giả vào normalize
  context và hardcode `su postgres` + tên DB — có từ trước, chỉ chạy local,
  không ảnh hưởng kết quả so sánh.

## 6. Phần chưa kiểm chứng được

- **Backup/restore 14/14 và idempotency trên DB thật:** không chạy lại vì
  là lệnh ghi, ngoài quyền QA; chỉ kiểm chứng gián tiếp (dump tồn tại,
  3 ingestion run, test scratch DB trong 84/84). Muốn đóng hẳn: coordinator
  chạy lại hai lệnh này và đính output vào PR.
- **Đối chiếu từng cluster gây ±2 Sprint 01/02:** không có snapshot DB cũ —
  giới hạn này báo cáo triage đã ghi rõ, QA xác nhận không chứng minh được
  sâu hơn mức per-run.
- **Top 30 triage:** spot-check dòng đầu + nhất quán phân bố, không đếm lại
  từng dòng county của cả 30.
- **Hành vi trên Supabase/hosting thật, RLS public, rate limit đa instance:**
  ngoài phạm vi local; thuộc known gaps + F-M5/F-M6 trước launch.

## 7. Điều kiện để PASS (Sprint 03 local)

1. F-M1: sửa wording ngày trong `display_note` (hoặc ghi/hiển thị
   `file_date` thật) + test; smoke lại 1 ca inferred + 1 ca
   authority-confirmed thấy ngày đúng bản chất.
2. F-M2: che phone theo `phone_withheld_for_legal_review` trong
   `lib/lookup.ts` + test.
3. F-M4: hiển thị đánh dấu disappeared (hoặc ghi known gap tường minh kèm
   cổng launch nếu Owner hoãn — nhưng sửa chỉ vài dòng, nên làm luôn).
4. F-M5 + F-m2: không tin `X-Forwarded-For` khi chưa cấu hình trusted
   proxy; độ dài tối thiểu cho name search. Tối thiểu: ghi cả hai vào
   known gaps của `verify-route.md` như cổng launch bắt buộc.
5. F-M6: đổi cổng publication sang mặc định bật/tắt tường minh cho local,
   hoặc chặn production khi cổng tắt; smoke lại gate cả hai trạng thái.
6. F-m1: sửa mô tả role trong `verify-route.md` cho khớp thực tế
   (BYPASSRLS, không thừa kế `app_admin`, 5 bảng + 3 view).
7. F-M3: ghi quyết định holder/địa chỉ (contract vs view) vào docs; chưa
   quyết được thì ghi thành cổng launch bắt buộc kèm người quyết.
8. Chạy lại `npm test` (app + etl) và smoke 3 ca (active/expired/ambiguous)
   sau sửa, đính số vào PR. Không cần chạy lại ETL/DB.

Các known gap đã ghi trong docs (Supabase chưa nối, rate limit in-memory,
chưa deploy, luật sư rà phone sole proprietor, chưa sitemap/schema) giữ
nguyên là cổng trước public launch, không chặn PASS của sprint local này.

## 8. Re-read sau sửa QA — 14/12/2026

Worker sửa báo đã xử lý toàn bộ điều kiện §7 mục 1–8. QA kiểm chứng độc
lập lại từng mục bằng đọc code/diff, tự chạy test, tự smoke production
build (`next build` + `next start`, curl HTML SSR, server tắt sau smoke).
Không sửa code, không ghi DB thật, không quyết cluster.

### Verdict mới: PASS (Sprint 03 local)

Cả 8 điều kiện §7 đều đạt bằng bằng chứng tự chạy dưới đây. PASS này là
cho phạm vi sprint local $0; các cổng trước public launch trong
`docs/specs/sprint-03/verify-route.md` known gaps 1–7 (gồm quyết định
holder/địa chỉ F-M3 của Owner + luật sư, Supabase/RLS, rate-limit store
dùng chung + trusted proxy theo hosting thật, luật sư rà phone) vẫn giữ
nguyên, không bị verdict này xoá.

### Bằng chứng từng mục §7

| Mục §7 | Bằng chứng QA tự chạy | Kết quả |
|---|---|---|
| 1. F-M1 wording ngày | Đọc `lib/verify.ts:140-150` + diff `etl/src/lookup.ts:118-123`: cả 3 nhánh (authority/inferred/unverified) đều "our copy of the [agency] license file (loaded [date]; …)", không còn "file dated"; intro trang `app/verify/page.tsx:242-246` nói "date our copy of the state file was loaded". Smoke: 17000 hiện nguyên văn "our copy of the TDLR license file (loaded 2026-12-14; status inferred as of that date)", 35508 hiện "our copy of the TSBPE license file (loaded 2026-12-14; status as of that date)"; 6 trang smoke đều không chứa "file dated". Test assert nguyên văn cả note + `doesNotMatch /file dated/` | ✅ Đạt |
| 2. F-M2 che phone | Đọc `lib/lookup-sql.ts:16-17`: `CASE WHEN b.phone_withheld_for_legal_review THEN NULL ELSE b.phone END AS business_phone`, khớp view 0005; `lib/lookup.ts` dùng `MATCH_COLUMNS` này. Test SQL-shape assert CASE + phủ định `b.phone AS business_phone`. 0 dòng bật cờ trong DB nên không smoke dữ liệu thật được (đã ghi rõ) — kiểm bằng code + test | ✅ Đạt |
| 3. F-M4 disappeared | `lib/lookup-sql.ts:11` select `l.disappeared_from_source`; `LookupMatch.disappeared_from_source` + `disappearedWarning()` `lib/verify.ts:181-188`; card hiện cảnh báo `app/verify/page.tsx:100-102` + CSS `.disappeared-warning`. Test giả lập flag true/false. DB hiện 0 dòng disappeared nên smoke thật không có ca — kiểm bằng code + test | ✅ Đạt |
| 4. F-M5 + F-m2 XFF / tên ngắn | Đọc `rateLimitKey()` `lib/rate-limit.ts:63-73`: chỉ tin XFF khi `HCP_TRUST_PROXY=1/true`, mặc định bucket `local`; trang dùng hàm này. Smoke thật (không chỉ test): 4 lượt tra chính + lặp 99999 → chặn đúng lượt counted 31 ("Too many lookups"), request tiếp kèm `X-Forwarded-For` giả **vẫn bị chặn**, 0 card. Tên ngắn: `nameSearchGuidance` (≥3 ký tự sau normalize, không tính space) chặn ở cả trang lẫn `lookupByName`; smoke `q=a` và `q=ab` đều guidance "Enter at least 3 characters…", 0 card | ✅ Đạt |
| 5. F-M6 cổng fail-closed | Đọc `lib/lookup-sql.ts:37-50`: `publicationGateEnabled` chỉ tắt khi `HCP_DISABLE_PUBLICATION_GATE=1/true`, mọi giá trị khác/thiếu biến đều bật. Grep: `HCP_ENFORCE_PUBLICATION_GATE` không còn trong code/`.env.example` (chỉ còn nhắc trong docs lịch sử + báo cáo QA này); `.env.example` chỉ có biến tắt dạng comment; `.env.local` đặt biến tắt tường minh cho local. Smoke cổng bật (`HCP_DISABLE_PUBLICATION_GATE=0` ghi đè `.env.local`): tra 17000 và tìm TDINDUSTRIES INC đều "No matching license found", 0 card; smoke cổng tắt tường minh (mặc định `.env.local`): các ca chính thấy kết quả. Test unit phủ `{}`/`0`/`yes`→bật, `1`/`true`→tắt | ✅ Đạt |
| 6. F-m1 docs role | `verify-route.md` mục Chạy local + known gap 3: `hcp_verify_ro` LOGIN+BYPASSRLS, không thừa kế role nào/`app_admin`, SELECT 5 bảng + 3 view, listen localhost, `.env.local` chmod 600 — khớp số QA đo ở vòng đầu | ✅ Đạt |
| 7. F-M3 holder/địa chỉ | Known gap 6 mới trong `verify-route.md`: ghi mâu thuẫn contract §3 vs `v_public_licenses`, người quyết Owner + luật sư trước launch, chưa quyết thì không launch, hai hướng sửa cụ thể; hiển thị không tự đổi. Đúng điều kiện §7 mục 7 (ghi cổng launch kèm người quyết) | ✅ Đạt |
| 8. Test + smoke sau sửa | Tự chạy: `npm test` gốc **21/21 pass**, `cd etl && npm test` **84/84 pass**, `next build` PASS (`/verify` ƒ dynamic). Smoke production tự chạy: 17000 inferred (wording mới), 35508 authority-confirmed, 17019 expired 2026-07-02, TDINDUSTRIES ambiguous 22/20 card/first 20 of 22, `q=a`/`q=ab` guidance, cổng bật not found, rate limit + XFF giả vẫn chặn. Server cổng 3102/3103 đã tắt, không còn tiến trình next-server | ✅ Đạt |

Kèm theo: F-m3 (tra số trùng nhiều business → ambiguous + guidance,
`lib/verify.ts` `buildResult` không còn phân biệt kind) và F-m4 (docs
claim chính xác "không nhãn Verified trên trang hiển thị", ghi rõ README
repo cũ) đều đã sửa và có test/docs tương ứng — kiểm trong cùng lượt đọc
code/test trên.

### Kiểm tra chung vòng re-read

- Quét PII/secret trên 24 file mới/sửa (gồm `lib/lookup-sql.ts` mới, trừ
  `package-lock.json` và chính báo cáo QA này): 0 hit thật; duy nhất
  placeholder `USER:PASSWORD@127.0.0.1` trong docs và IP TEST-NET
  (203.0.113.9, 198.51.100.2) trong test rate-limit.
- `git check-ignore` vẫn chặn `node_modules`/`.next`/`.env.local`;
  `git status` không lọt artifact nào trong ba loại trên.

### Findings còn lại (không chặn PASS local)

- **Info:** `etl/src/lookup.ts` (CLI local Sprint 02) mới sửa wording
  ngày; vẫn đọc thẳng `b.phone` và không có trường disappeared như bản
  app. Đây là công cụ local cho agent, không phải bề mặt web; nếu CLI
  này từng được dùng để xuất dữ liệu ra ngoài thì phải áp cùng F-M2/F-M4.
- **Info (giữ từ vòng đầu):** `dedupe_decisions.rationale` trong DB chứa
  số điện thoại thật ở row merged same-phone (không nằm trong repo);
  ngày UTC trong tên file backup/evidence (F-m5).
- **Cổng launch (không phải finding mới):** known gaps 1–7 trong
  `verify-route.md`, đặc biệt F-M3 (Owner + luật sư quyết holder/địa
  chỉ), không đặt `HCP_DISABLE_PUBLICATION_GATE` ở deployment công
  khai, không mang role BYPASSRLS lên Supabase, rate-limit store dùng
  chung + chốt trusted proxy theo hosting thật.

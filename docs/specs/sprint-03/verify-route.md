# Sprint 03 — Route `/verify/` (Next.js app, chạy local)

**Ngày:** 14/12/2026 · **Trạng thái:** code local xong, chưa deploy, chưa merge.
Owner duyệt GO 14/12/2026: chạy LOCAL, $0, không deploy/merge/push (coordinator
commit sau). Contract: `docs/specs/sprint-02/verify-contract.md`; spec v2
§5 + §6.1 + §6.2.1 + §6.5.

## Chạy local

```bash
npm install
cp .env.example .env.local   # điền DATABASE_URL của Postgres local
npm run dev                  # http://localhost:3000/verify/
npm test                     # unit test logic thuần, không cần DB
npm run build                # kiểm tra production build (không deploy)
```

`DATABASE_URL` ví dụ: `postgres://USER:PASSWORD@127.0.0.1:5432/housecraftpros`.
Role kết nối local hiện tại là `hcp_verify_ro` (tạo 14/12/2026, QA đo lại
cùng ngày — F-m1): LOGIN + BYPASSRLS, **không** thừa kế role nào (không
kế thừa `app_admin`), chỉ GRANT SELECT trên 5 bảng (`businesses`,
`data_sources`, `license_holders`, `licenses`, `locations`) + 3 view
public, Postgres chỉ listen localhost. Mật khẩu chỉ nằm trong
`.env.local` (chmod 600, gitignored), không vào git. Vì role đi đường
BYPASSRLS trên base table, cổng publication trong code (known gap 1) là
lớp chặn duy nhất trước khi rà lại RLS cho Supabase — lý do cổng mặc
định bật từ bản sửa QA.

Local smoke cần tắt cổng publication tường minh vì hiện 0 bản ghi
data-published: đặt `HCP_DISABLE_PUBLICATION_GATE=1` trong `.env.local`
(xem `.env.example`). Không đặt biến này ở bất kỳ deployment công khai
nào.

## Kiến trúc

| File | Vai trò |
|---|---|
| `app/page.tsx` | Trang chủ tối thiểu, một ý bán: tra cứu giấy phép thật đối chiếu được .gov, link sang `/verify/` |
| `app/verify/page.tsx` | Route `/verify/` SSR (`force-dynamic`), URL share được `/verify/?q=...&trade=...`; q thuần số = tra số giấy phép (trade bắt buộc), còn lại = tìm tên (trade tùy chọn) |
| `lib/verify.ts` | Logic thuần port từ `etl/src/lookup.ts`: types `LookupResult`/`LookupMatch`, `displayNote`, verdict 3 trạng thái, guidance, ambiguous/cap, `normalizeName`, `escapeLike`, `parseVerifyQuery`. Erasable-syntax TS, không import DB/Next |
| `lib/lookup.ts` | Data layer: `lookupByLicense(trade, number)`, `lookupByName(query, trade\|null, limit=20)` bằng driver `pg`, parameterized queries, LIKE-escape |
| `lib/lookup-sql.ts` | SQL fragment thuần (test được không cần DB): `MATCH_COLUMNS` (che phone theo `phone_withheld_for_legal_review`, select `disappeared_from_source`), `FROM_JOIN`, cổng publication mặc định bật |
| `lib/db.ts` | Pool `pg` từ `DATABASE_URL` |
| `lib/rate-limit.ts` | Rate limit in-memory (30 lượt/10 phút/bucket) + đếm lượt tra cứu (count only, không lưu PII người tra) — bản local stand-in; `X-Forwarded-For` chỉ được tin khi `HCP_TRUST_PROXY=1` |
| `tests/verify.test.ts` | 21 unit test `node --test`, không cần DB |

`etl/` giữ nguyên tách biệt: app không import `etl/`, `etl/` không import
Next.js/app.

### Khác biệt so với `etl/src/lookup.ts` gốc (có chủ đích)

1. Parameterized queries (`$1`, `$2`) thay cho nối chuỗi + `sqlQuote()`.
2. Tìm tên: 1 query join `data_sources` qua cả 3 nghề + 1 query aggregate
   lấy `total_matches`/số doanh nghiệp phân biệt trên toàn bộ kết quả,
   thay cho lấy hết match về rồi cap trong bộ nhớ. Ambiguous vẫn judged
   theo business id; cap 20, `total_matches` là số thật.
3. Guidance ambiguous/cap viết cho homeowner đọc trang (bản gốc viết cho
   agent gọi hàm: "Ask the user..."). Guidance khi bị cap hiện cả khi
   không ambiguous (contract §4).
4. Cổng publication (dưới đây) — bản gốc chưa có.
5. Sau QA Sprint 03 (14/12/2026): `display_note` đổi wording ngày ở cả
   app lẫn `etl/src/lookup.ts` (F-M1); phone che theo
   `phone_withheld_for_legal_review` (F-M2); đánh dấu
   `disappeared_from_source` (F-M4); rate limit không tin
   `X-Forwarded-For` khi chưa cấu hình trusted proxy + tên tìm tối
   thiểu 3 ký tự sau normalize (F-M5/F-m2); cổng publication mặc định
   bật (F-M6); tra số trùng nhiều business cũng ambiguous (F-m3).

## Quy tắc hiển thị đã áp (contract §4 + spec §5)

- Không nhãn "Verified" trên trang hiển thị, kể cả
  `authority-confirmed` (nhãn là "Authority-confirmed status" kèm
  `display_note` + link .gov). `inferred` = "Status inferred from
  expiration date", `unverified` = "Status not confirmed". (Tiêu đề
  README repo cũ có từ "Verified" — đó là tên repo có từ trước Sprint
  03, không phải trang web; claim chính xác là "không nhãn Verified
  trên trang hiển thị" — F-m4.)
- `display_note` nói đúng bản chất ngày (F-M1): `status_as_of` là ngày
  load bản sao file vào DB (`file_date` NULL khi load từ file local,
  CSV gốc 24/11/2026), không phải ngày của file nguồn. Wording:
  inferred = "License status as reported in our copy of the [agency]
  license file (loaded [date]; status inferred as of that date) — …";
  authority-confirmed = "License status as reported by [agency] in the
  source status field in our copy of the [agency] license file (loaded
  [date]; status as of that date). …". Inferred nói rõ suy ra từ ngày
  hết hạn, chưa xác minh đình chỉ/thu hồi.
- Giấy phép `disappeared_from_source` hiện dòng cảnh báo trên card:
  "No longer listed in the latest state file we loaded. …" (F-M4; hiện
  0 dòng như vậy trong DB).
- Phone bị che (hiện DATA REQUIRED) khi
  `phone_withheld_for_legal_review` bật, khớp view public (F-M2; hiện
  0 business bật cờ).
- Tìm tên dưới 3 ký tự sau normalize trả guidance, không query DB
  (F-m2). Tra số mà nhiều business trùng số → ambiguous + guidance như
  tìm tên (F-m3).
- Expired hiện nổi bật "Expired — expired on [date]", không bao giờ
  "not found". Not found → guidance trung thực (không chứng minh thợ
  không phép) + link .gov. Ambiguous → hiện tất cả match (cap 20 +
  tổng thật) + guidance phân giải, không tự chọn một.
- Mỗi kết quả hiện `license_status` + `verification_level` +
  `status_as_of`. Thiếu dữ liệu ghi `DATA REQUIRED`.
- User-facing tiếng Anh Mỹ (§6.2.1); không AggregateRating.

## Known gaps — bắt buộc xử lý trước public launch

1. **Cổng `data_published_at` mặc định BẬT (fail-closed, F-M6).** Query
   luôn thêm `l.data_published_at IS NOT NULL AND
   b.data_published_at IS NOT NULL` trừ khi biến tường minh
   `HCP_DISABLE_PUBLICATION_GATE=1` (hoặc `=true`) được đặt — chỉ dành
   cho local smoke khi chưa có bản ghi published (hiện 0). Cơ chế cũ
   `HCP_ENFORCE_PUBLICATION_GATE` đã bỏ. Smoke 14/12 sau sửa: cổng bật
   (mặc định/`=0`) tra 17000 + tìm tên đều not found; cổng tắt tường
   minh trong `.env.local` thấy kết quả. **Không bao giờ đặt biến tắt
   ở deployment công khai**; launch cần đợt data publication thật.
2. **Rate limit in-memory** là local stand-in: reset khi restart, không
   chia sẻ giữa instance. `X-Forwarded-For` chỉ được tin khi
   `HCP_TRUST_PROXY=1` đặt tường minh cho deployment sau proxy đã
   sanitize header (F-M5); mặc định mọi client trực tiếp/local dùng
   chung bucket `local` — an toàn (header giả không mở bucket mới, đã
   smoke: bị chặn ở lượt 31, kèm XFF giả vẫn bị chặn) nhưng thô: sau
   proxy thật mà quên đặt cờ thì mọi khách chung một bucket. Trước
   launch: thay bằng rate limit của nền tảng hosting hoặc counter dùng
   chung + chốt cấu hình trusted proxy theo hosting thật; form
   anti-spam (honeypot) chưa có vì form là GET tra cứu, chưa có form
   ghi dữ liệu.
3. **Supabase chưa nối** — DB là Postgres local rebuild (stand-in,
   ADR-0002). Role đọc local `hcp_verify_ro` đi đường BYPASSRLS, không
   thừa kế `app_admin` (xem mục Chạy local); khi nối Supabase phải rà
   lại RLS theo §6.5 (public chỉ đọc dữ liệu đã publish) và không mang
   role BYPASSRLS lên môi trường công khai.
4. **Chưa deploy** — hosting thương mại vẫn chờ Owner quyết (spec §2.2).
5. SĐT/địa chỉ hiển thị theo contract §3/§6.1; đánh giá luật sư về SĐT
   cá nhân sole proprietor (§6.5) vẫn là cổng trước launch.
6. **Tên holder + địa chỉ đường phố — cổng launch bắt buộc, chưa quyết
   (F-M3).** Trang hiện "License holder" + địa chỉ đầy đủ theo contract
   Sprint 02 §3, trong khi `v_public_licenses` (Sprint 01) cố ý không
   expose holder name và address_line1/2. Hai chuẩn mâu thuẫn chưa được
   quyết; **người quyết: Owner + luật sư, trước public launch**. Chưa
   quyết thì không launch. Nếu quyết theo view thì bỏ holder/street
   khỏi `MATCH_COLUMNS` (`lib/lookup-sql.ts`) và trang; nếu giữ theo
   contract thì ghi lý do + rà view cho nhất quán. Sprint 03 sửa QA
   không tự đổi hiển thị này.
7. Chưa có sitemap/schema/guide — ngoài phạm vi Việc 2 Sprint 03.

## Bằng chứng smoke test 14/12/2026 (dev server + curl, HTML SSR không JS)

DB rebuild local: 43.980 giấy phép (điện 12.052 active + 2.015 expired,
HVAC 18.641 + 1.856, RMP 8.743 + 673), `status_as_of` 2026-12-14,
0 bản ghi data-published. Mẫu Sprint 02 còn đúng trên DB lần này:

| Ca | URL | Kết quả |
|---|---|---|
| Trang chủ | `/` | 200, H1 + CTA sang `/verify/` |
| Verify trống | `/verify/` | 200, form + giải thích expired không ẩn |
| Active/inferred | `/verify/?q=17000&trade=electrical` | 200, 1 match, "Status inferred from expiration date", active/inferred, hết hạn 2027-07-31, display_note "…our copy of the TDLR license file (loaded 2026-12-14; status inferred as of that date)…" + link TDLR |
| Expired | `/verify/?q=17019&trade=electrical` | 200, "Expired — expired on 2026-07-02", không phải not found |
| Not found | `/verify/?q=99999&trade=electrical` | 200, guidance "does not prove the contractor is unlicensed" + link .gov |
| Số thiếu trade | `/verify/?q=17000` | 200, nhắc chọn trade, không query DB |
| RMP authority-confirmed | `/verify/?q=35508&trade=plumbing` | 200, "Authority-confirmed status", display_note "…source status field in our copy of the TSBPE license file (loaded 2026-12-14; status as of that date)…" + link tsbpe.texas.gov |
| Tên ambiguous + cap | `/verify/?q=TDINDUSTRIES%20INC` | 200, 22 matching licenses / 22 businesses, hiện 20 card, guidance "first 20 of 22", có match expired hiện rõ |
| Tên quá ngắn | `/verify/?q=a`, `/verify/?q=ab` | 200, guidance "Enter at least 3 characters…", không query DB |
| Rate limit | lặp tra 99999 (server mới) | 30 lượt được tính, lượt 31 bị chặn "Too many lookups"; request tiếp theo kèm `X-Forwarded-For` giả (không đặt `HCP_TRUST_PROXY`) **vẫn bị chặn** |
| Publication gate bật (mặc định) | `HCP_DISABLE_PUBLICATION_GATE=0`, tra 17000 + tìm TDINDUSTRIES | đều not found (0 bản ghi published) — fail-closed đúng |
| Publication gate tắt tường minh | `HCP_DISABLE_PUBLICATION_GATE=1` trong `.env.local` | các ca trên thấy kết quả bình thường |

Bảng smoke cập nhật sau sửa QA 14/12/2026 (production build `next
start`, curl HTML SSR; server đã tắt sau smoke). Không nhãn "Verified"
trên trang hiển thị nào trong các ca smoke. `npm run build` PASS
(Next 16.5.1, `/verify` là ƒ dynamic SSR, `/` static). Unit test app
21/21 pass, etl 84/84 pass.

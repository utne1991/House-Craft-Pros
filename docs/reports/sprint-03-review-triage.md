# Sprint 03 — Triage hàng đợi review cluster đang giữ (held cluster)

**Ngày:** 14/12/2026 · **Phạm vi:** LOCAL, $0, chỉ đọc (SELECT) · **Trạng thái:**
đã đếm + phân loại ưu tiên, **không quyết định cluster nào**. Không chạy
`review-cli --decide`, không `--confirm`, không ghi DB. Kiểm chứng tại thời
điểm viết: `dedupe_decisions` có **0** row `decided_by LIKE 'human:%'` và
`audit_logs` có **0** row `action LIKE 'review%'` — toàn bộ 1.490 decision
rows đều của ETL (`decided_by = 'etl'`).

Báo cáo này là bản triage cho người review; định dạng hàng đợi gốc ở
`docs/reports/sprint-02-review-queue.md`, logic hàng đợi ở `etl/src/review.ts`
+ `etl/src/review-cli.ts`.

## 0. Dữ liệu đo và định nghĩa đếm

DB local `housecraftpros` (Postgres 16) đã rebuild ở Việc 1 Sprint 03 từ CSV
gốc 24/11/2026. Ba run trong `ingestion_runs` (đều `succeeded`):

| Run (theo thứ tự load) | Giấy phép loaded | SHA-256 file nguồn |
|---|---:|---|
| `tdlr-electrical` | 14.067 | `25361ca79fde15ce314348dce12a77e8d8341176121c9dd1b11a9ced138edc14` |
| `tdlr-hvac` | 20.497 | `b19ee4a3f68cd6047054bccc7313f564d0d7e2e9969f70e1003113dbb6e5a828` |
| `tsbpe-rmp` | 9.416 | `34dda03e5db6df73e905a2cf14e165100127470f9de0bebc94d49392a9035c95` |
| **Tổng** | **43.980** | businesses trong DB: **43.841** |

Định nghĩa dùng xuyên suốt báo cáo (phân biệt rõ hai đơn vị đếm):

- **Decision row**: một dòng trong `dedupe_decisions`. Một cluster (một
  `cluster_key` = tên doanh nghiệp đã chuẩn hoá) có thể có nhiều row, vì mỗi
  run nguồn chạy dedupe riêng và cluster tách nhóm (split) sinh thêm row.
  Tổng: **1.490 rows / 1.446 cluster phân biệt** (1.406 cluster có 1 row,
  36 cluster có 2 rows, 4 cluster có 3 rows).
- **Cluster theo verdict hiện hành (latest decision)**: row mới nhất của
  cluster theo `decided_at DESC`, tie-break ưu tiên `held_ambiguous` rồi
  `id DESC` — đúng quy tắc `review.ts` sau sửa Sprint 03 (xem §3.4). Hàng đợi
  review = cluster có latest = `held_ambiguous`.
- **Giấy phép / businesses "live" của một cluster**: đếm qua
  `businesses.normalized_name = cluster_key` tại thời điểm đo (cách
  `showCluster` trong `review.ts` lấy dữ liệu), không phải
  `cardinality(license_ids)` của decision row cũ.

## 1. Số lượng theo verdict state

### 1.1. Theo latest decision (verdict hiện hành của từng cluster)

| Latest decision | Cluster | Giấy phép live | Businesses live | Ý nghĩa |
|---|---:|---:|---:|---|
| `held_ambiguous` | **965** | **2.348** | 2.342 | **Hàng đợi chờ người review** |
| `rejected_no_merge` | 353 | 874 | 873 | ETL đã quyết không merge (bằng chứng xung đột); không nằm trong hàng đợi |
| `merged` | 128 | 338 | 206 | Đã merge trên bằng chứng phone/address hoặc cross-source reuse |
| **Tổng** | **1.446** | 3.560 | 3.421 | |

Số đo độc lập này khớp số Việc 1 báo (hàng đợi 965 cụm / 2.348 giấy phép).
Kiểm chứng chéo: `node etl/src/review-cli.ts --list --limit 3` trả về đúng
các cluster đầu hàng đợi (chỉ đọc).

### 1.2. Theo decision rows (toàn bộ lịch sử ETL, không phải verdict hiện hành)

| Decision | Rows | Cluster từng có decision này | License IDs trong các row |
|---|---:|---:|---:|
| `held_ambiguous` | 992 | 982 | 2.239 |
| `rejected_no_merge` | 363 | 362 | 861 |
| `merged` | 135 | 135 | 274 |
| **Tổng** | **1.490** | — (cluster có thể xuất hiện ở nhiều dòng) | — |

Thành phần row bên trong từng nhóm latest (đây là chỗ "rows ≠ cluster"):

| Nhóm latest | Cluster | Tổng rows của các cluster này | held rows | rejected rows | merged rows |
|---|---:|---:|---:|---:|---:|
| `held_ambiguous` (hàng đợi) | 965 | 982 | 975 | 1 | 6 |
| `merged` | 128 | 148 | 12 | 8 | 128 |
| `rejected_no_merge` | 353 | 360 | 5 | 354 | 1 |

Chi tiết đáng chú ý cho người review:

- 975 held rows nằm trong 965 cluster hàng đợi: 955 cluster có 1 held row,
  **10 cluster có 2 held rows** (một từ run HVAC, một từ run RMP — cùng tên
  chuẩn hoá xuất hiện ở hai nguồn).
- 6 cluster trong hàng đợi đã có sẵn một nhóm con được merge trên bằng chứng
  (có merged row), 1 cluster có rejected row cũ — phần còn lại vẫn đang chờ.
  Khi `--show` các cluster này sẽ thấy business trạng thái `merged` lẫn trong
  cluster; quyết định merge của người review sẽ dồn **toàn bộ** giấy phép live
  cùng `normalized_name` vào một business.
- Businesses trong hàng đợi theo `dedupe_status`: `ambiguous_held` 2.180,
  `single` 156 (nằm trong 141 cluster — giấy phép từ nguồn mà tên đó là duy
  nhất trong run của nó, nhưng trùng tên với cluster held ở nguồn khác),
  `merged` 6 (trong 6 cluster). Chỉ 6 cluster hàng đợi có số businesses ≠ số
  giấy phép (business merged đang giữ 2 giấy phép).

## 2. Phân bố hàng đợi (965 cluster / 2.348 giấy phép)

### 2.1. Kích thước cluster (giấy phép live / cluster)

| Giấy phép/cluster | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 11 | 12 | 13 | Tổng |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Cluster | 715 | 165 | 45 | 26 | 5 | 4 | 1 | 2 | 1 | 1 | 965 |
| Giấy phép | 1.430 | 495 | 180 | 130 | 30 | 28 | 8 | 22 | 12 | 13 | 2.348 |

Gộp theo bucket: size 2 = 715 cluster (74,1%), size 3 = 165, size 4 = 45,
size 5+ = 40 cluster / 243 giấy phép. Để đối chiếu, hai nhóm ngoài hàng đợi
nhỏ hơn hẳn: latest `rejected_no_merge` có 255/64/24/10 cluster ở bucket
2/3/4/5+; latest `merged` có 74/38/10/6.

### 2.2. Theo nghề

Cluster có thể chứa nhiều nghề (tên trùng giữa các nguồn). Đếm theo tổ hợp
nghề của giấy phép live trong cluster:

| Tổ hợp nghề | Cluster | Giấy phép |
|---|---:|---:|
| hvac | 628 | 1.388 |
| plumbing | 188 | 394 |
| hvac+plumbing | 73 | 263 |
| electrical+hvac | 51 | 176 |
| electrical+hvac+plumbing | 22 | 118 |
| electrical+plumbing | 3 | 9 |
| electrical (thuần) | 0 | 0 |

- **149 cluster đa nghề** (15,4%), 816 cluster đơn nghề. Không có cluster
  electrical thuần trong hàng đợi: mọi cluster điện tách nhóm đều có bằng
  chứng xung đột nên thành `rejected_no_merge` ngay trong run điện (run điện:
  256 rejected, 0 held — xem §3.2).
- Đếm "chạm nghề" (cluster đa nghề tính vào từng nghề): hvac 774 cluster /
  1.741 giấy phép; plumbing 286 / 528; electrical 76 / 79.

### 2.3. Theo trạng thái giấy phép trong cluster

| Thành phần trạng thái | Cluster | Giấy phép | Trong đó active | Trong đó expired |
|---|---:|---:|---:|---:|
| Toàn active | 729 | 1.726 | 1.726 | 0 |
| Trộn active + expired | 229 | 607 | 368 | 239 |
| Toàn expired | 7 | 15 | 0 | 15 |
| **Tổng** | **965** | **2.348** | **2.094 (89,2%)** | **254** |

Không có trạng thái nào khác ngoài active/expired trong hàng đợi. Lưu ý độ
tin cậy: trạng thái của giấy phép TDLR (electrical + hvac: 68+11 và
1.558+183) là `inferred` từ ngày hết hạn, chỉ plumbing (468 active + 60
expired) là `authority-confirmed` từ nguồn TSBPE. Ngày hết hạn trong hàng đợi
trải từ 2024-11-30 đến 2028-01-22, không giấy phép nào thiếu ngày hết hạn.

### 2.4. Theo county

County lấy từ `businesses.county` của các business live trong cluster
(2.318/2.342 business có county; 24 business thiếu):

| Số county phân biệt trong cluster | 0 | 1 | 2 | 3 | 4 | 5 | 6–9 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Cluster | 1 | 511 | 382 | 54 | 8 | 5 | 4 |

**453 cluster trải ≥2 county** (46,9%) — hoặc là chuỗi/chi nhánh cùng một
doanh nghiệp, hoặc là các doanh nghiệp khác nhau trùng tên ở các vùng khác
nhau; county một mình không quyết được, nhưng là tín hiệu triage mạnh.
County xuất hiện nhiều nhất (cluster chạm county đó; cluster đa county tính
vào từng county): HARRIS 186, DALLAS 125, BEXAR 91, TARRANT 83, TRAVIS 59,
OUT OF STATE 52, COLLIN 47, DENTON 42, MONTGOMERY 36, FORT BEND 33,
WILLIAMSON 31, HIDALGO 30, LUBBOCK 28, EL PASO 23, SMITH 22.

### 2.5. Bằng chứng liên hệ sẵn có trong DB (quyết định được đến đâu)

Đây là giới hạn triage lớn nhất. Trong 2.342 business của hàng đợi: chỉ 262
có phone, 266 có address/city/ZIP, 2.318 có county. Theo cluster:

| Bằng chứng trong cluster | Cluster |
|---|---:|
| Không business nào có phone **và** không business nào có address | **712 (73,8%)** |
| Một số business có phone + address, số còn lại không | 251 |
| Không phone nhưng một số có address | 2 |
| Mọi business đều có phone/address | 0 |

Nguyên nhân theo nghề (giấy phép hàng đợi mà business của nó có bằng chứng):
electrical 79/79 có phone+address; plumbing 189/528 có phone, 193/528 có
address; **hvac 0/1.741 có phone/address/city** (file nguồn HVAC không có các
trường này theo thiết kế — chỉ có county, và 1.718/1.741 có county). Toàn DB
cũng vậy: hvac 0/20.497 có phone/address; plumbing 4.724/9.416 có phone;
electrical 14.061/14.067 có phone. Nghĩa là với ~3/4 hàng đợi, DB hiện tại
**không chứa bằng chứng để phân giải** — người review phải dựa vào nguồn
ngoài (tra cứu .gov, gọi điện xác minh) hoặc để nguyên trong hàng đợi.

## 3. Đối chiếu ba con số: 1.355 / 965 / 965

### 3.1. Ba mốc

| Mốc | Dữ liệu đầu vào | Decision rows held / rejected / merged | Hàng đợi live |
|---|---|---|---|
| (a) Sprint 01 (25/11) | File tươi 25/11 sáng: 14.066 / 20.498 / 9.412 = 43.976 | 994 / 361 / 78 | chưa có workflow review; báo cáo gọi 994+361 = **1.355** là "clusters held back" |
| (b) Sprint 02 (25/11) | File tươi 25/11 muộn hơn: 14.067 / 20.500 / 9.413 = 43.980 | 994 / 361 / 136 | **965 cluster / 2.348 giấy phép**; latest rejected 355 cluster |
| (c) Sprint 03 (14/12, đo lại ở đây) | CSV gốc 24/11: 14.067 / 20.497 / 9.416 = 43.980 | 992 / 363 / 135 | **965 cluster / 2.348 giấy phép**; latest rejected 353 cluster |

Hai lưu ý thuật ngữ: con số 1.355 của Sprint 01 là **decision rows**
held+rejected, không phải cluster phân biệt (báo cáo Sprint 01 gọi là
"clusters" — QA Sprint 01 đã sửa cách diễn đạt về giấy phép nhưng tên gọi
này còn nguyên). Và merged rows tăng 78 → 136 ở Sprint 02 không phải do dữ
liệu: Sprint 02 bắt đầu ghi row cho cross-source reuse (57 rows) + 1 merged
in-run; Sprint 03 có 135 = 78 in-run (59 same-phone + 18 same-address + 1
khác) + 57 reuse.

### 3.2. Vì sao held −2, rejected +2 mà tổng held+rejected giữ nguyên 1.355

Bằng chứng truy vấn được, theo từng run nguồn. Cột "held+rejected" của
Sprint 01/02 lấy từ bảng per-source trong hai báo cáo (cột ghi "Held" nhưng
cộng lại đúng bằng held+rejected rows: 256+774+325 = 1.355 và
256+775+324 = 1.355); cột Sprint 03 đo trực tiếp từ DB hiện tại:

| Run | Sprint 01 held+rej | Sprint 02 held+rej | Sprint 03 held | Sprint 03 rejected | Sprint 03 held+rej |
|---|---:|---:|---:|---:|---:|
| tdlr-electrical | 256 | 256 | 0 | 256 | 256 |
| tdlr-hvac | 774 | 775 | 773 | 0 | 773 |
| tsbpe-rmp | 325 | 324 | 219 | 107 | 326 |
| **Tổng** | **1.355** | **1.355** | **992** | **363** | **1.355** |

Cơ chế (đọc từ `etl/src/dedupe.ts`, không đổi từ commit Sprint 01 —
`git log -- etl/src/dedupe.ts` chỉ có một commit; thay đổi Sprint 03 chỉ ở
`review.ts`): trong một run, mỗi cluster tên ≥2 giấy phép mà không merge hết
được trên bằng chứng sinh **đúng một** row held XOR rejected — rejected khi
có bằng chứng xung đột (phone/address khác nhau), held khi chỉ trùng tên.
Riêng HVAC: file nguồn không có phone/address nên không bao giờ có xung đột
cũng không bao giờ merge — mọi cluster tên HVAC ≥2 đều là held, rejected
HVAC = 0 về cấu trúc ở mọi phiên bản dữ liệu.

Từ đó phân rã chính xác chênh lệch Sprint 02 → Sprint 03:

- **HVAC held: 775 → 773 (−2).** File HVAC 24/11 (20.497 dòng) có ít hơn 2
  cluster tên ≥2 giấy phép so với file 25/11 (20.500 dòng) — giấy phép bị
  gỡ/đổi tên giữa hai ngày nguồn làm tan 2 cluster.
- **Ngoài HVAC, held không đổi, rejected +2:** held ngoài HVAC = 994−775 =
  219 (Sprint 02) và 992−773 = 219 (Sprint 03); rejected toàn bộ nằm ngoài
  HVAC nên 361 → 363 là +2 ở điện+RMP, và held+rejected ngoài HVAC tăng
  580 → 582, trong đó run điện giữ nguyên 256 nên phần tăng của
  held+rejected nằm ở run RMP (324 → 326; file RMP 24/11 có 9.416 dòng,
  nhiều hơn file 25/11 3 dòng). Báo cáo Sprint 02 không công bố tách
  held/rejected riêng cho run điện và run RMP nên không chứng minh được
  +2 rejected thuộc run nào trong hai run này — chỉ chứng minh được tổng
  ngoài HVAC.
- Tổng held+rejected giữ nguyên 1.355 vì −2 (HVAC) và +2 (RMP) triệt tiêu
  nhau — **không phải** hai cluster "lật" từ held sang rejected. Đây là hệ
  quả của việc ba mốc dùng ba phiên bản file nguồn khác nhau (SHA và số dòng
  ở bảng §3.1 đều khác), trong khi logic dedupe không đổi.

Giới hạn bằng chứng, ghi rõ: DB Sprint 01/02 không còn để đối chiếu từng
cluster, nên không nêu tên được chính xác các cluster HVAC/RMP gây chênh
lệch; phân rã theo run ở trên là mức chi tiết tối đa chứng minh
được từ báo cáo đã công bố + DB hiện tại. Đối chiếu Sprint 01 → Sprint 03
cùng cách: HVAC held 774 → 773 (−1), held ngoài HVAC 220 → 219 (−1),
rejected 361 → 363 (+2), tổng vẫn 1.355.

Một hệ quả kiểm chứng được nữa: held+rejected rows phủ 3.100 license IDs
phân biệt ở Sprint 03 (held 2.239 + rejected 861, không chồng lấn), so với
3.099 ở Sprint 01 — lệch +1, cùng chiều với việc file RMP 24/11 nhiều dòng
hơn.

### 3.3. Vì sao hàng đợi là 965 chứ không phải 992 (hay 994)

992 là held **rows**; hàng đợi đếm **cluster** có latest = held:

```
992 held rows
= 975 rows thuộc 965 cluster hàng đợi (955 cluster × 1 row + 10 cluster × 2 rows)
+  12 rows thuộc 12 cluster mà decision sau đó là merged
+   5 rows thuộc  5 cluster mà decision sau đó là rejected_no_merge
```

Cả 17 held rows ngoài hàng đợi đều thuộc run HVAC; decision lật verdict đến
từ run RMP chạy sau (cross-source reuse merge hoặc bằng chứng xung đột ở
nguồn ống nước trên cùng tên chuẩn hoá). Sprint 02 cùng cấu trúc với số
14 + 5 thay vì 12 + 5 (975 + 14 + 5 = 994): phần hàng đợi 975 rows / 965
cluster / 2.348 giấy phép **giống hệt** ở Sprint 02 và Sprint 03, toàn bộ
chênh lệch −2 held rows nằm ngoài hàng đợi (cluster held-rồi-merged giảm
14 → 12). Phân bố kích thước hàng đợi chỉ xê dịch nhỏ giữa hai mốc
(size 3: 166 → 165; size 4: 44 → 45; size 5: 25 → 26; size 6: 6 → 5; còn
lại giữ nguyên) và tổng giấy phép giữ nguyên 2.348.

### 3.4. Vai trò của sửa tie-break Sprint 03

Cluster tách nhóm sinh merged row cho nhóm con có bằng chứng và held row cho
phần còn lại **trong cùng transaction** nên hai row trùng `decided_at`. Quy
tắc cũ (tie-break `id DESC`, id là UUID ngẫu nhiên) trên chính DB hiện tại
cho hàng đợi **962** cluster; quy tắc mới (ưu tiên held khi trùng timestamp)
cho **965** — đúng 3 cluster chuyển từ latest=merged sang latest=held, các
nhóm còn lại không đổi (đo bằng cách chạy cả hai quy tắc trên cùng dữ liệu).
12 cluster có ≥2 decision tại timestamp lớn nhất; trong đó 4 cluster latest
là held nhờ tie-break mới. Sửa này không tạo/xoá decision row nào — nó chỉ
quyết định cluster nào còn nằm trong hàng đợi, và là lý do số 965 đo lại
được ổn định thay vì phụ thuộc UUID.

## 4. Danh sách ưu tiên cho người review

### 4.1. Tiêu chí xếp tầng (áp tuần tự, mỗi cluster thuộc đúng một tầng)

Ưu tiên theo thiệt hại nếu merge sai + mức độ người dùng nhìn thấy: cluster
lớn và đa nghề trước (một quyết định sai lan ra nhiều giấy phép/nghề), giấy
phép active trước expired, cluster nhỏ toàn active là phần "rẻ" làm sau theo
lô, toàn expired để cuối.

| Tầng | Tiêu chí | Cluster | Giấy phép | Active |
|---|---|---:|---:|---:|
| P1 | size ≥5 | 40 | 243 | 219 |
| P2 | đa nghề, size 3–4 | 122 | 398 | 359 |
| P3 | đơn nghề size 3–4, toàn active | 62 | 196 | 196 |
| P4 | đơn nghề size 3–4, có expired | 26 | 81 | 52 |
| P5 | size 2, toàn active | 559 | 1.118 | 1.118 |
| P6 | size 2, trộn active/expired | 150 | 300 | 150 |
| P7 | còn lại (toàn expired, size 2) | 6 | 12 | 0 |
| | **Tổng** | **965** | **2.348** | **2.094** |

(Cluster toàn expired tổng cộng 7; một cluster nằm ở tầng cao hơn theo kích
thước nên P7 chỉ còn 6.)

### 4.2. Top 30 cluster đầu hàng đợi

Sắp xếp: số giấy phép giảm dần → số active giảm dần → số nghề giảm dần → số
businesses giảm dần → `cluster_key` tăng dần. Cả 40 cluster P1 nên được
review trước; bảng dưới là 30 đầu theo thứ tự trên (10 cluster size 5 còn lại
cùng tầng P1, thứ tự giữa chúng là quy ước sắp xếp chứ không phải khác biệt
rủi ro). Chỉ ghi tên cluster + nghề + county + số giấy phép; không có số điện
thoại/địa chỉ đường phố trong báo cáo này.

| # | cluster_key | Giấy phép | Businesses | Nghề | Active/Expired | County |
|---:|---|---:|---:|---|---|---|
| 1 | johnson controls inc | 13 | 13 | hvac+plumbing | 12/1 | BEXAR, COMAL, DALLAS, EL PASO, HARRIS, JEFFERSON, TARRANT, TRAVIS |
| 2 | ies residential inc | 12 | 12 | electrical+hvac+plumbing | 12/0 | BEXAR, FORT BEND, HARRIS, JOHNSON, WILLIAMSON |
| 3 | southland industries | 11 | 11 | electrical+hvac+plumbing | 11/0 | BEXAR, DALLAS, GRAYSON, GUADALUPE, HARRIS, MCLENNAN, NUECES, TARRANT, TRAVIS |
| 4 | the brandt companies llc | 11 | 11 | electrical+hvac+plumbing | 8/3 | BOSQUE, DALLAS, GUADALUPE, HARRISON, MCLENNAN, NUECES, TRAVIS |
| 5 | trane u s inc dba trane | 8 | 8 | hvac | 8/0 | BEXAR, DALLAS, EL PASO, OUT OF STATE, TARRANT, TRAVIS |
| 6 | td industries | 7 | 7 | hvac+plumbing | 7/0 | BEXAR, DALLAS, TARRANT |
| 7 | transform sears home services llc | 7 | 7 | hvac | 7/0 | DALLAS, OUT OF STATE, TARRANT |
| 8 | northside independent school district | 7 | 6 | electrical+hvac | 6/1 | BANDERA, BEXAR |
| 9 | texas airsystems llc | 7 | 7 | hvac | 6/1 | DALLAS, FORT BEND, GUADALUPE, TRAVIS |
| 10 | the bosworth company ltd | 6 | 6 | electrical+hvac+plumbing | 6/0 | KENDALL, KERR, MIDLAND |
| 11 | polk mechanical company llc | 6 | 6 | hvac | 6/0 | DALLAS, HARRIS, HAYS |
| 12 | tdr contractors inc | 6 | 5 | hvac+plumbing | 5/1 | UPSHUR |
| 13 | alamo community college district | 6 | 6 | hvac | 5/1 | BEXAR |
| 14 | carrier corporation | 6 | 6 | hvac | 5/1 | DALLAS, FORT BEND, OUT OF STATE, TARRANT, WILLIAMSON |
| 15 | airco mechanical ltd | 5 | 5 | electrical+hvac+plumbing | 5/0 | BEXAR, TRAVIS, WILLIAMSON |
| 16 | cms mechanical services inc | 5 | 5 | electrical+hvac+plumbing | 5/0 | DENTON |
| 17 | lochridge priest inc | 5 | 5 | electrical+hvac+plumbing | 5/0 | HILL, MCLENNAN |
| 18 | weeks service company | 5 | 5 | electrical+hvac+plumbing | 5/0 | GALVESTON |
| 19 | a 1 refrigeration | 5 | 5 | electrical+hvac | 5/0 | DE WITT, JASPER, POTTER |
| 20 | colair inc | 5 | 5 | electrical+hvac | 5/0 | HIDALGO |
| 21 | cold snap inc | 5 | 5 | hvac+plumbing | 5/0 | GAINES |
| 22 | tfc mechanical llc | 5 | 5 | hvac+plumbing | 5/0 | COLLIN, MONTGOMERY, WALLER |
| 23 | trane u s inc | 5 | 5 | electrical+hvac | 5/0 | DALLAS, LUBBOCK, TRAVIS |
| 24 | victoria air conditioning ltd | 5 | 5 | hvac+plumbing | 5/0 | VICTORIA |
| 25 | wood air conditioning llc | 5 | 5 | hvac+plumbing | 5/0 | TITUS |
| 26 | a 1 air conditioning | 5 | 5 | hvac | 5/0 | BOSQUE, CAMERON, DALLAS, SCURRY |
| 27 | airtron llc | 5 | 5 | hvac | 5/0 | BEXAR, DALLAS, HARRIS, WILLIAMSON |
| 28 | davis air conditioning heating inc | 5 | 5 | hvac | 5/0 | BRAZORIA, FORT BEND |
| 29 | plumbing solutions | 5 | 5 | plumbing | 5/0 | BRAZORIA, ELLIS, HUNT, MONTGOMERY, VAL VERDE |
| 30 | allen s tri state mechanical inc | 5 | 5 | electrical+hvac+plumbing | 4/1 | POTTER |

Nhận xét triage (không phải quyết định): nhóm đầu bảng chủ yếu là tên doanh
nghiệp lớn nhiều chi nhánh trải nhiều county — khả năng cùng một doanh nghiệp
cao hơn mặt bằng, nhưng chính vì vậy merge sai cũng lan rộng nhất; vẫn phải
xác minh bằng chứng ngoài tên. Ngược lại các tên generic như
`plumbing solutions` (5 county rời nhau) hay `a 1 air conditioning` là dạng
trùng tên kinh điển của các doanh nghiệp khác nhau. Lưu ý `trane u s inc` và
`trane u s inc dba trane` là hai `cluster_key` khác nhau cùng trong hàng đợi
— công cụ review quyết từng key, không merge chéo key được (xem §6).

### 4.3. Cách người review xử lý (quy tắc Sprint 02, nhắc lại)

```bash
cd etl
node src/review-cli.ts --list --limit 50        # hàng đợi, cũ nhất trước
node src/review-cli.ts --show "<cluster_key>"   # giấy phép + businesses + bằng chứng
# Quyết định: chạy plan trước, xem kỹ, rồi mới --confirm
node src/review-cli.ts --decide "<cluster_key>" --decision merge --by <tên-người-review> --note "lý do"
node src/review-cli.ts --decide "<cluster_key>" --decision merge --by <tên-người-review> --note "lý do" --confirm
node src/review-cli.ts --decide "<cluster_key>" --decision keep-separate --by <tên-người-review> --note "lý do" --confirm
```

- `--by` bắt buộc (decision ghi `decided_by = 'human:<by>'`); không có
  `--confirm` thì lệnh chỉ in plan, không ghi gì.
- **merge** chỉ khi bằng chứng cho thấy một doanh nghiệp (cùng cơ sở/phone/
  address đã xác minh, ví dụ qua gọi điện hoặc nguồn chính thức) — không bao
  giờ chỉ dựa vào tên, đó chính là điều ETL đã từ chối làm.
- **keep-separate** khi bằng chứng cho thấy các doanh nghiệp khác nhau.
- Bằng chứng chưa đủ thì **không quyết** — để cluster trong hàng đợi và ghi
  lại điều gì sẽ phân giải được (ví dụ một cuộc gọi xác minh). Với 712
  cluster không có phone/address trong DB (§2.5), đây sẽ là kết cục thường
  gặp nếu không tra cứu nguồn ngoài.
- Không quyết hàng loạt theo lô mà không xem từng cluster; cluster đã quyết
  không quyết lại được qua công cụ.

## 5. Ước lượng công sức review tay (ước lượng, không phải số đo)

Giả định ghi rõ: thời gian trung bình cho một cluster gồm mở `--show`, đối
chiếu bằng chứng trong DB, tra cứu nhanh nguồn ngoài khi cần, và ghi quyết
định kèm `--note`. Hai cách ước lượng:

**Theo kích thước** (cluster lớn tốn thời gian hơn):

| Nhóm | Cluster | Giả định phút/cluster | Giờ |
|---|---:|---:|---:|
| size 2 | 715 | 3 | 35,8 |
| size 3–4 | 210 | 6 | 21,0 |
| size 5+ | 40 | 15 | 10,0 |
| **Tổng 965** | | | **≈ 66,8 giờ** (~8,3 ngày công 8 giờ) |

**Phẳng theo phút/cluster** để nhạy cảm: 2 phút → 32,2 giờ; 5 phút → 80,4
giờ; 10 phút → 160,8 giờ.

Riêng P1+P2 (162 cluster, 641 giấy phép — phần rủi ro/ảnh hưởng cao nhất):
ước lượng ≈ 22 giờ theo giả định trên (40×15 + 122×6 phút). Cảnh báo: các
ước lượng này giả định quyết được bằng DB + tra cứu nhanh. Với 712 cluster
không có bằng chứng liên hệ trong DB, nếu chính sách yêu cầu gọi điện xác
minh từng cluster thì thời gian thực tế cao hơn nhiều và một phần cluster sẽ
kết thúc ở trạng thái "chưa đủ bằng chứng, để lại hàng đợi" — phần đó không
ước lượng được từ dữ liệu hiện có.

## 6. Known gaps — phần chưa triage được / dữ liệu thiếu để quyết

1. **HVAC không có phone/address/city/ZIP theo thiết kế nguồn** (0/20.497
   toàn DB; 0/1.741 trong hàng đợi). 712/965 cluster không có bất kỳ bằng
   chứng liên hệ nào trong DB; 628 cluster hvac thuần chỉ phân giải được
   bằng county + tên. Đây là giới hạn dữ liệu, không phải lỗi ETL, và là lý
   do phần lớn hàng đợi không quyết được chỉ từ DB.
2. **Plumbing chỉ ~50% có phone/address** (toàn DB 4.724/9.416 có phone;
   trong hàng đợi 189/528 giấy phép). Electrical gần như đầy đủ
   (14.061/14.067) nhưng cũng vì vậy cluster điện thuần không còn trong hàng
   đợi — phần điện còn lại đều là đa nghề.
3. **Không có snapshot DB Sprint 01/02** nên không nêu tên được từng cluster
   gây chênh lệch ±2; đối chiếu ở §3 dừng ở mức phân rã theo run, là mức tối
   đa chứng minh được.
4. **Trạng thái giấy phép TDLR là `inferred`** từ ngày hết hạn, không phải
   xác nhận của cơ quan cấp; chỉ plumbing là `authority-confirmed`. Tầng ưu
   tiên theo active/expired thừa hưởng giới hạn này.
5. **County là tín hiệu yếu hai chiều**: 453 cluster đa county có thể là
   chuỗi cùng doanh nghiệp hoặc trùng tên khác vùng; 511 cluster một county
   vẫn có thể là nhiều doanh nghiệp. 52 cluster chạm county `OUT OF STATE`,
   1 cluster không có county nào, 24 business trong hàng đợi thiếu county.
6. **Tên generic / ngắn**: 116 cluster có `cluster_key` dài ≤12 ký tự, 5
   cluster key một từ — trùng tên ở nhóm này ít giá trị bằng chứng nhất.
   Ngược lại, biến thể DBA/tên pháp lý của cùng một doanh nghiệp tạo các
   `cluster_key` riêng (ví dụ hai key Trane ở §4.2) mà công cụ review không
   gộp chéo được; triage này không đo được mức độ phân mảnh đó.
7. **353 cluster latest `rejected_no_merge` chưa được triage lại**: ETL quyết
   trên xung đột phone (353 rows) hoặc address (10 rows); một phần có thể là
   cùng doanh nghiệp đổi số điện thoại. Công cụ review không mở lại được các
   cluster này (cần decision trực tiếp trong DB theo quy tắc Sprint 02) —
   ngoài phạm vi triage này, chỉ ghi nhận số lượng.
8. **Không dùng danh tính chủ giấy phép (holder) để triage** trong báo cáo
   này (tránh PII); người review xem `--show` tại máy local khi quyết định.
   Báo cáo cũng không chứa số điện thoại/địa chỉ đường phố theo hard rule.

## 7. Cách đếm lại (cho QA kiểm chứng)

Mọi số trong báo cáo từ truy vấn SELECT trên DB `housecraftpros` ngày
14/12/2026, read-only qua `su postgres -c "psql -d housecraftpros ..."`.
CTE lõi dùng cho mọi bảng theo verdict:

```sql
WITH latest AS (
  SELECT DISTINCT ON (cluster_key) cluster_key, decision AS latest_decision
  FROM dedupe_decisions
  ORDER BY cluster_key, decided_at DESC,
           (decision = 'held_ambiguous') DESC, id DESC
)
-- hàng đợi: SELECT ... FROM latest WHERE latest_decision = 'held_ambiguous'
-- giấy phép/businesses live: JOIN businesses b
--   ON b.normalized_name = latest.cluster_key
--   JOIN licenses l ON l.business_id = b.id
```

Các kiểm tra chéo đã chạy: tổng cluster theo latest = 1.446 = số
`cluster_key` phân biệt; held rows phân rã 975 + 12 + 5 = 992; phân bố kích
thước cộng đúng 965 cluster / 2.348 giấy phép; tầng ưu tiên P1–P7 cộng đúng
965; quy tắc tie-break cũ cho 962 so với 965 của quy tắc mới trên cùng dữ
liệu; `review-cli --list --limit 3` khớp đầu hàng đợi. Không có lệnh ghi nào
được chạy trong quá trình triage này.

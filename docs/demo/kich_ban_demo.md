# Kịch bản demo CareFlow (bảo vệ đồ án)

**Mục tiêu:** trình diễn trọn chuỗi đóng góp của đề tài trên **một luồng nghiệp vụ liền mạch**, từ lúc khách gửi yêu cầu đến khi KPI thay đổi, chạy trên kiến trúc chính `React → FastAPI → PostgreSQL → AI/DSS/OR-Tools`.

**Phiên bản demo:** nhánh `main` hiện tại, tức tag `careflow-app-v1.0` (Cổng khách hàng, kiểm tra ràng buộc dùng chung, API bắt đầu ca, khóa địa chỉ theo hồ sơ) cộng phần đăng nhập JWT, phân quyền theo vai trò và trang nhân viên `/staff`. So với tag `thesis-experiments-final` (`0d45975`), các bản này chỉ đổi tầng API, frontend, test và tài liệu; các module thực nghiệm, mô hình và kết quả giống hệt (CI chạy `verify_experiments.py` xanh). Báo cáo vẫn trích theo tag `careflow-app-v1.0`.

**Thời lượng dự kiến:** 13–16 phút · **Vai trò:** khách hàng `cust1` (Cổng khách hàng), điều phối viên `coordinator1`, nhân viên được phân công (`staffN`) · mật khẩu chung `123456`

| Bước | Nội dung | Đóng góp minh họa | Thời gian |
|---|---|---|---|
| 0 | Chuẩn bị môi trường | Tái lập | trước giờ demo |
| Mở đầu | Đăng nhập theo vai trò | Xác thực JWT, phân quyền | 1 phút |
| 1 | Khách gửi yêu cầu trên Cổng khách hàng | Tiếp nhận nghiệp vụ, lưu CSDL | 1,5 phút |
| 2 | AI dự báo thời lượng | AI Duration Prediction | 1,5 phút |
| 3 | Lọc ràng buộc cứng H1–H6 và DSS Top-K | Constraint-aware Scheduling + Explainable DSS | 2 phút |
| 4 | Điều phối viên override / xác nhận | Human-in-the-loop | 2 phút |
| 5 | OR-Tools tối ưu toàn ngày | Global Optimization | 2 phút |
| 6 | Dispatch Board / Map | Trực quan hóa lịch và tour | 2 phút |
| 7 | Nhân viên bắt đầu và hoàn thành ca trên `/staff`, ghi Actual Duration | Khép vòng dữ liệu | 1,5 phút |
| 8 | Dashboard KPI | Evaluation / quản trị | 1,5 phút |

---

## Bước 0. Chuẩn bị (làm trước buổi demo 1 ngày và lặp lại sáng hôm demo)

1. Dùng nhánh `main` mới nhất: `git checkout main && git pull`. Số liệu thực nghiệm vẫn trích từ tag `thesis-experiments-final`.
2. Bật PostgreSQL, rồi trong `backend/`:
   ```bash
   alembic upgrade head
   python scripts/seed_database.py      # seed lại để 5 yêu cầu chờ nằm ở "ngày mai"
   python -m uvicorn app.main:app --port 8000
   ```
3. Trong `frontend/`: `npm run dev`.
4. Mở sẵn 3 cửa sổ trình duyệt **tách biệt phiên đăng nhập**. Token lưu trong `localStorage` theo từng trình duyệt, nên hai tab thường của cùng một cửa sổ sẽ dùng chung một tài khoản. Dùng một cửa sổ thường và một cửa sổ ẩn danh, hoặc hai trình duyệt khác nhau (ví dụ Chrome và Edge):
   - Cửa sổ A (ví dụ Chrome thường): http://localhost:3000 → đăng nhập `cust1` → Cổng khách hàng (bước 1, theo dõi trạng thái ở bước 4 và 7)
   - Cửa sổ B (ví dụ Chrome ẩn danh): http://localhost:3000 → đăng nhập `coordinator1` → giao diện điều phối (bước 2–6 và 8)
   - Cửa sổ C (ví dụ Edge): dùng ở bước 7 để đăng nhập tài khoản nhân viên được phân công → `/staff`
5. Ghi lại ngày mai theo định dạng `YYYY-MM-DD` (ký hiệu `<NGAY_MAI>` bên dưới). Ca làm của nhân viên seed là 07:30–11:30 và 13:30–17:30, nên khung giờ sáng 08:00–10:00 luôn có ứng viên.
6. Chạy thử toàn bộ kịch bản một lần, rồi seed lại để về trạng thái sạch.
7. **Bắt buộc seed lại trong vòng vài ngày trước buổi demo.** Seed tạo ca làm cho nhân viên 14 ngày kể từ ngày chạy; quá 14 ngày, mọi phân công đều bị từ chối với lỗi H3 ("nằm ngoài ca làm việc đăng ký"). Nhân viên nghỉ Chủ nhật và Cổng khách hàng không cho chọn Chủ nhật, nên đừng seed vào thứ Bảy: khi đó "ngày mai" là Chủ nhật và 5 yêu cầu seed sẽ không có ứng viên khả thi.

**Ảnh chụp dự phòng:** chụp sẵn kết quả từng bước vào `docs/screenshots/demo/` (01 … 08) phòng khi mạng hoặc máy lỗi trong buổi bảo vệ.

---

## Mở đầu. Đăng nhập theo vai trò

**Thao tác:**
1. Cửa sổ A: mở http://localhost:3000. Hệ thống tự chuyển tới `/login`. Bấm `cust1` trong khối **"Tài khoản demo (mật khẩu 123456)"** để điền sẵn tên đăng nhập, nhập mật khẩu `123456`, Enter. Hệ thống chuyển tới Cổng khách hàng `/portal`, header hiện tên khách hàng (Lê Thị Kim) và nút **Đăng xuất**.
2. Cửa sổ B: đăng nhập `coordinator1` / `123456`, hệ thống chuyển tới `/overview`.
3. (Tùy chọn, 20 giây) Ở cửa sổ A gõ thẳng http://localhost:3000/overview: hệ thống đưa khách hàng về lại `/portal`. Nhập sai mật khẩu ở màn hình đăng nhập: báo "Tên đăng nhập hoặc mật khẩu không chính xác".

**Lời thuyết minh:** "Mọi API nghiệp vụ đều yêu cầu token JWT và kiểm tra vai trò. Khách hàng chỉ thấy và tạo yêu cầu của chính mình, nhân viên chỉ thao tác ca của mình, quản lý chỉ xem. Gọi API của vai trò khác, hoặc dữ liệu của người khác, nhận lỗi 403."

---

## Bước 1. Khách gửi yêu cầu trên Cổng khách hàng

**Thao tác (cửa sổ A, /portal, đang đăng nhập `cust1`):**
1. Kiểm tra lời chào "Xin chào, Lê Thị Kim" và dòng "Dữ liệu trong hệ thống là dữ liệu tổng hợp phục vụ demo, không phải dữ liệu bệnh nhân thật."
2. Mục **Chọn dịch vụ:** "Chăm sóc vết thương và thay băng tại nhà" (định mức 45 phút).
3. Mục **Chọn thời gian:** ngày mai (mặc định; nếu ngày mai là Chủ nhật, Cổng tự chọn thứ Hai), khung **Sáng 08:00–10:00**.
4. Mục **Địa chỉ chăm sóc:** địa chỉ và phường lấy theo hồ sơ đã có tọa độ và không sửa được. Chỉ ra dòng "Muốn chăm sóc ở địa chỉ khác, vui lòng liên hệ tổng đài".
5. Mục **Mức độ ưu tiên:** "Khẩn cấp". Mở **Tình trạng người bệnh**, chọn độ phức tạp 3 và có thiết bị chuyên dụng.
6. Bấm **"Gửi yêu cầu đặt lịch"**.

**Kết quả mong đợi:**
- Thông báo "Đã gửi yêu cầu #<id>. Thời lượng dự kiến khoảng … phút."
- Yêu cầu xuất hiện ở mục **Lịch chăm sóc** với trạng thái **Chờ xử lý**.
- Chuyển sang cửa sổ B: trong tối đa 10 giây có thông báo "Yêu cầu mới REQ-<id> từ khách hàng …". Nếu bảng điều phối đang ở ngày khác, bấm **"Xem ngày dd/mm"**.

**Lời thuyết minh:** "Khách đã đăng nhập bằng tài khoản của mình; hồ sơ và địa chỉ lấy theo tài khoản, không chọn được khách khác. Toàn bộ dữ liệu là dữ liệu tổng hợp, như nhãn Demo trên màn hình. Địa chỉ chăm sóc được khóa theo hồ sơ để địa chỉ hiển thị và tọa độ dùng tính khoảng cách luôn là một nơi. Khách không gọi điện, không cần điều phối viên nhập lại. Yêu cầu đi qua `POST /api/v1/service-requests` kèm token của khách, được kiểm tra quyền (chỉ tạo cho chính mình), validate (giờ bắt đầu trước giờ kết thúc, không nhận Chủ nhật, khách hàng và dịch vụ tồn tại), lưu vào PostgreSQL và được dự báo thời lượng ngay. Giao diện điều phối tự làm mới nên thấy yêu cầu gần như tức thì."

> Chọn "Khẩn cấp" thay vì "Bình thường": giao diện điều phối đang hiển thị sai nhãn mức ưu tiên 2 thành "Cao" (lỗi nhãn ở hàm `_priority_label` trong `backend/app/api/v1/coordinator.py`; ở Cổng khách hàng mức 2 là "Bình thường"; chưa sửa).

---

## Bước 2. AI dự báo thời lượng

**Thao tác (cửa sổ B):** vào **Đề xuất AI (DSS)** (`/recommendations`), chọn yêu cầu vừa tạo trong hàng đợi.

**Kết quả mong đợi:**
- Thẻ yêu cầu hiển thị **thời lượng AI dự báo** bên cạnh **định mức chuẩn 45 phút**. Với `complexity_level = 3` và có thiết bị chuyên dụng, dự báo cao hơn định mức.
- Model version `v1.1.0` (Random Forest).

**Lời thuyết minh:** "Nếu lập lịch theo định mức cố định 45 phút, ca này sẽ bị xếp thiếu thời gian và gây trễ dây chuyền cho ca sau. Mô hình học máy dự báo theo loại dịch vụ, độ phức tạp, thiết bị, mức ưu tiên, khu vực và khung giờ. Trên tập kiểm thử, MAE của mô hình Random Forest là 4,71 phút, so với 12,33 phút nếu dùng định mức cố định, tức giảm 61,8% sai số."

**Câu hỏi hội đồng có thể hỏi:** *Nếu model lỗi thì sao?* → Hệ thống fallback theo quy tắc nghiệp vụ (định mức × hệ số độ phức tạp, +12 phút nếu có thiết bị chuyên dụng) và ghi `source = business_rule_fallback` (có test `test_safe_fallback_mechanism`).

---

## Bước 3. Lọc ràng buộc cứng và DSS Top-K có giải trình

**Thao tác:** trên cùng màn hình, xem danh sách ứng viên top-k; bấm **"Xem 6 điều kiện"** và mở breakdown điểm của ứng viên hạng 1 và hạng 2.

**Kết quả mong đợi:**
- Banner **"Thỏa mãn 6/6 ràng buộc cứng"** cho các ứng viên hợp lệ: H1 kỹ năng, H2 active, H3 ca làm/nghỉ phép, H4 không trùng lịch, H5 đủ thời gian di chuyển, H6 trần tải 480 phút/ngày.
- Ứng viên bị loại hiển thị **lý do cụ thể** (ví dụ "H1: Thiếu kỹ năng bắt buộc").
- Breakdown 5 tiêu chí: SkillFit, TimeFit, Distance, Workload, Continuity, cùng khoảng cách (km), thời gian di chuyển (phút) và tải hiện tại (phút/480).

**Lời thuyết minh:** "DSS hoạt động hai tầng. Tầng 1 loại mọi ứng viên vi phạm ràng buộc cứng, và nói rõ ràng buộc nào. Tầng 2 xếp hạng ứng viên hợp lệ theo điểm có trọng số 0,30 / 0,25 / 0,20 / 0,15 / 0,10. Bộ trọng số này là baseline; phần thực nghiệm có phân tích độ nhạy trên 6 cấu hình."

**Tùy chọn:** mở **Cài đặt** để đổi trọng số (ví dụ tăng Distance), bấm đánh giá lại, cho thấy thứ hạng thay đổi (gọi `POST /api/v1/coordinator/evaluate-dss`).

---

## Bước 4. Điều phối viên override / xác nhận – con người ra quyết định cuối

**Thao tác 4a – Override (với yêu cầu vừa tạo):**
1. Bấm **"Đổi ứng viên"**.
2. Chọn ứng viên hạng 2.
3. Chọn lý do **"Khách hàng quen chỉ định đích danh"** (`customer_request`), ghi chú "Người nhà yêu cầu điều dưỡng quen".
4. Bấm **"Xác nhận Can thiệp Phân công"**.

**Thao tác 4b – Confirm (với một yêu cầu seed khác):** chọn một yêu cầu trong hàng đợi, bấm **"Chấp thuận đề xuất"** → **"Xác nhận Phân công"**.

**Kết quả mong đợi:**
- Hai yêu cầu chuyển khỏi hàng đợi, trạng thái `assigned`; phân công `confirmed`.
- Ca override lưu `override_reason = "[CUSTOMER_REQUEST] Khách hàng quen chỉ định đích danh - …"`.
- Hệ thống tự chuyển sang Bảng điều phối và làm nổi bật ca vừa xếp.
- Ở cửa sổ A (Cổng khách hàng), bấm **Làm mới**: yêu cầu của khách chuyển sang **Đã xếp lịch**, hiện tên nhân viên và giờ hẹn.
- **Ghi lại tên nhân viên** được phân công cho yêu cầu của `cust1` để chọn tài khoản nhân viên ở bước 7.

**Lời thuyết minh:** "AI chỉ đề xuất. Điều phối viên có quyền chấp nhận hoặc thay đổi, nhưng khi thay đổi phải chọn một trong 6 lý do chuẩn hóa. Dữ liệu này cho phép đo tỷ lệ chọn Top-1 và phân tích lý do override."

**Thao tác 4c (tùy chọn) – chứng minh ràng buộc vẫn được kiểm tra khi sửa tay:** trên Bảng điều phối, bấm vào ca chăm sóc vết thương vừa xếp → tab **"Đổi nhân sự"** → chọn **Lê Hoàng Nam** → chọn lý do → **"Xác nhận Đổi Nhân sự"**. Hệ thống báo "Không thể đổi nhân sự: H1: Thiếu kỹ năng bắt buộc …" và ca giữ nguyên người cũ. Thuyết minh: "Mọi phân công, kể cả khi điều phối viên đổi người, đi qua cùng bộ kiểm tra 6 ràng buộc cứng mà DSS dùng để lọc ứng viên, nên điều phối viên không thể giao ca cho người không đủ điều kiện."

---

## Bước 5. OR-Tools tối ưu toàn ngày

**Thao tác:** vào **Báo cáo & Kiểm toán** (`/reports`) → khu vực **Bộ giải Tối ưu (Solver)** → giữ trọng số mặc định → **"Chạy Tối ưu Lộ trình & Cân bằng Tải"** → bấm **"Mở rộng Nhật ký Kiểm toán Can thiệp…"** ở cuối khung để xem so sánh trước/sau → **"Áp dụng Lịch trình Tối ưu"**.

**Kết quả mong đợi:**
- Bộ giải xếp các yêu cầu còn chờ của ngày mai cùng lúc, có tôn trọng các phân công đã chốt ở bước 4.
- Hiển thị số yêu cầu được xếp / không xếp được (kèm lý do), tổng quãng đường, độ lệch tải, runtime.
- Chạy lại nhiều lần thì chỉ phương án mới nhất còn hiệu lực. Khi áp dụng, từng ca được kiểm tra lại H1–H6; ca không còn đạt bị bỏ ra và yêu cầu quay về hàng chờ, có thông báo lý do.
- Một `schedule_version` mới được lưu (mã dạng `V<yyyymmdd>-<n>`), chứa thuật toán, tham số, objective và runtime.

**Lời thuyết minh:** "Khác với bước 3 chọn từng yêu cầu độc lập, CP-SAT xét tất cả yêu cầu trong ngày một lúc, được phép dời giờ bắt đầu trong cửa sổ thời gian khách hàng chấp nhận, và có phạt nếu dời xa giờ mong muốn. Solver có time limit; runtime ở đây chỉ chứng minh bài toán xử lý được trong cấu hình thực nghiệm hiện tại."

---

## Bước 6. Dispatch Board / Map – Kiểm tra lịch và lộ trình

**Thao tác 6a:** vào **Bảng điều phối** (`/dispatch`), chọn ngày mai.
- Dòng thời gian 07:00–19:00 theo từng nhân viên; phân biệt ca đã xác nhận / chờ duyệt / trùng lịch.
- Nếu có ca trùng (màu cảnh báo), bấm ca đó → **"Áp dụng Khung giờ Gợi ý (…)"** (`POST /api/v1/coordinator/resolve-conflict`).

**Thao tác 6b:** vào **Bản đồ lộ trình** (`/routes`), chọn nhân viên được override ở bước 4.
- Tour khép kín: Base → điểm 1 → điểm 2 → … → Base, có tổng km và phút di chuyển.

**Lời thuyết minh về định tuyến (nói rõ, không né):** "Tọa độ trên bản đồ lấy từ CSDL. Trong bản demo, khoảng cách giữa khách và nhân viên mã 1–10 lấy từ bảng travel_matrix mẫu do seed_database.py nạp (khoảng cách giả lập theo chênh lệch mã); các cặp khác lấy từ cache OSRM hoặc gọi OSRM trực tuyến, chỉ khi không được mới dùng Haversine tất định (hệ số đường 1,3, 25 km/h). Bộ thực nghiệm đã freeze dùng ma trận OSRM tính trước: 99,94% trong 353.659 truy vấn lấy từ OSRM và 0% rơi về Haversine. Đó là thời gian lái xe theo OSRM, chưa tính kẹt xe."

---

## Bước 7. Nhân viên bắt đầu và hoàn thành ca trên trang nhân viên – ghi Actual Duration

**Chọn tài khoản nhân viên:** tài khoản `staffN` ứng với `employee_id = N` (đã kiểm tra trong CSDL seed). Đăng nhập bằng tài khoản của nhân viên đã ghi lại ở bước 4:

| Tài khoản | `employee_id` | Nhân viên |
|---|---|---|
| `staff1` | 1 | Nguyễn Văn Hùng |
| `staff2` | 2 | Trần Thị Mai |
| `staff3` | 3 | Lê Hoàng Nam |
| `staff4` | 4 | Phạm Minh Tuấn |
| `staff5` | 5 | Đỗ Thị Lan |
| `staff6` | 6 | Vũ Thanh Tùng |
| `staff7` | 7 | Hoàng Thị Cúc |
| `staff8` | 8 | Bùi Đức Thắng |
| `staff9` | 9 | Ngô Thị Bích |
| `staff10` | 10 | Dương Quang Huy |

**Thao tác (cửa sổ C):**
1. Mở http://localhost:3000, đăng nhập `staffN` / `123456`. Hệ thống chuyển tới trang nhân viên `/staff`, header hiện tên nhân viên và nút **Đăng xuất**.
2. Chọn ngày `<NGAY_MAI>` ở ô ngày (mặc định là hôm nay). Danh sách chỉ gồm ca của nhân viên này: giờ, khách, dịch vụ, địa chỉ, trạng thái.
3. Ở ca của `cust1` (Lê Thị Kim), bấm **"Bắt đầu ca"**. Trạng thái chuyển **Đang thực hiện**. Ở cửa sổ A, trong tối đa 10 giây yêu cầu chuyển sang **Đang thực hiện**.
4. Bấm **"Hoàn thành ca"**. Hộp thoại điền sẵn giờ bắt đầu thực tế (giờ đã bấm Bắt đầu) và giờ kết thúc (giờ hiện tại). Sửa thành bắt đầu `08:05`, kết thúc `09:02`, ghi chú "Hoàn thành, không phát sinh", bấm **"Xác nhận hoàn thành"**.
5. (Tùy chọn, chứng minh phân quyền) Đăng nhập một nhân viên khác: ca này không xuất hiện trong danh sách của họ; gọi trực tiếp `POST /api/v1/assignments/{id}/start` bằng token của họ nhận 403.

**Kết quả mong đợi:**
- Thông báo "Đã hoàn thành ca #<id>. Thời lượng thực tế: 57 phút." và dòng **Thời lượng thực tế: 57 phút** trên thẻ ca; `actual_duration` được hệ thống tự tính từ `actual_end − actual_start`.
- Phân công chuyển `completed`, yêu cầu chuyển `completed`.
- Ở cửa sổ A (Cổng khách hàng), bấm **Làm mới**: yêu cầu hiện **Hoàn thành**.

**Lời thuyết minh:** "Đây là nơi vòng dữ liệu khép lại: actual duration được lưu để so với predicted duration, vừa dùng đánh giá sai số, vừa làm dữ liệu huấn luyện cho phiên bản model sau. Trạng thái 'Đang thực hiện' do backend ghi khi nhân viên bắt đầu ca, và nhân viên chỉ bắt đầu hoặc ghi kết quả được ca của chính mình. Nếu đã đến giờ hẹn mà nhân viên chưa bắt đầu, Cổng chỉ hiện 'Dự kiến đang thực hiện' để khách không hiểu nhầm."

**Dự phòng qua Swagger:** mở http://localhost:8000/docs, bấm **Authorize**, đăng nhập `staffN` / `123456`, rồi gọi `POST /api/v1/assignments/{assignment_id}/start` và `POST /api/v1/assignments/{assignment_id}/result` với body:
```json
{
  "actual_start": "<NGAY_MAI>T08:05:00+07:00",
  "actual_end": "<NGAY_MAI>T09:02:00+07:00",
  "status_outcome": "successful",
  "notes": "Hoàn thành, không phát sinh"
}
```
Đánh giá ca (`POST /api/v1/assignments/{assignment_id}/rate`, `{"score": 5, "comment": "Điều dưỡng tận tâm"}`) làm bằng tài khoản `cust1` hoặc `coordinator1` trên Swagger.

---

## Bước 8. Dashboard KPI – đánh giá vận hành

**Thao tác:** quay lại cửa sổ B, **Tổng quan vận hành** (`/overview`), tải lại trang. Có thể đối chiếu `GET /api/v1/coordinator/kpis` hoặc `GET /api/v1/dashboard/kpis` trên Swagger (Authorize bằng `coordinator1` hoặc `manager`).

**Kết quả mong đợi:** số ca chờ và độ lệch phân bổ tải thay đổi theo các thao tác vừa làm; phần Báo cáo hiển thị nhật ký override vừa tạo ở bước 4. Lưu ý khi thuyết minh: KPI đúng giờ hiện luôn 100% khi có ca và tổng thời gian di chuyển luôn bằng 0 (giới hạn đã biết của Dashboard), nên không dùng hai số này làm bằng chứng.

**Lời kết (30 giây):** "Chúng ta vừa đi qua toàn bộ chuỗi: khách gửi yêu cầu → dự báo thời lượng bằng AI → lọc ràng buộc → đề xuất có giải trình → con người quyết định → tối ưu toàn cục → thực hiện và ghi kết quả → đo KPI. Kết quả định lượng của từng mắt xích nằm ở Chương 5 của báo cáo, sinh từ commit đã freeze `thesis-experiments-final`."

---

## Phụ lục A. Phương án dự phòng

| Sự cố | Cách xử lý ngay |
|---|---|
| Hàng đợi Đề xuất AI trống | Seed đã cũ: dừng backend, chạy `seed_database.py`, bật lại. |
| Mọi ứng viên bị loại với lỗi H3 | Seed quá 14 ngày hoặc ngày đang xét là Chủ nhật: seed lại, chọn ngày thứ Hai–thứ Bảy. |
| Frontend không tải dữ liệu | Kiểm tra backend ở cổng 8000 (`/health`). |
| Gửi yêu cầu trên Cổng báo lỗi | Kiểm tra backend; dự phòng: trên Swagger bấm **Authorize** bằng `cust1`, gửi cùng nội dung qua `POST /api/v1/service-requests`. |
| Bị đưa về màn hình đăng nhập giữa chừng | Token hết hạn (480 phút) hoặc đã đăng xuất ở tab khác cùng trình duyệt: đăng nhập lại. |
| Hai cửa sổ hiện cùng một tài khoản | Hai tab cùng trình duyệt dùng chung `localStorage`: mở vai trò thứ hai ở cửa sổ ẩn danh hoặc trình duyệt khác. |
| Không thấy thông báo yêu cầu mới | Chờ 10 giây hoặc chọn đúng ngày mai trên Bảng điều phối. |
| Solver chạy lâu | Đó là time limit; chờ hết giới hạn, giải thích rằng CP-SAT trả lời giải tốt nhất tìm được trong giới hạn. |
| Mất mạng | Không ảnh hưởng: định tuyến có cache + fallback offline. |
| Máy lỗi hoàn toàn | Chuyển sang bộ ảnh `docs/screenshots/demo/` hoặc video demo quay sẵn. |

## Phụ lục B. Câu hỏi hội đồng nên chuẩn bị

1. **Vì sao cần AI dự báo thời lượng, không dùng định mức mặc định?** Định mức cố định bỏ qua độ phức tạp, thiết bị, khu vực, khung giờ. Trên tập kiểm thử, MAE giảm từ 12,33 phút (định mức cố định) xuống 4,71 phút (Random Forest), tức giảm 61,8%. Thực nghiệm robustness, mô phỏng lại thời lượng thực tế 5 lần, cho kết quả cùng chiều: 12,90 ± 0,27 xuống 4,39 ± 0,47 phút. Số 4,71 lấy từ legacy_phase1/ablation_study_results.csv, tái lập với dataset và model ở commit 79337fe (120 ca test). Khi thay thời lượng thực tế vào, ở N = 150 lịch theo định mức chỉ còn 59,1% ca không trễ quá 15 phút, lịch theo AI còn 97,7%; tỷ lệ này tính trên số ca đã xếp được, không phải trên cả 150 yêu cầu.
2. **Vai trò của AI, DSS và OR-Tools khác nhau thế nào?** AI dự báo *bao lâu*; DSS lọc ràng buộc và xếp hạng *ai* cho *một* yêu cầu, có giải trình để con người quyết; OR-Tools xếp *tất cả* yêu cầu trong ngày cùng lúc, được dời giờ trong cửa sổ khách chấp nhận. Cả ba dùng chung thời lượng dự báo và cùng bộ ràng buộc.
3. **Ràng buộc cứng và mềm khác nhau thế nào?** Cứng (H1–H6: kỹ năng, active, ca làm/nghỉ phép, trùng lịch, thời gian di chuyển, trần 480 phút) vi phạm là loại ứng viên. Mềm (5 tiêu chí điểm SkillFit, TimeFit, Distance, Workload, Continuity và phạt dời giờ trong CP-SAT) chỉ ảnh hưởng thứ hạng.
4. **Dữ liệu có phải thật không?** Không. Toàn bộ là synthetic có seed; thời lượng "thực tế" cũng sinh từ mô hình giả lập. Kết quả chứng minh cơ chế, không suy rộng sang vận hành thực tế.
5. **Ablation, robustness, sensitivity chứng minh gì?** Ablation (lịch A định mức so với lịch B AI): AI giảm trễ và tăng khả thi từ N = 25 trở lên. Robustness: mô hình vẫn tốt hơn định mức trong 4 kịch bản synthetic perturbation (giảm MAE 47–63%), chỉ trong các kịch bản đã khảo sát. Sensitivity: 6 bộ trọng số DSS cho tỷ lệ khả thi gần như không đổi; ngưỡng trễ 10/15/20 phút không đổi kết luận (N = 150: B 92,9 / 97,7 / 99,3% so với A 49,5 / 59,1 / 66,3%). Khi so OR-Tools với Nearest Feasible và Weighted DSS: hai heuristic giữ đúng giờ hẹn, còn OR-Tools được dời giờ trong cửa sổ 90 phút, nên một phần chênh lệch đến từ việc dời giờ.
6. **Giới hạn khái quát hóa?** Dữ liệu synthetic; khoảng cách là thời gian lái ô tô theo OSRM (99,94% trong 353.659 truy vấn), chưa tính kẹt xe và xe máy; ngưỡng 15 phút và trọng số DSS là tham số giả định; runtime chỉ đúng với cấu hình thực nghiệm; 10 nhân viên, nội thành Nha Trang.
7. **Vì sao chọn Random Forest thay vì HistGradientBoosting?** Script train_duration_models.py chọn mô hình có MAE thấp nhất trên tập test (Random Forest 4,710 so với HistGradientBoosting 4,750; R² 0,9337 và 0,9344). Hai mô hình gần như ngang nhau. Đây là hạn chế phương pháp: lẽ ra phải chọn trên validation rồi mới báo cáo một lần trên test. Không trích API /ai/models/comparison vì số trong đó (4,39) là số gõ tay.
8. **Nếu model lỗi thì sao?** Fallback quy tắc nghiệp vụ (định mức × (1 + 0,12 × (độ phức tạp − 1)), +12 phút nếu có thiết bị chuyên dụng), ghi `source = business_rule_fallback`.
9. **Nếu điều phối viên sửa tay thì có tạo lịch không khả thi không?** Không. DSS, OR-Tools và mọi API ghi phân công (thủ công, override, đổi nhân sự, áp dụng lịch tối ưu) dùng chung hàm `SchedulingEngine.check_hard_constraints`; vi phạm trả lỗi kèm mã H1–H6. Ngoài ra mỗi yêu cầu chỉ có một phân công đã xác nhận, và ca đã bắt đầu hoặc hoàn thành thì không sửa được (409).
10. **Bảo mật và dữ liệu bệnh nhân?** Mọi API nghiệp vụ yêu cầu JWT và kiểm tra vai trò: khách hàng và nhân viên chỉ truy cập dữ liệu của chính mình (403 nếu khác), quản lý chỉ xem; có test tự động `test_auth_rbac.py`. Vẫn là mức demo: mật khẩu chung, `SECRET_KEY` mặc định, chưa có làm mới token, đổi mật khẩu hay nhật ký truy cập; chỉ dùng dữ liệu tổng hợp, triển khai thật phải bổ sung trước khi dùng dữ liệu bệnh nhân.
11. **Làm sao tái lập kết quả?** Tag + manifest + một lệnh pipeline; CI xanh ở commit freeze và ở commit demo.
12. **Mức ưu tiên ảnh hưởng thế nào đến đề xuất?** Hiện không ảnh hưởng: mức ưu tiên không nằm trong điểm DSS và không nằm trong hàm mục tiêu OR-Tools, chỉ dùng để hiển thị và sắp hàng đợi. Độ tin cậy 90% và 92% trên giao diện là số ghi cứng, không phải đầu ra của mô hình. Đây là hướng phát triển.

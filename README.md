# CareFlow – Hệ thống thông tin quản lý dịch vụ chăm sóc sức khỏe tại nhà tích hợp AI hỗ trợ lập lịch và điều phối nhân sự y tế

> Đồ án tốt nghiệp ngành Hệ thống thông tin quản lý – Lớp 65.TTQL_1
> Sinh viên: **Nguyễn Thạch Thảo** · GVHD: ………………………
> Phạm vi demo: dữ liệu synthetic, khu vực TP. Nha Trang.

---

## Mục lục

1. [Giới thiệu](#1-giới-thiệu)
2. [Kiến trúc hệ thống](#2-kiến-trúc-hệ-thống)
3. [Cấu trúc thư mục](#3-cấu-trúc-thư-mục)
4. [Yêu cầu môi trường](#4-yêu-cầu-môi-trường)
5. [Cài đặt PostgreSQL](#5-cài-đặt-postgresql)
6. [Cài đặt và chạy Backend (FastAPI)](#6-cài-đặt-và-chạy-backend-fastapi)
7. [Nạp dữ liệu mẫu (seed)](#7-nạp-dữ-liệu-mẫu-seed)
8. [Tài khoản demo và phân quyền](#8-tài-khoản-demo-và-phân-quyền)
9. [Cài đặt và chạy Frontend (React)](#9-cài-đặt-và-chạy-frontend-react)
10. [Chạy kiểm thử](#10-chạy-kiểm-thử)
11. [Tái lập thực nghiệm](#11-tái-lập-thực-nghiệm)
12. [Các màn hình chính](#12-các-màn-hình-chính)
13. [Kịch bản demo](#13-kịch-bản-demo)
14. [Giới hạn đã biết](#14-giới-hạn-đã-biết)
15. [Xử lý sự cố thường gặp](#15-xử-lý-sự-cố-thường-gặp)

---

## 1. Giới thiệu

CareFlow hỗ trợ điều phối viên tiếp nhận yêu cầu chăm sóc tại nhà, phân công nhân viên y tế và lập lịch trong ngày. Hệ thống **không** chẩn đoán, kê đơn hay ra quyết định lâm sàng; mức ưu tiên do nghiệp vụ khai báo, và điều phối viên luôn là người chốt quyết định cuối.

Chuỗi đóng góp của đề tài:

```
AI Duration Prediction → Constraint-aware Scheduling → Explainable DSS / Human-in-the-loop → Global Optimization → Evaluation
```

| Thành phần | Mô tả ngắn | Mã nguồn chính |
|---|---|---|
| Dự báo thời lượng (ML) | Random Forest Regressor dự báo số phút của một ca, thay cho định mức cố định `services.default_duration`; khi model lỗi thì fallback theo quy tắc nghiệp vụ dựa trên định mức. | `backend/app/ai/duration_prediction.py`, `backend/scripts/train_duration_models.py` |
| Ràng buộc cứng H1–H6 | H1 kỹ năng, H2 trạng thái active, H3 ca làm/nghỉ phép, H4 không trùng lịch, H5 đủ thời gian di chuyển, H6 trần tải trong ngày. | `backend/app/ai/scheduling.py` (`check_hard_constraints`) |
| DSS giải trình | Điểm = 0,30·SkillFit + 0,25·TimeFit + 0,20·Distance + 0,15·Workload + 0,10·Continuity, trả kèm breakdown và câu giải thích. | `backend/app/ai/scheduling.py` (`calculate_dss_score`) |
| Human-in-the-loop | Điều phối viên chấp nhận hoặc override đề xuất với 6 mã lý do chuẩn hóa, có lưu vết. | `backend/app/api/v1/assignments.py`, `backend/app/schemas/assignment.py` |
| Tối ưu toàn ngày | OR-Tools CP-SAT, phân công toàn cục với cửa sổ thời gian linh hoạt, time limit có cấu hình, lưu `schedule_versions`. | `backend/app/ai/scheduling.py` (`optimize_schedule`) |
| Định tuyến | Ma trận OSRM tính trước + cache; fallback Haversine tất định (hệ số đường 1,3; 25 km/h; +3 phút đỗ xe) chỉ khi thiếu cặp điểm. Xem mục [14](#14-giới-hạn-đã-biết). | `backend/app/ai/routing.py` |
| Đánh giá | Stress test, Actual Duration evaluation, sensitivity DSS, robustness AI, kèm manifest tái lập. | `backend/scripts/`, `backend/artifacts/experiments/` |

---

## 2. Kiến trúc hệ thống

Kiến trúc chính thức dùng khi bảo vệ:

```
React (Vite, cổng 3000)  ──/api/v1──►  FastAPI (cổng 8000)  ──►  PostgreSQL
                                             │
                                             ├─► AI: DurationPredictor (joblib)
                                             ├─► DSS: H1–H6 + chấm điểm 5 tiêu chí
                                             ├─► OR-Tools CP-SAT
                                             └─► RoutingEngine (OSRM cache + Haversine fallback)
```

- Frontend gọi các endpoint `/api/v1/coordinator/*` (dispatch state, KPI, đánh giá DSS, phân công, tối ưu, giải quyết xung đột, lộ trình).
- Mọi dữ liệu nghiệp vụ nằm trong PostgreSQL (23 bảng, tạo bằng Alembic).
- Máy chủ Express và dữ liệu seed trong bộ nhớ của bản prototype đầu tiên đã được tách sang `frontend/legacy-prototype/`, bị loại khỏi `tsc` và **không dùng khi chạy hay demo**.
- Bản đồ lộ trình chỉ dùng tọa độ lấy từ CSDL qua `/api/v1/coordinator/routes`.

---

## 3. Cấu trúc thư mục

```text
home-healthcare-system/
├── .github/workflows/ci.yml        # CI: PostgreSQL 16 + seed + toàn bộ backend/tests + verify_experiments
├── backend/
│   ├── app/
│   │   ├── ai/                     # duration_prediction.py, scheduling.py, routing.py, evaluation.py
│   │   ├── api/v1/                 # auth, customers, employees, services, availability,
│   │   │                           # service_requests, assignments, scheduling, ai, dashboard, coordinator
│   │   ├── core/                   # config.py (đọc .env), security.py (bcrypt + JWT)
│   │   ├── db/                     # session.py, base.py
│   │   ├── models/                 # 23 bảng SQLAlchemy
│   │   └── schemas/                # Pydantic schemas
│   ├── alembic/versions/           # migration schema
│   ├── artifacts/
│   │   ├── models/                 # duration_model_v1.joblib
│   │   ├── data/                   # duration_dataset.csv, routing_cache.json
│   │   └── experiments/            # CSV kết quả + experiment_run_manifest.json + routing_audit_summary.json
│   ├── scripts/                    # seed, build dataset, train, stress test, robustness, verify
│   ├── tests/                      # pytest (10 file, 67 test)
│   ├── .env.example
│   └── requirements.txt
├── frontend/
│   ├── src/App.tsx                 # điều hướng 7 màn hình điều phối + gọi API
│   ├── src/components/portal/      # Cổng khách hàng (/portal)
│   ├── src/components/careflow/    # Overview, Recommendations, DispatchBoard, RouteMap, CareRequests, CareTeam, Reports
│   ├── vite.config.ts              # proxy /api → http://localhost:8000
│   ├── legacy-prototype/           # prototype Express cũ, không thuộc kiến trúc chính
│   └── package.json
├── docs/
│   ├── generate_word_report.py     # sinh báo cáo Word từ CSV
│   ├── demo/kich_ban_demo.md       # kịch bản demo đầy đủ
│   ├── proposals/                  # proposal, data dictionary/ERD, state transition
│   ├── diagrams/drawio/            # ERD, activity diagram
│   └── huong_dan/                  # hướng dẫn và góp ý của GVHD
└── README.md
```

---

## 4. Yêu cầu môi trường

| Thành phần | Phiên bản | Ghi chú |
|---|---|---|
| Python | 3.12 hoặc 3.13 | CI chạy 3.12; manifest thực nghiệm ghi phiên bản thực tế đã dùng. |
| PostgreSQL | 14 trở lên (khuyến nghị 16) | CI dùng image `postgres:16`. |
| Node.js | 20.x hoặc 22.x, npm 10+ | |
| Git | bất kỳ | Cần để manifest ghi được commit SHA. |

Hệ điều hành: Windows 10/11, macOS hoặc Linux. Các lệnh dưới đây viết cho cả PowerShell (Windows) và bash (macOS/Linux) khi có khác biệt.

---

## 5. Cài đặt PostgreSQL

1. Cài PostgreSQL ([tải tại đây](https://www.postgresql.org/download/)), ghi nhớ mật khẩu user `postgres`, cổng mặc định `5432`.
2. Tạo database:

   ```bash
   psql -U postgres -h localhost -c "CREATE DATABASE home_healthcare_db;"
   ```

   Hoặc trong pgAdmin: chuột phải **Databases → Create → Database**, đặt tên `home_healthcare_db`.

> Cách nhanh bằng Docker (tùy chọn):
> ```bash
> docker run -d --name careflow-db -p 5432:5432 \
>   -e POSTGRES_PASSWORD=password -e POSTGRES_DB=home_healthcare_db postgres:16
> ```

---

## 6. Cài đặt và chạy Backend (FastAPI)

```bash
git clone https://github.com/thachthaok5/home-healthcare-system.git
cd home-healthcare-system/backend
```

**Tạo môi trường ảo**

```powershell
# Windows (PowerShell)
python -m venv venv
.\venv\Scripts\Activate.ps1      # nếu bị chặn script: .\venv\Scripts\activate.bat trong cmd
```

```bash
# macOS / Linux
python3 -m venv venv
source venv/bin/activate
```

**Cài thư viện**

```bash
pip install --upgrade pip
pip install -r requirements.txt
```

**Cấu hình `.env`** – sao chép `backend/.env.example` thành `backend/.env` và sửa mật khẩu:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=home_healthcare_db
DB_USER=postgres
DB_PASSWORD=<mật khẩu postgres của bạn>

ENVIRONMENT=development
DEBUG=True
API_V1_STR=/api/v1
PROJECT_NAME="Home Healthcare Management System"

SECRET_KEY=<chuỗi ngẫu nhiên dài>
ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=480
```

> Có thể dùng một biến duy nhất `DATABASE_URL=postgresql+psycopg://postgres:<mk>@localhost:5432/home_healthcare_db` thay cho nhóm `DB_*`.

**Tạo bảng bằng migration**

```bash
alembic upgrade head
```

**Chạy server**

```bash
python -m uvicorn app.main:app --reload --port 8000
```

| Địa chỉ | Nội dung |
|---|---|
| http://localhost:8000/docs | Swagger UI (thử API trực tiếp) |
| http://localhost:8000/redoc | ReDoc |
| http://localhost:8000/health | Kiểm tra trạng thái |

---

## 7. Nạp dữ liệu mẫu (seed)

```bash
cd backend
python scripts/seed_database.py
```

Script dùng `RANDOM_SEED = 42`, **xóa sạch dữ liệu cũ** (TRUNCATE … CASCADE) rồi nạp lại:

| Nhóm | Số lượng |
|---|---|
| Vai trò / quyền | 5 vai trò (ADMIN, COORDINATOR, HEALTHCARE_STAFF, CUSTOMER, MANAGER), 8 quyền |
| Tài khoản quản trị/điều phối | 4 |
| Nhân viên y tế | 10, có kỹ năng và ca làm 14 ngày tới (07:30–11:30, 13:30–17:30) |
| Khách hàng | 20, tọa độ trong nội thành Nha Trang |
| Dịch vụ / kỹ năng | 5 dịch vụ, 10 kỹ năng |
| Mô hình AI | `duration_prediction v1.1.0` (Random Forest) trong `ai_model_versions` |
| Yêu cầu dịch vụ | 25: 20 yêu cầu quá khứ đã hoàn tất (có `actual_duration` và rating), 5 yêu cầu **chờ xếp lịch cho ngày mai** |

Lưu ý: ngày của dữ liệu tính theo `date.today()` lúc chạy seed. Vì vậy hãy seed lại vào hôm trước buổi demo để 5 yêu cầu chờ nằm đúng "ngày mai".

> **Ca làm chỉ có trong 14 ngày kể từ ngày seed** (trừ Chủ nhật). Sau 14 ngày, mọi phân công đều bị từ chối với lỗi `H3: … nằm ngoài ca làm việc đăng ký` vì không còn ca trực. Khi thấy lỗi này với mọi nhân viên, chạy lại seed. Không seed vào thứ Bảy, vì khi đó "ngày mai" là Chủ nhật (không có ca).

---

## 8. Tài khoản demo và phân quyền

Mật khẩu chung cho mọi tài khoản: **`123456`** (chỉ dùng cho môi trường demo).

Mọi API nghiệp vụ đều yêu cầu đăng nhập bằng JWT (thiếu, sai hoặc hết hạn token → `401`; sai vai trò hoặc truy cập dữ liệu của người khác → `403`). Chỉ `/health`, `/docs`, `POST /api/v1/auth/login` và `POST /api/v1/auth/token` là công khai.

| Vai trò | Tài khoản | Vào khu vực | Quyền chính |
|---|---|---|---|
| ADMIN | `admin` | Giao diện điều phối (`/overview`) | Như điều phối viên |
| COORDINATOR | `coordinator1`, `coordinator2` | Giao diện điều phối (`/overview`) | Xem và thao tác toàn bộ: tạo yêu cầu cho mọi khách, phân công, override, tối ưu OR-Tools, áp dụng lịch, xử lý trùng lịch, bắt đầu/ghi kết quả ca thay nhân viên |
| MANAGER | `manager` | Giao diện điều phối (`/overview`), **chỉ xem** | Xem KPI, bảng điều phối, lộ trình, yêu cầu, nhân viên, phiên bản lịch, mô hình AI; mọi thao tác ghi bị chặn (API trả `403`) |
| HEALTHCARE_STAFF | `staff1` … `staff10` (ứng với `employee_id` 1 … 10) | Trang nhân viên (`/staff`) | Xem ca của chính mình, bắt đầu ca và ghi kết quả ca của chính mình; xem hồ sơ nhân viên của mình |
| CUSTOMER | `cust1` … `cust20` (ứng với `customer_id` 1 … 20) | Cổng khách hàng (`/portal`) | Xem hồ sơ, gửi và theo dõi yêu cầu của chính mình; xem phân công và đánh giá ca thuộc yêu cầu của mình |

- Giao diện web: mở http://localhost:3000, hệ thống chuyển tới `/login`; sau khi đăng nhập tự chuyển tới khu vực đúng vai trò. Token lưu trong `localStorage` của trình duyệt, nên muốn mở cùng lúc hai vai trò (ví dụ khách hàng và điều phối viên) thì dùng hai trình duyệt khác nhau hoặc một cửa sổ ẩn danh.
- Swagger (`/docs`): bấm **Authorize**, nhập tên đăng nhập và mật khẩu (dùng `POST /api/v1/auth/token`). Hoặc gọi `POST /api/v1/auth/login` với `{"username": "coordinator1", "password": "123456"}` rồi dán `access_token`. `GET /api/v1/auth/me` trả vai trò kèm `customer_id` / `employee_id` của tài khoản.
- `SECRET_KEY` mặc định trong `backend/app/core/config.py` chỉ dùng cho demo; triển khai thật phải đặt khoá riêng trong `backend/.env`.

> Toàn bộ dữ liệu là dữ liệu tổng hợp phục vụ demo, không phải dữ liệu bệnh nhân thật; xem mục [14](#14-giới-hạn-đã-biết).

---

## 9. Cài đặt và chạy Frontend (React)

Mở terminal thứ hai (backend vẫn đang chạy ở cổng 8000):

```bash
cd frontend
npm ci --legacy-peer-deps     # hoặc: npm install --legacy-peer-deps
npm run dev
```

Mở **http://localhost:3000** và đăng nhập (mục [8](#8-tài-khoản-demo-và-phân-quyền)): điều phối viên vào giao diện Điều phối, khách hàng vào **/portal**, nhân viên vào **/staff**, cùng một server Vite. Vite proxy chuyển mọi request `/api/*` sang `http://localhost:8000`.

> `npm run dev` chạy Vite. Giao diện lấy toàn bộ dữ liệu từ FastAPI `/api/v1/coordinator/*`, nên backend phải chạy trước.

Kiểm tra kiểu TypeScript: `npm run lint` · Build production: `npm run build`.

---

## 10. Chạy kiểm thử

Kiểm thử cần PostgreSQL đã migrate và seed (mục 6–7).

```bash
cd backend
python -m pytest tests/ -v
```

| File | Nội dung chính |
|---|---|
| `test_ai.py` | Schema đầu vào, giá trị dự báo hợp lệ, fallback khi model lỗi, tính nhất quán cùng input |
| `test_api.py` | API nghiệp vụ: tạo request hợp lệ/không hợp lệ, confirm, override, ghi kết quả |
| `test_constraints.py` | H1–H6: thiếu kỹ năng, ngoài ca, trùng lịch, không đủ thời gian di chuyển, vượt trần tải |
| `test_routing.py` | Cache OSRM, fallback Haversine, trường hợp biên tọa độ |
| `test_scheduling.py` | Chấm điểm DSS, gợi ý ứng viên, kiểm tra khả thi, OR-Tools toàn cục |
| `test_end_to_end_flow.py` | Luồng khép kín: tạo request → dự báo → đề xuất → xác nhận → hoàn tất → actual duration |
| `test_assignment_constraints.py` | Mọi đường ghi phân công (thủ công, override, đổi giờ qua API) bị chặn khi vi phạm H3 ngoài ca/nghỉ phép, H4 trùng lịch, H6 vượt tải, giờ kết thúc ≤ giờ bắt đầu; override không tự trùng chính ca |
| `test_assignment_start.py` | Vòng trạng thái confirmed → bắt đầu ca (`in_progress`) → hoàn thành; chặn bắt đầu hai lần, ca chưa xác nhận; khóa địa chỉ/tọa độ theo hồ sơ |
| `test_assignment_flow_rules.py` | Mỗi yêu cầu một phân công; ca đang làm hoặc đã xong không sửa được; chạy lại tối ưu thay phương án cũ; áp dụng bỏ ca trùng; cảnh báo trùng lịch; khách chỉ thấy nhân viên sau khi duyệt |
| `test_auth_rbac.py` | Đăng nhập đúng/sai, `/auth/me`; 401 khi thiếu token; 403 khi khách hàng gọi API điều phối, xem/tạo dữ liệu của khách khác; nhân viên chỉ bắt đầu được ca của mình; MANAGER chỉ xem |

Các test chọn ngày làm việc gần nhất có ca trực (bỏ Chủ nhật) qua hàm `pick_working_date` trong `tests/conftest.py`, nên không phụ thuộc ngày chạy. Test API đăng nhập thật qua `/api/v1/auth/login` (tiện ích `auth_headers(username)` và fixture `coordinator_headers`, `staff_headers`, `customer_headers` trong `conftest.py`), không tắt xác thực.

| Phiên bản | Kết quả pytest |
|---|---|
| Tag `thesis-experiments-final` (`0d45975`) | 33/33 passed |
| Tag `careflow-app-v1.0` (bản bảo vệ) | 44/44 passed |
| `main` sau v1.0 (thêm đăng nhập JWT và phân quyền) | 57/57 passed |
| Sau khi sửa lỗi rà soát flow (22/12/2026) | 67/67 passed |

Bộ test case thủ công cho Cổng khách hàng và giao diện Điều phối (35 case, chạy ngày 19/12/2026: 33 đạt, không có lỗi chặn) được trình bày trong báo cáo, Chương 5.

**CI (GitHub Actions)** – `.github/workflows/ci.yml` chạy trên mỗi push/PR vào `main`: dựng PostgreSQL 16 → tạo schema → seed → `pytest backend/tests/` → `verify_experiments.py`. CI ở commit freeze: [run 46022737159 – xanh](https://github.com/thachthaok5/home-healthcare-system/actions/runs/46022737159).

---

## 11. Tái lập thực nghiệm

Toàn bộ kết quả trong báo cáo được sinh từ **một commit đã freeze**, đánh tag `thesis-experiments-final`. Không chỉnh tay CSV hoặc số liệu trong Word.

Chạy toàn bộ pipeline bằng một lệnh (từ thư mục gốc repo, PostgreSQL đang chạy, cây mã nguồn sạch):

```bash
git checkout thesis-experiments-final
bash backend/scripts/run_full_pipeline.sh
```

Script tự kiểm tra không còn thay đổi chưa commit, tạo lại schema, seed, rồi chạy lần lượt các bước 3–6 dưới đây. Không cần Internet vì ma trận OSRM đã được tính trước.

| Bước | Lệnh | Đầu ra |
|---|---|---|
| 0. (Một lần, cần Internet) Tính trước ma trận OSRM | `python scripts/precompute_routing_matrix.py` | `artifacts/data/routing_matrix_benchmark.json.gz` |
| 1. Sinh dataset ML | `python scripts/build_duration_dataset.py` | `artifacts/data/duration_dataset.csv` |
| 2. Huấn luyện & so sánh model | `python scripts/train_duration_models.py` | `artifacts/models/duration_model_v1.joblib`, bảng MAE/RMSE/R² (mô hình được chọn theo MAE thấp nhất trên tập test) |
| 3. Robustness AI (synthetic perturbation) | `python scripts/run_ai_robustness_test.py` | `ai_robustness_test_results.csv` |
| 4. Stress test + Actual Duration + Sensitivity DSS + độ nhạy ngưỡng trễ 10/15/20 phút | `python scripts/run_stress_test.py` | `stress_test_*.csv`, `actual_duration_*.csv`, `dss_sensitivity_*.csv`, `delay_tolerance_sensitivity_*.csv`, `experiment_run_manifest.json`, `routing_audit_summary.json` |
| 5. Kiểm tra nhất quán | `python scripts/verify_experiments.py` | Assert lại mean ± std, ràng buộc tải, logic trễ/overlap |
| 6. Sinh báo cáo Word | `cd ../docs && python generate_word_report.py` | File `.docx` đọc số liệu trực tiếp từ CSV |

Xem chi tiết một lần chạy: `python scripts/inspect_single_run.py --load 25 --seed 42`.

Bước 1–2 không nằm trong pipeline freeze: mô hình `duration_model_v1.joblib` đã được huấn luyện trước và được giữ nguyên. Thư mục `artifacts/experiments/legacy_phase1/` chứa kết quả giai đoạn 1, không do pipeline freeze sinh ra. Riêng `ablation_study_results.csv` là nguồn của số MAE chính trong báo cáo (Random Forest 4,71 phút so với 12,33 phút của định mức cố định, giảm 61,8%), tái lập với dataset và model ở commit 79337fe. Dataset và model hiện có trong repo được sinh lại ở b9d0ba7; chạy lại cho 4,80 so với 12,50 phút (giảm 61,6%).

**Phạm vi đóng băng sau freeze.** `verify_experiments.py` kiểm tra không có thay đổi nào từ commit trong manifest tới HEAD ở các phần mà pipeline thực nghiệm dùng: `backend/app/ai`, `backend/app/models`, `backend/app/db`, `backend/app/core`, `backend/scripts`, `backend/requirements.txt`, `backend/artifacts/models`, `backend/artifacts/data`. Tầng API (`backend/app/api`, `backend/app/schemas`) và frontend không được script thực nghiệm nào import, nên được phép sửa sau freeze (bổ sung kiểm tra ràng buộc dùng chung, API bắt đầu ca, khóa địa chỉ); số liệu thực nghiệm không đổi. Bản thân `verify_experiments.py` được loại khỏi phép so sánh vì danh sách trên nằm trong chính file này.

**Manifest** (`backend/artifacts/experiments/experiment_run_manifest.json`) ghi: Git commit SHA, thời điểm chạy, phiên bản Python/nền tảng, seeds `[42, 101, 202, 303, 404]`, mức tải `[10, 25, 50, 100, 150]`, cấu hình OR-Tools, phiên bản model AI và thống kê nguồn định tuyến. Commit được đánh tag là commit ngay sau commit chạy pipeline; nó chỉ thêm CSV, manifest và file Word vừa sinh, không đổi mã nguồn.

| Thông tin freeze | Giá trị |
|---|---|
| Tag | `thesis-experiments-final` |
| Commit được đánh tag (kết quả + báo cáo Word) | `0d45975e9eb18545ca3bf706037c85ecc0422497` |
| Commit chạy pipeline (SHA ghi trong manifest) | `82e01f3c804aeca1ba0eed28220813cec95504af` |
| Ngày chạy | 27/11/2026 15:11 |
| Phiên bản ứng dụng bảo vệ | Tag `careflow-app-v1.1` trên `main` (bản sửa lỗi rà soát flow 22/12/2026); `careflow-app-v1.0` giữ lại để đối chiếu (mã ứng dụng v1.0 ở `21256f7` (CI [run 50502262425](https://github.com/thachthaok5/home-healthcare-system/actions/runs/50502262425)); commit gắn tag v1.0 chỉ thêm README và kịch bản demo) |
| Môi trường | Python 3.13, Linux x86_64, OR-Tools 9.15, scikit-learn 1.9.1 |
| Nguồn định tuyến (353.659 truy vấn) | OSRM cache 99,94% · Haversine 0,00% · cùng vị trí 0,06% |

---

## 12. Các màn hình chính

| # | Màn hình | Đường dẫn | Chức năng |
|---|---|---|---|
| – | Đăng nhập | `/login` | Đăng nhập JWT, tự chuyển tới khu vực theo vai trò; khối "Tài khoản demo" điền sẵn tên đăng nhập |
| 0 | Cổng khách hàng | `/portal` | Khách hàng (`cust1` …) đăng nhập, chọn dịch vụ, ngày (thứ Hai–thứ Bảy) và giờ, mức ưu tiên rồi gửi yêu cầu; địa chỉ lấy theo hồ sơ đã có tọa độ, không sửa được; theo dõi trạng thái Chờ xử lý → Đã phân công → Đang thực hiện → Hoàn thành |
| 1 | Tổng quan vận hành | `/overview` | KPI trong ngày, cảnh báo ca khẩn cấp, ca chờ xếp |
| 2 | Đề xuất AI (DSS) | `/recommendations` | Top-k ứng viên, thời lượng AI dự báo, 6/6 ràng buộc cứng, breakdown 5 tiêu chí, chấp nhận / override |
| 3 | Bảng điều phối | `/dispatch` | Dòng thời gian theo nhân viên 07:00–19:00, phát hiện và xử lý trùng lịch; đổi giờ/đổi nhân viên bị chặn nếu vi phạm H1–H6 |
| 4 | Bản đồ lộ trình | `/routes` | Tour Base → các điểm → Base của từng nhân viên trên Leaflet |
| 5 | Yêu cầu chăm sóc | `/requests` | Danh sách yêu cầu, tạo yêu cầu mới |
| 6 | Đội ngũ y tế | `/team` | Nhân viên, kỹ năng, tải trong ngày |
| 7 | Báo cáo & kiểm toán | `/reports` | Tối ưu OR-Tools (so sánh trước/sau), nhật ký override |
| 8 | Trang nhân viên | `/staff` | Nhân viên (`staff1` …) xem ca của mình theo ngày, bấm "Bắt đầu ca", "Hoàn thành ca" (nhập giờ thực tế, ghi chú) và xem thời lượng thực tế |

Ảnh chụp màn hình: `docs/screenshots/` <!-- TODO: chụp lại tại commit freeze, đặt tên 01-overview.png … 07-reports.png -->

---

## 13. Kịch bản demo

Kịch bản một luồng (Khách gửi yêu cầu trên Cổng khách hàng → AI dự báo thời lượng → ràng buộc cứng → DSS Top-K → Điều phối viên override/xác nhận → OR-Tools → Dispatch Board/Map → nhân viên hoàn thành ca → Actual Duration → Dashboard KPI), kèm dữ liệu nhập, kết quả mong đợi và phương án dự phòng: **[docs/demo/kich_ban_demo.md](docs/demo/kich_ban_demo.md)**.

---

## 14. Giới hạn đã biết

- **Dữ liệu synthetic.** Toàn bộ khách hàng, nhân viên và thời lượng là dữ liệu giả lập có seed; kết quả không suy rộng sang vận hành y tế thực tế.
- **Định tuyến.** Mô hình là *OSRM cache + deterministic Haversine fallback*. Trong bộ kết quả đã freeze, 99,94% truy vấn lấy từ ma trận OSRM tính trước (profile driving, máy chủ OSRM công khai) và 0% rơi về Haversine. Đây là thời gian lái xe ô tô theo OSRM, chưa tính kẹt xe và chưa phải thời gian đi xe máy thực tế.
- **Ngưỡng trễ 15 phút** dùng khi đánh giá Actual Duration là *ngưỡng dung sai được giả định trong kịch bản thực nghiệm* (tham số mô phỏng), không phải chuẩn y khoa.
- **Runtime OR-Tools** đo trên cấu hình máy và time limit của thực nghiệm; chưa đủ để khẳng định đáp ứng vận hành thực tế.
- **Xác thực và phân quyền.** Đăng nhập JWT (HS256, hạn 480 phút) và phân quyền theo vai trò đã gắn vào mọi API nghiệp vụ (mục [8](#8-tài-khoản-demo-và-phân-quyền)). Đây vẫn là mức demo: mật khẩu chung `123456`, `SECRET_KEY` mặc định trong code, token lưu ở `localStorage`, chưa có làm mới token, đổi mật khẩu, khoá tài khoản sau nhiều lần sai hay nhật ký truy cập. Chỉ dùng dữ liệu tổng hợp; triển khai thật cần bổ sung các phần này trước khi dùng dữ liệu bệnh nhân.
- **Ràng buộc cứng khi sửa tay.** DSS, OR-Tools và các API ghi phân công (`/assignments/manual`, `/assignments/{id}/override`, `/coordinator/assign`, `/coordinator/resolve-conflict`) dùng chung `SchedulingEngine.check_hard_constraints`. `/coordinator/optimize/apply` kiểm tra lại từng ca trước khi xác nhận: ca không còn đạt bị bỏ ra (`skippedRequests`) và yêu cầu quay về hàng chờ. Khung giờ khách chọn chưa phải ràng buộc cứng khi dời ca bằng API.
- **Tạo yêu cầu** được lưu vào CSDL qua Cổng khách hàng (`/portal` → `POST /api/v1/service-requests`). Form "Tạo yêu cầu" trong giao diện điều phối (`/requests`) chưa lưu xuống CSDL.
- **Bắt đầu ca và ghi kết quả** thực hiện trên trang nhân viên `/staff` (gọi `POST /api/v1/assignments/{id}/start` và `/result`). Nhân viên chỉ thao tác được ca của mình; API bắt đầu ca chưa so với giờ hẹn. Trang nhân viên chưa có bản đồ và thông báo.
- **Trạng thái "Đang thực hiện"** do backend ghi (`in_progress`) khi nhân viên bắt đầu ca. Nếu đã tới giờ hẹn mà chưa bắt đầu, Cổng chỉ hiện "Dự kiến đang thực hiện".
- **Địa chỉ chăm sóc.** Mỗi khách hàng một địa chỉ hồ sơ đã có tọa độ; bộ lập lịch tính khoảng cách theo tọa độ hồ sơ, nên Cổng khóa địa chỉ và API ghi đè `address/latitude/longitude` theo hồ sơ. Chưa hỗ trợ nhiều địa chỉ hoặc geocode địa chỉ mới. Mã phường vẫn lấy theo dữ liệu gửi lên.
- **Chưa hỗ trợ:** khách tự đổi giờ hoặc hủy yêu cầu, nhân viên nghỉ đột xuất và tìm người thay, màn hình quản trị tài khoản và danh mục.
- **Chủ nhật.** Nhân viên seed không có ca Chủ nhật; Cổng khóa Chủ nhật trên lịch và API `POST /service-requests` từ chối ngày Chủ nhật (400).
- **Khoảng cách trong bản demo.** Cặp khách–nhân viên mã 1–10 lấy từ bảng `travel_matrix` mẫu do `seed_database.py` nạp (khoảng cách giả lập theo chênh lệch mã); các cặp khác dùng cache/OSRM trực tuyến, thiếu mạng thì Haversine; số 99,94% OSRM chỉ đúng cho bộ thực nghiệm. Một lần gọi OSRM trực tuyến khi demo có thể ghi thêm vào `artifacts/data/routing_cache.json`.
- **Mức ưu tiên** không nằm trong điểm DSS và hàm mục tiêu OR-Tools.
- **Dashboard:** KPI đúng giờ luôn 100% khi có ca, tổng di chuyển luôn 0; độ tin cậy 90%/92% là số ghi cứng.
- **API `/ai/models/comparison`** trả bảng số gõ tay (MAE 4,39), khác số chính 4,71.

---

## 15. Xử lý sự cố thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| `connection refused` tới PostgreSQL | Kiểm tra dịch vụ PostgreSQL đang chạy, đúng cổng và mật khẩu trong `backend/.env`. |
| `password authentication failed` | Sửa `DB_PASSWORD` trong `.env` (mặc định trong code không phải mật khẩu của bạn). |
| `relation ... does not exist` | Chưa migrate: chạy `alembic upgrade head` trong thư mục `backend`. |
| Mọi ứng viên bị loại với lỗi `H3: … ngoài ca làm việc đăng ký` | Seed đã quá 14 ngày hoặc ngày đang xét là Chủ nhật: chạy lại `seed_database.py`. |
| Màn hình Đề xuất AI trống | Chưa seed, hoặc seed từ hôm trước nên 5 yêu cầu chờ không còn ở ngày mai: chạy lại `seed_database.py`. |
| `npm install` báo xung đột peer dependency | Dùng `--legacy-peer-deps`. |
| Tiếng Việt lỗi font trên console Windows | Chạy `chcp 65001` trước khi chạy script. |
| Frontend báo lỗi gọi `/api/v1/...` | Backend chưa chạy ở cổng 8000. |

---

**Liên hệ:** Nguyễn Thạch Thảo · GitHub [`thachthaok5`](https://github.com/thachthaok5) · Repository: [home-healthcare-system](https://github.com/thachthaok5/home-healthcare-system)

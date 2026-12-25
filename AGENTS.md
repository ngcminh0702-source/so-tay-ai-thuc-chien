# AGENTS.md — Sổ Tay AI Thực Chiến

## Tổng quan dự án
Hệ thống web sách cá nhân **"Sổ Tay AI Thực Chiến: Từ Tin Mạng Đến Quy Trình Làm Việc"** lưu trữ và xuất bản hoàn toàn từ 1 repo GitHub (`ngcminh0702-source/so-tay-ai-thuc-chien`):
- `/` (`index.html`, `assets/`): Web Đọc Sách tĩnh trên GitHub Pages (mobile-first, không cần build step).
- `/admin` (`admin/index.html`, `admin/admin.js`, `admin/admin.css`): Web Biên Tập tĩnh trên GitHub Pages, xác thực bằng Fine-grained GitHub PAT (`Contents: Read and write`), chỉ giữ trong `sessionStorage` của tab (mọi trang GitHub Pages cùng tài khoản dùng chung `localStorage`).
- `data/`: Nguồn dữ liệu duy nhất (Single Source of Truth):
  - `data/chapters.json`: Bìa sách + 6 chương cố định (`ch-1` đến `ch-6`) và các mục sách đã xuất bản.
  - `data/drafts.json`: Hàng đợi bản nháp do Trạm Windows (Gemini 2 tầng) tạo ra, chờ duyệt tại `/admin`.
  - `data/skip_log.json`: Phụ lục "Nhật ký Đã lọc — Skip Log" (hiển thị trên `/` và cho phép Khôi phục 1 bấm trên `/admin`).
  - `data/radar.md`: Hồ sơ công việc, dự án và mục tiêu cá nhân dùng để chấm điểm độ khớp (`radar_fit`).
- `worker/`: Cloudflare Worker + D1 webhook Telegram Bot 24/7 (chỉ nhận đúng `TELEGRAM_CHAT_ID`, hỗ trợ gom album theo `media_group_id`).
- `station/`: Trạm xử lý Windows (`Xu_Ly_Sach_AI.bat` + Python 3.15 pipeline: kéo hàng đợi -> `yt-dlp` -> Gemini Tầng 1 -> GitHub API check -> Gemini Tầng 2 + Search + `radar.md` -> cập nhật `drafts.json`/`skip_log.json` -> git push -> báo Telegram).

## Quy ước dữ liệu (JSON Contracts)
### 6 Chương cố định
- `ch-1`: Chương 1: Antigravity
- `ch-2`: Chương 2: Claude
- `ch-3`: Chương 3: Codex
- `ch-4`: Chương 4: Phối hợp Đa AI
- `ch-5`: Chương 5: Kho GitHub & Công cụ Tuyển chọn
- `ch-6`: Chương 6: Ứng dụng Thực chiến

### Trạng thái mục sách (`status`)
- `can_ap_dung` -> Nhãn hiển thị: `Cần áp dụng`
- `dang_dung` -> Nhãn hiển thị: `Đang dùng`
- `tham_khao` -> Nhãn hiển thị: `Tham khảo`

### Cấu trúc một `entry` chuẩn
```json
{
  "id": "entry-unique-id",
  "title": "Tên mục sách rõ ràng, thực chiến",
  "status": "can_ap_dung",
  "tags": ["tag1", "tag2"],
  "summary": "Tóm tắt 1-2 câu về giá trị thực tế.",
  "problem": "Vấn đề thực tế giải quyết được.",
  "workflow_steps": ["Bước 1", "Bước 2"],
  "radar_fit": {
    "score": 8,
    "reason": "Giải thích ngắn gọn độ khớp với data/radar.md."
  },
  "trust_check": {
    "verdict": "Đã kiểm chứng",
    "notes": "Ghi chú nguồn kiểm chứng / độ sống mã nguồn."
  },
  "repo_info": null,
  "sources": [{ "label": "Nguồn", "url": "https://example.com" }],
  "created_at": "2026-12-19T18:50:00+07:00",
  "updated_at": "2026-12-19T18:50:00+07:00"
}
```
Khi có repo GitHub, `repo_info` có dạng:
```json
{
  "url": "https://github.com/owner/repo",
  "stars": 1200,
  "last_commit": "2026-12-10",
  "license": "MIT"
}
```

### Tự xuất bản và nhãn Oke / Chưa chắc
Web chỉ phục vụ một người đọc, không có bước duyệt: với `auto_publish: true`, mọi bài Tầng 2 giữ lại đều lên thẳng `chapters.json`. `doubts()` (có ở cả `station/pipeline.py` và `assets/reader.js`, sửa thì sửa cả hai) quyết định nhãn: "Chưa chắc" khi chưa kiểm chứng được, thiếu link nguồn, Radar dưới 8 hoặc có trường tùy chọn `similar_to` (tên bài gần giống). Nhãn `trust_check.verdict` do `trust_label()` giới hạn theo những gì trạm thực sự kiểm tra.

## Quy tắc bảo mật & triển khai
- KHÔNG BAO GIỜ commit token, secret, PAT, hoặc `chat_id` vào repo.
- Web tĩnh dùng thuần HTML/CSS/Vanilla JS (ES modules hoặc script gọn nhẹ) để chạy thẳng trên GitHub Pages không cần bước build phức tạp.
- Khi gọi GitHub Contents API để ghi JSON/Markdown trên `/admin`, LUÔN encode/decode UTF-8 chuẩn (dùng `TextEncoder`/`TextDecoder` + base64) để không bao giờ lỗi tiếng Việt có dấu.
- Trên Windows: dùng `C:\Users\ACER\AppData\Local\Programs\Python\Python315\python.exe` nếu `python` không nằm trong PATH.

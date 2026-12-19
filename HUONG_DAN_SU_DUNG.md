# Hướng Dẫn Sử Dụng — Sổ Tay AI Thực Chiến (1 Trang)

## 1. Các đường dẫn quan trọng
- **Web Đọc Sách (`/`):** https://ngcminh0702-source.github.io/so-tay-ai-thuc-chien/
- **Web Biên Tập (`/admin`):** https://ngcminh0702-source.github.io/so-tay-ai-thuc-chien/admin/
- **Telegram Bot thu thập 24/7:** `@so_tay_AI_bot` (chỉ nhận tin từ tài khoản Telegram của bạn)
- **Trạm xử lý 1-click trên Windows:** `C:\Users\ACER\.gemini\antigravity\scratch\so-tay-ai-thuc-chien\Xu_Ly_Sach_AI.bat`
- **Kho GitHub (dữ liệu gốc):** https://github.com/ngcminh0702-source/so-tay-ai-thuc-chien

---

## 2. Quy trình sử dụng hằng ngày (3 bước)
1. **Gom tin trên điện thoại (24/7, kể cả khi tắt PC):**
   - Thấy bài Facebook / TikTok / kho GitHub hay → gửi thẳng link (hoặc gửi **album ảnh chụp bài viết + bình luận top**) vào **`@so_tay_AI_bot`**.
   - Bot trả lời `✅ Đã lưu vào hàng đợi Sổ Tay AI`. (Gõ `/status` bất cứ lúc nào để xem số bài đang chờ.)
2. **Xử lý 1 chạm trên máy tính:**
   - Khi mở máy Windows, **bấm đúp** vào file **`Xu_Ly_Sach_AI.bat`**.
   - Trạm tự động kéo hàng đợi → gom album ảnh → tải video `yt-dlp` (nếu Facebook chặn login mà chưa có ảnh, bot sẽ nhắn báo `Cần ảnh chụp màn hình`) → chạy AI 2 tầng kiểm chứng GitHub & chấm điểm `radar.md` → đẩy vào `drafts.json` hoặc `skip_log.json` → commit lên GitHub → gửi báo cáo kèm link `/admin` về Telegram.
3. **Duyệt & xuất bản tại `/admin`:**
   - Mở link `/admin` (trên điện thoại hoặc PC) → vào tab **Duyệt nháp** → bấm **Xuất bản** (vào đúng chương 1–6) hoặc **Đẩy Skip Log**. Sau ~30–60 giây, Web Đọc `/` tự cập nhật!

---

## 3. Cài đặt 1 lần duy nhất cho `/admin` (Fine-grained GitHub PAT)
Để trang `/admin` có quyền ghi trực tiếp lên GitHub (token chỉ lưu trong `localStorage` trình duyệt của bạn, **không** lưu lên mạng):
1. Vào GitHub → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**.
2. Ở mục **Repository access**, chọn **Only select repositories** → chọn `so-tay-ai-thuc-chien`.
3. Ở mục **Permissions → Repository permissions → Contents**, chọn **Read and write** → bấm **Generate token** và copy.
4. Mở trang `/admin` → dán token vào ô đăng nhập → bấm **Kiểm tra & Đăng nhập**.

---

## 4. Tùy chọn: Bật Gemini API 2 tầng (Miễn phí 0đ — Khuyên dùng cho video)
Mặc định Trạm Windows tự chạy bằng **Codex CLI (gói ChatGPT đang đăng nhập sẵn)** nếu chưa có khóa Gemini. Để bật thêm chế độ đọc video `.mp4` trực tiếp + Google Search Grounding bằng **Gemini 2.5 Flash / Pro (Free Tier 0đ, không cần thẻ)**:
1. Mở https://aistudio.google.com/apikey → đăng nhập Google → bấm **Create API key** → Copy.
2. Mở file cục bộ `station\config.local.json` (file này không đẩy lên GitHub) và dán khóa vào dòng `"gemini_api_key": "..."`.

---

## 5. 5 tính năng chính trong `/admin` & Cập nhật `radar.md`
- **Duyệt nháp:** Chỉnh sửa nhanh, chọn chương 1–6, bấm **Xuất bản** hoặc **Đẩy Skip Log**.
- **Bố cục & Bài viết:** Kéo-thả sắp xếp thứ tự / chuyển chương (trên điện thoại dùng nút Lên/Xuống/Chuyển chương), thêm/sửa/xóa bài.
- **Gộp bài trùng chủ đề:** Chọn từ 2 bài trở lên → hệ thống tự gộp sẵn tag, bước làm, nguồn → chỉnh lại và xuất bản thành 1 bài duy nhất.
- **Quản lý `radar.md`:** Chỉnh trực tiếp hồ sơ công việc/mục tiêu (hoặc trao đổi với Antigravity để tự cập nhật & commit).
- **Skip Log:** Xem các bài đã bị lọc và bấm **Khôi phục 1 bấm** để đưa lại về hàng đợi nháp nếu muốn dùng lại.

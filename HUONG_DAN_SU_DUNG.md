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
2. **Xử lý trên điện thoại, kể cả khi tắt PC**
   - Sau khi gửi link, ảnh hoặc video và thấy bot xác nhận, gõ `/run` ngay trong Telegram hoặc chờ GitHub Actions tự kiểm tra hàng đợi mỗi 2 giờ.
   - Sau khoảng 2–5 phút cho lượt xử lý ngắn, mở link **Đọc ngay** trong báo cáo Telegram để xem bài mới trên Web Đọc `/`. Có thể cần đợi thêm nếu hàng đợi dài hoặc GitHub Pages đang cập nhật.
   - Không cần duyệt: bài nào AI giữ lại cũng tự lên web, gắn nhãn **✓ Oke** hoặc **⚠ Chưa chắc** kèm lý do. Bài bị loại vào Skip Log.
   - Facebook/TikTok hay chặn máy chủ GitHub. Link nào bị chặn sẽ được giữ lại cho **máy tính ở nhà** tự tải (`station\pipeline.py --home-only`, chạy theo lịch Windows, nhật ký ở `station\logs\home.log`). Chạy `Xu_Ly_Sach_AI.bat` cũng xử lý các link này.
   - Nếu máy ở nhà cũng không tải được video, bot sẽ nhắn yêu cầu. Hãy **trả lời (reply)** đúng tin đó kèm video hoặc ảnh để bot ghép với link cũ.
   - Bài lỗi được thử tối đa 3 lần rồi dừng. Gõ `/retry` để đưa các bài lỗi về hàng đợi.
   - Bạn cũng có thể chạy `Xu_Ly_Sach_AI.bat` để xử lý từ máy Windows.
3. **Quản lý bài tại `/admin`**
   - Mở **Bố cục & Bài viết** để sửa hoặc xóa bài và lưu thay đổi lên GitHub. Tab này tự mở khi hàng đợi nháp trống.
   - Khi xử lý bằng trạm Windows, đặt `"auto_publish": false` trong `station\config.local.json` để đưa các bài đạt yêu cầu vào **Duyệt nháp** trước khi xuất bản.

---

## 3. Cài đặt 1 lần duy nhất cho `/admin` (Fine-grained GitHub PAT)
Để trang `/admin` có quyền ghi trực tiếp lên GitHub (token chỉ giữ trong tab đang mở, đóng tab là phải dán lại, **không** lưu lên mạng):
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
- **Gộp bài trùng chủ đề** tự gợi ý các cặp có chung kho GitHub, tag hoặc từ khóa. Bấm **Chọn cặp này để gộp** để mở bản gộp điền sẵn, hoặc tự chọn từ hai bài trở lên. Kiểm tra nội dung rồi xuất bản bản gộp.
- **Quản lý `radar.md`:** Chỉnh trực tiếp hồ sơ công việc/mục tiêu (hoặc trao đổi với Antigravity để tự cập nhật & commit).
- **Skip Log:** Xem các bài đã bị lọc và bấm **Khôi phục 1 bấm** để đưa lại về hàng đợi nháp nếu muốn dùng lại.

## 6. Cài đặt một lần cho xử lý trên mây

1. Đưa workflow `process-queue.yml` lên nhánh mặc định `main` và bật GitHub Actions cho kho.
2. Trong kho GitHub, mở **Settings → Secrets and variables → Actions**. Thêm `WORKER_URL` (URL HTTPS gốc của Worker), `STATION_API_KEY` (cùng giá trị với secret trên Worker) và `GEMINI_API_KEY`.
3. Tạo fine-grained PAT chỉ cho kho này với quyền **Contents: Read and write**. Lưu vào Actions secret `PAGES_PUBLISH_TOKEN` để lần đẩy dữ liệu từ workflow kích hoạt GitHub Pages. Giữ nguồn xuất bản Pages ở `main` và `/(root)`. [Tài liệu cấu hình nguồn GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
4. Tạo fine-grained PAT chỉ cho kho này với quyền **Actions: Read and write**. Lưu vào Cloudflare Worker secret `GITHUB_DISPATCH_TOKEN` (ví dụ `wrangler secret put GITHUB_DISPATCH_TOKEN` trong thư mục `worker`) và triển khai Worker có hỗ trợ `/run`.

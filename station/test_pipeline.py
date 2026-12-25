"""Run with python -m unittest discover -s station."""

import json
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import call, patch

if __package__:
    from . import pipeline
else:
    import pipeline


def row(item_id, group=None, text="", urls=(), photo=None, message_id=0):
    return {"id": item_id, "media_group_id": group, "text_content": text,
            "urls": list(urls), "photo_file_id": photo, "telegram_message_id": message_id}


class QueueTests(unittest.TestCase):
    def test_album_order_and_standalone_items(self):
        first_url = "https://youtu.be/a"
        second_url = "https://github.com/owner/project"
        bundles = pipeline.group_queue([
            row("a2", "album", "Bình luận", [first_url, second_url], "photo-2", 3),
            row("single1", text="Mục một"),
            row("a1", "album", "Bài đăng", [first_url], "photo-1", 1),
            row("single2", text="Mục hai"),
        ])
        self.assertEqual(bundles, [
            {"ids": ["a1", "a2"], "text_content": "Bài đăng\nBình luận",
             "urls": [first_url, second_url], "photo_file_ids": ["photo-1", "photo-2"]},
            {"ids": ["single1"], "text_content": "Mục một", "urls": [], "photo_file_ids": []},
            {"ids": ["single2"], "text_content": "Mục hai", "urls": [], "photo_file_ids": []},
        ])

    def test_facebook_download_routes_to_alert_or_proceeds_with_photo(self):
        url = "https://fb.watch/abc"
        without_photo = pipeline.group_queue([row("a", text=url, urls=[url])])[0]
        with_photo = {**without_photo, "photo_file_ids": ["telegram-photo"]}
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            with patch.object(pipeline, "run_tool") as tool:
                tool.return_value.returncode = 1
                tool.return_value.stderr = "This video is private"
                tool.return_value.stdout = ""
                with patch.object(pipeline.Worker, "photo", return_value=(b"\xff\xd8\xff", {})):
                    worker = pipeline.Worker({"worker_url": "https://example.com", "station_api_key": "mock"})
                    self.assertEqual(pipeline.download_media(worker, without_photo, folder)[3], [url])
                    images, _, _, blocked = pipeline.download_media(worker, with_photo, folder)
                    self.assertEqual(blocked, [])
                    self.assertEqual(len(images), 1)
                    self.assertTrue(images[0].is_file())

    def test_facebook_share_passes_canonical_reel_to_yt_dlp(self):
        url = "https://www.facebook.com/share/r/abc/"
        canonical = "https://www.facebook.com/reel/123/"
        bundle = pipeline.group_queue([row("a", text=url, urls=[url])])[0]
        with (tempfile.TemporaryDirectory() as work,
              patch.object(pipeline.MEDIA_OPENER, "open") as open_url,
              patch.object(pipeline, "run_tool", return_value=failed_download()) as tool):
            open_url.return_value.__enter__.return_value.geturl.return_value = canonical
            pipeline.download_media(None, bundle, Path(work))
        request = open_url.call_args.args[0]
        self.assertEqual(request.full_url, url)
        self.assertEqual(request.get_method(), "HEAD")
        self.assertEqual(request.get_header("Accept-language"), "vi-VN,vi;q=0.9,en;q=0.8")
        self.assertEqual(tool.call_args.args[1][-1], canonical)


def failed_download():
    return SimpleNamespace(returncode=1, stderr="ERROR: Unable to extract video data", stdout="")


class TikwmTests(unittest.TestCase):
    def test_falls_back_to_tikwm_video_with_metadata(self):
        url = "https://vt.tiktok.com/abc/"
        play_url = "https://www.tikwm.com/video/example.mp4"
        bundle = pipeline.group_queue([row("a", text=url, urls=[url])])[0]
        video = b"\x00\x00\x00\x18ftypisom"
        response = json.dumps({"code": 0, "data": {
            "play": "http://example.com/video.mp4",
            "hdplay": play_url, "title": "Video tiếng Việt", "author": {"nickname": "Tác giả"},
        }}).encode("utf-8")
        with (tempfile.TemporaryDirectory() as work,
              patch.object(pipeline, "run_tool", return_value=failed_download()) as tool,
              patch.object(pipeline, "request", side_effect=[(response, {}), (video, {})]) as request):
            images, videos, metadata, blocked = pipeline.download_media(None, bundle, Path(work))
            self.assertEqual([path.name for path in videos], ["tiktok-1.mp4"])
            self.assertEqual(videos[0].read_bytes(), video)
        self.assertEqual(images, [])
        self.assertEqual(blocked, [])
        self.assertEqual(metadata, [{"webpage_url": url, "title": "Video tiếng Việt", "author": "Tác giả"}])
        self.assertEqual(tool.call_args.args[0], "yt-dlp")
        api, media = request.call_args_list
        self.assertEqual(api.args[0], "https://www.tikwm.com/api/")
        self.assertEqual(api.kwargs["raw"], b"url=https%3A%2F%2Fvt.tiktok.com%2Fabc%2F&hd=1")
        self.assertEqual(api.kwargs["headers"]["Content-Type"], "application/x-www-form-urlencoded")
        self.assertEqual(media.args[0], play_url)
        self.assertEqual(media.kwargs["max_bytes"], 80 * 1024 * 1024)

    def test_falls_back_to_at_most_eight_tikwm_slides(self):
        url = "https://vm.tiktok.com/slides/"
        bundle = pipeline.group_queue([row("a", text=url, urls=[url])])[0]
        slides = [f"https://www.tikwm.com/image/{index}.jpg" for index in range(10)]
        response = json.dumps({"code": 0, "data": {"images": slides, "title": "Bộ ảnh"}}).encode()
        jpeg = b"\xff\xd8\xff"
        with (tempfile.TemporaryDirectory() as work,
              patch.object(pipeline, "run_tool", return_value=failed_download()),
              patch.object(pipeline, "request", side_effect=[(response, {}), *([(jpeg, {})] * 8)]) as request):
            images, videos, metadata, blocked = pipeline.download_media(None, bundle, Path(work))
            self.assertEqual(len(images), 8)
            self.assertTrue(all(path.read_bytes() == jpeg for path in images))
        self.assertEqual([call.args[0] for call in request.call_args_list[1:]], slides[:8])
        self.assertEqual(videos, [])
        self.assertEqual(metadata, [{"webpage_url": url, "title": "Bộ ảnh"}])
        self.assertEqual(blocked, [])


class ExtractionTests(unittest.TestCase):
    def test_repo_names_and_urls_are_deduplicated(self):
        self.assertEqual(pipeline.extract_repos([
            "https://github.com/First/Project.git",
            "https://www.github.com/first/PROJECT/issues/12",
            "https://github.com/topics/testing",
            "https://github.com.evil.example/owner/repo",
            "https://github.com/One/Other?tab=readme",
        ], ["first/project", "New/Another.git", "new/another", "../bad", "bad/no space"]),
            ["First/Project", "One/Other", "New/Another"])

    def test_extracts_one_fenced_object_without_interpreting_content(self):
        fence = chr(96) * 3
        expected = {"title": "Tiếng Việt có dấu và ký tự }"}
        response = f"\n{fence}JSON\n{json.dumps(expected, ensure_ascii=False)}\n{fence}\n"
        self.assertEqual(pipeline.json_object(response), expected)
        self.assertEqual(pipeline.json_object(json.dumps(expected)), expected)
        for invalid in ("[]", '{"a": 1} {"b": 2}', "prefix " + response, "{'a': 1}"):
            with self.subTest(invalid=invalid), self.assertRaises(pipeline.StationError):
                pipeline.json_object(invalid)


class GeminiTests(unittest.TestCase):
    def test_tier1_uses_frames_for_large_video_and_retries_uploaded_video_on_503(self):
        gemini = pipeline.Gemini("mock")
        config = {"tier1_model": "gemini-2.5-flash"}
        bundle = {"text_content": "", "urls": []}
        response = {
            "is_spam_or_clickbait": False, "spam_reason": "", "title": "Video",
            "summary": "", "extracted_text": "", "github_repos": [], "urls": [],
            "needs_deeper_thinking": False,
        }
        uploaded = {"fileData": {"mimeType": "video/mp4", "fileUri": "mock"}}
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            large = folder / "large.mp4"
            small = folder / "small.mp4"
            with large.open("wb") as video:
                video.truncate(3 * 1024 * 1024 + 1)
            with small.open("wb") as video:
                video.truncate(3 * 1024 * 1024)
            photo, large_frame, small_frame = (
                folder / name for name in ("photo.jpg", "large-frame.jpg", "small-frame.jpg")
            )
            for image in (photo, large_frame, small_frame):
                image.write_bytes(image.name.encode())

            with (
                patch.object(pipeline, "video_frames", side_effect=[
                    [large_frame], [large_frame, small_frame],
                ]) as frames,
                patch.object(gemini, "upload", return_value=uploaded) as upload,
                patch.object(gemini, "generate", side_effect=[
                    pipeline.RequestError("Gemini", 503), response,
                ]) as generate,
            ):
                videos = [large, small]
                result = pipeline.tier1(config, gemini, bundle, [photo], videos, [], folder)

            self.assertEqual(result, response)
            upload.assert_called_once_with(small)
            self.assertEqual(frames.call_args_list, [call([large]), call(videos)])
            self.assertEqual([request.kwargs["media"] for request in generate.call_args_list], [
                [pipeline.inline_image(photo), pipeline.inline_image(large_frame), uploaded],
                [pipeline.inline_image(photo), pipeline.inline_image(large_frame),
                 pipeline.inline_image(small_frame)],
            ])

    def test_generate_text_retries_http_503(self):
        gemini = pipeline.Gemini("mock")
        endpoint = "https://example.com/generate"
        body = {"contents": []}
        response = {"candidates": [{"content": {"parts": [{"text": "OK"}]}}]}
        with (
            patch.object(pipeline, "request_json", side_effect=[
                pipeline.RequestError("Gemini", 503), response,
            ]) as request_json,
            patch.object(pipeline.time, "sleep") as sleep,
            self.assertLogs(level="WARNING") as logs,
        ):
            self.assertEqual(gemini.generate_text(endpoint, body), "OK")

        self.assertEqual(request_json.call_count, 2)
        self.assertEqual(request_json.call_args_list[0], request_json.call_args_list[1])
        sleep.assert_called_once_with(3)
        self.assertIn("503", logs.output[0])

    def test_search_503_retries_without_search_then_uses_flash_latest(self):
        gemini = pipeline.Gemini("mock")
        schema = pipeline.object_schema(title=pipeline.STRING)
        model = "gemini-3-pro-preview"
        with (
            patch.object(gemini, "generate_text", side_effect=[
                pipeline.RequestError("Gemini", 503),
                pipeline.RequestError("Gemini", 503),
                '{"title": "Bản nháp"}',
            ]) as generate,
            self.assertLogs(level="WARNING"),
        ):
            result = gemini.generate(model, "Phân tích", schema, search=True)

        self.assertEqual(result, {"title": "Bản nháp"})
        grounded, primary, fallback = (call.args for call in generate.call_args_list)
        self.assertEqual(grounded[0], primary[0])
        self.assertTrue(primary[0].endswith(f"/{model}:generateContent"))
        self.assertEqual(grounded[1]["tools"], [{"google_search": {}}])
        self.assertNotIn("tools", primary[1])
        self.assertTrue(fallback[0].endswith("/gemini-flash-latest:generateContent"))
        self.assertEqual(fallback[1], primary[1])

    def test_gemini_25_grounds_then_formats(self):
        gemini = pipeline.Gemini("mock")
        schema = pipeline.object_schema(title=pipeline.STRING)
        with patch.object(gemini, "generate_text", side_effect=[
            "Đã đối chiếu với https://example.com", '{"title": "Bản nháp"}',
        ]) as generate:
            result = gemini.generate("gemini-2.5-pro", "Phân tích", schema, search=True)
        self.assertEqual(result, {"title": "Bản nháp"})
        grounded, formatted = (call.args[1] for call in generate.call_args_list)
        self.assertEqual(grounded["tools"], [{"google_search": {}}])
        self.assertEqual(formatted["generationConfig"]["responseJsonSchema"], schema)
        self.assertIn("https://example.com", formatted["contents"][0]["parts"][-1]["text"])


class DataTests(unittest.TestCase):
    def setUp(self):
        # These tests also run inside GitHub Actions.
        cloud = patch.dict(pipeline.os.environ, {"GITHUB_ACTIONS": ""})
        cloud.start()
        self.addCleanup(cloud.stop)
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.data = Path(work.name)
        self.book_path = self.data / "chapters.json"
        self.drafts_path = self.data / "drafts.json"
        self.skips_path = self.data / "skip_log.json"
        pipeline.write_json(self.book_path, {"meta": {"updated_at": ""},
                            "chapters": [{"id": chapter_id, "entries": []}
                                         for chapter_id in sorted(pipeline.CHAPTERS)]})
        pipeline.write_json(self.drafts_path, {"updated_at": "", "drafts": []})
        pipeline.write_json(self.skips_path, {"updated_at": "", "items": []})

    def decision(self, action):
        return {
            "decision": action, "suggested_chapter_id": "ch-5", "skip_reason": "Kho đã ngừng bảo trì.",
            "ai_notes": "Rà lần cuối trước khi xuất bản.",
            "entry": {
                "id": "ignored", "title": "Kho công cụ tiếng Việt", "status": "tham_khao",
                "tags": ["mini-tool"], "summary": "Đọc dữ liệu.", "problem": "Kiểm tra dữ liệu cũ.",
                "workflow_steps": ["Mở bộ mẫu."], "radar_fit": {"score": 3, "reason": "Đã cũ."},
                "trust_check": {"verdict": "Kiểm chứng", "notes": "Đã đối chiếu."},
                "repo_info": {"url": "https://github.com/owner/repo", "stars": 999,
                              "last_commit": "2000-01-01", "license": "made-up"},
                "sources": [{"label": "Kho mẫu", "url": "https://github.com/owner/repo"}],
                "created_at": "", "updated_at": "",
            },
        }

    def test_extraction_failure_acks_need_screenshot_without_ai_or_skip_log(self):
        original = self.skips_path.read_bytes()
        config = {"worker_url": "https://example.com", "station_api_key": "mock",
                  "git_auto_push": False, "engine": "gemini_api", "gemini_api_key": "mock",
                  "admin_url": "https://example.com/admin"}
        args = SimpleNamespace(limit=None, dry_run=False)
        cases = [
            ("https://fb.watch/abc", "https://fdown.vn/"),
            ("https://www.tiktok.com/@example/video/123", "https://snaptik.vn/"),
            ("https://youtu.be/abc", None),
        ]
        for url, helper in cases:
            with self.subTest(url=url):
                text = f"{url}\n" + "x" * 119 + " /run"
                pending = [row("a", text=text, urls=[url])]
                with (patch.object(pipeline, "run_tool", return_value=failed_download()),
                      patch.object(pipeline, "request_json", return_value={"code": -1}),
                      patch.object(pipeline, "read_json", side_effect=lambda path: json.loads(
                          (self.data / path.name).read_text(encoding="utf-8"))),
                      patch.object(pipeline.Worker, "pending", return_value=pending),
                      patch.object(pipeline.Worker, "ack") as ack,
                      patch.object(pipeline, "send_telegram") as notify,
                      patch.object(pipeline, "tier1") as tier1,
                      patch.object(pipeline, "apply_decision") as apply_decision):
                    self.assertEqual(pipeline.run(config, args, self.data), 0)
                    ack.assert_called_once_with(pipeline.group_queue(pending)[0], "need_screenshot",
                                                pipeline.SCREENSHOT_NOTE)
                    tier1.assert_not_called()
                    apply_decision.assert_not_called()
                message = notify.call_args_list[0].args[1]
                for fragment in [url, "trên mây", "@so_tay_AI_bot", "ảnh chụp màn hình", "Xu_Ly_Sach_AI.bat"]:
                    self.assertIn(fragment, message)
                if helper:
                    self.assertIn(helper, message)
                self.assertEqual(self.skips_path.read_bytes(), original)

    def test_draft_shape_deduplication_and_verified_repo_facts(self):
        bundle = pipeline.group_queue([row("tg_123456789_1")])[0]
        decision = self.decision("draft")
        facts = [{"verified": True, "requested": "owner/repo", "url": "https://github.com/owner/repo",
                  "stargazers_count": 42, "pushed_at": "2026-12-10T00:00:00Z", "license": "MIT"}]
        original_book = self.book_path.read_bytes()
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision, facts=facts,
                                                 auto_publish=False), ("done", True))
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision,
                                                 auto_publish=False), ("done", False))
        self.assertEqual(self.book_path.read_bytes(), original_book)
        result = pipeline.read_json(self.drafts_path)
        self.assertEqual(len(result["drafts"]), 1)
        draft = result["drafts"][0]
        self.assertEqual(set(draft), {"id", "suggested_chapter_id", "queue_item_id", "ai_notes", "created_at", "entry"})
        self.assertEqual(draft["queue_item_id"], pipeline.queue_key(bundle))
        self.assertNotIn("tg_123456789_1", self.drafts_path.read_text(encoding="utf-8"))
        self.assertEqual(draft["entry"]["title"], decision["entry"]["title"])
        self.assertEqual(draft["entry"]["repo_info"], {"url": "https://github.com/owner/repo", "stars": 42,
                                                       "last_commit": "2026-12-10", "license": "MIT"})
        pipeline.validate(draft["entry"], pipeline.ENTRY_SCHEMA)

    def test_auto_publish_writes_book_and_deduplicates_by_id_or_title_and_sources(self):
        bundle = pipeline.group_queue([row("queue-publish")])[0]
        decision = self.decision("draft")
        original_drafts = self.drafts_path.read_bytes()
        original_book = self.book_path.read_bytes()
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision, auto_publish=True,
                                                 dry_run=True), ("done", True))
        self.assertEqual(self.book_path.read_bytes(), original_book)
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision, auto_publish=True), ("done", True))
        book = pipeline.read_json(self.book_path)
        target = next(chapter for chapter in book["chapters"] if chapter["id"] == "ch-5")
        entry, = target["entries"]
        self.assertEqual(entry["id"], "entry-" + pipeline.queue_key(bundle))
        self.assertEqual(entry["title"], decision["entry"]["title"])
        self.assertEqual(book["meta"]["updated_at"], entry["updated_at"])
        pipeline.validate(entry, pipeline.ENTRY_SCHEMA)
        self.assertEqual(self.drafts_path.read_bytes(), original_drafts)

        published = self.book_path.read_bytes()
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision), ("done", False))
        other_bundle = pipeline.group_queue([row("another-queue-item")])[0]
        decision["suggested_chapter_id"] = "ch-2"
        decision["entry"]["sources"][0]["label"] = "Nhãn nguồn khác"
        self.assertEqual(pipeline.apply_decision(self.data, other_bundle, decision), ("done", False))
        self.assertEqual(self.book_path.read_bytes(), published)

    def test_auto_publish_defaults_to_chapter_six_for_an_unknown_chapter(self):
        bundle = pipeline.group_queue([row("queue-fallback")])[0]
        decision = self.decision("draft")
        decision["suggested_chapter_id"] = "ch-unknown"
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision), ("done", True))
        chapters = pipeline.read_json(self.book_path)["chapters"]
        self.assertEqual([chapter["id"] for chapter in chapters if chapter["entries"]], ["ch-6"])

    def test_skip_keeps_restore_entry_and_dry_run_leaves_data_unchanged(self):
        bundle = pipeline.group_queue([row("queue-skip", urls=["https://example.com"])])[0]
        decision = self.decision("skip")
        original = self.skips_path.read_bytes()
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision, dry_run=True), ("skipped", True))
        self.assertEqual(self.skips_path.read_bytes(), original)
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision), ("skipped", True))
        self.assertEqual(pipeline.apply_decision(self.data, bundle, decision), ("skipped", False))
        item, = pipeline.read_json(self.skips_path)["items"]
        self.assertEqual(set(item), {"id", "title", "source_url", "reason", "stage", "radar_score",
                                     "suggested_chapter_id", "original_draft", "skipped_at"})
        self.assertEqual(item["stage"], "tier2")
        self.assertEqual(item["source_url"], "https://example.com")
        self.assertEqual(item["radar_score"], 3)
        self.assertIsNone(item["original_draft"]["repo_info"])
        self.assertEqual(item["original_draft"]["workflow_steps"], ["Mở bộ mẫu."])
        pipeline.validate(item["original_draft"], pipeline.ENTRY_SCHEMA)

    def test_doubtful_entries_are_published_with_reasons(self):
        def publish(name, change, urls=()):
            decision = self.decision("draft")
            decision["entry"]["radar_fit"]["score"] = 8
            change(decision["entry"])
            bundle = pipeline.group_queue([row(name, urls=urls)])[0]
            self.assertEqual(pipeline.apply_decision(self.data, bundle, decision), ("done", True))
            entry = list(pipeline.published_entries(pipeline.read_json(self.book_path)))[-1]
            line = pipeline.describe_result(self.data, bundle, {"reader_url": "https://example.com/"})[1]
            return entry, pipeline.doubts(entry), line

        original = self.drafts_path.read_bytes()
        first, reasons, line = publish("first", lambda entry: entry.update(
            title="Everything Claude Code (ECC): Tham khảo kiến trúc tối ưu harness và tiết kiệm token"))
        self.assertEqual(reasons, [])
        self.assertIn("✅ Oke", line)
        entry, reasons, line = publish("second", lambda entry: entry.update(
            title="Tham khảo kiến trúc ECC (Everything Claude Code) và tiết kiệm token", sources=[]),
            ["https://vt.tiktok.com/abc/"])
        self.assertEqual(entry["similar_to"], first["title"])
        self.assertEqual(entry["sources"], [{"label": "Bài gốc", "url": "https://vt.tiktok.com/abc/"}])
        self.assertEqual(len(reasons), 1)
        self.assertIn("⚠️ Chưa chắc: có thể trùng", line)
        _, reasons, _ = publish("third", lambda entry: entry.update(
            title="Khác hẳn", sources=[], radar_fit={"score": 7, "reason": ""},
            trust_check={"verdict": "Chưa kiểm chứng", "notes": ""}))
        self.assertEqual(reasons, ["chưa kiểm chứng được", "không có link nguồn", "chưa sát việc của bạn"])
        self.assertEqual(self.drafts_path.read_bytes(), original)

    def test_blocked_link_moves_from_github_to_the_home_pc(self):
        config = {"worker_url": "https://example.com", "station_api_key": "mock", "git_auto_push": False,
                  "engine": "gemini_api", "gemini_api_key": "mock", "reader_url": "https://example.com/",
                  "admin_url": "https://example.com/admin"}
        url = "https://vt.tiktok.com/abc/"

        def run(note, cloud, home_only=False, result=None):
            args = SimpleNamespace(limit=None, dry_run=False, home_only=home_only)
            pending = [{**row("a", urls=[url]), "note": note}]
            with (patch.dict(pipeline.os.environ, {"GITHUB_ACTIONS": "true" if cloud else ""}),
                  patch.object(pipeline.Worker, "pending", return_value=pending),
                  patch.object(pipeline.Worker, "ack") as ack,
                  patch.object(pipeline, "send_telegram") as notify,
                  patch.object(pipeline, "process_bundle", side_effect=[
                      result or ("need_screenshot", True, [url])]) as process):
                pipeline.run(config, args, self.data)
            return process.called, ack.call_args and ack.call_args.args[1:], notify.call_args_list

        called, ack, messages = run(None, cloud=True)
        self.assertTrue(called)
        self.assertEqual(ack[0], "pending")
        self.assertTrue(ack[1].startswith("home:"))
        self.assertIn("Máy tính ở nhà", messages[0].args[1])
        self.assertFalse(run(ack[1], cloud=True)[0])
        self.assertFalse(run(None, cloud=False, home_only=True)[0])
        self.assertEqual(run(ack[1], cloud=False, home_only=True)[1][0], "need_screenshot")
        with self.assertLogs(level="ERROR"):
            failed = run(ack[1], cloud=False, home_only=True, result=pipeline.StationError("x"))
        self.assertEqual(failed[1], ("pending", "home:retry:1 x"))

    def test_failures_are_counted_then_stopped(self):
        config = {"worker_url": "https://example.com", "station_api_key": "mock", "git_auto_push": False,
                  "engine": "gemini_api", "gemini_api_key": "mock", "reader_url": "https://example.com/",
                  "admin_url": "https://example.com/admin"}
        args = SimpleNamespace(limit=None, dry_run=False)
        for note, status, attempt in ((None, "pending", 1), ("retry:1 x", "pending", 2), ("retry:2 x", "error", 3)):
            pending = [{**row("a", urls=["https://example.com/post"]), "note": note}]
            with (self.subTest(note=note), self.assertLogs(level="ERROR"),
                  patch.object(pipeline.Worker, "pending", return_value=pending),
                  patch.object(pipeline.Worker, "ack") as ack,
                  patch.object(pipeline, "send_telegram") as notify,
                  patch.object(pipeline, "process_bundle", side_effect=pipeline.RequestError("Gemini", 503))):
                self.assertEqual(pipeline.run(config, args, self.data), 1)
                self.assertEqual(ack.call_args.args[1:], (status, f"retry:{attempt} Gemini: 503"))
                self.assertIn(f"lần {attempt}/3", notify.call_args.args[1])
                self.assertIn("https://example.com/post", notify.call_args.args[1])

    def test_report_links_to_the_published_entry(self):
        bundle = pipeline.group_queue([row("queue-report")])[0]
        pipeline.apply_decision(self.data, bundle, self.decision("draft"))
        kind, line = pipeline.describe_result(self.data, bundle, {"reader_url": "https://example.com/book/"})
        self.assertEqual(kind, "done")
        self.assertIn("Kho công cụ tiếng Việt", line)
        self.assertIn("https://example.com/book/#entry-" + pipeline.queue_key(bundle), line)

    def test_check_queue_reports_without_processing(self):
        output = self.data / "output"
        args = SimpleNamespace(limit=None, dry_run=False, check_queue=True)
        for pending, expected in (([], "false"), ([row("a")], "true")):
            output.write_text("")
            with (patch.dict(pipeline.os.environ, {"GITHUB_OUTPUT": str(output)}),
                  patch.object(pipeline.Worker, "pending", return_value=pending),
                  patch.object(pipeline, "process_bundle") as process):
                self.assertEqual(pipeline.run({"worker_url": "https://example.com", "station_api_key": "x"},
                                              args, self.data), 0)
                process.assert_not_called()
            self.assertEqual(output.read_text(), f"has_items={expected}\n")


class EvidenceTests(unittest.TestCase):
    def test_label_never_exceeds_the_checks_performed(self):
        verified = [{"verified": True}]
        self.assertEqual(pipeline.trust_label("Đã kiểm chứng", False, []), "Chưa kiểm chứng")
        self.assertEqual(pipeline.trust_label("Đã kiểm chứng", False, verified), "Đã xác minh kho, chưa tra web")
        self.assertEqual(pipeline.trust_label("Đã kiểm chứng", True, []), "Đã kiểm chứng")
        self.assertEqual(pipeline.trust_label("Chưa đủ bằng chứng", True, verified), "Chưa kiểm chứng")

    def test_search_counts_only_with_grounding_sources(self):
        gemini = pipeline.Gemini("mock")
        for metadata, expected in ({}, False), ({"groundingChunks": [{"web": {}}]}, True):
            response = {"candidates": [{"content": {"parts": [{"text": "{}"}]}, "groundingMetadata": metadata}]}
            with patch.object(pipeline, "request_json", return_value=response):
                gemini.generate("gemini-4-helium", "x", {}, search=True)
            self.assertEqual(gemini.search_used, expected)

    @unittest.skipUnless(shutil.which("ffmpeg"), "cần ffmpeg")
    def test_large_video_keeps_audio_and_dense_frames(self):
        with tempfile.TemporaryDirectory() as work:
            video = Path(work) / "clip.mp4"
            pipeline.run_tool("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=d=30:r=5",
                                         "-f", "lavfi", "-i", "sine=d=30", "-shortest", str(video)])
            parts = pipeline.video_parts([video])
        types = [part["inlineData"]["mimeType"] for part in parts]
        self.assertEqual(types[-1], "audio/mp3")
        self.assertGreaterEqual(types.count("image/jpeg"), 8)


if __name__ == "__main__":
    unittest.main()

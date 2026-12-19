"""Run with python -m unittest discover -s station."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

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

    def test_facebook_wall_requests_screenshot_only_with_thin_context(self):
        url = "https://www.facebook.com/video/123"
        error = "ERROR: HTTP Error 403: login required"
        without_photo = pipeline.group_queue([row("a", text=url, urls=[url])])[0]
        with_photo = pipeline.group_queue([row("b", text=url, urls=[url], photo="photo")])[0]
        rich_context = {**without_photo, "text_content": "Bài đăng " * 20}
        self.assertTrue(pipeline.needs_screenshot(url, error, without_photo))
        self.assertFalse(pipeline.needs_screenshot(url, error, with_photo))
        self.assertFalse(pipeline.needs_screenshot(url, error, rich_context))
        self.assertFalse(pipeline.needs_screenshot(url, "Connection timed out", without_photo))
        self.assertFalse(pipeline.needs_screenshot("https://example.com/facebook.com", error, without_photo))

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
                    self.assertEqual(pipeline.download_media(worker, without_photo, folder)[3], url)
                    images, _, _, blocked = pipeline.download_media(worker, with_photo, folder)
                    self.assertIsNone(blocked)
                    self.assertEqual(len(images), 1)
                    self.assertTrue(images[0].is_file())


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


if __name__ == "__main__":
    unittest.main()

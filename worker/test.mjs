import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import worker, { extractUrls, safeEqual } from "./src/index.js";

const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const stationHeaders = { Authorization: "Bearer test-station-key" };
const webhookHeaders = { "X-Telegram-Bot-Api-Secret-Token": "test-webhook-secret" };
const chat = { id: -10001 };

function setup(t, { githubStatus } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  t.after(() => sqlite.close());
  const DB = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      function bound(params) {
        const prepared = {
          all() {
            return { results: statement.all(...params) };
          },
          run() {
            const { changes } = statement.run(...params);
            return { results: [], meta: { changes } };
          },
        };
        prepared.execute = statement.columns().length > 0 ? prepared.all : prepared.run;
        return prepared;
      }
      return { ...bound([]), bind: (...params) => bound(params) };
    },
    batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    DB,
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    ALLOWED_CHAT_ID: String(chat.id),
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret",
    STATION_API_KEY: "test-station-key",
  };
  const calls = [];
  const fileBytes = Uint8Array.of(0, 128, 255);
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.origin === "https://api.github.com" && githubStatus !== undefined) {
      return new Response(null, { status: githubStatus });
    }
    assert.equal(url.origin, "https://api.telegram.org");
    if (url.pathname === "/bottest-bot-token/sendMessage") {
      return Response.json({ ok: true, result: { message_id: 999 } });
    }
    if (url.pathname === "/bottest-bot-token/getFile") {
      return Response.json({ ok: true, result: { file_path: "photos/file_1.jpg" } });
    }
    if (url.pathname === "/file/bottest-bot-token/photos/file_1.jpg") {
      return new Response(fileBytes, { headers: { "Content-Type": "image/jpeg" } });
    }
    assert.fail(`Unexpected Telegram request: ${url.pathname}`);
  });

  function request(path, { method = "GET", headers = {}, body } = {}) {
    return worker.fetch(new Request(`https://worker.example${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }), env, {});
  }

  return {
    env,
    sqlite,
    calls,
    fileBytes,
    request,
    rows: () => sqlite.prepare("SELECT * FROM queue_items ORDER BY telegram_message_id").all(),
    replies: () => calls.filter(({ url }) => url.pathname.endsWith("/sendMessage"))
      .map(({ options }) => JSON.parse(options.body)),
    webhook: (body, headers = webhookHeaders) => request("/webhook/telegram", {
      method: "POST", headers, body,
    }),
    ack: (body, headers = stationHeaders) => request("/api/queue/ack", {
      method: "POST", headers, body,
    }),
  };
}

test("GET /health reports the service name", async (t) => {
  const { request } = setup(t);
  const response = await request("/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: "so-tay-ai-queue-bot" });
});

test("secret comparison requires an exact, nonempty match", async () => {
  assert.equal(await safeEqual("đúng", "đúng"), true);
  assert.equal(await safeEqual("đủng", "đúng"), false);
  assert.equal(await safeEqual("đún", "đúng"), false);
  assert.equal(await safeEqual("", ""), false);
});

test("URL extraction trims punctuation and preserves queries", () => {
  assert.deepEqual(extractUrls('https://example.com/a?q=1), <http://example.org/b];>'), [
    "https://example.com/a?q=1", "http://example.org/b",
  ]);
});

test("webhook rejects missing and invalid secrets before any side effects", async (t) => {
  const { webhook, rows, calls } = setup(t);
  const update = { message: { message_id: 1, chat, text: "hello" } };
  for (const headers of [{}, { "X-Telegram-Bot-Api-Secret-Token": "wrong" }]) {
    assert.equal((await webhook(update, headers)).status, 401);
  }
  assert.deepEqual(rows(), []);
  assert.deepEqual(calls, []);
});

test("webhook ignores an unauthorized chat without storing or replying", async (t) => {
  const { webhook, rows, calls } = setup(t);
  const response = await webhook({ message: { message_id: 1, chat: { id: 10001 }, text: "/start" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, ignored: "unauthorized_chat" });
  assert.deepEqual(rows(), []);
  assert.deepEqual(calls, []);
});

test("webhook ignores non-message updates and empty messages", async (t) => {
  const { webhook, rows, calls } = setup(t);
  const noMessage = await webhook({ update_id: 1 });
  assert.deepEqual(await noMessage.json(), { ok: true, ignored: true });
  const emptyMessage = await webhook({ message: { message_id: 1, chat, text: "  " } });
  assert.deepEqual(await emptyMessage.json(), { ok: true, ignored: "empty" });
  assert.deepEqual(rows(), []);
  assert.deepEqual(calls, []);
});

test("webhook stores a single URL, acknowledges it once and deduplicates delivery", async (t) => {
  const { webhook, rows, replies } = setup(t);
  const update = { message: { message_id: 7, chat, text: "  Xem https://github.com/org/repo. " } };
  assert.equal((await webhook(update)).status, 200);
  assert.equal((await webhook(update)).status, 200);
  const [row] = rows();
  assert.equal(rows().length, 1);
  assert.equal(row.id, `tg_${chat.id}_7`);
  assert.equal(row.telegram_message_id, 7);
  assert.equal(row.chat_id, String(chat.id));
  assert.equal(row.text_content, "Xem https://github.com/org/repo.");
  assert.deepEqual(JSON.parse(row.urls_json), ["https://github.com/org/repo"]);
  assert.equal(row.status, "pending");
  assert.equal(new Date(row.created_at).toISOString(), row.created_at);
  assert.deepEqual(replies(), [{
    chat_id: String(chat.id),
    text: "✅ Đã lưu vào hàng đợi Sổ Tay AI. Gõ /run để xử lý ngay hoặc chờ lịch tự động mỗi 2 giờ.",
  }]);
});

test("webhook stores three concurrent album photos and replies once", async (t) => {
  const { webhook, rows, replies } = setup(t);
  const updates = [1, 2, 3].map((id) => ({
    message: {
      message_id: id, chat, media_group_id: "album-1",
      photo: [{ file_id: `small-${id}` }, { file_id: `large-${id}` }],
    },
  }));
  const responses = await Promise.all(updates.map((update) => webhook(update)));
  assert.deepEqual(responses.map(({ status }) => status), [200, 200, 200]);
  assert.equal((await webhook(updates[0])).status, 200);
  assert.deepEqual(rows().map(({ media_group_id, photo_file_id }) => [media_group_id, photo_file_id]), [
    ["album-1", "large-1"], ["album-1", "large-2"], ["album-1", "large-3"],
  ]);
  assert.equal(replies().length, 1);
});

test("webhook accepts an edited update with an image attachment and caption", async (t) => {
  const { webhook, rows } = setup(t);
  const response = await webhook({
    edited_message: {
      message_id: 9, chat, caption: "Ảnh bài viết https://example.com",
      document: { mime_type: "image/png", file_id: "attachment-id" },
    },
  });
  assert.equal(response.status, 200);
  assert.equal(rows()[0].photo_file_id, "attachment-id");
  assert.deepEqual(JSON.parse(rows()[0].urls_json), ["https://example.com"]);
});

test("Telegram commands return guidance and grouped counts without queuing commands", async (t) => {
  const { webhook, rows, ack, replies } = setup(t);
  await webhook({ message: { message_id: 1, chat, text: "item" } });
  await ack({ ids: [rows()[0].id], status: "done" });
  for (const [id, text] of [[2, "/start"], [3, "/status"]]) {
    assert.equal((await webhook({ message: { message_id: id, chat, text } })).status, 200);
  }
  assert.equal(rows().length, 1);
  assert.match(replies()[1].text, /Facebook.*TikTok.*GitHub.*\/run.*\/status/);
  assert.equal(replies()[2].text, "Chờ xử lý: 0\nCần ảnh chụp: 0\nĐã xong: 1\nĐã bỏ qua: 0\nLỗi đã dừng: 0");
});

test("/run dispatches the workflow on main and confirms a GitHub 204", async (t) => {
  const { env, webhook, calls, rows, replies } = setup(t, { githubStatus: 204 });
  env.GITHUB_DISPATCH_TOKEN = "test-dispatch-token";
  const response = await webhook({ message: { message_id: 1, chat, text: "/run" } });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  const [{ url, options }] = calls;
  assert.equal(url.href, "https://api.github.com/repos/ngcminh0702-source/so-tay-ai-thuc-chien/actions/workflows/process-queue.yml/dispatches");
  assert.deepEqual(options, {
    method: "POST",
    headers: {
      Authorization: "Bearer test-dispatch-token",
      Accept: "application/vnd.github+json",
      "User-Agent": "so-tay-ai-queue-bot",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: '{"ref":"main"}',
    redirect: "manual",
  });
  assert.deepEqual(rows(), []);
  assert.deepEqual(replies(), [{
    chat_id: String(chat.id),
    text: "🚀 Đã kích hoạt xử lý trên mây (GitHub Actions)! Chờ khoảng 2–5 phút sẽ có báo cáo và link đọc bài mới ngay tại đây.",
  }]);
});

test("URL followed by /run is queued before dispatch and deduplicated on retry", async (t) => {
  const { env, webhook, calls, rows, replies } = setup(t, { githubStatus: 204 });
  env.GITHUB_DISPATCH_TOKEN = "test-dispatch-token";
  const link = "https://www.tiktok.com/@example/video/123";
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    if (new URL(input).origin === "https://api.github.com") {
      assert.equal(rows()[0].text_content, link);
      assert.deepEqual(JSON.parse(rows()[0].urls_json), [link]);
    }
    return fetch(input, options);
  });
  const update = { message: { message_id: 1, chat, text: `${link}\n/run` } };
  assert.equal((await webhook(update)).status, 200);
  assert.equal((await webhook(update)).status, 200);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].status, "pending");
  const [dispatch] = calls.filter(({ url }) => url.origin === "https://api.github.com");
  assert.equal(calls.length, 2);
  assert.match(dispatch.url.pathname, /\/actions\/workflows\/process-queue\.yml\/dispatches$/);
  assert.equal(dispatch.options.method, "POST");
  assert.deepEqual(JSON.parse(dispatch.options.body), { ref: "main" });
  assert.equal(replies()[0].text, "✅ Đã lưu vào hàng đợi và 🚀 đang kích hoạt xử lý trên mây...");
});

test("an attachment caption can trigger /run after a previous album item", async (t) => {
  const { env, webhook, calls, rows, replies } = setup(t, { githubStatus: 204 });
  env.GITHUB_DISPATCH_TOKEN = "test-dispatch-token";
  const album = { chat, media_group_id: "album-run" };
  await webhook({ message: { ...album, message_id: 1, photo: [{ file_id: "photo" }] } });
  await webhook({ message: { ...album, message_id: 2, caption: "Clip /run", video: { file_id: "video" } } });
  assert.equal(rows()[1].photo_file_id, "video");
  assert.equal(rows()[1].text_content, "Clip");
  assert.equal(calls.filter(({ url }) => url.origin === "https://api.github.com").length, 1);
  assert.equal(replies()[1].text, "✅ Đã lưu vào hàng đợi và 🚀 đang kích hoạt xử lý trên mây...");
});

test("/run reports missing configuration without calling GitHub", async (t) => {
  const { webhook, calls, rows, replies } = setup(t);
  const response = await webhook({ message: { message_id: 1, chat, text: "/run" } });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(rows(), []);
  assert.match(replies()[0].text, /\/run chưa được cấu hình token GitHub/);
});

for (const status of [403, 500]) {
  test(`/run reports GitHub ${status} without logging the token`, async (t) => {
    const { env, webhook, calls, rows, replies } = setup(t, { githubStatus: status });
    const logs = t.mock.method(console, "error", () => {});
    env.GITHUB_REPO = "test-owner/test-repo";
    env.GITHUB_DISPATCH_TOKEN = "test-dispatch-token";
    const response = await webhook({ message: { message_id: 1, chat, text: "/run" } });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url.pathname, "/repos/test-owner/test-repo/actions/workflows/process-queue.yml/dispatches");
    assert.deepEqual(rows(), []);
    assert.match(replies()[0].text, /Không thể kích hoạt xử lý trên mây/);
    assert.equal(logs.mock.callCount(), 1);
    assert.deepEqual(JSON.parse(logs.mock.calls[0].arguments[0]), {
      service: "so-tay-ai-queue-bot", event: "github_dispatch_failed", status,
    });
  });
}

test("/run ignores unauthorized chats before dispatching", async (t) => {
  const { env, webhook, rows, calls } = setup(t, { githubStatus: 204 });
  env.GITHUB_DISPATCH_TOKEN = "test-dispatch-token";
  const response = await webhook({ message: { message_id: 1, chat: { id: 10001 }, text: "/run" } });
  assert.deepEqual(await response.json(), { ok: true, ignored: "unauthorized_chat" });
  assert.deepEqual(rows(), []);
  assert.deepEqual(calls, []);
});

test("pending queue requires bearer auth and returns the oldest 200 pending rows", async (t) => {
  const { request, sqlite } = setup(t);
  const path = "/api/queue/pending";
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, { headers: { Authorization: "Bearer wrong" } })).status, 401);
  const insert = sqlite.prepare(
    "INSERT INTO queue_items (id, telegram_message_id, chat_id, status, urls_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (let id = 202; id >= 0; id--) {
    insert.run(String(id), id, String(chat.id), id === 0 ? "done" : "pending",
      '["https://example.com"]', new Date(id).toISOString());
  }
  const response = await request(path, { headers: stationHeaders });
  assert.equal(response.status, 200);
  const { ok, count, items } = await response.json();
  assert.equal(ok, true);
  assert.equal(count, 200);
  assert.deepEqual(items.map(({ telegram_message_id }) => telegram_message_id),
    Array.from({ length: 200 }, (_, index) => index + 1));
  assert.deepEqual(items[0].urls, ["https://example.com"]);
});

test("ack validates inputs and updates status, note and timestamp in one statement", async (t) => {
  const { webhook, ack, rows } = setup(t);
  for (const id of [1, 2, 3]) {
    await webhook({ message: { message_id: id, chat, text: "item" } });
  }
  const ids = rows().slice(0, 2).map(({ id }) => id);
  assert.equal((await ack({ ids, status: "done" }, {})).status, 401);
  for (const body of [
    { ids: [], status: "done" },
    { ids: [null], status: "done" },
    { ids, status: "invalid" },
    { ids, status: "done", note: 1 },
  ]) {
    assert.equal((await ack(body)).status, 400);
  }
  assert.ok(rows().every(({ status }) => status === "pending"));
  const response = await ack({ ids, status: "need_screenshot", note: "Cần ảnh bình luận" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, updated: 2 });
  const [first, second, untouched] = rows();
  for (const row of [first, second]) {
    assert.equal(row.status, "need_screenshot");
    assert.equal(row.note, "Cần ảnh bình luận");
    assert.equal(new Date(row.processed_at).toISOString(), first.processed_at);
  }
  assert.equal(untouched.status, "pending");
  assert.equal(untouched.processed_at, null);
  assert.equal((await ack({ ids: [first.id], status: "pending" })).status, 200);
  assert.equal(rows()[0].status, "pending");
  assert.equal(rows()[0].note, null);
});

test("Telegram file route requires bearer auth and streams the downloaded bytes", async (t) => {
  const { request, calls, fileBytes } = setup(t);
  const path = "/api/telegram/file/a%2Bb%2Fc";
  assert.equal((await request(path)).status, 401);
  assert.equal(calls.length, 0);
  const response = await request(path, { headers: stationHeaders });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "image/jpeg");
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), fileBytes);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("file_id"), "a+b/c");
});

for (const [name, reply] of [
  ["the bot alert", { message_id: 500, text: "⚠️ Không tải được:\nhttps://fb.watch/abc\nhttps://fdown.vn/" }],
  ["the original link", { message_id: 1, text: "https://fb.watch/abc" }],
]) {
  test(`media replying to ${name} takes over the waiting link`, async (t) => {
    const { webhook, ack, rows, replies } = setup(t);
    await webhook({ message: { message_id: 1, chat, text: "https://fb.watch/abc" } });
    await webhook({ message: { message_id: 2, chat, text: "https://fb.watch/other" } });
    await ack({ ids: rows().map(({ id }) => id), status: "need_screenshot" });
    await webhook({ message: { message_id: 3, chat, photo: [{ file_id: "shot" }], reply_to_message: reply } });
    const [original, other, media] = rows();
    assert.equal(original.status, "done");
    assert.equal(other.status, "need_screenshot");
    assert.equal(media.status, "pending");
    assert.deepEqual(JSON.parse(media.urls_json), ["https://fb.watch/abc"]);
    assert.match(replies().at(-1).text, /Đã ghép với link cũ/);
  });
}

test("/retry returns only failed items to the queue", async (t) => {
  const { webhook, ack, rows, replies } = setup(t);
  await webhook({ message: { message_id: 1, chat, text: "failed" } });
  await webhook({ message: { message_id: 2, chat, text: "finished" } });
  const [failed, finished] = rows();
  await ack({ ids: [failed.id], status: "error", note: "retry:3 Gemini: 503" });
  await ack({ ids: [finished.id], status: "done" });
  await webhook({ message: { message_id: 3, chat, text: "/retry" } });
  assert.deepEqual(rows().map(({ status, note }) => [status, note]), [["pending", null], ["done", null]]);
  assert.match(replies().at(-1).text, /1 mục lỗi/);
});

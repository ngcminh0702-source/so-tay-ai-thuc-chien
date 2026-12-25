const SERVICE = "so-tay-ai-queue-bot";
const TELEGRAM_API = "https://api.telegram.org";
const STATUSES = new Set(["done", "need_screenshot", "skipped", "error", "pending"]);
const SAVED_MESSAGE = "✅ Đã lưu vào hàng đợi Sổ Tay AI. Gõ /run để xử lý ngay hoặc chờ lịch tự động mỗi 2 giờ.";
const START_MESSAGE = "Gửi link Facebook (FB), TikTok, GitHub, ảnh chụp màn hình hoặc video. Gõ /run để xử lý ngay trên điện thoại, không cần mở PC. Gõ /status để xem hàng đợi, /retry để thử lại các bài bị lỗi.";
const encoder = new TextEncoder();

export async function safeEqual(value, expected) {
  if (typeof value !== "string" || typeof expected !== "string" || !expected) {
    return false;
  }
  // Web Crypto verifies a fixed-size tag regardless of the supplied string length.
  const key = await crypto.subtle.generateKey(
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
  const tag = await crypto.subtle.sign("HMAC", key, encoder.encode(expected));
  return crypto.subtle.verify("HMAC", key, tag, encoder.encode(value));
}

export function extractUrls(text) {
  return (text.match(/https?:\/\/[^\s<>"]+/gi) ?? [])
    .map((url) => url.replace(/[.,);\]!?}']+$/, ""));
}

export function extractPhotoFileId(message) {
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    return message.photo.at(-1).file_id ?? null;
  }
  if (message.video?.file_id) {
    return message.video.file_id;
  }
  const mime = message.document?.mime_type ?? "";
  if (mime.startsWith("image/") || mime.startsWith("video/")) {
    return message.document.file_id ?? null;
  }
  return null;
}

function error(status, code) {
  return Response.json({ ok: false, error: code }, { status });
}

function logError(event, details) {
  console.error(JSON.stringify({ service: SERVICE, event, ...details }));
}

async function dispatchQueue(env) {
  if (!env.GITHUB_DISPATCH_TOKEN) {
    return "⚙️ /run chưa được cấu hình token GitHub (GITHUB_DISPATCH_TOKEN).";
  }
  const repo = env.GITHUB_REPO || "ngcminh0702-source/so-tay-ai-thuc-chien";
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/process-queue.yml/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
        Accept: "application/vnd.github+json",
        "User-Agent": SERVICE,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: "main" }),
      redirect: "manual",
    });
    if (response.ok) {
      return null;
    }
    logError("github_dispatch_failed", { status: response.status });
  } catch {
    logError("github_dispatch_failed", { reason: "request_failed" });
  }
  return "❌ Không thể kích hoạt xử lý trên mây qua GitHub Actions. Vui lòng thử lại sau.";
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function telegram(env, method, { query, body } = {}) {
  const url = new URL(`/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, TELEGRAM_API);
  if (query) url.search = new URLSearchParams(query);
  const options = { redirect: "manual" };
  if (body) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  if (!response.ok) throw new Error("Telegram request failed");
  const result = await response.json();
  if (result.ok !== true) throw new Error("Telegram rejected the request");
  return result.result;
}

async function sendMessage(env, chatId, text, disablePreview = false) {
  const body = { chat_id: chatId, text };
  if (disablePreview) body.link_preview_options = { is_disabled: true };
  await telegram(env, "sendMessage", { body });
}

async function notifyOwner(request, env) {
  const { text } = await readJson(request) ?? {};
  if (typeof text !== "string" || !text.trim()) {
    return error(400, "invalid_notify");
  }
  try {
    await sendMessage(env, String(env.ALLOWED_CHAT_ID), text.trim(), true);
  } catch {
    logError("telegram_notify_failed");
    return error(502, "telegram_unavailable");
  }
  return Response.json({ ok: true });
}

async function statusMessage(db) {
  const { results } = await db.prepare(
    "SELECT status, COUNT(*) AS count FROM queue_items GROUP BY status",
  ).all();
  const counts = Object.fromEntries(results.map(({ status, count }) => [status, count]));
  return [
    `Chờ xử lý: ${counts.pending ?? 0}`,
    `Cần ảnh chụp: ${counts.need_screenshot ?? 0}`,
    `Đã xong: ${counts.done ?? 0}`,
    `Đã bỏ qua: ${counts.skipped ?? 0}`,
    `Lỗi đã dừng: ${counts.error ?? 0}`,
  ].join("\n");
}

async function retryErrors(db) {
  const { meta } = await db.prepare(
    "UPDATE queue_items SET status = 'pending', note = NULL, processed_at = NULL WHERE status = 'error'",
  ).run();
  return meta.changes
    ? `🔁 Đã đưa ${meta.changes} mục lỗi về hàng đợi. Gõ /run để xử lý ngay.`
    : "Không có mục lỗi nào cần thử lại.";
}

// A reply to the bot's alert, or to the original link, supplies the missing media.
async function findAwaitingMedia(db, reply, chatId) {
  if (!reply) return [];
  const urls = extractUrls(reply.text || reply.caption || "");
  const { results } = await db.prepare(`
    SELECT id, text_content, urls_json FROM queue_items
    WHERE chat_id = ? AND status = 'need_screenshot' AND (
      telegram_message_id = ? OR EXISTS (
        SELECT 1 FROM json_each(urls_json) WHERE value IN (SELECT value FROM json_each(?))
      )
    ) ORDER BY created_at
  `).bind(chatId, reply.message_id ?? null, JSON.stringify(urls)).all();
  return results;
}

async function storeMessage(db, message, chatId, text, urls, photoId) {
  const groupId = message.media_group_id ? String(message.media_group_id) : null;
  const insert = db.prepare(`
    INSERT INTO queue_items (
      id, telegram_message_id, chat_id, media_group_id, text_content,
      urls_json, photo_file_id, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    ON CONFLICT(id) DO NOTHING
  `).bind(
    `tg_${chatId}_${message.message_id}`, message.message_id, chatId, groupId,
    text, JSON.stringify(urls), photoId, new Date().toISOString(),
  );
  if (groupId === null) {
    const result = await insert.run();
    const inserted = result.meta.changes === 1;
    return { inserted, firstInGroup: inserted };
  }

  // D1 batches run in one transaction, so concurrent items cannot both see an empty album.
  const existing = db.prepare(
    "SELECT 1 FROM queue_items WHERE media_group_id = ? LIMIT 1",
  ).bind(groupId);
  const [previous, result] = await db.batch([existing, insert]);
  return { inserted: result.meta.changes === 1, firstInGroup: previous.results.length === 0 };
}

async function telegramWebhook(request, env) {
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!await safeEqual(secret, env.TELEGRAM_WEBHOOK_SECRET)) {
    return error(401, "unauthorized");
  }
  const update = await readJson(request);
  if (!update || typeof update !== "object" || Array.isArray(update)) {
    return error(400, "invalid_json");
  }
  const message = update.message || update.edited_message;
  if (!message) return Response.json({ ok: true, ignored: true });
  const chatId = String(message.chat?.id);
  if (message.chat?.id == null || env.ALLOWED_CHAT_ID == null ||
      chatId !== String(env.ALLOWED_CHAT_ID)) {
    return Response.json({ ok: true, ignored: "unauthorized_chat" });
  }

  const command = message.text?.trim().split(/\s+/, 1)[0];
  const content = (message.text || message.caption || "").trim();
  const runToken = /(^|\s)\/run(?=\s|$)/g;
  const cleaned = content.replace(runToken, "").trim();
  const urls = extractUrls(cleaned);
  const photoId = extractPhotoFileId(message);
  const combo = cleaned !== content && (urls.length > 0 || Boolean(photoId));
  if (command === "/start" || command === "/status" || command === "/retry" || (command === "/run" && !combo)) {
    let reply = START_MESSAGE;
    if (command === "/status") reply = await statusMessage(env.DB);
    if (command === "/retry") reply = await retryErrors(env.DB);
    if (command === "/run") {
      reply = await dispatchQueue(env) ??
        "🚀 Đã kích hoạt xử lý trên mây (GitHub Actions)! Chờ khoảng 2–5 phút sẽ có báo cáo và link đọc bài mới ngay tại đây.";
    }
    try {
      await sendMessage(env, chatId, reply);
    } catch {
      logError("telegram_command_reply_failed");
      return error(502, "telegram_unavailable");
    }
    return Response.json({ ok: true });
  }

  let text = combo ? cleaned : content;
  if (!text && urls.length === 0 && !photoId) {
    return Response.json({ ok: true, ignored: "empty" });
  }
  const awaiting = photoId ? await findAwaitingMedia(env.DB, message.reply_to_message, chatId) : [];
  for (const row of awaiting) {
    urls.push(...JSON.parse(row.urls_json).filter((url) => !urls.includes(url)));
    text = [text, row.text_content].filter(Boolean).join("\n");
  }
  const { inserted, firstInGroup } = await storeMessage(env.DB, message, chatId, text, urls, photoId);
  if (inserted && awaiting.length) {
    await env.DB.prepare(`
      UPDATE queue_items SET status = 'done', note = 'Đã gửi bù ảnh/video', processed_at = ?
      WHERE id IN (SELECT value FROM json_each(?))
    `).bind(new Date().toISOString(), JSON.stringify(awaiting.map(({ id }) => id))).run();
  }
  if (inserted && (firstInGroup || combo)) {
    try {
      let reply = awaiting.length ? `🔗 Đã ghép với link cũ. ${SAVED_MESSAGE}` : SAVED_MESSAGE;
      if (combo) {
        const dispatchError = await dispatchQueue(env);
        reply = dispatchError
          ? `✅ Đã lưu vào hàng đợi. ${dispatchError}`
          : "✅ Đã lưu vào hàng đợi và 🚀 đang kích hoạt xử lý trên mây...";
      }
      await sendMessage(env, chatId, reply);
    } catch {
      logError("telegram_queue_reply_failed");
    }
  }
  return Response.json({ ok: true });
}

async function pendingQueue(db) {
  const { results } = await db.prepare(
    "SELECT * FROM queue_items WHERE status = 'pending' ORDER BY created_at ASC LIMIT 200",
  ).all();
  const items = results.map((row) => ({ ...row, urls: JSON.parse(row.urls_json) }));
  return Response.json({ ok: true, count: items.length, items });
}

async function ackQueue(request, db) {
  const { ids, status, note } = await readJson(request) ?? {};
  if (!Array.isArray(ids) || ids.length === 0 ||
      !ids.every((id) => typeof id === "string" && id.trim()) ||
      !STATUSES.has(status) || (note !== undefined && typeof note !== "string")) {
    return error(400, "invalid_ack");
  }
  await db.prepare(`
    UPDATE queue_items SET status = ?, note = ?, processed_at = ?
    WHERE id IN (SELECT value FROM json_each(?))
  `).bind(status, note ?? null, new Date().toISOString(), JSON.stringify(ids)).run();
  return Response.json({ ok: true, updated: ids.length });
}

async function downloadFile(env, fileId) {
  try {
    const file = await telegram(env, "getFile", { query: { file_id: fileId } });
    const segments = file?.file_path?.split("/");
    if (!segments?.every((segment) => segment && segment !== "." && segment !== "..")) {
      throw new Error("Missing or invalid Telegram file path");
    }
    const path = segments.map(encodeURIComponent).join("/");
    const upstream = await fetch(
      `${TELEGRAM_API}/file/bot${env.TELEGRAM_BOT_TOKEN}/${path}`,
      { redirect: "manual" },
    );
    if (!upstream.ok) throw new Error("Telegram download failed");
    return new Response(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "application/octet-stream",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    logError("telegram_file_download_failed");
    return error(502, "telegram_file_unavailable");
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const { method } = request;
    try {
      if (method === "GET" && pathname === "/health") {
        return Response.json({ ok: true, service: SERVICE });
      }
      if (method === "POST" && pathname === "/webhook/telegram") {
        return await telegramWebhook(request, env);
      }
      const pending = method === "GET" && pathname === "/api/queue/pending";
      const ack = method === "POST" && pathname === "/api/queue/ack";
      const notify = method === "POST" && pathname === "/api/telegram/notify";
      const file = method === "GET" && /^\/api\/telegram\/file\/([^/]+)$/.exec(pathname);
      if (!pending && !ack && !notify && !file) return error(404, "not_found");

      const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
      if (!await safeEqual(token, env.STATION_API_KEY)) return error(401, "unauthorized");
      if (pending) return await pendingQueue(env.DB);
      if (ack) return await ackQueue(request, env.DB);
      if (notify) return await notifyOwner(request, env);
      let fileId;
      try {
        fileId = decodeURIComponent(file[1]);
      } catch {
        return error(400, "invalid_file_id");
      }
      return await downloadFile(env, fileId);
    } catch {
      logError("request_failed");
      return error(500, "internal_error");
    }
  },
};

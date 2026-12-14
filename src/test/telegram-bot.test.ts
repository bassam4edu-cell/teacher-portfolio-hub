import { describe, expect, it } from "vitest";
import {
  deriveWebhookSecret,
  detectTelegramIntent,
  handleTelegramWebhook,
  parseTelegramCallback,
} from "@/lib/portfolio/telegram-bot.server";

describe("Telegram bot helpers and webhook security", () => {
  it("detects course vs report intent from MIME type and Arabic caption", () => {
    expect(detectTelegramIntent({ mime: "application/pdf", caption: "" })).toBe("course");
    expect(detectTelegramIntent({ mime: "image/jpeg", caption: "شهادة دورة جديدة" })).toBe(
      "course",
    );
    expect(detectTelegramIntent({ mime: "image/jpeg", caption: "التعلم التعاوني في الفصل" })).toBe(
      "report",
    );
    expect(detectTelegramIntent({ mime: "image/png", caption: "" })).toBe("report");
  });

  it("parses valid callback payloads and rejects malformed ones", () => {
    const id = "50000000-0000-4000-8000-000000000001";
    expect(parseTelegramCallback(`pub_rep:${id}`)).toEqual({ action: "pub_rep", id });
    expect(parseTelegramCallback(`del_crs:${id}`)).toEqual({ action: "del_crs", id });
    expect(parseTelegramCallback("unknown:123")).toBeNull();
    expect(parseTelegramCallback("pub_rep:not-a-uuid")).toBeNull();
  });

  it("derives deterministic webhook secret and rejects forged webhook requests", async () => {
    const secretA = await deriveWebhookSecret("12345:TEST_TOKEN");
    const secretB = await deriveWebhookSecret("12345:TEST_TOKEN");
    expect(secretA).toHaveLength(48);
    expect(secretA).toBe(secretB);
    expect(await deriveWebhookSecret("12345:TEST_TOKEN", "custom-secret")).toBe("custom-secret");

    const prevToken = process.env["TELEGRAM_BOT_TOKEN"];
    process.env["TELEGRAM_BOT_TOKEN"] = "12345:TEST_TOKEN";
    try {
      const forged = new Request("https://example.test/api/telegram", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-telegram-bot-api-secret-token": "wrong-secret",
        },
        body: JSON.stringify({ update_id: 1 }),
      });
      const res = await handleTelegramWebhook(forged);
      expect(res.status).toBe(403);
    } finally {
      if (prevToken === undefined) delete process.env["TELEGRAM_BOT_TOKEN"];
      else process.env["TELEGRAM_BOT_TOKEN"] = prevToken;
    }
  });
});

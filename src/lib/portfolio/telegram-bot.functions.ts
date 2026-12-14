import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type TelegramBotStatus = {
  hasToken: boolean;
  hasOwnerId: boolean;
  hasGeminiKey: boolean;
  botUsername: string;
  webhookUrl: string;
  lastError: string;
};

export const getTelegramBotStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TelegramBotStatus> => {
    const { data: isOwner, error } = await context.supabase.rpc("portfolio_is_owner" as never);
    if (error || !isOwner) {
      throw new Error("غير مصرح — هذه الأداة مخصصة لمالك ملف الإنجاز فقط.");
    }
    const { getTelegramBotStatusServer } = await import("./telegram-bot.server");
    return getTelegramBotStatusServer();
  });

export const connectTelegramWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ origin: z.string().url() }).parse(input))
  .handler(async ({ data, context }): Promise<TelegramBotStatus> => {
    const { data: isOwner, error } = await context.supabase.rpc("portfolio_is_owner" as never);
    if (error || !isOwner) {
      throw new Error("غير مصرح — هذه الأداة مخصصة لمالك ملف الإنجاز فقط.");
    }
    const { registerTelegramWebhookServer } = await import("./telegram-bot.server");
    return registerTelegramWebhookServer(data.origin);
  });

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  geminiDraftInputSchema,
  type GeminiConnectionDiagnostics,
  type GeminiDraftResult,
} from "./gemini-assistant";

export const draftWithGemini = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => geminiDraftInputSchema.parse(input))
  .handler(async ({ data, context }): Promise<GeminiDraftResult> => {
    const { data: isOwner, error } = await context.supabase.rpc("portfolio_is_owner" as never);
    if (error || !isOwner) {
      throw new Error("غير مصرح — هذه الأداة مخصصة لمالك ملف الإنجاز فقط.");
    }
    const { generatePortfolioDraft } = await import("./gemini-assistant.server");
    return generatePortfolioDraft(data);
  });

export const checkGeminiConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GeminiConnectionDiagnostics> => {
    const { data: isOwner, error } = await context.supabase.rpc("portfolio_is_owner" as never);
    if (error || !isOwner) {
      throw new Error("غير مصرح — هذه الأداة مخصصة لمالك ملف الإنجاز فقط.");
    }
    const { testGeminiConnection } = await import("./gemini-assistant.server");
    return testGeminiConnection();
  });

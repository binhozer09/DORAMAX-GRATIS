import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const APP_ORIGIN = "https://appassets.androidplatform.net";
const corsHeaders = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getDefaultKey(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed?.default === "string" ? parsed.default : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const origin = req.headers.get("origin");
  if (origin && origin !== APP_ORIGIN) return json({ error: "origin_not_allowed" }, 403);

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (contentLength > 12_000) return json({ error: "payload_too_large" }, 413);

  try {
    const rawBody = await req.text();
    if (rawBody.length > 12_000) return json({ error: "payload_too_large" }, 413);
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "invalid_payload" }, 400);
    }

    const videoId = String(body.video_id ?? "");
    const event = String(body.event ?? "");
    const title = typeof body.video_title === "string" ? body.video_title.trim().slice(0, 200) : null;
    const errorCode = Number.isInteger(body.error_code) ? body.error_code : null;
    const raw = body.details && typeof body.details === "object" && !Array.isArray(body.details) ? body.details : {};
    const details = {
      player_state: Number.isInteger(raw.player_state) ? raw.player_state : null,
      iframe_connected: typeof raw.iframe_connected === "boolean" ? raw.iframe_connected : null,
      iframe_src: typeof raw.iframe_src === "string" ? raw.iframe_src.slice(0, 500) : "",
      network_online: typeof raw.network_online === "boolean" ? raw.network_online : null,
      visibility_state: typeof raw.visibility_state === "string" ? raw.visibility_state.slice(0, 20) : "",
      timeout_ms: Number.isInteger(raw.timeout_ms) ? Math.max(0, Math.min(raw.timeout_ms, 120_000)) : null,
    };

    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return json({ error: "invalid_video_id" }, 400);
    if (!["youtube_player_error", "youtube_player_playing", "youtube_player_start_timeout"].includes(event)) {
      return json({ error: "invalid_event" }, 400);
    }
    if ((event === "youtube_player_error" || event === "youtube_player_start_timeout") &&
        (errorCode === null || errorCode < 0 || errorCode > 999)) {
      return json({ error: "invalid_error_code" }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = getDefaultKey(Deno.env.get("SUPABASE_SECRET_KEYS")) ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const publishableKey = getDefaultKey(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")) ||
      Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey) throw new Error("Supabase service credentials unavailable");

    // Um relato só pode contribuir para a confirmação de bloqueio quando o
    // token pertence a uma conta Supabase válida. Relatos sem login continuam
    // sendo armazenados para diagnóstico, mas nunca alteram o catálogo.
    let reporterId: string | null = null;
    const authorization = req.headers.get("authorization") || "";
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (tokenMatch && publishableKey) {
      const authClient = createClient(url, publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await authClient.auth.getUser(tokenMatch[1]);
      if (!error && data.user?.id) reporterId = data.user.id;
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: insertError } = await admin.from("player_diagnostics").insert({
      video_id: videoId,
      video_title: title,
      event,
      error_code: errorCode,
      details,
      reporter_id: reporterId,
    });
    if (insertError) throw insertError;

    let replacement: unknown = null;
    if (event === "youtube_player_error" && errorCode === 150) {
      if (reporterId) {
        const { data, error } = await admin.rpc("replace_video_after_embed_block", {
          p_video_id: videoId,
          p_error_code: 150,
        });
        if (error) throw error;
        replacement = data;
      } else {
        replacement = { ok: false, removed: false, reason: "authenticated_report_required" };
      }
    }

    return json({ ok: true, replacement }, 202);
  } catch (_error) {
    return json({ error: "diagnostic_write_failed" }, 500);
  }
});

// Júlia IA — Sistema ROF™ (Supabase Edge Function)
// Recebe a conversa do sistema, confere o login, lê a agenda e devolve a resposta sugerida.
// A chave da IA fica só aqui no servidor (segredo do Supabase), nunca no site.
import { createClient } from "npm:@supabase/supabase-js@2";
import { horariosLivres, perguntarIA, sistema } from "../_shared/julia_core.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const ADMINS = (Deno.env.get("ROF_ADMINS") || "drarobf@gmail.com").toLowerCase().split(",").map((s) => s.trim());
// deno-lint-ignore no-explicit-any
function normalizar(msgs: any[]) {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of Array.isArray(msgs) ? msgs : []) {
    const role = m?.r === "a" || m?.role === "assistant" ? "assistant" : m?.r === "u" || m?.role === "user" ? "user" : null;
    const content = String(m?.t ?? m?.content ?? "").trim();
    if (!role || !content) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.content += "\n\n" + content; else out.push({ role, content });
  }
  while (out[0]?.role === "assistant") out.shift();
  return out.slice(-16);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Método não permitido" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const auth = req.headers.get("Authorization") || "";
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await userClient.auth.getUser();
  const email = (u?.user?.email || "").toLowerCase();
  if (!email || !ADMINS.includes(email)) return json(401, { error: "Entre no Sistema ROF para usar a Júlia." });

  let body: { messages?: unknown[] } = {};
  try { body = await req.json(); } catch { return json(400, { error: "Pedido inválido" }); }
  const messages = normalizar(body.messages as unknown[]);
  if (!messages.length) return json(400, { error: "Mensagem vazia" });

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: rows } = await admin.from("rof_store").select("key,data").in("key", ["rof_apts", "rof_bloqueios"]);
  const get = (k: string) => (rows || []).find((r) => r.key === k)?.data || [];
  const livres = horariosLivres(get("rof_apts"), get("rof_bloqueios"));

  try {
    const text = await perguntarIA(sistema(livres), messages);
    if (!text) return json(502, { error: "A Júlia não respondeu. Tente de novo." });
    return json(200, { text });
  } catch (e) {
    return json(502, { error: String((e as Error).message || e) });
  }
});

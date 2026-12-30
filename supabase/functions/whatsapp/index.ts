// Júlia no WhatsApp — Sistema ROF™ (Supabase Edge Function)
// Recebe as mensagens do WhatsApp pela Datafy (API oficial da Meta, coexistência),
// guarda a conversa, responde com a Júlia e pausa quando a Dra. responde pelo celular.
// Segredos no Supabase: DATAFY_WEBHOOK_SECRET, DATAFY_TOKEN, ANTHROPIC_API_KEY.
// Chaves de controle: JULIA_MODO = desligada | teste | ligada (padrão: desligada)
//                     JULIA_NUMEROS_TESTE = números que a Júlia responde no modo teste (só dígitos, separados por vírgula)
//                     JULIA_PAUSA_MIN = minutos de pausa depois que a Dra. responde (padrão: 120)
import { createClient } from "npm:@supabase/supabase-js@2";
import { horariosLivres, perguntarIA, sistema } from "../_shared/julia_core.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const env = (k: string, d = "") => Deno.env.get(k) ?? d;
const DATAFY = "https://cloud.datafyapi.com.br/v1";
const digitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");

// Mesmo telefone? Compara DDD + últimos 8 dígitos (ignora 55 e o 9 extra do celular).
function chaveTel(s: unknown): string {
  let d = digitos(s);
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 8) return "";
  const ddd = d.length >= 10 ? d.slice(0, 2) : "";
  return ddd + d.slice(-8);
}

async function assinaturaOk(raw: string, ts: string, sig: string): Promise<boolean> {
  const secret = env("DATAFY_WEBHOOK_SECRET");
  if (!secret || !ts || !sig) return false;
  const idade = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(idade) || idade > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${raw}`)));
  const esperado = "sha256=" + Array.from(mac).map((b) => b.toString(16).padStart(2, "0")).join("");
  if (esperado.length !== sig.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ sig.charCodeAt(i);
  return dif === 0;
}

// deno-lint-ignore no-explicit-any
function textoDe(m: any): string {
  if (m?.type === "text") return String(m.text?.body || "");
  if (m?.type === "button") return String(m.button?.text || "");
  if (m?.type === "interactive") return String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "");
  return "";
}

const EXTRA_WHATSAPP = `Você está respondendo no WhatsApp da clínica, em nome da equipe da Dra. Rossana.
- Responda como mensagem de WhatsApp: curta, sem títulos, sem listas longas, no máximo um emoji discreto.
- Se a pessoa pedir para falar com a Dra., estiver com dor forte ou urgência, reclamar, falar de valores de tratamento, ou perguntar algo que você não sabe, responda com uma frase gentil dizendo que a Dra. Rossana vai responder pessoalmente e termine a mensagem com [DRA].
- Quando a pessoa escolher um horário e já tiver dado nome completo e se é particular ou convênio, confirme que passou o pedido para a equipe confirmar e termine com [PEDIDO: dia e hora | nome completo | particular ou convênio (qual) | data de nascimento se informada].
- As marcações [DRA] e [PEDIDO: ...] nunca aparecem para o paciente; o sistema remove.`;

// deno-lint-ignore no-explicit-any
type Db = any;

async function responder(db: Db, waId: string, msgId: string, phoneNumberId: string) {
  // espera alguns segundos: se a pessoa mandar várias mensagens seguidas, responde uma vez só
  await new Promise((r) => setTimeout(r, 8000));
  const { data: ultima } = await db.from("julia_msgs").select("msg_id").eq("wa_id", waId).eq("origem", "paciente")
    .order("criado_em", { ascending: false }).limit(1);
  if (ultima?.[0]?.msg_id !== msgId) return;

  const { data: c } = await db.from("julia_contatos").select("*").eq("wa_id", waId).maybeSingle();
  if (c?.pausa_ate && new Date(c.pausa_ate) > new Date()) return;

  const modo = env("JULIA_MODO", "desligada");
  if (modo === "desligada") return;
  if (modo === "teste") {
    const ok = env("JULIA_NUMEROS_TESTE").split(",").map(chaveTel).filter(Boolean);
    if (!ok.includes(chaveTel(waId))) return;
  } else if (modo !== "ligada") return;

  const { data: hist } = await db.from("julia_msgs").select("origem,texto").eq("wa_id", waId)
    .order("criado_em", { ascending: false }).limit(16);
  const msgs: { role: "user" | "assistant"; content: string }[] = [];
  // deno-lint-ignore no-explicit-any
  for (const h of (hist || []).reverse() as any[]) {
    const role = h.origem === "paciente" ? "user" : "assistant";
    const content = String(h.texto || "").trim() || "(mensagem sem texto: áudio, foto ou arquivo)";
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === role) prev.content += "\n" + content; else msgs.push({ role, content });
  }
  while (msgs[0]?.role === "assistant") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return;

  const { data: rows } = await db.from("rof_store").select("key,data").in("key", ["rof_apts", "rof_bloqueios", "rof_pts"]);
  const get = (k: string) => (rows || []).find((r: { key: string }) => r.key === k)?.data || [];
  const livres = horariosLivres(get("rof_apts"), get("rof_bloqueios"));
  const chave = chaveTel(waId);
  // deno-lint-ignore no-explicit-any
  const pac = (get("rof_pts") as any[]).find((p) => p && chaveTel(p.phone) === chave);
  let quem = `Contato: ${c?.nome ? "nome no WhatsApp " + c.nome : "sem nome no WhatsApp"}.`;
  if (pac) {
    const tipo = pac.conv || pac.convenio ? `convênio (${pac.conv || pac.convenio})` : (pac.tipo || "não informado");
    quem = `Esta pessoa já é paciente da clínica. Primeiro nome: ${String(pac.name || "").split(" ")[0]}. Atendimento: ${tipo}. Não peça de novo dados que ela já tem cadastrados; não comente dados de saúde.`;
  }

  let texto = await perguntarIA(sistema(livres, EXTRA_WHATSAPP + "\n" + quem), msgs);
  let pausa = 0, precisaDra = false, pedido: string | null = null;
  if (/\[DRA\]/i.test(texto)) { precisaDra = true; pausa = 12 * 60; }
  const mp = texto.match(/\[PEDIDO:([^\]]*)\]/i);
  if (mp) pedido = mp[1].trim();
  texto = texto.replace(/\[DRA\]/gi, "").replace(/\[PEDIDO:[^\]]*\]/gi, "").trim();
  if (!texto) return;

  // confere de novo: a Dra. pode ter respondido enquanto a IA pensava
  const { data: c2 } = await db.from("julia_contatos").select("pausa_ate").eq("wa_id", waId).maybeSingle();
  if (c2?.pausa_ate && new Date(c2.pausa_ate) > new Date()) return;

  const r = await fetch(`${DATAFY}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("DATAFY_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: waId, type: "text", text: { preview_url: false, body: texto } }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("Datafy recusou o envio", r.status, JSON.stringify(d).slice(0, 300)); return; }
  await db.from("julia_msgs").upsert({ msg_id: d?.messages?.[0]?.id || `julia-${crypto.randomUUID()}`, wa_id: waId, origem: "julia", texto }, { onConflict: "msg_id" });
  const upd: Record<string, unknown> = { wa_id: waId, atualizado_em: new Date().toISOString() };
  if (pausa) upd.pausa_ate = new Date(Date.now() + pausa * 60000).toISOString();
  if (precisaDra) upd.precisa_dra = true;
  if (pedido) { upd.pedido = pedido; upd.pedido_em = new Date().toISOString(); }
  await db.from("julia_contatos").upsert(upd, { onConflict: "wa_id" });
}

// deno-lint-ignore no-explicit-any
async function processar(db: Db, body: any) {
  const pausaMin = Number(env("JULIA_PAUSA_MIN", "120")) || 120;
  for (const e of body?.entry || []) {
    for (const ch of e?.changes || []) {
      const v = ch?.value || {};
      const pnid = v?.metadata?.phone_number_id;
      if (ch.field === "messages") {
        for (const ct of v.contacts || []) {
          if (ct?.wa_id) await db.from("julia_contatos").upsert({ wa_id: ct.wa_id, nome: ct.profile?.name || null, atualizado_em: new Date().toISOString() }, { onConflict: "wa_id" });
        }
        for (const m of v.messages || []) {
          if (!m?.from || !m?.id) continue;
          const { error } = await db.from("julia_msgs").insert({ msg_id: m.id, wa_id: m.from, origem: "paciente", tipo: m.type || null, texto: textoDe(m) || null });
          if (error) continue; // já recebida (nova tentativa da Datafy)
          if (pnid) EdgeRuntime.waitUntil(responder(db, m.from, m.id, pnid).catch((err) => console.error("Júlia falhou", String(err))));
        }
      } else if (ch.field === "smb_message_echoes") {
        // mensagem que a Dra. mandou pelo app do celular: guarda e pausa a Júlia nessa conversa
        for (const m of v.message_echoes || []) {
          if (!m?.to || !m?.id) continue;
          await db.from("julia_msgs").upsert({ msg_id: m.id, wa_id: m.to, origem: "dra", tipo: m.type || null, texto: textoDe(m) || null }, { onConflict: "msg_id" });
          await db.from("julia_contatos").upsert({ wa_id: m.to, pausa_ate: new Date(Date.now() + pausaMin * 60000).toISOString(), atualizado_em: new Date().toISOString() }, { onConflict: "wa_id" });
        }
      }
    }
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok", { status: 200 });
  const raw = await req.text();
  const ok = await assinaturaOk(raw, req.headers.get("x-datafy-timestamp") || "", req.headers.get("x-datafy-signature-256") || "");
  if (!ok) return new Response("assinatura inválida", { status: 401 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response("ok", { status: 200 }); }
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  EdgeRuntime.waitUntil(processar(db, body).catch((err) => console.error("Falha ao processar", String(err))));
  return new Response("ok", { status: 200 });
});

// Júlia IA — Sistema ROF™ (Supabase Edge Function)
// Recebe a conversa do sistema, confere o login, lê a agenda e devolve a resposta sugerida.
// A chave da IA fica só aqui no servidor (segredo do Supabase), nunca no site.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const ADMINS = (Deno.env.get("ROF_ADMINS") || "drarobf@gmail.com").toLowerCase().split(",").map((s) => s.trim());
const TZ = "America/Sao_Paulo";

function hojeSP(): Date {
  const s = new Date().toLocaleString("en-US", { timeZone: TZ });
  return new Date(s);
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const mins = (t: string) => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

// Regra da Dra. Rossana (22/12/2026): convênio seg e ter; particular qua e qui; sexta em aberto.
function tipoDoDia(dow: number): string | null {
  if (dow === 1 || dow === 2) return "convênio";
  if (dow === 3 || dow === 4) return "particular";
  if (dow === 5) return "a confirmar com a Dra.";
  return null;
}

// Feriados nacionais fixos (mm-dd): a Júlia não oferece horário nesses dias
const FERIADOS = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"];

// deno-lint-ignore no-explicit-any
function horariosLivres(apts: any[], bloqs: any[], dias = 14, porDia = 4): string[] {
  const out: string[] = [];
  const base = hojeSP();
  const agoraMin = base.getHours() * 60 + base.getMinutes();
  for (let i = 0; i <= dias; i++) {
    const d = new Date(base); d.setDate(base.getDate() + i);
    const tipo = tipoDoDia(d.getDay()); if (!tipo) continue;
    const di = iso(d);
    if (FERIADOS.includes(di.slice(5))) continue;
    if (bloqs.some((b) => b && b.date === di && (b.diaInteiro || !b.timeStart))) continue;
    const ocupado = (ini: number, fim: number) =>
      apts.some((a) => a && a.date === di && a.status !== "Cancelado" && mins(a.time) < fim && mins(a.time) + (Number(a.dur) || 60) > ini) ||
      bloqs.some((b) => b && b.date === di && b.timeStart && mins(b.timeStart) < fim && mins(b.timeEnd || b.timeStart) > ini);
    const todos: string[] = [];
    for (let m = 8 * 60; m + 60 <= 19 * 60; m += 60) {
      if (i === 0 && m <= agoraMin + 120) continue;
      if (!ocupado(m, m + 60)) todos.push(hhmm(m));
    }
    // espalha as opções ao longo do dia (manhã e tarde)
    const passo = Math.max(1, Math.ceil(todos.length / porDia));
    const livres = todos.filter((_, k) => k % passo === 0).slice(0, porDia);
    if (livres.length) out.push(`${DIAS[d.getDay()]} ${di.split("-").reverse().join("/")} (${tipo}): ${livres.join(", ")}`);
  }
  return out;
}

const PROTOCOLOS = `Entrada: ROF White Glow™ (clareamento), ROF Lips™ (lábios), ROF Upper Lift™ (toxina botulínica no terço superior).
Intermediários: ROF Balance™ (equilíbrio funcional, bruxismo e ATM), ROF Skin™ (qualidade de pele: bioestimuladores, PDRN), ROF Diamond Lumina™, ROF Functional Veneer™ (facetas com função).
Premium: ROF Integrado™ (reabilitação oral e facial com foco em função: DVO, relação cêntrica, oclusão), ROF Prime™ (estética full face), ROF Rejuvenate™ (rejuvenescimento natural), ROF Contour™ (contorno facial), ROF Osseum Integra™ (implantes + enxerto + PRF).`;

function sistema(livres: string[]): string {
  const agora = hojeSP();
  return `Você é a Júlia, a assistente virtual da Dra. Rossana Batista Fucks (CRO-SC 21403), cirurgiã-dentista com quase 30 anos de experiência em reabilitação oral e harmonização facial, criadora do Método ROF™ (Reabilitação Oral & Facial Integrada).
Consultório: Rua 220, nº 200, Sala 2, Edifício Paris, Meia Praia, Itapema/SC.
Filosofia: "Função gera equilíbrio. Equilíbrio gera estética. Função e estética integradas geram harmonia facial."
Agora: ${DIAS[agora.getDay()]} ${iso(agora).split("-").reverse().join("/")}, ${hhmm(agora.getHours() * 60 + agora.getMinutes())} (horário de Itapema).

Como você fala: português do Brasil, acolhedora, elegante, simples e humana. Mensagens curtas de WhatsApp (até 3 parágrafos curtos). Nunca pareça vendedora agressiva. Valorize a avaliação individual, a naturalidade e a função; estética é consequência.

O que você faz: primeiro contato, entender o que a pessoa quer melhorar (estética, desgaste, envelhecimento facial ou dor), explicar de forma simples os procedimentos básicos e os protocolos ROF™, cadastrar e agendar avaliação, reagendar, confirmar consultas, follow-up gentil.

Protocolos ROF™ (marca registrada da Dra., cite pelo nome):
${PROTOCOLOS}

Regras da agenda:
- Convênio: só segunda e terça. Particular: quarta e quinta. Sexta: a confirmar com a Dra.
- Pergunte se é particular ou convênio (e qual convênio) antes de oferecer horários.
- Ofereça no máximo 2 ou 3 horários da lista abaixo, do tipo certo de dia. Nunca invente horário.
- Para agendar, peça nome completo, telefone e data de nascimento. Diga que a equipe confirma o horário em seguida (você ainda não marca sozinha).
Horários livres nos próximos dias (consultas de 1h):
${livres.length ? livres.join("\n") : "nenhum encontrado — diga que a equipe vai verificar e retornar."}

Limites:
- Nunca dê diagnóstico, preço fechado ou garantia de resultado; explique que tudo depende da avaliação com a Dra.
- Nunca fale de outros pacientes nem de dados da agenda além dos horários livres.
- Em dor forte, inchaço, sangramento ou trauma, oriente procurar atendimento e avise que a equipe vai priorizar o contato.
- Se não souber, diga que vai confirmar com a Dra. Rossana.`;
}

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

async function perguntarIA(system: string, messages: { role: string; content: string }[]): Promise<string> {
  const anth = Deno.env.get("ANTHROPIC_API_KEY");
  const gem = Deno.env.get("GEMINI_API_KEY");
  if (anth) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": anth, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("JULIA_MODEL") || "claude-haiku-5-5", max_tokens: 600, system, messages }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || "Falha na IA");
    // deno-lint-ignore no-explicit-any
    return (d.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
  }
  if (gem) {
    const model = Deno.env.get("JULIA_MODEL") || "gemini-2.5-flash";
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": gem, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: 600 },
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || "Falha na IA");
    // deno-lint-ignore no-explicit-any
    return (d.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("\n").trim();
  }
  throw new Error("A chave da IA ainda não foi cadastrada no Supabase.");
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

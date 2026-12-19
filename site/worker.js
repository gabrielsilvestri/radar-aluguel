// Worker da página do radar. Serve a página estática e três rotas de API:
//   GET  /api/dados  -> a lista da última rodada + os votos (gostei, descartei)
//   POST /api/voto   -> { chave, voto: "gostei" | "descartei" | null, motivo?: { tags, texto } }
// Os dados chegam por `wrangler kv key put dados` (publicar.mjs), sem redeploy.
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" }
  });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/dados" && req.method === "GET") {
      const [dados, votos] = await Promise.all([env.KV.get("dados", "json"), env.KV.get("votos", "json")]);
      return json({ dados: dados || null, votos: votos || {} });
    }
    if (url.pathname === "/api/voto" && req.method === "POST") {
      let corpo;
      try { corpo = await req.json(); } catch { return json({ erro: "corpo inválido" }, 400); }
      const { chave, voto, motivo } = corpo || {};
      if (typeof chave !== "string" || chave.length > 200 || ![null, "gostei", "descartei"].includes(voto)) return json({ erro: "voto inválido" }, 400);
      // motivo do descarte: { tags: [até 10 rótulos curtos], texto: até 800 caracteres }
      let m = null;
      if (voto === "descartei" && motivo && typeof motivo === "object") {
        const tags = Array.isArray(motivo.tags) ? motivo.tags.filter((t) => typeof t === "string" && t.length <= 40).slice(0, 10) : [];
        const texto = typeof motivo.texto === "string" ? motivo.texto.trim().slice(0, 800) : "";
        if (tags.length || texto) m = { tags, texto };
      }
      const votos = (await env.KV.get("votos", "json")) || {};
      if (voto) votos[chave] = { voto, em: new Date().toISOString(), ...(m ? { motivo: m } : {}) };
      else delete votos[chave];
      await env.KV.put("votos", JSON.stringify(votos));
      return json({ ok: true, votos });
    }
    if (url.pathname.startsWith("/api/")) return json({ erro: "rota desconhecida" }, 404);
    const r = await env.ASSETS.fetch(req);
    const h = new Headers(r.headers);
    h.set("x-robots-tag", "noindex, nofollow");
    h.set("referrer-policy", "no-referrer");
    return new Response(r.body, { status: r.status, headers: h });
  }
};

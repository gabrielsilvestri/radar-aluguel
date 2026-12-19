// servir.mjs
// A página do radar no seu computador, sem conta em lugar nenhum. Serve site/public e as
// mesmas rotas do Worker do Cloudflare:
//   GET  /api/dados  -> a lista da última rodada (site/dados.json) + os votos (votos.json)
//   POST /api/voto   -> { chave, voto: "gostei" | "descartei" | null, motivo?: { tags, texto } }
// Os votos vão pra votos.json, que o alertar.mjs e o /aprender leem.
//
// Rodar:  node servir.mjs          (abre em http://localhost:4321)
//         node servir.mjs 8080     (outra porta)

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { arq, ler, gravar } from "./lib/comum.mjs";

const PORTA = Number(process.argv[2] || process.env.PORT || 4321);
const PUBLICO = arq("site/public");
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

const json = (res, obj, status = 200) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
};

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let c = "";
    req.on("data", (d) => { c += d; if (c.length > 20000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(c)); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/dados" && req.method === "GET") {
    return json(res, { dados: ler("site/dados.json", null), votos: ler("votos.json", {}) });
  }
  if (url.pathname === "/api/voto" && req.method === "POST") {
    let corpo;
    try { corpo = await lerCorpo(req); } catch { return json(res, { erro: "corpo inválido" }, 400); }
    const { chave, voto, motivo } = corpo || {};
    if (typeof chave !== "string" || chave.length > 200 || ![null, "gostei", "descartei"].includes(voto)) return json(res, { erro: "voto inválido" }, 400);
    let m = null;
    if (voto === "descartei" && motivo && typeof motivo === "object") {
      const tags = Array.isArray(motivo.tags) ? motivo.tags.filter((t) => typeof t === "string" && t.length <= 40).slice(0, 10) : [];
      const texto = typeof motivo.texto === "string" ? motivo.texto.trim().slice(0, 800) : "";
      if (tags.length || texto) m = { tags, texto };
    }
    const votos = ler("votos.json", {});
    if (voto) votos[chave] = { voto, em: new Date().toISOString(), ...(m ? { motivo: m } : {}) };
    else delete votos[chave];
    gravar("votos.json", votos, true);
    return json(res, { ok: true, votos });
  }
  if (url.pathname.startsWith("/api/")) return json(res, { erro: "rota desconhecida" }, 404);
  const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const f = path.join(PUBLICO, path.normalize(rel));
  if (!f.startsWith(PUBLICO) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("não achei"); }
  res.writeHead(200, { "content-type": TIPOS[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(PORTA, "127.0.0.1", () => console.log(`radar no ar em http://localhost:${PORTA} (Ctrl+C para parar)`));

// publicar.mjs
// Grava a lista da rodada (processado.json, enxuto) em site/dados.json, que a página lê.
//   pagina.modo "local":      só isso. O servir.mjs entrega o arquivo e grava os votos em votos.json.
//   pagina.modo "cloudflare": manda também pro KV do Worker (sem redeploy) e traz os votos
//                             (gostei, descartei e o motivo) de volta pra votos.json.
// Rodar:  node publicar.mjs   (depois de rotas.mjs)

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { arq, ler, gravar, config } from "./lib/comum.mjs";

const cfg = config();
const p = ler("processado.json");
const enxuto = {
  geradoEm: p.geradoEm,
  premissas: p.premissas,
  totais: p.totais,
  fontes: Object.fromEntries(Object.entries(p.fontes).filter(([, v]) => v.anuncios > 0).map(([k, v]) => [k, v.anuncios])),
  pagina: {
    nome: cfg.nome || "Radar de aluguel",
    pontos: (cfg.pontos || []).filter((x) => x.lat != null).map(({ nome, letra }) => ({ nome, letra })),
    mercado: cfg.mercado?.ativo !== false,
    barulho: cfg.barulho?.ativo !== false
  },
  itens: p.itens.map(({ ids, titulo, lat, lng, ponto, publicadoEm, bairroChave, garantias, ...resto }) => resto)
};
gravar("site/dados.json", enxuto);
console.log(`site/dados.json: ${enxuto.itens.length} imóveis, ${(fs.statSync(arq("site/dados.json")).size / 1024).toFixed(0)} KB`);

if (cfg.pagina?.modo !== "cloudflare") {
  console.log("publicado no modo local: node servir.mjs abre a página");
  process.exit(0);
}

const wrangler = (args) =>
  execFileSync("npx", ["--yes", "wrangler@4", ...args], {
    cwd: arq("site"), shell: true, encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" }
  });

const out = wrangler(["kv", "key", "put", "dados", "--path", "dados.json", "--binding", "KV", "--remote"]);
console.log(out.trim().split("\n").slice(-1).join(""));

// traz de volta os votos: o alertar.mjs não avisa de imóvel descartado, e o /aprender lê os motivos
try {
  const v = wrangler(["kv", "key", "get", "votos", "--binding", "KV", "--remote", "--text"]);
  const j = JSON.parse(v.slice(v.indexOf("{")));
  gravar("votos.json", j, true);
  console.log(`votos: ${Object.keys(j).length} trazidos`);
} catch (e) {
  console.log(`votos: nenhum ainda ou não deu pra trazer (${String(e.message).split("\n")[0]})`);
}
console.log(`publicado no Cloudflare: ${cfg.pagina.url || "(sem url no config.json)"}`);

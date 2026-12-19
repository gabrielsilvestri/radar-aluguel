// preparar.mjs
// Completa o config.json com o que dá pra descobrir sozinho, pelo Nominatim (OpenStreetMap):
//   - regiao.bbox: a caixa que cobre as cidades, usada pra validar coordenada de anúncio;
//   - regiao.caixas: as caixas dos bairros escolhidos (modo lista) ou a cidade em pedaços
//     (modo cidade-toda), que o montar-mapa.mjs usa pra baixar só o pedaço que importa;
//   - lat e lng de cada ponto (trabalho, academia...) e de cada restrição de bairro que
//     tenha `endereco` e ainda não tenha coordenada.
// Roda de novo sem medo: só consulta o que falta. --refazer recalcula as caixas.
//
// Rodar:  node preparar.mjs   (o /configurar já chama; à mão, depois de mudar bairro ou ponto)

import { config, gravar, semAcento, dorme, UA } from "./lib/comum.mjs";

const cfg = config();
const REFAZER = process.argv.includes("--refazer");
const avisos = [];

async function nominatim(params) {
  await dorme(1100); // política do Nominatim: 1 consulta por segundo
  const u = "https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ format: "json", limit: "1", countrycodes: "br", ...params });
  const r = await fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "pt-BR" } });
  if (!r.ok) throw new Error(`Nominatim respondeu ${r.status}`);
  const j = await r.json();
  return j[0] || null;
}
// boundingbox do Nominatim vem [sul, norte, oeste, leste] em texto; aqui vira [sul, oeste, norte, leste]
const caixa = (bb) => [Number(bb[0]), Number(bb[2]), Number(bb[1]), Number(bb[3])];
const folga = (c, g) => [c[0] - g, c[1] - g, c[2] + g, c[3] + g];
const uniao = (cs) => [Math.min(...cs.map((c) => c[0])), Math.min(...cs.map((c) => c[1])), Math.max(...cs.map((c) => c[2])), Math.max(...cs.map((c) => c[3]))];
const r4 = (c) => c.map((v) => Math.round(v * 1e4) / 1e4);

cfg.regiao ||= {};

// 1. cidades
const caixasCidade = [];
for (const c of cfg.cidades) {
  if (!c.bbox || REFAZER) {
    const g = await nominatim({ city: c.nome, state: c.estado || c.uf, country: "Brasil" });
    if (!g) { avisos.push(`cidade não achada no mapa: ${c.nome}, ${c.uf}`); continue; }
    c.bbox = r4(caixa(g.boundingbox));
    c.centro = { lat: Number(g.lat), lng: Number(g.lon) };
  }
  caixasCidade.push(c.bbox);
}
if (!caixasCidade.length) { console.error("nenhuma cidade encontrada no mapa; confira cidades no config.json"); process.exit(1); }
cfg.regiao.bbox = r4(folga(uniao(caixasCidade), 0.05));

// 2. caixas pro mapa de barulho
if (!cfg.regiao.caixas || REFAZER) {
  const caixas = [];
  if (cfg.bairros?.modo === "lista") {
    const nomes = [...(cfg.bairros.preferidos || []), ...(cfg.bairros.talvez || [])];
    for (const b of nomes) {
      let achou = null;
      for (const c of cfg.cidades) {
        const nomeBonito = cfg.bairros.nomes?.[semAcento(b)] || b;
        const g = await nominatim({ q: `${nomeBonito}, ${c.nome}, ${c.uf}` });
        if (g) { achou = caixa(g.boundingbox); break; }
      }
      if (!achou) { avisos.push(`bairro não achado no mapa: ${b} (a marca de barulho fica sem dado ali)`); continue; }
      // bairro que voltou como ponto (caixa minúscula) ganha 1 km em volta
      const pequeno = achou[2] - achou[0] < 0.005;
      caixas.push(r4(folga(achou, pequeno ? 0.01 : 0.003)));
    }
  } else {
    // cidade inteira, cortada em pedaços de ~0,08 grau pro Overpass aguentar
    for (const bb of caixasCidade) {
      const passo = 0.08;
      for (let s = bb[0]; s < bb[2]; s += passo)
        for (let o = bb[1]; o < bb[3]; o += passo) caixas.push(r4([s, o, Math.min(s + passo, bb[2]), Math.min(o + passo, bb[3])]));
    }
    if (caixas.length > 30) avisos.push(`a cidade inteira deu ${caixas.length} pedaços de mapa: o montar-mapa.mjs vai demorar e o mapa.json fica grande. Uma lista de bairros resolve.`);
  }
  cfg.regiao.caixas = caixas;
}

// 3. pontos e restrições com endereço
const comEndereco = [...(cfg.pontos || []), ...Object.values(cfg.bairros?.restricoes || {})];
for (const p of comEndereco) {
  if (p.lat != null && p.lng != null) continue;
  if (!p.endereco) { avisos.push(`sem endereço nem coordenada: ${p.nome || p.id}`); continue; }
  const g = await nominatim({ q: p.endereco });
  if (!g) { avisos.push(`endereço não achado: ${p.endereco} (corrija ou ponha lat e lng à mão)`); continue; }
  p.lat = Math.round(Number(g.lat) * 1e6) / 1e6;
  p.lng = Math.round(Number(g.lon) * 1e6) / 1e6;
  p.enderecoAchado = g.display_name;
}

gravar("config.json", JSON.stringify(cfg, null, 2) + "\n");
console.log(`regiao.bbox ${cfg.regiao.bbox.join(", ")}; ${cfg.regiao.caixas.length} caixa(s) de mapa; ${(cfg.pontos || []).filter((p) => p.lat != null).length} ponto(s) com coordenada`);
for (const p of cfg.pontos || []) if (p.enderecoAchado) console.log(`  ${p.nome}: ${p.enderecoAchado}`);
for (const a of avisos) console.log("aviso: " + a);

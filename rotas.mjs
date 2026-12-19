// rotas.mjs
// Para cada imóvel com ponto no mapa, calcula o caminho até os lugares de config.pontos
// (trabalho, faculdade, academia...) e até o supermercado mais perto (config.mercado).
// Modo "carro" ou "a pé" fixo por ponto; "auto" vai a pé até config.aPeAteM em linha reta
// e de carro acima disso. É só informação: não ordena nem corta.
// Usa o OSRM público do FOSSGIS (routing.openstreetmap.de), com cache em rotas-cache.json:
// só imóvel novo gera consulta. Tempo de carro é sem trânsito.
//
// Rodar:  node rotas.mjs   (depois de barulho.mjs)

import { ler, gravar, config, metros, dorme, UA } from "./lib/comum.mjs";

const cfg = config();
const proc = ler("processado.json");
const mapa = ler("mapa.json", { pontos: [] });
const cache = ler("rotas-cache.json", {});
const A_PE_ATE_M = cfg.aPeAteM ?? 2000;

const M = { ativo: true, marcas: [], ...(cfg.mercado || {}) };
const reMarca = M.marcas.length ? new RegExp(M.marcas.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i") : null;
const mercados = M.ativo ? mapa.pontos.filter((p) => p.t === "supermarket" && (!reMarca || reMarca.test(p.n || ""))) : [];

let consultas = 0, falhas = 0;
async function rota(modo, de, para) {
  const k = `${modo}|${de.lat.toFixed(4)},${de.lng.toFixed(4)}|${para.lat.toFixed(4)},${para.lng.toFixed(4)}`;
  if (cache[k]) return cache[k];
  const perfil = modo === "a pé" ? "routed-foot" : "routed-car";
  const u = `https://routing.openstreetmap.de/${perfil}/route/v1/driving/${de.lng},${de.lat};${para.lng},${para.lat}?overview=simplified&geometries=polyline`;
  for (let i = 0; i < 3; i++) {
    await dorme(1100);
    try {
      consultas++;
      const j = await (await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) })).json();
      if (j.code !== "Ok" || !j.routes?.[0]) throw new Error(j.code);
      const r = j.routes[0];
      cache[k] = { m: Math.round(r.distance), min: Math.max(1, Math.round(r.duration / 60)), geo: r.geometry };
      return cache[k];
    } catch { /* tenta de novo */ }
  }
  falhas++;
  return null; // falha não entra no cache
}

const fixos = (cfg.pontos || []).filter((p) => p.lat != null && p.lng != null);

for (const it of proc.itens) {
  const pt = it.ponto;
  if (!pt) { it.mapa = null; continue; }
  const perto = mercados.map((p) => ({ ...p, d: metros(pt, p) })).sort((a, b) => a.d - b.d)[0];
  const alvos = [...fixos, perto && { id: "mercado", nome: perto.n || "", letra: "M", lat: perto.lat, lng: perto.lng, modo: "auto" }].filter(Boolean);
  const destinos = [];
  for (const a of alvos) {
    const linha = metros(pt, a);
    const modo = a.modo === "carro" || a.modo === "a pé" ? a.modo : linha <= A_PE_ATE_M ? "a pé" : "carro";
    const r = await rota(modo, pt, a);
    destinos.push({ id: a.id, nome: a.nome, letra: a.letra || (a.nome || "?")[0].toUpperCase(), lat: a.lat, lng: a.lng, modo, linhaM: linha, m: r?.m ?? null, min: r?.min ?? null, geo: r?.geo ?? null });
  }
  it.mapa = { lat: pt.lat, lng: pt.lng, aproximado: pt.aproximado, destinos };
}

gravar("rotas-cache.json", cache);
gravar("processado.json", proc, true);
const comMapa = proc.itens.filter((i) => i.mapa).length;
console.log(`rotas: ${comMapa} de ${proc.itens.length} imóveis no mapa, ${consultas} consultas novas, ${falhas} falhas, ${mercados.length} mercados no mapa`);

// barulho.mjs
// Marca de risco de barulho de cada imóvel da lista, pelo OpenStreetMap: tipo da via em
// que o prédio fica e o que existe num raio de config.barulho.raioPontosM (quadra, clube,
// estádio, escola, bar, igreja). Também anota mercado e academia perto e fixa o ponto do
// imóvel no mapa, geocodificando a rua quando o anúncio não traz coordenada.
// Nunca descarta nada: só escreve `ponto`, `barulho` e `perto` em cada item do
// processado.json. O mapa é o mapa.json local (montar-mapa.mjs); o geo-cache.json guarda
// a geocodificação de rua dos anúncios sem coordenada.
//
// Rodar:  node barulho.mjs   (depois de processar.mjs)

import { ler, gravar, config, semAcento, metros, dorme, UA } from "./lib/comum.mjs";

const cfg = config();
const proc = ler("processado.json");
const cache = ler("geo-cache.json", { pontos: {}, ruas: {} });
const B = { ativo: true, tiraSelo: true, raioPontosM: 150, raioConvenienciaM: 600, ...(cfg.barulho || {}) };
const cidadePadrao = cfg.cidades[0];
const limpaRua = (r) => (r || "").split(" - ")[0].replace(/\s+\d+.*$/, "").trim();

async function geocodaRua(rua, numero, bairro, cidade) {
  const c = cfg.cidades.find((x) => semAcento(x.nome) === semAcento(cidade)) || cidadePadrao;
  const q = `${rua}${numero ? " " + numero : ""}, ${bairro || ""}, ${c.nome}, ${c.uf}`;
  if (cache.ruas[q] !== undefined) return cache.ruas[q];
  await dorme(1100); // política do Nominatim: no máximo 1 consulta por segundo
  try {
    const u = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=" + encodeURIComponent(q);
    const j = await (await fetch(u, { headers: { "User-Agent": UA } })).json();
    cache.ruas[q] = j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon), exato: Boolean(numero) } : null;
  } catch {
    return null; // falha de rede não entra no cache
  }
  return cache.ruas[q];
}

const mapa = ler("mapa.json", null);
if (!mapa) { console.error("falta mapa.json: rode node montar-mapa.mjs"); process.exit(1); }

// distância em metros de um ponto a um segmento (aproximação plana, boa pra dezenas de metros)
function distSegmento(p, a, b) {
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180), ky = 110540;
  const px = (p.lng - a[1]) * kx, py = (p.lat - a[0]) * ky;
  const bx = (b[1] - a[1]) * kx, by = (b[0] - a[0]) * ky;
  const l2 = bx * bx + by * by;
  const t = l2 ? Math.max(0, Math.min(1, (px * bx + py * by) / l2)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
}
function consultar(lat, lng) {
  const p = { lat, lng }, grau = 0.008;
  const els = [];
  for (const v of mapa.vias) {
    if (Math.abs(v.g[0][0] - lat) > 0.03 || Math.abs(v.g[0][1] - lng) > 0.03) continue;
    let d = Infinity;
    for (let i = 0; i < v.g.length - 1; i++) d = Math.min(d, distSegmento(p, v.g[i], v.g[i + 1]));
    if (d <= 150) els.push({ tags: { highway: v.h, name: v.n, busway: v.b ? "1" : undefined }, d });
  }
  for (const o of mapa.pontos) {
    if (Math.abs(o.lat - lat) > grau || Math.abs(o.lng - lng) > grau) continue;
    if (metros(p, o) > B.raioConvenienciaM) continue;
    const tags = o.t === "supermarket" ? { shop: "supermarket", name: o.n } : ["pitch", "sports_centre", "stadium", "sports_hall", "fitness_centre"].includes(o.t) ? { leisure: o.t, name: o.n } : { amenity: o.t, name: o.n };
    if (o.p && o.t !== "supermarket" && o.t !== "fitness_centre") continue; // quadra ou clube privado: não conta como barulho
    els.push({ tags, lat: o.lat, lon: o.lng });
  }
  return els;
}

const VIA = {
  motorway: ["via expressa", 3], trunk: ["avenida de trânsito pesado", 3], primary: ["avenida de trânsito pesado", 3],
  secondary: ["avenida", 2], tertiary: ["rua de ligação entre bairros", 2],
  residential: ["rua local", 1], living_street: ["rua local", 1], unclassified: ["rua local", 1]
};
const PONTO = {
  pitch: ["quadra ou campo", 3], sports_centre: ["clube ou centro esportivo", 3], stadium: ["estádio", 3], sports_hall: ["ginásio", 3],
  nightclub: ["casa noturna", 3], bar: ["bar", 2], pub: ["bar", 2],
  school: ["escola", 2], kindergarten: ["escola infantil", 2], college: ["faculdade", 2], university: ["universidade", 2],
  place_of_worship: ["igreja ou templo", 2], fire_station: ["bombeiros", 2], hospital: ["hospital", 2], bus_station: ["terminal de ônibus", 3]
};
const tOnibus = (t) => t.busway || t["busway:left"] || t["busway:right"] || t["lanes:bus"] || t["bus:lanes"];

function interpretar(els, centro, ruaAnuncio) {
  const vias = els.filter((e) => e.tags?.highway && VIA[e.tags.highway]);
  const alvo = semAcento(limpaRua(ruaAnuncio));
  vias.sort((a, b) => a.d - b.d);
  let via = alvo && vias.find((v) => semAcento(v.tags.name) === alvo);
  const viaConfere = Boolean(via);
  if (!via && vias[0] && vias[0].d <= 60) via = vias[0]; // sem rua que confira, vale a via mais perto
  const pontos = [];
  const perto = { mercado: null, academia: null };
  for (const e of els) {
    const t = e.tags || {};
    const c = e.center || (e.lat != null ? { lat: e.lat, lon: e.lon } : null);
    if (!c) continue;
    const d = metros(centro, { lat: c.lat, lng: c.lon });
    if (t.shop === "supermarket") { if (!perto.mercado || d < perto.mercado.m) perto.mercado = { nome: t.name || "mercado", m: d }; continue; }
    if (t.leisure === "fitness_centre") { if (!perto.academia || d < perto.academia.m) perto.academia = { nome: t.name || "academia", m: d }; continue; }
    const tipo = PONTO[t.leisure] ? t.leisure : PONTO[t.amenity] ? t.amenity : t.club === "sport" ? "sports_centre" : null;
    if (!tipo || d > B.raioPontosM) continue;
    // quadra sem nome no mapa costuma ser de condomínio ou de escola, não campo aberto: pesa como médio
    const peso = tipo === "pitch" && !t.name ? 2 : PONTO[tipo][1];
    pontos.push({ tipo: PONTO[tipo][0], nome: t.name || null, m: d, peso });
  }
  // um ponto por tipo, o mais perto
  const porTipo = {};
  for (const p of pontos.sort((a, b) => a.m - b.m)) porTipo[p.tipo] ||= p;
  const lista = Object.values(porTipo).sort((a, b) => b.peso - a.peso || a.m - b.m);
  const pesoVia = via ? VIA[via.tags.highway][1] : 0;
  const pesoPonto = lista.length ? lista[0].peso : 0;
  const nivel = Math.max(pesoVia, pesoPonto);
  return {
    barulho: {
      risco: ["sem dado", "baixo", "médio", "alto"][nivel],
      via: via ? { nome: via.tags.name || null, tipo: VIA[via.tags.highway][0], confere: viaConfere, onibus: Boolean(tOnibus(via.tags)) } : null,
      pontos: lista.map(({ peso, ...p }) => p)
    },
    perto
  };
}

for (const it of proc.itens) {
  let centro = it.lat != null ? { lat: Number(it.lat), lng: Number(it.lng) } : null;
  let soRua = false;
  let aproximado = it.coordenadaAproximada === true;
  const rua = limpaRua(it.rua);
  if (!centro && rua) {
    const g = await geocodaRua(rua, it.numero, it.bairro, it.cidade);
    if (g) { centro = { lat: g.lat, lng: g.lng }; aproximado = !g.exato; soRua = !g.exato; }
  }
  if (!centro) {
    it.ponto = null;
    it.barulho = { risco: "sem dado", motivo: "endereço não informado" };
    it.perto = null;
    continue;
  }
  const r = interpretar(consultar(centro.lat, centro.lng), centro, it.rua);
  // rua informada que não confere com a via do ponto: a coordenada do anúncio não é confiável.
  if (rua && r.barulho.via && !r.barulho.via.confere) aproximado = true;
  if (soRua) {
    // só a rua, sem número: o tipo da via vale, o entorno de um ponto qualquer da rua não.
    const pesoVia = { "rua local": 1, "rua de ligação entre bairros": 2, avenida: 2 }[r.barulho.via?.tipo] || (r.barulho.via ? 3 : 0);
    r.barulho.pontos = [];
    r.barulho.risco = ["sem dado", "baixo", "médio", "alto"][pesoVia];
    r.barulho.semNumero = true;
    r.perto = null;
  }
  r.barulho.localAproximado = aproximado;
  it.ponto = { lat: centro.lat, lng: centro.lng, aproximado }; // o ponto que o mapa da página usa
  it.barulho = B.ativo ? r.barulho : { risco: "sem dado", desligado: true, localAproximado: aproximado };
  it.perto = r.perto;
}

// Com barulho.tiraSelo, risco alto tira o selo de achado. O imóvel continua na lista,
// marcado; só perde o selo. Bairro "talvez" sem selo sai, como em processar.mjs.
for (const it of proc.itens) {
  if (B.ativo && B.tiraSelo && it.achado && it.barulho.risco === "alto") { it.achado = false; it.semSeloPorBarulho = true; }
}
proc.itens = proc.itens.filter((it) => it.grupo !== "talvez" || it.achado);
const ajuste = B.ativo ? { baixo: 2, "médio": 0, alto: -3, "sem dado": 0 } : {};
const nota = (i) => i.pontos + (ajuste[i.barulho.risco] || 0);
proc.itens.sort(
  (x, y) =>
    Number(y.achado) - Number(x.achado) ||
    Number(y.novo) - Number(x.novo) ||
    Number(x.estouraComGarantia) - Number(y.estouraComGarantia) ||
    nota(y) - nota(x) ||
    (x.m2 ?? 9e9) - (y.m2 ?? 9e9)
);
proc.totais.naLista = proc.itens.length;
proc.totais.achados = proc.itens.filter((i) => i.achado).length;
proc.totais.novos = proc.itens.filter((i) => i.novo).length;
gravar("geo-cache.json", cache);
gravar("processado.json", proc, true);
const cont = {};
for (const it of proc.itens) cont[it.barulho.risco] = (cont[it.barulho.risco] || 0) + 1;
console.log(proc.totais);
console.log(`barulho: ${proc.itens.length} imóveis, mapa de ${mapa.geradoEm.slice(0, 10)}`, B.ativo ? cont : "(marca de barulho desligada)");

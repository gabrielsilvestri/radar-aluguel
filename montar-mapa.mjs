// montar-mapa.mjs
// Baixa UMA vez do OpenStreetMap (Overpass) tudo que a marca de barulho e o mapa usam
// (vias, quadras, clubes, escolas, bares, igrejas, mercados, academias) nas caixas de
// config.regiao.caixas, e grava mapa.json. A cidade muda devagar: rodar de novo só de vez
// em quando ou quando entrar bairro novo. Consultar o Overpass imóvel por imóvel não
// serve: o servidor público leva mais de um minuto por consulta.
//
// Rodar:  node montar-mapa.mjs   (depois do preparar.mjs)

import { config, gravar, dorme, UA } from "./lib/comum.mjs";

const cfg = config();
const CAIXAS = cfg.regiao?.caixas;
if (!CAIXAS?.length) { console.error("faltam as caixas do mapa: rode node preparar.mjs"); process.exit(1); }
const SERVIDORES = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
const out = { geradoEm: new Date().toISOString(), vias: [], pontos: [] };
const vistos = new Set();

let n = 0;
for (const c of CAIXAS) {
  const bb = c.join(",");
  n++;
  const q = `[out:json][timeout:180];(
way(${bb})[highway~"^(motorway|trunk|primary|secondary|tertiary|residential|living_street|unclassified)$"];
);out tags geom;
(
nwr(${bb})[leisure~"^(pitch|sports_centre|stadium|sports_hall|fitness_centre)$"];
nwr(${bb})[club=sport];
nwr(${bb})[amenity~"^(school|kindergarten|college|university|bar|pub|nightclub|place_of_worship|fire_station|hospital|bus_station)$"];
nwr(${bb})[shop=supermarket];
);out tags center;`;
  let els = null;
  for (let t = 0; t < 12 && !els; t++) {
    try {
      const r = await fetch(SERVIDORES[t % SERVIDORES.length], { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) });
      const txt = await r.text();
      if (r.ok && txt.trim().startsWith("{")) els = JSON.parse(txt).elements;
      else if (r.ok) { console.log(`caixa ${n}: tentativa ${t}`, txt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200)); await dorme(30000); }
      else { console.log(`caixa ${n}: tentativa ${t}, status ${r.status}`); await dorme(8000); }
    } catch (e) { console.log(`caixa ${n}: tentativa ${t}, ${e.message}`); await dorme(8000); }
  }
  if (!els) { console.error("o Overpass não respondeu pra caixa", bb); process.exit(1); }
  for (const e of els) {
    const k = e.type + e.id;
    if (vistos.has(k)) continue; // caixas vizinhas se sobrepõem
    vistos.add(k);
    const t = e.tags || {};
    if (t.highway && e.geometry) out.vias.push({ n: t.name || null, h: t.highway, b: t.busway || t["busway:left"] || t["busway:right"] || t["lanes:bus"] || t["bus:lanes"] ? 1 : 0, g: e.geometry.map((p) => [+p.lat.toFixed(5), +p.lon.toFixed(5)]) });
    else {
      const ct = e.center || (e.lat != null ? { lat: e.lat, lon: e.lon } : null);
      if (!ct) continue;
      const tipo = t.shop === "supermarket" ? "supermarket" : t.leisure || t.amenity || (t.club === "sport" ? "sports_centre" : null);
      // quadra de condomínio e clube fechado (access=private) não fazem o barulho de uma quadra aberta
      const privado = /^(private|no|customers|members)$/.test(t.access || "");
      if (tipo) out.pontos.push({ t: tipo, n: t.name || null, lat: +ct.lat.toFixed(5), lng: +ct.lon.toFixed(5), ...(privado ? { p: 1 } : {}) });
    }
  }
  console.log(`caixa ${n} de ${CAIXAS.length}: ${els.length} elementos`);
}
gravar("mapa.json", out);
console.log(`mapa.json: ${out.vias.length} vias, ${out.pontos.length} pontos`);

// Chaves na Mão: aluguel nas cidades e com o mínimo de quartos do config.json, por HTTP puro (fetch).
// Uso, a partir da raiz do projeto: node fontes/chavesnamao.mjs
//
// A página de listagem traz, em cada pedido, 30 anúncios no JSON-LD (RealEstateListing:
// rua, número, coordenada, área, quartos, banheiros, preço, foto, imobiliária) e, no
// payload do React (self.__next_f.push), o objeto completo só dos 2 primeiros cards
// (descrição, condomínio, IPTU, área útil, animais, data de criação). Os 28 restantes
// vêm sem condomínio, IPTU e descrição. Quando o objeto completo existe ele completa o JSON-LD.
//
// Paginação: ?pg=N. Pausa de 1 s entre páginas (cada uma tem 1,3 MB).

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaConfig } from './_lib.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://www.chavesnamao.com.br';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAUSA_MS = 1000;
const POR_PAGINA = 30;

// Caminho da cidade no site: <uf>-<cidade sem acento com hífen> (ex.: pr-curitiba, sc-florianopolis).
const TIPOS = [
  ['apartamentos-para-alugar', 'apto'],
  ['coberturas-para-alugar', 'cobertura'],
  ['casas-para-alugar', 'casa'],
  ['casas-em-condominio-para-alugar', 'casa-condominio'],
];
// Filtro de quartos do site: "1-quarto", "2-quartos", "3-quartos" e "4-quartos" (que é 4 ou mais;
// "5-quartos" não existe, 404). Do mínimo do config.json até o 4; o corte exato é feito aqui, no anúncio.
function quartosPaths(min) {
  const l = [];
  for (let n = Math.min(Math.max(1, min), 4); n <= 4; n++) l.push(n === 1 ? '1-quarto' : `${n}-quartos`);
  return l;
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const semTravessao = (s) => (s == null ? s : String(s).replace(/[\u2013\u2014]/g, ','));
const limpa = (k, v) => (typeof v === 'string' ? v.replace(/[\u2013\u2014]/g, ',') : v);
const num = (s) => {
  if (s == null) return null;
  const n = parseFloat(String(s).replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

async function pega(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9' } });
  return { status: r.status, html: await r.text() };
}

function jsonLd(html) {
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const j = JSON.parse(m[1]);
      if (j['@type'] === 'RealEstateListing') return j;
    } catch { /* bloco inválido */ }
  }
  return null;
}

// Objetos completos do payload React (só os primeiros cards da página).
function completos(html) {
  let s = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { s += JSON.parse(m[1]); } catch { /* trecho inválido */ }
  }
  const mapa = new Map();
  const anda = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(anda); return; }
    if (o.prices && o.realtyType && o.location && o.id != null) { if (o.bedrooms) mapa.set(String(o.id), o); return; }
    Object.values(o).forEach(anda);
  };
  for (const ln of s.split('\n')) {
    const m = ln.match(/^[0-9a-f]+:(.*)$/s);
    if (!m || !(m[1].startsWith('[') || m[1].startsWith('{'))) continue;
    try { anda(JSON.parse(m[1])); } catch { /* linha que não é JSON */ }
  }
  return mapa;
}

function monta(oferta, cheio, tipoPagina, hoje) {
  const it = oferta.itemOffered ?? {};
  const end = it.address ?? {};
  const id = (oferta.url.match(/id-(\d+)/) ?? [])[1];
  if (!id) return null;
  const [ruaTxt, numTxt] = (end.streetAddress ?? '').split(/,\s*(?=\d)/);
  const tipoLd = it['@type'];
  let tipo = tipoPagina;
  if (/cobertura/i.test(oferta.url)) tipo = 'cobertura';
  const areaLd = num(it.floorSize?.unitText);
  const areaUtil = num(cheio?.area?.useful), areaTotal = num(cheio?.area?.total);
  const loc = cheio?.location;
  const geo = loc?.geoposition ?? null;
  const pub = cheio?.publisher;
  const desc = semTravessao(cheio?.descriptionRaw ?? cheio?.description ?? null);
  return {
    id: `chavesnamao-${id}`,
    fonte: 'chavesnamao',
    url: oferta.url,
    titulo: semTravessao(cheio?.title ?? oferta.name),
    tipo,
    tipoOriginal: tipoLd ?? null,
    cidade: (end.addressRegion ?? '').split(',')[0].trim() || null,
    bairro: end.addressLocality ?? null,
    rua: (cheio?.location?.street?.name ?? ruaTxt) || null,
    numero: (cheio?.location?.street?.addressNumber ?? numTxt) || null,
    andar: null,
    area: areaUtil ?? areaLd ?? areaTotal,
    areaAmbigua: false,
    areaTotal: areaTotal ?? null,
    quartos: it.numberOfBedrooms ?? cheio?.bedrooms?.count ?? null,
    banheiros: it.numberOfBathroomsTotal ?? cheio?.bathrooms?.count ?? null,
    suites: cheio?.suites?.count ?? null,
    vaga: cheio?.garages?.count ?? null,
    mobiliado: desc && /mobiliad/i.test(desc) && !/n[ãa]o mobiliad|sem mob[ií]lia|semi.?mobiliad/i.test(desc) ? true : null,
    aceitaPet: cheio?.petFriendly ?? null,
    aluguel: num(oferta.price) ?? cheio?.prices?.rawPrice ?? null,
    condominio: cheio ? num(cheio.prices?.condominiumFee) : null,
    iptu: cheio ? num(cheio.prices?.iptuValue) : null,
    garantias: null,
    descricao: desc,
    caracteristicas: [],
    fotos: it.image ? [it.image] : [],
    fotoCapa: it.image ?? null,
    lat: num(it.geo?.latitude ?? geo?.lat),
    lng: num(it.geo?.longitude ?? geo?.lon),
    publicadoEm: cheio?.createdAt ?? null,
    atualizadoEm: cheio?.updatedAt ?? null,
    anunciante: semTravessao(oferta.offeredBy?.name ?? pub?.name ?? null),
    coleta: hoje,
  };
}

async function main() {
  const radar = carregaConfig();
  const minQuartos = radar.filtros.quartosMinimo;
  const CIDADES = radar.cidades.map((c) => `${c.ufMin}-${c.slug}`);
  const QUARTOS = quartosPaths(minQuartos);
  mkdirSync(join(RAIZ, 'coleta'), { recursive: true });
  const hoje = new Date().toISOString().slice(0, 10);
  const mapa = new Map();
  let bloqueado = null, lidos = 0;
  console.log(`[chavesnamao] ${CIDADES.length * TIPOS.length * QUARTOS.length} buscas, 30 anúncios por página, pausa de ${PAUSA_MS} ms`);
  externo: for (const cidade of CIDADES) for (const [tipoPath, tipo] of TIPOS) for (const q of QUARTOS) {
    let pg = 1, total = Infinity;
    while ((pg - 1) * POR_PAGINA < total) {
      const url = `${BASE}/${tipoPath}/${cidade}/${q}/${pg > 1 ? `?pg=${pg}` : ''}`;
      const r = await pega(url);
      if (r.status === 404 && pg === 1) break; // combinação sem resultado
      if (r.status !== 200) { bloqueado = `HTTP ${r.status} em ${url}: ${r.html.replace(/\s+/g, ' ').slice(0, 100)}`; break externo; }
      const ld = jsonLd(r.html);
      const ofertas = ld?.offers?.itemListElement ?? [];
      total = ld?.offers?.numberOfItems ?? 0;
      if (!ofertas.length) break;
      const cheios = completos(r.html);
      for (const o of ofertas) {
        lidos++;
        const a = monta(o, cheios.get((o.url.match(/id-(\d+)/) ?? [])[1]), tipo, hoje);
        if (a && a.quartos >= minQuartos) mapa.set(a.id, a);
      }
      pg++;
      await espera(PAUSA_MS);
    }
    console.log(`  ${cidade} ${tipoPath} ${q}: ${total === Infinity ? 0 : total} na busca, mantidos até aqui ${mapa.size}`);
  }
  if (bloqueado) console.log(`[chavesnamao] ${bloqueado}; grava o que já veio`);
  const anuncios = [...mapa.values()];
  const saida = { fonte: 'chavesnamao', coletadoEm: new Date().toISOString(), anuncios };
  if (bloqueado) { saida.parcial = true; saida.aviso = bloqueado; }
  writeFileSync(join(RAIZ, 'coleta', 'chavesnamao.json'), JSON.stringify(saida, limpa, 1));
  const c = (f) => anuncios.filter(f).length;
  console.log(`[chavesnamao] ${anuncios.length} anúncios gravados em coleta/chavesnamao.json (lidos ${lidos})` +
    ` | com rua ${c((a) => a.rua)} | com coordenada ${c((a) => a.lat != null)} | com área ${c((a) => a.area)} | com aluguel ${c((a) => a.aluguel)} | com condomínio ${c((a) => a.condominio != null)}` +
    (bloqueado ? ' | INCOMPLETO (bloqueio)' : ''));
  if (bloqueado) process.exitCode = 1;
}

main().catch((e) => { console.error('[chavesnamao] erro:', e.message); process.exit(1); });

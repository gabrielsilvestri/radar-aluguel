// Coleta de aluguel do QuintoAndar por HTTP puro (sem navegador, sem dependência).
// Uso (a partir da raiz do projeto): node fontes/quintoandar.mjs
//
// Etapa 0: para cada cidade do config.json, lê o slug `<cidade>-<uf>-brasil` e pega a caixa
//          (viewport) e o centro da cidade no endpoint de localização do site
//          (GET /v1/search/location/slug/<slug>). Nada de coordenada fixa no código.
// Etapa 1: POST na API de busca do site (house-listing-search v2), com o mínimo de quartos
//          do config.json, cada cidade inteira, paginando por offset até o fim.
//          Ordenada por custo total crescente, para no teto (filtros.tetoTotal) se houver.
// Etapa 2: para cada anúncio, a página de detalhe (dado embutido __NEXT_DATA__)
//          traz rua, número, andar, coordenada, condomínio e IPTU separados,
//          animais e data de publicação. O resultado do detalhe fica em cache
//          (coleta/quintoandar.cache.json), então as rodadas seguintes só
//          buscam o detalhe dos anúncios novos.
// Saída: coleta/quintoandar.json
//
// Teste rápido: RADAR_TESTE=1 limita a busca a 2 páginas por cidade (a rodada normal é completa).
//
// Aviso: a primeira rodada de uma cidade grande é lenta (um pedido de detalhe por anúncio,
// 3 em paralelo); as seguintes usam o cache e só buscam os anúncios novos.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaConfig, cidadeOk } from './_lib.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(RAIZ, 'coleta', 'quintoandar.json');
const CACHE = join(RAIZ, 'coleta', 'quintoandar.cache.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const API = 'https://apigw.prod.quintoandar.com.br/house-listing-search/v2/search/list';
const API_LOCAL = 'https://apigw.prod.quintoandar.com.br/house-listing-search/v1/search/location/slug';
const TESTE = process.env.RADAR_TESTE === '1';
const PAUSA_MS = 500;
const PAGE = 36;
const FOTO = (n) => `https://www.quintoandar.com.br/img/xxl/${n}`;


const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const semTravessao = (s) => (s == null ? s : String(s).replace(/[\u2013\u2014]/g, ','));
const limpa = (k, v) => (typeof v === 'string' ? v.replace(/[\u2013\u2014]/g, ',') : v);

// Resolve slug, centro e caixa da cidade no endpoint de localização do QuintoAndar.
async function resolveCidade(c) {
  const slug = `${c.slug}-${c.ufMin}-brasil`;
  let erro = '';
  for (let t = 1; t <= 3; t++) {
    const r = await fetch(`${API_LOCAL}/${slug}`, { headers: { 'User-Agent': UA, Accept: 'application/json', Origin: 'https://www.quintoandar.com.br', Referer: 'https://www.quintoandar.com.br/' } });
    if (r.status === 404) throw new Error(`o QuintoAndar não conhece a cidade "${slug}" (confira nome e uf no config.json)`);
    if (r.status === 403 || r.status === 429) throw new Error(`bloqueio HTTP ${r.status} ao resolver ${slug}; parando`);
    if (r.ok) {
      const j = await r.json();
      const v = j.viewport ?? j.bounds;
      const ctr = j.center ?? v?.center;
      if (!v || !ctr) throw new Error(`resposta sem viewport para ${slug}`);
      return { slug, nome: c.nome, lat: ctr.lat, lng: ctr.lng, viewport: { north: v.north, south: v.south, east: v.east, west: v.west } };
    }
    erro = `HTTP ${r.status}`;
    await espera(2000 * t);
  }
  throw new Error(`localização de ${slug} falhou 3 vezes: ${erro}`);
}

function corpo(cidade, offset, size, ordem, minQuartos) {
  return {
    context: { mapShowing: true, listShowing: true, isSSR: false },
    filters: {
      businessContext: 'RENT', blocklist: [], selectedHouses: [],
      location: { coordinate: { lat: cidade.lat, lng: cidade.lng }, viewport: cidade.viewport, neighborhoods: [], countryCode: 'BR' },
      priceRange: [], specialConditions: [], excludedSpecialConditions: [],
      houseSpecs: { area: { range: {} }, houseTypes: [], amenities: [], installations: [], bathrooms: { range: {} },
        bedrooms: { range: { min: minQuartos } }, parkingSpace: { range: {} }, suites: { range: {} } },
      availability: 'ANY', occupancy: 'ANY', partnerIds: [], categories: [],
    },
    sorting: { criteria: 'TOTAL_COST', order: ordem },
    pagination: { pageSize: size, offset },
    slug: cidade.slug,
    fields: ['id', 'coverImage', 'rent', 'totalCost', 'salePrice', 'iptuPlusCondominium', 'area', 'imageList', 'imageCaptionList',
      'address', 'regionName', 'city', 'visitStatus', 'activeSpecialConditions', 'type', 'forRent', 'forSale', 'isPrimaryMarket',
      'bedrooms', 'parkingSpaces', 'listingTags', 'neighbourhood', 'categories', 'bathrooms', 'isFurnished', 'installations', 'amenities'],
    locale: 'pt_BR', topics: [],
  };
}

async function buscaPagina(cidade, offset, size, ordem, minQuartos) {
  let erro = '';
  for (let t = 1; t <= 3; t++) {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json',
        Origin: 'https://www.quintoandar.com.br', Referer: 'https://www.quintoandar.com.br/' },
      body: JSON.stringify(corpo(cidade, offset, size, ordem, minQuartos)),
    });
    if (r.ok) return r.json();
    if (r.status === 403 || r.status === 429) throw new Error(`bloqueio HTTP ${r.status} na busca; parando`);
    erro = `HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
    await espera(2000 * t);
  }
  throw new Error(`busca falhou 3 vezes: ${erro}`);
}

// A API recusa offset + tamanho acima de 1000. Cidade com mais de 1000 anúncios
// é lida de novo em ordem inversa de custo e as duas listas se unem.
const LIMITE = 1000;

async function busca(cidades, minQuartos, teto) {
  const mapa = new Map();
  const maxPaginas = TESTE ? 2 : Infinity;
  for (const cidade of cidades) {
    for (const ordem of ['ASC', 'DESC']) {
      let offset = 0, total = Infinity, paginas = 0, passouTeto = false;
      while (offset < Math.min(total, LIMITE) && paginas < maxPaginas && !passouTeto) {
        const size = Math.min(PAGE, LIMITE - offset);
        const j = await buscaPagina(cidade, offset, size, ordem, minQuartos);
        paginas++;
        total = j.hits?.total?.value ?? 0;
        const hits = j.hits?.hits ?? [];
        for (const h of hits) if (h._source) mapa.set(String(h._source.id), h._source);
        // em ordem crescente de custo total, o resto da lista já passou do teto
        if (teto && ordem === 'ASC' && hits.length && hits[hits.length - 1]._source?.totalCost > teto) passouTeto = true;
        offset += size;
        if (!hits.length) break;
        await espera(PAUSA_MS);
      }
      console.log(`  ${cidade.nome} (${ordem}): total da API ${total}, acumulado ${mapa.size}${passouTeto ? ` (parou no teto de R$ ${teto})` : ''}`);
      if (total <= LIMITE || passouTeto || TESTE) break;
    }
  }
  return mapa;
}

function extraiDetalhe(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!m) return null;
  const info = JSON.parse(m[1])?.props?.pageProps?.initialState?.house?.houseInfo;
  if (!info) return null;
  const end = info.address ?? {};
  const lst = (info.listings ?? []).find((l) => l.businessContext === 'RENT') ?? info.listings?.[0] ?? {};
  return {
    rua: end.street ?? null,
    numero: info.condominium?.number ?? end.number ?? null,
    cep: end.zipCode ?? null,
    lat: end.lat ?? null,
    lng: end.lng ?? null,
    andarMin: info.rangeFloor?.min ?? null,
    andarMax: info.rangeFloor?.max ?? null,
    condominio: info.condoPrice ?? null,
    iptu: info.iptu ?? null,
    aceitaPet: info.acceptsPets ?? null,
    mobiliado: info.hasFurniture ?? null,
    suites: info.suites ?? null,
    construcao: info.constructionYear ?? null,
    publicadoEm: lst.firstPublicationDate ?? info.lastPublishedDate ?? null,
    descricao: info.generatedDescription?.longRentDescription ?? info.generatedDescription?.shortRentDescription ?? null,
    garantiaFaixa: info.rentalGuarantee ? [info.rentalGuarantee.minValue ?? null, info.rentalGuarantee.maxValue ?? null] : null,
    comodidades: [...(info.amenities ?? []), ...(info.comfortCommodities ?? []), ...(info.practicalityCommodities ?? [])]
      .filter((a) => a.value === 'SIM').map((a) => a.text),
    instalacoes: (info.installations ?? []).filter((a) => a.value === 'SIM' || a.value === undefined).map((a) => a.text ?? a.key ?? a),
    status: info.status ?? null,
  };
}

async function detalhe(id) {
  const r = await fetch(`https://www.quintoandar.com.br/imovel/${id}/alugar`, {
    headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'pt-BR,pt;q=0.9' }, redirect: 'follow',
  });
  if (r.status === 403 || r.status === 429) throw new Error(`bloqueio HTTP ${r.status} no detalhe`);
  if (!r.ok) return { erro: r.status };
  return extraiDetalhe(await r.text()) ?? { erro: 'sem __NEXT_DATA__' };
}

function tipoDe(src) {
  const t = (src.type ?? '').toLowerCase();
  if (t.includes('cobertura')) return 'cobertura';
  if (t.includes('condom')) return 'casa-condominio';
  if (t.includes('casa')) return 'casa';
  return 'apto';
}

function monta(src, d, hoje) {
  const id = String(src.id);
  let tipo = tipoDe(src);
  if (tipo === 'apto' && (d?.comodidades ?? []).includes('Apartamento cobertura')) tipo = 'cobertura';
  const condIptu = src.iptuPlusCondominium ?? null;
  const cond = d?.condominio ?? null, iptu = d?.iptu ?? null;
  const caract = [
    ...(d?.comodidades ?? []),
    ...(d?.instalacoes ?? []),
  ];
  if (!caract.length) caract.push(...(src.amenities ?? []), ...(src.installations ?? []));
  const andar = d && d.andarMin != null ? (d.andarMin === d.andarMax ? String(d.andarMin) : `${d.andarMin} a ${d.andarMax}`) : null;
  return {
    id: `quintoandar-${id}`,
    fonte: 'quintoandar',
    url: `https://www.quintoandar.com.br/imovel/${id}/alugar`,
    titulo: semTravessao(`${src.type} ${src.bedrooms} quartos ${src.neighbourhood ?? src.regionName ?? ''} ${src.city ?? ''}`.replace(/\s+/g, ' ').trim()),
    tipo,
    tipoOriginal: src.type ?? null,
    cidade: src.city ?? null,
    bairro: src.neighbourhood ?? src.regionName ?? null,
    regiaoQuintoAndar: src.regionName ?? null,
    rua: d?.rua ?? src.address ?? null,
    numero: d?.numero ?? null,
    andar,
    area: src.area ?? null,
    areaAmbigua: false,
    quartos: src.bedrooms ?? null,
    banheiros: src.bathrooms ?? null,
    vaga: src.parkingSpaces ?? null,
    mobiliado: d?.mobiliado ?? src.isFurnished ?? null,
    aceitaPet: d?.aceitaPet ?? ((src.amenities ?? []).includes('PODE_TER_ANIMAIS_DE_ESTIMACAO') ? true : null),
    aluguel: src.rent ?? null,
    condominio: cond,
    iptu,
    condominioMaisIptu: condIptu,
    totalQuintoAndar: src.totalCost ?? null,
    garantias: ['sem-garantia'],
    taxaGarantiaFaixa: d?.garantiaFaixa ?? null,
    descricao: semTravessao(d?.descricao ?? null),
    caracteristicas: [...new Set(caract.map(semTravessao))],
    fotos: (src.imageList ?? []).slice(0, 6).map(FOTO),
    fotoCapa: src.coverImage ? FOTO(src.coverImage) : null,
    lat: d?.lat ?? null,
    lng: d?.lng ?? null,
    publicadoEm: d?.publicadoEm ?? null,
    anunciante: 'QuintoAndar',
    coleta: hoje,
  };
}

async function main() {
  mkdirSync(join(RAIZ, 'coleta'), { recursive: true });
  const hoje = new Date().toISOString().slice(0, 10);
  const radar = carregaConfig();
  const minQuartos = radar.filtros.quartosMinimo;
  console.log(`[quintoandar] busca ${minQuartos}+ quartos, ${radar.cidades.map((c) => `${c.nome} (${c.uf})`).join(' e ')}${TESTE ? ' [RADAR_TESTE: 2 páginas por cidade]' : ''}`);
  const cidades = [];
  for (const c of radar.cidades) cidades.push(await resolveCidade(c));
  const bruto = await busca(cidades, minQuartos, radar.filtros.tetoTotal);
  // a caixa da cidade traz também municípios vizinhos: fica só o que está em cidades do config.json
  const mapa = new Map([...bruto].filter(([, s]) => cidadeOk(s.city)));
  if (mapa.size !== bruto.size) console.log(`[quintoandar] ${bruto.size - mapa.size} anúncios de outras cidades descartados`);

  const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
  const pendentes = [...mapa.keys()].filter((id) => !cache[id] || cache[id].erro);
  console.log(`[quintoandar] ${mapa.size} anúncios na busca, ${pendentes.length} sem detalhe em cache`);
  // 3 trabalhadores em paralelo, cada um com 500 ms de pausa entre os seus pedidos
  // (cerca de 3 a 4 pedidos por segundo no pior caso, com respostas de 1 s ou mais: na prática menos de 2 por segundo).
  let bloqueado = false, n = 0;
  const fila = [...pendentes];
  async function trabalhador() {
    while (fila.length && !bloqueado) {
      const id = fila.shift();
      try {
        cache[id] = await detalhe(id);
      } catch (e) {
        if (!bloqueado) console.log(`[quintoandar] ${e.message}; segue sem o detalhe dos restantes`);
        bloqueado = true; return;
      }
      if (++n % 50 === 0) { writeFileSync(CACHE, JSON.stringify(cache)); console.log(`  detalhe ${n}/${pendentes.length}`); }
      await espera(PAUSA_MS);
    }
  }
  await Promise.all([trabalhador(), trabalhador(), trabalhador()]);
  writeFileSync(CACHE, JSON.stringify(cache));

  const anuncios = [...mapa.values()].map((s) => monta(s, cache[String(s.id)]?.erro ? null : cache[String(s.id)], hoje)).filter((a) => a.quartos == null || a.quartos >= minQuartos);
  writeFileSync(SAIDA, JSON.stringify({ fonte: 'quintoandar', coletadoEm: new Date().toISOString(), anuncios }, limpa, 1));
  const c = (f) => anuncios.filter(f).length;
  console.log(`[quintoandar] ${anuncios.length} anúncios gravados em coleta/quintoandar.json` +
    ` | com rua ${c((a) => a.rua)} | com coordenada ${c((a) => a.lat != null)} | com área ${c((a) => a.area)}` +
    ` | com aluguel ${c((a) => a.aluguel)}${bloqueado ? ' | DETALHE INCOMPLETO (bloqueio)' : ''}`);
}

main().catch((e) => { console.error('[quintoandar] erro:', e.message); process.exit(1); });

// Motor comum da API glue do grupo OLX Brasil (Viva Real e ZAP Imóveis).
// Usado por fontes/vivareal.mjs e fontes/zap.mjs. Não roda sozinho.
//
// Transporte: curl (curl.exe no Windows 10 ou superior). O Cloudflare na frente da
// glue-api devolve 403 "Attention Required" ao fetch e ao https do Node (impressão
// digital TLS do Node) e responde 200 ao curl com o mesmo User-Agent e os mesmos
// cabeçalhos. Por isso este motor chama o curl em vez do fetch.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaConfig, cidadeOk } from './_lib.mjs';

const execFileP = promisify(execFile);
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAUSA_MS = 500;
const PAGE = 30; // a API recusa size acima de 30 ("Size is above acceptable limit")
const MAX_RESULT = 1500; // a API responde 404 "Page is above acceptable limit" a partir do resultado 1500 de uma mesma consulta
const FAIXAS = [[0, 1000], [1000, 1500], [1500, 2000], [2000, 2500], [2500, 3000], [3000, 3500], [3500, 4000], [4000, 5000], [5000, 7000], [7000, 10000], [10000, 1000000]];
const CURL = process.platform === 'win32' ? 'curl.exe' : 'curl';

const INCLUDE = 'search(result(listings(listing(id,externalId,pricingInfos,address,usableAreas,totalAreas,bedrooms,bathrooms,suites,parkingSpaces,unitTypes,unitSubTypes,amenities,usageTypes,unitFloor,createdAt,condominiumName,advertiserId),account(name),medias)),totalCount)';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const semTravessao = (s) => (s == null ? s : String(s).replace(/[\u2013\u2014]/g, ','));
const limpa = (k, v) => (typeof v === 'string' ? v.replace(/[\u2013\u2014]/g, ',') : v);

const GARANTIAS = {
  INSURANCE_GUARANTEE: 'seguro-fianca',
  SECURITY_DEPOSIT: 'caucao',
  CAPITALIZATION_BONDS: 'titulo',
  GUARANTOR: 'fiador',
  // GUARANTEE_LETTER (carta fiança bancária) não tem equivalente na lista fechada:
  // fica só em garantiasOriginais.
};

async function chama(cfg, radar, cidade, from, [pMin, pMax]) {
  const params = new URLSearchParams({
    addressState: cidade.estado, addressCity: cidade.nome, addressType: 'city',
    business: 'RENTAL', listingType: 'USED', size: String(PAGE), from: String(from),
    page: String(Math.floor(from / PAGE) + 1), portal: cfg.portal, categoryPage: 'RESULT',
    bedrooms: quartosLista(radar.filtros.quartosMinimo), priceMin: String(pMin), priceMax: String(pMax), includeFields: INCLUDE,
  });
  const url = `${cfg.api}/v2/listings?${params}`;
  let erro = '';
  for (let t = 1; t <= 3; t++) {
    try {
      const { stdout } = await execFileP(CURL, ['-s', '-m', '40', '-A', UA,
        '-H', `x-domain: ${cfg.host}`, '-H', `Origin: https://${cfg.host}`, '-H', `Referer: https://${cfg.host}/`,
        '-H', 'Accept: application/json', '-w', '\n%{http_code}', url], { maxBuffer: 64 * 1024 * 1024 });
      const i = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(i + 1));
      const corpo = stdout.slice(0, i);
      if (status === 200) return JSON.parse(corpo);
      if (status === 403 || status === 429) throw Object.assign(new Error(`bloqueio HTTP ${status}: ${corpo.slice(0, 120).replace(/\s+/g, ' ')}`), { bloqueio: true });
      erro = `HTTP ${status} ${corpo.slice(0, 200)}`;
    } catch (e) {
      if (e.bloqueio) throw e;
      erro = e.message;
    }
    await espera(2000 * t);
  }
  throw new Error(`falhou 3 vezes: ${erro}`);
}

// "2,3,4,5,6,7,8": do mínimo do config.json até 8 (a API não aceita faixa, só a lista).
function quartosLista(min) {
  const l = [];
  for (let n = Math.max(1, min); n <= Math.max(8, min); n++) l.push(n);
  return l.join(',');
}

// Faixas de preço do aluguel, cortadas no teto do config.json (o aluguel nunca passa do custo total).
function faixasAte(teto) {
  if (!teto) return FAIXAS;
  return FAIXAS.filter(([ini]) => ini < teto).map(([ini, fim]) => [ini, Math.min(fim, teto)]);
}

function tipoDe(l) {
  const u = l.unitTypes ?? [], sub = l.unitSubTypes ?? [];
  if ((l.usageTypes ?? []).length && !l.usageTypes.includes('RESIDENTIAL')) return null;
  if (sub.includes('PENTHOUSE')) return 'cobertura';
  if (u.includes('CONDOMINIUM') || (u.includes('HOME') && sub.includes('CONDOMINIUM'))) return 'casa-condominio';
  if (u.includes('HOME')) return 'casa';
  if (u.includes('APARTMENT')) return 'apto';
  return null; // comercial, terreno, flat, kitnet, fazenda e afins ficam fora
}

function foto(m) {
  return m.url.replace('{description}', 'imovel').replace('{action}', 'fit-in').replace('{width}', '640').replace('{height}', '480');
}

function monta(cfg, item, hoje) {
  const l = item.listing;
  const tipo = tipoDe(l);
  if (!tipo) return null;
  const p = (l.pricingInfos ?? []).find((x) => x.businessType === 'RENTAL') ?? l.pricingInfos?.[0] ?? {};
  const end = l.address ?? {};
  const orig = p.rentalInfo?.warranties ?? [];
  const garantias = orig.map((g) => GARANTIAS[g]).filter(Boolean);
  const usada = l.usableAreas?.[0] ? Number(l.usableAreas[0]) : null;
  const total = l.totalAreas?.[0] ? Number(l.totalAreas[0]) : null;
  const caract = (l.amenities ?? []).map(semTravessao);
  const id = String(l.id);
  return {
    id: `${cfg.id}-${id}`,
    fonte: cfg.id,
    url: `https://${cfg.host}/imovel/id-${id}/`,
    titulo: semTravessao(`${{ apto: 'Apartamento', cobertura: 'Cobertura', casa: 'Casa', 'casa-condominio': 'Casa em condomínio' }[tipo]} ${l.bedrooms?.[0] ?? ''} quartos ${end.neighborhood ?? ''} ${end.city ?? ''}`.replace(/\s+/g, ' ').trim()),
    tipo,
    tipoOriginal: [...(l.unitTypes ?? []), ...(l.unitSubTypes ?? [])].join('+'),
    cidade: end.city ?? null,
    bairro: end.neighborhood || null,
    rua: end.street || null,
    numero: end.streetNumber || null,
    andar: l.unitFloor ? String(l.unitFloor) : null,
    area: usada ?? total,
    areaAmbigua: usada == null && total != null,
    areaTotal: total,
    quartos: l.bedrooms?.[0] ?? null,
    banheiros: l.bathrooms?.[0] ?? null,
    suites: l.suites?.[0] ?? null,
    vaga: l.parkingSpaces?.[0] ?? null,
    mobiliado: caract.includes('FURNISHED') ? true : null,
    aceitaPet: caract.includes('PETS_ALLOWED') ? true : null,
    aluguel: p.price != null ? Number(p.price) : null,
    condominio: p.monthlyCondoFee != null ? Number(p.monthlyCondoFee) : null,
    iptu: p.yearlyIptu != null ? Math.round(Number(p.yearlyIptu) / 12) : null, // o portal publica o IPTU anual
    iptuAnual: p.yearlyIptu != null ? Number(p.yearlyIptu) : null,
    garantias: garantias.length ? garantias : null,
    garantiasOriginais: orig,
    descricao: null, // a glue não entrega o texto do anúncio; só a página de detalhe
    caracteristicas: caract,
    fotos: (item.medias ?? []).filter((m) => m.type !== 'VIDEO').slice(0, 6).map(foto),
    fotoCapa: item.medias?.[0] ? foto(item.medias[0]) : null,
    lat: end.point?.lat ?? null,
    lng: end.point?.lon ?? null,
    precisaoCoordenada: end.precision ?? null,
    publicadoEm: l.createdAt ?? null,
    anunciante: item.account?.name ?? null,
    condominioNome: l.condominiumName || null,
    coleta: hoje,
  };
}

// Uma faixa de preço com mais de MAX_RESULT resultados é partida ao meio, até caber.
async function faixa(cfg, radar, cidade, f, mapa, est) {
  let from = 0, total = Infinity;
  while (from < Math.min(total, MAX_RESULT)) {
    const j = await chama(cfg, radar, cidade, from, f);
    total = j.search?.totalCount ?? 0;
    if (from === 0 && total > MAX_RESULT && f[1] - f[0] > 1) {
      const meio = Math.floor((f[0] + f[1]) / 2);
      await faixa(cfg, radar, cidade, [f[0], meio], mapa, est);
      await faixa(cfg, radar, cidade, [meio, f[1]], mapa, est);
      return;
    }
    const itens = j.search?.result?.listings ?? [];
    if (!itens.length) break;
    for (const it of itens) {
      est.lidos++;
      const a = monta(cfg, it, est.hoje);
      if (a && a.quartos >= radar.filtros.quartosMinimo && cidadeOk(a.cidade)) mapa.set(a.id, a); else est.descartados++;
    }
    from += PAGE;
    await espera(PAUSA_MS);
  }
  console.log(`  ${cidade.nome} R$ ${f[0]} a ${f[1]}: ${total} na API, mantidos até aqui ${mapa.size}`);
}

export async function coleta(cfg) {
  const radar = carregaConfig();
  const faixas = faixasAte(radar.filtros.tetoTotal);
  mkdirSync(join(RAIZ, 'coleta'), { recursive: true });
  const est = { hoje: new Date().toISOString().slice(0, 10), lidos: 0, descartados: 0 };
  const mapa = new Map();
  let bloqueado = null;
  console.log(`[${cfg.id}] glue-api ${cfg.api}, ${radar.filtros.quartosMinimo}+ quartos, ${radar.cidades.map((c) => `${c.nome} (${c.uf})`).join(' e ')}, por faixa de preço`);
  try {
    for (const cidade of radar.cidades) for (const f of faixas) await faixa(cfg, radar, cidade, f, mapa, est);
  } catch (e) {
    bloqueado = e.message;
    console.log(`[${cfg.id}] ${e.message}; grava o que já veio`);
  }
  const { lidos, descartados } = est;
  const anuncios = [...mapa.values()];
  const saida = { fonte: cfg.id, coletadoEm: new Date().toISOString(), anuncios };
  if (bloqueado) { saida.parcial = true; saida.aviso = bloqueado; }
  writeFileSync(join(RAIZ, 'coleta', `${cfg.id}.json`), JSON.stringify(saida, limpa, 1));
  const c = (f) => anuncios.filter(f).length;
  console.log(`[${cfg.id}] ${anuncios.length} anúncios gravados em coleta/${cfg.id}.json (lidos ${lidos}, fora do escopo ${descartados})` +
    ` | com rua ${c((a) => a.rua)} | com coordenada ${c((a) => a.lat != null)} | com área ${c((a) => a.area)} | com aluguel ${c((a) => a.aluguel)} | com garantia ${c((a) => a.garantias)}` +
    (bloqueado ? ` | INCOMPLETO: ${bloqueado}` : ''));
  if (bloqueado) process.exitCode = 1;
}

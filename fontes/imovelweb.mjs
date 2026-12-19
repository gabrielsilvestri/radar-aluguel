// Imovelweb: aluguel nas cidades e com o mínimo de quartos do config.json, pelo dado embutido na página
// (window.__PRELOADED_STATE__, listStore.listPostings: 30 anúncios por página).
// Uso, a partir da raiz do projeto: node fontes/imovelweb.mjs
//
// Transporte: curl. O Cloudflare da frente do site devolve "Just a moment..." (403) ao
// fetch do Node e serve a página ao curl com o mesmo User-Agent. Com menos de uns 2 s
// entre páginas ele também devolve 403 ao curl, então este script espera 2,5 s e manda
// a página anterior como Referer. Ao primeiro 403 o script para e grava o que já veio.
// O site para de responder (403) por volta da 5ª página de uma busca: o script grava o que veio
// e marca "parcial": true. O Wimóveis é a mesma base e o mesmo inventário, por isso não tem script próprio.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaConfig, cidadeOk } from './_lib.mjs';

const execFileP = promisify(execFile);
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://www.imovelweb.com.br';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CURL = process.platform === 'win32' ? 'curl.exe' : 'curl';
const PAUSA_MS = 2500;

// Lista de buscas: tipo, cidade (<cidade-sem-acento>-<uf>), filtro de quartos.
// Filtros do site: "1-quarto", "2-quartos", "3-quartos" e "mais-de-4-quartos" (4 ou mais).
// Do mínimo do config.json até o 3, mais o "mais de 4"; o corte exato é feito em cada anúncio.
function montaBuscas(radar) {
  const min = radar.filtros.quartosMinimo;
  const filtros = [];
  for (let n = Math.max(1, min); n <= 3; n++) filtros.push(n === 1 ? '1-quarto' : `${n}-quartos`);
  filtros.push('mais-de-4-quartos');
  const buscas = [];
  for (const c of radar.cidades) {
    const cidade = `${c.slug}-${c.ufMin}`;
    for (const tipo of ['apartamentos', 'casas']) for (const f of filtros) buscas.push(`${tipo}-aluguel-${cidade}-${f}`);
    buscas.push(`apartamentos-cobertura-aluguel-${cidade}`); // cobertura não tem filtro de quartos; o corte é local
  }
  return buscas;
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const semTravessao = (s) => (s == null ? s : String(s).replace(/[\u2013\u2014]/g, ','));
const limpa = (k, v) => (typeof v === 'string' ? v.replace(/[\u2013\u2014]/g, ',') : v);

async function baixa(url, referer) {
  const { stdout } = await execFileP(CURL, ['-s', '-L', '-m', '60', '-A', UA, '-H', 'Accept-Language: pt-BR,pt;q=0.9',
    '-H', 'Accept: text/html,application/xhtml+xml,*/*;q=0.8', '-H', `Referer: ${referer}`, '-w', '\n%{http_code}', url],
  { maxBuffer: 64 * 1024 * 1024 });
  const i = stdout.lastIndexOf('\n');
  return { status: Number(stdout.slice(i + 1)), html: stdout.slice(0, i) };
}

// Pega o objeto da atribuição `window.__PRELOADED_STATE__ = {...}` contando chaves.
function estado(html) {
  const k0 = 'window.__PRELOADED_STATE__ = ';
  const i = html.indexOf(k0);
  if (i < 0) return null;
  let d = 0, k = i + k0.length, str = false, esc = false;
  const ini = k;
  for (; k < html.length; k++) {
    const c = html[k];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true; else if (c === '{') d++; else if (c === '}') { d--; if (d === 0) { k++; break; } }
  }
  return JSON.parse(html.slice(ini, k));
}

function feat(p, id) {
  const f = Object.values(p.mainFeatures ?? {}).find((x) => x.featureId === id);
  return f && f.value !== '' && f.value != null ? Number(String(f.value).replace(',', '.')) : null;
}

// "Av. Amazonas 839 - São Geraldo Cidade - Uf Brasil", "Rua Anita garibaldi, 2120", "Quintino Bocaiúva 159"
function endereco(nome) {
  if (!nome) return { rua: null, numero: null };
  const base = nome.split(' - ')[0].trim();
  const m = base.match(/^(.*?)[,\s]+(\d+[A-Za-z]?)$/);
  return m ? { rua: m[1].trim(), numero: m[2] } : { rua: base || null, numero: null };
}

function monta(p, hoje) {
  const loc = p.postingLocation ?? {};
  const zona = loc.location ?? {};
  const cidade = zona.label === 'CIUDAD' ? zona.name : zona.parent?.name ?? null;
  const { rua, numero } = endereco(loc.address?.name);
  const geo = loc.postingGeolocation?.geolocation;
  const nome = p.realEstateType?.name ?? '';
  const textoTitulo = `${p.title ?? ''} ${p.generatedTitle ?? ''} ${p.url ?? ''}`.toLowerCase();
  const desc = semTravessao(p.descriptionNormalized ?? null);
  let tipo = nome.startsWith('Casa') ? 'casa' : nome.startsWith('Apartamento') ? 'apto' : null;
  if (!tipo) return null;
  if (tipo === 'apto' && /cobertura/.test(textoTitulo)) tipo = 'cobertura';
  const areaUtil = feat(p, 'CFT101'), areaTotal = feat(p, 'CFT100');
  const preco = p.priceOperationTypes?.find((o) => o.operationType?.name === 'Aluguel')?.prices?.[0]?.amount ?? null;
  const fotos = (p.visiblePictures?.pictures ?? []).slice(0, 6).map((f) => (f.url730x532 ?? f.url360x266 ?? '').split('?')[0]).filter(Boolean);
  const emCondominio = tipo === 'casa' && /condom[ií]nio fechado|em condom[ií]nio|casa de condom[ií]nio/i.test(`${p.title} ${desc}`);
  return {
    id: `imovelweb-${p.postingId}`,
    fonte: 'imovelweb',
    url: `${BASE}${p.url}`,
    titulo: semTravessao(p.title ?? p.generatedTitle ?? null),
    tipo,
    tipoOriginal: nome,
    cidade,
    bairro: zona.label === 'ZONA' ? zona.name : null,
    rua,
    numero,
    andar: null,
    area: areaUtil ?? areaTotal,
    areaAmbigua: areaUtil == null && areaTotal != null,
    areaTotal,
    quartos: feat(p, 'CFT2'),
    banheiros: feat(p, 'CFT3'),
    suites: feat(p, 'CFT4'),
    vaga: feat(p, 'CFT7'),
    mobiliado: /mobiliad/i.test(`${p.title} ${desc}`) && !/sem mobília|não mobiliad|semi.?mobiliad/i.test(desc ?? '') ? true : null,
    aceitaPet: null,
    aluguel: preco != null ? Number(preco) : null,
    condominio: p.expenses?.amount ?? null,
    iptu: p.iptu ?? null,
    garantias: null,
    descricao: desc,
    caracteristicas: [...(p.highlightedFeatures ?? []), ...(p.flagsFeatures ?? [])].map((x) => semTravessao(typeof x === 'string' ? x : x?.label ?? x?.name ?? '')).filter(Boolean),
    fotos,
    fotoCapa: fotos[0] ?? null,
    lat: geo?.latitude ?? null,
    lng: geo?.longitude ?? null,
    precisaoEndereco: loc.address?.visibility ?? null,
    publicadoEm: null,
    atualizadoEm: p.modified_date ?? null,
    anunciante: p.publisher?.name ?? null,
    casaEmCondominioNoTexto: emCondominio,
    coleta: hoje,
  };
}

async function main() {
  const radar = carregaConfig();
  const minQuartos = radar.filtros.quartosMinimo;
  const BUSCAS = montaBuscas(radar);
  mkdirSync(join(RAIZ, 'coleta'), { recursive: true });
  const hoje = new Date().toISOString().slice(0, 10);
  const mapa = new Map();
  let bloqueado = null, lidos = 0, fora = 0, referer = `${BASE}/`;
  console.log(`[imovelweb] ${BUSCAS.length} buscas, 30 anúncios por página, pausa de ${PAUSA_MS} ms`);
  externo: for (const busca of BUSCAS) {
    let pagina = 1, total = Infinity;
    while ((pagina - 1) * 30 < total) {
      const url = `${BASE}/${busca}${pagina > 1 ? `-pagina-${pagina}` : ''}.html`;
      const r = await baixa(url, referer);
      if (r.status !== 200) { bloqueado = `HTTP ${r.status} em ${url}: ${r.html.replace(/\s+/g, ' ').slice(0, 120)}`; break externo; }
      const st = estado(r.html);
      const L = st?.listStore;
      if (!L?.listPostings?.length) { if (pagina === 1) console.log(`  ${busca}: sem resultados`); break; }
      total = L.paging?.total ?? 0;
      for (const p of L.listPostings) {
        lidos++;
        const a = monta(p, hoje);
        if (a && a.quartos >= minQuartos && cidadeOk(a.cidade)) mapa.set(a.id, a); else fora++;
      }
      referer = url;
      pagina++;
      await espera(PAUSA_MS);
    }
    console.log(`  ${busca}: ${total === Infinity ? 0 : total} na busca, mantidos até aqui ${mapa.size}`);
  }
  if (bloqueado) console.log(`[imovelweb] ${bloqueado}; grava o que já veio`);
  const anuncios = [...mapa.values()];
  const saida = { fonte: 'imovelweb', coletadoEm: new Date().toISOString(), anuncios };
  if (bloqueado) { saida.parcial = true; saida.aviso = bloqueado; }
  writeFileSync(join(RAIZ, 'coleta', 'imovelweb.json'), JSON.stringify(saida, limpa, 1));
  const c = (f) => anuncios.filter(f).length;
  console.log(`[imovelweb] ${anuncios.length} anúncios gravados em coleta/imovelweb.json (lidos ${lidos}, fora do escopo ${fora})` +
    ` | com rua ${c((a) => a.rua)} | com coordenada ${c((a) => a.lat != null)} | com área ${c((a) => a.area)} | com aluguel ${c((a) => a.aluguel)} | com descrição ${c((a) => a.descricao)}` +
    (bloqueado ? ' | INCOMPLETO (bloqueio)' : ''));
  if (bloqueado) process.exitCode = 1;
}

main().catch((e) => { console.error('[imovelweb] erro:', e.message); process.exit(1); });

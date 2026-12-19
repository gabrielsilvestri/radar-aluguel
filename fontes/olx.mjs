// OLX: aluguel nas cidades e com o mínimo de quartos do config.json, lido do HTML da listagem
// (cards olx-adcard, 50 por página). Uso, a partir da raiz: node fontes/olx.mjs
//
// O que o card dá: título, link, área, quartos, banheiros, vagas, aluguel, IPTU, condomínio,
// "Cidade, Bairro", data do anúncio, foto de capa. Não dá rua, coordenada, descrição nem garantia
// (isso só na página de cada anúncio, que este script não abre).
//
// Transporte: curl. O Cloudflare devolve "Attention Required" (403) ao fetch do Node e serve a
// página ao curl com o mesmo User-Agent. Pausa de 3 s entre páginas, página anterior como Referer.
// Ao primeiro 403 o script para e grava o que já veio, marcado com "parcial": true.
// Anúncio sem quartos, sem área ou com preço de aluguel absurdo (título genérico "Aluguel", 1 m2)
// é lixo comum na OLX: o script mantém e deixa o corte para o radar, mas marca `suspeito: true`.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaConfig, cidadeOk, semAcento } from './_lib.mjs';

const execFileP = promisify(execFile);
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CURL = process.platform === 'win32' ? 'curl.exe' : 'curl';
const PAUSA_MS = 3000;
const POR_PAGINA = 50;

const TIPOS = [['apartamentos', 'apto'], ['casas', 'casa']];
// Filtro ros do site: 1, 2, 3 e 4 (4 é "4 ou mais"). Do mínimo do config.json até o 4; o corte exato é local.
const quartosRos = (min) => { const l = []; for (let n = Math.min(Math.max(1, min), 4); n <= 4; n++) l.push(n); return l; };
// A URL da cidade é estado-<uf>/<cidade-sem-acento>, sem slug de região (testada em PR, SC, SP, MG e RJ).
// Cidade que a OLX não conhece cai numa página mais ampla (o título deixa de citar a cidade): isso é detectado e avisado.
const MESES = { jan: 0, fev: 1, mar: 2, abr: 3, mai: 4, jun: 5, jul: 6, ago: 7, set: 8, out: 9, nov: 10, dez: 11 };

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const semTravessao = (s) => (s == null ? s : String(s).replace(/[\u2013\u2014]/g, ','));
const limpa = (k, v) => (typeof v === 'string' ? v.replace(/[\u2013\u2014]/g, ',') : v);
const decodifica = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const dinheiro = (s) => { const m = String(s ?? '').match(/R\$\s*([\d.]+)/); return m ? Number(m[1].replace(/\./g, '')) : null; };

async function baixa(url, referer) {
  const { stdout } = await execFileP(CURL, ['-s', '-L', '-m', '60', '-A', UA, '-H', 'Accept-Language: pt-BR,pt;q=0.9',
    '-H', 'Accept: text/html,application/xhtml+xml,*/*;q=0.8', '-H', `Referer: ${referer}`, '-w', '\n%{http_code}', url],
  { maxBuffer: 64 * 1024 * 1024 });
  const i = stdout.lastIndexOf('\n');
  return { status: Number(stdout.slice(i + 1)), html: stdout.slice(0, i) };
}

// "Hoje, 18:06", "Ontem, 10:20", "17 de dez, 09:30"
function data(txt, agora) {
  const m = String(txt ?? '').match(/^(Hoje|Ontem|(\d{1,2}) de (\w{3})[a-z]*),?\s*(\d{1,2}):(\d{2})/i);
  if (!m) return null;
  const d = new Date(agora);
  if (/^hoje/i.test(m[1])) { /* hoje */ } else if (/^ontem/i.test(m[1])) d.setDate(d.getDate() - 1);
  else { d.setMonth(MESES[m[3].toLowerCase()] ?? d.getMonth(), Number(m[2])); if (d > agora) d.setFullYear(d.getFullYear() - 1); }
  d.setHours(Number(m[4]), Number(m[5]), 0, 0);
  return d.toISOString();
}

function cards(html, cidade, tipo, agora, hoje) {
  const out = [];
  for (const sec of html.split('<section').slice(1)) {
    if (!sec.includes('olx-adcard__link')) continue;
    const link = sec.match(/data-testid="adcard-link"[^>]*title="([^"]*)"[^>]*href="([^"]+)"/) ?? sec.match(/href="(https:\/\/[a-z]+\.olx\.com\.br\/[^"]+)"/);
    const href = (link && (link[2] ?? link[1])) ?? null;
    const idm = href && href.match(/-(\d{8,12})(?:\?|$)/);
    if (!idm) continue;
    const titulo = decodifica(link[2] ? link[1] : (sec.match(/olx-adcard__title[^>]*>([^<]*)</) ?? [])[1] ?? '');
    const det = [...sec.matchAll(/olx-adcard__detail" aria-label="([^"]*)"/g)].map((m) => decodifica(m[1]));
    const quartos = det.map((d) => d.match(/^(\d+)\+?\s*Quartos?/i)).find(Boolean);
    const banh = det.map((d) => d.match(/^(\d+)\+?\s*Banheiros?/i)).find(Boolean);
    const vagas = det.map((d) => d.match(/^(\d+)\+?\s*Vagas?/i)).find(Boolean);
    const area = det.map((d) => d.match(/^([\d.,]+)\s*m²/)).find(Boolean);
    const preco = dinheiro((sec.match(/olx-adcard__price[^>]*>([^<]*)</) ?? [])[1]);
    const infos = [...sec.matchAll(/olx-adcard__price-info">([^<]*)</g)].map((m) => decodifica(m[1]));
    const iptu = dinheiro(infos.find((x) => /IPTU/i.test(x)));
    const cond = dinheiro(infos.find((x) => /Condom/i.test(x)));
    const locBruto = (sec.match(/olx-adcard__location"[^>]*>([\s\S]*?)<\/p>/) ?? [])[1] ?? '';
    const loc = decodifica(locBruto.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '')).trim();
    const [cid, ...resto] = loc.split(',').map((s) => s.trim());
    const dataTxt = decodifica((sec.match(/olx-adcard__date[^>]*>([^<]*)</) ?? [])[1] ?? '');
    const foto = (sec.match(/<source srcSet="(https:\/\/img\.olx\.com\.br\/[^"]+\.jpg)"/) ?? sec.match(/srcSet="(https:\/\/img\.olx\.com\.br\/[^" ]+)"/) ?? [])[1] ?? null;
    const areaNum = area ? Number(area[1].replace(/\./g, '').replace(',', '.')) : null;
    const a = {
      id: `olx-${idm[1]}`,
      fonte: 'olx',
      url: href.split('?')[0],
      titulo: semTravessao(titulo),
      tipo: /cobertura/i.test(titulo) ? 'cobertura' : /condom[ií]nio/i.test(titulo) && tipo === 'casa' ? 'casa-condominio' : tipo,
      tipoOriginal: tipo === 'apto' ? 'apartamentos' : 'casas',
      cidade: cid || cidade,
      bairro: resto.join(', ') || null,
      rua: null,
      numero: null,
      andar: null,
      area: areaNum,
      areaAmbigua: false,
      quartos: quartos ? Number(quartos[1]) : null,
      banheiros: banh ? Number(banh[1]) : null,
      vaga: vagas ? Number(vagas[1]) : null,
      mobiliado: /mobiliad/i.test(titulo) && !/n[ãa]o mobiliad|sem mob/i.test(titulo) ? true : null,
      aceitaPet: null,
      aluguel: preco,
      condominio: cond,
      iptu,
      garantias: null,
      descricao: null,
      caracteristicas: det,
      fotos: foto ? [foto] : [],
      fotoCapa: foto,
      lat: null,
      lng: null,
      publicadoEm: data(dataTxt, agora),
      dataNoCard: dataTxt || null,
      anunciante: null,
      suspeito: !(areaNum >= 20 && quartos),
      coleta: hoje,
    };
    out.push(a);
  }
  return out;
}

async function main() {
  const radar = carregaConfig();
  const minQuartos = radar.filtros.quartosMinimo;
  const CIDADES = radar.cidades.map((c) => [c.slug, c.nome, c.ufMin]);
  const QUARTOS = quartosRos(minQuartos);
  mkdirSync(join(RAIZ, 'coleta'), { recursive: true });
  const agora = new Date();
  const hoje = agora.toISOString().slice(0, 10);
  const mapa = new Map();
  let bloqueado = null, lidos = 0, semQuartos = 0, abaixoDoMinimo = 0, outraCidade = 0, referer = 'https://www.olx.com.br/';
  console.log(`[olx] ${CIDADES.length * TIPOS.length * QUARTOS.length} buscas, 50 anúncios por página, pausa de ${PAUSA_MS} ms`);
  externo: for (const [slug, nomeCidade, uf] of CIDADES) for (const [tipoPath, tipo] of TIPOS) for (const q of QUARTOS) {
    let pg = 1, total = Infinity;
    while ((pg - 1) * POR_PAGINA < total && pg <= 100) {
      const url = `https://www.olx.com.br/imoveis/aluguel/${tipoPath}/estado-${uf}/${slug}?ros=${q}${pg > 1 ? `&o=${pg}` : ''}`;
      const r = await baixa(url, referer);
      if (r.status !== 200) { bloqueado = `HTTP ${r.status} em ${url}: ${r.html.replace(/\s+/g, ' ').slice(0, 100)}`; break externo; }
      const t = (r.html.match(/"totalOfAds":(\d+)/) ?? [])[1];
      if (pg === 1) {
        const titulo = semAcento((r.html.match(/<title>([^<]*)</) ?? [])[1] ?? '');
        if (!titulo.includes(semAcento(nomeCidade))) { console.log(`  ${slug}: a OLX não reconheceu a cidade (título "${titulo}"), pulando ${url}`); break; }
        total = t ? Number(t) : 0;
      }
      const lista = cards(r.html, nomeCidade, tipo, agora, hoje);
      if (!lista.length) break;
      for (const a of lista) {
        lidos++;
        if (a.quartos == null) semQuartos++;
        else if (a.quartos < minQuartos) abaixoDoMinimo++;
        else if (!cidadeOk(a.cidade)) outraCidade++;
        else mapa.set(a.id, a);
      }
      referer = url;
      pg++;
      await espera(PAUSA_MS);
    }
    console.log(`  ${slug} ${tipoPath} ros=${q}: ${total === Infinity ? 0 : total} na busca, mantidos até aqui ${mapa.size}`);
  }
  if (bloqueado) console.log(`[olx] ${bloqueado}; grava o que já veio`);
  const anuncios = [...mapa.values()];
  const saida = { fonte: 'olx', coletadoEm: new Date().toISOString(), anuncios };
  if (bloqueado) { saida.parcial = true; saida.aviso = bloqueado; }
  writeFileSync(join(RAIZ, 'coleta', 'olx.json'), JSON.stringify(saida, limpa, 1));
  const c = (f) => anuncios.filter(f).length;
  console.log(`[olx] ${anuncios.length} anúncios gravados em coleta/olx.json (cards lidos ${lidos}, sem quartos no card ${semQuartos}, abaixo de ${minQuartos} quartos ${abaixoDoMinimo}, de outras cidades ${outraCidade}, repetidos entre buscas ${lidos - semQuartos - abaixoDoMinimo - outraCidade - anuncios.length})` +
    ` | com área ${c((a) => a.area)} | com aluguel ${c((a) => a.aluguel)} | com bairro ${c((a) => a.bairro)} | suspeitos ${c((a) => a.suspeito)} | com rua 0 | com coordenada 0` +
    (bloqueado ? ' | INCOMPLETO (bloqueio)' : ''));
  if (bloqueado) process.exitCode = 1;
}

main().catch((e) => { console.error('[olx] erro:', e.message); process.exit(1); });

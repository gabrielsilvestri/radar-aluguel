// Funções comuns dos coletores de imobiliárias (Node 18+, sem dependência externa).
//
// CONTRATO DE UMA FONTE (leia antes de escrever uma fonte nova, por exemplo de uma imobiliária local)
//
// Uma fonte é um script `fontes/<id>.mjs`, rodado da raiz do projeto com `node fontes/<id>.mjs`.
// Ela lê o `config.json` da raiz (use `carregaConfig()`: `cidades`, `filtros.quartosMinimo`,
// `filtros.tetoTotal`), busca os anúncios de aluguel e grava `coleta/<id>.json` por `grava()`:
//   { fonte, coletadoEm, [parcial: true, aviso], anuncios: [ ... ] }
// Se o site bloquear no meio (HTTP 403 ou 429), grave o que já veio com `parcial: true` e o
// motivo em `aviso`, em vez de esconder o erro. O `processar.mjs` lê esse arquivo e deduplica
// entre fontes, então os campos abaixo precisam ter exatamente estes nomes e tipos.
// Campo que a fonte não informa vai como null (nunca 0, nunca string vazia).
//
//   id           string, único: "<fonte>-<id do portal>" (ex.: "olx-1234567890")
//   fonte        string, o <id> da fonte (igual ao nome do arquivo)
//   url          string, link do anúncio no portal
//   titulo       string, título do anúncio
//   tipo         "apto" | "cobertura" | "casa" | "casa-condominio" (use tipoNorm(); comercial e terreno ficam fora)
//   bairro       string ou null
//   cidade       string ou null (só o nome da cidade, sem UF)
//   rua          string ou null (sem o número)
//   numero       string ou null
//   area         número em m2 (área útil quando existe, senão a total) ou null
//   areaAmbigua  boolean, true quando `area` é a total por falta da útil
//   quartos      número inteiro ou null
//   vaga         número de vagas de garagem ou null
//   aluguel      número em reais por mês ou null
//   condominio   número em reais por mês ou null
//   iptu         número em reais por MÊS (portal que publica o IPTU anual: divida por 12) ou null
//   garantias    lista de "seguro-fianca" | "fianca-digital" | "sem-garantia" | "caucao" | "fiador" | "titulo", ou null se a fonte não disse
//   mobiliado    true | false | null
//   aceitaPet    true | false | null
//   descricao    texto do anúncio ou null
//   caracteristicas  lista de strings (comodidades), pode ser []
//   fotos        lista de até 6 URLs de foto; fotoCapa é a principal
//   lat, lng     coordenadas em graus decimais ou null
//   publicadoEm  data ISO do anúncio ou null
//   coleta       "AAAA-MM-DD" do dia da coleta
//   (QuintoAndar) totalQuintoAndar: custo total que o portal calcula (aluguel + condomínio + IPTU)
// Campos extras são bem-vindos (tipoOriginal, anunciante, suspeito...), o processar.mjs ignora o que não conhece.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ESPERA_MS = 500;
let ultimo = 0;

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function respeitaIntervalo() {
  const falta = ultimo + ESPERA_MS - Date.now();
  if (falta > 0) await dormir(falta);
  ultimo = Date.now();
}

// Busca com intervalo de 500 ms entre requests e até 3 tentativas.
export async function pega(url, { metodo = 'GET', corpo, cabecalhos = {}, json = false, tentativas = 3 } = {}) {
  let erro;
  for (let t = 1; t <= tentativas; t++) {
    await respeitaIntervalo();
    try {
      const r = await fetch(url, {
        method: metodo,
        body: corpo,
        redirect: 'follow',
        headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: json ? 'application/json' : 'text/html,*/*', ...cabecalhos },
      });
      if (r.status === 404) return { status: 404, texto: '' };
      if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
      const buf = new Uint8Array(await r.arrayBuffer());
      let texto = new TextDecoder('utf-8').decode(buf);
      if (texto.includes('\uFFFD')) texto = new TextDecoder('windows-1252').decode(buf);
      return { status: r.status, texto, json: json ? JSON.parse(texto) : undefined };
    } catch (e) {
      erro = e;
      await dormir(1500 * t);
    }
  }
  throw erro;
}

export const hoje = () => new Date().toISOString().slice(0, 10);

// Troca travessão (en e em) por vírgula e limpa espaços.
export function limpa(t) {
  if (t == null) return null;
  const s = String(t)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&ccedil;/g, 'ç').replace(/&Ccedil;/g, 'Ç')
    .replace(/&atilde;/g, 'ã').replace(/&otilde;/g, 'õ').replace(/&aacute;/g, 'á').replace(/&eacute;/g, 'é')
    .replace(/&iacute;/g, 'í').replace(/&oacute;/g, 'ó').replace(/&uacute;/g, 'ú').replace(/&acirc;/g, 'â')
    .replace(/&ecirc;/g, 'ê').replace(/&ocirc;/g, 'ô').replace(/&agrave;/g, 'à')
    .replace(/&Aacute;/g, 'Á').replace(/&Eacute;/g, 'É').replace(/&Iacute;/g, 'Í').replace(/&Oacute;/g, 'Ó').replace(/&Uacute;/g, 'Ú')
    .replace(/&Atilde;/g, 'Ã').replace(/&Otilde;/g, 'Õ').replace(/&Acirc;/g, 'Â').replace(/&Ecirc;/g, 'Ê')
    .replace(/&ordm;/g, 'º').replace(/&sup2;/g, '²')
    .replace(/\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
  return s || null;
}

// "R$ 1.427,50" ou "R$ 1.427" ou 1427 -> número; vazio -> null.
export function dinheiro(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v || null;
  const m = String(v).replace(/\u00a0/g, ' ').match(/(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
  return n > 0 ? n : null;
}

// "148", "148,50", "148.5 m²" -> número.
export function numero(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).replace(/\u00a0/g, ' ');
  const m = s.match(/(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  let x = m[1];
  if (/,/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  return parseFloat(x);
}

// Normaliza o tipo para apto | cobertura | casa | casa-condominio, ou null se não for residencial.
export function tipoNorm(t) {
  const s = (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/comercial|sala|loja|deposito|galpao|pavilhao|terreno|predio|box|garagem|conjunto|consultorio|rural|sitio/.test(s)) return null;
  if (/cobertura|penthouse/.test(s)) return 'cobertura';
  if (/casa.*condominio|condominio.*casa/.test(s)) return 'casa-condominio';
  if (/casa|sobrado|residencia/.test(s)) return 'casa';
  if (/apart|apto|flat|loft|studio|kitnet|\bjk\b|duplex|triplex|garden|unik/.test(s)) return 'apto';
  return null;
}

// Garantias aceitas, lidas do texto do anúncio. Lista vazia vira null (a fonte não disse).
export function garantiasDoTexto(texto) {
  const t = (texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const g = new Set();
  if (/seguro[ -]?fianca/.test(t)) g.add('seguro-fianca');
  if (/fianca digital|credpago|\bloft\b.*fianca|fiança online|fianca online|garantidor/.test(t)) g.add('fianca-digital');
  if (/sem garantia|dispensa garantia|sem fiador/.test(t)) g.add('sem-garantia');
  if (/caucao|deposito caucao/.test(t)) g.add('caucao');
  if (/\bfiador\b/.test(t) && !/sem fiador/.test(t)) g.add('fiador');
  if (/titulo de capitalizacao|capitalizacao/.test(t)) g.add('titulo');
  return g.size ? [...g] : null;
}

export function andarDoTexto(texto) {
  const m = (texto || '').match(/(\d{1,2})\s*[ºo°]?\s*andar/i);
  return m ? parseInt(m[1], 10) : null;
}

export function mobiliadoDe(lista, texto) {
  let t = ((lista || []).join(' ') + ' ' + (texto || '')).toLowerCase();
  const semi = /semi[- ]?mobiliad/.test(t);
  t = t.replace(/semi[- ]?mobiliad[oa]?/g, ' ').replace(/(n[aã]o|sem)\s+(\w+\s+)?mobili[aá]?d?[oa]?/g, ' ');
  if (/mobiliad[oa]/.test(t)) return true;
  return semi ? false : null;
}

export function petDe(lista, texto) {
  const t = ((lista || []).join(' ') + ' ' + (texto || '')).toLowerCase();
  if (/n[aã]o (aceita|permite)[^.]{0,20}(pet|animal|animais)|proibido animais/.test(t)) return false;
  if (/aceita pet|aceita animais|pet friendly|permite animais|\bpet\b/.test(t)) return true;
  return null;
}

export function anuncioBase() {
  return {
    id: null, fonte: null, url: null, titulo: null, tipo: null, bairro: null, cidade: null, rua: null, numero: null, andar: null,
    area: null, areaAmbigua: false, quartos: null, vaga: null, mobiliado: null, aceitaPet: null,
    aluguel: null, condominio: null, iptu: null, garantias: null, descricao: null, caracteristicas: [],
    fotoCapa: null, fotos: [], lat: null, lng: null, publicadoEm: null, coleta: hoje(),
  };
}

export function finaliza(a) {
  a.fotos = (a.fotos || []).filter(Boolean).slice(0, 6);
  a.fotoCapa = a.fotoCapa || a.fotos[0] || null;
  a.caracteristicas = [...new Set((a.caracteristicas || []).map(limpa).filter(Boolean))];
  a.titulo = limpa(a.titulo);
  a.descricao = limpa(a.descricao);
  if (a.garantias == null) a.garantias = garantiasDoTexto(a.descricao);
  if (a.andar == null) a.andar = andarDoTexto(a.descricao);
  if (a.mobiliado == null) a.mobiliado = mobiliadoDe(a.caracteristicas, a.descricao);
  if (a.aceitaPet == null) a.aceitaPet = petDe(a.caracteristicas, a.descricao);
  return a;
}

export function grava(fonte, anuncios, extra = {}) {
  const vistos = new Map();
  for (const a of anuncios) vistos.set(a.id, a);
  const lista = [...vistos.values()];
  const dir = resolve(RAIZ, 'coleta');
  mkdirSync(dir, { recursive: true });
  const saida = { fonte, coletadoEm: new Date().toISOString(), ...extra, anuncios: lista };
  writeFileSync(resolve(dir, `${fonte}.json`), JSON.stringify(saida, null, 2), 'utf8');
  const pct = (f) => (lista.length ? Math.round((100 * lista.filter(f).length) / lista.length) : 0);
  console.log(
    `[${fonte}] ${lista.length} anúncios gravados em coleta/${fonte}.json ` +
      `(aluguel ${pct((a) => a.aluguel)}%, quartos ${pct((a) => a.quartos)}%, area ${pct((a) => a.area)}%, bairro ${pct((a) => a.bairro)}%, ` +
      `rua ${pct((a) => a.rua)}%, coordenada ${pct((a) => a.lat != null)}%, condominio ${pct((a) => a.condominio)}%, garantias ${pct((a) => a.garantias)}%)`,
  );
  return lista;
}

// Regex útil para ler JSON-LD e blocos de script.
export function jsonLd(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { out.push(JSON.parse(m[1])); } catch { /* ignora bloco quebrado */ }
  }
  return out;
}

export const semAcento = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// "São José dos Pinhais" -> "sao-jose-dos-pinhais" (slug de cidade usado nas URLs dos portais).
export const slugCidade = (nome) => semAcento(nome).replace(/ /g, '-');

let _cfg = null;

// Lê o config.json da raiz do projeto. Sem ele, avisa em português e encerra.
export function carregaConfig() {
  if (_cfg) return _cfg;
  const arq = resolve(RAIZ, 'config.json');
  if (!existsSync(arq)) {
    console.error('falta config.json: rode /configurar no Claude Code (ou copie config.exemplo.json)');
    process.exit(1);
  }
  let c;
  try { c = JSON.parse(readFileSync(arq, 'utf8')); } catch (e) {
    console.error(`config.json inválido (${e.message}): rode /configurar no Claude Code (ou copie config.exemplo.json)`);
    process.exit(1);
  }
  if (!Array.isArray(c.cidades) || !c.cidades.length || c.cidades.some((x) => !x?.nome || !x?.uf || !x?.estado)) {
    console.error('config.json sem "cidades" válidas (cada uma com nome, uf e estado): rode /configurar no Claude Code (ou copie config.exemplo.json)');
    process.exit(1);
  }
  const q = Number(c.filtros?.quartosMinimo);
  c.filtros = { ...c.filtros, quartosMinimo: Number.isFinite(q) && q >= 1 ? Math.floor(q) : 1 };
  const t = Number(c.filtros.tetoTotal);
  c.filtros.tetoTotal = Number.isFinite(t) && t > 0 ? t : null;
  // Cada cidade ganha o slug (sem acento, minúsculo, hífen) e a UF em minúsculo.
  c.cidades = c.cidades.map((x) => ({ ...x, slug: slugCidade(x.nome), ufMin: String(x.uf).toLowerCase() }));
  _cfg = c;
  return c;
}

// Cidade do anúncio é uma das cidades do config.json (sem diferenciar acento nem maiúscula).
export const cidadeOk = (c) => {
  const k = semAcento(c);
  return !!k && carregaConfig().cidades.some((x) => semAcento(x.nome) === k);
};

// Anúncio que vale a busca do detalhe: está numa das cidades do config.json.
// (O parâmetro bairro fica na assinatura por compatibilidade; o filtro de bairro é do processar.mjs.)
export function noAlvo(cidade, _bairro) {
  return cidadeOk(cidade);
}

// Separa "Rua Dona Leonor, 194" em { rua, numero }.
export function ruaNumero(s) {
  const t = limpa(s);
  if (!t) return { rua: null, numero: null };
  const m = t.match(/^(.*?)[,\s]+(?:n[ºo°.]?\s*)?(\d+[A-Za-z]?)(?:\s*[,\-].*)?$/);
  if (m && m[1]) return { rua: m[1].trim(), numero: m[2] };
  return { rua: t, numero: null };
}

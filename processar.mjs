// processar.mjs
// Pega tudo que as fontes gravaram em coleta/*.json, funde o mesmo imóvel anunciado em
// várias fontes, calcula o custo total do mês, a mediana do m2 por bairro, aplica os cortes
// do config.json, dá o selo de achado e a pontuação de bônus, e grava processado.json e
// estado.json.
//
// Rodar:  node processar.mjs   (depois das fontes; antes de barulho.mjs)

import fs from "node:fs";
import { arq, ler, gravar, config, semAcento, distKm } from "./lib/comum.mjs";

const cfg = config();
const F = cfg.filtros;
const agora = new Date().toISOString();

const mediana = (v) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const apelidos = Object.fromEntries(Object.entries(cfg.bairros.apelidos || {}).map(([k, v]) => [semAcento(k), semAcento(v)]));
const bairroChave = (a) => {
  const b = semAcento(a.bairro);
  return apelidos[b] || b;
};

// 1. carrega todas as fontes
const fontesLidas = {};
let todos = [];
if (!fs.existsSync(arq("coleta"))) { console.error("pasta coleta/ vazia: rode as fontes antes (node rodada.mjs)"); process.exit(1); }
for (const f of fs.readdirSync(arq("coleta"))) {
  if (!f.endsWith(".json") || f.includes(".cache")) continue;
  try {
    const j = JSON.parse(fs.readFileSync(arq("coleta/" + f), "utf8"));
    const lista = j.anuncios || [];
    fontesLidas[j.fonte || f.replace(".json", "")] = { anuncios: lista.length, coletadoEm: j.coletadoEm || null };
    todos = todos.concat(lista);
  } catch (e) {
    fontesLidas[f.replace(".json", "")] = { erro: e.message };
  }
}

// coordenada chega quebrada de algumas fontes: sem o ponto decimal (-300401884), sem o
// sinal ou como inteiro gigante. Reconstrói e só aceita o que cai dentro da região
// (config.regiao.bbox = [sul, oeste, norte, leste], com folga).
const BB = cfg.regiao?.bbox;
function consertaCoord(v, min, max) {
  if (v == null || v === "") return null;
  let n = Number(v);
  if (Number.isNaN(n)) return null;
  if (Math.abs(n) > 180) {
    const d = String(v).replace(/[^0-9]/g, "");
    const inteiros = Math.abs(min) >= 10 || Math.abs(max) >= 10 ? 2 : 1;
    n = Number(d.slice(0, inteiros) + "." + d.slice(inteiros));
  }
  if (!BB) return n;
  for (const c of [n, -n]) if (c >= min - 0.2 && c <= max + 0.2) return c;
  return null;
}

// 2. normaliza o mínimo
for (const a of todos) {
  a.lat = consertaCoord(a.lat, BB?.[0], BB?.[2]);
  a.lng = consertaCoord(a.lng, BB?.[1], BB?.[3]);
  if (a.lat == null || a.lng == null) a.lat = a.lng = null;
  a.bairroChave = bairroChave(a);
  for (const k of ["aluguel", "condominio", "iptu", "area", "quartos", "vaga"]) {
    if (a[k] != null) a[k] = Number(a[k]);
    if (Number.isNaN(a[k])) a[k] = null;
  }
  // IPTU anual publicado como mensal: acima de 40% do aluguel é anual.
  if (a.iptu != null && a.aluguel && a.iptu > 0.4 * a.aluguel) a.iptu = Math.round(a.iptu / 12);
  // condomínio zerado em apartamento é dado faltando, não condomínio grátis.
  if (a.condominio === 0 && (a.tipo === "apto" || a.tipo === "cobertura")) a.condominio = null;
}
todos = todos.filter((a) => a.aluguel && a.aluguel >= 300 && a.quartos >= F.quartosMinimo);

// 3. funde o mesmo imóvel entre fontes (bairro + área + quartos + aluguel)
const ordemFonte = (f) => {
  const i = (cfg.fontes || []).indexOf(f);
  return i < 0 ? 99 : i;
};
const grupos = new Map();
for (const a of todos) {
  const k = [a.bairroChave, Math.round(a.area || 0), a.quartos, Math.round(a.aluguel)].join("|");
  if (!grupos.has(k)) grupos.set(k, []);
  grupos.get(k).push(a);
}
const fundidos = [];
for (const [chave, g] of grupos) {
  g.sort((x, y) => ordemFonte(x.fonte) - ordemFonte(y.fonte));
  const base = { ...g[0] };
  for (const o of g.slice(1)) {
    for (const k of Object.keys(o)) {
      const vazio = base[k] == null || (Array.isArray(base[k]) && !base[k].length) || base[k] === "";
      if (vazio && o[k] != null) base[k] = o[k];
    }
  }
  const garantias = new Set();
  const textos = [];
  for (const o of g) {
    (o.garantias || []).forEach((x) => garantias.add(x));
    textos.push(o.titulo || "", o.descricao || "", (o.caracteristicas || []).join(" . "));
  }
  base.garantias = [...garantias];
  base.textoBusca = semAcento(textos.join(" . ").replace(/_/g, " "));
  base.chave = chave;
  base.ids = g.map((o) => o.id);
  const vistas = new Set();
  base.fontes = g.filter((o) => !vistas.has(o.fonte) && vistas.add(o.fonte)).map((o) => ({ fonte: o.fonte, url: o.url }));
  fundidos.push(base);
}

// 4. custo total do mês: aluguel + condomínio + IPTU + garantia
function custo(a) {
  const semGarantia = a.garantias.includes("sem-garantia");
  const faltando = [];
  if (a.condominio == null && a.tipo !== "casa") faltando.push("condomínio");
  if (a.iptu == null) faltando.push("IPTU");
  const visivel = a.aluguel + (a.condominio ?? 0) + (a.iptu ?? 0);
  let garantia, garantiaTipo, total;
  if (a.fonte === "quintoandar" && a.totalQuintoAndar) {
    total = Math.round(a.totalQuintoAndar);
    garantia = Math.max(0, total - visivel);
    garantiaTipo = "sem garantia (taxas do QuintoAndar no total)";
  } else if (semGarantia) {
    garantia = 0;
    garantiaTipo = "sem garantia";
    total = visivel;
  } else {
    garantia = Math.round(a.aluguel * (cfg.fianca?.fator ?? 0));
    garantiaTipo = garantia ? "garantia estimada" : "garantia não somada";
    total = visivel + garantia;
  }
  return { aluguel: a.aluguel, condominio: a.condominio, iptu: a.iptu, garantia, garantiaTipo, visivel, total, incompleto: faltando.length > 0, faltando };
}
for (const a of fundidos) a.custo = custo(a);

// 5. mediana do custo total por m2, por bairro (apartamento com condomínio informado)
const porBairro = {};
for (const a of fundidos) {
  if (!(a.tipo === "apto" || a.tipo === "cobertura")) continue;
  if (a.custo.condominio == null || !a.area || a.area < 25 || a.area > 400) continue;
  (porBairro[a.bairroChave] ||= []).push(a.custo.total / a.area);
}
const medianas = {};
for (const [b, v] of Object.entries(porBairro)) medianas[b] = { m2: Math.round(mediana(v) * 10) / 10, amostra: v.length };

// 6. bônus pelo texto do anúncio. O catálogo fica aqui; o config escolhe quais contam
// (bonus.ativos) e acrescenta os da pessoa (bonus.extras, por palavras).
const CATALOGO = {
  moderno: ["moderno ou reformado", /\b(reformad|moderno|contemporane|novo\b|nova\b|recem|alto padrao|planejad)/],
  porcelanato: ["porcelanato", /porcelanato/],
  janela: ["janelas amplas", /(janel(a|as|oes|ao) (ampla|grande)|amplas janelas|grandes janelas|janelao|vista panoramica|vista livre|vista definida)/],
  ar: ["ar condicionado", /(ar condicionado|\bsplit|climatizad)/],
  portaria: ["portaria", /(portaria|porteiro|concierge)/],
  sol: ["sol", /(sol da manha|sol da tarde|sol nascente|sol o dia|orientacao (solar )?(norte|leste)|frente norte|posicao solar|ensolarad|bem iluminad|muito iluminad)/],
  elevador: ["elevador", /elevador/],
  piscina: ["piscina", /piscina/],
  pet: ["aceita pet", /(aceita (pet|animal|cachorro|gato)|pet friendly|permite (pet|animal))/],
  silencio: ["anúncio diz que é silencioso", /(rua silenciosa|rua tranquila|rua calma|silencios)/]
};
const palavrasRe = (lista) => new RegExp("(" + lista.map((p) => semAcento(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")");
const ativos = new Set(cfg.bonus?.ativos || Object.keys(CATALOGO).concat(["garagem", "amplo"]));
const extras = (cfg.bonus?.extras || []).map((e) => [e.id, e.rotulo, palavrasRe(e.palavras)]);
const penalidades = (cfg.bonus?.penalidades || []).map((e) => [e.id, e.rotulo, palavrasRe(e.palavras)]);
function bonus(a) {
  const t = a.textoBusca;
  const lista = [];
  for (const [id, [rotulo, re]] of Object.entries(CATALOGO)) if (ativos.has(id) && re.test(t)) lista.push({ id, rotulo });
  for (const [id, rotulo, re] of extras) if (re.test(t)) lista.push({ id, rotulo });
  if (ativos.has("garagem") && (a.vaga >= 1 || /(garagem|vaga)/.test(t))) lista.push({ id: "garagem", rotulo: a.vaga > 1 ? `${a.vaga} vagas` : "garagem" });
  if (ativos.has("amplo") && a.area >= (cfg.bonus?.areaAmplo ?? 110)) lista.push({ id: "amplo", rotulo: "amplo" });
  const contra = penalidades.filter(([, , re]) => re.test(t)).map(([id, rotulo]) => ({ id, rotulo }));
  return { lista, contra };
}

// 7. cortes
const pref = new Set((cfg.bairros.preferidos || []).map(semAcento));
const talvez = new Set((cfg.bairros.talvez || []).map(semAcento));
const vetados = new Set((cfg.bairros.vetados || []).map(semAcento));
const restricoes = Object.fromEntries(Object.entries(cfg.bairros.restricoes || {}).map(([k, v]) => [semAcento(k), v]));
const cidadeToda = cfg.bairros.modo === "cidade-toda";
const tipos = new Set(F.tipos || ["apto", "cobertura", "casa"]);
const descartes = {};
const corta = (m) => ((descartes[m] = (descartes[m] || 0) + 1), null);

function avaliar(a) {
  const b = a.bairroChave;
  let grupo = pref.has(b) ? "preferido" : talvez.has(b) ? "talvez" : null;
  if (!grupo && cidadeToda && b && !vetados.has(b)) grupo = "outro";
  if (vetados.has(b)) return corta("bairro vetado");
  if (!grupo) return corta("bairro fora da lista");
  const tipoBase = a.tipo === "casa-condominio" ? "casa" : a.tipo; // casa-condominio já está em condomínio
  if (tipoBase && !tipos.has(tipoBase)) return corta(`tipo ${tipoBase} fora do pedido`);
  if (a.area == null && F.areaDesconhecida !== "aceita") return corta("área desconhecida");
  if (a.area != null && a.area < F.areaMinima) return corta(`menos de ${F.areaMinima} m2`);
  if (F.mobiliado === "evitar" && a.mobiliado === true) return corta("mobiliado");
  if (F.mobiliado === "so-mobiliado" && a.mobiliado === false) return corta("sem mobília");
  if (a.custo.visivel > F.tetoTotal) return corta("acima do teto");
  if (a.garantias.length && !a.garantias.some((g) => (cfg.garantiasOk || []).includes(g))) return corta("garantia que não serve");
  if (a.tipo === "casa" && F.casaSoEmCondominio) {
    const emCond = a.casaEmCondominioNoTexto === true || /condominio fechado|casa em condominio|em condominio/.test(a.textoBusca);
    if (!emCond) return corta("casa fora de condomínio");
  }
  const ponto = a.lat != null ? { lat: a.lat, lng: a.lng } : null;
  const r = restricoes[b];
  if (r) {
    const d = distKm(ponto, r);
    if (d == null || d > r.raioKm) return corta(`${b} longe de ${r.nome || "o ponto pedido"}`);
  }

  const med = medianas[b];
  const m2 = a.area ? Math.round((a.custo.total / a.area) * 10) / 10 : null;
  let desconto = null;
  if (m2 && med && med.amostra >= cfg.achado.amostraMinima) desconto = Math.round((1 - m2 / med.m2) * 100);
  const bn = bonus(a);
  const pontos = bn.lista.length - bn.contra.length;
  return {
    chave: a.chave,
    ids: a.ids,
    fontes: a.fontes,
    url: a.fontes[0].url,
    titulo: a.titulo,
    tipo: a.tipo,
    grupo,
    bairroChave: b,
    bairro: cfg.bairros.nomes?.[b] || a.bairro,
    cidade: a.cidade,
    rua: a.rua || null,
    numero: a.numero || null,
    andar: a.andar ?? null,
    area: a.area,
    quartos: a.quartos,
    vaga: a.vaga ?? null,
    lat: a.lat ?? null,
    lng: a.lng ?? null,
    coordenadaAproximada: ["APPROXIMATE", "GEOMETRIC_CENTER"].includes(a.precisaoCoordenada),
    custo: a.custo,
    estouraComGarantia: a.custo.total > F.tetoTotal,
    garantias: a.garantias,
    m2,
    medianaBairro: med || null,
    desconto,
    achado: false, // decidido no passo 7b, com a régua da própria lista
    bonus: bn.lista,
    contra: bn.contra,
    pontos,
    fotos: (a.fotos && a.fotos.length ? a.fotos : a.fotoCapa ? [a.fotoCapa] : []).slice(0, 6),
    descricao: a.descricao ? String(a.descricao).replace(/[–—]/g, ",").slice(0, 600) : null,
    publicadoEm: a.publicadoEm || null
  };
}
let itens = fundidos.map(avaliar).filter(Boolean);

// 7b. selo de achado: custo por m2 no terço mais barato da lista dos bairros preferidos
// (ou da lista inteira, sem preferidos), com bônus suficientes, condomínio informado e sem
// estourar o teto com a garantia. Comparar com a mediana do bairro não separa nada quando
// o teto já está abaixo dela; por isso a régua é a própria lista.
const base = itens.filter((i) => i.grupo === "preferido" && i.m2);
const amostra = (base.length >= cfg.achado.amostraMinima ? base : itens.filter((i) => i.m2)).map((i) => i.m2).sort((a, b) => a - b);
const limiteM2 = amostra.length ? amostra[Math.floor(amostra.length * cfg.achado.fracaoMaisBarata)] : 0;
for (const it of itens) {
  it.achado = Boolean(it.m2) && it.m2 <= limiteM2 && it.pontos >= cfg.achado.bonusMinimo && !it.custo.faltando.includes("condomínio") && !it.estouraComGarantia;
}
itens = itens.filter((it) => it.grupo !== "talvez" || it.achado || corta("bairro talvez sem selo de achado"));

// 8. estado: quando cada imóvel foi visto pela primeira vez
const estado = ler("estado.json", { vistos: {}, alertados: {}, rodadas: 0 });
const primeiraRodada = estado.rodadas === 0;
for (const it of itens) {
  const conhecido = [it.chave, ...it.ids].map((k) => estado.vistos[k]).find(Boolean);
  it.vistoEm = conhecido || agora;
  // na primeira rodada tudo é novo, mas nada dispara alerta de "novo".
  it.novo = !conhecido && !primeiraRodada;
  for (const k of [it.chave, ...it.ids]) estado.vistos[k] = it.vistoEm;
}
estado.rodadas += 1;
estado.ultimaRodada = agora;

// 9. ordena: achado, novo, cabe no teto, bônus, desconto
itens.sort(
  (x, y) =>
    Number(y.achado) - Number(x.achado) ||
    Number(y.novo) - Number(x.novo) ||
    Number(x.estouraComGarantia) - Number(y.estouraComGarantia) ||
    y.pontos - x.pontos ||
    (y.desconto ?? -99) - (x.desconto ?? -99)
);

// 10. preserva o que barulho.mjs e rotas.mjs já calcularam na rodada anterior
const anterior = ler("processado.json", null);
if (anterior) {
  const mapa = new Map(anterior.itens.map((i) => [i.chave, i]));
  for (const it of itens) {
    const ant = mapa.get(it.chave);
    if (ant?.barulho) it.barulho = ant.barulho;
    if (ant?.perto) it.perto = ant.perto;
  }
}

const processado = {
  geradoEm: agora,
  premissas: { tetoTotal: F.tetoTotal, areaMinima: F.areaMinima, quartosMinimo: F.quartosMinimo, fiancaFator: cfg.fianca?.fator ?? 0, limiteM2Achado: limiteM2 },
  fontes: fontesLidas,
  medianas: Object.fromEntries(Object.entries(medianas).filter(([b]) => pref.has(b) || talvez.has(b) || cidadeToda)),
  totais: {
    anunciosLidos: todos.length,
    imoveisDistintos: fundidos.length,
    naLista: itens.length,
    achados: itens.filter((i) => i.achado).length,
    novos: itens.filter((i) => i.novo).length
  },
  descartes,
  itens
};
gravar("processado.json", processado, true);
if (fs.existsSync(arq("estado.json"))) fs.copyFileSync(arq("estado.json"), arq("estado.json.bak"));
gravar("estado.json", estado);
fs.appendFileSync(
  arq("rodadas.log"),
  `${agora}  lidos=${todos.length}  distintos=${fundidos.length}  lista=${itens.length}  achados=${processado.totais.achados}  novos=${processado.totais.novos}  fontes=${Object.keys(fontesLidas).length}\n`,
  "utf8"
);
console.log(processado.totais);
console.log("descartes:", descartes);

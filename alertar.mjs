// alertar.mjs
// E-mail pra quem está em config.email.para, pelo lib/email.mjs (SMTP, sem dependência):
//   - alerta na hora: imóvel novo com selo de achado, uma vez por imóvel (estado.alertados).
//   - resumo do dia: o que entrou na lista desde o resumo anterior e não virou alerta.
//     Dia sem nada novo não manda e-mail.
//   - uma vez por semana, só pro primeiro e-mail da lista: os motivos de descarte da semana,
//     pra rodar /aprender no Claude Code e ajustar as regras.
//   Imóvel descartado na página (votos.json) não entra em nenhum.
// A primeira vez que roda só marca o ponto de partida (estado.resumo), sem mandar nada.
//
// Rodar:  node alertar.mjs            (depois de barulho.mjs)
//         node alertar.mjs --ver      grava previa-alerta.html e previa-resumo.html com os
//                                     primeiros da lista, sem mandar e sem mexer no estado
//         node alertar.mjs --teste    manda as duas prévias só pro primeiro e-mail da lista

import fs from "node:fs";
import { arq, ler, config, carregarEnv, dorme } from "./lib/comum.mjs";
import { enviar } from "./lib/email.mjs";

carregarEnv();
const cfg = config();
const proc = ler("processado.json");
const estado = ler("estado.json", { vistos: {}, alertados: {}, rodadas: 0 });
const URL_PAGINA = (cfg.pagina?.url || "http://localhost:4321").replace(/\/$/, "");
const NOME = cfg.nome || "Radar de aluguel";
const VER = process.argv.includes("--ver");
const TESTE = process.argv.includes("--teste");
const agora = new Date();

if (!VER && (!cfg.email?.ativo || !cfg.email?.para?.length)) {
  console.log("alertar: e-mail desligado no config.json, nada enviado");
  process.exit(0);
}

// escrita com retry: o Windows pode estar segurando o arquivo
async function gravar(f, txt) {
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(arq(f), txt, "utf8"); return; } catch (e) { if (i >= 5) throw e; await dorme(1000 * (i + 1)); }
  }
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const reais = (n) => "R$ " + Math.round(n).toLocaleString("pt-BR");
const diaBR = (d) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const hojeBR = (d) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const horaBR = (d) => Number(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false })) % 24;

// foto embutida (cid): o Gmail não carrega foto de portal que barra hotlink, então
// a primeira foto vai junto no e-mail. Foto que não baixa em 10 s ou passa de 1,5 MB fica de fora.
async function baixarFoto(url, cid) {
  if (!url) return null;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    const tipo = r.headers.get("content-type") || "";
    if (!r.ok || !tipo.startsWith("image/")) return null;
    const dados = Buffer.from(await r.arrayBuffer());
    if (dados.length > 1.5e6) return null;
    const ext = tipo.includes("png") ? "png" : tipo.includes("webp") ? "webp" : "jpg";
    return { nome: `${cid}.${ext}`, dados, tipo, cid };
  } catch {
    return null;
  }
}

const COR_RISCO = { baixo: "#1f9d6b", "médio": "#c98a12", alto: "#d1453b", "sem dado": "#8a8f98" };
const TXT_RISCO = { baixo: "barulho baixo", "médio": "barulho médio", alto: "barulho alto", "sem dado": "barulho sem dado" };

function card(it, cid) {
  const c = it.custo;
  const partes = [`aluguel ${reais(c.aluguel)}`];
  if (c.condominio != null) partes.push(`condomínio ${reais(c.condominio)}`);
  if (c.iptu) partes.push(`IPTU ${reais(c.iptu)}`);
  if (c.garantia) partes.push(`garantia ${reais(c.garantia)}`);
  const ficha = [`${it.area} m²`, `${it.quartos} quartos`, it.vaga ? `${it.vaga} vaga${it.vaga > 1 ? "s" : ""}` : "sem vaga"].join(" · ");
  const risco = it.barulho?.risco || "sem dado";
  const bonus = (it.bonus || []).map((b) => b.rotulo).slice(0, 5).join(", ");
  const aviso = c.incompleto ? `<div style="font-size:13px;color:#c98a12;margin-top:6px">custo incompleto: falta ${esc(c.faltando.join(" e "))}</div>` : "";
  const onde = [it.rua, it.bairro].filter(Boolean).join(", ");
  const linkRadar = `${URL_PAGINA}/#${encodeURIComponent(it.chave)}`;
  const selo = it.achado ? `<span style="display:inline-block;background:#35c9b6;color:#06201c;font-size:12px;font-weight:700;padding:3px 8px;border-radius:99px;margin-right:6px">ACHADO</span>` : "";
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e3e6ea;border-radius:14px;overflow:hidden;margin:0 0 18px">
  ${cid ? `<tr><td><a href="${esc(linkRadar)}"><img src="cid:${cid}" width="100%" alt="" style="display:block;width:100%;max-height:300px;object-fit:cover;border:0"></a></td></tr>` : ""}
  <tr><td style="padding:16px 18px 18px">
    <div style="margin-bottom:8px">${selo}<span style="display:inline-block;font-size:12px;font-weight:600;color:${COR_RISCO[risco]};border:1px solid ${COR_RISCO[risco]};padding:2px 8px;border-radius:99px">${TXT_RISCO[risco]}</span></div>
    <div style="font-size:15px;color:#59606b">${esc(onde)}</div>
    <div style="font-size:30px;font-weight:700;color:#14171c;margin:4px 0 0;letter-spacing:-0.5px">${reais(c.total)}</div>
    <div style="font-size:13px;color:#59606b">por mês, tudo incluso</div>
    <div style="font-size:13px;color:#8a8f98;margin-top:4px">${esc(partes.join(" + "))}</div>
    ${aviso}
    <div style="font-size:16px;color:#14171c;margin-top:12px;font-weight:600">${esc(ficha)}</div>
    ${bonus ? `<div style="font-size:14px;color:#3d434c;margin-top:6px">${esc(bonus)}</div>` : ""}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px"><tr>
      <td style="background:#35c9b6;border-radius:10px"><a href="${esc(linkRadar)}" style="display:inline-block;padding:12px 18px;font-size:15px;font-weight:700;color:#06201c;text-decoration:none">Ver no radar</a></td>
      <td style="width:10px"></td>
      <td style="border:1px solid #cfd4da;border-radius:10px"><a href="${esc(it.url)}" style="display:inline-block;padding:11px 16px;font-size:15px;color:#14171c;text-decoration:none">Abrir o anúncio</a></td>
    </tr></table>
  </td></tr>
</table>`;
}

async function montar(itens, { titulo, linha }) {
  const anexos = [];
  const cards = [];
  for (const [n, it] of itens.entries()) {
    const foto = await baixarFoto(it.fotos?.[0], `foto${n}`);
    if (foto) anexos.push(foto);
    cards.push(card(it, foto?.cid));
  }
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f2f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f6"><tr><td align="center" style="padding:22px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <tr><td style="padding:0 4px 16px">
    <div style="font-size:13px;font-weight:700;color:#1a9e8d;letter-spacing:0.8px">${esc(NOME.toUpperCase())}</div>
    <div style="font-size:24px;font-weight:700;color:#14171c;margin-top:4px">${esc(titulo)}</div>
    <div style="font-size:15px;color:#59606b;margin-top:4px">${esc(linha)}</div>
  </td></tr>
  <tr><td>${cards.join("")}</td></tr>
  <tr><td align="center" style="padding:6px 0 4px">
    <a href="${esc(URL_PAGINA)}" style="display:inline-block;background:#14171c;color:#ffffff;font-size:15px;font-weight:700;padding:13px 22px;border-radius:10px;text-decoration:none">Ver a lista inteira (${proc.totais.naLista})</a>
  </td></tr>
  <tr><td style="font-size:12px;color:#8a8f98;padding:14px 4px 0;text-align:center">${cfg.filtros.quartosMinimo}+ quartos, ${cfg.filtros.areaMinima} m² ou mais, até ${reais(cfg.filtros.tetoTotal)} por mês com a garantia. Barulho é estimado pelo mapa; a visita confirma.</td></tr>
</table></td></tr></table></body></html>`;
  const texto = itens.map((it) => `${it.bairro}, ${it.rua || ""}: ${reais(it.custo.total)} por mês, ${it.area} m², ${it.quartos} quartos\n${it.url}`).join("\n\n") + `\n\nLista inteira: ${URL_PAGINA}`;
  return { html, texto, anexos };
}

async function mandar(itens, assunto, cab) {
  const m = await montar(itens, cab);
  const para = TESTE ? cfg.email.para[0] : cfg.email.para;
  await enviar({ para, assunto, texto: m.texto, html: m.html, nome: NOME, anexos: m.anexos });
  console.log(`e-mail: "${assunto}" pra ${[].concat(para).join(", ")} (${itens.length} imóveis, ${m.anexos.length} fotos)`);
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const cabAlerta = (n) => ({ titulo: n === 1 ? "Achado novo" : `${n} achados novos`, linha: "No terço mais barato por m² da lista e com os bônus que você pediu." });
const assuntoAlerta = (l) => (l.length === 1 ? `Achado: ${l[0].bairro}, ${reais(l[0].custo.total)} por mês` : `${l.length} achados novos no radar`);

if (VER || TESTE) {
  const achados = proc.itens.filter((i) => i.achado).slice(0, 2);
  const outros = proc.itens.filter((i) => !i.achado).slice(0, 4);
  if (VER) {
    const a = await montar(achados, cabAlerta(achados.length));
    const r = await montar(outros, { titulo: `Resumo de ${diaBR(agora)}`, linha: `${plural(outros.length, "imóvel novo", "imóveis novos")} na lista hoje.` });
    // a prévia troca cid por data: URI pra abrir no navegador
    const comFoto = (m) => m.anexos.reduce((h, x) => h.replaceAll(`cid:${x.cid}`, `data:${x.tipo};base64,${x.dados.toString("base64")}`), m.html);
    fs.writeFileSync(arq("previa-alerta.html"), comFoto(a), "utf8");
    fs.writeFileSync(arq("previa-resumo.html"), comFoto(r), "utf8");
    console.log("prévias: previa-alerta.html e previa-resumo.html");
  } else {
    await mandar(achados, "[teste] " + assuntoAlerta(achados), cabAlerta(achados.length));
    await mandar(outros, `[teste] ${NOME}: resumo de ${diaBR(agora)}`, { titulo: `Resumo de ${diaBR(agora)}`, linha: `${plural(outros.length, "imóvel novo", "imóveis novos")} na lista hoje.` });
  }
  process.exit(0);
}

estado.alertados ||= {};
// imóvel que eles já descartaram na página não volta por e-mail
const votos = ler("votos.json", {});
proc.itens = proc.itens.filter((it) => votos[it.chave]?.voto !== "descartei");
const marcar = (it) => { for (const k of [it.chave, ...(it.ids || [])]) estado.alertados[k] = agora.toISOString(); };
const jaAlertado = (it) => [it.chave, ...(it.ids || [])].some((k) => estado.alertados[k]);

// primeira vez: só marca o ponto de partida
if (!estado.resumo) {
  estado.resumo = { ultimoEm: agora.toISOString(), dia: null };
  for (const it of proc.itens) if (it.achado) marcar(it);
  await gravar("estado.json", JSON.stringify(estado));
  console.log("alertar: primeira vez, ponto de partida marcado, nada enviado");
  process.exit(0);
}

// 1. alerta na hora
const alertar = proc.itens.filter((it) => it.achado && it.novo && !jaAlertado(it));
if (alertar.length) {
  await mandar(alertar, assuntoAlerta(alertar), cabAlerta(alertar.length));
  alertar.forEach(marcar);
  await gravar("estado.json", JSON.stringify(estado));
} else console.log("alerta: nenhum achado novo");

// 2. resumo do dia, uma vez por dia (a rodada é diária, no logon)
const hoje = hojeBR(agora);
if (estado.resumo.dia !== hoje) {
  const desde = estado.resumo.ultimoEm;
  const entrou = proc.itens.filter((it) => it.vistoEm > desde && !jaAlertado(it));
  if (entrou.length) {
    const lista = entrou.slice(0, 12);
    const linha = `${plural(entrou.length, "imóvel entrou", "imóveis entraram")} na lista desde ontem${entrou.length > lista.length ? `; aqui os ${lista.length} primeiros` : ""}.`;
    await mandar(lista, `${NOME}: ${plural(entrou.length, "imóvel novo", "imóveis novos")} hoje`, { titulo: `Resumo de ${diaBR(agora)}`, linha });
  } else console.log("resumo: nada novo hoje, sem e-mail");
  estado.resumo = { ultimoEm: agora.toISOString(), dia: hoje };
  await gravar("estado.json", JSON.stringify(estado));
}

// 3. uma vez por semana: os motivos de descarte, só pro primeiro e-mail da lista
if (!estado.motivos) {
  // marca o ponto de partida dos motivos uma vez só; sem gravar, ele andaria a cada rodada
  estado.motivos = { ultimoEm: "2026-01-01T00:00:00.000Z", dia: null };
  await gravar("estado.json", JSON.stringify(estado));
}
const diasDesde = estado.motivos.dia ? (Date.parse(hoje) - Date.parse(estado.motivos.dia)) / 864e5 : Infinity;
if (diasDesde >= 7) {
  const novos = Object.entries(votos).filter(([, v]) => v.voto === "descartei" && v.motivo && v.em > estado.motivos.ultimoEm);
  if (novos.length) {
    const cont = {};
    for (const [, v] of novos) for (const t of v.motivo.tags || []) cont[t] = (cont[t] || 0) + 1;
    const ranking = Object.entries(cont).sort((a, b) => b[1] - a[1]);
    const linhas = novos.map(([k, v]) => `<li style="margin:0 0 8px">${esc(k.split("|")[0])}, ${esc(k.split("|")[1])} m²: ${esc((v.motivo.tags || []).join(", "))}${v.motivo.texto ? ` <i>"${esc(v.motivo.texto)}"</i>` : ""}</li>`).join("");
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:560px;color:#14171c">
<div style="font-size:13px;font-weight:700;color:#1a9e8d;letter-spacing:0.8px">${esc(NOME.toUpperCase())}</div>
<div style="font-size:22px;font-weight:700;margin:4px 0 12px">${plural(novos.length, "descarte com motivo", "descartes com motivo")} na semana</div>
${ranking.map(([t, n]) => `<div style="margin:0 0 6px"><span style="display:inline-block;min-width:36px;font-weight:700">${n}x</span>${esc(t)}</div>`).join("")}
<ul style="padding-left:18px;margin:16px 0;font-size:14px;color:#3d434c">${linhas}</ul>
<div style="font-size:14px;color:#59606b">Pra ajustar as regras do radar com isso, abra o Claude Code na pasta do radar e rode /aprender.</div></div>`;
    const texto = ranking.map(([t, n]) => `${n}x ${t}`).join("\n") + "\n\n" + novos.map(([k, v]) => `${k}: ${(v.motivo.tags || []).join(", ")} ${v.motivo.texto || ""}`).join("\n");
    await enviar({ para: cfg.email.para[0], assunto: `${NOME}: o que os descartes da semana dizem`, texto, html, nome: NOME });
    console.log(`motivos: e-mail da semana com ${novos.length} descartes`);
  }
  estado.motivos = { ultimoEm: agora.toISOString(), dia: hoje };
  await gravar("estado.json", JSON.stringify(estado));
}

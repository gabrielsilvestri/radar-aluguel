// rodada.mjs
// Uma rodada inteira do radar, do jeito que o agendador (Agendador de Tarefas do Windows, cron
// ou launchd) roda uma vez por dia:
//   1. todas as fontes (config.fontes), 4 por vez, cada uma com teto de tempo.
//      Fonte que falha não para a rodada: o coleta/<id>.json da rodada anterior continua valendo.
//   2. processar.mjs, barulho.mjs, rotas.mjs, publicar.mjs e alertar.mjs, nesta ordem. Passo que falha para o resto.
// Problema (passo quebrado, ou metade das fontes caída) vira e-mail pro primeiro endereço de
// config.email.para, no máximo um por dia, quando o e-mail está ligado.
// Log em rodada.log. Trava em rodada.lock pra duas rodadas não se atropelarem.
//
// Rodar:  node rodada.mjs                 rodada completa (à mão, roda sempre)
//         node rodada.mjs --uma-por-dia   só roda se a de hoje ainda não terminou
//         node rodada.mjs --sem-fontes    só o pipeline, com a coleta que já está no disco

import fs from "node:fs";
import { spawn } from "node:child_process";
import { RAIZ as DIR, arq, config, carregarEnv, hojeBR as diaBR } from "./lib/comum.mjs";
import { enviar } from "./lib/email.mjs";

carregarEnv();
const cfg = config();
const FONTES = cfg.fontes || [];
const SEM_FONTES = process.argv.includes("--sem-fontes");
const TETO_FONTE_MIN = 25; // o QuintoAndar leva uns 30 min só na primeira vez (cache depois)
const TETO_PASSO_MIN = 15;
const inicio = new Date();

function log(linha) {
  const l = `${new Date().toISOString()}  ${linha}\n`;
  process.stdout.write(l);
  for (let i = 0; i < 5; i++) { try { fs.appendFileSync(arq("rodada.log"), l, "utf8"); return; } catch { /* arquivo preso, tenta de novo */ } }
}

// --uma-por-dia (o que o Agendador usa): se a rodada de hoje já terminou, não roda de novo
const MARCA_DIA = arq("rodada-dia.txt");
const hojeBR = diaBR(inicio);
if (process.argv.includes("--uma-por-dia") && fs.existsSync(MARCA_DIA) && fs.readFileSync(MARCA_DIA, "utf8").trim() === hojeBR) {
  log("rodada: a de hoje já rodou, esta desistiu");
  process.exit(0);
}

// trava: rodada anterior ainda rodando (menos de 2 h) faz esta desistir
const LOCK = arq("rodada.lock");
if (fs.existsSync(LOCK) && Date.now() - fs.statSync(LOCK).mtimeMs < 2 * 3600e3) {
  log("rodada: outra rodada ainda está rodando, esta desistiu");
  process.exit(0);
}
fs.writeFileSync(LOCK, String(process.pid));
const solta = () => { try { fs.unlinkSync(LOCK); } catch { /* já saiu */ } };

function rodar(script, tetoMin) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.execPath, [script], { cwd: DIR, windowsHide: true });
    let saida = "";
    p.stdout.on("data", (d) => (saida = (saida + d).slice(-4000)));
    p.stderr.on("data", (d) => (saida = (saida + d).slice(-4000)));
    const timer = setTimeout(() => { saida += `\n[estourou ${tetoMin} min]`; p.kill(); }, tetoMin * 60e3);
    p.on("close", (code) => {
      clearTimeout(timer);
      const ultima = saida.trim().split("\n").filter(Boolean).slice(-1)[0] || "";
      resolve({ ok: code === 0, code, seg: Math.round((Date.now() - t0) / 1000), ultima: ultima.slice(0, 300), saida });
    });
    p.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, code: -1, seg: 0, ultima: String(e), saida: String(e) }); });
  });
}

const problemas = [];
const caidas = [];

// 1. fontes
if (!SEM_FONTES) {
  const fila = [...FONTES];
  async function trabalhador() {
    while (fila.length) {
      const id = fila.shift();
      const r = await rodar(`fontes/${id}.mjs`, TETO_FONTE_MIN);
      log(`fonte ${id}: ${r.ok ? "ok" : "FALHOU (código " + r.code + ")"} em ${r.seg}s | ${r.ultima}`);
      if (!r.ok) caidas.push(`${id}: ${r.ultima}`);
    }
  }
  await Promise.all([1, 2, 3, 4].map(trabalhador));
  if (caidas.length * 2 >= FONTES.length) problemas.push(`${caidas.length} de ${FONTES.length} fontes falharam:\n${caidas.join("\n")}`);
}

// 2. pipeline. Primeira vez sem mapa: prepara a região e baixa o mapa antes.
const preparo = [];
if (!cfg.regiao?.caixas?.length) preparo.push("preparar.mjs");
if (!fs.existsSync(arq("mapa.json"))) preparo.push("montar-mapa.mjs");
for (const passo of [...preparo, "processar.mjs", "barulho.mjs", "rotas.mjs", "publicar.mjs", "alertar.mjs"]) {
  const r = await rodar(passo, TETO_PASSO_MIN);
  log(`${passo}: ${r.ok ? "ok" : "FALHOU (código " + r.code + ")"} em ${r.seg}s | ${r.ultima}`);
  if (!r.ok) { problemas.push(`${passo} falhou:\n${r.saida.trim().split("\n").slice(-15).join("\n")}`); break; }
}

const min = Math.round((Date.now() - inicio) / 60000);
if (!problemas.some((p) => p.includes(".mjs falhou"))) fs.writeFileSync(MARCA_DIA, hojeBR); // pipeline inteiro rodou: o dia está feito
const quedas = caidas.length ? `, fonte fora: ${caidas.map((c) => c.split(":")[0]).join(", ")}` : "";
log(`rodada: fim em ${min} min, ${problemas.length ? problemas.length + " problema(s)" : "pipeline ok"}${quedas}`);

// 3. aviso de problema, um por dia, quando o e-mail está ligado
if (problemas.length && cfg.email?.ativo && cfg.email?.para?.length) {
  const marca = arq("rodada-aviso.txt");
  const hoje = hojeBR;
  const jaAvisou = fs.existsSync(marca) && fs.readFileSync(marca, "utf8").trim() === hoje;
  if (!jaAvisou) {
    try {
      await enviar({
        para: cfg.email.para[0],
        assunto: `${cfg.nome || "Radar de aluguel"}: a rodada teve problema`,
        nome: cfg.nome || "Radar de aluguel",
        texto: `A rodada de ${inicio.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} teve problema. A página segue com a última lista publicada.\n\n${problemas.join("\n\n")}\n\nLog completo: ${arq("rodada.log")}`
      });
      fs.writeFileSync(marca, hoje);
    } catch (e) {
      log(`aviso por e-mail falhou: ${e.message}`);
    }
  }
}
solta();
process.exit(problemas.length ? 1 : 0);

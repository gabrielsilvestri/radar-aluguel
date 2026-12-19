// bairros.mjs
// Lista os bairros que apareceram na coleta (coleta/*.json), com quantos anúncios e a
// mediana do aluguel em cada um. Ajuda a escolher preferidos, talvez e vetados com dado
// na mão, e acha o nome exato que os portais usam (pra pôr em bairros.apelidos).
//
// Rodar:  node bairros.mjs            (todos os bairros, do que tem mais anúncio pro que tem menos)
//         node bairros.mjs --json     (mesma coisa em JSON, pro /configurar ler)

import fs from "node:fs";
import { arq, semAcento } from "./lib/comum.mjs";

if (!fs.existsSync(arq("coleta"))) { console.error("sem coleta ainda: rode uma fonte antes (ex.: node fontes/chavesnamao.mjs)"); process.exit(1); }
const por = {};
for (const f of fs.readdirSync(arq("coleta"))) {
  if (!f.endsWith(".json") || f.includes(".cache")) continue;
  const j = JSON.parse(fs.readFileSync(arq("coleta/" + f), "utf8"));
  for (const a of j.anuncios || []) {
    const k = semAcento(a.bairro);
    if (!k) continue;
    const b = (por[k] ||= { chave: k, nome: a.bairro, cidade: a.cidade, anuncios: 0, alugueis: [] });
    b.anuncios++;
    if (a.aluguel) b.alugueis.push(Number(a.aluguel));
  }
}
const med = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const lista = Object.values(por).map(({ alugueis, ...b }) => ({ ...b, aluguelMediano: med(alugueis) })).sort((a, b) => b.anuncios - a.anuncios);
if (process.argv.includes("--json")) console.log(JSON.stringify(lista, null, 1));
else for (const b of lista) console.log(`${String(b.anuncios).padStart(5)}  ${b.nome} (${b.cidade || "?"})  aluguel mediano ${b.aluguelMediano ? "R$ " + Math.round(b.aluguelMediano).toLocaleString("pt-BR") : "?"}  chave: ${b.chave}`);

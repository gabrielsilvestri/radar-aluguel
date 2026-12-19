// lib/comum.mjs
// O que todos os passos do radar usam: a pasta raiz, leitura do config.json e do .env,
// normalização de texto e distância entre dois pontos. Node 18+, sem dependência externa.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const arq = (f) => path.join(RAIZ, f);
export const UA = "radar-aluguel/1.0 (github.com/gabrielsilvestri/radar-aluguel)";
export const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

export function ler(f, fallback) {
  const p = arq(f);
  if (!fs.existsSync(p)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`arquivo não encontrado: ${f}`);
  }
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export function gravar(f, dado, bonito = false) {
  const texto = typeof dado === "string" ? dado : JSON.stringify(dado, null, bonito ? 1 : 0);
  for (let i = 0; i < 5; i++) {
    try { fs.writeFileSync(arq(f), texto, "utf8"); return; } catch (e) { if (i === 4) throw e; }
  }
}

export function config() {
  if (!fs.existsSync(arq("config.json"))) {
    console.error("falta config.json: rode /configurar no Claude Code (ou copie config.exemplo.json e preencha)");
    process.exit(1);
  }
  return ler("config.json");
}

// .env simples (CHAVE=valor por linha). Não sobrescreve o que já está no ambiente.
export function carregarEnv() {
  const p = arq(".env");
  if (!fs.existsSync(p)) return;
  for (const linha of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export const semAcento = (s) =>
  (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export function metros(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
export const distKm = (a, b) => {
  const m = metros(a, b);
  return m == null ? null : m / 1000;
};

// data de hoje no fuso de Brasília (AAAA-MM-DD)
export const hojeBR = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export const fmtReal = (v) => (v == null ? "?" : "R$ " + Math.round(v).toLocaleString("pt-BR"));

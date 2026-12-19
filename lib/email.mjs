// lib/email.mjs
// Manda e-mail por SMTP com TLS direto (porta 465), em Node puro, sem npm.
//
// Credencial no .env da pasta do radar (nunca no config.json):
//   RADAR_SMTP_USUARIO=voce@gmail.com
//   RADAR_SMTP_SENHA=abcd efgh ijkl mnop   (no Gmail: senha de app, myaccount.google.com/apppasswords)
//   RADAR_SMTP_HOST=smtp.gmail.com         (opcional; padrão Gmail)
//   RADAR_SMTP_PORTA=465                   (opcional; precisa ser TLS direto, não STARTTLS)
//
// O corpo vai em base64 (sem dot-stuffing nem conta de coluna) e o assunto em
// =?UTF-8?B?..?=, porque cabeçalho de SMTP é ASCII e o assunto tem acento.
//
//   import { enviar } from './lib/email.mjs';
//   await enviar({ para: 'alguem@exemplo.com', assunto: 'oi', texto: '...', html: '<p>..</p>' });
//
// Aceita também `nome` (o nome que aparece no remetente) e `anexos`, uma lista de
// { caminho } ou { nome, dados, tipo }. Anexo com `cid` vira imagem embutida no html
// (<img src="cid:<cid>">), não anexo.

import tls from 'node:tls';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';

const HOST = process.env.RADAR_SMTP_HOST || 'smtp.gmail.com';
const PORTA = Number(process.env.RADAR_SMTP_PORTA || 465);

export function credencial() {
  const user = process.env.RADAR_SMTP_USUARIO;
  const pass = (process.env.RADAR_SMTP_SENHA || '').replace(/\s+/g, ''); // o Google mostra a senha em 4 blocos
  if (!user || !pass) {
    throw new Error(
      'faltam RADAR_SMTP_USUARIO e RADAR_SMTP_SENHA no .env da pasta do radar. ' +
      'No Gmail a senha é uma senha de app (myaccount.google.com/apppasswords), não a senha da conta.'
    );
  }
  return { user, pass };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const assuntoMime = (s) => (/^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const quebrar = (s) => s.match(/.{1,76}/g)?.join('\r\n') || '';

// o SMTP responde em uma ou mais linhas, e só a que tem espaço depois do código ("250 ok")
// fecha a resposta. as com hífen ("250-PIPELINING") são continuação.
function conversa(socket) {
  let buffer = '';
  const fila = [];
  socket.setEncoding('utf8');
  socket.on('data', (pedaco) => {
    buffer += pedaco;
    let corte;
    while ((corte = buffer.indexOf('\r\n')) !== -1) {
      const linha = buffer.slice(0, corte);
      buffer = buffer.slice(corte + 2);
      if (/^\d{3} /.test(linha) && fila.length) fila.shift().resolve(linha);
      else if (/^\d{3} /.test(linha)) fila.push({ pronta: linha });
    }
  });
  return {
    esperar: () => new Promise((resolve, reject) => {
      const pronta = fila.find((f) => f.pronta);
      if (pronta) { fila.splice(fila.indexOf(pronta), 1); return resolve(pronta.pronta); }
      fila.push({ resolve, reject });
    }),
  };
}

// anexo: { nome, caminho } ou { nome, dados: Buffer, tipo }. o tipo padrão sai da
// extensão; o corpo vai em base64 quebrado em 76 colunas, como o resto.
const TIPOS = {
  '.zip': 'application/zip', '.pdf': 'application/pdf', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.json': 'application/json', '.html': 'text/html', '.srt': 'text/plain',
};

export async function enviar({ para, assunto, texto, html, de, nome, anexos }) {
  const { user, pass } = credencial();
  const destinos = (Array.isArray(para) ? para : [para]).filter(Boolean);
  if (!destinos.length) throw new Error('enviar: sem destinatario');
  const remetente = de || user;

  const socket = tls.connect({ host: HOST, port: PORTA, servername: HOST });
  socket.setTimeout(30000);
  const { esperar } = conversa(socket);

  const dizer = async (linha, esperado) => {
    if (linha !== null) socket.write(linha + '\r\n');
    const r = await esperar();
    if (esperado && !r.startsWith(String(esperado))) throw new Error(`SMTP respondeu "${r}" ao passo "${(linha || 'saudacao').split(' ')[0]}"`);
    return r;
  };

  try {
    await new Promise((ok, falha) => {
      socket.once('secureConnect', ok);
      socket.once('error', falha);
      socket.once('timeout', () => falha(new Error('timeout do socket SMTP')));
    });
    await dizer(null, 220);
    await dizer('EHLO radar-aluguel', 250);
    await dizer('AUTH LOGIN', 334);
    await dizer(b64(user), 334);
    await dizer(b64(pass), 235);
    await dizer(`MAIL FROM:<${remetente}>`, 250);
    for (const d of destinos) await dizer(`RCPT TO:<${d}>`, 250);
    await dizer('DATA', 354);

    const limite = 'radar-' + b64(remetente + destinos.join()).replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
    const corpoTexto = texto || (html ? html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '');
    const cabecalho = [
      `From: ${nome || 'Radar de aluguel'} <${remetente}>`,
      `To: ${destinos.join(', ')}`,
      `Subject: ${assuntoMime(assunto || '')}`,
      'MIME-Version: 1.0',
    ];
    let partes = html
      ? [
          `Content-Type: multipart/alternative; boundary="${limite}"`, '',
          `--${limite}`,
          'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
          quebrar(b64(corpoTexto)), '',
          `--${limite}`,
          'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
          quebrar(b64(html)), '',
          `--${limite}--`,
        ]
      : ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', quebrar(b64(corpoTexto))];

    // anexo com `cid` é imagem embutida no html (<img src="cid:...">): o corpo vira
    // multipart/related com as imagens ao lado, e elas não aparecem como anexo.
    const todos = (anexos || []).filter(Boolean);
    const embutidos = html ? todos.filter((a) => a.cid) : [];
    if (embutidos.length) {
      const rel = 'rel-' + limite;
      const rp = [`Content-Type: multipart/related; boundary="${rel}"`, '', `--${rel}`, ...partes, ''];
      for (const a of embutidos) {
        const dados = a.dados || (await readFile(a.caminho));
        const arquivo = a.nome || basename(a.caminho || 'imagem');
        const tipo = a.tipo || TIPOS[extname(arquivo).toLowerCase()] || 'application/octet-stream';
        rp.push(
          `--${rel}`,
          `Content-Type: ${tipo}; name="${arquivo}"`,
          'Content-Transfer-Encoding: base64',
          `Content-ID: <${a.cid}>`,
          `Content-Disposition: inline; filename="${arquivo}"`, '',
          quebrar(Buffer.from(dados).toString('base64')), '',
        );
      }
      rp.push(`--${rel}--`);
      partes = rp;
    }

    // com anexo, a mensagem inteira (corpo + arquivos) vira multipart/mixed, e o
    // corpo que acabou de ser montado passa a ser a primeira parte dele.
    let corpoFinal = partes;
    const lista = todos.filter((a) => !embutidos.includes(a));
    if (lista.length) {
      const fora = 'mix-' + limite;  // nao pode ser prefixo do de dentro
      const dentro = [
        `Content-Type: multipart/mixed; boundary="${fora}"`, '',
        `--${fora}`,
        ...partes, '',
      ];
      for (const a of lista) {
        const dados = a.dados || (await readFile(a.caminho));
        const arquivo = a.nome || basename(a.caminho || 'anexo');
        const tipo = a.tipo || TIPOS[extname(arquivo).toLowerCase()] || 'application/octet-stream';
        dentro.push(
          `--${fora}`,
          `Content-Type: ${tipo}; name="${arquivo}"`,
          'Content-Transfer-Encoding: base64',
          `Content-Disposition: attachment; filename="${arquivo}"`, '',
          quebrar(Buffer.from(dados).toString('base64')), '',
        );
      }
      dentro.push(`--${fora}--`);
      corpoFinal = dentro;
    }

    socket.write([...cabecalho, ...corpoFinal].join('\r\n') + '\r\n.\r\n');
    const r = await esperar();
    if (!r.startsWith('250')) throw new Error(`SMTP recusou a mensagem: ${r}`);
    await dizer('QUIT').catch(() => {});
    return { para: destinos, resposta: r };
  } finally {
    socket.end();
    socket.destroy();
  }
}

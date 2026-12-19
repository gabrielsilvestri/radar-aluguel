---
name: nova-fonte
description: Escreve uma fonte nova pro radar de aluguel, a partir do site de uma imobiliária local ou de um portal que ainda não está no radar. Use quando a pessoa disser "adiciona a imobiliária X", "o radar não pega o site Y", "tem uma imobiliária boa aqui na cidade", "/nova-fonte <url>".
---

# Fonte nova pro radar

Os portais nacionais (QuintoAndar, Viva Real, ZAP, Imovelweb, Chaves na Mão, OLX) já vêm prontos. Imobiliária local costuma ter o melhor estoque da cidade e não aparece em portal nenhum: vale uma fonte própria.

## O contrato

Uma fonte é `fontes/<id>.mjs`: roda sozinha (`node fontes/<id>.mjs`, a partir da raiz) e grava `coleta/<id>.json` pela função `grava()` de `fontes/_lib.mjs`. O cabeçalho do `_lib.mjs` lista cada campo do anúncio. Copie o jeito de um portal pronto parecido (HTML com JSON-LD: `chavesnamao.mjs`; HTML com dado embutido: `imovelweb.mjs`; API JSON: `quintoandar.mjs`).

Regras:
- leia `config.json` pelas cidades (`cfg.cidades`) e por `cfg.filtros.quartosMinimo`; filtre já na busca quando o site deixar;
- use `pega()` do `_lib.mjs` (intervalo de 500 ms entre pedidos e 3 tentativas); nunca mais rápido que isso;
- o valor em dinheiro passa por `dinheiro()`, texto por `limpa()`, garantia por `garantiasDoTexto()`;
- `id` único e estável por anúncio (o código do imóvel no site), `fonte` igual ao nome do arquivo;
- termina com a última linha do log dizendo quantos anúncios gravou; erro sai com código diferente de 0.

## Passos

1. Abra o site (busca de aluguel residencial na cidade) e descubra como a lista chega: JSON numa API (aba Network), JSON-LD no HTML, dado embutido em `<script>`, ou só HTML. Prefira nessa ordem.
2. Confira se o site responde a `fetch` do Node. Se devolver 403 ou desafio do Cloudflare, tente `curl` (veja `_glue.mjs`, que faz isso). Se nem assim, diga à pessoa que essa fonte não cede sem navegador e pare.
3. Escreva `fontes/<id>.mjs`, rode, e mostre: a última linha do log, quantos anúncios, e 3 anúncios de exemplo com bairro, área, quartos, aluguel e link. Abra 1 link pra conferir que bate com o site.
4. Acrescente `<id>` em `fontes` no `config.json` (a ordem é a prioridade quando o mesmo imóvel aparece em duas fontes: imobiliária primeiro, porque costuma ter o dado mais completo) e o nome bonito em `NOMES_FONTE` de `site/public/index.html`.
5. `node rodada.mjs --sem-fontes` e mostre quantos imóveis dessa fonte entraram na lista.

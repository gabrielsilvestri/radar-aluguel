# Radar de aluguel

Robô que varre os portais de aluguel uma vez por dia, aplica as regras da pessoa (teto do mês com tudo somado, tamanho, bairros, garantia, lista de desejos), marca risco de barulho pelo mapa, mostra numa página com mapa e trajeto até os lugares dela, e avisa por e-mail quando aparece um achado.

## Primeira coisa

**Sem `config.json` na pasta: rode a skill `/configurar` antes de qualquer outra coisa.** Ela entrevista a pessoa, grava o config, prepara o mapa, roda a primeira busca e agenda as próximas.

## O que mede sucesso

A pessoa abre a página e vê uma lista curta de imóveis que ela visitaria, com os achados no topo. Um achado novo chega no mesmo dia em que foi anunciado. Lista que repete o mesmo imóvel de duas fontes, perde fonte sem avisar ou enche de anúncio mediano não serve.

## Como roda

- `node rodada.mjs`: rodada completa (fontes 4 por vez, depois `processar`, `barulho`, `rotas`, `publicar`, `alertar`). `--sem-fontes` refaz só a lista com a coleta do disco. `--uma-por-dia` é o que o agendador usa.
- `node fontes/<id>.mjs`: uma fonte só, grava `coleta/<id>.json`.
- `node preparar.mjs`: acha no mapa a região das cidades, as caixas dos bairros e a coordenada dos lugares. Rodar depois de mudar cidade, bairro ou lugar.
- `node montar-mapa.mjs`: baixa do OpenStreetMap o que a marca de barulho usa. De vez em quando, ou quando entra bairro novo.
- `node bairros.mjs`: bairros da coleta com contagem e aluguel mediano.
- `node servir.mjs`: página local em http://localhost:4321.
- `node alertar.mjs --ver`: prévia dos e-mails em `previa-*.html`, sem mandar.

## Skills

- `/configurar`: entrevista e configuração inicial, ou mudança grande de regra.
- `/aprender`: lê gostei e descartei (com motivo) e propõe mudança de regra.
- `/nova-fonte`: escreve a fonte de uma imobiliária local.

## Armadilhas

- Viva Real, ZAP, OLX e Imovelweb barram o `fetch` do Node e respondem ao `curl` (o Cloudflare deles olha a impressão digital do TLS). Se um dia barrarem o curl também, a fonte cai e o log da rodada mostra.
- Imovelweb para na 5ª página (desafio do Cloudflare): vem parcial.
- QuintoAndar abre cada anúncio na primeira coleta (pode levar 30 min); depois o cache em `coleta/quintoandar.cache.json` deixa em 1 a 2 min. Apagar `coleta/` faz a próxima rodada demorar.
- Fonte que falha deixa valendo o `coleta/<id>.json` anterior: anúncio já alugado pode ficar na lista até a fonte voltar.
- Coordenada de anúncio vem quebrada (sem ponto decimal, sem sinal, centro do bairro): `processar.mjs` conserta pela região do `config.json` ou anula, e o barulho marca "localização aproximada" quando a rua do anúncio não confere com o ponto.
- `estado.json` guarda quem já foi visto e quem já virou alerta. Apagar ele faz a próxima rodada tratar tudo como primeira vez (sem alerta, sem "novo").
- Nominatim, Overpass e OSRM são serviços públicos e gratuitos do OpenStreetMap: respeite o intervalo de 1 consulta por segundo que os scripts já usam, e o cache.
- Na página do Cloudflare quem tem o link vê a lista. Nada de dado pessoal (nome, endereço atual, renda) na página: só anúncio e filtros.
- Credencial de e-mail só no `.env`, nunca no `config.json` (que não vai pro git, mas circula em print e conversa).
- Texto que a pessoa lê sai em português com acento e sem travessão.

---
name: configurar
description: Configura o radar de aluguel do zero por entrevista (no estilo grill-me), uma pergunta por vez, e grava o config.json, prepara o mapa, roda a primeira busca e agenda as próximas. Use quando a pessoa abrir o projeto pela primeira vez, quando não existir config.json, ou quando ela disser "configura o radar", "quero mudar a busca", "mudei de cidade", "refaz as regras", "/configurar".
---

# Configurar o radar de aluguel

Você vai entrevistar a pessoa até entender exatamente que imóvel ela quer alugar, e transformar isso no `config.json` do radar. O estilo é o do `/grill-me` (Matt Pocock): entrevista sem dó, um galho da árvore de decisão por vez, resolvendo as dependências entre as decisões.

## Como entrevistar

- **Uma pergunta por mensagem.** Nunca uma lista de perguntas.
- **Toda pergunta vem com a sua resposta recomendada** e o porquê em uma linha. A pessoa pode só dizer "pode ser".
- **Pergunta com exemplo concreto.** Em vez de "qual o orçamento?", "até quanto por mês, somando tudo? Ex.: R$ 3.500 (aluguel R$ 2.600 + condomínio R$ 600 + IPTU R$ 100 + seguro fiança R$ 200)".
- **O que dá pra descobrir sozinho, descubra em vez de perguntar.** Nome exato de bairro, quantos anúncios tem em cada bairro, preço mediano, se um endereço existe: rode os scripts (abaixo) e traga a resposta pronta.
- **Desça no porquê.** "Por que está se mudando?" muda o resto: quem foge de barulho quer a marca de barulho tirando o selo; quem quer economizar quer o selo de achado mais rígido.
- **Contradição se aponta na hora.** "3 quartos, 100 m² e até R$ 2.000 em Moinhos de Vento" quase não existe: mostre o número (`node bairros.mjs`) e pergunte o que cede.
- **Regra fechada não se reabre.** Depois que a pessoa decidiu, siga.
- Português do Brasil, palavras simples, sem jargão (nada de "bbox", "KV", "regex" pra ela).

## A árvore de decisão (nesta ordem, pulando o que já foi respondido)

1. **Cidade.** Qual cidade (ou cidades vizinhas)? Grave `cidades: [{ nome, uf, estado }]` com o nome oficial e acento.
2. **Por que se mudar e quem vai morar.** Só ela, casal, família, pet, home office. Serve pra recomendar quartos, área e o que vira bônus.
3. **Teto do mês, tudo somado.** Explique que o radar soma aluguel + condomínio + IPTU + garantia. `filtros.tetoTotal`. Pergunte se o seguro fiança entra no teto (`fianca.fator`, recomendação 0,12 do aluguel; 0 se ela não quer somar).
4. **Tamanho.** Quartos mínimos (`filtros.quartosMinimo`), área mínima em m² (`filtros.areaMinima`). Anúncio sem área: descarta ou aceita (`filtros.areaDesconhecida`, recomendação "descarta", porque anúncio sem área costuma esconder imóvel pequeno).
5. **Tipo.** Apartamento, cobertura, casa (`filtros.tipos`). Se casa entra: só em condomínio fechado? (`filtros.casaSoEmCondominio`).
6. **Garantia.** Quais servem: seguro fiança, fiança digital (CredPago, Loft e parecidos), sem garantia, caução, fiador, título de capitalização (`garantiasOk`, valores: `seguro-fianca`, `fianca-digital`, `sem-garantia`, `caucao`, `fiador`, `titulo`). Quem não tem fiador quase sempre tira `fiador`.
7. **Mobília.** `filtros.mobiliado`: `tanto-faz`, `evitar` ou `so-mobiliado`.
8. **Bairros.** Aqui vale descobrir antes de perguntar:
   - rode uma coleta rápida da cidade (`node fontes/chavesnamao.mjs` e `node fontes/olx.mjs`, cada uma leva de 1 a 3 minutos) depois de gravar um `config.json` parcial com o que já foi decidido;
   - rode `node bairros.mjs` e mostre os bairros com mais anúncios e o aluguel mediano;
   - pergunte o modo: **lista** (só os bairros escolhidos; recomendado, a lista fica curta e o mapa leve) ou **cidade inteira** menos os vetados;
   - preferidos (entra tudo que passa nos cortes), talvez (só entra com selo de achado), vetados;
   - grave a chave sem acento e minúscula (`agua verde`) em `bairros.preferidos`, `talvez`, `vetados`; o nome bonito em `bairros.nomes`; e nomes alternativos que os portais usam em `bairros.apelidos` (ex.: `"champagnat": "bigorrilho"`);
   - bairro que só vale num pedaço ("só perto do shopping X"): `bairros.restricoes["chave"] = { nome, endereco, raioKm }`.
9. **Lista de desejos (bônus).** Mostre o catálogo e pergunte quais contam: `moderno`, `porcelanato`, `janela`, `ar`, `portaria`, `sol`, `elevador`, `piscina`, `pet`, `silencio`, `garagem`, `amplo` (`bonus.ativos`; `bonus.areaAmplo` em m²). O que ela pedir e não estiver no catálogo vira `bonus.extras` com as palavras que o anúncio usaria (sem acento). O que ela detesta mas não elimina vira `bonus.penalidades` (ex.: piso de taco).
10. **Barulho.** Liga a marca de barulho (tipo da rua e o que tem em volta, pelo OpenStreetMap)? Risco alto tira o selo de achado? (`barulho.ativo`, `barulho.tiraSelo`). Nunca descarta imóvel por barulho: é aviso pra visita.
11. **Lugares que importam.** Trabalho, faculdade, academia, escola dos filhos, casa da mãe. Para cada um: nome, uma letra pro mapa, endereço completo e como vai (`carro`, `a pé` ou `auto`, que vai a pé até `aPeAteM` metros). Grava em `pontos` com `lat` e `lng` nulos; o `preparar.mjs` acha a coordenada.
12. **Mercado.** Mostrar o supermercado mais perto de cada imóvel? Alguma rede específica? (`mercado.ativo`, `mercado.marcas`).
13. **Selo de achado.** Explique a régua: custo por m² no terço mais barato da lista dos preferidos e pelo menos N bônus. Recomende `achado.bonusMinimo` 2 ou 3 conforme o tamanho da lista de desejos.
14. **Página.** `local` (recomendado pra começar: `node servir.mjs` abre no computador, sem conta nenhuma) ou `cloudflare` (link fechado pra abrir no celular e dividir com quem vai morar junto; precisa de conta gratuita no Cloudflare). Se `cloudflare`, siga "Página no Cloudflare" no README.
15. **E-mail.** Quer receber o achado na hora e um resumo por dia? Quem recebe (`email.para`). Se sim, ajude a criar a senha de app do Gmail e grave no `.env` (`RADAR_SMTP_USUARIO`, `RADAR_SMTP_SENHA`). Credencial nunca vai no `config.json` nem no chat de volta.
16. **Horário.** Uma rodada por dia em que horário? (recomendação: 8h; o radar só roda uma vez por dia mesmo que o agendador dispare de novo).

`nome` do radar: pergunte só se ela quiser personalizar (ex.: "Apê novo da Ana"); padrão "Radar de aluguel".

## Depois da entrevista

1. Mostre o resumo das regras em tópicos curtos e peça o ok. Ajuste o que ela corrigir.
2. Grave `config.json` a partir do `config.exemplo.json` (mesma estrutura, sem os campos `_leia` e `nota`).
3. `node preparar.mjs`. Mostre o endereço que o mapa achou pra cada lugar (`enderecoAchado`) e confirme. Endereço errado: corrija o texto e rode de novo, ou ponha `lat` e `lng` à mão. Repasse os avisos de bairro não achado.
4. `node montar-mapa.mjs` (de 1 a 10 minutos, conforme o número de bairros).
5. Primeira rodada: `node rodada.mjs`. Avise antes: o QuintoAndar abre cada anúncio na primeira vez e pode levar uns 30 minutos; as próximas levam 1 a 2. Se ela tiver pressa, rode primeiro sem ele (tire `quintoandar` de `fontes`, rode, depois devolva).
6. Mostre a última linha de `rodada.log` e os totais (`processado.json`, campo `totais` e `descartes`). Se quase tudo caiu num corte só (ex.: "acima do teto"), mostre isso e pergunte se a regra fica.
7. Página: `node servir.mjs` e abra http://localhost:4321 (ou o link do Cloudflare).
8. Agende a rodada diária no horário escolhido:
   - Windows: `schtasks /Create /TN "radar-aluguel" /SC DAILY /ST 08:00 /TR "cmd /c cd /d \"<pasta>\" && node rodada.mjs --uma-por-dia" /F`
   - macOS e Linux: `crontab -e` com `0 8 * * * cd "<pasta>" && node rodada.mjs --uma-por-dia >> rodada.log 2>&1`
   Confirme listando a tarefa (`schtasks /Query /TN radar-aluguel` ou `crontab -l`).
9. Se o e-mail estiver ligado: `node alertar.mjs --teste` manda as prévias só pro primeiro endereço. Peça pra ela confirmar que chegou.

## Mudança depois

Pedido de mudar uma regra ("aumenta o teto", "tira esse bairro") não refaz a entrevista: mude o campo, rode `node preparar.mjs` se mexeu em bairro, cidade ou lugar (e `node montar-mapa.mjs` se entrou bairro novo), e `node rodada.mjs --sem-fontes` pra refazer a lista com a coleta que já está no disco.

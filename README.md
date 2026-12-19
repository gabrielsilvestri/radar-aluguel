# Radar de aluguel

Um robô que procura apartamento pra alugar por você, todo dia, em qualquer cidade do Brasil. Você não preenche formulário: abre o projeto no [Claude Code](https://claude.com/claude-code), digita `/configurar` e ele te entrevista até entender o que você quer.

**O que ele faz**

- Varre QuintoAndar, Viva Real, ZAP, Imovelweb, Chaves na Mão e OLX uma vez por dia.
- Junta o mesmo imóvel anunciado em vários portais num card só.
- Calcula o custo de verdade do mês: aluguel + condomínio + IPTU + garantia. O teto vale pra soma.
- Corta o que não serve pra você (tamanho, quartos, bairro, garantia, mobília, casa fora de condomínio).
- Dá ponto pelo que você quer (porcelanato, sol, varanda, portaria, o que você disser) e tira pelo que você detesta.
- Marca o **achado**: entre os mais baratos por m² da sua lista e com o que você pediu.
- Avisa **risco de barulho** pelo mapa: se o prédio fica em avenida, corredor de ônibus, ou perto de bar, quadra, escola, igreja.
- Mostra cada imóvel num mapa com o trajeto até o seu trabalho, faculdade, academia e o mercado mais perto.
- Página com **Gostei** e **Descartar**. Descartar pede o motivo, e o `/aprender` usa os motivos pra ajustar as regras.
- E-mail na hora quando aparece um achado, e um resumo por dia (opcional).

## Como começar

Precisa de [Node.js 18+](https://nodejs.org), `curl` (já vem no Windows 10+, macOS e Linux) e o Claude Code.

```bash
git clone https://github.com/gabrielsilvestri/radar-aluguel.git
cd radar-aluguel
claude
```

Dentro do Claude Code:

```
/configurar
```

A entrevista leva uns 15 minutos. Uma pergunta por vez, cada uma com uma resposta recomendada: dá pra ir só aceitando. Antes de perguntar de bairro, ele faz uma busca rápida na sua cidade e te mostra quais bairros têm mais anúncio e quanto custam.

No fim ele grava o `config.json`, monta o mapa da região, roda a primeira busca, abre a página e agenda a busca diária.

## A página

Padrão: no seu computador, sem conta em lugar nenhum.

```bash
node servir.mjs
```

Abre em http://localhost:4321. Gostei e descartei ficam salvos em `votos.json`.

### Página no Cloudflare (opcional)

Pra abrir no celular e dividir com quem vai morar junto. Precisa de uma conta gratuita no Cloudflare.

1. `cd site` e copie `wrangler.exemplo.jsonc` pra `wrangler.jsonc`, trocando o sufixo do nome por algo aleatório (o link fica fechado: só abre pra quem tem o endereço).
2. `npx wrangler@4 login`
3. `npx wrangler@4 kv namespace create radar-aluguel-kv` e cole o id no `wrangler.jsonc`.
4. `npx wrangler@4 deploy`
5. No `config.json`: `"pagina": { "modo": "cloudflare", "url": "<o link que o deploy mostrou>" }`.

A cada rodada o `publicar.mjs` manda a lista pro Cloudflare e traz os votos de volta.

## E-mail (opcional)

Copie `.env.exemplo` pra `.env` e preencha com o seu Gmail e uma [senha de app](https://myaccount.google.com/apppasswords). No `config.json`, `"email": { "ativo": true, "para": ["voce@gmail.com"] }`. Teste com `node alertar.mjs --teste`.

## Comandos

| comando | o que faz |
|---|---|
| `node rodada.mjs` | busca completa: portais, lista, barulho, rotas, página e e-mail |
| `node rodada.mjs --sem-fontes` | refaz só a lista com o que já foi coletado (depois de mudar uma regra) |
| `node servir.mjs` | abre a página local |
| `node bairros.mjs` | bairros com mais anúncio e o aluguel mediano |
| `node preparar.mjs` | acha no mapa a cidade, os bairros e os seus lugares |
| `node montar-mapa.mjs` | baixa o mapa de barulho da região (OpenStreetMap) |
| `node alertar.mjs --ver` | prévia dos e-mails em HTML, sem mandar |

## Skills do Claude Code

| skill | quando usar |
|---|---|
| `/configurar` | primeira vez, ou mudança grande (outra cidade, outro orçamento) |
| `/aprender` | depois de marcar uns gostei e descartei: ele propõe ajuste de regra com número |
| `/nova-fonte` | pra incluir o site de uma imobiliária da sua cidade |

Mudança pequena não precisa de skill: "aumenta o teto pra 4.000", "tira o Centro", "acrescenta varanda na lista de desejos".

## Bom saber

- Os portais mudam. Quando um deles muda o site, a fonte cai, o log da rodada mostra e a página segue com a última lista dele. O Claude Code conserta a fonte se você pedir.
- A primeira busca do QuintoAndar pode levar uns 30 minutos (ele abre cada anúncio). As próximas levam 1 a 2.
- Imovelweb vem parcial (o site bloqueia a partir da 5ª página).
- O risco de barulho é estimado pelo mapa. É um aviso pra olhar na visita, não uma certeza. O tempo de carro é sem trânsito: o link "rota no Google Maps" de cada card dá o tempo real.
- Mapa, endereço e rotas usam os serviços públicos do OpenStreetMap (Nominatim, Overpass, OSRM). Os scripts respeitam o limite de uma consulta por segundo e guardam cache.
- Uso pessoal: o robô faz uma busca por dia, no ritmo de uma pessoa navegando. Respeite os termos de uso de cada portal.

## Créditos

A entrevista do `/configurar` segue o estilo do [`/grill-me`](https://github.com/mattpocock/skills) do Matt Pocock. Mapa © colaboradores do [OpenStreetMap](https://www.openstreetmap.org/copyright).

Licença MIT.

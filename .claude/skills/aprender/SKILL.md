---
name: aprender
description: Lê os imóveis que a pessoa marcou como "gostei" e "descartei" (com o motivo) na página do radar e propõe mudanças de regra no config.json. Use quando ela disser "aprende com os descartes", "o radar tá trazendo coisa que eu não quero", "ajusta as regras com o que eu marquei", "/aprender", ou chegar o e-mail semanal dos motivos.
---

# Aprender com o que a pessoa marcou

Os votos ficam em `votos.json` (chave do imóvel, `voto`, `em` e, no descarte, `motivo: { tags, texto }`). No modo Cloudflare, rode `node publicar.mjs` antes pra trazer os votos mais novos. Os dados de cada imóvel estão em `processado.json` (procure pela `chave`).

## Passos

1. Junte os votos com os imóveis: para cada descarte, o bairro, custo total, área, quartos, andar, bônus, risco de barulho e o motivo. Para cada "gostei", o mesmo.
2. Ache padrões com número, não impressão:
   - motivo que se repete (ex.: "Barulho" em 7 de 12 descartes, 6 deles com via "avenida");
   - corte que deixaria de fora os descartados sem tirar os "gostei" (ex.: todo descarte por "Pequeno" tem menos de 75 m² e nenhum "gostei" tem);
   - bairro com muito descarte e nenhum "gostei";
   - o que os "gostei" têm em comum e ainda não é bônus.
3. Proponha no máximo 3 mudanças, cada uma com:
   - o campo do `config.json` e o valor novo;
   - a prova (quantos descartes ela explica, e que nenhum "gostei" sai por causa dela);
   - quantos imóveis da lista atual sairiam ou mudariam de posição.
4. Pergunte uma mudança por vez, com a sua recomendação. **Nada muda sem o ok da pessoa.**
5. Aplicada a mudança, rode `node rodada.mjs --sem-fontes` e mostre o antes e depois dos totais.

Texto livre do motivo é o mais valioso: leia todos. Motivo que não vira regra (ex.: "cozinha feia") vira bônus ou penalidade por palavra, se o anúncio costuma dizer isso.

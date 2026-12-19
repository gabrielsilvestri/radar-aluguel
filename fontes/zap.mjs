// ZAP Imóveis: aluguel nas cidades e com o mínimo de quartos do config.json, pela glue-api (ver _glue.mjs).
// Uso, a partir da raiz do projeto: node fontes/zap.mjs
import { coleta } from './_glue.mjs';

await coleta({ id: 'zap', host: 'www.zapimoveis.com.br', api: 'https://glue-api.zapimoveis.com.br', portal: 'ZAP' });

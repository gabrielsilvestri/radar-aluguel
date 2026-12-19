// Viva Real: aluguel nas cidades e com o mínimo de quartos do config.json, pela glue-api (ver _glue.mjs).
// Uso, a partir da raiz do projeto: node fontes/vivareal.mjs
import { coleta } from './_glue.mjs';

await coleta({ id: 'vivareal', host: 'www.vivareal.com.br', api: 'https://glue-api.vivareal.com', portal: 'VIVAREAL' });

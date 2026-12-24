// Confere que a interface gerada não depende de nada embutido no HTML, que a CSP de vercel.json bloquearia:
// scripts e estilos embutidos ou atributos de evento (onclick=...). Roda depois do build (CI e Vercel).
import { readFileSync } from 'node:fs';

const html = readFileSync('dist/web/index.html', 'utf8');
const problems = [];
for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)) {
  if (!/\bsrc=/.test(match[1]) && match[2].trim() !== '') problems.push('script embutido no index.html');
}
if (/<style\b/i.test(html)) problems.push('<style> embutido no index.html');
if (/\son[a-z]+=/i.test(html)) problems.push('atributo de evento (on...=) no index.html');

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const csp = vercel.headers?.flatMap((rule) => rule.headers).find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
if (!csp.includes("script-src 'self'") || csp.includes('unsafe-inline') || csp.includes('unsafe-eval')) {
  problems.push('a CSP de vercel.json precisa ter script-src \'self\' e nada de unsafe-inline/unsafe-eval');
}

if (problems.length > 0) {
  console.error(`CSP: ${problems.join('; ')}.`);
  process.exit(1);
}
console.log('CSP: interface sem conteúdo embutido.');

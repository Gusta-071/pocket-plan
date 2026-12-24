/**
 * O driver do Postgres (pg) já trata `sslmode=require` (o que o Neon entrega) como `verify-full`:
 * conexão criptografada e certificado conferido. Ele só avisa, a cada conexão, que o nome vai mudar.
 * Escrever `verify-full` explicitamente mantém o mesmo comportamento e tira o aviso dos registros.
 */
export function withExplicitSslMode(connectionString: string): string {
  return connectionString.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/, '$1verify-full');
}

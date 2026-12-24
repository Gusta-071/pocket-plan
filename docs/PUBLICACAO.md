# Publicação — Pocket Plan online

Passo a passo para colocar o app no ar de graça: a interface e a API na **Vercel** e o banco PostgreSQL no **Neon**, os dois em São Paulo. O código já está preparado ([vercel.json](../vercel.json), [api/index.ts](../api/index.ts)). O que falta são as contas e a configuração.

Tempo estimado: 30 a 40 minutos.

## 1. Contas

- **Vercel:** crie a conta em https://vercel.com entrando com o GitHub (plano Hobby, gratuito).
- **Neon:** não precisa criar à parte. O banco é criado pela própria Vercel no passo 4, com a conta do Neon ligada a ela.
- **Gmail:** o app envia os e-mails (confirmação, recuperação de senha e avisos de segurança) por uma conta Gmail. Ela precisa ter a verificação em duas etapas do Google ativada.

## 2. Senha de app do Gmail

O app não usa a sua senha do Google. Ele usa uma **senha de app**, que só serve para enviar e-mails e pode ser revogada a qualquer momento.

1. Abra https://myaccount.google.com/apppasswords.
2. Crie uma senha com o nome "Pocket Plan".
3. Anote as 16 letras que aparecem. Elas só são mostradas uma vez.

## 3. Chave de criptografia

Ela protege as chaves da verificação em duas etapas guardadas no banco. Gere uma no terminal, na pasta do projeto:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Guarde o resultado num lugar seguro, por exemplo num gerenciador de senhas. **Se essa chave for perdida ou trocada, quem tem a verificação em duas etapas ativada não consegue mais entrar.**

## 4. Projeto na Vercel

1. Em https://vercel.com/new, importe o repositório `pocket-plan` do GitHub.
2. Em **Framework Preset**, deixe **Other**. Os comandos de build vêm do `vercel.json`, então não mude nada em Build and Output Settings.
3. Antes de publicar, abra **Environment Variables** e cadastre as variáveis da tabela abaixo, para todos os ambientes.

| Variável | Valor |
| --- | --- |
| `APP_URL` | O endereço do app, com `https://`. Na primeira vez, use `https://pocket-plan.vercel.app` (ou o nome que a Vercel sugerir) e corrija depois, se mudar. |
| `REGISTRATION_ALLOWLIST` | Os e-mails que podem criar conta, separados por vírgula. Exemplo: `voce@gmail.com, familia@gmail.com` |
| `TRUST_PROXY` | `1` |
| `ENCRYPTION_KEY` | A chave gerada no passo 3 |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `465` |
| `SMTP_SECURE` | `true` |
| `SMTP_USER` | O seu endereço do Gmail |
| `SMTP_PASS` | A senha de app do passo 2, sem espaços |
| `SMTP_FROM` | `Pocket Plan <seu-endereco@gmail.com>` |

**Não cadastre** estas variáveis:
- `NODE_ENV`: a Vercel já indica a produção, e com ela o build perderia ferramentas de que precisa.
- `RATE_LIMIT` e `BREACHED_PASSWORD_CHECK`: desligá-las não é aceito em produção.
- `AI_URL`: o assistente fica desativado online.

4. Clique em **Deploy**. A primeira publicação vai **falhar**, porque ainda não há banco. É esperado.
5. No projeto, abra **Storage → Create Database → Neon**, escolha a região **São Paulo (sa-east-1)** e ligue o banco ao projeto. A integração cadastra sozinha as variáveis `DATABASE_URL` (conexão do app, pelo pool) e `DATABASE_URL_UNPOOLED` (conexão direta, usada pelas migrations).
6. Em **Settings → Functions**, confirme que a região é **São Paulo (gru1)**. O `vercel.json` já pede essa região.
7. Em **Deployments**, abra o último deploy e use **Redeploy**. O build agora cria as tabelas no banco (`prisma migrate deploy`) e publica o app.
8. Se o endereço final for diferente do que você pôs em `APP_URL`, corrija a variável e faça **Redeploy** de novo.

Se a configuração estiver incompleta, a API não sobe e os registros mostram o que falta: abra **Logs** no projeto e procure "não pode iniciar em produção".

## 5. Conferir se ficou tudo certo

Faça estas conferências logo depois de publicar:

1. **API e banco:** abra `https://SEU-ENDERECO/api/health`. A resposta deve ser `{"status":"ok","database":"ok"}`.
2. **Cabeçalhos de segurança:** no terminal, rode `curl -I https://SEU-ENDERECO/`. A resposta deve ter `content-security-policy` e `strict-transport-security`.
3. **Interface:** abra o app. Se a tela ficar em branco, abra o console do navegador (F12): uma mensagem com "Content Security Policy" indica que algo foi bloqueado pela CSP. Me mande a mensagem.
4. **Cadastro restrito:** tente criar uma conta com um e-mail fora da lista. A resposta deve ser "O cadastro está restrito a convidados".
5. **Sua conta:** crie a conta com o seu e-mail e confirme que o e-mail de confirmação chega. Olhe também a caixa de spam.
6. **IP real (limite por IP):** rode este comando:

   ```sh
   curl -X POST https://SEU-ENDERECO/api/auth/login -H "Content-Type: application/json" -H "X-Forwarded-For: 1.2.3.4" -d "{\"email\":\"teste@exemplo.com\",\"password\":\"x\"}"
   ```

   Depois, em **Logs**, procure a linha `INVALID_CREDENTIALS`. O `ip` dela precisa ser o seu IP verdadeiro, e não `1.2.3.4`. Se aparecer `1.2.3.4`, me avise antes de continuar usando o app, porque o limite por IP estaria vulnerável.
7. **Verificação em duas etapas:** em Ajustes → Senha e segurança, ative com o seu celular, saia e entre de novo com o código.

## 6. Instalar no celular

Com o app publicado, abra o endereço no **Safari** do iPhone, toque em **Compartilhar → Adicionar à Tela de Início** e entre com a sua conta no app instalado. No Android, use o menu do Chrome → **Instalar app**. O passo a passo também está no app, em Ajustes → Instalar no celular.

Para testar o modo sem internet (RN-87): com o app aberto, ative o modo avião, faça um lançamento (ele aparece com ⏳ em "Neste aparelho"), desative o modo avião e veja a faixa do topo mostrar "✓ 1 lançamento enviado".

## 7. Backup

O Neon guarda o histórico do banco e permite restaurá-lo a um momento anterior. A janela de restauração do plano gratuito é curta, então confira o prazo atual no painel do Neon. Para ter uma cópia sua, com o Docker aberto, rode:

```sh
docker run --rm postgres:17-alpine pg_dump "COLE-AQUI-A-DATABASE_URL_UNPOOLED" > backup-pocket-plan.sql
```

Guarde o arquivo num lugar seguro: ele contém todos os seus dados financeiros.

## 8. Depois de publicado

- **Atualizações:** cada push na `main` publica o app de novo, e as migrations novas são aplicadas no build.
- **Prévias:** cada pull request ganha um endereço de prévia. Nas prévias, as migrations **não** rodam, para que um pull request não altere o banco de produção.
- **Limites do plano gratuito:** são folgados para uso pessoal. O Neon tem 1 GB de banco e pausa quando fica sem uso; a primeira requisição depois disso demora um pouco mais, enquanto ele acorda. A Vercel tem 1 milhão de requisições por mês.
- **Nova pessoa da casa:** acrescente o e-mail dela em `REGISTRATION_ALLOWLIST` e faça Redeploy.

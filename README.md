# Hub-atalhos

Hub de atalhos internos (Hub / Ferramenta de Atalhos / FA).
Qualquer pessoa com o link vê os atalhos. Só administradores editam, com uma senha única de admin.

## Estrutura

- `site/` — front-end estático (HTML/CSS/JS puro, sem build), deploy no Render.
- `worker/` — Cloudflare Worker: único ponto com acesso ao Cloudflare KV e quem valida a senha.

## Como funciona o login de admin

1. O admin clica em "Admin" e digita a senha.
2. A página envia a senha ao Worker (`POST /login`). Se bater com o segredo `ADMIN_SENHA`, o Worker devolve um token que vale 8 horas.
3. A página guarda só o token (em `sessionStorage`, some ao fechar a aba). A senha não fica salva.
4. Toda gravação (`POST /atalhos`) exige o token; o Worker valida a cada chamada. Esconder botões na página é só aparência.

Proteções: o token é assinado com a própria senha (trocar a senha derruba todas as sessões);
5 senhas erradas seguidas bloqueiam o IP por 15 minutos.

Limite conhecido: a senha é única, então o Hub não registra quem editou.
Quando um admin sair, troque a senha.

## Configuração

No painel do Cloudflare → Worker `hub-atalhos-worker` → Configurações → "Variáveis e segredos":
adicionar o **Segredo** `ADMIN_SENHA` (use 12+ caracteres). Para trocar a senha, edite o segredo — sem deploy.

## Rodar localmente

`site/` não precisa de build: servir a pasta (ex: `python -m http.server 8000` dentro de `site/`).
Para testar local, adicione `http://localhost:8000` em `ORIGENS_PERMITIDAS` no `worker/index.js`.

## Deploy

- **site/** — Render Static Site, Publish Directory `site`, sem build command.
- **worker/** — Cloudflare Workers Builds ligado a este repositório (diretório raiz `/worker`, comando `npx wrangler deploy`).
  O binding do KV vem do `wrangler.toml`. O segredo `ADMIN_SENHA` persiste entre deploys.

## Rotas do Worker

- `GET /atalhos` — lista (aberta).
- `POST /login` — `{ senha }` → `{ token, exp }`. 401 senha errada, 429 bloqueado por tentativas.
- `GET /eu` — 200 se o token ainda vale, 401 se não.
- `POST /atalhos` — grava a lista inteira. 401 sessão inválida/expirada, 409 versão antiga, 400 dados inválidos.

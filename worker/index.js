// worker/index.js — Cloudflare Worker.
//
// Único lugar do projeto com acesso ao Cloudflare KV. A página nunca fala
// direto com o KV.
//
// Rotas:
//   GET  /atalhos  -> lista os atalhos. Aberta (qualquer pessoa com o link).
//   POST /login    -> recebe { senha }; se bater com o segredo ADMIN_SENHA,
//                     devolve um token de sessão (vale 8 horas).
//   GET  /eu       -> diz se o token enviado ainda vale.
//   POST /atalhos  -> salva a lista inteira. Exige token de sessão válido.
//                     Checa versão (409).
//
// Segurança:
//   - A senha nunca fica na página nem no navegador: só o token (que expira).
//   - O token é assinado (HMAC) com a própria ADMIN_SENHA. Trocar a senha
//     invalida na hora todas as sessões abertas.
//   - Erros de senha são limitados por IP (5 erros -> bloqueio de 15 min).
//
// Configuração: Segredo (painel Cloudflare) ADMIN_SENHA.

const CHAVE_KV = 'atalhos:lista';
const MAX_ATALHOS = 500;
const SESSAO_SEGUNDOS = 8 * 60 * 60;
const MAX_ERROS = 5;
const BLOQUEIO_SEGUNDOS = 15 * 60;

const ORIGENS_PERMITIDAS = [
  'https://hub-atalhos.onrender.com',
];

function corsHeaders(origin) {
  const permitido = ORIGENS_PERMITIDAS.includes(origin);
  return {
    'Access-Control-Allow-Origin': permitido ? origin : ORIGENS_PERMITIDAS[0],
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
}

// ---------- Senha e sessão ----------

const enc = new TextEncoder();

function paraBase64url(bytes) {
  let bin = '';
  new Uint8Array(bytes).forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deBase64url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function chaveHmac(env) {
  return crypto.subtle.importKey(
    'raw', enc.encode(env.ADMIN_SENHA), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
  );
}

// Comparação sem vazar, pelo tempo de resposta, quantos caracteres bateram.
async function senhaConfere(informada, env) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(informada)),
    crypto.subtle.digest('SHA-256', enc.encode(env.ADMIN_SENHA)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function criarToken(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSAO_SEGUNDOS;
  const assinatura = await crypto.subtle.sign('HMAC', await chaveHmac(env), enc.encode(String(exp)));
  return { token: `${exp}.${paraBase64url(assinatura)}`, exp };
}

async function tokenValido(token, env) {
  try {
    if (!env.ADMIN_SENHA) return false;
    const [expTxt, assinaturaTxt] = (token || '').split('.');
    const exp = Number(expTxt);
    if (!exp || !assinaturaTxt || exp < Math.floor(Date.now() / 1000)) return false;
    return await crypto.subtle.verify(
      'HMAC', await chaveHmac(env), deBase64url(assinaturaTxt), enc.encode(String(exp))
    );
  } catch (e) {
    return false;
  }
}

function extrairToken(request) {
  const h = request.headers.get('Authorization') || '';
  return h.replace(/^Bearer\s+/i, '').trim();
}

// Limite de tentativas por IP, guardado no próprio KV com validade automática.
async function tentativasDoIp(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
  const chave = `tentativas:${ip}`;
  const valor = parseInt((await env.ATALHOS_KV.get(chave)) || '0', 10);
  return { chave, valor };
}

// ---------- Validação dos dados ----------

function atalhosValidos(atalhos) {
  if (!Array.isArray(atalhos) || atalhos.length > MAX_ATALHOS) return false;
  return atalhos.every((a) => {
    if (!a || typeof a.id !== 'string' || typeof a.nome !== 'string' || typeof a.url !== 'string') return false;
    if (a.nome.length > 120 || a.url.length > 2000) return false;
    try {
      const u = new URL(a.url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      if (a.icone) {
        const i = new URL(a.icone);
        if (i.protocol !== 'https:' && i.protocol !== 'http:') return false;
      }
    } catch (e) {
      return false;
    }
    return true;
  });
}

// ---------- Rotas ----------

async function lerLista(env) {
  const raw = await env.ATALHOS_KV.get(CHAVE_KV);
  return raw ? JSON.parse(raw) : { atalhos: [], versao: null };
}

async function handleGet(env) {
  return Response.json(await lerLista(env));
}

async function handleLogin(request, env) {
  if (!env.ADMIN_SENHA) {
    return Response.json({ detail: 'Login não configurado no servidor.' }, { status: 503 });
  }
  const { chave, valor } = await tentativasDoIp(request, env);
  if (valor >= MAX_ERROS) {
    return Response.json(
      { detail: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' },
      { status: 429 }
    );
  }

  let senha = '';
  try {
    senha = String((await request.json()).senha || '');
  } catch (e) { /* corpo inválido conta como senha errada */ }

  if (!senha || !(await senhaConfere(senha, env))) {
    await env.ATALHOS_KV.put(chave, String(valor + 1), { expirationTtl: BLOQUEIO_SEGUNDOS });
    return Response.json({ detail: 'Senha incorreta.' }, { status: 401 });
  }

  if (valor > 0) await env.ATALHOS_KV.delete(chave);
  return Response.json(await criarToken(env));
}

async function handleEu(request, env) {
  if (!(await tokenValido(extrairToken(request), env))) {
    return Response.json({ detail: 'Sessão inválida ou expirada.' }, { status: 401 });
  }
  return Response.json({ admin: true });
}

async function handlePost(request, env) {
  if (!(await tokenValido(extrairToken(request), env))) {
    return Response.json({ detail: 'Sessão inválida ou expirada.' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return Response.json({ detail: 'Corpo inválido.' }, { status: 400 });
  }
  const { atalhos, versao } = body || {};
  if (!atalhosValidos(atalhos)) {
    return Response.json({ detail: 'Lista de atalhos inválida.' }, { status: 400 });
  }

  const atual = await lerLista(env);
  if (atual.versao && atual.versao !== versao) {
    return Response.json(
      { detail: 'A lista foi alterada por outra pessoa. Recarregue antes de salvar.' },
      { status: 409 }
    );
  }

  const novaVersao = crypto.randomUUID();
  await env.ATALHOS_KV.put(CHAVE_KV, JSON.stringify({ atalhos, versao: novaVersao }));
  return Response.json({ versao: novaVersao });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers });
    }

    let resposta;
    if (url.pathname === '/atalhos' && request.method === 'GET') {
      resposta = await handleGet(env);
    } else if (url.pathname === '/atalhos' && request.method === 'POST') {
      resposta = await handlePost(request, env);
    } else if (url.pathname === '/login' && request.method === 'POST') {
      resposta = await handleLogin(request, env);
    } else if (url.pathname === '/eu' && request.method === 'GET') {
      resposta = await handleEu(request, env);
    } else {
      resposta = new Response('Not found', { status: 404 });
    }

    Object.entries(headers).forEach(([k, v]) => resposta.headers.set(k, v));
    return resposta;
  },
};

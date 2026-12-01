// kv.js — TODA comunicação com os atalhos passa pelo Worker.
// Este arquivo NUNCA fala direto com o Cloudflare KV.

const Kv = (() => {
  // Leitura aberta: não exige login.
  async function listar() {
    const resp = await fetch(`${CONFIG.WORKER_BASE_URL}/atalhos`);
    if (!resp.ok) throw new Error('Não foi possível carregar os atalhos.');
    return resp.json(); // { atalhos: [...], versao: "..." }
  }

  // Escrita: o Worker revalida o token de sessão a cada
  // chamada, e compara a versão pra detectar edição concorrente.
  async function salvar(atalhos, versaoConhecida) {
    const resp = await fetch(`${CONFIG.WORKER_BASE_URL}/atalhos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Auth.getToken()}`,
      },
      body: JSON.stringify({ atalhos, versao: versaoConhecida }),
    });

    if (resp.status === 401) {
      throw new SessionExpiredError('Sua sessão expirou. Entre de novo como administrador e repita a alteração.');
    }
    if (resp.status === 409) {
      throw new VersionConflictError('A lista foi alterada por outra pessoa. Recarregue antes de salvar.');
    }
    if (resp.status === 403) {
      throw new Error('Você não tem permissão de administrador para editar.');
    }
    if (!resp.ok) {
      throw new Error('Não foi possível salvar os atalhos.');
    }
    return resp.json(); // { versao: "nova-versao" }
  }

  return { listar, salvar };
})();

class VersionConflictError extends Error {}
class SessionExpiredError extends Error {}

// auth.js — ÚNICO arquivo que sabe como o admin se identifica (hoje: senha única).
// O resto do código só usa: iniciar, entrar, logout, getToken, isAdmin, isLoggedIn.
// Trocar o método de login no futuro = reescrever só este arquivo.
//
// Só quem edita precisa entrar; ver a lista é aberto.
// A senha NÃO fica guardada: o Worker devolve um token que vale 8 horas e fica
// em sessionStorage (some ao fechar a aba). Quem valida o token é sempre o Worker.

const Auth = (() => {
  let token = null;
  let aoMudar = () => {};

  function salvar(t, exp) {
    try { sessionStorage.setItem(CONFIG.TOKEN_STORAGE_KEY, JSON.stringify({ t, exp })); } catch (e) { /* ignora */ }
  }
  function ler() {
    try { return JSON.parse(sessionStorage.getItem(CONFIG.TOKEN_STORAGE_KEY)); } catch (e) { return null; }
  }
  function apagar() {
    try { sessionStorage.removeItem(CONFIG.TOKEN_STORAGE_KEY); } catch (e) { /* ignora */ }
  }

  async function entrar(senha) {
    const resp = await fetch(`${CONFIG.WORKER_BASE_URL}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha }),
    });
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new AuthError(dados.detail || 'Não foi possível entrar.');
    token = dados.token;
    salvar(dados.token, dados.exp);
    aoMudar();
  }

  function logout() {
    token = null;
    apagar();
    aoMudar();
  }

  // aoMudarCallback é chamado sempre que o estado de login muda.
  async function iniciar(aoMudarCallback) {
    aoMudar = aoMudarCallback;
    const guardado = ler();
    if (!guardado || !guardado.exp || guardado.exp * 1000 < Date.now() + 5000) {
      apagar();
      return;
    }
    // Confirma com o Worker (a senha pode ter sido trocada desde então).
    try {
      const resp = await fetch(`${CONFIG.WORKER_BASE_URL}/eu`, {
        headers: { Authorization: `Bearer ${guardado.t}` },
      });
      if (!resp.ok) throw new Error('inválido');
      token = guardado.t;
      aoMudar();
    } catch (e) {
      apagar();
    }
  }

  return {
    iniciar,
    entrar,
    logout,
    getToken: () => token,
    isAdmin: () => !!token,
    isLoggedIn: () => !!token,
  };
})();

class AuthError extends Error {}

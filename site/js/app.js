// app.js — busca, renderização e o "cimento" entre auth.js, kv.js e layout.js.
// Não fala direto com o Worker de login nem com o KV — só usa o que os outros módulos expõem.

let atalhosAtuais = [];
let versaoAtual = null;

// ---------- Utilidades ----------

function esc(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// Só aceita http(s) — evita links "javascript:" mesmo se vierem do KV.
function urlSegura(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch (e) {
    return null;
  }
}

function faviconAutomatico(url) {
  const u = urlSegura(url);
  return u ? `https://icons.duckduckgo.com/ip3/${u.hostname}.ico` : '';
}

// Ícone customizado tem prioridade sobre o favicon automático.
function iconeExibido(atalho) {
  const custom = atalho.icone && atalho.icone.trim() ? atalho.icone.trim() : '';
  return custom && urlSegura(custom) ? custom : faviconAutomatico(atalho.url);
}

function ordenarAtalhos(atalhos) {
  return [...atalhos].sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || a.nome.localeCompare(b.nome));
}

function filtrarAtalhos(atalhos, termo) {
  if (!termo) return atalhos;
  const t = termo.toLowerCase();
  return atalhos.filter((a) => a.nome.toLowerCase().includes(t) || a.url.toLowerCase().includes(t));
}

function mostrarAviso(msg) {
  const el = document.querySelector('#aviso-admin');
  el.textContent = msg || '';
  el.style.display = msg ? 'block' : 'none';
}

// ---------- Renderização ----------

function renderizarAtalhos() {
  const termo = document.querySelector('#busca').value.trim();
  const lista = filtrarAtalhos(ordenarAtalhos(atalhosAtuais), termo);
  const container = document.querySelector('#lista-atalhos');
  const admin = Auth.isAdmin();

  container.innerHTML = '';
  container.classList.toggle('vazio', lista.length === 0);

  if (lista.length === 0) {
    container.innerHTML = '<p class="mensagem-vazia">Nenhum atalho encontrado.</p>';
    return;
  }

  lista.forEach((atalho) => {
    const u = urlSegura(atalho.url);
    const item = document.createElement('div');
    item.className = 'atalho-item';
    item.innerHTML = `
      <a href="${u ? esc(u.href) : '#'}" target="_blank" rel="noopener" class="atalho-link">
        <img src="${esc(iconeExibido(atalho))}" alt="" class="atalho-icone" loading="lazy">
        <span class="atalho-nome">${esc(atalho.nome)}</span>
        <span class="atalho-dominio">${esc(u ? u.hostname : '')}</span>
      </a>
      ${admin ? `
        <div class="atalho-acoes">
          <button class="atalho-editar" data-id="${esc(atalho.id)}" title="Editar">✎</button>
          <button class="atalho-excluir" data-id="${esc(atalho.id)}" title="Excluir">✕</button>
        </div>
      ` : ''}
    `;
    container.appendChild(item);
  });

  if (admin) {
    container.querySelectorAll('.atalho-excluir').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        excluirAtalho(btn.dataset.id);
      });
    });
    container.querySelectorAll('.atalho-editar').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        abrirEdicao(btn.dataset.id);
      });
    });
  }
}

// ---------- Dados ----------

async function carregarAtalhos() {
  try {
    const dados = await Kv.listar();
    atalhosAtuais = dados.atalhos || [];
    versaoAtual = dados.versao || null;
  } catch (e) {
    document.querySelector('#lista-atalhos').innerHTML =
      `<p class="mensagem-vazia">${esc(e.message)}</p>`;
    return;
  }
  renderizarAtalhos();
}

async function salvarAtalhosAtuais() {
  const resultado = await Kv.salvar(atalhosAtuais, versaoAtual);
  versaoAtual = resultado.versao;
}

// Tratamento único de falha ao salvar: desfaz a mudança local e avisa.
async function tratarErroAoSalvar(e, estadoAnterior) {
  atalhosAtuais = estadoAnterior;
  if (e instanceof SessionExpiredError) {
    Auth.logout(); // limpa a sessão vencida; o admin entra de novo
    alert(e.message);
  } else if (e instanceof VersionConflictError) {
    alert(e.message);
    await carregarAtalhos();
  } else {
    alert(e.message);
  }
  renderizarAtalhos();
}

async function adicionarAtalho(nome, url, icone) {
  const anterior = atalhosAtuais;
  atalhosAtuais = [...atalhosAtuais, {
    id: crypto.randomUUID(),
    nome,
    url,
    icone: icone || null,
    categoria: null,
    ordem: atalhosAtuais.length,
    criado_em: new Date().toISOString(),
    atualizado_em: new Date().toISOString(),
  }];
  try {
    await salvarAtalhosAtuais();
    renderizarAtalhos();
    return true;
  } catch (e) {
    await tratarErroAoSalvar(e, anterior);
    return false;
  }
}

async function excluirAtalho(id) {
  if (!confirm('Excluir este atalho?')) return;
  const anterior = atalhosAtuais;
  atalhosAtuais = atalhosAtuais.filter((a) => a.id !== id);
  try {
    await salvarAtalhosAtuais();
    renderizarAtalhos();
  } catch (e) {
    await tratarErroAoSalvar(e, anterior);
  }
}

// ---------- Edição ----------

function abrirEdicao(id) {
  const atalho = atalhosAtuais.find((a) => a.id === id);
  if (!atalho) return;
  document.querySelector('#editar-id').value = atalho.id;
  document.querySelector('#editar-nome').value = atalho.nome;
  document.querySelector('#editar-url').value = atalho.url;
  document.querySelector('#editar-icone').value = atalho.icone || '';
  document.querySelector('#overlay-editar').classList.add('show');
}

function fecharEdicao() {
  document.querySelector('#overlay-editar').classList.remove('show');
  document.querySelector('#form-editar').reset();
}

async function salvarEdicao(id, nome, url, icone) {
  const anterior = atalhosAtuais;
  atalhosAtuais = atalhosAtuais.map((a) =>
    a.id === id ? { ...a, nome, url, icone: icone || null, atualizado_em: new Date().toISOString() } : a
  );
  try {
    await salvarAtalhosAtuais();
    renderizarAtalhos();
    fecharEdicao();
  } catch (e) {
    await tratarErroAoSalvar(e, anterior);
    fecharEdicao();
  }
}

// ---------- Área de admin ----------

// Chamado pelo Auth sempre que o estado de login muda.
function aoMudarLogin() {
  const admin = Auth.isAdmin();
  document.querySelector('#btn-admin').style.display = admin ? 'none' : '';
  document.querySelector('#admin-info').style.display = admin ? 'flex' : 'none';
  document.querySelector('#form-novo-atalho').style.display = admin ? 'flex' : 'none';
  mostrarAviso('');
  renderizarAtalhos();
}

function abrirLoginAdmin() {
  document.querySelector('#admin-erro').textContent = '';
  document.querySelector('#overlay-admin').classList.add('show');
  document.querySelector('#admin-senha').focus();
}

function fecharLoginAdmin() {
  document.querySelector('#overlay-admin').classList.remove('show');
  document.querySelector('#form-admin').reset();
}

function normalizarUrl(url) {
  return /^https?:\/\//i.test(url) ? url : 'https://' + url;
}

async function iniciar() {
  Layout.iniciar();

  document.querySelector('#busca').addEventListener('input', renderizarAtalhos);
  document.querySelector('#btn-admin').addEventListener('click', abrirLoginAdmin);
  document.querySelector('#admin-cancelar').addEventListener('click', fecharLoginAdmin);

  document.querySelector('#form-admin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const senha = document.querySelector('#admin-senha').value;
    try {
      await Auth.entrar(senha);
      fecharLoginAdmin();
    } catch (err) {
      document.querySelector('#admin-erro').textContent = err.message;
    }
  });
  document.querySelector('#btn-sair').addEventListener('click', () => Auth.logout());

  document.querySelector('#form-novo-atalho').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nome = document.querySelector('#novo-nome').value.trim();
    const url = normalizarUrl(document.querySelector('#novo-url').value.trim());
    const icone = document.querySelector('#novo-icone').value.trim();
    if (!nome || !url) return;
    if (!urlSegura(url)) { alert('URL inválida.'); return; }
    if (await adicionarAtalho(nome, url, icone)) e.target.reset();
  });

  document.querySelector('#form-editar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.querySelector('#editar-id').value;
    const nome = document.querySelector('#editar-nome').value.trim();
    const url = normalizarUrl(document.querySelector('#editar-url').value.trim());
    const icone = document.querySelector('#editar-icone').value.trim();
    if (!nome || !url) return;
    if (!urlSegura(url)) { alert('URL inválida.'); return; }
    await salvarEdicao(id, nome, url, icone);
  });

  document.querySelector('#editar-cancelar').addEventListener('click', fecharEdicao);

  // Todos veem a lista na hora — login só existe para administrar.
  await carregarAtalhos();
  await Auth.iniciar(aoMudarLogin); // restaura sessão de admin, se ainda valer
}

document.addEventListener('DOMContentLoaded', iniciar);

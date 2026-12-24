// Aplica o tema antes de desenhar a página, para não piscar claro → escuro (RN-45).
// Fica num arquivo, e não embutido no index.html, para a política de conteúdo (CSP) só aceitar scripts do próprio app.
(function () {
  var theme = localStorage.getItem('pp-theme') || 'SYSTEM';
  var dark = theme === 'DARK' || (theme === 'SYSTEM' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

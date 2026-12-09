(() => {
  try {
    const stored = localStorage.getItem('minecraft-kit-theme');
    const theme = stored === 'light' || stored === 'dark'
      ? stored
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#0c1110' : '#f7f8f7';
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();

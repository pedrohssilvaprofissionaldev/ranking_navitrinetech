const toggle = document.querySelector('.password-toggle');
if (toggle) {
  const password = document.getElementById(toggle.getAttribute('aria-controls'));
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    const reveal = password.type === 'password';
    password.type = reveal ? 'text' : 'password';
    toggle.textContent = reveal ? 'Ocultar' : 'Mostrar';
    toggle.setAttribute('aria-pressed', String(reveal));
  });
}

const search = document.querySelector('.account-search input');
if (search) {
  const cards = [...document.querySelectorAll('[data-user-card]')];
  search.closest('label').hidden = false;
  search.addEventListener('input', () => {
    const term = search.value.trim().toLowerCase();
    for (const card of cards) {
      card.hidden = !card.querySelector('.account-email').textContent.toLowerCase().includes(term);
    }
    document.querySelector('[data-no-results]').hidden = cards.some(card => !card.hidden);
  });
}

const rankingParts = ['[data-ranking-sync]', '[data-ranking-metrics]', '[data-ranking-rows]'];
if (document.querySelector(rankingParts[0])) {
  async function refreshRanking() {
    try {
      if (document.hidden) return;
      const response = await fetch(window.location.href, { cache: 'no-store' });
      if (!response.ok || response.redirected) return;
      const next = new DOMParser().parseFromString(await response.text(), 'text/html');
      for (const selector of rankingParts) {
        const oldPart = document.querySelector(selector);
        const newPart = next.querySelector(selector);
        if (oldPart && newPart && oldPart.innerHTML !== newPart.innerHTML) oldPart.replaceWith(newPart);
      }
    } catch {
      // Keep the last successful ranking visible while the connection recovers.
    } finally {
      setTimeout(refreshRanking, 30_000);
    }
  }
  setTimeout(refreshRanking, 30_000);
}

/**
 * The tracking page's browser code (`src/pages/order/track.astro`). The token
 * is the URL's hash; the order is read from `/site-api/orders/track` and read
 * again every 30 seconds while it is still on its way and the tab is visible.
 */
import {siteFetch} from '../platform/browser';
import {formatPrice} from './booking';
import {type OrderStatus, STATUS_TEXT} from './delivery';
import type {OwnOrder} from './types';

const REFRESH_MS = 30_000;
const STEPS: {status: OrderStatus; label: string}[] = [
  {status: 'placed', label: 'Received'},
  {status: 'accepted', label: 'Cooking'},
  {status: 'on_the_way', label: 'On its way'},
  {status: 'delivered', label: 'Delivered'},
];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export function mountTracking(root: HTMLElement): void {
  const token = window.location.hash.slice(1);
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const state = (name: 'loading' | 'missing' | 'error' | 'ready') => {
    for (const node of root.querySelectorAll<HTMLElement>('[data-track-state]')) node.hidden = node.dataset.trackState !== name;
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  // Leaving the page (ClientRouter swap): stop refreshing.
  document.addEventListener('astro:before-swap', stop, {once: true});

  const render = (order: OwnOrder) => {
    q('[data-reference]').textContent = `Reference ${order.reference}`;
    const status = order.status as OrderStatus;
    q('[data-status]').textContent = STATUS_TEXT[status] ?? order.status;

    const steps = q<HTMLOListElement>('[data-steps]');
    steps.replaceChildren();
    steps.hidden = status === 'cancelled';
    const reached = STEPS.findIndex(step => step.status === status);
    STEPS.forEach((step, i) => {
      const item = el('li', '', step.label);
      if (i < reached) item.dataset.done = '';
      if (i === reached) {
        item.dataset.current = '';
        item.setAttribute('aria-current', 'step');
      }
      steps.append(item);
    });

    const lines = q<HTMLUListElement>('[data-lines]');
    lines.replaceChildren();
    for (const line of order.lines) {
      const item = el('li', 'basket-line');
      item.append(el('span', 'basket-name', line.name), el('span', 'qty-count', `× ${line.quantity}`), el('span', 'basket-price', formatPrice(line.unitPriceCents * line.quantity)));
      lines.append(item);
    }
    q('[data-subtotal]').textContent = formatPrice(order.subtotalCents);
    q('[data-fee-label]').textContent = `Delivery to ${order.outcode}`;
    q('[data-fee]').textContent = formatPrice(order.deliveryFeeCents);
    q('[data-total]').textContent = formatPrice(order.totalCents);
    q('[data-cancel-box]').hidden = status !== 'placed';

    const active = status === 'placed' || status === 'accepted' || status === 'on_the_way';
    if (active && !timer) timer = setInterval(() => document.visibilityState === 'visible' && void load(), REFRESH_MS);
    if (!active) stop();
    state('ready');
  };

  const load = async () => {
    try {
      const res = await siteFetch(`/site-api/orders/track?t=${encodeURIComponent(token)}`, {headers: {accept: 'application/json'}});
      if (res.status === 404) {
        stop();
        state('missing');
        return;
      }
      if (!res.ok) throw new Error('track');
      render(((await res.json()) as {order: OwnOrder}).order);
    } catch {
      // Keep showing the last good answer while refreshing in the background.
      if (q('[data-track-state="ready"]').hidden) state('error');
    }
  };

  // ---- cancel: ask first, in place ---------------------------------------------
  const ask = q('[data-cancel-ask]');
  const confirm = q('[data-cancel-confirm]');
  const error = q('[data-cancel-error]');
  const yes = q<HTMLButtonElement>('[data-cancel-yes]');
  const no = q<HTMLButtonElement>('[data-cancel-no]');
  q<HTMLButtonElement>('[data-cancel]').addEventListener('click', () => {
    ask.hidden = true;
    confirm.hidden = false;
    error.hidden = true;
    no.focus();
  });
  no.addEventListener('click', () => {
    confirm.hidden = true;
    ask.hidden = false;
    q<HTMLButtonElement>('[data-cancel]').focus();
  });
  yes.addEventListener('click', async () => {
    const idle = yes.textContent;
    yes.disabled = no.disabled = true;
    yes.setAttribute('aria-busy', 'true');
    yes.textContent = 'Cancelling…';
    let message = '';
    try {
      const res = await siteFetch('/site-api/orders/track/cancel', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({t: token}),
      });
      if (!res.ok) message = ((await res.json().catch(() => null)) as {message?: string} | null)?.message ?? 'We couldn’t cancel it. Call us.';
    } catch {
      message = 'The site didn’t answer. Check your connection and try again.';
    }
    yes.disabled = no.disabled = false;
    yes.removeAttribute('aria-busy');
    yes.textContent = idle;
    confirm.hidden = true;
    ask.hidden = false;
    if (message) {
      error.textContent = message;
      error.hidden = false;
    }
    await load();
  });

  q<HTMLButtonElement>('[data-track-retry]').addEventListener('click', () => {
    state('loading');
    void load();
  });

  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    state('missing');
    return;
  }
  void load();
}

/**
 * The order page's browser code (`src/pages/order/index.astro`): the menu
 * from `/site-api/delivery/menu`, a basket kept in this browser, the delivery
 * fee for the postcode typed, and the order sent ONCE to `/site-api/orders`.
 *
 * Every piece of text from the server is set with `textContent`, never as
 * HTML. The server checks everything again: prices, sold out, the area, the
 * minimum and the hours.
 */
import {siteFetch} from '../platform/browser';
import {formatPrice} from './booking';
import {checkCheckout, MAX_LINES, MAX_QUANTITY, parsePostcode, takingOrders} from './delivery';
import {bindForm, postJson, rulesFromCheck, type SubmitResult} from './form';
import type {DeliveryMenu, MenuDish, OwnOrder} from './types';

const BASKET_KEY = 'order-basket-v1';
const ATTEMPT_KEY = 'order-attempt-v1';

/** Browser storage can be missing or throw (private windows, blocked site data): the page works without it. */
const store = {
  get(area: 'local' | 'session', key: string): string | null {
    try {
      return (area === 'local' ? localStorage : sessionStorage).getItem(key);
    } catch {
      return null;
    }
  },
  set(area: 'local' | 'session', key: string, value: string | null) {
    try {
      const s = area === 'local' ? localStorage : sessionStorage;
      if (value === null) s.removeItem(key);
      else s.setItem(key, value);
    } catch {
      /* not kept: fine */
    }
  },
};

function loadBasket(): Map<number, number> {
  try {
    const raw = JSON.parse(store.get('local', BASKET_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return new Map();
    const lines = raw.filter(
      (e): e is [number, number] =>
        Array.isArray(e) && Number.isSafeInteger(e[0]) && Number.isInteger(e[1]) && e[1] > 0 && e[1] <= MAX_QUANTITY
    );
    return new Map(lines.slice(0, MAX_LINES));
  } catch {
    return new Map();
  }
}

/** One key per attempt to order; kept through retries, dropped after a final answer. */
function attemptKey(): string {
  const kept = store.get('session', ATTEMPT_KEY);
  if (kept) return kept;
  const key = crypto.randomUUID();
  store.set('session', ATTEMPT_KEY, key);
  return key;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const DIET: [keyof Pick<MenuDish, 'vegan' | 'vegetarian' | 'glutenFree'>, string, string][] = [
  ['vegan', 've', 'Vegan'],
  ['vegetarian', 'v', 'Vegetarian'],
  ['glutenFree', 'gf', 'Gluten-free'],
];

export function mountOrderPage(root: HTMLElement): void {
  const q = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector) ?? document.querySelector<T>(selector);
  const menuBox = q<HTMLElement>('[data-menu]')!;
  const index = q<HTMLElement>('[data-menu-index]')!;
  const state = (name: 'loading' | 'empty' | 'error' | 'ready') => {
    for (const node of root.querySelectorAll<HTMLElement>('[data-menu-state]')) node.hidden = node.dataset.menuState !== name;
    index.hidden = name !== 'ready';
  };
  const form = q<HTMLFormElement>('#order-form')!;
  const postcode = form.querySelector<HTMLInputElement>('#od-postcode')!;
  const postcodeHint = form.querySelector<HTMLElement>('#od-postcode-hint')!;
  const closed = q<HTMLElement>('[data-closed]')!;
  const bar = document.querySelector<HTMLAnchorElement>('[data-order-bar]');

  let menu: DeliveryMenu = {categories: [], areas: []};
  let dishes = new Map<number, MenuDish>();
  const basket = loadBasket();

  const save = () => store.set('local', BASKET_KEY, JSON.stringify([...basket]));

  /** The area for the postcode typed so far, if it's a full postcode. */
  const areaFor = () => {
    const parsed = parsePostcode(postcode.value);
    if (!parsed) return {parsed: null, area: null};
    return {parsed, area: menu.areas.find(a => a.outcode === parsed.outcode) ?? null};
  };

  const subtotal = () => {
    let sum = 0;
    for (const [id, qty] of basket) sum += (dishes.get(id)?.priceCents ?? 0) * qty;
    return sum;
  };

  /** Basket lines whose dish is still on the menu and not sold out. */
  const orderable = () => [...basket].filter(([id]) => dishes.get(id)?.available);

  // ---- open / closed ---------------------------------------------------------
  const renderOpen = () => {
    const open = takingOrders(new Date());
    closed.hidden = open;
    closed.textContent = open ? '' : 'The kitchen isn’t taking delivery orders right now. Have a look at the menu, and order once we’re open: the hours are beside the form.';
    closed.className = 'notice';
    return open;
  };

  // ---- the menu ----------------------------------------------------------------
  const controls = (dish: MenuDish): HTMLElement => {
    const box = el('div', 'dish-order');
    if (!dish.available) {
      box.append(el('span', 'sold-out', 'Sold out'));
      return box;
    }
    const qty = basket.get(dish.id) ?? 0;
    if (qty === 0) {
      const add = el('button', 'btn btn-quiet btn-small', 'Add');
      add.type = 'button';
      add.dataset.action = 'add';
      add.setAttribute('aria-label', `Add ${dish.name}`);
      add.addEventListener('click', () => change(dish.id, 1, 'more'));
      box.append(add);
      return box;
    }
    box.append(stepper(dish, qty));
    return box;
  };

  const stepper = (dish: MenuDish, qty: number): HTMLElement => {
    const group = el('div', 'qty');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `${dish.name}: ${qty}`);
    const less = el('button', 'qty-button', '−');
    less.type = 'button';
    less.dataset.action = 'less';
    less.setAttribute('aria-label', qty === 1 ? `Remove ${dish.name}` : `One less ${dish.name}`);
    less.addEventListener('click', () => change(dish.id, -1, qty === 1 ? 'add' : 'less'));
    const count = el('span', 'qty-count', String(qty));
    count.setAttribute('aria-hidden', 'true');
    const more = el('button', 'qty-button', '+');
    more.type = 'button';
    more.dataset.action = 'more';
    more.setAttribute('aria-label', `One more ${dish.name}`);
    more.disabled = qty >= MAX_QUANTITY || (!basket.has(dish.id) && basket.size >= MAX_LINES);
    more.addEventListener('click', () => change(dish.id, 1, 'more'));
    group.append(less, count, more);
    return group;
  };

  const renderMenu = () => {
    menuBox.replaceChildren();
    const links = index.querySelector('ul')!;
    links.replaceChildren();
    for (const category of menu.categories) {
      const id = `order-section-${category.id}`;
      const link = el('a', '', category.name);
      link.href = `#${id}`;
      const item = el('li');
      item.append(link);
      links.append(item);

      const section = el('section', 'menu-section');
      section.id = id;
      section.setAttribute('aria-labelledby', `${id}-title`);
      const heading = el('h3', '', category.name);
      heading.id = `${id}-title`;
      const list = el('ul', 'dish-list');
      for (const dish of category.dishes) {
        const row = el('li', 'dish order-dish');
        row.dataset.dish = String(dish.id);
        if (!dish.available) row.dataset.soldOut = '';
        const name = el('p', 'dish-name', dish.name);
        const tags = DIET.filter(([key]) => dish[key] && !(key === 'vegetarian' && dish.vegan));
        if (tags.length) {
          const span = el('span', 'dish-tags');
          for (const [, short, label] of tags) {
            const abbr = el('abbr', '', short);
            abbr.title = label;
            span.append(abbr);
          }
          name.append(span);
        }
        row.append(name, el('span', 'dish-price', formatPrice(dish.priceCents)));
        if (dish.description) row.append(el('p', 'dish-desc', dish.description));
        row.append(controls(dish));
        list.append(row);
      }
      section.append(heading, list);
      menuBox.append(section);
    }
    state(menu.categories.length ? 'ready' : 'empty');
  };

  /** Swap one dish's controls, keeping keyboard focus on the matching button. */
  const refreshDish = (id: number, focus?: string) => {
    const dish = dishes.get(id);
    const row = menuBox.querySelector<HTMLElement>(`[data-dish="${id}"]`);
    if (!dish || !row) return;
    const fresh = controls(dish);
    row.querySelector('.dish-order')?.replaceWith(fresh);
    if (focus) (fresh.querySelector<HTMLElement>(`[data-action="${focus}"]`) ?? fresh.querySelector('button'))?.focus();
  };

  const change = (id: number, by: number, focus?: string) => {
    const next = (basket.get(id) ?? 0) + by;
    if (next <= 0) basket.delete(id);
    else if (next <= MAX_QUANTITY && (basket.has(id) || basket.size < MAX_LINES)) basket.set(id, next);
    save();
    refreshDish(id, focus);
    renderBasket();
  };

  // ---- the basket ----------------------------------------------------------------
  const linesBox = q<HTMLUListElement>('[data-basket-lines]')!;
  const empty = q<HTMLElement>('[data-basket-empty]')!;
  const totals = q<HTMLElement>('[data-basket-totals]')!;
  const minimum = q<HTMLElement>('[data-minimum]')!;

  const renderBasket = () => {
    const lines = [...basket].filter(([id]) => dishes.has(id));
    linesBox.replaceChildren();
    for (const [id, qty] of lines) {
      const dish = dishes.get(id)!;
      const line = el('li', 'basket-line');
      if (!dish.available) line.dataset.soldOut = '';
      const name = el('span', 'basket-name', dish.name);
      if (!dish.available) name.append(el('span', 'sold-out', ' Sold out: remove it to order'));
      const remove = el('button', 'qty-button', '−');
      remove.type = 'button';
      remove.setAttribute('aria-label', qty === 1 ? `Remove ${dish.name}` : `One less ${dish.name}`);
      remove.addEventListener('click', () => change(id, -1));
      const count = el('span', 'qty-count', `× ${qty}`);
      line.append(name, remove, count, el('span', 'basket-price', formatPrice(dish.priceCents * qty)));
      linesBox.append(line);
    }
    const has = lines.length > 0;
    linesBox.hidden = !has;
    empty.hidden = has;
    totals.hidden = !has;

    const sum = subtotal();
    const {parsed, area} = areaFor();
    q<HTMLElement>('[data-subtotal]')!.textContent = formatPrice(sum);
    q<HTMLElement>('[data-fee]')!.textContent = area ? formatPrice(area.feeCents) : parsed ? 'We don’t deliver there yet' : 'Enter your postcode';
    q<HTMLElement>('[data-total]')!.textContent = area ? formatPrice(sum + area.feeCents) : `${formatPrice(sum)} + delivery`;
    minimum.hidden = !(has && area && sum < area.minOrderCents);
    if (area && sum < area.minOrderCents) {
      minimum.textContent = `The minimum order for ${area.outcode} is ${formatPrice(area.minOrderCents)}: add ${formatPrice(area.minOrderCents - sum)} more.`;
    }

    if (parsed && area) {
      postcodeHint.textContent = `We deliver to ${area.outcode}${area.label ? ` (${area.label})` : ''}: ${formatPrice(area.feeCents)} delivery, minimum order ${formatPrice(area.minOrderCents)}.`;
    } else if (parsed && menu.areas.length) {
      postcodeHint.textContent = `Sorry, we don’t deliver to ${parsed.outcode} yet.`;
    } else {
      postcodeHint.textContent = 'We’ll show the delivery fee once we know where.';
    }

    if (bar) {
      const count = lines.reduce((n, [, qty]) => n + qty, 0);
      bar.hidden = !has;
      bar.querySelector('[data-bar-count]')!.textContent = `Your order · ${count} ${count === 1 ? 'item' : 'items'}`;
      bar.querySelector('[data-bar-total]')!.textContent = formatPrice(sum);
    }
  };

  const renderAreas = () => {
    const list = q<HTMLUListElement>('[data-areas]')!;
    list.replaceChildren();
    if (!menu.areas.length) {
      list.append(el('li', 'muted', 'Call us to check your street.'));
      return;
    }
    for (const area of menu.areas) {
      const item = el('li');
      item.append(el('strong', '', area.outcode));
      item.append(document.createTextNode(`${area.label ? ` ${area.label}` : ''} · ${formatPrice(area.feeCents)} delivery, ${formatPrice(area.minOrderCents)} minimum`));
      list.append(item);
    }
  };

  // ---- loading -----------------------------------------------------------------
  /** `fresh` skips the browser's copy (after the server said the menu changed). */
  const loadMenu = async (fresh = false) => {
    try {
      const res = await siteFetch('/site-api/delivery/menu', {headers: {accept: 'application/json'}, cache: fresh ? 'reload' : 'default'});
      if (!res.ok) throw new Error('menu');
      menu = (await res.json()) as DeliveryMenu;
      dishes = new Map(menu.categories.flatMap(c => c.dishes).map(d => [d.id, d]));
      // Dishes taken off the menu leave the basket.
      for (const id of [...basket.keys()]) if (!dishes.has(id)) basket.delete(id);
      save();
      renderMenu();
      renderAreas();
      renderBasket();
      return true;
    } catch {
      state('error');
      return false;
    }
  };

  q<HTMLButtonElement>('[data-menu-retry]')?.addEventListener('click', () => {
    state('loading');
    void loadMenu(true);
  });
  postcode.addEventListener('input', renderBasket);

  renderOpen();
  void loadMenu();

  // ---- placing the order -----------------------------------------------------------
  const send = (path: string, init: RequestInit) =>
    siteFetch(path, {...init, headers: {...(init.headers as Record<string, string>), 'idempotency-key': attemptKey()}});

  bindForm(form, {
    rules: rulesFromCheck(form, ['name', 'phone', 'address1', 'address2', 'postcode', 'notes'], values => checkCheckout(values)),
    pendingLabel: 'Placing your order…',
    async submit(values): Promise<SubmitResult> {
      if (!renderOpen()) return {ok: false, message: 'The kitchen isn’t taking delivery orders right now.'};
      const lines = orderable();
      if (!lines.length) return {ok: false, message: 'Your basket is empty. Add a dish from the menu first.'};
      if (lines.length !== basket.size) return {ok: false, message: 'Something in your basket has sold out. Remove it to carry on.'};
      const {area} = areaFor();
      if (area && subtotal() < area.minOrderCents) {
        return {ok: false, message: `The minimum order for ${area.outcode} is ${formatPrice(area.minOrderCents)}.`};
      }
      const {res, data, result} = await postJson(send, '/site-api/orders', {
        ...values,
        items: lines.map(([id, quantity]) => ({id, quantity})),
        expectedTotalCents: area ? subtotal() + area.feeCents : null,
      });
      // A final answer (placed or refused) ends this attempt; no answer or a 5xx keeps the key for the retry.
      if (res && res.status < 500) store.set('session', ATTEMPT_KEY, null);
      if (result.ok) {
        const placed = data as {order: OwnOrder; trackingToken: string; message?: string};
        basket.clear();
        save();
        showConfirmation(root, placed.order, placed.trackingToken, placed.message);
        return result;
      }
      const code = (data as {error?: string} | null)?.error;
      if (code === 'sold_out' || code === 'menu_changed' || code === 'price_changed') await loadMenu(true);
      if (code === 'closed') renderOpen();
      return result;
    },
  });
}

function showConfirmation(root: HTMLElement, order: OwnOrder, token: string, message: string | undefined) {
  const box = el('div', 'confirmation');
  box.setAttribute('role', 'status');
  box.tabIndex = -1;
  box.append(el('h2', '', 'Order placed'));
  box.append(el('p', 'ref', `Your reference: ${order.reference}`));
  box.append(el('p', '', message ?? 'The kitchen has your order.'));
  const items = order.lines.reduce((n, line) => n + line.quantity, 0);
  box.append(el('p', '', `${items} ${items === 1 ? 'item' : 'items'}, ${formatPrice(order.totalCents)} to pay in cash on delivery (including ${formatPrice(order.deliveryFeeCents)} delivery).`));
  const track = el('a', 'btn', 'Follow your order');
  track.href = `/order/track/#${token}`;
  box.append(track);
  box.append(el('p', 'muted', 'Keep that link: it shows where your order is, and lets you cancel it until the kitchen accepts it. Anyone with the link can see the order, so share it with care.'));
  root.replaceChildren(box);
  document.querySelector<HTMLElement>('[data-order-bar]')?.setAttribute('hidden', '');
  box.focus();
}

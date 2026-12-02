import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useEffect, useState} from 'react';

import {formatPrice} from '../../lib/booking';
import {NEXT_STEP, type OrderStatus, STATUS_LABEL} from '../../lib/delivery';
import type {StaffOrder} from '../../lib/types';
import {api, read} from '../api';
import {ConfirmButton} from '../confirm';
import {activeOrdersQuery, ORDERS_REFRESH_MS, pastOrdersQuery} from '../queries';
import {ErrorNote, when} from '../shared';
import {Button} from '../ui';

/** "Just now", "12 min ago", "2 h 5 min ago": how long an order has waited. */
function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

const time = (iso: string) => new Intl.DateTimeFormat('en-GB', {timeStyle: 'short', timeZone: 'Europe/London'}).format(new Date(iso));

/** Holders of `site:order:manage`: the kitchen's live list of delivery orders. */
export function Orders() {
  const [view, setView] = useState<'active' | 'past'>('active');
  return (
    <div className="app-page screen-orders">
      <div className="app-page-head">
        <div>
          <h2>Delivery orders</h2>
          <p className="muted">
            Orders from <a href="/order/">the order page</a>, paid in cash on delivery. Accept each one, send it out, then mark it
            delivered. This list refreshes by itself every 20 seconds.
          </p>
        </div>
        <a className="button" href="/order/">
          Open the order page
        </a>
      </div>

      <div className="segmented" role="group" aria-label="Show">
        <button type="button" aria-pressed={view === 'active'} onClick={() => setView('active')}>
          To do
        </button>
        <button type="button" aria-pressed={view === 'past'} onClick={() => setView('past')}>
          Delivered and cancelled
        </button>
      </div>

      {view === 'active' ? <Active /> : <Past />}
    </div>
  );
}

function useSetStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({id, status}: {id: number; status: OrderStatus}) =>
      read<{order: StaffOrder}>(api.orders.manage[':id'].$patch({param: {id: String(id)}, json: {status: status as Exclude<OrderStatus, 'placed'>}})),
    // Success or "someone else moved it": either way, read the list again.
    onSettled: () => queryClient.invalidateQueries({queryKey: ['orders']}),
  });
}

function Active() {
  const list = useQuery({...activeOrdersQuery, refetchInterval: ORDERS_REFRESH_MS});
  const setStatus = useSetStatus();
  // Re-render the "12 min ago" labels every half minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const orders = list.data?.orders ?? [];
  const waiting = orders.filter(order => order.status === 'placed').length;

  if (list.error) return <ErrorNote error={list.error} />;
  if (list.isPending) return <p className="muted">Loading…</p>;
  if (!orders.length) {
    return (
      <section className="app-card">
        <div className="app-empty">
          <p className="muted">No orders to deal with. New ones appear here by themselves while this screen is open.</p>
          <a className="button" href="/order/">
            See the order page
          </a>
        </div>
      </section>
    );
  }

  return (
    <>
      <p className="muted" aria-live="polite">
        {waiting ? `${waiting} new ${waiting === 1 ? 'order' : 'orders'} waiting to be accepted.` : 'Nothing waiting to be accepted.'}
      </p>
      {setStatus.error && <ErrorNote error={setStatus.error} />}
      <div className="order-tickets">
        {orders.map(order => {
          const status = order.status as OrderStatus;
          const next = NEXT_STEP[status];
          const busy = setStatus.isPending && setStatus.variables?.id === order.id;
          const items = order.lines.reduce((n, line) => n + line.quantity, 0);
          return (
            <article className="app-card order-ticket" key={order.id} aria-busy={busy || undefined} aria-labelledby={`order-${order.id}`}>
              <div className="app-card-head">
                <h3 id={`order-${order.id}`}>
                  {order.reference} <span className={`status-chip status-${status}`}>{STATUS_LABEL[status]}</span>
                </h3>
                <span className="muted small" title={when(order.createdAt)}>
                  {time(order.createdAt)} · {ago(order.createdAt, now)}
                </span>
              </div>

              <ul className="ticket-lines">
                {order.lines.map(line => (
                  <li key={line.id}>
                    <strong>{line.quantity} ×</strong> {line.name}
                  </li>
                ))}
              </ul>
              {order.notes && (
                <p className="ticket-notes">
                  <strong>Notes:</strong> {order.notes}
                </p>
              )}

              <div className="ticket-address">
                <p>
                  <strong>{order.name}</strong> · <a href={`tel:${order.phone.replace(/[^+\d]/g, '')}`}>{order.phone}</a>
                </p>
                <p>
                  {order.address1}
                  {order.address2 && `, ${order.address2}`}, {order.postcode}
                </p>
              </div>

              <p className="ticket-total">
                {items} {items === 1 ? 'item' : 'items'} · <strong>{formatPrice(order.totalCents)} cash</strong>{' '}
                <span className="muted small">(incl. {formatPrice(order.deliveryFeeCents)} delivery)</span>
              </p>

              <div className="row-actions">
                {next && (
                  <Button
                    pending={busy && setStatus.variables?.status === next.status}
                    pendingLabel={next.pending}
                    disabled={busy}
                    onClick={() => setStatus.mutate({id: order.id, status: next.status})}>
                    {next.label}
                  </Button>
                )}
                {(status === 'placed' || status === 'accepted') && (
                  <ConfirmButton
                    question={`Cancel ${order.reference}? Call the customer to let them know.`}
                    confirmLabel="Yes, cancel"
                    pendingLabel="Cancelling…"
                    pending={busy && setStatus.variables?.status === 'cancelled'}
                    disabled={busy}
                    onConfirm={() => setStatus.mutate({id: order.id, status: 'cancelled'})}>
                    Cancel order
                  </ConfirmButton>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

function Past() {
  const list = useInfiniteQuery(pastOrdersQuery);
  const rows = list.data?.pages.flatMap(page => page.orders) ?? [];
  return (
    <section className="app-card">
      {list.error ? (
        <ErrorNote error={list.error} />
      ) : list.isPending ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <div className="app-empty">
          <p className="muted">No delivered or cancelled orders yet.</p>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="app-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Placed</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(order => (
                <tr key={order.id}>
                  <td>
                    <strong>{order.reference}</strong>
                    <div className="muted small">{order.lines.map(line => `${line.quantity} × ${line.name}`).join(', ')}</div>
                  </td>
                  <td>{when(order.createdAt)}</td>
                  <td>
                    {order.name}
                    <div className="muted small">{order.postcode}</div>
                  </td>
                  <td>{formatPrice(order.totalCents)}</td>
                  <td>
                    <span className={`status-chip status-${order.status}`}>{STATUS_LABEL[order.status as OrderStatus] ?? order.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.hasNextPage && (
        <Button variant="ghost" onClick={() => list.fetchNextPage()} pending={list.isFetchingNextPage} pendingLabel="Loading…">
          Load more
        </Button>
      )}
    </section>
  );
}

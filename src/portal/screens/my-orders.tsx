import {useInfiniteQuery, useMutation, useQueryClient} from '@tanstack/react-query';

import {formatPrice} from '../../lib/booking';
import {type OrderStatus, STATUS_TEXT} from '../../lib/delivery';
import {api, read} from '../api';
import {ConfirmButton} from '../confirm';
import {myOrdersQuery} from '../queries';
import {ErrorNote, when} from '../shared';
import {Button} from '../ui';

const CHIP: Record<OrderStatus, string> = {
  placed: 'Received',
  accepted: 'Being cooked',
  on_the_way: 'On its way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Every signed-in customer: the delivery orders they placed while signed in. */
export function MyOrders() {
  const queryClient = useQueryClient();
  const list = useInfiniteQuery(myOrdersQuery);
  const cancel = useMutation({
    mutationFn: (id: number) => read(api.orders.mine[':id'].cancel.$post({param: {id: String(id)}})),
    onSettled: () => queryClient.invalidateQueries({queryKey: ['orders', 'mine']}),
  });
  const rows = list.data?.pages.flatMap(page => page.orders) ?? [];

  return (
    <div className="app-page">
      <div className="app-page-head">
        <div>
          <h2>Your orders</h2>
          <p className="muted">
            Delivery orders you placed while signed in. You can cancel one until the kitchen accepts it; after that, call us and quote
            the reference.
          </p>
        </div>
        <a className="button" href="/order/">
          Order food
        </a>
      </div>

      <section className="app-card">
        {list.error ? (
          <ErrorNote error={list.error} />
        ) : list.isPending ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="app-empty">
            <p className="muted">No orders yet. Order while signed in and it will appear here.</p>
            <a className="button" href="/order/">
              Order food
            </a>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="app-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Placed</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map(order => {
                  const status = order.status as OrderStatus;
                  const busy = cancel.isPending && cancel.variables === order.id;
                  return (
                    <tr key={order.id} aria-busy={busy || undefined}>
                      <td>
                        <strong>{order.reference}</strong>
                        <div className="muted small">{order.lines.map(line => `${line.quantity} × ${line.name}`).join(', ')}</div>
                      </td>
                      <td>{when(order.createdAt)}</td>
                      <td>{formatPrice(order.totalCents)}</td>
                      <td>
                        <span className={`status-chip status-${status}`} title={STATUS_TEXT[status]}>
                          {CHIP[status] ?? order.status}
                        </span>
                      </td>
                      <td>
                        {status === 'placed' && (
                          <ConfirmButton
                            question="Cancel this order?"
                            confirmLabel="Yes, cancel"
                            pendingLabel="Cancelling…"
                            pending={busy}
                            disabled={cancel.isPending}
                            onConfirm={() => cancel.mutate(order.id)}>
                            Cancel
                          </ConfirmButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {cancel.error && <ErrorNote error={cancel.error} />}
        {list.hasNextPage && (
          <Button variant="ghost" onClick={() => list.fetchNextPage()} pending={list.isFetchingNextPage} pendingLabel="Loading…">
            Load more
          </Button>
        )}
      </section>
    </div>
  );
}
